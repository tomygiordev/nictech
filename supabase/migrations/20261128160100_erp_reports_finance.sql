-- Los importes se agrupan por moneda; no se suman divisas diferentes.
create or replace function erp.report_cash(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('cash.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('cash.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('cash.view', b.id)
        )
    end
  ) then
    raise exception using errcode = '42501', message = 'reports.view and cash.view required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  if p_category_id is not null then
    raise exception using errcode = '22023', message = 'category filter is not applicable to cash sessions';
  end if;
  with events as (
    select o.currency_code as currency, 1::numeric as openings, 0::numeric as closings,
      o.amount as opening_amount, 0::numeric as counted_amount, 0::numeric as difference
    from erp.cash_sessions s
    join erp.cash_session_opening_counts o on o.cash_session_id = s.id and o.organization_id = v_org
    where s.organization_id = v_org and (p_branch_id is null or s.branch_id = p_branch_id)
      and erp.has_permission('reports.view', s.branch_id) and erp.has_permission('cash.view', s.branch_id)
      and s.opened_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and s.opened_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
    union all
    select c.currency_code, 0::numeric, 1::numeric, 0::numeric, c.counted_amount, c.difference_amount
    from erp.cash_closures x
    join erp.cash_close_counts c on c.cash_closure_id = x.id and c.organization_id = v_org
    where x.organization_id = v_org and (p_branch_id is null or x.branch_id = p_branch_id)
      and erp.has_permission('reports.view', x.branch_id) and erp.has_permission('cash.view', x.branch_id)
      and x.closed_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and x.closed_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
  ), grouped as (
    select currency, sum(openings) as openings, sum(closings) as closings,
      sum(opening_amount) as opening_amount, sum(counted_amount) as counted_amount,
      sum(difference) as difference from events group by currency
  )
  select jsonb_build_object(
    'kpis', jsonb_build_object('currencies', (select count(*) from grouped)),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by currency) from grouped), '[]'::jsonb),
    'totals', '{}'::jsonb
  ) into v_result;
  return v_result;
end;
$$;
revoke all on function erp.report_cash(date, date, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_cash(date, date, uuid, uuid) to authenticated;

create or replace function erp.report_purchases(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('purchases.view', p_branch_id)
        and erp.has_permission('costs.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('purchases.view')
          and erp.has_permission('costs.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('purchases.view', b.id)
            and erp.has_permission('costs.view', b.id)
        )
    end
  ) or not erp.has_permission('suppliers.view')
    or (p_category_id is not null and not erp.has_permission('catalog.view')) then
    raise exception using errcode = '42501', message = 'report, purchase, supplier and cost permissions required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  with grouped as (
    select sp.display_name as supplier, count(distinct r.id) as receipts,
      sum(l.quantity) as units, sum(l.landed_cost_base) as cost
    from erp.purchase_receipts r
    join erp.purchase_receipt_lines l on l.receipt_id = r.id and l.organization_id = v_org
    join erp.suppliers sp on sp.id = r.supplier_id and sp.organization_id = v_org
    where r.organization_id = v_org and (p_branch_id is null or r.branch_id = p_branch_id)
      and erp.has_permission('reports.view', r.branch_id) and erp.has_permission('purchases.view', r.branch_id)
      and erp.has_permission('costs.view', r.branch_id)
      and r.received_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and r.received_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and (p_category_id is null or exists (select 1 from erp.products p
        where p.id = l.product_id and p.organization_id = v_org and p.category_id = p_category_id))
    group by sp.id, sp.display_name
  ), total as (
    select coalesce(sum(receipts), 0) as receipts, coalesce(sum(units), 0) as units,
      coalesce(sum(cost), 0) as cost from grouped
  )
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by supplier) from grouped), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;

