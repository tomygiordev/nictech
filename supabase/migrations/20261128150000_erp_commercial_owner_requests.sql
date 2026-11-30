-- Etapa 5: Comercial (compras, proveedores, cuotas con tarjeta, ventas, envío, presupuestos comerciales y armados de PC)
-- Idempotent migration: safe to re-run without altering existing permissions assignments.

-- ============================================================================
-- 1. Suppliers: full commercial fields (tax condition, contact person, category)
-- ============================================================================
alter table erp.suppliers add column if not exists tax_condition text;
alter table erp.suppliers add column if not exists contact_name text;
alter table erp.suppliers add column if not exists category text;

do $$ begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'suppliers_tax_condition_check'
       and conrelid = 'erp.suppliers'::regclass
  ) then
    alter table erp.suppliers add constraint suppliers_tax_condition_check
      check (
        tax_condition is null
        or tax_condition in (
          'responsable_inscripto',
          'monotributista',
          'exento',
          'consumidor_final',
          'no_categorizado'
        )
      );
  end if;
end $$;

-- ============================================================================
-- 2. Exchange snapshot helper: allow purchases.manage & quotes.manage for base ARS
-- ============================================================================
create or replace function erp.get_or_create_exchange_snapshot(
  target_quote_currency text default 'ARS'
)
returns uuid
language plpgsql
security definer
set search_path = erp, pg_catalog, pg_temp
as $$
declare
  organization_id_value uuid := erp.current_organization_id();
  quote_currency_value text := upper(btrim(coalesce(target_quote_currency, '')));
  base_currency_value text;
  snapshot_id_value uuid;
  exchange_rate_id_value uuid;
begin
  if organization_id_value is null then
    raise exception using
      errcode = 'insufficient_privilege',
      message = 'an active organization is required';
  end if;

  if quote_currency_value !~ '^[A-Z]{3}$' then
    raise exception using
      errcode = 'invalid_parameter_value',
      message = 'a valid quote currency is required';
  end if;

  select currency.currency_code
    into base_currency_value
  from erp.organization_currencies currency
  where currency.organization_id = organization_id_value
    and currency.is_base
    and currency.is_active;

  if base_currency_value is null then
    raise exception using
      errcode = 'object_not_in_prerequisite_state',
      message = 'an active base currency is required';
  end if;

  if quote_currency_value = base_currency_value then
    if not (
      erp.has_permission('pricing.manage')
      or erp.has_permission('sales.create')
      or erp.has_permission('purchases.manage')
      or erp.has_permission('quotes.manage')
      or exists (
        select 1 from erp.branches b
         where b.organization_id = organization_id_value
           and b.is_active
           and (
             erp.has_permission('sales.create', b.id)
             or erp.has_permission('purchases.manage', b.id)
             or erp.has_permission('quotes.manage', b.id)
           )
      )
    ) then
      raise exception using
        errcode = 'insufficient_privilege',
        message = 'sales.create, purchases.manage, quotes.manage or pricing.manage permission is required for the base currency snapshot';
    end if;
  elsif not erp.has_permission('pricing.manage') then
    raise exception using
      errcode = 'insufficient_privilege',
      message = 'pricing.manage permission is required for non-base currency snapshots';
  end if;

  select snapshot.id
    into snapshot_id_value
  from erp.exchange_rate_snapshots snapshot
  where snapshot.organization_id = organization_id_value
    and snapshot.base_currency = base_currency_value
    and snapshot.quote_currency = quote_currency_value
  order by snapshot.quoted_at desc, snapshot.captured_at desc, snapshot.id
  limit 1;

  if snapshot_id_value is not null then
    return snapshot_id_value;
  end if;

  if quote_currency_value <> base_currency_value then
    raise exception using
      errcode = 'object_not_in_prerequisite_state',
      message = 'a captured exchange-rate snapshot is required for non-base currency';
  end if;

  insert into erp.exchange_rates (
    organization_id, base_currency, quote_currency, rate_to_base, source,
    quoted_at, idempotency_key, request_hash, captured_by
  ) values (
    organization_id_value, base_currency_value, quote_currency_value, 1,
    'base-currency', now(),
    'base-currency:' || quote_currency_value,
    md5(jsonb_build_array(organization_id_value, quote_currency_value, 1)::text),
    auth.uid()
  )
  on conflict (organization_id, idempotency_key) do update
    set quoted_at = excluded.quoted_at
  returning id into exchange_rate_id_value;

  insert into erp.exchange_rate_snapshots (
    organization_id, exchange_rate_id, base_currency, quote_currency,
    rate_to_base, source, quoted_at, captured_at
  ) values (
    organization_id_value, exchange_rate_id_value, base_currency_value,
    quote_currency_value, 1, 'base-currency', now(), now()
  )
  on conflict (exchange_rate_id) do update
    set captured_at = excluded.captured_at
  returning id into snapshot_id_value;

  return snapshot_id_value;
end;
$$;

revoke all on function erp.get_or_create_exchange_snapshot(text)
  from public, anon, service_role;
grant execute on function erp.get_or_create_exchange_snapshot(text) to authenticated;

-- ============================================================================
-- 3. Purchases: automatic catalog cost sync on receipt + search RPC + direct purchase RPC
-- ============================================================================
create or replace function erp.sync_product_cost_on_receipt_line()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_supplier_id uuid;
  v_components_total numeric(18, 4) := 0;
  v_unit_landed numeric(18, 4) := round(coalesce(new.unit_landed_cost, 0), 4);
begin
  select pr.supplier_id into v_supplier_id
    from erp.purchase_receipts pr
   where pr.id = new.receipt_id
     and pr.organization_id = new.organization_id;

  select coalesce(sum(c.amount), 0::numeric) into v_components_total
    from erp.product_cost_components c
   where c.organization_id = new.organization_id
     and c.product_id = new.product_id
     and c.variant_id is null
     and c.is_active;

  update erp.products p
     set direct_cost = v_unit_landed,
         base_cost = round(v_unit_landed + v_components_total, 4),
         preferred_supplier_id = coalesce(p.preferred_supplier_id, v_supplier_id),
         updated_by = auth.uid()
   where p.id = new.product_id
     and p.organization_id = new.organization_id;

  return new;
end;
$$;

revoke all on function erp.sync_product_cost_on_receipt_line()
  from public, anon, authenticated;
drop trigger if exists purchase_receipt_lines_sync_product_cost on erp.purchase_receipt_lines;
create trigger purchase_receipt_lines_sync_product_cost
  after insert on erp.purchase_receipt_lines
  for each row execute function erp.sync_product_cost_on_receipt_line();

create or replace function erp.list_purchase_catalog_products()
returns table(
  id uuid,
  internal_code text,
  internal_name text,
  supplier_code text,
  secondary_code text,
  preferred_supplier_id uuid,
  base_sale_price numeric,
  direct_cost numeric,
  inventory_tracking text,
  barcodes text[],
  variants jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'purchases.view permission required';
  end if;
  if not (
    erp.has_permission('purchases.view')
    or erp.has_permission('purchases.manage')
    or exists (
      select 1 from erp.branches b
       where b.organization_id = v_org
         and b.is_active
         and (
           erp.has_permission('purchases.view', b.id)
           or erp.has_permission('purchases.manage', b.id)
         )
    )
  ) then
    raise exception using errcode = '42501', message = 'purchases.view permission required';
  end if;

  return query
  select
    p.id,
    p.internal_code,
    p.internal_name,
    p.supplier_code,
    p.secondary_code,
    p.preferred_supplier_id,
    p.base_sale_price,
    case when erp.has_permission('costs.view') or erp.has_permission('costs.manage') or exists (
      select 1 from erp.branches b where b.organization_id = v_org and b.is_active
        and (erp.has_permission('costs.view', b.id) or erp.has_permission('costs.manage', b.id))
    ) then coalesce(p.direct_cost, p.base_cost) else null end as direct_cost,
    p.inventory_tracking::text,
    coalesce((
      select array_agg(distinct pi.value order by pi.value)
        from erp.product_identifiers pi
       where pi.organization_id = v_org
         and pi.product_id = p.id
         and pi.is_active
         and pi.kind = 'barcode'
    ), '{}'::text[]) as barcodes,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', v.id,
          'code', v.code,
          'name', v.name,
          'barcodes', coalesce((
            select array_agg(distinct pvi.value order by pvi.value)
              from erp.product_identifiers pvi
             where pvi.organization_id = v_org
               and pvi.product_id = p.id
               and pvi.variant_id = v.id
               and pvi.is_active
               and pvi.kind = 'barcode'
          ), '{}'::text[])
        ) order by v.name, v.code
      )
      from erp.product_variants v
     where v.organization_id = v_org
       and v.product_id = p.id
       and v.is_active
    ), '[]'::jsonb) as variants
  from erp.products p
  where p.organization_id = v_org
    and p.is_active
    and p.item_kind = 'product'
    and p.inventory_tracking <> 'none'
  order by p.internal_name asc;
end;
$$;

revoke all on function erp.list_purchase_catalog_products() from public, anon, service_role;
grant execute on function erp.list_purchase_catalog_products() to authenticated;

create table if not exists erp.direct_purchase_commands (
  organization_id uuid not null references erp.organizations(id) on delete restrict,
  branch_id uuid not null,
  operation_key text not null,
  request_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, branch_id, operation_key),
  foreign key (branch_id, organization_id) references erp.branches(id, organization_id) on delete restrict
);
alter table erp.direct_purchase_commands enable row level security;
revoke all on erp.direct_purchase_commands from public, anon, authenticated, service_role;

create or replace function erp.is_valid_purchase_imei(value text)
returns boolean
language plpgsql immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  i integer;
  digit integer;
  total integer := 0;
begin
  if value is null or value !~ '^[0-9]{15}$' then return false; end if;
  for i in 1..15 loop
    digit := substring(value from i for 1)::integer;
    if i % 2 = 0 then digit := digit * 2; end if;
    total := total + digit / 10 + digit % 10;
  end loop;
  return total % 10 = 0;
end;
$$;
revoke all on function erp.is_valid_purchase_imei(text) from public, anon, authenticated, service_role;

create or replace function erp.create_and_receive_purchase(
  target_branch_id uuid,
  target_supplier_id uuid,
  target_location_id uuid,
  order_currency text,
  target_exchange_snapshot_id uuid,
  operation_key text,
  operation_reason text,
  lines jsonb,
  shipping_amount_base numeric default 0,
  shipping_allocation_mode text default 'by_unit',
  shipping_payable_to_supplier boolean default true,
  create_payable boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_po_id uuid;
  v_receipt_id uuid;
  v_shipping numeric(18, 2) := round(coalesce(shipping_amount_base, 0), 2);
  v_mode text := coalesce(nullif(btrim(shipping_allocation_mode), ''), 'by_unit');
  v_receipt_lines jsonb := '[]'::jsonb;
  v_allocations jsonb := '[]'::jsonb;
  v_expenses jsonb := '[]'::jsonb;
  v_po_line record;
  v_total_weight numeric := 0;
  v_line_weight numeric;
  v_allocated_so_far numeric(18, 2) := 0;
  v_share numeric(18, 2);
  v_last_weighted_line_no integer := null;
  v_receipt erp.purchase_receipts%rowtype;
  v_request_hash text;
  v_command erp.direct_purchase_commands%rowtype;
  v_input jsonb;
  v_identifier jsonb;
  v_identifier_text text;
  v_normalized text;
  v_seen text[] := '{}'::text[];
  v_tracking erp.inventory_tracking_mode;
  v_receipt_line_number integer := 0;
  v_unit_id uuid;
  v_unit_index integer;
  v_unit_allocated numeric(18, 2);
  v_unit_share numeric(18, 2);
  v_count integer := 0;
  v_result jsonb;
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if not erp.has_permission('purchases.manage', target_branch_id)
     or not erp.has_permission('purchases.approve', target_branch_id)
     or not erp.has_permission('stock.move', target_branch_id)
     or not erp.has_permission('costs.manage', target_branch_id) then
    raise exception using errcode = '42501',
      message = 'purchases.manage, purchases.approve, stock.move and costs.manage permissions are required';
  end if;
  if nullif(btrim(operation_key), '') is null or nullif(btrim(operation_reason), '') is null then
    raise exception using errcode = '22023', message = 'operation key and reason are required';
  end if;
  v_request_hash := md5(jsonb_build_object(
    'branch', target_branch_id, 'supplier', target_supplier_id, 'location', target_location_id,
    'currency', order_currency, 'snapshot', target_exchange_snapshot_id, 'reason', operation_reason,
    'lines', lines, 'shipping', shipping_amount_base, 'allocation', shipping_allocation_mode,
    'shipping_payable', shipping_payable_to_supplier, 'create_payable', create_payable
  )::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text, 0));
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || target_branch_id::text, 0));
  select * into v_command from erp.direct_purchase_commands
   where organization_id = v_org and branch_id = target_branch_id
     and direct_purchase_commands.operation_key = create_and_receive_purchase.operation_key;
  if found then
    if v_command.request_hash <> v_request_hash then
      raise exception using errcode = '23505', message = 'purchase operation key is already used by another request';
    end if;
    return v_command.result;
  end if;
  if target_location_id is null or not exists (
    select 1 from erp.locations l
     where l.id = target_location_id
       and l.organization_id = v_org
       and l.branch_id = target_branch_id
       and l.is_active
       and l.kind <> 'quarantine'
  ) then
    raise exception using errcode = '22023',
      message = 'active non-quarantine destination location in branch is required';
  end if;
  if shipping_amount_base < 0 or shipping_amount_base = 'NaN'::numeric
     or coalesce(shipping_amount_base, 0) <> v_shipping then
    raise exception using errcode = '22023', message = 'shipping amount must be non-negative';
  end if;
  if v_mode not in ('by_unit', 'by_value') then
    raise exception using errcode = '22023', message = 'invalid shipping allocation mode';
  end if;
  if lines is null or jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) not between 1 and 250
     or pg_column_size(lines) > 1048576 then
    raise exception using errcode = '22023', message = 'between 1 and 250 purchase lines are required';
  end if;
  perform 1 from erp.products p
   where p.organization_id = v_org and p.id in (
     select (item->>'product_id')::uuid from jsonb_array_elements(lines) item
   ) order by p.id for no key update;
  for v_input in select value from jsonb_array_elements(lines) loop
    select p.inventory_tracking into v_tracking from erp.products p
     where p.id = (v_input->>'product_id')::uuid and p.organization_id = v_org and p.is_active;
    if v_tracking in ('serial', 'imei') then
      if not erp.has_permission('stock.adjust', target_branch_id) then
        raise exception using errcode = '42501', message = 'stock.adjust permission required for serialized units';
      end if;
      if jsonb_typeof(v_input->'serials') is distinct from 'array'
         or not erp.is_finite_numeric_text(v_input->>'quantity')
         or (v_input->>'quantity')::numeric <> trunc((v_input->>'quantity')::numeric)
         or (v_input->>'quantity')::numeric <= 0
         or (v_input->>'quantity')::numeric > 250
         or jsonb_array_length(v_input->'serials') <> (v_input->>'quantity')::numeric then
        raise exception using errcode = '22023', message = 'serialized quantity must match identifiers';
      end if;
      for v_identifier in select value from jsonb_array_elements(v_input->'serials') loop
        if jsonb_typeof(v_identifier) <> 'string' then
          raise exception using errcode = '22023', message = 'identifiers must be strings';
        end if;
        v_identifier_text := btrim(v_identifier #>> '{}');
        v_normalized := upper(regexp_replace(v_identifier_text, '[[:space:]-]+', '', 'g'));
        if v_normalized = '' or length(v_identifier_text) > 200
           or (v_tracking = 'imei' and not erp.is_valid_purchase_imei(v_identifier_text)) then
          raise exception using errcode = '22023', message = 'invalid serial number or IMEI';
        end if;
        if v_normalized = any(v_seen) then
          raise exception using errcode = '23505', message = 'duplicate identifiers in purchase';
        end if;
        if exists (select 1 from erp.inventory_units u where u.organization_id = v_org
          and (u.normalized_serial_number = v_normalized or u.normalized_imei = v_normalized)) then
          raise exception using errcode = '23505', message = 'identifier already exists in organization';
        end if;
        v_seen := array_append(v_seen, v_normalized);
        v_count := v_count + 1;
      end loop;
    else
      if v_input ? 'serials' and v_input->'serials' <> '[]'::jsonb then
        raise exception using errcode = '22023', message = 'identifiers require a serialized product';
      end if;
      v_count := v_count + 1;
    end if;
    if v_count > 250 then
      raise exception using errcode = '22023', message = 'receipt supports at most 250 lines';
    end if;
  end loop;

  v_po_id := erp.create_purchase_order(
    target_branch_id,
    target_supplier_id,
    order_currency,
    target_exchange_snapshot_id,
    operation_key || ':po',
    operation_reason,
    lines
  );

  perform erp.approve_purchase_order(
    v_po_id,
    operation_key || ':approve',
    operation_reason
  );

  select coalesce(sum(
           case when v_mode = 'by_value'
             then pol.ordered_quantity * pol.unit_price
             else pol.ordered_quantity
           end
         ), 0)
    into v_total_weight
    from erp.purchase_order_lines pol
   where pol.purchase_order_id = v_po_id
     and pol.organization_id = v_org;

  if v_mode = 'by_value' and v_total_weight <= 0 then
    v_mode := 'by_unit';
    select coalesce(sum(pol.ordered_quantity), 0)
      into v_total_weight
      from erp.purchase_order_lines pol
     where pol.purchase_order_id = v_po_id
       and pol.organization_id = v_org;
  end if;

  select max(pol.line_number)
    into v_last_weighted_line_no
    from erp.purchase_order_lines pol
   where pol.purchase_order_id = v_po_id
     and pol.organization_id = v_org
     and (
       case when v_mode = 'by_value'
         then pol.ordered_quantity * pol.unit_price
         else pol.ordered_quantity
       end
     ) > 0;

  for v_po_line in
    select pol.id, pol.line_number, pol.ordered_quantity, pol.unit_price, pol.product_id, pol.variant_id,
           p.inventory_tracking
      from erp.purchase_order_lines pol
      join erp.products p on p.id = pol.product_id and p.organization_id = pol.organization_id
     where pol.purchase_order_id = v_po_id
       and pol.organization_id = v_org
     order by pol.line_number asc
  loop
    v_share := 0;
    if v_shipping > 0 and v_total_weight > 0 then
      v_line_weight := case when v_mode = 'by_value'
        then v_po_line.ordered_quantity * v_po_line.unit_price
        else v_po_line.ordered_quantity
      end;
      if v_line_weight > 0 then
        if v_po_line.line_number = v_last_weighted_line_no then
          v_share := v_shipping - v_allocated_so_far;
        else
          v_share := least(round((v_shipping * v_line_weight) / v_total_weight, 2), v_shipping - v_allocated_so_far);
          v_allocated_so_far := v_allocated_so_far + v_share;
        end if;
      end if;
    end if;
    if v_po_line.inventory_tracking in ('serial', 'imei') then
      v_unit_index := 0;
      v_unit_allocated := 0;
      for v_identifier in select value from jsonb_array_elements(lines->(v_po_line.line_number - 1)->'serials') loop
        v_unit_index := v_unit_index + 1;
        v_receipt_line_number := v_receipt_line_number + 1;
        v_identifier_text := btrim(v_identifier #>> '{}');
        perform set_config('erp.operation_reason', operation_reason, true);
        insert into erp.inventory_units (
          organization_id, product_id, variant_id, serial_number, imei,
          status, acquisition_cost, created_by, updated_by
        ) values (
          v_org,
          v_po_line.product_id,
          v_po_line.variant_id,
          case when v_po_line.inventory_tracking = 'serial' then v_identifier_text else null end,
          case when v_po_line.inventory_tracking = 'imei' then v_identifier_text else null end,
          'quarantine',
          0,
          auth.uid(),
          auth.uid()
        ) returning id into v_unit_id;
        v_receipt_lines := v_receipt_lines || jsonb_build_array(jsonb_build_object(
          'line_number', v_receipt_line_number, 'purchase_order_line_id', v_po_line.id,
          'to_location_id', target_location_id, 'quantity', 1, 'inventory_unit_id', v_unit_id
        ));
        if v_unit_index = v_po_line.ordered_quantity then
          v_unit_share := v_share - v_unit_allocated;
        else
          v_unit_share := least(round(v_share / v_po_line.ordered_quantity, 2), v_share - v_unit_allocated);
          v_unit_allocated := v_unit_allocated + v_unit_share;
        end if;
        if v_unit_share > 0 then
          v_allocations := v_allocations || jsonb_build_array(jsonb_build_object(
            'line_number', v_receipt_line_number, 'amount_base', v_unit_share));
        end if;
      end loop;
    else
      v_receipt_line_number := v_receipt_line_number + 1;
      v_receipt_lines := v_receipt_lines || jsonb_build_array(jsonb_build_object(
        'line_number', v_receipt_line_number, 'purchase_order_line_id', v_po_line.id,
        'to_location_id', target_location_id, 'quantity', v_po_line.ordered_quantity));
      if v_share > 0 then
        v_allocations := v_allocations || jsonb_build_array(jsonb_build_object(
          'line_number', v_receipt_line_number, 'amount_base', v_share));
      end if;
    end if;
  end loop;

  if v_shipping > 0 and jsonb_array_length(v_allocations) > 0 then
    v_expenses := jsonb_build_array(jsonb_build_object(
      'kind', 'freight',
      'description', case when v_mode = 'by_value'
        then 'Envío prorrateado por valor'
        else 'Envío prorrateado por unidad'
      end,
      'amount_base', v_shipping,
      'payable_to_supplier', coalesce(shipping_payable_to_supplier, true),
      'allocations', v_allocations
    ));
  end if;

  v_receipt_id := erp.post_purchase_receipt(
    v_po_id,
    operation_key || ':receipt',
    operation_reason,
    v_receipt_lines,
    v_expenses,
    coalesce(create_payable, true)
  );

  select * into v_receipt
    from erp.purchase_receipts
   where id = v_receipt_id and organization_id = v_org;

  v_result := jsonb_build_object(
    'purchase_order_id', v_po_id,
    'receipt_id', v_receipt_id,
    'goods_total_base', v_receipt.goods_total_base,
    'expense_total_base', v_receipt.expense_total_base,
    'landed_total_base', v_receipt.landed_total_base
  );
  insert into erp.direct_purchase_commands(organization_id, branch_id, operation_key, request_hash, result)
  values (v_org, target_branch_id, operation_key, v_request_hash, v_result);
  return v_result;
end;
$$;

revoke all on function erp.create_and_receive_purchase(
  uuid, uuid, uuid, text, uuid, text, text, jsonb, numeric, text, boolean, boolean
) from public, anon, service_role;
grant execute on function erp.create_and_receive_purchase(
  uuid, uuid, uuid, text, uuid, text, text, jsonb, numeric, text, boolean, boolean
) to authenticated;

-- ============================================================================
-- 4. Payment Method Installment Plans (Credit Card Installments) & Payment columns
-- ============================================================================
create table if not exists erp.payment_method_installment_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references erp.organizations(id) on delete restrict,
  payment_method_id uuid not null,
  installment_count integer not null check (installment_count between 1 and 60),
  surcharge_percent numeric(9, 4) not null default 0 check (
    surcharge_percent <> 'NaN'::numeric and surcharge_percent >= 0 and surcharge_percent <= 500
  ),
  label text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict,
  updated_by uuid references auth.users(id) on delete restrict,
  foreign key (payment_method_id, organization_id)
    references erp.payment_methods(id, organization_id) on delete restrict,
  unique (organization_id, payment_method_id, installment_count)
);

alter table erp.payment_method_installment_plans enable row level security;
drop policy if exists payment_method_installment_plans_select on erp.payment_method_installment_plans;
create policy payment_method_installment_plans_select on erp.payment_method_installment_plans
  for select to authenticated
  using (
    organization_id = erp.current_organization_id()
    and (
      erp.has_permission('pricing.view')
      or erp.has_permission('pricing.manage')
      or erp.has_permission('sales.create')
      or erp.has_permission('sales.view')
      or erp.has_permission('configuration.view')
      or erp.has_permission('configuration.manage')
      or erp.has_permission('system.manage')
      or exists (
        select 1 from erp.branches b
         where b.organization_id = erp.current_organization_id()
           and b.is_active
           and (
             erp.has_permission('sales.create', b.id)
             or erp.has_permission('sales.view', b.id)
           )
      )
    )
  );
revoke all on erp.payment_method_installment_plans from public, anon, authenticated, service_role;
grant select on erp.payment_method_installment_plans to authenticated;

-- Seed default 1/3/6 installment plans for existing card payment methods (idempotent)
insert into erp.payment_method_installment_plans(
  organization_id, payment_method_id, installment_count, surcharge_percent, label, is_active
)
select pm.organization_id, pm.id, p.cnt, 0, p.lbl, true
  from erp.payment_methods pm
 cross join (values (1, '1 pago'), (3, '3 cuotas'), (6, '6 cuotas')) as p(cnt, lbl)
 where pm.settlement_kind = 'card'
   and pm.is_active
on conflict (organization_id, payment_method_id, installment_count) do nothing;

alter table erp.payments add column if not exists installment_count integer not null default 1;
alter table erp.payments add column if not exists surcharge_percent numeric(9, 4) not null default 0;
alter table erp.payments add column if not exists surcharge_amount numeric(18, 4) not null default 0;

do $$ begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'payments_installment_count_check'
       and conrelid = 'erp.payments'::regclass
  ) then
    alter table erp.payments add constraint payments_installment_count_check
      check (installment_count between 1 and 60);
  end if;
  if not exists (
    select 1 from pg_constraint
     where conname = 'payments_surcharge_check'
       and conrelid = 'erp.payments'::regclass
  ) then
    alter table erp.payments add constraint payments_surcharge_check
      check (
        surcharge_percent <> 'NaN'::numeric and surcharge_percent >= 0 and surcharge_percent <= 500
        and surcharge_amount <> 'NaN'::numeric and surcharge_amount >= 0
      );
  end if;
