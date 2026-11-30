-- Costos de envío: lectura agregada sin conceder acceso directo a la columna interna.
create or replace function erp.report_shipping(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_result jsonb;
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
  with grouped as (
    select (ship.created_at at time zone 'America/Argentina/Buenos_Aires')::date as day,
      count(*) as shipments, sum(ship.charged_amount_ars) as charged,
      sum(ship.internal_cost_ars) as cost, sum(ship.charged_amount_ars - ship.internal_cost_ars) as profit
    from erp.sale_shipping_records ship
    join erp.sales sale on sale.id = ship.sale_id and sale.organization_id = v_org and sale.branch_id = ship.branch_id
    where ship.organization_id = v_org and (p_branch_id is null or ship.branch_id = p_branch_id)
      and erp.has_permission('reports.view', ship.branch_id) and erp.has_permission('sales.view', ship.branch_id)
      and erp.has_permission('costs.view', ship.branch_id)
      and ship.created_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and ship.created_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and coalesce((select event.sale_state from erp.sale_state_events event
        where event.organization_id = v_org and event.sale_id = sale.id and event.sale_state is not null
        order by event.event_sequence desc limit 1), 'confirmed'::erp.sale_state) <> 'cancelled'::erp.sale_state
    group by 1
  ), totals as (
    select coalesce(sum(shipments), 0) as shipments, coalesce(sum(charged), 0) as charged,
      coalesce(sum(cost), 0) as cost, coalesce(sum(profit), 0) as profit from grouped
  )
  select jsonb_build_object('kpis', to_jsonb(totals), 'totals', to_jsonb(totals),
    'rows', coalesce((select jsonb_agg(to_jsonb(grouped) order by day) from grouped), '[]'::jsonb))
  into v_result from totals;
  return v_result;
end;
$$;
revoke all on function erp.report_shipping(date, date, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_shipping(date, date, uuid, uuid) to authenticated;
create index if not exists sale_shipping_reports_org_branch_date_idx
  on erp.sale_shipping_records (organization_id, branch_id, created_at);

alter table erp.customers add column if not exists birth_date date;
do $$ begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'customers_birth_date_valid' and conrelid = 'erp.customers'::regclass
  ) then
    alter table erp.customers
      add constraint customers_birth_date_valid
      check (birth_date is null or (isfinite(birth_date) and birth_date <= current_date));
  end if;
end $$;

create or replace function erp.create_customer_with_birth_date(
  new_kind erp.party_kind, new_display_name text, new_legal_name text default null,
  new_email text default null, new_phone text default null, new_tax_id text default null,
  new_identity_document text default null, new_address jsonb default '{}'::jsonb,
  new_internal_notes text default null, new_birth_date date default null
) returns uuid language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare v_id uuid; v_org uuid := erp.current_organization_id();
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('customers.manage') then
    raise exception using errcode = '42501', message = 'customers.manage required';
  end if;
  if new_birth_date is not null and (not isfinite(new_birth_date) or new_birth_date > current_date) then
    raise exception using errcode = '22023', message = 'invalid birth date';
  end if;
  v_id := erp.create_customer_with_private_details(new_kind, new_display_name, new_legal_name, new_email,
    new_phone, new_tax_id, new_identity_document, new_address, new_internal_notes);
  update erp.customers set birth_date = new_birth_date where id = v_id and organization_id = v_org;
  return v_id;
end $$;
revoke all on function erp.create_customer_with_birth_date(erp.party_kind,text,text,text,text,text,text,jsonb,text,date)
  from public, anon, authenticated, service_role;
grant execute on function erp.create_customer_with_birth_date(erp.party_kind,text,text,text,text,text,text,jsonb,text,date)
  to authenticated;

create or replace function erp.report_birthdays(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    erp.has_permission('reports.view')
    or exists (
      select 1 from erp.branches b
      where b.organization_id = v_org and b.is_active and erp.has_permission('reports.view', b.id)
    )
  ) or not erp.has_permission('customers.view') then
    raise exception using errcode = '42501', message = 'reports.view and customers.view required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
    or p_to < p_from or p_to - p_from > 365 then
    raise exception using errcode = '22023', message = 'invalid date range';
  end if;
  if p_branch_id is not null or p_category_id is not null then
    raise exception using errcode = '22023', message = 'branch and category filters are not applicable to customers';
  end if;
  with dates as (select d::date as day from generate_series(p_from::timestamp, p_to::timestamp, '1 day') d),
  matches as (
    select distinct on (c.id)
      c.display_name as customer, coalesce(c.whatsapp_phone, c.phone) as phone, d.day::text as birthday
    from erp.customers c join dates d on (
      (extract(month from c.birth_date) = extract(month from d.day)
       and extract(day from c.birth_date) = extract(day from d.day))
      or (extract(month from c.birth_date) = 2 and extract(day from c.birth_date) = 29
        and extract(month from d.day) = 2 and extract(day from d.day) = 28
        and extract(month from d.day + 1) = 3)
    )
    where c.organization_id = v_org and c.is_active and c.kind = 'person' and c.birth_date is not null
    order by c.id, d.day
  ), total as (select count(*) as customers from matches)
  select jsonb_build_object('kpis', to_jsonb(total), 'totals', to_jsonb(total),
    'rows', coalesce((select jsonb_agg(to_jsonb(matches) order by birthday, customer) from matches), '[]'::jsonb))
  into v_result from total;
  return v_result;
end $$;
revoke all on function erp.report_birthdays(date,date,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_birthdays(date,date,uuid,uuid) to authenticated;

create or replace function erp.report_quotes(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('quotes.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('quotes.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('quotes.view', b.id)
        )
    end
  ) then
    raise exception using errcode = '42501', message = 'reports.view and quotes.view required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from
    or p_category_id is not null then
    raise exception using errcode = '22023', message = 'invalid filters';
  end if;
  with facts as (
    select 'Taller' as source, q.issued_at as issued_at,
      (select e.decision::text from erp.repair_quote_response_events e
       where e.organization_id = v_org and e.quote_id = q.id order by e.occurred_at desc limit 1) as decision
    from erp.repair_quotes q
    where q.organization_id = v_org and q.issued_at is not null and (p_branch_id is null or q.branch_id = p_branch_id)
      and erp.has_permission('reports.view', q.branch_id) and erp.has_permission('quotes.view', q.branch_id)
      and not exists (
        select 1 from erp.repair_quotes nq
        where nq.organization_id = v_org and nq.supersedes_quote_id = q.id and nq.issued_at is not null
      )
    union all
    select 'Comercial', sent.issued_at,
      (select e.status from erp.commercial_quote_events e
       where e.organization_id = v_org and e.quote_id = q.id and e.status in ('approved','rejected')
       order by e.event_sequence desc limit 1)
    from erp.commercial_quotes q
    join lateral (select min(e.occurred_at) as issued_at from erp.commercial_quote_events e
      where e.organization_id = v_org and e.quote_id = q.id and e.status = 'sent') sent on sent.issued_at is not null
    where q.organization_id = v_org and (p_branch_id is null or q.branch_id = p_branch_id)
      and erp.has_permission('reports.view', q.branch_id) and erp.has_permission('quotes.view', q.branch_id)
  ), grouped as (
    select source, count(*) as issued, count(*) filter (where decision = 'approved') as approved,
      count(*) filter (where decision = 'rejected') as rejected,
      round(100.0 * count(*) filter (where decision = 'approved') / nullif(count(*),0), 2) as conversion
    from facts where issued_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and issued_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires') group by source
  ), sums as (select coalesce(sum(issued),0) as issued, coalesce(sum(approved),0) as approved,
    coalesce(sum(rejected),0) as rejected from grouped), totals as (
    select *, round(100.0 * approved / nullif(issued,0), 2) as conversion from sums
  )
  select jsonb_build_object('kpis',to_jsonb(totals),'totals',to_jsonb(totals),
    'rows',coalesce((select jsonb_agg(to_jsonb(grouped) order by source) from grouped),'[]'::jsonb))
  into v_result from totals;
  return v_result;
end $$;
revoke all on function erp.report_quotes(date,date,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_quotes(date,date,uuid,uuid) to authenticated;

create or replace function erp.report_workshop(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_result jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('repairs.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('repairs.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('repairs.view', b.id)
        )
    end
  ) then
    raise exception using errcode = '42501', message = 'reports.view and repairs.view required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from
    or p_category_id is not null then
    raise exception using errcode = '22023', message = 'invalid filters';
  end if;
  with facts as (
    select coalesce(st.name,'Sin estado') as status, coalesce(pr.display_name,'Sin técnico') as technician,
      greatest(extract(epoch from (coalesce(del.delivered_at, now()) - r.opened_at)) / 86400, 0) as days,
      (due.due_at < now() and del.id is null and not coalesce(st.is_terminal,false)) as overdue
    from erp.repair_orders r
    left join lateral (select se.status_id from erp.repair_state_events se
      where se.organization_id = v_org and se.repair_order_id = r.id order by se.event_sequence desc limit 1) state on true
    left join erp.repair_statuses st on st.id = state.status_id and st.organization_id = v_org
    left join lateral (select a.assigned_profile_id from erp.repair_assignment_events a
      where a.organization_id = v_org and a.repair_order_id = r.id order by a.event_sequence desc limit 1) assignee on true
    left join erp.profiles pr on pr.id = assignee.assigned_profile_id and pr.organization_id = v_org
    left join lateral (select e.due_at from erp.repair_due_date_events e
      where e.organization_id = v_org and e.repair_order_id = r.id order by e.event_sequence desc limit 1) due on true
    left join erp.repair_deliveries del on del.repair_order_id = r.id and del.organization_id = v_org
    where r.organization_id = v_org and (p_branch_id is null or r.branch_id = p_branch_id)
      and erp.has_permission('reports.view', r.branch_id) and erp.has_permission('repairs.view', r.branch_id)
      and r.opened_at >= (p_from::timestamp at time zone 'America/Argentina/Buenos_Aires')
      and r.opened_at < ((p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires')
  ), grouped as (
    select status, technician, count(*) as orders, count(*) filter (where overdue) as overdue,
      round(avg(days), 2) as average_days from facts group by status, technician
  ), totals as (
    select count(*) as orders, count(*) filter (where overdue) as overdue, round(avg(days), 2) as average_days from facts
  )
  select jsonb_build_object('kpis',to_jsonb(totals),'totals',to_jsonb(totals),
    'rows',coalesce((select jsonb_agg(to_jsonb(grouped) order by status, technician) from grouped),'[]'::jsonb))
  into v_result from totals;
  return v_result;
end $$;
revoke all on function erp.report_workshop(date,date,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_workshop(date,date,uuid,uuid) to authenticated;
