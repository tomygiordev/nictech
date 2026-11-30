create table if not exists erp.sale_delivery_facts (
  id uuid primary key default gen_random_uuid(),
  sequence_no bigint generated always as identity unique,
  organization_id uuid not null references erp.organizations(id),
  branch_id uuid not null,
  sale_id uuid not null,
  operation_key text not null check (btrim(operation_key) <> ''),
  request_hash text not null,
  delivered_at timestamptz not null default clock_timestamp(),
  delivered_by uuid not null references auth.users(id),
  notes text,
  created_at timestamptz not null default now(),
  unique (organization_id, operation_key),
  unique (id, organization_id, branch_id, sale_id),
  foreign key (sale_id, organization_id, branch_id) references erp.sales(id, organization_id, branch_id)
);

create table if not exists erp.sale_delivery_fact_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  sale_id uuid not null,
  delivery_id uuid not null,
  sale_line_id uuid not null,
  quantity numeric(18,4) not null check (quantity <> 'NaN'::numeric and quantity > 0),
  unique (delivery_id, sale_line_id),
  foreign key (delivery_id, organization_id, branch_id, sale_id)
    references erp.sale_delivery_facts(id, organization_id, branch_id, sale_id),
  foreign key (sale_line_id, organization_id, sale_id) references erp.sale_lines(id, organization_id, sale_id)
);
create index if not exists sale_delivery_lines_sale_line_idx on erp.sale_delivery_fact_lines (sale_line_id, delivery_id);
alter table erp.sale_delivery_facts enable row level security;
alter table erp.sale_delivery_fact_lines enable row level security;
drop policy if exists sale_delivery_facts_select on erp.sale_delivery_facts;
create policy sale_delivery_facts_select on erp.sale_delivery_facts for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('sales.view', branch_id));
drop policy if exists sale_delivery_fact_lines_select on erp.sale_delivery_fact_lines;
create policy sale_delivery_fact_lines_select on erp.sale_delivery_fact_lines for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('sales.view', branch_id));
drop trigger if exists sale_delivery_facts_immutable on erp.sale_delivery_facts;
create trigger sale_delivery_facts_immutable before update or delete on erp.sale_delivery_facts
  for each row execute function erp.prevent_fact_mutation();
drop trigger if exists sale_delivery_fact_lines_immutable on erp.sale_delivery_fact_lines;
create trigger sale_delivery_fact_lines_immutable before update or delete on erp.sale_delivery_fact_lines
  for each row execute function erp.prevent_fact_mutation();
revoke all on erp.sale_delivery_facts, erp.sale_delivery_fact_lines from public, anon, authenticated, service_role;
grant select on erp.sale_delivery_facts, erp.sale_delivery_fact_lines to authenticated;

create or replace function erp.record_sale_partial_delivery(
  target_sale_id uuid, lines jsonb, operation_key text, notes text default null
) returns uuid language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare
  v_org uuid := erp.current_organization_id(); v_sale erp.sales%rowtype; v_existing erp.sale_delivery_facts%rowtype;
  v_line record; v_count integer; v_hash text; v_id uuid; v_normalized jsonb;