end $$;

grant select (installment_count, surcharge_percent, surcharge_amount)
  on erp.payments to authenticated;

create or replace function erp.list_payment_methods_with_plans()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if not (
    erp.has_permission('pricing.view')
    or erp.has_permission('pricing.manage')
    or erp.has_permission('sales.create')
    or erp.has_permission('sales.view')
    or erp.has_permission('configuration.view')
    or erp.has_permission('configuration.manage')
    or erp.has_permission('system.manage')
    or exists (
      select 1 from erp.branches b
       where b.organization_id = v_org
         and b.is_active
         and (
           erp.has_permission('sales.create', b.id)
           or erp.has_permission('sales.view', b.id)
         )
    )
  ) then
    raise exception using errcode = '42501', message = 'permission required to read payment methods';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', pm.id,
        'code', pm.code,
        'name', pm.name,
        'settlement_kind', pm.settlement_kind,
        'requires_cash_session', pm.requires_cash_session,
        'surcharge_percent', pm.surcharge_percent,
        'max_installments', pm.max_installments,
        'is_active', pm.is_active,
        'installment_plans', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', pl.id,
              'installment_count', pl.installment_count,
              'surcharge_percent', pl.surcharge_percent,
              'label', pl.label,
              'is_active', pl.is_active
            ) order by pl.installment_count asc
          )
          from erp.payment_method_installment_plans pl
         where pl.organization_id = v_org
           and pl.payment_method_id = pm.id
        ), '[]'::jsonb)
      ) order by pm.name asc
    )
    from erp.payment_methods pm
   where pm.organization_id = v_org
     and pm.is_active
  ), '[]'::jsonb);
end;
$$;

revoke all on function erp.list_payment_methods_with_plans() from public, anon, service_role;
grant execute on function erp.list_payment_methods_with_plans() to authenticated;

create or replace function erp.save_payment_method_installment_plan(
  p_payment_method_id uuid,
  p_installment_count integer,
  p_surcharge_percent numeric,
  p_label text default null,
  p_is_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_id uuid;
  v_surcharge numeric(9, 4) := round(coalesce(p_surcharge_percent, 0), 4);
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if not (
    erp.has_permission('configuration.manage')
    or erp.has_permission('pricing.manage')
    or erp.has_permission('system.manage')
  ) then
    raise exception using errcode = '42501',
      message = 'configuration.manage or pricing.manage permission required';
  end if;
  if p_installment_count is null or p_installment_count < 1 or p_installment_count > 60 then
    raise exception using errcode = '22023', message = 'installment count must be between 1 and 60';
  end if;
  if v_surcharge < 0 or v_surcharge > 500 or v_surcharge = 'NaN'::numeric then
    raise exception using errcode = '22023', message = 'surcharge percent must be between 0 and 500';
  end if;
  if not exists (
    select 1 from erp.payment_methods pm
     where pm.id = p_payment_method_id
       and pm.organization_id = v_org
       and pm.is_active
  ) then
    raise exception using errcode = 'P0002', message = 'active payment method not found';
  end if;

  insert into erp.payment_method_installment_plans(
    organization_id, payment_method_id, installment_count, surcharge_percent,
    label, is_active, created_by, updated_by
  ) values (
    v_org, p_payment_method_id, p_installment_count, v_surcharge,
    nullif(btrim(p_label), ''), coalesce(p_is_active, true), auth.uid(), auth.uid()
  )
  on conflict (organization_id, payment_method_id, installment_count) do update set
    surcharge_percent = excluded.surcharge_percent,
    label = coalesce(excluded.label, payment_method_installment_plans.label),
    is_active = excluded.is_active,
    updated_at = now(),
    updated_by = auth.uid()
  returning id into v_id;

  update erp.payment_methods pm
     set max_installments = greatest(pm.max_installments, p_installment_count),
         updated_at = now()
   where pm.id = p_payment_method_id
     and pm.organization_id = v_org
     and coalesce(p_is_active, true);

  insert into erp.audit_events(
    organization_id, actor_user_id, schema_name, table_name, record_id, action, new_values
  ) values (
    v_org, auth.uid(), 'erp', 'payment_method_installment_plans', v_id::text, 'update',
    jsonb_build_object(
      'payment_method_id', p_payment_method_id,
      'installment_count', p_installment_count,
      'surcharge_percent', v_surcharge,
      'is_active', coalesce(p_is_active, true)
    )
  );

  return v_id;
end;
$$;

revoke all on function erp.save_payment_method_installment_plan(uuid, integer, numeric, text, boolean)
  from public, anon, service_role;
grant execute on function erp.save_payment_method_installment_plan(uuid, integer, numeric, text, boolean)
  to authenticated;

-- ============================================================================
-- 5. Sale Shipping Records (append-only) + POS v2 installments & shipping support
-- ============================================================================
create table if not exists erp.sale_shipping_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references erp.organizations(id) on delete restrict,
  branch_id uuid not null,
  sale_id uuid not null,
  charged_amount_ars numeric(18, 4) not null default 0 check (
    charged_amount_ars <> 'NaN'::numeric and charged_amount_ars >= 0
  ),
  internal_cost_ars numeric(18, 4) not null default 0 check (
    internal_cost_ars <> 'NaN'::numeric and internal_cost_ars >= 0
  ),
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict,
  unique (sale_id),
  foreign key (sale_id, organization_id, branch_id)
    references erp.sales(id, organization_id, branch_id) on delete restrict
);

alter table erp.sale_shipping_records enable row level security;
drop policy if exists sale_shipping_records_select on erp.sale_shipping_records;
create policy sale_shipping_records_select on erp.sale_shipping_records
  for select to authenticated
  using (
    organization_id = erp.current_organization_id()
    and erp.has_permission('sales.view', branch_id)
  );
revoke all on erp.sale_shipping_records from public, anon, authenticated, service_role;
grant select (id, organization_id, branch_id, sale_id, charged_amount_ars, notes, created_at, created_by)
  on erp.sale_shipping_records to authenticated;

drop trigger if exists sale_shipping_records_immutable on erp.sale_shipping_records;
create trigger sale_shipping_records_immutable
  before update or delete on erp.sale_shipping_records
  for each row execute function erp.prevent_fact_mutation();

-- Extend private record_sale_payment_core with installment metadata while preserving 7-arg signature
create or replace function erp.record_sale_payment_core(
  target_sale_id uuid,
  target_payment_method_id uuid,
  target_cash_session_id uuid,
  payment_amount numeric,
  operation_key text,
  operation_reason text,
  provider_reference text,
  p_installment_count integer,
  p_surcharge_percent numeric,
  p_surcharge_amount numeric
)
returns uuid
language plpgsql
security definer
set search_path = erp, pg_catalog, pg_temp
as $$
declare
  actor_organization_id uuid := erp.current_organization_id();
  sale_row erp.sales%rowtype;
  payment_id uuid;
  method_requires_cash boolean;
  operation_hash text;
  paid_total numeric(18,4);
  receivable_row erp.customer_receivables%rowtype;
  movement_id uuid;
  next_payment_state erp.sale_payment_state;
  v_installments integer := coalesce(p_installment_count, 1);
  v_surcharge_pct numeric(9, 4) := round(coalesce(p_surcharge_percent, 0), 4);
  v_surcharge_amt numeric(18, 4) := round(coalesce(p_surcharge_amount, 0), 4);
begin
  select * into sale_row from erp.sales where id = target_sale_id and organization_id = actor_organization_id for update;
  if sale_row.id is null then raise exception using errcode = 'no_data_found', message = 'sale not found'; end if;
  if not erp.has_permission('sales.create', sale_row.branch_id) then
    raise exception using errcode = 'insufficient_privilege', message = 'sales.create permission is required';
  end if;
  if exists (
    select 1 from erp.sale_state_events
    where sale_id = target_sale_id and organization_id = actor_organization_id
      and sale_state = 'cancelled'
  ) then
    raise exception using errcode = 'object_not_in_prerequisite_state', message = 'cancelled sale cannot receive payments';
  end if;
  if payment_amount is null or payment_amount = 'NaN'::numeric or payment_amount <= 0
    or nullif(btrim(operation_key), '') is null or nullif(btrim(operation_reason), '') is null then
    raise exception using errcode = 'invalid_parameter_value', message = 'positive payment and operation data are required';
  end if;
  if v_installments < 1 or v_installments > 60 or v_surcharge_pct < 0 or v_surcharge_amt < 0 then
    raise exception using errcode = 'invalid_parameter_value', message = 'invalid installment or surcharge metadata';
  end if;
  select requires_cash_session into method_requires_cash from erp.payment_methods
  where id = target_payment_method_id and organization_id = actor_organization_id and is_active;
  if method_requires_cash is null then
    raise exception using errcode = 'foreign_key_violation', message = 'active payment method not found';
  end if;
  if method_requires_cash and target_cash_session_id is null then
    raise exception using errcode = 'invalid_parameter_value', message = 'payment method requires an open cash session';
  end if;
  if not method_requires_cash and target_cash_session_id is not null then
    raise exception using errcode = 'invalid_parameter_value', message = 'non-cash payment method cannot reference a cash session';
  end if;
  if target_cash_session_id is not null and (
    not exists (
      select 1 from erp.cash_sessions
       where id = target_cash_session_id
         and organization_id = actor_organization_id
         and branch_id = sale_row.branch_id
    )
    or exists (select 1 from erp.cash_closures where cash_session_id = target_cash_session_id)
  ) then
    raise exception using errcode = 'object_not_in_prerequisite_state', message = 'open branch cash session is required';
  end if;
  if target_cash_session_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(
      actor_organization_id::text || ':cash-session:' || target_cash_session_id::text, 0
    ));
    if exists (select 1 from erp.cash_closures where cash_session_id = target_cash_session_id) then
      raise exception using errcode = 'object_not_in_prerequisite_state', message = 'open branch cash session is required';
    end if;
  end if;
  operation_hash := md5((jsonb_build_object(
    'sale_id', target_sale_id,
    'method_id', target_payment_method_id,
    'session_id', target_cash_session_id,
    'amount', payment_amount,
    'reason', operation_reason,
    'provider_reference', provider_reference
  ) || case when v_installments <> 1 or v_surcharge_pct <> 0 or v_surcharge_amt <> 0 then
    jsonb_build_object('installment_count', v_installments, 'surcharge_percent', v_surcharge_pct,
      'surcharge_amount', v_surcharge_amt) else '{}'::jsonb end)::text);
  select id into payment_id from erp.payments
  where organization_id = actor_organization_id and branch_id = sale_row.branch_id
    and idempotency_key = operation_key and request_hash = operation_hash;
  if payment_id is not null then return payment_id; end if;
  select coalesce(sum(amount), 0) into paid_total from erp.payments
  where sale_id = target_sale_id and organization_id = actor_organization_id;
  if paid_total + payment_amount > sale_row.total_amount then
    raise exception using errcode = 'check_violation', message = 'payment exceeds outstanding sale amount';
  end if;
  perform set_config('erp.operation_reason', operation_reason, true);
  insert into erp.payments (
    organization_id, branch_id, sale_id, payment_method_id, cash_session_id,
    currency_code, amount, amount_base, provider_reference,
    installment_count, surcharge_percent, surcharge_amount,
    idempotency_key, request_hash, reason, actor_id
  ) values (
    actor_organization_id, sale_row.branch_id, target_sale_id, target_payment_method_id,
    target_cash_session_id, sale_row.currency_code, payment_amount,
    round(payment_amount * sale_row.exchange_rate, 4), nullif(btrim(provider_reference), ''),
    v_installments, v_surcharge_pct, v_surcharge_amt,
    operation_key, operation_hash, operation_reason, auth.uid()
  ) returning id into payment_id;
  if method_requires_cash then
    insert into erp.cash_movements (
      organization_id, branch_id, cash_session_id, kind, currency_code, amount,
      payment_id, idempotency_key, request_hash, reason, actor_id
    ) values (
      actor_organization_id, sale_row.branch_id, target_cash_session_id, 'payment',
      sale_row.currency_code, payment_amount, payment_id, operation_key || ':cash',
      operation_hash, operation_reason, auth.uid()
    ) returning id into movement_id;
  end if;
  select * into receivable_row from erp.customer_receivables
  where sale_id = target_sale_id and organization_id = actor_organization_id;
  if receivable_row.id is not null then
    insert into erp.customer_account_entries (
      organization_id, branch_id, customer_id, receivable_id, payment_id,
      amount_base_delta, entry_kind, actor_id
    ) values (
      actor_organization_id, sale_row.branch_id, receivable_row.customer_id,
      receivable_row.id, payment_id, -round(payment_amount * sale_row.exchange_rate, 4),
      'payment', auth.uid()
    );
  end if;
  next_payment_state := case
    when paid_total + payment_amount = sale_row.total_amount then 'paid'::erp.sale_payment_state
    else 'partial'::erp.sale_payment_state
  end;
  if next_payment_state is distinct from (
    select event.payment_state from erp.sale_state_events event
    where event.sale_id = target_sale_id and event.payment_state is not null
    order by event.event_sequence desc limit 1
  ) then
    insert into erp.sale_state_events (
      organization_id, sale_id, branch_id, payment_state, idempotency_key, reason, actor_id
    ) values (
      actor_organization_id, target_sale_id, sale_row.branch_id, next_payment_state,
      operation_key || ':state', operation_reason, auth.uid()
    );
  end if;
  return payment_id;
