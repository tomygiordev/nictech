insert into erp.permissions (code, module, name, is_sensitive)
values ('reports.view', 'reports', 'Ver reportes', false) on conflict (code) do nothing;

insert into erp.role_permissions (organization_id, role_id, permission_id)
select distinct rp.organization_id, rp.role_id, target.id
from erp.role_permissions rp
join erp.permissions source on source.id = rp.permission_id
cross join erp.permissions target
where source.code in ('accounting.view', 'profitability.view') and rp.is_active
  and target.code = 'reports.view'
on conflict (role_id, permission_id) do nothing;

drop policy if exists categories_reports_select on erp.product_categories;
create policy categories_reports_select on erp.product_categories for select to authenticated
using (organization_id = erp.current_organization_id() and (
  erp.has_permission('reports.view')
  or exists (
    select 1 from erp.branches b
    where b.organization_id = product_categories.organization_id and b.is_active
      and erp.has_permission('reports.view', b.id)
  )
));

create or replace function erp.report_stock(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then erp.has_permission('reports.view', p_branch_id)
      else erp.has_permission('reports.view') or exists (
        select 1 from erp.branches b
        where b.organization_id = v_org and b.is_active and erp.has_permission('reports.view', b.id)
      )
    end
  ) then
    raise exception using errcode = '42501', message = 'reports.view required';
  end if;
  with allowed_branches as (
    select b.id from erp.branches b
    where b.organization_id = v_org and b.is_active
      and (p_branch_id is null or b.id = p_branch_id)
      and erp.has_permission('reports.view', b.id)
  ), stock as (
    select s.product_id, s.branch_id, s.variant_id, sum(s.quantity_on_hand) as quantity
    from erp.stock_balances s
    join allowed_branches ab on ab.id = s.branch_id
    where s.organization_id = v_org
    group by s.product_id, s.branch_id, s.variant_id
  ), serial_costs as (
    select u.product_id, l.branch_id, u.variant_id,
      count(*)::numeric as unit_count, sum(u.acquisition_cost) as total_cost
    from erp.inventory_units u
    join erp.locations l on l.id = u.current_location_id and l.organization_id = v_org
    join allowed_branches ab on ab.id = l.branch_id
    where u.organization_id = v_org and u.is_active
      and u.status in ('available', 'reserved', 'in_repair', 'warranty')
    group by u.product_id, l.branch_id, u.variant_id
  ), items as (
    select p.id, p.category_id, coalesce(c.name, 'Sin categoría') as category,
      coalesce(sum(s.quantity), 0) as quantity,
      p.minimum_stock,
      coalesce(sum(s.quantity * coalesce(pv.final_price_ars, p.base_sale_price, 0)), 0) as sale_value,
      case when bool_and(erp.has_permission('costs.view', b.id))
        and count(*) filter (
          where coalesce(s.quantity, 0) <> 0 and (
            (p.inventory_tracking = 'quantity' and cb.id is null)
            or (p.inventory_tracking in ('serial', 'imei') and coalesce(sc.unit_count, 0) <> s.quantity)
          )
        ) = 0
        then coalesce(sum(
          case
            when coalesce(s.quantity, 0) = 0 then 0
            when p.inventory_tracking in ('serial', 'imei') then sc.total_cost
            else s.quantity * cb.weighted_average_cost
          end
        ), 0) end as cost_value
    from erp.products p
    join allowed_branches b on true
    left join stock s on s.product_id = p.id and s.branch_id = b.id
    left join erp.product_variants pv on pv.id = s.variant_id
      and pv.product_id = p.id and pv.organization_id = v_org
    left join erp.inventory_cost_balances cb on cb.organization_id = v_org and cb.product_id = p.id
      and cb.branch_id = s.branch_id and cb.variant_id is not distinct from s.variant_id
      and p.inventory_tracking = 'quantity'
    left join serial_costs sc on sc.product_id = p.id and sc.branch_id = s.branch_id
      and sc.variant_id is not distinct from s.variant_id
      and p.inventory_tracking in ('serial', 'imei')
    left join erp.product_categories c on c.id = p.category_id and c.organization_id = v_org
    where p.organization_id = v_org and p.is_active and p.item_kind = 'product'
      and (p_category_id is null or p.category_id = p_category_id)
    group by p.id, p.category_id, c.name, p.minimum_stock
  ), grouped as (
    select category, sum(quantity) as units, sum(sale_value) as sale_value,
      case when count(cost_value) = count(*) then sum(cost_value) end as cost_value,
      count(*) filter (where quantity <= 0) as missing,
      count(*) filter (where quantity > 0 and quantity <= minimum_stock) as low_stock
    from items group by category
  ), total as (
    select coalesce(sum(units), 0) as units, coalesce(sum(sale_value), 0) as sale_value,
      case when count(cost_value) = count(*)
        and coalesce((select bool_and(erp.has_permission('costs.view', ab.id)) from allowed_branches ab),
          erp.has_permission('costs.view', p_branch_id))
        then coalesce(sum(cost_value), 0) end as cost_value,
      coalesce(sum(missing), 0) as missing, coalesce(sum(low_stock), 0) as low_stock from grouped
  )
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by category) from grouped), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;