begin
  if auth.uid() is null or v_org is null or nullif(btrim(operation_key), '') is null then
    raise exception using errcode = '42501', message = 'active session and operation key required';
  end if;
  if lines is null or jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) = 0
    or jsonb_array_length(lines) > 200 or length(coalesce(notes, '')) > 2000 then
    raise exception using errcode = '22023', message = 'invalid delivery lines or notes';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':delivery:' || operation_key, 0));
  select jsonb_agg(jsonb_build_object('sale_line_id', item->>'sale_line_id', 'quantity', (item->>'quantity')::numeric)
    order by item->>'sale_line_id') into v_normalized from jsonb_array_elements(lines) item;
  v_hash := encode(sha256(convert_to(jsonb_build_object('sale_id', target_sale_id, 'lines', v_normalized,
    'notes', nullif(btrim(notes), ''))::text, 'UTF8')), 'hex');
  select * into v_sale from erp.sales where id = target_sale_id and organization_id = v_org for update;
  if not found or not erp.has_permission('sales.create', v_sale.branch_id)
    or not erp.has_permission('sales.view', v_sale.branch_id) then
    raise exception using errcode = '42501', message = 'sale access denied';
  end if;
  select * into v_existing from erp.sale_delivery_facts f where f.organization_id = v_org and f.operation_key = operation_key;
  if found then
    if v_existing.request_hash <> v_hash then
      raise exception using errcode = '23505', message = 'operation key reused with different payload';
    end if;
    return v_existing.id;
  end if;
  if coalesce((select e.sale_state from erp.sale_state_events e where e.organization_id = v_org
    and e.sale_id = v_sale.id and e.sale_state is not null order by e.event_sequence desc limit 1),
    'confirmed'::erp.sale_state) = 'cancelled'::erp.sale_state then
    raise exception using errcode = '22023', message = 'cancelled sale cannot be delivered';
  end if;
  select count(distinct item->>'sale_line_id') into v_count from jsonb_array_elements(v_normalized) item;
  if v_count <> jsonb_array_length(v_normalized) then
    raise exception using errcode = '22023', message = 'duplicate or missing sale line';
  end if;
  for v_line in select (item->>'sale_line_id')::uuid as line_id, (item->>'quantity')::numeric as quantity
    from jsonb_array_elements(v_normalized) item loop
    if v_line.quantity is null or v_line.quantity = 'NaN'::numeric or v_line.quantity <= 0
      or v_line.quantity <> round(v_line.quantity, 4) or not exists (
        select 1 from erp.sale_lines l where l.id = v_line.line_id and l.organization_id = v_org
          and l.sale_id = v_sale.id and l.kind = 'product'
          and v_line.quantity + coalesce((select sum(dl.quantity) from erp.sale_delivery_fact_lines dl
            where dl.organization_id = v_org and dl.sale_line_id = l.id), 0) <= l.quantity
      ) then
      raise exception using errcode = '22023', message = 'invalid quantity or sale line';
    end if;
  end loop;
  insert into erp.sale_delivery_facts(organization_id, branch_id, sale_id, operation_key, request_hash, delivered_by, notes)
  values(v_org, v_sale.branch_id, v_sale.id, operation_key, v_hash, auth.uid(), nullif(btrim(notes), '')) returning id into v_id;
  insert into erp.sale_delivery_fact_lines(organization_id, branch_id, sale_id, delivery_id, sale_line_id, quantity)
  select v_org, v_sale.branch_id, v_sale.id, v_id, (item->>'sale_line_id')::uuid, (item->>'quantity')::numeric
  from jsonb_array_elements(v_normalized) item;
  return v_id;
end $$;

create or replace function erp.get_sale_delivery_status(target_sale_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare v_org uuid := erp.current_organization_id(); v_branch uuid; v_result jsonb;
begin
  select branch_id into v_branch from erp.sales where id = target_sale_id and organization_id = v_org;
  if auth.uid() is null or v_org is null or v_branch is null or not erp.has_permission('sales.view', v_branch) then
    raise exception using errcode = '42501', message = 'sales.view required';
  end if;
  select jsonb_build_object(
    'lines', coalesce((select jsonb_agg(jsonb_build_object('sale_line_id', l.id, 'description', l.description,
      'sold', l.quantity, 'delivered', coalesce(d.quantity, 0), 'pending', l.quantity - coalesce(d.quantity, 0))
      order by l.line_number) from erp.sale_lines l
      left join lateral (select sum(x.quantity) as quantity from erp.sale_delivery_fact_lines x
        where x.organization_id = v_org and x.sale_line_id = l.id) d on true
      where l.organization_id = v_org and l.sale_id = target_sale_id and l.kind = 'product'), '[]'::jsonb),
    'deliveries', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'delivered_at', f.delivered_at,
      'notes', f.notes, 'lines', (select jsonb_agg(jsonb_build_object('description', l.description,
        'delivered', coalesce(this_line.quantity,0), 'pending', l.quantity - coalesce(prior.quantity,0))
        order by l.line_number) from erp.sale_lines l
        left join erp.sale_delivery_fact_lines this_line on this_line.sale_line_id = l.id and this_line.delivery_id = f.id
        left join lateral (select sum(x.quantity) as quantity from erp.sale_delivery_fact_lines x
          join erp.sale_delivery_facts xf on xf.id = x.delivery_id and xf.organization_id = v_org
          where x.organization_id = v_org and x.sale_line_id = l.id and xf.sequence_no <= f.sequence_no) prior on true
        where l.organization_id = v_org and l.sale_id = target_sale_id and l.kind = 'product'))
      order by f.sequence_no desc) from erp.sale_delivery_facts f
      where f.organization_id = v_org and f.sale_id = target_sale_id), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;