end;
$$;

revoke all on function erp.record_sale_payment_core(
  uuid, uuid, uuid, numeric, text, text, text, integer, numeric, numeric
) from public, anon, authenticated, service_role;

create or replace function erp.record_sale_payment_core(
  target_sale_id uuid,
  target_payment_method_id uuid,
  target_cash_session_id uuid,
  payment_amount numeric,
  operation_key text,
  operation_reason text,
  provider_reference text default null
)
returns uuid
language sql
security definer
set search_path = erp, pg_catalog, pg_temp
as $$
  select erp.record_sale_payment_core(
    target_sale_id,
    target_payment_method_id,
    target_cash_session_id,
    payment_amount,
    operation_key,
    operation_reason,
    provider_reference,
    1,
    0::numeric,
    0::numeric
  );
$$;

revoke all on function erp.record_sale_payment_core(
  uuid, uuid, uuid, numeric, text, text, text
) from public, anon, authenticated, service_role;

-- Update private create_sale_core to allow server-generated shipping/surcharge charges and pass installment metadata
create or replace function erp.create_sale_core(
  p_origin text,
  p_pricing_version text,
  p_target_branch_id uuid,
  p_target_customer_id uuid,
  p_sale_currency text,
  p_target_exchange_snapshot_id uuid,
  p_operation_key text,
  p_operation_reason text,
  p_lines jsonb,
  p_payment_lines jsonb default '[]'::jsonb,
  p_target_reservation_batch_id uuid default null,
  p_raw_request_hash text default null
)
returns uuid
language plpgsql
security definer
set search_path = erp, pg_catalog, pg_temp
as $$
declare
  actor_organization_id uuid := erp.current_organization_id();
  v_core_sale_id uuid;
  posted_stock_document_id uuid;
  exchange_rate_value numeric(24, 10);
  operation_hash text;
  line jsonb;
  payment_line jsonb;
  line_id uuid;
  line_no integer := 0;
  line_kind erp.sale_line_kind;
  quantity_value numeric(18, 4);
  unit_price_value numeric(18, 4);
  unit_gross_value numeric(18, 4);
  discount_value numeric(18, 4);
  gross_discount_value numeric(18, 4);
  net_subtotal_value numeric(18, 4);
  tax_rate_value numeric(7, 4);
  tax_value numeric(18, 4);
  line_total_value numeric(18, 4);
  subtotal_accum numeric(18, 4) := 0;
  discount_accum numeric(18, 4) := 0;
  tax_accum numeric(18, 4) := 0;
  total_accum numeric(18, 4) := 0;
  stock_lines jsonb := '[]'::jsonb;
  payment_total numeric(18, 4) := 0;
  receivable_id uuid;
  parsed_product_id uuid;
  parsed_variant_id uuid;
  parsed_inventory_unit_id uuid;
  parsed_location_id uuid;
  v_raw_val numeric;
  v_product_ids uuid[];
  v_variant_ids uuid[];
begin
  if p_origin not in ('pos_v2', 'web_order', 'legacy_internal') then
    raise exception using errcode = 'invalid_parameter_value', message = 'invalid sale origin';
  end if;
  if p_pricing_version not in ('v1', 'v2') then
    raise exception using errcode = 'invalid_parameter_value', message = 'invalid pricing version';
  end if;
  if p_origin = 'pos_v2' and p_pricing_version <> 'v2' then
    raise exception using errcode = 'invalid_parameter_value', message = 'pos origin requires pricing version v2';
  end if;

  if actor_organization_id is null or not erp.has_permission('sales.create', p_target_branch_id) then
    raise exception using errcode = 'insufficient_privilege', message = 'sales.create permission is required';
  end if;

  if p_target_branch_id is null then
    raise exception using errcode = 'invalid_parameter_value', message = 'target branch is required';
  end if;

  if nullif(btrim(p_operation_key), '') is null then
    raise exception using errcode = 'invalid_parameter_value', message = 'operation key is required';
  end if;

  if nullif(btrim(p_operation_reason), '') is null then
    raise exception using errcode = 'invalid_parameter_value', message = 'operation reason is required';
  end if;

  operation_hash := coalesce(
    p_raw_request_hash,
    md5(jsonb_build_object(
      'branch_id', p_target_branch_id,
      'customer_id', p_target_customer_id,
      'currency', upper(btrim(coalesce(p_sale_currency, ''))),
      'snapshot_id', p_target_exchange_snapshot_id,
      'reason', p_operation_reason,
      'lines', p_lines,
      'payments', p_payment_lines,
      'reservation_id', p_target_reservation_batch_id
    )::text)
  );

  perform pg_advisory_xact_lock(hashtextextended(actor_organization_id::text || ':' || p_target_branch_id::text, 0));

  select s.id into v_core_sale_id
    from erp.sales s
   where s.organization_id = actor_organization_id
     and s.branch_id = p_target_branch_id
     and s.idempotency_key = p_operation_key;

  if v_core_sale_id is not null then
    if exists (
      select 1 from erp.sales s
       where s.id = v_core_sale_id and s.request_hash = operation_hash
    ) then
      return v_core_sale_id;
    else
      raise exception using errcode = 'unique_violation',
        message = 'idempotency key is already used by another request';
    end if;
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 250 then
    raise exception using errcode = 'invalid_parameter_value', message = 'between 1 and 250 sale lines are required';
  end if;

  if p_payment_lines is null or jsonb_typeof(p_payment_lines) <> 'array' or jsonb_array_length(p_payment_lines) > 20 then
    raise exception using errcode = 'invalid_parameter_value', message = 'payment lines must be a JSON array with up to 20 lines';
  end if;

  if pg_column_size(p_lines) > 1048576 or pg_column_size(p_payment_lines) > 1048576
     or pg_column_size(p_lines) + pg_column_size(p_payment_lines) > 1048576 then
    raise exception using errcode = 'program_limit_exceeded', message = 'request payload exceeds 1 MiB limit';
  end if;

  select rate_to_base into exchange_rate_value
    from erp.exchange_rate_snapshots
   where id = p_target_exchange_snapshot_id
     and organization_id = actor_organization_id
     and quote_currency = upper(btrim(coalesce(p_sale_currency, '')));

  if exchange_rate_value is null then
    raise exception using errcode = 'foreign_key_violation', message = 'matching exchange-rate snapshot is required';
  end if;

  if p_target_customer_id is not null and not exists (
    select 1 from erp.customers where id = p_target_customer_id and organization_id = actor_organization_id and is_active
  ) then
    raise exception using errcode = 'foreign_key_violation', message = 'active customer not found';
  end if;

  select array_agg(p_id order by p_id) into v_product_ids
    from (select distinct nullif(line_item->>'product_id', '')::uuid as p_id from jsonb_array_elements(p_lines) line_item) sub
   where p_id is not null;

  select array_agg(v_id order by v_id) into v_variant_ids
    from (select distinct nullif(line_item->>'variant_id', '')::uuid as v_id from jsonb_array_elements(p_lines) line_item) sub
   where v_id is not null;

  if v_product_ids is not null and array_length(v_product_ids, 1) > 0 then
    for i in 1 .. array_length(v_product_ids, 1) loop
      perform pg_advisory_xact_lock(hashtext(actor_organization_id::text), hashtext(v_product_ids[i]::text));
    end loop;
    perform 1 from erp.products
     where id = any(v_product_ids) and organization_id = actor_organization_id
     order by id
     for share;
  end if;

  if v_variant_ids is not null and array_length(v_variant_ids, 1) > 0 then
    perform 1 from erp.product_variants
     where id = any(v_variant_ids) and organization_id = actor_organization_id
     order by id
     for share;
  end if;

  for line in select value from jsonb_array_elements(p_lines) loop
    line_no := line_no + 1;
    if jsonb_typeof(line) <> 'object' then
      raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
    end if;

    begin
      line_kind := (line->>'kind')::erp.sale_line_kind;
      parsed_product_id := nullif(line->>'product_id', '')::uuid;
      parsed_variant_id := nullif(line->>'variant_id', '')::uuid;
      parsed_inventory_unit_id := nullif(line->>'inventory_unit_id', '')::uuid;
      parsed_location_id := nullif(line->>'from_location_id', '')::uuid;
    exception when others then
      raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
    end;

    if p_pricing_version = 'v2'
       and line_kind = 'free_concept'
       and current_setting('erp.allow_pos_v2_system_charges', true) is distinct from 'on' then
      raise exception using errcode = 'feature_not_supported',
        message = 'free_concept lines are not permitted for POS v2 sales';
    end if;

    begin
      v_raw_val := (line->>'quantity')::numeric;
    exception when others then
      raise exception using errcode = 'invalid_parameter_value', message = format('sale line %s quantity must be positive', line_no);
    end;
    if v_raw_val is null or v_raw_val <= 0 or v_raw_val = 'NaN'::numeric
       or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
       or v_raw_val <> round(v_raw_val, 4) then
      raise exception using errcode = 'invalid_parameter_value',
        message = format('sale line %s quantity must be positive', line_no);
    end if;
    quantity_value := v_raw_val;

    if p_pricing_version = 'v1' then
      begin
        v_raw_val := (line->>'unit_price')::numeric;
      exception when others then
        raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
      end;
      if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s unit price must be non-negative with at most 4 decimal places', line_no);
      end if;
      unit_price_value := v_raw_val;

      v_raw_val := coalesce(nullif(line->>'discount_amount', '')::numeric, 0);
      if v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s discount must be non-negative with at most 4 decimal places', line_no);
      end if;
      discount_value := v_raw_val;

      v_raw_val := coalesce(nullif(line->>'tax_rate_percent', '')::numeric, 0);
      if v_raw_val < 0 or v_raw_val > 100 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s tax rate must be between 0 and 100 with at most 4 decimal places', line_no);
      end if;
      tax_rate_value := v_raw_val;

      v_raw_val := coalesce(nullif(line->>'tax_amount', '')::numeric, 0);
      if v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s tax amount must be non-negative with at most 4 decimal places', line_no);
      end if;
      tax_value := v_raw_val;

      line_total_value := round(quantity_value * unit_price_value, 4) - discount_value + tax_value;
      subtotal_accum := subtotal_accum + round(quantity_value * unit_price_value, 4);
      discount_accum := discount_accum + discount_value;
      tax_accum := tax_accum + tax_value;
      total_accum := total_accum + line_total_value;
    else
      begin
        v_raw_val := (line->>'unit_gross_price')::numeric;
      exception when others then
        raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
      end;
      if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s unit gross price must be non-negative with at most 4 decimal places', line_no);
      end if;
      unit_gross_value := v_raw_val;
      if unit_gross_value > 1000000000 then
        raise exception using errcode = 'invalid_parameter_value', message = 'POS amount exceeds maximum of 1000000000 ARS';
      end if;

      v_raw_val := coalesce(nullif(line->>'gross_discount_amount', '')::numeric, 0);
      if v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s gross discount must be non-negative with at most 4 decimal places', line_no);
      end if;
      gross_discount_value := v_raw_val;

      v_raw_val := coalesce(nullif(line->>'tax_rate_percent', '')::numeric, 0);
      if v_raw_val < 0 or v_raw_val > 100 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s tax rate must be between 0 and 100 with at most 4 decimal places', line_no);
      end if;
      tax_rate_value := v_raw_val;

      begin
        v_raw_val := (line->>'net_subtotal_amount')::numeric;
      exception when others then
        raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
      end;
      if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s net subtotal must be non-negative with at most 4 decimal places', line_no);
      end if;
      net_subtotal_value := v_raw_val;

      begin
        v_raw_val := (line->>'discount_amount')::numeric;
      exception when others then
        raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
      end;
      if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s net discount must be non-negative with at most 4 decimal places', line_no);
      end if;
      discount_value := v_raw_val;

      begin
        v_raw_val := (line->>'tax_amount')::numeric;
      exception when others then
        raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
      end;
      if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s tax amount must be non-negative with at most 4 decimal places', line_no);
      end if;
      tax_value := v_raw_val;

      begin
        v_raw_val := (line->>'line_total')::numeric;
      exception when others then
        raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
      end;
      if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value',
          message = format('sale line %s line total must be non-negative with at most 4 decimal places', line_no);
      end if;
      line_total_value := v_raw_val;

      subtotal_accum := subtotal_accum + net_subtotal_value;
      discount_accum := discount_accum + discount_value;
      tax_accum := tax_accum + tax_value;
      total_accum := total_accum + line_total_value;
    end if;
  end loop;

  if total_accum < 0 then
    raise exception using errcode = 'check_violation', message = 'sale total cannot be negative';
  end if;
  if p_pricing_version = 'v2' and total_accum > 1000000000 then
    raise exception using errcode = 'invalid_parameter_value', message = 'POS total exceeds maximum of 1000000000 ARS';
  end if;

  for payment_line in select value from jsonb_array_elements(p_payment_lines) loop
    if jsonb_typeof(payment_line) <> 'object' then
      raise exception using errcode = 'invalid_parameter_value', message = 'invalid payment line';
    end if;

    begin
      v_raw_val := (payment_line->>'amount')::numeric;
      perform (payment_line->>'payment_method_id')::uuid;
      perform nullif(payment_line->>'cash_session_id', '')::uuid;
    exception when others then
      raise exception using errcode = 'invalid_parameter_value', message = 'invalid payment line';
    end;

    if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
       or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
       or v_raw_val <> round(v_raw_val, 4) then
      raise exception using errcode = 'invalid_parameter_value',
        message = 'payment amount must be non-negative with at most 4 decimal places';
    end if;
    payment_total := payment_total + v_raw_val;
  end loop;

  if payment_total > total_accum then
    raise exception using errcode = 'check_violation', message = 'payments cannot exceed sale total';
  end if;
  if payment_total < total_accum and p_target_customer_id is null then
    raise exception using errcode = 'check_violation', message = 'partial sales require a customer receivable';
  end if;

  perform set_config('erp.operation_reason', p_operation_reason, true);

  insert into erp.sales (
    organization_id, branch_id, customer_id, currency_code, exchange_snapshot_id,
    exchange_rate, idempotency_key, request_hash, reason, subtotal_amount,
    discount_amount, tax_amount, total_amount, confirmed_by, pricing_version
  ) values (
    actor_organization_id, p_target_branch_id, p_target_customer_id, upper(btrim(p_sale_currency)),
    p_target_exchange_snapshot_id, exchange_rate_value, p_operation_key, operation_hash,
    p_operation_reason, subtotal_accum, discount_accum, tax_accum, total_accum, auth.uid(),
    p_pricing_version
  ) returning id into v_core_sale_id;

  line_no := 0;
  for line in select value from jsonb_array_elements(p_lines) loop
    line_no := line_no + 1;
    line_kind := (line->>'kind')::erp.sale_line_kind;
    quantity_value := (line->>'quantity')::numeric;
    parsed_product_id := case when line_kind = 'free_concept' then null else (line->>'product_id')::uuid end;
    parsed_variant_id := nullif(line->>'variant_id', '')::uuid;
    parsed_inventory_unit_id := nullif(line->>'inventory_unit_id', '')::uuid;
    parsed_location_id := nullif(line->>'from_location_id', '')::uuid;

    if p_pricing_version = 'v1' then
      unit_price_value := (line->>'unit_price')::numeric;
      discount_value := coalesce(nullif(line->>'discount_amount', '')::numeric, 0);
      tax_rate_value := coalesce(nullif(line->>'tax_rate_percent', '')::numeric, 0);
      tax_value := coalesce(nullif(line->>'tax_amount', '')::numeric, 0);
      line_total_value := round(quantity_value * unit_price_value, 4) - discount_value + tax_value;

      insert into erp.sale_lines (
        organization_id, sale_id, branch_id, line_number, kind, product_id, variant_id,
        inventory_unit_id, from_location_id, description, quantity, unit_price,
        discount_amount, tax_rate_percent, tax_amount, line_total, pricing_version
      ) values (
        actor_organization_id, v_core_sale_id, p_target_branch_id, line_no, line_kind,
        parsed_product_id, parsed_variant_id, parsed_inventory_unit_id, parsed_location_id,
        coalesce(nullif(btrim(line->>'description'), ''), 'Concepto de venta'),
        quantity_value, unit_price_value, discount_value, tax_rate_value, tax_value,
        line_total_value, 'v1'
      ) returning id into line_id;

      if discount_value > 0 then
        insert into erp.sale_discount_authorizations (
          organization_id, sale_id, sale_line_id, authorized_amount, reason, authorized_by
        ) values (
          actor_organization_id, v_core_sale_id, line_id, discount_value, btrim(line->>'discount_reason'), auth.uid()
        );
      end if;
    else
      unit_gross_value := (line->>'unit_gross_price')::numeric;
      gross_discount_value := coalesce(nullif(line->>'gross_discount_amount', '')::numeric, 0);
      tax_rate_value := coalesce(nullif(line->>'tax_rate_percent', '')::numeric, 0);
      net_subtotal_value := (line->>'net_subtotal_amount')::numeric;
      discount_value := (line->>'discount_amount')::numeric;
      tax_value := (line->>'tax_amount')::numeric;
      line_total_value := (line->>'line_total')::numeric;
      unit_price_value := round(net_subtotal_value / quantity_value, 4);

      insert into erp.sale_lines (
        organization_id, sale_id, branch_id, line_number, kind, product_id, variant_id,
        inventory_unit_id, from_location_id, description, quantity, unit_price,
        unit_gross_price, net_subtotal_amount, gross_discount_amount,
        discount_amount, tax_rate_percent, tax_amount, line_total, pricing_version
      ) values (
        actor_organization_id, v_core_sale_id, p_target_branch_id, line_no, line_kind,
        parsed_product_id, parsed_variant_id, parsed_inventory_unit_id, parsed_location_id,
        coalesce(nullif(btrim(line->>'description'), ''), 'Concepto de venta'),
        quantity_value, unit_price_value,
        unit_gross_value, net_subtotal_value, gross_discount_value,
        discount_value, tax_rate_value, tax_value, line_total_value, 'v2'
      ) returning id into line_id;

      if gross_discount_value > 0 then
        insert into erp.sale_discount_authorizations (
          organization_id, sale_id, sale_line_id, authorized_amount, reason, authorized_by
        ) values (
          actor_organization_id, v_core_sale_id, line_id, gross_discount_value, btrim(line->>'discount_reason'), auth.uid()
        );
      end if;
    end if;

    if line_kind = 'product' then
      stock_lines := stock_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'product_id', line->>'product_id',
        'variant_id', nullif(line->>'variant_id', ''),
        'inventory_unit_id', nullif(line->>'inventory_unit_id', ''),
        'from_location_id', line->>'from_location_id',
        'quantity', quantity_value
      )));
    end if;
  end loop;

  if jsonb_array_length(stock_lines) > 0 then
    if p_target_reservation_batch_id is null then
      posted_stock_document_id := erp.post_stock_document(
        'sale', p_target_branch_id, p_operation_key || ':stock',
        p_operation_reason, stock_lines, false, 'sale', v_core_sale_id
      );
    else
      if not exists (
        select 1 from erp.stock_reservation_batches batch
        where batch.id = p_target_reservation_batch_id
          and batch.organization_id = actor_organization_id
          and batch.branch_id = p_target_branch_id and batch.status = 'active'
      ) or exists (
        with sale_multiset as (
          select
            (item->>'from_location_id')::uuid as location_id,
            (item->>'product_id')::uuid as product_id,
            nullif(item->>'variant_id','')::uuid as variant_id,
            nullif(item->>'inventory_unit_id','')::uuid as inventory_unit_id,
            sum((item->>'quantity')::numeric) as quantity
          from jsonb_array_elements(stock_lines) item
          group by 1, 2, 3, 4
        ), reservation_multiset as (
          select location_id, product_id, variant_id, inventory_unit_id, sum(quantity) as quantity
          from erp.stock_reservations
          where batch_id = p_target_reservation_batch_id
          group by 1, 2, 3, 4
        )
        select 1 from (
          (select * from sale_multiset except select * from reservation_multiset)
          union all
          (select * from reservation_multiset except select * from sale_multiset)
        ) mismatch
      ) then
        raise exception using errcode = 'check_violation', message = 'sale product lines do not match the active reservation';
      end if;
      posted_stock_document_id := erp.fulfill_stock_reservation(
        p_target_reservation_batch_id, p_operation_key || ':stock', p_operation_reason
      );
    end if;

    perform set_config('erp.allow_sale_stock_link', 'on', true);
    update erp.sales set stock_document_id = posted_stock_document_id where id = v_core_sale_id;
    perform set_config('erp.allow_sale_stock_link', 'off', true);
  end if;

  insert into erp.sale_state_events (
    organization_id, sale_id, branch_id, sale_state, idempotency_key, reason, actor_id
  ) values (
    actor_organization_id, v_core_sale_id, p_target_branch_id, 'confirmed',
    p_operation_key || ':sale-state', p_operation_reason, auth.uid()
  );

  insert into erp.sale_state_events (
    organization_id, sale_id, branch_id, delivery_state, idempotency_key, reason, actor_id
  ) values (
    actor_organization_id, v_core_sale_id, p_target_branch_id, 'pending',
    p_operation_key || ':delivery-state', p_operation_reason, auth.uid()
  );

  if p_target_customer_id is not null and total_accum > 0 then
    insert into erp.customer_receivables (
      organization_id, branch_id, customer_id, sale_id, currency_code, original_amount, original_amount_base
    ) values (
      actor_organization_id, p_target_branch_id, p_target_customer_id, v_core_sale_id, upper(btrim(p_sale_currency)),
      total_accum, round(total_accum * exchange_rate_value, 4)
    ) returning id into receivable_id;

    insert into erp.customer_account_entries (
      organization_id, branch_id, customer_id, receivable_id, amount_base_delta, entry_kind, actor_id
    ) values (
      actor_organization_id, p_target_branch_id, p_target_customer_id, receivable_id,
      round(total_accum * exchange_rate_value, 4), 'sale', auth.uid()
    );
  end if;

  if jsonb_array_length(p_payment_lines) = 0 then
    insert into erp.sale_state_events (
      organization_id, sale_id, branch_id, payment_state, idempotency_key, reason, actor_id
    ) values (
      actor_organization_id, v_core_sale_id, p_target_branch_id, 'unpaid',
      p_operation_key || ':payment-state', p_operation_reason, auth.uid()
    );
  else
    line_no := 0;
    for payment_line in select value from jsonb_array_elements(p_payment_lines) loop
      line_no := line_no + 1;
      perform erp.record_sale_payment_core(
        v_core_sale_id,
        (payment_line->>'payment_method_id')::uuid,
        nullif(payment_line->>'cash_session_id', '')::uuid,
        (payment_line->>'amount')::numeric,
        p_operation_key || ':payment:' || line_no,
        p_operation_reason,
        payment_line->>'provider_reference',
        coalesce(nullif(payment_line->>'installment_count', '')::integer, 1),
        coalesce(nullif(payment_line->>'surcharge_percent', '')::numeric, 0),
        coalesce(nullif(payment_line->>'surcharge_amount', '')::numeric, 0)
      );
    end loop;
  end if;

  return v_core_sale_id;