create or replace function erp.report_supplier_payments(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('purchases.view', p_branch_id)
        and erp.has_permission('costs.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('purchases.view')
          and erp.has_permission('costs.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('purchases.view', b.id)
            and erp.has_permission('costs.view', b.id)
        )
    end
  ) or not erp.has_permission('suppliers.view') then
    raise exception using errcode = '42501', message = 'report, purchase, supplier and cost permissions required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  if p_category_id is not null then
    raise exception using errcode = '22023', message = 'category filter is not applicable to supplier payments';
  end if;
  with facts as (
    select p.supplier_id, p.amount_base as amount, 1 as payments
    from erp.supplier_payments p
    where p.organization_id = v_org and (p_branch_id is null or p.branch_id = p_branch_id)
      and erp.has_permission('reports.view', p.branch_id) and erp.has_permission('purchases.view', p.branch_id)
      and erp.has_permission('costs.view', p.branch_id)
      and p.occurred_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and p.occurred_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
    union all
    select p.supplier_id, -p.amount_base, -1
    from erp.supplier_payment_reversals r
    join erp.supplier_payments p on p.id = r.supplier_payment_id and p.organization_id = v_org
    where r.organization_id = v_org and (p_branch_id is null or r.branch_id = p_branch_id)
      and erp.has_permission('reports.view', r.branch_id) and erp.has_permission('purchases.view', r.branch_id)
      and erp.has_permission('costs.view', r.branch_id)
      and r.occurred_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and r.occurred_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
  ), grouped as (
    select sp.display_name as supplier, sum(f.payments) as payments, sum(f.amount) as amount
    from facts f join erp.suppliers sp on sp.id = f.supplier_id and sp.organization_id = v_org
    group by sp.id, sp.display_name
  ), total as (select coalesce(sum(payments), 0) as payments, coalesce(sum(amount), 0) as amount from grouped)
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by supplier) from grouped), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;
revoke all on function erp.report_purchases(date, date, uuid, uuid),
  erp.report_supplier_payments(date, date, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_purchases(date, date, uuid, uuid),
  erp.report_supplier_payments(date, date, uuid, uuid) to authenticated;

create or replace function erp.report_cash_flow(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('cash.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('cash.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('cash.view', b.id)
        )
    end
  ) then
    raise exception using errcode = '42501', message = 'reports.view and cash.view required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  if p_category_id is not null then
    raise exception using errcode = '22023', message = 'category filter is not applicable to cash movements';
  end if;
  with grouped as (
    select m.currency_code as currency,
      coalesce(sum(m.amount) filter (
        where (m.reversal_of_movement_id is null and m.kind in ('payment', 'contribution'))
          or (m.reversal_of_movement_id is not null and orig.kind = 'contribution')
      ), 0) as income,
      coalesce(-sum(m.amount) filter (
        where (m.reversal_of_movement_id is null and m.kind = 'expense')
          or (m.reversal_of_movement_id is not null and orig.kind = 'expense')
      ), 0) as expenses,
      coalesce(-sum(m.amount) filter (
        where (m.reversal_of_movement_id is null and m.kind = 'withdrawal')
          or (m.reversal_of_movement_id is not null and orig.kind = 'withdrawal')
      ), 0) as withdrawals,
      coalesce(-sum(m.amount) filter (
        where m.kind = 'refund'
          or (m.reversal_of_movement_id is not null and orig.kind = 'refund')
      ), 0) as refunds,
      sum(m.amount) as net
    from erp.cash_movements m
    left join erp.cash_movements orig
      on orig.id = m.reversal_of_movement_id and orig.organization_id = v_org
    where m.organization_id = v_org and (p_branch_id is null or m.branch_id = p_branch_id)
      and erp.has_permission('reports.view', m.branch_id) and erp.has_permission('cash.view', m.branch_id)
      and m.occurred_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and m.occurred_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
    group by m.currency_code
  )
  select jsonb_build_object('kpis', jsonb_build_object('currencies', (select count(*) from grouped)),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by currency) from grouped), '[]'::jsonb),
    'totals', '{}'::jsonb) into v_result;
  return v_result;