revoke all on function erp.record_sale_partial_delivery(uuid,jsonb,text,text), erp.get_sale_delivery_status(uuid)
  from public, anon, authenticated, service_role;
grant execute on function erp.record_sale_partial_delivery(uuid,jsonb,text,text), erp.get_sale_delivery_status(uuid)
  to authenticated;

create or replace function erp.report_income_statement(
  p_from date, p_to date, p_branch_id uuid default null, p_category_id uuid default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
declare
  v_org uuid := erp.current_organization_id(); v_base text; v_start timestamptz; v_end timestamptz;
  v_sales numeric; v_goods_cost numeric; v_repair_income numeric; v_parts_cost numeric; v_labor_cost numeric;
  v_shipping_income numeric; v_shipping_cost numeric; v_expenses numeric; v_excluded bigint;
  v_margin numeric; v_result numeric; v_totals jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    case
      when p_branch_id is not null then
        erp.has_permission('reports.view', p_branch_id) and erp.has_permission('sales.view', p_branch_id)
        and erp.has_permission('cash.view', p_branch_id) and erp.has_permission('costs.view', p_branch_id)
        and erp.has_permission('repairs.view', p_branch_id)
      else
        (erp.has_permission('reports.view') and erp.has_permission('sales.view')
          and erp.has_permission('cash.view') and erp.has_permission('costs.view')
          and erp.has_permission('repairs.view'))
        or exists (
          select 1 from erp.branches b
          where b.organization_id = v_org and b.is_active
            and erp.has_permission('reports.view', b.id) and erp.has_permission('sales.view', b.id)
            and erp.has_permission('cash.view', b.id) and erp.has_permission('costs.view', b.id)
            and erp.has_permission('repairs.view', b.id)
        )
    end
  ) or not erp.has_permission('catalog.view') then
    raise exception using errcode = '42501', message = 'report, sales, cash, repairs, catalog and cost permissions required';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to < p_from
    or p_category_id is not null then
    raise exception using errcode = '22023', message = 'invalid filters';
  end if;
  if p_branch_id is null and exists (select 1 from erp.branches b where b.organization_id = v_org and b.is_active
    and erp.has_permission('reports.view', b.id) and (
      not erp.has_permission('sales.view', b.id) or not erp.has_permission('cash.view', b.id)
      or not erp.has_permission('costs.view', b.id) or not erp.has_permission('repairs.view', b.id))) then
    raise exception using errcode = '42501', message = 'all source permissions required for each reported branch';
  end if;
  select currency_code into v_base from erp.organization_currencies where organization_id = v_org and is_base;
  if v_base is null then raise exception using errcode = '22023', message = 'base currency missing'; end if;
  v_start := p_from::timestamp at time zone 'America/Argentina/Buenos_Aires';
  v_end := (p_to + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires';
  select coalesce(sum(l.line_total * s.exchange_rate), 0) into v_sales
  from erp.sales s join erp.sale_lines l on l.sale_id = s.id and l.organization_id = v_org
  left join erp.sale_shipping_records sh on sh.sale_id = s.id and sh.organization_id = v_org
  where s.organization_id = v_org and (p_branch_id is null or s.branch_id = p_branch_id)
    and erp.has_permission('reports.view', s.branch_id) and erp.has_permission('sales.view', s.branch_id)
    and erp.has_permission('costs.view', s.branch_id) and erp.has_permission('cash.view', s.branch_id)
    and erp.has_permission('repairs.view', s.branch_id) and s.confirmed_at >= v_start and s.confirmed_at < v_end
    and not (sh.id is not null and l.kind = 'free_concept' and l.description = 'Costo de envío'
      and l.line_total = sh.charged_amount_ars and l.id = (
        select x.id from erp.sale_lines x where x.organization_id = v_org and x.sale_id = s.id
          and x.kind = 'free_concept' and x.description = 'Costo de envío' and x.line_total = sh.charged_amount_ars
        order by x.line_number desc limit 1))
    and coalesce((select e.sale_state from erp.sale_state_events e where e.organization_id = v_org
      and e.sale_id = s.id and e.sale_state is not null order by e.event_sequence desc limit 1),
      'confirmed'::erp.sale_state) <> 'cancelled'::erp.sale_state;
  v_goods_cost := (erp.report_profitability(p_from, p_to, p_branch_id, null) #>> '{totals,cost}')::numeric;
  select coalesce(sum(p.amount_base), 0) into v_repair_income from erp.payments p
  where p.organization_id = v_org and p.repair_order_id is not null and p.occurred_at >= v_start and p.occurred_at < v_end
    and (p_branch_id is null or p.branch_id = p_branch_id) and erp.has_permission('reports.view', p.branch_id)
    and erp.has_permission('repairs.view', p.branch_id) and erp.has_permission('costs.view', p.branch_id);
  select case when count(*) filter (where m.id is null) > 0 then null
    else coalesce(-sum(m.value_delta_base), 0) end into v_parts_cost from erp.repair_part_events e
  left join erp.stock_cost_movements m on m.document_id = e.stock_document_id and m.organization_id = v_org
  where e.organization_id = v_org and e.action in ('consumed', 'consumption_reversed')
    and e.occurred_at >= v_start and e.occurred_at < v_end and (p_branch_id is null or e.branch_id = p_branch_id)
    and erp.has_permission('reports.view', e.branch_id) and erp.has_permission('repairs.view', e.branch_id)
    and erp.has_permission('costs.view', e.branch_id);
  select coalesce(sum(f.total_cost_base), 0) into v_labor_cost from erp.repair_labor_facts f
  where f.organization_id = v_org and f.performed_at >= v_start and f.performed_at < v_end
    and (p_branch_id is null or f.branch_id = p_branch_id) and erp.has_permission('reports.view', f.branch_id)
    and erp.has_permission('repairs.view', f.branch_id) and erp.has_permission('costs.view', f.branch_id);
  select coalesce(sum(sh.charged_amount_ars) filter (where v_base = 'ARS'), 0),
    coalesce(sum(sh.internal_cost_ars) filter (where v_base = 'ARS'), 0),
    count(*) filter (where v_base <> 'ARS') into v_shipping_income, v_shipping_cost, v_excluded
  from erp.sale_shipping_records sh join erp.sales s on s.id = sh.sale_id and s.organization_id = v_org
  where sh.organization_id = v_org and sh.created_at >= v_start and sh.created_at < v_end
    and (p_branch_id is null or sh.branch_id = p_branch_id) and erp.has_permission('reports.view', sh.branch_id)
    and erp.has_permission('sales.view', sh.branch_id) and erp.has_permission('costs.view', sh.branch_id)
    and coalesce((select e.sale_state from erp.sale_state_events e where e.organization_id = v_org
      and e.sale_id = s.id and e.sale_state is not null order by e.event_sequence desc limit 1),
      'confirmed'::erp.sale_state) <> 'cancelled'::erp.sale_state;
  select coalesce(-sum(m.amount) filter (where m.currency_code = v_base), 0),
    v_excluded + count(*) filter (where m.currency_code <> v_base) into v_expenses, v_excluded
  from erp.cash_movements m
  left join erp.cash_movements orig
    on orig.id = m.reversal_of_movement_id and orig.organization_id = v_org
  where m.organization_id = v_org
    and (
      (m.reversal_of_movement_id is null and m.kind = 'expense' and m.supplier_payment_id is null)
      or (orig.kind = 'expense' and orig.supplier_payment_id is null)
    )
    and m.occurred_at >= v_start and m.occurred_at < v_end and (p_branch_id is null or m.branch_id = p_branch_id)
    and erp.has_permission('reports.view', m.branch_id) and erp.has_permission('cash.view', m.branch_id)
    and erp.has_permission('costs.view', m.branch_id);
  v_margin := v_sales - v_goods_cost;
  v_result := v_margin + v_repair_income - v_parts_cost - v_labor_cost + v_shipping_income - v_shipping_cost - v_expenses;
  v_totals := jsonb_build_object('sales', v_sales, 'goods_cost', v_goods_cost, 'gross_margin', v_margin,
    'repair_income', v_repair_income, 'parts_cost', v_parts_cost, 'labor_cost', v_labor_cost,
    'shipping_income', v_shipping_income, 'shipping_cost', v_shipping_cost, 'expenses', v_expenses,
    'excluded', v_excluded, 'result', v_result);
  return jsonb_build_object('kpis', v_totals, 'totals', v_totals, 'rows', jsonb_build_array(v_totals));
end $$;
revoke all on function erp.report_income_statement(date,date,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function erp.report_income_statement(date,date,uuid,uuid) to authenticated;