end;
$$;

revoke all on function erp.create_sale_core(text, text, uuid, uuid, text, uuid, text, text, jsonb, jsonb, uuid, text)
  from public, anon, authenticated, service_role;

-- Extend create_sale_with_invoice with shipping & installment plans while preserving 10-arg signature
create or replace function erp.create_sale_with_invoice(
  target_branch_id uuid,
  target_customer_id uuid,
  sale_currency text,
  target_exchange_snapshot_id uuid,
  operation_key text,
  operation_reason text,
  lines jsonb,
  target_invoice_kind text,
  payment_lines jsonb,
  target_reservation_batch_id uuid,
  shipping_charged_ars numeric,
  shipping_cost_ars numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, extensions, pg_temp
as $$
declare
  current_org_id uuid := erp.current_organization_id();
  v_cmd_row erp.stage8_commands%rowtype;
  v_template_version_id uuid;
  v_sale_id uuid;
  v_document_id uuid;
  v_document_number text;
  v_next_number bigint;
  v_existing_max numeric;
  v_customer_snapshot jsonb;
  v_document_payload jsonb;
  v_request_payload jsonb;
  v_content_sha256 text;
  v_result_invoice_kind text;
  v_rate numeric(24, 10);

  line jsonb;
  payment_line jsonb;
  line_no integer := 0;
  line_kind erp.sale_line_kind;
  parsed_product_id uuid;
  parsed_variant_id uuid;
  parsed_inventory_unit_id uuid;
  parsed_location_id uuid;
  quantity_val numeric(18, 4);
  client_expected_price numeric(18, 4);
  client_expected_tax_rate numeric(7, 4);
  v_prod record;
  v_price jsonb;
  v_price_at timestamptz;
  v_server_gross numeric(18, 4);
  v_server_tax_rate numeric(7, 4);
  v_gross_line numeric(18, 4);
  v_gross_discount numeric(18, 4);
  v_net_subtotal numeric(18, 4);
  v_net_discount numeric(18, 4);
  v_tax_amount numeric(18, 4);
  v_line_total numeric(18, 4);
  v_v2_lines jsonb := '[]'::jsonb;
  v_enriched_payments jsonb := '[]'::jsonb;
  v_base_subtotal numeric(18, 4) := 0;
  v_shipping_charged numeric(18, 4);
  v_shipping_cost numeric(18, 4);
  v_pm_id uuid;
  v_pm_row erp.payment_methods%rowtype;
  v_installments integer;
  v_plan_surcharge numeric(9, 4);
  v_surcharge_amount numeric(18, 4);
  v_payment_amount numeric(18, 4);
  v_has_system_charges boolean := false;
  persisted_lines jsonb;
  persisted_payments jsonb;

  v_product_ids uuid[];
  v_variant_ids uuid[];
  v_raw_val numeric;
  v_raw_text text;
begin
  if current_org_id is null
    or not erp.has_permission('sales.create', target_branch_id)
    or not erp.has_permission('documents.issue', target_branch_id)
    or target_invoice_kind is null
    or target_invoice_kind not in ('fiscal', 'non_fiscal')
    or nullif(btrim(operation_key), '') is null
    or nullif(btrim(operation_reason), '') is null then
    raise exception using errcode = 'insufficient_privilege',
      message = 'sales.create, documents.issue, invoice type, operation key and reason are required';
  end if;

  if lines is null or jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) = 0 or jsonb_array_length(lines) > 250 then
    raise exception using errcode = 'invalid_parameter_value', message = 'between 1 and 250 sale lines are required';
  end if;

  if payment_lines is null or jsonb_typeof(payment_lines) <> 'array' or jsonb_array_length(payment_lines) > 20 then
    raise exception using errcode = 'invalid_parameter_value', message = 'maximum of 20 payment lines allowed';
  end if;

  if pg_column_size(lines) > 1048576 or pg_column_size(payment_lines) > 1048576
     or pg_column_size(lines) + pg_column_size(payment_lines) > 1048576 then
    raise exception using errcode = 'program_limit_exceeded', message = 'request payload exceeds 1 MiB limit';
  end if;

  v_raw_val := coalesce(shipping_charged_ars, 0);
  if v_raw_val < 0 or v_raw_val = 'NaN'::numeric
     or v_raw_val = 'Infinity'::numeric or v_raw_val <> round(v_raw_val, 4) then
    raise exception using errcode = 'invalid_parameter_value',
      message = 'shipping charged must be non-negative with at most 4 decimal places';
  end if;
  v_shipping_charged := v_raw_val;

  v_raw_val := coalesce(shipping_cost_ars, 0);
  if v_raw_val < 0 or v_raw_val = 'NaN'::numeric
     or v_raw_val = 'Infinity'::numeric or v_raw_val <> round(v_raw_val, 4) then
    raise exception using errcode = 'invalid_parameter_value',
      message = 'shipping cost must be non-negative with at most 4 decimal places';
  end if;
  v_shipping_cost := v_raw_val;

  v_request_payload := jsonb_build_object(
    'invoice_kind', target_invoice_kind,
    'branch_id', target_branch_id,
    'customer_id', target_customer_id,
    'currency', upper(btrim(coalesce(sale_currency, ''))),
    'exchange_snapshot_id', target_exchange_snapshot_id,
    'reservation_batch_id', target_reservation_batch_id,
    'reason', operation_reason,
    'lines_sha256', encode(extensions.digest(convert_to(lines::text, 'UTF8'), 'sha256'), 'hex'),
    'payments_sha256', encode(extensions.digest(convert_to(payment_lines::text, 'UTF8'), 'sha256'), 'hex')
  );
  if v_shipping_charged > 0 or v_shipping_cost > 0 then
    v_request_payload := v_request_payload || jsonb_build_object(
      'shipping_charged_ars', v_shipping_charged,
      'shipping_cost_ars', v_shipping_cost
    );
  end if;

  begin
    v_cmd_row := erp.claim_stage8_command('pos.sale.invoice', current_org_id, target_branch_id, operation_key, v_request_payload);
  exception
    when others then
      declare
        v_claim_sqlstate text;
        v_claim_sqlerrm text;
      begin
        get stacked diagnostics
          v_claim_sqlstate = returned_sqlstate,
          v_claim_sqlerrm = message_text;
        if v_claim_sqlstate = '23000' and v_claim_sqlerrm = 'idempotency key is already used by another request' then
          raise exception using errcode = 'unique_violation', message = v_claim_sqlerrm;
        end if;
        raise;
      end;
  end;
  if v_cmd_row.result_id is not null then
    select document_row.owner_id, document_row.document_number, document_row.invoice_kind
      into v_sale_id, v_document_number, v_result_invoice_kind
      from erp.documents document_row
     where document_row.id = v_cmd_row.result_id and document_row.organization_id = current_org_id;

    if v_sale_id is null then
      raise exception using errcode = 'data_exception', message = 'completed sale invoice command has no document';
    end if;

    return jsonb_build_object(
      'sale_id', v_sale_id,
      'document_id', v_cmd_row.result_id,
      'document_number', v_document_number,
      'invoice_kind', v_result_invoice_kind
    );
  end if;

  if sale_currency is null or upper(btrim(sale_currency)) <> 'ARS' then
    raise exception using errcode = 'invalid_parameter_value',
      message = 'pos v2 sales strictly require ARS currency';
  end if;

  select rate_to_base into v_rate
    from erp.exchange_rate_snapshots
   where id = target_exchange_snapshot_id
     and organization_id = current_org_id
     and quote_currency = 'ARS';

  if v_rate is null or v_rate <> 1 then
    raise exception using errcode = 'invalid_parameter_value',
      message = 'pos v2 requires an active ARS exchange rate snapshot with rate 1';
  end if;

  select version_row.id into v_template_version_id
    from erp.document_template_versions version_row
    join erp.document_templates template_row
      on template_row.id = version_row.template_id
     and template_row.organization_id = version_row.organization_id
   where version_row.organization_id = current_org_id
     and template_row.document_kind = 'sale'
     and template_row.is_active
   order by version_row.version desc
   limit 1;

  if v_template_version_id is null then
    raise exception using errcode = 'object_not_in_prerequisite_state',
      message = 'active sale document template is required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(current_org_id::text || ':' || target_branch_id::text, 0));

  select array_agg(p_id order by p_id) into v_product_ids
    from (select distinct nullif(line_item->>'product_id', '')::uuid as p_id from jsonb_array_elements(lines) line_item) sub
   where p_id is not null;

  select array_agg(v_id order by v_id) into v_variant_ids
    from (select distinct nullif(line_item->>'variant_id', '')::uuid as v_id from jsonb_array_elements(lines) line_item) sub
   where v_id is not null;

  if v_product_ids is not null and array_length(v_product_ids, 1) > 0 then
    for i in 1 .. array_length(v_product_ids, 1) loop
      perform pg_advisory_xact_lock(hashtext(current_org_id::text), hashtext(v_product_ids[i]::text));
    end loop;
    perform 1 from erp.products
     where id = any(v_product_ids) and organization_id = current_org_id
     order by id
     for share;
  end if;

  if v_variant_ids is not null and array_length(v_variant_ids, 1) > 0 then
    perform 1 from erp.product_variants
     where id = any(v_variant_ids) and organization_id = current_org_id
     order by id
     for share;
  end if;

  v_price_at := clock_timestamp();
  for line in select value from jsonb_array_elements(lines) loop
    line_no := line_no + 1;
    if jsonb_typeof(line) <> 'object' then
      raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
    end if;

    begin
      line_kind := (line->>'kind')::erp.sale_line_kind;
      parsed_product_id := nullif(line->>'product_id', '')::uuid;
      parsed_variant_id := nullif(line->>'variant_id', '')::uuid;
      parsed_inventory_unit_id := nullif(line->>'inventory_unit_id', '')::uuid;
      parsed_location_id := nullif(line->>'from_location_id', '')::uuid;
    exception when others then
      raise exception using errcode = 'invalid_parameter_value', message = format('invalid sale line %s', line_no);
    end;

    if line_kind = 'free_concept' then
      raise exception using errcode = 'feature_not_supported',
        message = 'free_concept lines are not permitted for POS v2 sales';
    end if;

    begin
      v_raw_val := (line->>'quantity')::numeric;
    exception when others then
      raise exception using errcode = 'invalid_parameter_value', message = format('sale line %s quantity must be positive', line_no);
    end;
    if v_raw_val is null or v_raw_val <= 0 or v_raw_val = 'NaN'::numeric
       or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
       or v_raw_val <> round(v_raw_val, 4) then
      raise exception using errcode = 'invalid_parameter_value', message = format('sale line %s quantity must be positive', line_no);
    end if;
    quantity_val := v_raw_val;

    if parsed_product_id is null then
      raise exception using errcode = 'invalid_parameter_value', message = format('sale line %s requires a product', line_no);
    end if;

    select id, item_kind into v_prod
      from erp.products
     where id = parsed_product_id and organization_id = current_org_id and is_active and can_sell;

    if v_prod.id is null then
      raise exception using errcode = 'foreign_key_violation', message = format('sale line %s product not found or inactive', line_no);
    end if;

    if v_prod.item_kind::text <> line_kind::text then
      raise exception using errcode = 'foreign_key_violation', message = format('sale line %s catalog kind mismatch', line_no);
    end if;

    if exists (
      select 1 from erp.product_variants
       where product_id = parsed_product_id and organization_id = current_org_id and is_active
    ) and parsed_variant_id is null then
      raise exception using errcode = 'invalid_parameter_value',
        message = format('sale line %s product has variants; explicit variant_id is required', line_no);
    end if;

    if parsed_variant_id is not null and not exists (
      select 1 from erp.product_variants
       where id = parsed_variant_id and product_id = parsed_product_id
         and organization_id = current_org_id and is_active
    ) then
      raise exception using errcode = 'foreign_key_violation', message = format('sale line %s variant not found or inactive', line_no);
    end if;

    v_price := erp.resolve_catalog_price_for_channel(
      current_org_id, parsed_product_id, parsed_variant_id, v_price_at, 'pos'
    );
    v_server_gross := (v_price->>'final_price_ars')::numeric;
    v_server_tax_rate := (v_price->>'tax_rate_percent')::numeric;

    v_raw_text := nullif(btrim(line->>'expected_unit_price'), '');
    if v_raw_text is null then
      raise exception using errcode = 'invalid_parameter_value',
        message = format('sale line %s missing expected quote price or tax rate', line_no);
    end if;
    begin
      v_raw_val := v_raw_text::numeric;
    exception when others then
      raise exception using errcode = 'invalid_parameter_value',
        message = format('sale line %s missing expected quote price or tax rate', line_no);
    end;
    if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
       or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
       or v_raw_val <> round(v_raw_val, 4) then
      raise exception using errcode = 'invalid_parameter_value',
        message = format('sale line %s missing expected quote price or tax rate', line_no);
    end if;
    client_expected_price := v_raw_val;

    v_raw_text := coalesce(
      nullif(btrim(line->>'expected_tax_rate'), ''),
      nullif(btrim(line->>'tax_rate_percent'), '')
    );
    if v_raw_text is null then
      raise exception using errcode = 'invalid_parameter_value',
        message = format('sale line %s missing expected quote price or tax rate', line_no);
    end if;
    begin
      v_raw_val := v_raw_text::numeric;
    exception when others then
      raise exception using errcode = 'invalid_parameter_value',
        message = format('sale line %s missing expected quote price or tax rate', line_no);
    end;
    if v_raw_val is null or v_raw_val < 0 or v_raw_val > 100 or v_raw_val = 'NaN'::numeric
       or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
       or v_raw_val <> round(v_raw_val, 4) then
      raise exception using errcode = 'invalid_parameter_value',
        message = format('sale line %s missing expected quote price or tax rate', line_no);
    end if;
    client_expected_tax_rate := v_raw_val;

    if client_expected_price is distinct from v_server_gross
       or client_expected_tax_rate is distinct from v_server_tax_rate then
      raise exception using errcode = 'check_violation',
        message = 'stale quote: catalog price or tax rate has changed, requote required';
    end if;

    v_gross_line := round(quantity_val * v_server_gross, 4);

    v_raw_text := coalesce(
      nullif(btrim(line->>'gross_discount_amount'), ''),
      nullif(btrim(line->>'discount_amount'), '')
    );
    if v_raw_text is not null then
      begin
        v_raw_val := v_raw_text::numeric;
      exception when others then
        raise exception using errcode = 'invalid_parameter_value', message = 'discount must be non-negative';
      end;
      if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
         or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
         or v_raw_val <> round(v_raw_val, 4) then
        raise exception using errcode = 'invalid_parameter_value', message = 'discount must be non-negative';
      end if;
      v_gross_discount := v_raw_val;
    else
      v_gross_discount := 0;
    end if;

    if v_gross_discount > v_gross_line then
      raise exception using errcode = 'check_violation', message = 'discount cannot exceed line subtotal';
    end if;

    if v_gross_discount > 0 and (
      not erp.has_permission('sales.discount', target_branch_id)
      or nullif(btrim(line->>'discount_reason'), '') is null
    ) then
      raise exception using errcode = 'insufficient_privilege', message = 'discount requires sales.discount and an explicit reason';
    end if;

    v_line_total := v_gross_line - v_gross_discount;
    v_net_subtotal := round(v_gross_line / (1 + v_server_tax_rate / 100), 4);
    v_net_discount := round(v_gross_discount / (1 + v_server_tax_rate / 100), 4);
    v_tax_amount := v_line_total - (v_net_subtotal - v_net_discount);
    v_base_subtotal := round(v_base_subtotal + v_line_total, 4);

    v_v2_lines := v_v2_lines || jsonb_build_array(jsonb_build_object(
      'kind', line_kind::text,
      'product_id', parsed_product_id,
      'variant_id', parsed_variant_id,
      'inventory_unit_id', parsed_inventory_unit_id,
      'from_location_id', parsed_location_id,
      'description', coalesce(nullif(btrim(line->>'description'), ''), 'Venta mostrador'),
      'quantity', quantity_val,
      'unit_gross_price', v_server_gross,
      'gross_discount_amount', v_gross_discount,
      'tax_rate_percent', v_server_tax_rate,
      'net_subtotal_amount', v_net_subtotal,
      'discount_amount', v_net_discount,
      'tax_amount', v_tax_amount,
      'line_total', v_line_total,
      'discount_reason', line->>'discount_reason'
    ));
  end loop;

  -- Add authoritative server shipping line if charged to customer
  if v_shipping_charged > 0 then
    v_has_system_charges := true;
    v_base_subtotal := round(v_base_subtotal + v_shipping_charged, 4);
    v_v2_lines := v_v2_lines || jsonb_build_array(jsonb_build_object(
      'kind', 'free_concept',
      'product_id', null,
      'variant_id', null,
      'inventory_unit_id', null,
      'from_location_id', null,
      'description', 'Costo de envío',
      'quantity', 1,
      'unit_gross_price', v_shipping_charged,
      'gross_discount_amount', 0,
      'tax_rate_percent', 0,
      'net_subtotal_amount', v_shipping_charged,
      'discount_amount', 0,
      'tax_amount', 0,
      'line_total', v_shipping_charged
    ));
  end if;

  -- Validate payment lines & resolve authoritative installment plan surcharges
  for payment_line in select value from jsonb_array_elements(payment_lines) loop
    if jsonb_typeof(payment_line) <> 'object' then
      raise exception using errcode = 'invalid_parameter_value', message = 'invalid payment line';
    end if;

    begin
      v_raw_val := (payment_line->>'amount')::numeric;
      v_pm_id := (payment_line->>'payment_method_id')::uuid;
      perform nullif(payment_line->>'cash_session_id', '')::uuid;
      v_installments := coalesce(nullif(payment_line->>'installment_count', '')::integer, 1);
    exception when others then
      raise exception using errcode = 'invalid_parameter_value', message = 'invalid payment line';
    end;

    if v_raw_val is null or v_raw_val < 0 or v_raw_val = 'NaN'::numeric
       or v_raw_val = 'Infinity'::numeric or v_raw_val = '-Infinity'::numeric
       or v_raw_val <> round(v_raw_val, 4) then
      raise exception using errcode = 'invalid_parameter_value',
        message = 'payment amount must be non-negative with at most 4 decimal places';
    end if;
    if v_installments < 1 or v_installments > 60 then
      raise exception using errcode = 'invalid_parameter_value',
        message = 'installment count must be between 1 and 60';
    end if;
    v_payment_amount := v_raw_val;

    select * into v_pm_row
      from erp.payment_methods pm
     where pm.id = v_pm_id and pm.organization_id = current_org_id and pm.is_active;
    if v_pm_row.id is null then
      raise exception using errcode = 'foreign_key_violation', message = 'active payment method not found';
    end if;

    select pl.surcharge_percent into v_plan_surcharge
      from erp.payment_method_installment_plans pl
     where pl.organization_id = current_org_id
       and pl.payment_method_id = v_pm_id
       and pl.installment_count = v_installments
       and pl.is_active
     for share;

    if v_plan_surcharge is null then
      if v_installments > 1 then
        raise exception using errcode = 'invalid_parameter_value',
          message = 'plan de cuotas no configurado para este medio de pago';
      end if;
      v_plan_surcharge := 0;
    end if;
    if not (payment_line ? 'installment_count') then
      v_plan_surcharge := 0;
    end if;

    v_surcharge_amount := 0;
    if v_plan_surcharge > 0 then
      if jsonb_array_length(payment_lines) = 1
         and v_payment_amount = round(
           v_base_subtotal + round(v_base_subtotal * v_plan_surcharge / 100, 2),
           4
         ) then
        v_surcharge_amount := round(v_base_subtotal * v_plan_surcharge / 100, 2);
      else
        v_surcharge_amount := round(
          v_payment_amount - round(v_payment_amount / (1 + v_plan_surcharge / 100), 4),
          2
        );
      end if;
      if v_surcharge_amount > 0 then
        v_has_system_charges := true;
        v_v2_lines := v_v2_lines || jsonb_build_array(jsonb_build_object(
          'kind', 'free_concept',
          'product_id', null,
          'variant_id', null,
          'inventory_unit_id', null,
          'from_location_id', null,
          'description', format(
            'Recargo cuotas (%s cuotas · %s%%)',
            v_installments,
            rtrim(to_char(v_plan_surcharge, 'FM990.99'), '.')
          ),
          'quantity', 1,
          'unit_gross_price', v_surcharge_amount,
          'gross_discount_amount', 0,
          'tax_rate_percent', 0,
          'net_subtotal_amount', v_surcharge_amount,
          'discount_amount', 0,
          'tax_amount', 0,
          'line_total', v_surcharge_amount
        ));
      end if;
    end if;

    if (payment_line ? 'surcharge_percent' and (payment_line->>'surcharge_percent')::numeric <> v_plan_surcharge)
       or (payment_line ? 'surcharge_amount' and (payment_line->>'surcharge_amount')::numeric <> v_surcharge_amount) then
      raise exception using errcode = '23514', message = 'el plan de cuotas cambió; actualizá el cobro';
    end if;
    v_enriched_payments := v_enriched_payments || jsonb_build_array(
      payment_line || jsonb_build_object(
        'installment_count', v_installments,
        'surcharge_percent', v_plan_surcharge,
        'surcharge_amount', v_surcharge_amount
      )
    );
  end loop;

  if v_has_system_charges then
    perform set_config('erp.allow_pos_v2_system_charges', 'on', true);
  end if;
  begin
    v_sale_id := erp.create_sale_core(
      'pos_v2',
      'v2',
      target_branch_id,
      target_customer_id,
      sale_currency,
      target_exchange_snapshot_id,
      operation_key,
      operation_reason,
      v_v2_lines,
      v_enriched_payments,
      target_reservation_batch_id,
      v_cmd_row.request_hash
    );
  exception when others then
    perform set_config('erp.allow_pos_v2_system_charges', 'off', true);
    raise;
  end;
  perform set_config('erp.allow_pos_v2_system_charges', 'off', true);

  if v_shipping_charged > 0 or v_shipping_cost > 0 then
    insert into erp.sale_shipping_records(
      organization_id, branch_id, sale_id, charged_amount_ars, internal_cost_ars, created_by
    ) values (
      current_org_id, target_branch_id, v_sale_id, v_shipping_charged, v_shipping_cost, auth.uid()
    )
    on conflict (sale_id) do nothing;
  end if;

  if target_customer_id is null then
    v_customer_snapshot := jsonb_build_object('customer_id', null, 'display_name', 'Consumidor Final', 'kind', 'individual');
  else
    select jsonb_build_object(
      'customer_id', customer_row.id,
      'display_name', customer_row.display_name,
      'legal_name', customer_row.legal_name,
      'kind', customer_row.kind::text,
      'email', customer_row.email,
      'phone', customer_row.phone,
      'whatsapp_phone', customer_row.whatsapp_phone
    ) into v_customer_snapshot
    from erp.customers customer_row
    where customer_row.id = target_customer_id
      and customer_row.organization_id = current_org_id
      and customer_row.is_active;
    if v_customer_snapshot is null then
      raise exception using errcode = 'foreign_key_violation', message = 'active sale customer is required for the invoice';
    end if;
  end if;

  select coalesce(max(case target_invoice_kind
    when 'fiscal' then substring(document_row.document_number from 3)::numeric
    else substring(document_row.document_number from 4)::numeric
  end), 0) into v_existing_max
  from erp.documents document_row
  where document_row.organization_id = current_org_id
    and document_row.branch_id = target_branch_id
    and document_row.document_number ~ (case target_invoice_kind
      when 'fiscal' then '^F-[0-9]{1,19}$' else '^NF-[0-9]{1,19}$' end);

  if v_existing_max >= 9223372036854775807 then
    raise exception using errcode = 'numeric_value_out_of_range', message = 'local invoice sequence is exhausted';
  end if;

  insert into erp.document_counters(organization_id, branch_id, invoice_kind, last_number)
  values (current_org_id, target_branch_id, target_invoice_kind, v_existing_max::bigint + 1)
  on conflict (organization_id, branch_id, invoice_kind)
  do update set last_number = greatest(erp.document_counters.last_number, v_existing_max::bigint) + 1
  returning last_number into v_next_number;

  v_document_number := (case target_invoice_kind when 'fiscal' then 'F-' else 'NF-' end)
    || case when length(v_next_number::text) < 8 then lpad(v_next_number::text, 8, '0') else v_next_number::text end;

  select jsonb_agg(jsonb_build_object(
    'line_number', line_row.line_number,
    'kind', line_row.kind::text,
    'product_id', line_row.product_id,
    'variant_id', line_row.variant_id,
    'description', line_row.description,
    'quantity', line_row.quantity,
    'unit_price', line_row.unit_price,
    'unit_gross_price', line_row.unit_gross_price,
    'net_subtotal_amount', line_row.net_subtotal_amount,
    'gross_discount_amount', line_row.gross_discount_amount,
    'discount_amount', line_row.discount_amount,
    'tax_rate_percent', line_row.tax_rate_percent,
    'tax_amount', line_row.tax_amount,
    'line_total', line_row.line_total,
    'pricing_version', line_row.pricing_version
  ) order by line_row.line_number)
  into persisted_lines
  from erp.sale_lines line_row
  where line_row.sale_id = v_sale_id
    and line_row.organization_id = current_org_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'payment_method_id', pay_row.payment_method_id,
    'amount', pay_row.amount,
    'currency_code', pay_row.currency_code,
    'installment_count', pay_row.installment_count,
    'surcharge_percent', pay_row.surcharge_percent,
    'surcharge_amount', pay_row.surcharge_amount
  ) order by pay_row.id), '[]'::jsonb)
  into persisted_payments
  from erp.payments pay_row
  where pay_row.sale_id = v_sale_id
    and pay_row.organization_id = current_org_id;

  v_document_payload := jsonb_build_object(
    'sale_id', v_sale_id,
    'branch_id', target_branch_id,
    'invoice_kind', target_invoice_kind,
    'pricing_version', 'v2',
    'customer', v_customer_snapshot,
    'lines', persisted_lines,
    'payment_lines', persisted_payments,
    'reason', operation_reason
  );
  v_content_sha256 := encode(extensions.digest(convert_to(v_document_payload::text, 'UTF8'), 'sha256'), 'hex');

  v_document_id := erp.issue_invoice_document(
    target_branch_id, v_template_version_id, v_sale_id,
    target_invoice_kind, v_document_number, v_customer_snapshot, v_content_sha256,
    operation_key || ':invoice-document', operation_reason
  );

  perform erp.complete_stage8_command(v_cmd_row.id, v_document_id);

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'document_id', v_document_id,
    'document_number', v_document_number,
    'invoice_kind', target_invoice_kind
  );