create or replace function erp.report_sales(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then erp.has_permission('reports.view', p_branch_id)
      else erp.has_permission('reports.view') or exists (
        select 1 from erp.branches b
        where b.organization_id = v_org and b.is_active and erp.has_permission('reports.view', b.id)
      )
    end
  ) then
    raise exception using errcode = '42501', message = 'reports.view required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  with facts as (
    select s.id, (s.confirmed_at at time zone 'America/Argentina/Buenos_Aires')::date as day,
      case when exists (select 1 from erp.web_order_fulfillments w
        where w.organization_id = v_org and w.sale_id = s.id) then 'Web' else 'Local' end as origin,
      coalesce(pr.display_name, 'Sin vendedor') as seller,
      coalesce((select string_agg(distinct pm.name, ', ' order by pm.name) from erp.payments pay
        join erp.payment_methods pm on pm.id = pay.payment_method_id and pm.organization_id = v_org
        where pay.organization_id = v_org and pay.sale_id = s.id and pay.reversal_of_payment_id is null
          and not exists (
            select 1 from erp.payments rev
            where rev.organization_id = v_org and rev.reversal_of_payment_id = pay.id
          )),
        'Sin cobro') as payment_method,
      sum(l.line_total * s.exchange_rate) as revenue
    from erp.sales s
    join erp.sale_lines l on l.sale_id = s.id and l.organization_id = v_org
    left join erp.products p on p.id = l.product_id and p.organization_id = v_org
    left join erp.profiles pr on pr.id = s.confirmed_by and pr.organization_id = v_org
    where s.organization_id = v_org and (p_branch_id is null or s.branch_id = p_branch_id)
      and erp.has_permission('reports.view', s.branch_id)
      and s.confirmed_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and s.confirmed_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and (p_category_id is null or p.category_id = p_category_id)
      and coalesce((select e.sale_state from erp.sale_state_events e
        where e.organization_id = v_org and e.sale_id = s.id and e.sale_state is not null
        order by e.event_sequence desc limit 1), 'confirmed'::erp.sale_state) <> 'cancelled'::erp.sale_state
    group by s.id, pr.display_name
  ), grouped as (
    select day, origin, payment_method, seller, count(*) as sales, sum(revenue) as revenue
    from facts group by day, origin, payment_method, seller
  ), total as (select coalesce(sum(sales), 0) as sales, coalesce(sum(revenue), 0) as revenue from grouped)
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by day, origin, seller) from grouped), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;