end $$;
revoke all on function erp.report_cash_flow(date, date, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_cash_flow(date, date, uuid, uuid) to authenticated;

create or replace function erp.report_profitability(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('sales.view', p_branch_id)
        and erp.has_permission('costs.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('sales.view')
          and erp.has_permission('costs.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('sales.view', b.id)
            and erp.has_permission('costs.view', b.id)
        )
    end
  ) or not erp.has_permission('catalog.view') then
    raise exception using errcode = '42501', message = 'report, sales, catalog and cost permissions required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  with sold as (
    select s.id, s.stock_document_id, s.branch_id, l.product_id,
      sum(l.quantity) as units, sum(l.line_total * s.exchange_rate) as revenue
    from erp.sales s join erp.sale_lines l on l.sale_id = s.id and l.organization_id = v_org
    join erp.products p on p.id = l.product_id and p.organization_id = v_org
    where s.organization_id = v_org and l.kind = 'product'
      and (p_branch_id is null or s.branch_id = p_branch_id)
      and erp.has_permission('reports.view', s.branch_id) and erp.has_permission('sales.view', s.branch_id)
      and erp.has_permission('costs.view', s.branch_id)
      and s.confirmed_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and s.confirmed_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and (p_category_id is null or p.category_id = p_category_id)
      and coalesce((select e.sale_state from erp.sale_state_events e
        where e.organization_id = v_org and e.sale_id = s.id and e.sale_state is not null
        order by e.event_sequence desc limit 1), 'confirmed'::erp.sale_state) <> 'cancelled'::erp.sale_state
    group by s.id, s.stock_document_id, s.branch_id, l.product_id
  ), valued as (
    select sold.*, (select -sum(cm.value_delta_base) from erp.stock_cost_movements cm
      where cm.organization_id = v_org and cm.document_id = sold.stock_document_id
        and cm.product_id = sold.product_id and cm.quantity_delta < 0) as cost from sold
  ), base as (
    select p.internal_name as product, coalesce(c.name, 'Sin categoría') as category,
      sum(v.units) as units, sum(v.revenue) as revenue,
      case when count(v.cost) = count(*) then sum(v.cost) end as cost
    from valued v join erp.products p on p.id = v.product_id and p.organization_id = v_org
    left join erp.product_categories c on c.id = p.category_id and c.organization_id = v_org
    group by p.id, p.internal_name, c.name
  ), grouped as (
    select 'Producto' as scope, product, category, units, revenue, cost, revenue - cost as profit,
      round((revenue - cost) * 100 / nullif(cost, 0), 2) as markup,
      round((revenue - cost) * 100 / nullif(revenue, 0), 2) as margin from base
  ), category_base as (
    select category, sum(units) as units, sum(revenue) as revenue,
      case when count(cost) = count(*) then sum(cost) end as cost from base group by category
  ), category_rows as (
    select 'Categoría' as scope, null::text as product, category, units, revenue, cost, revenue - cost as profit,
      round((revenue - cost) * 100 / nullif(cost, 0), 2) as markup,
      round((revenue - cost) * 100 / nullif(revenue, 0), 2) as margin from category_base
  ), all_rows as (select * from grouped union all select * from category_rows), sums as (
    select coalesce(sum(units), 0) as units, coalesce(sum(revenue), 0) as revenue,
      case when count(cost) = count(*) then coalesce(sum(cost), 0) end as cost from grouped
  ), total as (
    select units, revenue, cost, revenue - cost as profit,
      round((revenue - cost) * 100 / nullif(cost, 0), 2) as markup,
      round((revenue - cost) * 100 / nullif(revenue, 0), 2) as margin from sums
  )
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(all_rows) order by scope, revenue desc, product) from all_rows), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;
revoke all on function erp.report_profitability(date, date, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_profitability(date, date, uuid, uuid) to authenticated;

create or replace function erp.report_monthly_comparison(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb; v_end date;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('sales.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('sales.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('sales.view', b.id)
        )
    end
  ) or not erp.has_permission('catalog.view') then
    raise exception using errcode = '42501', message = 'report, sales and catalog permissions required';
  end if;
  if p_to is null or not isfinite(p_to) then
    raise exception using errcode = '22023', message = 'invalid end date';
  end if;
  v_end := date_trunc('month', p_to)::date;
  with grouped as (
    select to_char(date_trunc('month', s.confirmed_at at time zone 'America/Argentina/Buenos_Aires'), 'YYYY-MM') as month,
      coalesce(c.name, 'Sin categoría') as category, sum(l.line_total * s.exchange_rate) as revenue,
      sum(l.quantity) as units
    from erp.sales s join erp.sale_lines l on l.sale_id = s.id and l.organization_id = v_org
    left join erp.products p on p.id = l.product_id and p.organization_id = v_org
    left join erp.product_categories c on c.id = p.category_id and c.organization_id = v_org
    where s.organization_id = v_org and (p_branch_id is null or s.branch_id = p_branch_id)
      and erp.has_permission('reports.view', s.branch_id) and erp.has_permission('sales.view', s.branch_id)
      and s.confirmed_at >= ((v_end - interval '11 months')::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and s.confirmed_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and (p_category_id is null or p.category_id = p_category_id)
      and coalesce((select e.sale_state from erp.sale_state_events e
        where e.organization_id = v_org and e.sale_id = s.id and e.sale_state is not null
        order by e.event_sequence desc limit 1), 'confirmed'::erp.sale_state) <> 'cancelled'::erp.sale_state
    group by 1, c.name
  ), months as (
    select to_char(m, 'YYYY-MM') as month
    from generate_series(v_end - interval '11 months', v_end::timestamp, interval '1 month') m
  ), filled as (
    select m.month, coalesce(g.category, 'Sin movimientos') as category,
      coalesce(g.revenue, 0) as revenue, coalesce(g.units, 0) as units
    from months m left join grouped g on g.month = m.month
  ), total as (select coalesce(sum(revenue), 0) as revenue, coalesce(sum(units), 0) as units from filled)
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(filled) order by month, category) from filled), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;
revoke all on function erp.report_monthly_comparison(date, date, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_monthly_comparison(date, date, uuid, uuid) to authenticated;

create or replace function erp.report_shipping(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('sales.view', p_branch_id)
        and erp.has_permission('costs.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('sales.view')
          and erp.has_permission('costs.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('sales.view', b.id)
            and erp.has_permission('costs.view', b.id)
        )
    end
  ) then
    raise exception using errcode = '42501', message = 'report, sales and cost permissions required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  if p_category_id is not null then
    raise exception using errcode = '22023', message = 'category filter is not applicable to shipping';
  end if;
  with facts as materialized (
    select ship.sale_id, ship.charged_amount_ars as charged,
      (erp.get_commercial_sale_detail('sale', ship.sale_id) #>> '{shipping,internal_cost_ars}')::numeric as cost,
      (ship.created_at at time zone 'America/Argentina/Buenos_Aires')::date as day
    from erp.sale_shipping_records ship
    join erp.sales s on s.id = ship.sale_id and s.organization_id = v_org
    where ship.organization_id = v_org and (p_branch_id is null or ship.branch_id = p_branch_id)
      and erp.has_permission('reports.view', ship.branch_id) and erp.has_permission('sales.view', ship.branch_id)
      and erp.has_permission('costs.view', ship.branch_id)
      and ship.created_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and ship.created_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and coalesce((select e.sale_state from erp.sale_state_events e
        where e.organization_id = v_org and e.sale_id = s.id and e.sale_state is not null
        order by e.event_sequence desc limit 1), 'confirmed'::erp.sale_state) <> 'cancelled'::erp.sale_state
  ), grouped as (
    select day, count(*) as shipments, sum(charged) as charged,
      case when count(cost) = count(*) then sum(cost) end as cost,
      case when count(cost) = count(*) then sum(charged - cost) end as profit from facts group by day
  ), total as (
    select coalesce(sum(shipments), 0) as shipments, coalesce(sum(charged), 0) as charged,
      case when count(cost) = count(*) then coalesce(sum(cost), 0) end as cost,
      case when count(profit) = count(*) then coalesce(sum(profit), 0) end as profit from grouped
  )
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by day) from grouped), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;
revoke all on function erp.report_shipping(date, date, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_shipping(date, date, uuid, uuid) to authenticated;

create or replace function erp.report_income_statement(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, erp, pg_temp as $$
declare
  v_org uuid := erp.current_organization_id(); v_revenue numeric; v_cost numeric; v_expenses numeric;
  v_margin numeric; v_result numeric; v_totals jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('sales.view', p_branch_id)
        and erp.has_permission('cash.view', p_branch_id) and erp.has_permission('costs.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('sales.view')
          and erp.has_permission('cash.view') and erp.has_permission('costs.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('sales.view', b.id)
            and erp.has_permission('cash.view', b.id) and erp.has_permission('costs.view', b.id)
        )
    end
  ) or not erp.has_permission('catalog.view') then
    raise exception using errcode = '42501', message = 'report, sales, cash, catalog and cost permissions required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  if p_category_id is not null then
    raise exception using errcode = '22023', message = 'category filter is not applicable to income statement';
  end if;
  if p_branch_id is null and exists (
    select 1 from erp.branches b where b.organization_id = v_org and b.is_active
      and erp.has_permission('reports.view', b.id) and erp.has_permission('sales.view', b.id)
      and erp.has_permission('costs.view', b.id) and not erp.has_permission('cash.view', b.id)
  ) then
    raise exception using errcode = '42501', message = 'cash.view required for each included branch';
  end if;
  select coalesce(sum(l.line_total * s.exchange_rate), 0) into v_revenue
  from erp.sales s join erp.sale_lines l on l.sale_id = s.id and l.organization_id = v_org
  where s.organization_id = v_org and (p_branch_id is null or s.branch_id = p_branch_id)
    and erp.has_permission('reports.view', s.branch_id) and erp.has_permission('sales.view', s.branch_id)
    and erp.has_permission('costs.view', s.branch_id) and erp.has_permission('cash.view', s.branch_id)
    and s.confirmed_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
    and s.confirmed_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
    and coalesce((select e.sale_state from erp.sale_state_events e
      where e.organization_id = v_org and e.sale_id = s.id and e.sale_state is not null
      order by e.event_sequence desc limit 1), 'confirmed'::erp.sale_state) <> 'cancelled'::erp.sale_state;
  v_cost := (erp.report_profitability(p_from, p_to, p_branch_id, null) #>> '{totals,cost}')::numeric;
  select coalesce(-sum(m.amount), 0) into v_expenses
  from erp.cash_movements m
  left join erp.cash_movements orig
    on orig.id = m.reversal_of_movement_id and orig.organization_id = v_org
  where m.organization_id = v_org and (p_branch_id is null or m.branch_id = p_branch_id)
    and erp.has_permission('reports.view', m.branch_id) and erp.has_permission('cash.view', m.branch_id)
    and erp.has_permission('sales.view', m.branch_id) and erp.has_permission('costs.view', m.branch_id)
    and m.currency_code = 'ARS'
    and (
      (m.reversal_of_movement_id is null and m.kind = 'expense' and m.supplier_payment_id is null)
      or (orig.kind = 'expense' and orig.supplier_payment_id is null)
    )
    and m.occurred_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
    and m.occurred_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires');
  v_margin := v_revenue - v_cost;
  v_result := v_margin - v_expenses;
  v_totals := jsonb_build_object('revenue', v_revenue, 'cost', v_cost,
    'gross_margin', v_margin, 'expenses', v_expenses, 'result', v_result);
  return jsonb_build_object('kpis', v_totals, 'totals', v_totals, 'rows', jsonb_build_array(v_totals));
end $$;
revoke all on function erp.report_income_statement(date, date, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_income_statement(date, date, uuid, uuid) to authenticated;