end;
$$;

revoke all on function erp.create_sale_with_invoice(
  uuid, uuid, text, uuid, text, text, jsonb, text, jsonb, uuid, numeric, numeric
) from public, anon, service_role;
grant execute on function erp.create_sale_with_invoice(
  uuid, uuid, text, uuid, text, text, jsonb, text, jsonb, uuid, numeric, numeric
) to authenticated;

create or replace function erp.create_sale_with_invoice(
  target_branch_id uuid,
  target_customer_id uuid,
  sale_currency text,
  target_exchange_snapshot_id uuid,
  operation_key text,
  operation_reason text,
  lines jsonb,
  target_invoice_kind text,
  payment_lines jsonb default '[]'::jsonb,
  target_reservation_batch_id uuid default null
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
  select erp.create_sale_with_invoice(
    target_branch_id,
    target_customer_id,
    sale_currency,
    target_exchange_snapshot_id,
    operation_key,
    operation_reason,
    lines,
    target_invoice_kind,
    payment_lines,
    target_reservation_batch_id,
    0::numeric,
    0::numeric
  );
$$;

revoke all on function erp.create_sale_with_invoice(
  uuid, uuid, text, uuid, text, text, jsonb, text, jsonb, uuid
) from public, anon, service_role;
grant execute on function erp.create_sale_with_invoice(
  uuid, uuid, text, uuid, text, text, jsonb, text, jsonb, uuid
) to authenticated;

-- Update get_document_sale_receipts to expose installments & shipping on receipts
create or replace function erp.get_document_sale_receipts(target_document_ids uuid[])
returns table(document_id uuid, receipt jsonb)
language sql
stable
security definer
set search_path = erp, pg_catalog, pg_temp
as $$
  select d.id,
    jsonb_build_object(
      'sale_id', s.id,
      'document_id', d.id,
      'document_number', d.document_number,
      'branch_name', branch_row.name,
      'invoice_kind', d.invoice_kind,
      'pricing_version', s.pricing_version,
      'customer_display_name', coalesce(
        nullif(btrim(c.display_name), ''),
        nullif(btrim(d.customer_snapshot->>'display_name'), ''),
        'Consumidor Final'
      ),
      'customer_legal_name', coalesce(
        nullif(btrim(c.legal_name), ''),
        nullif(btrim(d.customer_snapshot->>'legal_name'), ''),
        nullif(btrim(c.display_name), ''),
        nullif(btrim(d.customer_snapshot->>'display_name'), ''),
        'Consumidor Final'
      ),
      'currency_code', s.currency_code,
      'exchange_rate', s.exchange_rate,
      'subtotal_amount', s.subtotal_amount,
      'discount_amount', s.discount_amount,
      'tax_amount', s.tax_amount,
      'total_amount', s.total_amount,
      'total_ars', case when upper(s.currency_code) = 'ARS' then s.total_amount else s.total_amount * s.exchange_rate end,
      'shipping_charged_ars', coalesce(ship.charged_amount_ars, 0),
      'confirmed_at', s.confirmed_at,
      'document_status', latest_document_event.status,
      'sale_state', (
        select state_event.sale_state::text
        from erp.sale_state_events state_event
        where state_event.sale_id = s.id
          and state_event.organization_id = s.organization_id
          and state_event.branch_id = s.branch_id
          and state_event.sale_state is not null
        order by state_event.event_sequence desc
        limit 1
      ),
      'payment_state', (
        select state_event.payment_state::text
        from erp.sale_state_events state_event
        where state_event.sale_id = s.id
          and state_event.organization_id = s.organization_id
          and state_event.branch_id = s.branch_id
          and state_event.payment_state is not null
        order by state_event.event_sequence desc
        limit 1
      ),
      'lines', coalesce((
        select jsonb_agg(jsonb_build_object(
          'description', line.description,
          'quantity', line.quantity,
          'unit_price', line.unit_price,
          'unit_gross_price', case when line.pricing_version = 'v2' then line.unit_gross_price else null end,
          'net_subtotal_amount', case when line.pricing_version = 'v2' then line.net_subtotal_amount else null end,
          'gross_discount_amount', case when line.pricing_version = 'v2' then line.gross_discount_amount else null end,
          'discount_amount', line.discount_amount,
          'tax_rate_percent', line.tax_rate_percent,
          'tax_amount', line.tax_amount,
          'line_total', line.line_total,
          'pricing_version', line.pricing_version
        ) order by line.line_number)
        from erp.sale_lines line
        where line.sale_id = s.id
          and line.organization_id = s.organization_id
          and line.branch_id = s.branch_id
      ), '[]'::jsonb),
      'payments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'method_name', payment_method.name,
          'amount', payment_row.amount,
          'currency_code', payment_row.currency_code,
          'installment_count', payment_row.installment_count,
          'surcharge_percent', payment_row.surcharge_percent,
          'surcharge_amount', payment_row.surcharge_amount,
          'occurred_at', payment_row.occurred_at,
          'reversed', exists (
            select 1
            from erp.payments reversal_row
            where reversal_row.reversal_of_payment_id = payment_row.id
              and reversal_row.organization_id = payment_row.organization_id
          )
        ) order by payment_row.occurred_at, payment_row.id)
        from erp.payments payment_row
        join erp.payment_methods payment_method
          on payment_method.id = payment_row.payment_method_id
         and payment_method.organization_id = payment_row.organization_id
        where payment_row.sale_id = s.id
          and payment_row.organization_id = s.organization_id
          and payment_row.branch_id = s.branch_id
          and payment_row.reversal_of_payment_id is null
      ), '[]'::jsonb)
    )
  from erp.documents d
  join erp.sales s
    on s.id = d.owner_id
   and s.organization_id = d.organization_id
   and s.branch_id = d.branch_id
  left join erp.sale_shipping_records ship
    on ship.sale_id = s.id
   and ship.organization_id = s.organization_id
  left join erp.customers c
    on c.id = s.customer_id
   and c.organization_id = s.organization_id
  join erp.branches branch_row
    on branch_row.id = s.branch_id
   and branch_row.organization_id = s.organization_id
  left join lateral (
    select event_row.status
    from erp.document_events event_row
    where event_row.document_id = d.id
      and event_row.organization_id = d.organization_id
      and event_row.branch_id = d.branch_id
    order by event_row.event_sequence desc
    limit 1
  ) latest_document_event on true
  where d.id = any(coalesce(target_document_ids, '{}'::uuid[]))
    and d.organization_id = erp.current_organization_id()
    and d.owner_type = 'sale'
    and d.invoice_kind in ('fiscal', 'non_fiscal')
    and erp.has_permission('documents.view', d.branch_id);