create or replace function erp.report_product_ranking(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then erp.has_permission('reports.view', p_branch_id)
      else erp.has_permission('reports.view') or exists (
        select 1 from erp.branches b
        where b.organization_id = v_org and b.is_active and erp.has_permission('reports.view', b.id)
      )
    end
  ) then
    raise exception using errcode = '42501', message = 'reports.view required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  with sold as (
    select s.id as sale_id, s.stock_document_id, s.branch_id, l.product_id,
      sum(l.quantity) as units, sum(l.line_total * s.exchange_rate) as revenue
    from erp.sales s join erp.sale_lines l on l.sale_id = s.id and l.organization_id = v_org
    join erp.products p on p.id = l.product_id and p.organization_id = v_org
    where s.organization_id = v_org and l.kind = 'product'
      and (p_branch_id is null or s.branch_id = p_branch_id)
      and erp.has_permission('reports.view', s.branch_id)
      and s.confirmed_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and s.confirmed_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and (p_category_id is null or p.category_id = p_category_id)
      and coalesce((select e.sale_state from erp.sale_state_events e
        where e.organization_id = v_org and e.sale_id = s.id and e.sale_state is not null
        order by e.event_sequence desc limit 1), 'confirmed'::erp.sale_state) <> 'cancelled'::erp.sale_state
    group by s.id, s.stock_document_id, s.branch_id, l.product_id
  ), valued as (
    select sold.*, case when erp.has_permission('costs.view', sold.branch_id) then
      (select -sum(cm.value_delta_base) from erp.stock_cost_movements cm
       where cm.organization_id = v_org and cm.document_id = sold.stock_document_id
         and cm.product_id = sold.product_id and cm.quantity_delta < 0) end as cost
    from sold
  ), grouped as (
    select p.internal_name as product, sum(v.units) as units, sum(v.revenue) as revenue,
      case when count(v.cost) = count(*) then sum(v.revenue - v.cost) end as profit
    from valued v join erp.products p on p.id = v.product_id and p.organization_id = v_org
    group by p.id, p.internal_name
  ), total as (
    select coalesce(sum(units), 0) as units, coalesce(sum(revenue), 0) as revenue,
      case when count(profit) = count(*) and coalesce((
        select bool_and(erp.has_permission('costs.view', b.id))
        from erp.branches b
        where b.organization_id = v_org and b.is_active
          and (p_branch_id is null or b.id = p_branch_id)
          and erp.has_permission('reports.view', b.id)
      ), erp.has_permission('costs.view', p_branch_id))
        then coalesce(sum(profit), 0) end as profit from grouped
  )
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by units desc, product) from grouped), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;

create or replace function erp.report_collections(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then erp.has_permission('reports.view', p_branch_id)
      else erp.has_permission('reports.view') or exists (
        select 1 from erp.branches b
        where b.organization_id = v_org and b.is_active and erp.has_permission('reports.view', b.id)
      )
    end
  ) then
    raise exception using errcode = '42501', message = 'reports.view required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  if p_category_id is not null then
    raise exception using errcode = '22023', message = 'category filter is not applicable to collections';
  end if;
  with grouped as (
    select pm.name as payment_method,
      coalesce(original.installment_count, pay.installment_count) as installments,
      sum(case when pay.reversal_of_payment_id is null then 1 else -1 end) as collections,
      sum(pay.amount_base) as amount,
      sum(round(
        case when pay.amount < 0 then -coalesce(original.surcharge_amount, pay.surcharge_amount)
          else pay.surcharge_amount end * abs(pay.amount_base / pay.amount),
        2
      )) as surcharge
    from erp.payments pay
    join erp.payment_methods pm on pm.id = pay.payment_method_id and pm.organization_id = v_org
    left join erp.payments original on original.id = pay.reversal_of_payment_id and original.organization_id = v_org
    where pay.organization_id = v_org and (p_branch_id is null or pay.branch_id = p_branch_id)
      and erp.has_permission('reports.view', pay.branch_id)
      and pay.occurred_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and pay.occurred_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
    group by pm.name, coalesce(original.installment_count, pay.installment_count)
  ), total as (select coalesce(sum(collections), 0) as collections, coalesce(sum(amount), 0) as amount,
    coalesce(sum(surcharge), 0) as surcharge from grouped)
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by payment_method, installments) from grouped), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;

revoke all on function erp.report_stock(date, date, uuid, uuid), erp.report_sales(date, date, uuid, uuid),
  erp.report_product_ranking(date, date, uuid, uuid), erp.report_collections(date, date, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function erp.report_stock(date, date, uuid, uuid), erp.report_sales(date, date, uuid, uuid),
  erp.report_product_ranking(date, date, uuid, uuid), erp.report_collections(date, date, uuid, uuid) to authenticated;

create index if not exists sales_reports_org_branch_date_idx on erp.sales (organization_id, branch_id, confirmed_at);
create index if not exists payments_reports_org_branch_date_idx on erp.payments (organization_id, branch_id, occurred_at);