$$;

revoke all on function erp.get_document_sale_receipts(uuid[]) from public, anon, service_role;
grant execute on function erp.get_document_sale_receipts(uuid[]) to authenticated;

-- ============================================================================
-- 6. Sales Module RPCs: unified server-side paginated list & full detail
-- ============================================================================
create or replace function erp.list_commercial_sales(
  p_date_from date default null,
  p_date_to date default null,
  p_origin text default null,
  p_payment_method_id uuid default null,
  p_search text default null,
  p_page integer default 1,
  p_page_size integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_page_size integer := least(100, greatest(1, coalesce(p_page_size, 20)));
  v_offset integer := (v_page - 1) * v_page_size;
  v_term text := nullif(btrim(p_search), '');
  v_origin text := nullif(btrim(p_origin), '');
  v_total integer := 0;
  v_rows jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if not (
    erp.has_permission('sales.view')
    or erp.has_permission('repairs.view')
    or exists (
      select 1 from erp.branches b
       where b.organization_id = v_org
         and b.is_active
         and (
           erp.has_permission('sales.view', b.id)
           or erp.has_permission('repairs.view', b.id)
         )
    )
  ) then
    raise exception using errcode = '42501', message = 'sales.view permission required';
  end if;
  if v_origin is not null and v_origin not in ('mostrador', 'web', 'reparacion') then
    raise exception using errcode = '22023', message = 'invalid origin filter';
  end if;

  with unified as (
    select
      'sale'::text as record_type,
      s.id as record_id,
      case
        when exists (
          select 1 from erp.web_order_fulfillments wof
           where wof.sale_id = s.id and wof.organization_id = s.organization_id
        ) then 'web'
        else 'mostrador'
      end as origin,
      coalesce(doc.document_number, upper(left(s.id::text, 8))) as reference_code,
      s.confirmed_at as occurred_at,
      coalesce(
        nullif(btrim(c.display_name), ''),
        nullif(btrim(doc.customer_snapshot->>'display_name'), ''),
        'Consumidor Final'
      ) as customer_name,
      br.name as branch_name,
      s.currency_code,
      s.total_amount,
      coalesce(ship.charged_amount_ars, 0::numeric) as shipping_charged_ars,
      doc.id as document_id,
      doc.document_number,
      doc.invoice_kind,
      coalesce((
        select se.sale_state::text
          from erp.sale_state_events se
         where se.sale_id = s.id and se.organization_id = s.organization_id
           and se.sale_state is not null
         order by se.event_sequence desc limit 1
      ), 'confirmed') as status_label,
      coalesce((
        select se.payment_state::text
          from erp.sale_state_events se
         where se.sale_id = s.id and se.organization_id = s.organization_id
           and se.payment_state is not null
         order by se.event_sequence desc limit 1
      ), 'unpaid') as payment_state,
      s.reason as summary_text,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'payment_method_id', pm.id,
          'method_name', pm.name,
          'amount', p.amount,
          'installment_count', p.installment_count,
          'surcharge_percent', p.surcharge_percent,
          'surcharge_amount', p.surcharge_amount
        ) order by p.occurred_at, p.id)
          from erp.payments p
          join erp.payment_methods pm
            on pm.id = p.payment_method_id and pm.organization_id = p.organization_id
         where p.sale_id = s.id
           and p.organization_id = s.organization_id
           and p.reversal_of_payment_id is null
           and not exists (
             select 1 from erp.payments rev
              where rev.reversal_of_payment_id = p.id and rev.organization_id = p.organization_id
           )
      ), '[]'::jsonb) as payments,
      coalesce((
        select array_agg(distinct p.payment_method_id)
          from erp.payments p
         where p.sale_id = s.id
           and p.organization_id = s.organization_id
           and p.reversal_of_payment_id is null
           and not exists (
             select 1 from erp.payments rev
              where rev.reversal_of_payment_id = p.id
                and rev.organization_id = p.organization_id
           )
      ), '{}'::uuid[]) as payment_method_ids
    from erp.sales s
    join erp.branches br on br.id = s.branch_id and br.organization_id = s.organization_id
    left join erp.customers c on c.id = s.customer_id and c.organization_id = s.organization_id
    left join erp.sale_shipping_records ship
      on ship.sale_id = s.id and ship.organization_id = s.organization_id
    left join lateral (
      select d.id, d.document_number, d.invoice_kind, d.customer_snapshot
        from erp.documents d
       where d.owner_type = 'sale'
         and d.owner_id = s.id
         and d.organization_id = s.organization_id
       order by d.issued_at desc limit 1
    ) doc on true
    where s.organization_id = v_org
      and erp.has_permission('sales.view', s.branch_id)

    union all

    select
      'repair'::text as record_type,
      r.id as record_id,
      'reparacion'::text as origin,
      r.order_code as reference_code,
      rp.last_paid_at as occurred_at,
      coalesce(nullif(btrim(c.display_name), ''), 'Cliente taller') as customer_name,
      br.name as branch_name,
      'ARS'::text as currency_code,
      rp.net_total_base as total_amount,
      0::numeric as shipping_charged_ars,
      doc.id as document_id,
      coalesce(doc.document_number, r.order_code) as document_number,
      doc.invoice_kind,
      coalesce(st.name, 'Reparación') as status_label,
      'paid'::text as payment_state,
      r.reported_fault as summary_text,
      rp.payments_json as payments,
      rp.payment_method_ids
    from erp.repair_orders r
    join erp.branches br on br.id = r.branch_id and br.organization_id = r.organization_id
    left join erp.customers c on c.id = r.customer_id and c.organization_id = r.organization_id
    left join lateral (
      select d.id, d.document_number, d.invoice_kind
        from erp.documents d
       where d.owner_type = 'repair'
         and d.owner_id = r.id
         and d.organization_id = r.organization_id
       order by d.issued_at desc limit 1
    ) doc on true
    left join lateral (
      select rs.name
        from erp.repair_state_events rse
        join erp.repair_statuses rs
          on rs.id = rse.status_id and rs.organization_id = rse.organization_id
       where rse.repair_order_id = r.id and rse.organization_id = r.organization_id
       order by rse.event_sequence desc limit 1
    ) st on true
    join lateral (
      select
        max(p.occurred_at) as last_paid_at,
        coalesce(sum(p.amount_base), 0::numeric) as net_total_base,
        coalesce(jsonb_agg(jsonb_build_object(
          'payment_method_id', pm.id,
          'method_name', pm.name,
          'amount', p.amount,
          'installment_count', p.installment_count,
          'surcharge_percent', p.surcharge_percent,
          'surcharge_amount', p.surcharge_amount
        ) order by p.occurred_at, p.id), '[]'::jsonb) as payments_json,
        coalesce(array_agg(distinct p.payment_method_id), '{}'::uuid[]) as payment_method_ids
      from erp.payments p
      join erp.payment_methods pm
        on pm.id = p.payment_method_id and pm.organization_id = p.organization_id
      where p.repair_order_id = r.id
        and p.organization_id = r.organization_id
        and p.reversal_of_payment_id is null
        and not exists (
          select 1 from erp.payments rev
           where rev.reversal_of_payment_id = p.id and rev.organization_id = p.organization_id
        )
    ) rp on rp.last_paid_at is not null
    where r.organization_id = v_org
      and erp.has_permission('repairs.view', r.branch_id)
  ),
  filtered as (
    select u.*
      from unified u
     where (v_origin is null or u.origin = v_origin)
       and (p_date_from is null or (u.occurred_at at time zone 'America/Argentina/Buenos_Aires')::date >= p_date_from)
       and (p_date_to is null or (u.occurred_at at time zone 'America/Argentina/Buenos_Aires')::date <= p_date_to)
       and (p_payment_method_id is null or p_payment_method_id = any(u.payment_method_ids))
       and (
         v_term is null
         or u.reference_code ilike '%' || v_term || '%'
         or u.customer_name ilike '%' || v_term || '%'
         or u.branch_name ilike '%' || v_term || '%'
         or coalesce(u.summary_text, '') ilike '%' || v_term || '%'
       )
  )
  select
    (select count(*)::integer from filtered),
    coalesce((
      select jsonb_agg(to_jsonb(paged) order by paged.occurred_at desc, paged.record_id desc)
        from (
          select
            f.record_type,
            f.record_id,
            f.origin,
            f.reference_code,
            f.occurred_at,
            f.customer_name,
            f.branch_name,
            f.currency_code,
            f.total_amount,
            f.shipping_charged_ars,
            f.document_id,
            f.document_number,
            f.invoice_kind,
            f.status_label,
            f.payment_state,
            f.payments
          from filtered f
          order by f.occurred_at desc, f.record_id desc
          limit v_page_size offset v_offset
        ) paged
    ), '[]'::jsonb)
  into v_total, v_rows;

  return jsonb_build_object(
    'total_count', v_total,
    'page', v_page,
    'page_size', v_page_size,
    'rows', v_rows
  );
end;
$$;

revoke all on function erp.list_commercial_sales(date, date, text, uuid, text, integer, integer)
  from public, anon, service_role;
grant execute on function erp.list_commercial_sales(date, date, text, uuid, text, integer, integer)
  to authenticated;

create or replace function erp.get_commercial_sale_detail(
  p_record_type text,
  p_record_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_sale erp.sales%rowtype;
  v_repair erp.repair_orders%rowtype;
  v_can_see_costs boolean;
  v_approved_quote_id uuid;
  v_quote_rate numeric(24, 10) := 1;
  v_result jsonb;
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;

  if p_record_type = 'sale' then
    select * into v_sale from erp.sales s
     where s.id = p_record_id and s.organization_id = v_org;
    if v_sale.id is null then
      raise exception using errcode = 'P0002', message = 'venta no encontrada';
    end if;
    if not erp.has_permission('sales.view', v_sale.branch_id) then
      raise exception using errcode = '42501', message = 'sales.view permission required';
    end if;
    v_can_see_costs := erp.has_permission('costs.view', v_sale.branch_id)
      or erp.has_permission('profitability.view', v_sale.branch_id);

    select jsonb_build_object(
      'record_type', 'sale',
      'record_id', v_sale.id,
      'origin', case when exists (
        select 1 from erp.web_order_fulfillments wof
         where wof.sale_id = v_sale.id and wof.organization_id = v_org
      ) then 'web' else 'mostrador' end,
      'reference_code', coalesce(doc.document_number, upper(left(v_sale.id::text, 8))),
      'occurred_at', v_sale.confirmed_at,
      'branch_name', br.name,
      'currency_code', v_sale.currency_code,
      'subtotal_amount', v_sale.subtotal_amount,
      'discount_amount', v_sale.discount_amount,
      'tax_amount', v_sale.tax_amount,
      'total_amount', v_sale.total_amount,
      'status_label', coalesce((
        select se.sale_state::text
          from erp.sale_state_events se
         where se.sale_id = v_sale.id
           and se.organization_id = v_org
           and se.sale_state is not null
         order by se.event_sequence desc limit 1
      ), 'confirmed'),
      'payment_state', coalesce((
        select se.payment_state::text
          from erp.sale_state_events se
         where se.sale_id = v_sale.id
           and se.organization_id = v_org
           and se.payment_state is not null
         order by se.event_sequence desc limit 1
      ), 'unpaid'),
      'reason', v_sale.reason,
      'customer', jsonb_build_object(
        'id', c.id,
        'display_name', coalesce(
          nullif(btrim(c.display_name), ''),
          nullif(btrim(doc.customer_snapshot->>'display_name'), ''),
          'Consumidor Final'
        ),
        'email', coalesce(c.email, doc.customer_snapshot->>'email'),
        'phone', coalesce(c.phone, doc.customer_snapshot->>'phone')
      ),
      'document', case when doc.id is null then null else jsonb_build_object(
        'id', doc.id,
        'document_number', doc.document_number,
        'invoice_kind', doc.invoice_kind,
        'issued_at', doc.issued_at
      ) end,
      'shipping', case when ship.id is null then null else jsonb_build_object(
        'charged_amount_ars', ship.charged_amount_ars,
        'internal_cost_ars', case when v_can_see_costs then ship.internal_cost_ars else null end,
        'notes', ship.notes
      ) end,
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'line_number', l.line_number,
          'kind', l.kind::text,
          'description', l.description,
          'quantity', l.quantity,
          'unit_price', coalesce(l.unit_gross_price, l.unit_price),
          'discount_amount', coalesce(l.gross_discount_amount, l.discount_amount),
          'tax_rate_percent', l.tax_rate_percent,
          'line_total', l.line_total
        ) order by l.line_number)
          from erp.sale_lines l
         where l.sale_id = v_sale.id and l.organization_id = v_org
      ), '[]'::jsonb),
      'payments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'method_name', pm.name,
          'amount', p.amount,
          'currency_code', p.currency_code,
          'installment_count', p.installment_count,
          'surcharge_percent', p.surcharge_percent,
          'surcharge_amount', p.surcharge_amount,
          'occurred_at', p.occurred_at,
          'reversed', exists (
            select 1 from erp.payments rev
             where rev.reversal_of_payment_id = p.id and rev.organization_id = v_org
          )
        ) order by p.occurred_at, p.id)
          from erp.payments p
          join erp.payment_methods pm
            on pm.id = p.payment_method_id and pm.organization_id = p.organization_id
         where p.sale_id = v_sale.id
           and p.organization_id = v_org
           and p.reversal_of_payment_id is null
      ), '[]'::jsonb)
    )
    into v_result
    from erp.branches br
    left join erp.customers c on c.id = v_sale.customer_id and c.organization_id = v_org
    left join erp.sale_shipping_records ship on ship.sale_id = v_sale.id and ship.organization_id = v_org
    left join lateral (
      select d.id, d.document_number, d.invoice_kind, d.issued_at, d.customer_snapshot
        from erp.documents d
       where d.owner_type = 'sale' and d.owner_id = v_sale.id and d.organization_id = v_org
       order by d.issued_at desc limit 1
    ) doc on true
    where br.id = v_sale.branch_id and br.organization_id = v_org;

    return v_result;
  elsif p_record_type = 'repair' then
    select * into v_repair from erp.repair_orders r
     where r.id = p_record_id and r.organization_id = v_org;
    if v_repair.id is null then
      raise exception using errcode = 'P0002', message = 'reparación no encontrada';
    end if;
    if not erp.has_permission('repairs.view', v_repair.branch_id) then
      raise exception using errcode = '42501', message = 'repairs.view permission required';
    end if;

    select rq.id, coalesce(rq.exchange_rate, 1)
      into v_approved_quote_id, v_quote_rate
      from erp.repair_quote_response_events rqe
      join erp.repair_quotes rq
        on rq.id = rqe.quote_id
       and rq.organization_id = rqe.organization_id
     where rqe.repair_order_id = v_repair.id
       and rqe.organization_id = v_org
       and rqe.decision = 'approved'
     order by rqe.occurred_at desc
     limit 1;

    select jsonb_build_object(
      'record_type', 'repair',
      'record_id', v_repair.id,
      'origin', 'reparacion',
      'reference_code', v_repair.order_code,
      'occurred_at', coalesce((
        select max(p.occurred_at) from erp.payments p
         where p.repair_order_id = v_repair.id
           and p.organization_id = v_org
           and p.reversal_of_payment_id is null
      ), v_repair.opened_at),
      'branch_name', br.name,
      'currency_code', 'ARS',
      'subtotal_amount', coalesce((
        select sum(p.amount_base) from erp.payments p
         where p.repair_order_id = v_repair.id and p.organization_id = v_org
           and p.reversal_of_payment_id is null
           and not exists (
             select 1 from erp.payments rev
              where rev.reversal_of_payment_id = p.id and rev.organization_id = v_org
           )
      ), 0),
      'discount_amount', 0,
      'tax_amount', 0,
      'total_amount', coalesce((
        select sum(p.amount_base) from erp.payments p
         where p.repair_order_id = v_repair.id and p.organization_id = v_org
           and p.reversal_of_payment_id is null
           and not exists (
             select 1 from erp.payments rev
              where rev.reversal_of_payment_id = p.id and rev.organization_id = v_org
           )
      ), 0),
      'status_label', coalesce((
        select rs.name
          from erp.repair_state_events rse
          join erp.repair_statuses rs
            on rs.id = rse.status_id and rs.organization_id = rse.organization_id
         where rse.repair_order_id = v_repair.id
           and rse.organization_id = v_org
         order by rse.event_sequence desc limit 1
      ), 'Reparación'),
      'payment_state', 'paid',
      'reason', v_repair.reported_fault,
      'customer', jsonb_build_object(
        'id', c.id,
        'display_name', coalesce(nullif(btrim(c.display_name), ''), 'Cliente taller'),
        'email', c.email,
        'phone', c.phone
      ),
      'document', case when doc.id is null then null else jsonb_build_object(
        'id', doc.id,
        'document_number', doc.document_number,
        'invoice_kind', doc.invoice_kind,
        'issued_at', doc.issued_at
      ) end,
      'shipping', null,
      'items', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'line_number', numbered.line_number,
            'kind', numbered.kind,
            'description', numbered.description,
            'quantity', numbered.quantity,
            'unit_price', numbered.unit_price,
            'discount_amount', 0,
            'tax_rate_percent', numbered.tax_rate_percent,
            'line_total', numbered.line_total
          ) order by numbered.line_number
        )
        from (
          select
            row_number() over (
              order by raw_items.src_order, raw_items.sort_ts, raw_items.sort_seq, raw_items.sort_id
            ) as line_number,
            raw_items.kind,
            raw_items.description,
            raw_items.quantity,
            raw_items.unit_price,
            raw_items.tax_rate_percent,
            raw_items.line_total
          from (
            select
              1 as src_order,
              v_repair.opened_at as sort_ts,
              rql.line_number as sort_seq,
              rql.id as sort_id,
              rql.kind::text as kind,
              rql.description as description,
              rql.quantity as quantity,
              round(rql.unit_price * coalesce(v_quote_rate, 1), 4) as unit_price,
              rql.tax_rate_percent as tax_rate_percent,
              round(rql.line_total * coalesce(v_quote_rate, 1), 4) as line_total
            from erp.repair_quote_lines rql
            where v_approved_quote_id is not null
              and rql.quote_id = v_approved_quote_id
              and rql.organization_id = v_org

          ) raw_items
        ) numbered
      ), '[]'::jsonb),
      'operational_items', coalesce((
        select jsonb_agg(jsonb_build_object('description', work.description, 'quantity', work.quantity)
          order by work.occurred_at, work.id)
        from (
          select rl.id, rl.description, 1::numeric as quantity, rl.performed_at as occurred_at
          from erp.repair_labor_facts rl
          where rl.repair_order_id = v_repair.id and rl.organization_id = v_org
          union all
          select sdl.id, pr.internal_name || coalesce(' (' || pv.name || ')', ''), sdl.quantity, rpe.occurred_at
          from erp.repair_part_events rpe
          join erp.stock_document_lines sdl
            on sdl.document_id = rpe.stock_document_id and sdl.organization_id = rpe.organization_id
          join erp.products pr on pr.id = sdl.product_id and pr.organization_id = sdl.organization_id
          left join erp.product_variants pv on pv.id = sdl.variant_id and pv.organization_id = sdl.organization_id
          where rpe.repair_order_id = v_repair.id and rpe.organization_id = v_org and rpe.action = 'consumed'
            and not exists (
              select 1 from erp.repair_part_events rev
              where rev.reverses_event_id = rpe.id and rev.organization_id = v_org
            )
        ) work
      ), '[]'::jsonb),
      'payments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'method_name', pm.name,
          'amount', p.amount,
          'currency_code', p.currency_code,
          'installment_count', p.installment_count,
          'surcharge_percent', p.surcharge_percent,
          'surcharge_amount', p.surcharge_amount,
          'occurred_at', p.occurred_at,
          'reversed', exists (
            select 1 from erp.payments rev
             where rev.reversal_of_payment_id = p.id and rev.organization_id = v_org
          )
        ) order by p.occurred_at, p.id)
          from erp.payments p
          join erp.payment_methods pm
            on pm.id = p.payment_method_id and pm.organization_id = p.organization_id
         where p.repair_order_id = v_repair.id
           and p.organization_id = v_org
           and p.reversal_of_payment_id is null
      ), '[]'::jsonb)
    )
    into v_result
    from erp.branches br
    left join erp.customers c on c.id = v_repair.customer_id and c.organization_id = v_org
    left join lateral (
      select d.id, d.document_number, d.invoice_kind, d.issued_at
        from erp.documents d
       where d.owner_type = 'repair'
         and d.owner_id = v_repair.id
         and d.organization_id = v_org
       order by d.issued_at desc limit 1
    ) doc on true
    where br.id = v_repair.branch_id and br.organization_id = v_org;

    return v_result;
  else
    raise exception using errcode = '22023', message = 'invalid record type';
  end if;
end;
$$;

revoke all on function erp.get_commercial_sale_detail(text, uuid) from public, anon, service_role;
grant execute on function erp.get_commercial_sale_detail(text, uuid) to authenticated;

-- ============================================================================
-- 7. Commercial Quotes (standalone quotes without repair order, append-only)
-- ============================================================================
create table if not exists erp.commercial_quote_counters (
  organization_id uuid primary key references erp.organizations(id) on delete restrict,
  last_number bigint not null default 0 check (last_number >= 0)
);
alter table erp.commercial_quote_counters enable row level security;
revoke all on erp.commercial_quote_counters from public, anon, authenticated, service_role;

create table if not exists erp.commercial_quotes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references erp.organizations(id) on delete restrict,
  branch_id uuid not null,
  quote_code text not null check (btrim(quote_code) <> ''),
  customer_id uuid,
  customer_name text not null check (btrim(customer_name) <> ''),
  customer_phone text,
  currency_code text not null default 'ARS' check (currency_code ~ '^[A-Z]{3}$'),
  valid_until date not null,
  subtotal_amount numeric(18, 4) not null check (subtotal_amount <> 'NaN'::numeric and subtotal_amount >= 0),
  tax_amount numeric(18, 4) not null default 0 check (tax_amount <> 'NaN'::numeric and tax_amount >= 0),
  total_amount numeric(18, 4) not null check (
    total_amount <> 'NaN'::numeric
    and total_amount >= 0
    and total_amount = subtotal_amount + tax_amount
  ),
  notes text,
  idempotency_key text not null check (btrim(idempotency_key) <> ''),
  request_hash text not null check (btrim(request_hash) <> ''),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict,
  unique (id, organization_id),
  unique (organization_id, quote_code),
  unique (organization_id, branch_id, idempotency_key),
  foreign key (branch_id, organization_id)
    references erp.branches(id, organization_id) on delete restrict,
  foreign key (customer_id, organization_id)
    references erp.customers(id, organization_id) on delete restrict
);

create table if not exists erp.commercial_quote_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references erp.organizations(id) on delete restrict,
  quote_id uuid not null,
  line_number integer not null check (line_number > 0),
  kind text not null check (kind in ('product', 'service', 'free_concept')),
  product_id uuid,
  variant_id uuid,
  description text not null check (btrim(description) <> ''),
  quantity numeric(18, 4) not null check (quantity <> 'NaN'::numeric and quantity > 0),
  unit_price numeric(18, 4) not null check (unit_price <> 'NaN'::numeric and unit_price >= 0),
  tax_rate_percent numeric(7, 4) not null default 0 check (
    tax_rate_percent <> 'NaN'::numeric and tax_rate_percent between 0 and 100
  ),
  tax_amount numeric(18, 4) not null default 0 check (tax_amount <> 'NaN'::numeric and tax_amount >= 0),
  line_total numeric(18, 4) not null check (line_total <> 'NaN'::numeric and line_total >= 0),
  created_at timestamptz not null default now(),
  unique (quote_id, line_number),
  foreign key (quote_id, organization_id)
    references erp.commercial_quotes(id, organization_id) on delete restrict,
  foreign key (product_id, organization_id)
    references erp.products(id, organization_id) on delete restrict,
  foreign key (variant_id, product_id, organization_id)
    references erp.product_variants(id, product_id, organization_id) on delete restrict
);

create table if not exists erp.commercial_quote_events (
  id uuid primary key default gen_random_uuid(),
  event_sequence bigint generated always as identity unique,
  organization_id uuid not null references erp.organizations(id) on delete restrict,
  branch_id uuid not null,
  quote_id uuid not null,
  status text not null check (status in ('draft', 'sent', 'approved', 'rejected')),
  operation_key text,
  request_hash text,
  notes text,
  occurred_at timestamptz not null default now(),
  actor_id uuid references auth.users(id) on delete restrict,
  foreign key (quote_id, organization_id)
    references erp.commercial_quotes(id, organization_id) on delete restrict
);

alter table erp.commercial_quotes enable row level security;
alter table erp.commercial_quote_lines enable row level security;
alter table erp.commercial_quote_events enable row level security;

drop policy if exists commercial_quotes_select on erp.commercial_quotes;
create policy commercial_quotes_select on erp.commercial_quotes
  for select to authenticated
  using (
    organization_id = erp.current_organization_id()
    and erp.has_permission('quotes.view', branch_id)
  );

drop policy if exists commercial_quote_lines_select on erp.commercial_quote_lines;
create policy commercial_quote_lines_select on erp.commercial_quote_lines
  for select to authenticated
  using (
    organization_id = erp.current_organization_id()
    and exists (
      select 1 from erp.commercial_quotes q
       where q.id = commercial_quote_lines.quote_id
         and q.organization_id = commercial_quote_lines.organization_id
         and erp.has_permission('quotes.view', q.branch_id)
    )
  );

drop policy if exists commercial_quote_events_select on erp.commercial_quote_events;
create policy commercial_quote_events_select on erp.commercial_quote_events
  for select to authenticated
  using (
    organization_id = erp.current_organization_id()
    and erp.has_permission('quotes.view', branch_id)
  );

revoke all on erp.commercial_quotes, erp.commercial_quote_lines, erp.commercial_quote_events
  from public, anon, authenticated, service_role;
grant select on erp.commercial_quotes, erp.commercial_quote_lines, erp.commercial_quote_events
  to authenticated;

drop trigger if exists commercial_quotes_immutable on erp.commercial_quotes;
create trigger commercial_quotes_immutable
  before update or delete on erp.commercial_quotes
  for each row execute function erp.prevent_fact_mutation();

drop trigger if exists commercial_quote_lines_immutable on erp.commercial_quote_lines;
create trigger commercial_quote_lines_immutable
  before update or delete on erp.commercial_quote_lines
  for each row execute function erp.prevent_fact_mutation();

drop trigger if exists commercial_quote_events_immutable on erp.commercial_quote_events;
create trigger commercial_quote_events_immutable
  before update or delete on erp.commercial_quote_events
  for each row execute function erp.prevent_fact_mutation();

create or replace function erp.list_commercial_quote_options()
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
begin
  if auth.uid() is null or v_org is null or not exists (
    select 1 from erp.branches b where b.organization_id = v_org and b.is_active
      and erp.has_permission('quotes.manage', b.id)
  ) then
    raise exception using errcode = '42501', message = 'quotes.manage permission required';
  end if;
  return jsonb_build_object(
    'branches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
      from erp.branches b where b.organization_id = v_org and b.is_active
        and erp.has_permission('quotes.manage', b.id)), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.display_name,
      'phone', coalesce(c.whatsapp_phone, c.phone)) order by c.display_name)
      from erp.customers c where c.organization_id = v_org and c.is_active), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.internal_name,
      'code', p.internal_code, 'kind', p.item_kind, 'price', p.base_sale_price) order by p.internal_name)
      from erp.products p where p.organization_id = v_org and p.is_active and p.can_sell
        and p.item_kind in ('product', 'service')), '[]'::jsonb)
  );
end;
$$;
revoke all on function erp.list_commercial_quote_options() from public, anon, service_role;
grant execute on function erp.list_commercial_quote_options() to authenticated;

create or replace function erp.create_commercial_quote(
  target_branch_id uuid,
  target_customer_id uuid,
  customer_name text,
  customer_phone text,
  quote_currency text,
  valid_until date,
  notes text,
  lines jsonb,
  operation_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_currency text := upper(btrim(coalesce(quote_currency, 'ARS')));
  v_customer_name text := btrim(coalesce(customer_name, ''));
  v_customer_phone text := nullif(btrim(customer_phone), '');
  v_request_hash text;
  v_existing_id uuid;
  v_quote_id uuid;
  v_next_num bigint;
  v_quote_code text;
  v_line jsonb;
  v_line_no integer := 0;
  v_kind text;
  v_prod_id uuid;
  v_var_id uuid;
  v_desc text;
  v_qty numeric(18, 4);
  v_unit_price numeric(18, 4);
  v_tax_rate numeric(7, 4);
  v_line_sub numeric(18, 4);
  v_line_tax numeric(18, 4);
  v_line_total numeric(18, 4);
  v_subtotal numeric(18, 4) := 0;
  v_tax numeric(18, 4) := 0;
  v_total numeric(18, 4) := 0;
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if not erp.has_permission('quotes.manage', target_branch_id) then
    raise exception using errcode = '42501', message = 'quotes.manage permission required';
  end if;
  if nullif(btrim(operation_key), '') is null then
    raise exception using errcode = '22023', message = 'operation key is required';
  end if;
  v_request_hash := md5(jsonb_build_object(
    'branch_id', target_branch_id, 'customer_id', target_customer_id,
    'customer_name', v_customer_name, 'customer_phone', v_customer_phone,
    'currency', v_currency, 'valid_until', valid_until, 'notes', nullif(btrim(notes), ''), 'lines', lines
  )::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':commercial-quote', 0));
  select q.id into v_existing_id from erp.commercial_quotes q
   where q.organization_id = v_org and q.branch_id = target_branch_id and q.idempotency_key = operation_key;
  if v_existing_id is not null then
    if exists (select 1 from erp.commercial_quotes q where q.id = v_existing_id and q.request_hash = v_request_hash) then
      return v_existing_id;
    end if;
    raise exception using errcode = '23505', message = 'idempotency key is already used by another request';
  end if;
  if target_branch_id is null or not exists (
    select 1 from erp.branches b
     where b.id = target_branch_id and b.organization_id = v_org and b.is_active
  ) then
    raise exception using errcode = '22023', message = 'active branch is required';
  end if;
  if target_customer_id is not null then
    select coalesce(nullif(v_customer_name, ''), c.display_name),
           coalesce(v_customer_phone, c.whatsapp_phone, c.phone)
      into v_customer_name, v_customer_phone
      from erp.customers c
     where c.id = target_customer_id and c.organization_id = v_org and c.is_active;
    if not found then
      raise exception using errcode = '22023', message = 'active customer not found';
    end if;
  end if;
  if v_customer_name = '' or valid_until is null or valid_until < (now() at time zone 'America/Argentina/Buenos_Aires')::date then
    raise exception using errcode = '22023', message = 'customer, valid_until and operation_key are required';
  end if;
  if v_currency !~ '^[A-Z]{3}$' then
    raise exception using errcode = '22023', message = 'invalid currency code';
  end if;
  if lines is null or jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) = 0
     or jsonb_array_length(lines) > 250 or pg_column_size(lines) > 1048576 then
    raise exception using errcode = '22023', message = 'between 1 and 250 quote lines are required';
  end if;

  for v_line in select value from jsonb_array_elements(lines) loop
    v_line_no := v_line_no + 1;
    v_kind := coalesce(v_line->>'kind', 'free_concept');
    v_prod_id := nullif(v_line->>'product_id', '')::uuid;
    v_var_id := nullif(v_line->>'variant_id', '')::uuid;
    if (v_kind in ('product', 'service') and not exists (
      select 1 from erp.products p where p.id = v_prod_id and p.organization_id = v_org
        and p.is_active and p.can_sell and p.item_kind::text = v_kind
    )) or (v_kind = 'free_concept' and (v_prod_id is not null or v_var_id is not null))
      or (v_var_id is not null and not exists (
        select 1 from erp.product_variants pv where pv.id = v_var_id and pv.product_id = v_prod_id
          and pv.organization_id = v_org and pv.is_active
      )) then
      raise exception using errcode = '22023', message = format('invalid product on quote line %s', v_line_no);
    end if;
    v_qty := round((v_line->>'quantity')::numeric, 4);
    v_unit_price := round((v_line->>'unit_price')::numeric, 4);
    v_tax_rate := round(coalesce(nullif(v_line->>'tax_rate_percent', '')::numeric, 0), 4);
    if v_kind not in ('product', 'service', 'free_concept')
       or v_qty is null or v_qty <= 0 or v_qty = 'NaN'::numeric
       or v_unit_price is null or v_unit_price < 0 or v_unit_price = 'NaN'::numeric
       or v_tax_rate < 0 or v_tax_rate > 100 then
      raise exception using errcode = '22023', message = format('invalid quote line %s', v_line_no);
    end if;
    v_line_sub := round(v_qty * v_unit_price, 4);
    v_line_tax := round(v_line_sub * v_tax_rate / 100, 4);
    v_line_total := v_line_sub + v_line_tax;
    v_subtotal := v_subtotal + v_line_sub;
    v_tax := v_tax + v_line_tax;
    v_total := v_total + v_line_total;
  end loop;

  insert into erp.commercial_quote_counters(organization_id, last_number)
  values (v_org, 1)
  on conflict (organization_id) do update
    set last_number = erp.commercial_quote_counters.last_number + 1
  returning last_number into v_next_num;

  v_quote_code := 'PRES-' || lpad(v_next_num::text, greatest(4, length(v_next_num::text)), '0');

  insert into erp.commercial_quotes(
    organization_id, branch_id, quote_code, customer_id, customer_name, customer_phone,
    currency_code, valid_until, subtotal_amount, tax_amount, total_amount, notes,
    idempotency_key, request_hash, created_by
  ) values (
    v_org, target_branch_id, v_quote_code, target_customer_id, v_customer_name, v_customer_phone,
    v_currency, valid_until, v_subtotal, v_tax, v_total, nullif(btrim(notes), ''),
    operation_key, v_request_hash, auth.uid()
  ) returning id into v_quote_id;

  v_line_no := 0;
  for v_line in select value from jsonb_array_elements(lines) loop
    v_line_no := v_line_no + 1;
    v_kind := coalesce(v_line->>'kind', 'free_concept');
    v_prod_id := nullif(v_line->>'product_id', '')::uuid;
    v_var_id := nullif(v_line->>'variant_id', '')::uuid;
    v_desc := coalesce(nullif(btrim(v_line->>'description'), ''), 'Ítem presupuestado');
    v_qty := round((v_line->>'quantity')::numeric, 4);
    v_unit_price := round((v_line->>'unit_price')::numeric, 4);
    v_tax_rate := round(coalesce(nullif(v_line->>'tax_rate_percent', '')::numeric, 0), 4);
    v_line_sub := round(v_qty * v_unit_price, 4);
    v_line_tax := round(v_line_sub * v_tax_rate / 100, 4);
    v_line_total := v_line_sub + v_line_tax;

    insert into erp.commercial_quote_lines(
      organization_id, quote_id, line_number, kind, product_id, variant_id,
      description, quantity, unit_price, tax_rate_percent, tax_amount, line_total
    ) values (
      v_org, v_quote_id, v_line_no, v_kind, v_prod_id, v_var_id,
      v_desc, v_qty, v_unit_price, v_tax_rate, v_line_tax, v_line_total
    );
  end loop;

  insert into erp.commercial_quote_events(
    organization_id, branch_id, quote_id, status, notes, actor_id
  ) values (
    v_org, target_branch_id, v_quote_id, 'sent', 'Presupuesto comercial generado', auth.uid()
  );

  insert into erp.audit_events(
    organization_id, actor_user_id, schema_name, table_name, record_id, action, new_values
  ) values (
    v_org, auth.uid(), 'erp', 'commercial_quotes', v_quote_id::text, 'insert',
    jsonb_build_object('quote_code', v_quote_code, 'total_amount', v_total, 'valid_until', valid_until)
  );

  return v_quote_id;
end;
$$;

revoke all on function erp.create_commercial_quote(
  uuid, uuid, text, text, text, date, text, jsonb, text
) from public, anon, service_role;
grant execute on function erp.create_commercial_quote(
  uuid, uuid, text, text, text, date, text, jsonb, text
) to authenticated;

create or replace function erp.record_commercial_quote_decision(
  target_quote_id uuid,
  decision text,
  decision_notes text,
  operation_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_quote erp.commercial_quotes%rowtype;
  v_event_id uuid;
  v_event erp.commercial_quote_events%rowtype;
  v_hash text;
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if nullif(btrim(operation_key), '') is null then
    raise exception using errcode = '22023', message = 'operation key required';
  end if;
  if decision not in ('approved', 'rejected') then
    raise exception using errcode = '22023', message = 'decision must be approved or rejected';
  end if;

  select * into v_quote from erp.commercial_quotes
   where id = target_quote_id and organization_id = v_org;
  if v_quote.id is null then
    raise exception using errcode = 'P0002', message = 'presupuesto comercial no encontrado';
  end if;
  if not erp.has_permission('quotes.manage', v_quote.branch_id) then
    raise exception using errcode = '42501', message = 'quotes.manage permission required';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_org::text), hashtext(v_quote.id::text));
  v_hash := md5(jsonb_build_object(
    'quote_id', target_quote_id, 'decision', decision, 'notes', nullif(btrim(decision_notes), '')
  )::text);
  select * into v_event from erp.commercial_quote_events e
   where e.quote_id = v_quote.id and e.organization_id = v_org
     and e.status in ('approved', 'rejected') order by e.event_sequence desc limit 1;
  if found then
    if v_event.operation_key = operation_key and v_event.request_hash = v_hash then
      return v_event.id;
    end if;
    raise exception using errcode = '23514', message = 'este presupuesto ya tiene una decisión registrada';
  end if;

  insert into erp.commercial_quote_events(
    organization_id, branch_id, quote_id, status, notes, actor_id, operation_key, request_hash
  ) values (
    v_org, v_quote.branch_id, v_quote.id, decision, nullif(btrim(decision_notes), ''), auth.uid(), operation_key, v_hash
  ) returning id into v_event_id;

  return v_event_id;
end;
$$;

revoke all on function erp.record_commercial_quote_decision(uuid, text, text, text)
  from public, anon, service_role;
grant execute on function erp.record_commercial_quote_decision(uuid, text, text, text)
  to authenticated;

-- ============================================================================
-- 8. PC Builds: multi-tenant filter fix in create_pc_build_atomic + default specs seed
-- ============================================================================
-- Legacy six-argument API cannot guarantee safe retries.
revoke all on function erp.create_pc_build_atomic(uuid, uuid, text, text, jsonb, text)
  from public, anon, authenticated, service_role;

create table if not exists erp.pc_build_atomic_commands (
  organization_id uuid not null references erp.organizations(id),
  branch_id uuid not null,
  operation_key text not null,
  request_hash text not null,
  result jsonb not null,
  primary key (organization_id, operation_key)
);
alter table erp.pc_build_atomic_commands enable row level security;
revoke all on erp.pc_build_atomic_commands from public, anon, authenticated, service_role;

create or replace function erp.create_pc_build_atomic(
  target_branch_id uuid,
  target_customer_id uuid,
  build_title text,
  build_notes text,
  components_list jsonb,
  operation_reason text,
  operation_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  op_key_proj text := 'pc-proj-' || operation_key;
  op_key_rev text := 'pc-rev-' || operation_key;
  op_key_comp text := 'pc-chk-' || operation_key;
  v_hash text;
  v_command erp.pc_build_atomic_commands%rowtype;
  v_result jsonb;
  project_id uuid;
  spec_ver_id uuid;
  rule_ver_id uuid;
  rev_id uuid;
  run_id uuid;
  comp_outcome erp.pc_compatibility_outcome;
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;

  if not erp.has_permission('pc_builds.manage', target_branch_id) then
    raise exception using errcode = '42501', message = 'pc_builds.manage permission required';
  end if;
  if nullif(btrim(operation_key), '') is null then
    raise exception using errcode = '22023', message = 'operation key required';
  end if;
  v_hash := md5(jsonb_build_object('branch', target_branch_id, 'customer', target_customer_id,
    'title', build_title, 'notes', build_notes, 'components', components_list, 'reason', operation_reason)::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':pc-init', 0));
  select * into v_command from erp.pc_build_atomic_commands c
   where c.organization_id = v_org and c.operation_key = create_pc_build_atomic.operation_key;
  if found then
    if v_command.request_hash <> v_hash then
      raise exception using errcode = '23505', message = 'operation key already used';
    end if;
    return v_command.result;
  end if;
  perform erp.initialize_pc_build_defaults(v_org);

  project_id := erp.create_pc_build_project(
    target_branch_id,
    target_customer_id,
    build_title,
    build_notes,
    op_key_proj,
    operation_reason
  );

  select v.id into spec_ver_id
    from erp.pc_compatibility_spec_versions v
    join erp.pc_compatibility_specs s
      on s.id = v.spec_id and s.organization_id = v.organization_id
   where v.organization_id = v_org
     and s.code = 'standard_pc'
     and s.is_active
   order by v.version desc limit 1;

  select rv.id into rule_ver_id
    from erp.pc_compatibility_rule_set_versions rv
    join erp.pc_compatibility_rule_sets rs
      on rs.id = rv.rule_set_id and rs.organization_id = rv.organization_id
   where rv.organization_id = v_org
     and rs.code = 'standard_pc'
     and rs.is_active
   order by rv.version desc limit 1;

  if spec_ver_id is null then
    select v.id into spec_ver_id
      from erp.pc_compatibility_spec_versions v
     where v.organization_id = v_org
     order by v.version desc limit 1;
  end if;
  if rule_ver_id is null then
    select rv.id into rule_ver_id
      from erp.pc_compatibility_rule_set_versions rv
     where rv.organization_id = v_org
     order by rv.version desc limit 1;
  end if;

  rev_id := erp.create_pc_build_revision(
    project_id,
    spec_ver_id,
    rule_ver_id,
    jsonb_build_object('platform', 'desktop_custom', 'created_via', 'erp_workspace'),
    components_list,
    op_key_rev,
    operation_reason
  );

  run_id := erp.record_pc_compatibility_run(
    rev_id,
    op_key_comp,
    'Chequeo de compatibilidad inicial'
  );

  select outcome into comp_outcome
    from erp.pc_compatibility_runs
   where id = run_id and organization_id = v_org;

  v_result := jsonb_build_object(
    'project_id', project_id,
    'revision_id', rev_id,
    'compatibility_run_id', run_id,
    'compatibility_outcome', comp_outcome
  );
  insert into erp.pc_build_atomic_commands(organization_id, branch_id, operation_key, request_hash, result)
  values (v_org, target_branch_id, operation_key, v_hash, v_result);
  return v_result;
end;
$$;

revoke all on function erp.create_pc_build_atomic(uuid, uuid, text, text, jsonb, text, text)
  from public, anon, service_role;
grant execute on function erp.create_pc_build_atomic(uuid, uuid, text, text, jsonb, text, text)
  to authenticated;

-- Idempotent seed of default PC build specs, rules and test templates for any org missing them
create or replace function erp.initialize_pc_build_defaults(p_org uuid)
returns void language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_seed_org uuid := '10000000-0000-0000-0000-000000000001'::uuid;
  v_org record;
  v_spec_id uuid;
  v_spec_ver_id uuid;
  v_rs_id uuid;
  v_rs_ver_id uuid;
  v_tpl_id uuid;
  v_tpl_ver_id uuid;
begin
  for v_org in select id from erp.organizations where id = p_org loop
    insert into erp.pc_compatibility_specs(id, organization_id, code, name, is_active)
    values (
      case when v_org.id = v_seed_org
        then '86000000-0000-0000-0000-000000000001'::uuid
        else gen_random_uuid()
      end,
      v_org.id, 'standard_pc', 'PC de escritorio estándar', true
    )
    on conflict (organization_id, code) do nothing;

    select id into v_spec_id from erp.pc_compatibility_specs
     where organization_id = v_org.id and code = 'standard_pc';

    select id into v_spec_ver_id from erp.pc_compatibility_spec_versions
     where organization_id = v_org.id and spec_id = v_spec_id
     order by version desc limit 1;
    if v_spec_ver_id is null then
      insert into erp.pc_compatibility_spec_versions(
        id, organization_id, spec_id, version, required_slots
      ) values (
        case when v_org.id = v_seed_org
          then '86300000-0000-0000-0000-000000000001'::uuid
          else gen_random_uuid()
        end,
        v_org.id, v_spec_id, 1,
        '["motherboard","cpu","memory","storage","power_supply"]'::jsonb
      )
      on conflict (spec_id, version) do nothing;

      select id into v_spec_ver_id from erp.pc_compatibility_spec_versions
       where organization_id = v_org.id and spec_id = v_spec_id
       order by version desc limit 1;
    end if;

    insert into erp.pc_compatibility_rule_sets(id, organization_id, code, name, is_active)
    values (
      case when v_org.id = v_seed_org
        then '86100000-0000-0000-0000-000000000001'::uuid
        else gen_random_uuid()
      end,
      v_org.id, 'standard_pc', 'Reglas PC estándar', true
    )
    on conflict (organization_id, code) do nothing;

    select id into v_rs_id from erp.pc_compatibility_rule_sets
     where organization_id = v_org.id and code = 'standard_pc';

    select id into v_rs_ver_id from erp.pc_compatibility_rule_set_versions
     where organization_id = v_org.id and rule_set_id = v_rs_id
     order by version desc limit 1;
    if v_rs_ver_id is null then
      insert into erp.pc_compatibility_rule_set_versions(
        id, organization_id, rule_set_id, version
      ) values (
        case when v_org.id = v_seed_org
          then '86400000-0000-0000-0000-000000000001'::uuid
          else gen_random_uuid()
        end,
        v_org.id, v_rs_id, 1
      )
      on conflict (rule_set_id, version) do nothing;

      select id into v_rs_ver_id from erp.pc_compatibility_rule_set_versions
       where organization_id = v_org.id and rule_set_id = v_rs_id
       order by version desc limit 1;

      insert into erp.pc_compatibility_rules(
        id, organization_id, rule_set_version_id, rule_order, code, severity, definition, message
      ) values
        (
          case when v_org.id = v_seed_org
            then '86500000-0000-0000-0000-000000000001'::uuid
            else gen_random_uuid()
          end,
          v_org.id, v_rs_ver_id, 1, 'cpu_socket', 'fail',
          '{"left_slot":"motherboard","left_key":"socket","operator":"eq","right_slot":"cpu","right_key":"socket"}'::jsonb,
          'El socket del CPU no coincide con la placa madre'
        ),
        (
          case when v_org.id = v_seed_org
            then '86500000-0000-0000-0000-000000000002'::uuid
            else gen_random_uuid()
          end,
          v_org.id, v_rs_ver_id, 2, 'memory_type', 'fail',
          '{"left_slot":"motherboard","left_key":"memory_type","operator":"eq","right_slot":"memory","right_key":"memory_type"}'::jsonb,
          'El tipo de memoria no coincide con la placa madre'
        ),
        (
          case when v_org.id = v_seed_org
            then '86500000-0000-0000-0000-000000000003'::uuid
            else gen_random_uuid()
          end,
          v_org.id, v_rs_ver_id, 3, 'power_capacity', 'fail',
          '{"left_slot":"power_supply","left_key":"watts","operator":"gte","right_slot":"cpu","right_key":"recommended_psu_watts"}'::jsonb,
          'La fuente no alcanza la potencia recomendada'
        )
      on conflict do nothing;
    end if;

    insert into erp.pc_test_templates(id, organization_id, code, name, is_active)
    values (
      case when v_org.id = v_seed_org
        then '86200000-0000-0000-0000-000000000001'::uuid
        else gen_random_uuid()
      end,
      v_org.id, 'standard_pc_final', 'Prueba final de PC', true
    )
    on conflict (organization_id, code) do nothing;

    select id into v_tpl_id from erp.pc_test_templates
     where organization_id = v_org.id and code = 'standard_pc_final';

    select id into v_tpl_ver_id from erp.pc_test_template_versions
     where organization_id = v_org.id and template_id = v_tpl_id
     order by version desc limit 1;
    if v_tpl_ver_id is null then
      insert into erp.pc_test_template_versions(
        id, organization_id, template_id, version, definition
      ) values (
        case when v_org.id = v_seed_org
          then '86600000-0000-0000-0000-000000000001'::uuid
          else gen_random_uuid()
        end,
        v_org.id, v_tpl_id, 1,
        jsonb_build_array(
          jsonb_build_object('key', 'post', 'label', 'POST completo', 'required', true),
          jsonb_build_object('key', 'memory', 'label', 'Prueba de memoria', 'required', true),
          jsonb_build_object('key', 'storage', 'label', 'Prueba de almacenamiento', 'required', true),
          jsonb_build_object('key', 'thermal', 'label', 'Prueba termica', 'required', true)
        )
      )
      on conflict (template_id, version) do nothing;

      select id into v_tpl_ver_id from erp.pc_test_template_versions
       where organization_id = v_org.id and template_id = v_tpl_id
       order by version desc limit 1;
    end if;

    insert into erp.configuration_values(organization_id, key, value, description, is_system)
    values
      (
        v_org.id, 'pc_builds.default_spec_version', to_jsonb(v_spec_ver_id::text),
        'Versión predeterminada de especificación de armado PC.', true
      ),
      (
        v_org.id, 'pc_builds.default_rule_set_version', to_jsonb(v_rs_ver_id::text),
        'Versión predeterminada de reglas de compatibilidad PC.', true
      ),
      (
        v_org.id, 'pc_builds.final_test_template_version', to_jsonb(v_tpl_ver_id::text),
        'Versión obligatoria de la prueba final de armado PC.', true
      )
    on conflict do nothing;
  end loop;
end $$;
revoke all on function erp.initialize_pc_build_defaults(uuid) from public, anon, authenticated, service_role;
do $$
declare v_org record;
begin
  for v_org in select id from erp.organizations loop
    perform erp.initialize_pc_build_defaults(v_org.id);
  end loop;
end $$;

-- Lock products in a stable order before receipt cost triggers run.
create or replace function erp.post_purchase_receipt(
  target_purchase_order_id uuid,
  operation_key text,
  operation_reason text,
  lines jsonb,
  expenses jsonb default '[]'::jsonb,
  create_payable boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = erp, pg_catalog, pg_temp
as $$
declare
  actor_organization_id uuid := erp.current_organization_id();
  purchase_order erp.purchase_orders%rowtype;
  line jsonb;
  target_location_id uuid;
begin
  select * into purchase_order from erp.purchase_orders
  where id = target_purchase_order_id and organization_id = actor_organization_id;
  if not found then
    raise exception using errcode = 'no_data_found', message = 'purchase order not found';
  end if;

  if jsonb_typeof(lines) = 'array' then
    for line in select value from jsonb_array_elements(lines) loop
      target_location_id := nullif(line->>'to_location_id', '')::uuid;
      if exists (
        select 1 from erp.locations
        where id = target_location_id
          and organization_id = actor_organization_id
          and branch_id = purchase_order.branch_id
          and kind = 'quarantine'
      ) then
        raise exception using errcode = 'check_violation', message = 'purchase receipts cannot target quarantine locations';
      end if;
    end loop;
  end if;

  if not erp.has_permission('purchases.manage', purchase_order.branch_id)
     or not erp.has_permission('stock.move', purchase_order.branch_id)
     or not erp.has_permission('costs.manage', purchase_order.branch_id) then
    raise exception using errcode = '42501', message = 'purchase receipt permissions required';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(actor_organization_id::text || ':' || purchase_order.branch_id::text, 0)
  );
  perform 1 from erp.products p
  where p.organization_id = actor_organization_id
    and p.id in (
      select pol.product_id from erp.purchase_order_lines pol
      where pol.purchase_order_id = target_purchase_order_id and pol.organization_id = actor_organization_id
    )
  order by p.id for no key update;

  return erp.post_purchase_receipt_unchecked(
    target_purchase_order_id,
    operation_key,
    operation_reason,
    lines,
    expenses,
    create_payable
  );
end;
$$;


create or replace function erp.list_commercial_sales_payment_methods()
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
begin
  if auth.uid() is null or v_org is null or not exists (
    select 1 from erp.branches b where b.organization_id = v_org
      and (erp.has_permission('sales.view', b.id) or erp.has_permission('repairs.view', b.id))
  ) then
    raise exception using errcode = '42501', message = 'sales.view permission required';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', pm.id, 'name', pm.name) order by pm.name, pm.id)
    from erp.payment_methods pm
    where pm.organization_id = v_org and (
      pm.is_active or exists (
        select 1 from erp.payments pay
        where pay.organization_id = v_org and pay.payment_method_id = pm.id
          and ((pay.sale_id is not null and erp.has_permission('sales.view', pay.branch_id))
            or (pay.repair_order_id is not null and erp.has_permission('repairs.view', pay.branch_id)))
      )
    )
  ), '[]'::jsonb);
end;
$$;
revoke all on function erp.list_commercial_sales_payment_methods() from public, anon, service_role;
grant execute on function erp.list_commercial_sales_payment_methods() to authenticated;

create or replace function erp.list_commercial_quotes_page(
  p_page_size integer default 50,
  p_cursor_created_at timestamptz default null,
  p_cursor_id uuid default null
)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_size integer := least(greatest(coalesce(p_page_size, 50), 1), 100);
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(q) || jsonb_build_object(
      'lines', coalesce((select jsonb_agg(to_jsonb(l) order by l.line_number)
        from erp.commercial_quote_lines l where l.quote_id = q.id and l.organization_id = v_org), '[]'::jsonb),
      'decision_event', (select jsonb_build_object('status', e.status, 'occurred_at', e.occurred_at)
        from erp.commercial_quote_events e where e.quote_id = q.id and e.organization_id = v_org
          and e.status in ('approved', 'rejected') order by e.event_sequence desc limit 1)
    ) order by q.created_at desc, q.id desc)
    from (select * from erp.commercial_quotes cq where cq.organization_id = v_org
      and erp.has_permission('quotes.view', cq.branch_id)
      and (p_cursor_created_at is null or (cq.created_at, cq.id) < (p_cursor_created_at, p_cursor_id))
      order by cq.created_at desc, cq.id desc limit v_size) q
  ), '[]'::jsonb);
end;
$$;
revoke all on function erp.list_commercial_quotes_page(integer, timestamptz, uuid) from public, anon, service_role;
grant execute on function erp.list_commercial_quotes_page(integer, timestamptz, uuid) to authenticated;
