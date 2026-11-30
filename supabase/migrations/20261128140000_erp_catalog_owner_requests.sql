alter table erp.products add column if not exists supplier_code text;
alter table erp.products add column if not exists secondary_code text;
alter table erp.products add column if not exists preferred_supplier_id uuid;
alter table erp.products add column if not exists direct_cost numeric(18, 4);

do $$ begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'products_preferred_supplier_org_fk'
       and conrelid = 'erp.products'::regclass
  ) then
    alter table erp.products add constraint products_preferred_supplier_org_fk
      foreign key (preferred_supplier_id, organization_id)
      references erp.suppliers(id, organization_id);
  end if;
  if not exists (
    select 1 from pg_constraint
     where conname = 'products_direct_cost_check'
       and conrelid = 'erp.products'::regclass
  ) then
    alter table erp.products add constraint products_direct_cost_check
      check (direct_cost is null or (direct_cost <> 'NaN'::numeric and direct_cost >= 0));
  end if;
end $$;

grant select (supplier_code, secondary_code, preferred_supplier_id)
  on erp.products to authenticated;

create table if not exists erp.product_cost_components (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references erp.organizations(id),
  product_id uuid not null,
  variant_id uuid,
  concept text not null check (btrim(concept) <> ''),
  amount numeric(18, 4) not null check (amount >= 0 and amount <> 'NaN'::numeric),
  currency text not null default 'ARS' check (currency ~ '^[A-Z]{3}$'),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  is_active boolean not null default true,
  foreign key (product_id, organization_id) references erp.products(id, organization_id),
  foreign key (variant_id, product_id, organization_id)
    references erp.product_variants(id, product_id, organization_id)
);

create index if not exists product_cost_components_current_idx
  on erp.product_cost_components(organization_id, product_id) where is_active;
create index if not exists sale_lines_org_product_idx
  on erp.sale_lines(organization_id, product_id) where product_id is not null;
create index if not exists web_order_lines_org_product_idx
  on erp.web_order_lines(organization_id, product_id);

alter table erp.product_cost_components enable row level security;
drop policy if exists product_cost_components_read on erp.product_cost_components;
create policy product_cost_components_read on erp.product_cost_components
  for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('catalog.view'));
revoke all on erp.product_cost_components from public, anon, authenticated;
grant select on erp.product_cost_components to authenticated;

update erp.products p
   set direct_cost = greatest(
     0::numeric,
     p.base_cost - coalesce((
       select sum(c.amount)
         from erp.product_cost_components c
        where c.organization_id = p.organization_id
          and c.product_id = p.id
          and c.variant_id is null
          and c.is_active
     ), 0::numeric)
   )
 where p.direct_cost is null;

create or replace function erp.save_catalog_product_sheet(
  payload jsonb,
  p_expected_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  org_id uuid := erp.current_organization_id();
  v_id uuid;
  p erp.products%rowtype;
  v_new boolean;
  v_name text;
  v_template text;
  v_brand uuid;
  v_category uuid;
  v_model uuid;
  v_code text;
  v_direct_cost numeric;
  v_components_total numeric := 0;
  v_old_components_total numeric := 0;
  v_cost numeric;
  v_has_cost_change boolean := false;
  v_price numeric;
  v_result jsonb;
  item jsonb;
  v_item_amount numeric;
  v_media_id uuid;
  v_variant uuid;
  v_barcode text;
  v_identifier erp.product_identifiers%rowtype;
  v_stock_lines jsonb := '[]'::jsonb;
  v_location uuid;
  v_branch uuid;
  v_line_branch uuid;
  v_quantity numeric;
  v_unit_cost numeric;
  v_tags text[];
  v_condition text;
  v_capacity text;
  v_legacy_condition boolean := false;
  v_models uuid[];
  v_seen uuid[] := '{}';
  v_ord integer;
  v_color uuid;
begin
  if auth.uid() is null or org_id is null or not erp.has_permission('catalog.manage') then
    raise exception using errcode = '42501', message = 'catalog.manage permission is required';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception using errcode = '22023', message = 'payload debe ser un objeto';
  end if;
  if payload ? 'base_cost' then
    raise exception using errcode = '22023',
      message = 'El costo efectivo se calcula en el servidor desde costo directo y componentes.';
  end if;

  v_id := nullif(payload->>'id', '')::uuid;
  v_new := v_id is null;
  if not v_new then
    perform pg_advisory_xact_lock(hashtext(org_id::text), hashtext(v_id::text));
    select * into p from erp.products where id = v_id and organization_id = org_id for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'producto no encontrado';
    end if;
    if p_expected_updated_at is not null and p.updated_at is distinct from p_expected_updated_at then
      raise exception using errcode = '23514',
        message = 'concurrency conflict: product was modified by another operation',
        detail = 'concurrency_conflict';
    end if;
  end if;

  v_tags := p.tags;
  v_condition := p.condition;
  v_capacity := p.capacity;
  if not v_new and not p.sheet_fields_initialized and to_regclass('public.products') is not null
     and exists (select 1 from erp.storefront_catalog_sync where organization_id = org_id) then
    execute $query$
      select coalesce(array(
        select jsonb_array_elements_text(
          case when jsonb_typeof(to_jsonb(w)->'tags') = 'array'
            then to_jsonb(w)->'tags' else '[]'::jsonb end
        )
      ), '{}'::text[]),
      lower(nullif(btrim(to_jsonb(w)->>'condition'), '')),
      to_jsonb(w)->>'capacity'
      from public.products w where w.id = $1
    $query$ into v_tags, v_condition, v_capacity using v_id;
    v_legacy_condition := v_condition is not null
      and v_condition not in ('nuevo', 'usado', 'reacondicionado');
    if v_legacy_condition then v_condition := null; end if;
  end if;

  v_name := case when payload ? 'internal_name'
    then nullif(regexp_replace(btrim(payload->>'internal_name'), '[[:space:]]+', ' ', 'g'), '')
    else p.internal_name end;
  v_brand := case when payload ? 'brand_id'
    then nullif(payload->>'brand_id', '')::uuid else p.brand_id end;
  v_category := case when payload ? 'category_id'
    then nullif(payload->>'category_id', '')::uuid else p.category_id end;
  v_model := case when payload ? 'model_id'
    then nullif(payload->>'model_id', '')::uuid else p.model_id end;
  v_template := coalesce(nullif(payload->>'sheet_template', ''), p.sheet_template, 'accesorio');
  v_price := case when payload ? 'base_sale_price'
    then (payload->>'base_sale_price')::numeric else coalesce(p.base_sale_price, 0) end;

  v_has_cost_change := v_new or payload ? 'direct_cost' or payload ? 'cost_components';
  if not v_new then
    select coalesce(sum(c.amount), 0::numeric) into v_old_components_total
      from erp.product_cost_components c
     where c.organization_id = org_id
       and c.product_id = v_id
       and c.variant_id is null
       and c.is_active;
  end if;
  if payload ? 'cost_components' then
    if jsonb_typeof(payload->'cost_components') <> 'array' then
      raise exception using errcode = '22023', message = 'componentes de costo inválidos';
    end if;
    for item in select value from jsonb_array_elements(payload->'cost_components') loop
      v_item_amount := nullif(item->>'amount', '')::numeric;
      if nullif(btrim(item->>'concept'), '') is null
         or v_item_amount is null or v_item_amount < 0 or v_item_amount = 'NaN'::numeric then
        raise exception using errcode = '22023', message = 'componente de costo inválido';
      end if;
      v_components_total := v_components_total + v_item_amount;
    end loop;
  elsif not v_new then
    v_components_total := v_old_components_total;
  end if;

  if payload ? 'direct_cost' then
    v_direct_cost := nullif(payload->>'direct_cost', '')::numeric;
    if v_direct_cost is null or v_direct_cost < 0 or v_direct_cost = 'NaN'::numeric then
      raise exception using errcode = '22023', message = 'costo directo inválido';
    end if;
  elsif not v_new then
    v_direct_cost := coalesce(
      p.direct_cost,
      greatest(0::numeric, p.base_cost - v_old_components_total)
    );
  else
    v_direct_cost := null;
  end if;

  if v_has_cost_change then
    v_cost := case when v_direct_cost is null then null
      else round((v_direct_cost + v_components_total)::numeric, 4) end;
  else
    v_cost := p.base_cost;
  end if;

  if v_name is null then
    raise exception using errcode = '22023', message = 'nombre obligatorio';
  end if;
  if (v_new or payload ? 'brand_id') and (
    v_brand is null or not exists (
      select 1 from erp.brands
       where id = v_brand and organization_id = org_id and is_active
    )
  ) then
    raise exception using errcode = '22023', message = 'marca activa obligatoria';
  end if;
  if (v_new or payload ? 'category_id') and (
    v_category is null or not exists (
      select 1 from erp.product_categories
       where id = v_category and organization_id = org_id and is_active
    )
  ) then
    raise exception using errcode = '22023', message = 'categoría activa obligatoria';
  end if;
  if v_template not in ('celular', 'accesorio', 'funda') then
    raise exception using errcode = '22023', message = 'plantilla inválida';
  end if;
  if (v_new or payload ? 'model_id' or payload ? 'sheet_template') and v_template = 'celular'
     and (v_model is null or not exists (
       select 1 from erp.product_models
        where id = v_model and organization_id = org_id and brand_id = v_brand and is_active
     )) then
    raise exception using errcode = '22023',
      message = 'el celular requiere un modelo activo de la marca';
  end if;
  if (v_new or payload ? 'model_id' or payload ? 'sheet_template')
     and v_template in ('accesorio', 'funda') and v_model is not null then
    raise exception using errcode = '22023',
      message = 'el accesorio usa modelos compatibles, no model_id';
  end if;
  if v_template = 'celular' and payload ? 'compatible_model_ids'
     and jsonb_array_length(payload->'compatible_model_ids') > 0 then
    raise exception using errcode = '22023', message = 'el celular no admite modelos compatibles';
  end if;
  if v_new and (v_cost is null or v_cost <= 0 or v_cost = 'NaN'::numeric) then
    raise exception using errcode = '22023', message = 'costo mayor a cero obligatorio en altas';
  end if;
  if v_price is null or v_price < 0 or v_price = 'NaN'::numeric then
    raise exception using errcode = '22023', message = 'precio inválido';
  end if;

  if payload ? 'condition' then
    v_condition := lower(nullif(btrim(payload->>'condition'), ''));
    if v_condition is not null and v_condition not in ('nuevo', 'usado', 'reacondicionado') then
      raise exception using errcode = '22023', message = 'condición inválida';
    end if;
    v_legacy_condition := false;
  end if;
  v_capacity := case when payload ? 'capacity'
    then nullif(btrim(payload->>'capacity'), '') else v_capacity end;
  if payload ? 'tags' then
    if jsonb_typeof(payload->'tags') <> 'array' then
      raise exception using errcode = '22023', message = 'tags debe ser un arreglo';
    end if;
    select coalesce(array_agg(tag order by first_ord), '{}') into v_tags from (
      select distinct on (lower(btrim(value))) btrim(value) as tag, ord as first_ord
      from jsonb_array_elements_text(payload->'tags') with ordinality as t(value, ord)
      where btrim(value) <> '' order by lower(btrim(value)), ord
    ) normalized;
  else
    v_tags := coalesce(v_tags, '{}');
  end if;

  if v_new then
    v_code := erp.next_catalog_product_code(v_category);
    v_result := erp.create_catalog_product_with_variants(
      v_code, v_name, 'product', 'quantity', v_category, v_brand, v_model, null,
      v_cost, v_price, coalesce((payload->>'tax_rate_percent')::numeric, 21), '[]'::jsonb
    );
    v_id := (v_result->>'product_id')::uuid;
  end if;

  update erp.products set
    internal_name = v_name,
    public_name = case when payload ? 'public_name'
      then nullif(regexp_replace(btrim(payload->>'public_name'), '[[:space:]]+', ' ', 'g'), '')
      else public_name end,
    internal_description = case when payload ? 'internal_description'
      then payload->>'internal_description' else internal_description end,
    public_description = case when payload ? 'public_description'
      then payload->>'public_description' else public_description end,
    category_id = v_category,
    brand_id = v_brand,
    model_id = v_model,
    sheet_template = v_template,
    direct_cost = case when v_has_cost_change then v_direct_cost else direct_cost end,
    base_cost = case when v_has_cost_change then v_cost else base_cost end,
    base_sale_price = v_price,
    tags = v_tags,
    condition = v_condition,
    capacity = v_capacity,
    sheet_fields_initialized = not v_legacy_condition,
    supplier_code = case when payload ? 'supplier_code'
      then nullif(btrim(payload->>'supplier_code'), '') else supplier_code end,
    secondary_code = case when payload ? 'secondary_code'
      then nullif(btrim(payload->>'secondary_code'), '') else secondary_code end,
    preferred_supplier_id = case when payload ? 'preferred_supplier_id'
      then nullif(payload->>'preferred_supplier_id', '')::uuid else preferred_supplier_id end,
    updated_by = auth.uid()
  where id = v_id and organization_id = org_id;

  if payload ? 'variants' then
    perform erp.manage_product_variants(v_id, payload->'variants', null);
    for item in select value from jsonb_array_elements(payload->'variants') loop
      if item ? 'color_id' then
        v_color := nullif(item->>'color_id', '')::uuid;
        if v_color is not null and not exists (
          select 1 from erp.colors
           where id = v_color and organization_id = org_id and is_active
        ) then
          raise exception using errcode = '22023', message = 'color inválido';
        end if;
        update erp.product_variants set
          color_id = v_color,
          name = case when v_color is not null
            then (select name from erp.colors where id = v_color) else name end,
          attributes = case when v_color is not null
            then jsonb_set(
              attributes, '{color}',
              to_jsonb((select name from erp.colors where id = v_color)), true
            )
            else attributes end
        where product_id = v_id and organization_id = org_id
          and upper(btrim(code)) = upper(btrim(item->>'code'));
      else
        update erp.product_variants v set
          name = c.name,
          attributes = jsonb_set(v.attributes, '{color}', to_jsonb(c.name), true)
        from erp.colors c
        where v.product_id = v_id and v.organization_id = org_id
          and upper(btrim(v.code)) = upper(btrim(item->>'code'))
          and c.id = v.color_id and c.organization_id = org_id;
      end if;
    end loop;
  end if;

  if payload ? 'compatible_model_ids' then
    if jsonb_typeof(payload->'compatible_model_ids') <> 'array' then
      raise exception using errcode = '22023',
        message = 'modelos compatibles debe ser un arreglo';
    end if;
    select coalesce(array_agg(x::uuid), '{}') into v_models
      from jsonb_array_elements_text(payload->'compatible_model_ids') x;
    perform erp.set_product_compatible_models(v_id, v_models, null);
  end if;

  if payload ? 'media' then
    if jsonb_typeof(payload->'media') <> 'array' then
      raise exception using errcode = '22023', message = 'media debe ser un arreglo';
    end if;
    update erp.products set media_initialized = true where id = v_id and organization_id = org_id;
    update erp.product_media set is_active = false, is_primary = false, updated_by = auth.uid()
     where product_id = v_id and organization_id = org_id and is_active;
    for item in select value from jsonb_array_elements(payload->'media') loop
      v_media_id := coalesce(nullif(item->>'id', '')::uuid, gen_random_uuid());
      if v_media_id = any(v_seen) then
        raise exception using errcode = '22023', message = 'foto duplicada';
      end if;
      v_seen := array_append(v_seen, v_media_id);
      v_variant := nullif(item->>'variant_id', '')::uuid;
      if v_variant is null and nullif(item->>'variant_code', '') is not null then
        select id into v_variant from erp.product_variants
         where product_id = v_id and organization_id = org_id
           and upper(btrim(code)) = upper(btrim(item->>'variant_code'));
        if v_variant is null then
          raise exception using errcode = '22023', message = 'variante de foto inexistente';
        end if;
      end if;
      v_ord := (item->>'sort_order')::integer;
      if nullif(btrim(item->>'storage_path'), '') is null or v_ord is null then
        raise exception using errcode = '22023', message = 'foto requiere ruta y orden';
      end if;
      if exists (
        select 1 from erp.product_media
         where id = v_media_id and (organization_id <> org_id or product_id <> v_id)
      ) then
        raise exception using errcode = '23514', message = 'foto pertenece a otro producto';
      end if;
      insert into erp.product_media(
        id, organization_id, product_id, variant_id, storage_path,
        sort_order, is_primary, alt_text, created_by, updated_by
      )
      values(
        v_media_id, org_id, v_id, v_variant, btrim(item->>'storage_path'),
        v_ord, coalesce((item->>'is_primary')::boolean, false),
        item->>'alt_text', auth.uid(), auth.uid()
      )
      on conflict(id) do update set
        variant_id = excluded.variant_id,
        storage_path = excluded.storage_path,
        sort_order = excluded.sort_order,
        is_primary = excluded.is_primary,
        alt_text = excluded.alt_text,
        is_active = true,
        updated_by = auth.uid()
      where erp.product_media.organization_id = org_id
        and erp.product_media.product_id = v_id;
      if not found then
        raise exception using errcode = '23514', message = 'foto pertenece a otro producto';
      end if;
    end loop;
    update erp.product_variants v set image_path = m.storage_path
      from erp.product_media m
     where v.organization_id = org_id and v.product_id = v_id
       and m.organization_id = org_id and m.product_id = v_id
       and m.variant_id = v.id and m.is_active and m.is_primary
       and v.image_path is distinct from m.storage_path;
  end if;

  if payload ? 'initial_stock' then
    if jsonb_typeof(payload->'initial_stock') <> 'array' then
      raise exception using errcode = '22023', message = 'initial_stock debe ser un arreglo';
    end if;
    for item in select value from jsonb_array_elements(payload->'initial_stock') loop
      if jsonb_typeof(item) <> 'object'
         or coalesce(item->>'quantity', '') !~ '^[0-9]+$'
         or coalesce(item->>'unit_cost', '') !~ '^[0-9]+([.][0-9]+)?$' then
        raise exception using errcode = '22023', message = 'cantidad o costo inválido';
      end if;
      v_quantity := (item->>'quantity')::numeric;
      v_unit_cost := (item->>'unit_cost')::numeric;
      if v_quantity <= 0 then
        raise exception using errcode = '22023', message = 'cantidad debe ser mayor a cero';
      end if;
      v_location := nullif(item->>'location_id', '')::uuid;
      select l.branch_id into v_line_branch from erp.locations l
       where l.id = v_location and l.organization_id = org_id and l.is_active;
      if v_line_branch is null then
        raise exception using errcode = '22023', message = 'ubicación inválida';
      end if;
      if not erp.has_permission('stock.adjust', v_line_branch) then
        raise exception using errcode = '42501', message = 'stock.adjust permission is required';
      end if;
      if v_branch is not null and v_branch <> v_line_branch then
        raise exception using errcode = '22023',
          message = 'las ubicaciones deben pertenecer a la misma sucursal';
      end if;
      v_branch := v_line_branch;
      v_variant := nullif(item->>'variant_id', '')::uuid;
      if v_variant is null and nullif(btrim(item->>'variant_code'), '') is not null then
        select v.id into v_variant from erp.product_variants v
         where v.organization_id = org_id and v.product_id = v_id
           and upper(btrim(v.code)) = upper(btrim(item->>'variant_code')) and v.is_active;
      end if;
      if v_variant is null or not exists (
        select 1 from erp.product_variants v
         where v.id = v_variant and v.product_id = v_id
           and v.organization_id = org_id and v.is_active
      ) then
        raise exception using errcode = '22023', message = 'variante activa inválida';
      end if;
      v_stock_lines := v_stock_lines || jsonb_build_array(jsonb_build_object(
        'product_id', v_id, 'variant_id', v_variant, 'quantity', v_quantity,
        'unit_cost', v_unit_cost, 'from_location_id', null, 'to_location_id', v_location
      ));
    end loop;
    if jsonb_array_length(v_stock_lines) > 0 then
      perform erp.post_stock_document(
        'adjustment', v_branch, 'sheet-initial-' || gen_random_uuid()::text,
        'Ingreso inicial desde ficha', v_stock_lines, false, null, null
      );
    end if;
  end if;

  if payload ? 'barcode' then
    v_barcode := nullif(btrim(payload->>'barcode'), '');
    if v_barcode is not null then
      select * into v_identifier from erp.product_identifiers
       where organization_id = org_id
         and normalized_value = upper(regexp_replace(v_barcode, '[[:space:]]+', '', 'g'));
      if found and (
        v_identifier.product_id <> v_id
        or v_identifier.variant_id is not null
        or v_identifier.kind <> 'barcode'
      ) then
        raise exception using errcode = '23505', message = 'código de barras ya asignado';
      end if;
    end if;
    update erp.product_identifiers
       set is_primary = false, is_active = false, updated_by = auth.uid()
     where organization_id = org_id and product_id = v_id
       and variant_id is null and kind = 'barcode' and (is_primary or is_active);
    if v_barcode is not null and v_identifier.id is null then
      insert into erp.product_identifiers(
        organization_id, product_id, kind, value, is_primary, is_active, created_by
      ) values (org_id, v_id, 'barcode', v_barcode, true, true, auth.uid());
    elsif v_barcode is not null then
      update erp.product_identifiers
         set is_active = true, is_primary = true, updated_by = auth.uid()
       where id = v_identifier.id;
    end if;
  end if;

  if payload ? 'cost_components' then
    update erp.product_cost_components set is_active = false
     where organization_id = org_id and product_id = v_id
       and variant_id is null and is_active;
    for item in select value from jsonb_array_elements(payload->'cost_components') loop
      insert into erp.product_cost_components(
        organization_id, product_id, concept, amount, currency, created_by
      ) values (
        org_id, v_id, btrim(item->>'concept'), (item->>'amount')::numeric, 'ARS', auth.uid()
      );
    end loop;
  end if;

  select jsonb_build_object(
    'product', to_jsonb(pr),
    'variants', coalesce((
      select jsonb_agg(to_jsonb(v) order by v.created_at)
        from erp.product_variants v
       where v.product_id = pr.id and v.organization_id = org_id
    ), '[]'::jsonb),
    'media', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.sort_order)
        from erp.product_media m
       where m.product_id = pr.id and m.organization_id = org_id and m.is_active
    ), '[]'::jsonb)
  ) into v_result
  from erp.products pr
  where pr.id = v_id and pr.organization_id = org_id;
  return v_result;
end $$;

revoke all on function erp.save_catalog_product_sheet(jsonb, timestamptz) from public, anon;
grant execute on function erp.save_catalog_product_sheet(jsonb, timestamptz)
  to authenticated, service_role;

create or replace function erp.prevent_product_deactivation_with_reservations()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_reserved numeric;
begin
  if old.is_active and not new.is_active then
    perform pg_advisory_xact_lock(hashtext(new.organization_id::text), hashtext(new.id::text));
    perform 1
      from erp.stock_balances sb
     where sb.organization_id = new.organization_id
       and sb.product_id = new.id
     order by sb.id
     for share;
    select greatest(
      coalesce((
        select sum(sr.quantity)
          from erp.stock_reservations sr
          join erp.stock_reservation_batches srb
            on srb.id = sr.batch_id
           and srb.organization_id = sr.organization_id
         where sr.organization_id = new.organization_id
           and sr.product_id = new.id
           and srb.status = 'active'
      ), 0::numeric),
      coalesce((
        select sum(sb.quantity_reserved)
          from erp.stock_balances sb
         where sb.organization_id = new.organization_id
           and sb.product_id = new.id
           and sb.quantity_reserved > 0
      ), 0::numeric)
    ) into v_reserved;
    if v_reserved > 0 then
      raise exception using errcode = '23514',
        message = format(
          'Tiene %s unidades reservadas para reparaciones u órdenes',
          rtrim(to_char(v_reserved, 'FM999999999999999990.9999'), '.')
        );
    end if;
  end if;
  return new;
end $$;

revoke all on function erp.prevent_product_deactivation_with_reservations()
  from public, anon, authenticated;
drop trigger if exists products_prevent_deactivation_with_reservations on erp.products;
create trigger products_prevent_deactivation_with_reservations
  before update of is_active on erp.products
  for each row execute function erp.prevent_product_deactivation_with_reservations();

create or replace function erp.set_products_active(
  product_ids uuid[],
  active boolean,
  operation_reason text
)
returns table(product_id uuid, success boolean, message text)
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_id uuid;
  v_prod erp.products%rowtype;
  v_active_flag boolean;
  v_reserved numeric;
  v_inactive_compat boolean;
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('catalog.manage') then
    raise exception using errcode = '42501', message = 'catalog.manage permission required';
  end if;
  if product_ids is null or cardinality(product_ids) = 0 or active is null
     or length(btrim(coalesce(operation_reason, ''))) < 3 then
    raise exception using errcode = '22023', message = 'productos y motivo obligatorios';
  end if;

  foreach v_id in array product_ids loop
    begin
      select * into v_prod from erp.products p
       where p.id = v_id and p.organization_id = v_org for update;
      if not found then
        product_id := v_id; success := false; message := 'Producto no encontrado';
        return next; continue;
      end if;

      if v_prod.is_active is distinct from active then
        if active then
          select t.is_active into v_active_flag
            from erp.product_types t
           where t.id = v_prod.product_type_id
             and t.organization_id = v_org
             and t.item_kind = v_prod.item_kind
             for update;
          if not coalesce(v_active_flag, false) then
            product_id := v_id; success := false;
            message := 'No se puede activar: el tipo de producto está inactivo.';
            return next; continue;
          end if;

          if v_prod.category_id is not null then
            select c.is_active into v_active_flag
              from erp.product_categories c
             where c.id = v_prod.category_id and c.organization_id = v_org for update;
            if not coalesce(v_active_flag, false) then
              product_id := v_id; success := false;
              message := 'No se puede activar: la categoría está inactiva.';
              return next; continue;
            end if;
          end if;

          if v_prod.brand_id is not null then
            select b.is_active into v_active_flag
              from erp.brands b
             where b.id = v_prod.brand_id and b.organization_id = v_org for update;
            if not coalesce(v_active_flag, false) then
              product_id := v_id; success := false;
              message := 'No se puede activar: la marca está inactiva.';
              return next; continue;
            end if;
          end if;

          if v_prod.model_id is not null then
            select m.is_active into v_active_flag
              from erp.product_models m
             where m.id = v_prod.model_id and m.organization_id = v_org for update;
            if not coalesce(v_active_flag, false) then
              product_id := v_id; success := false;
              message := 'No se puede activar: el modelo está inactivo.';
              return next; continue;
            end if;
          end if;

          perform 1 from erp.brands b
           where b.organization_id = v_org and b.id in (
             select m.brand_id
               from erp.product_compatible_models c
               join erp.product_models m
                 on m.id = c.model_id and m.organization_id = v_org
              where c.organization_id = v_org and c.product_id = v_id and c.is_active
           ) order by b.id for update;
          perform 1 from erp.product_models m
           where m.organization_id = v_org and m.id in (
             select c.model_id from erp.product_compatible_models c
              where c.organization_id = v_org and c.product_id = v_id and c.is_active
           ) order by m.id for update;
          select exists (
            select 1
              from erp.product_compatible_models c
              join erp.product_models m
                on m.id = c.model_id and m.organization_id = v_org
              join erp.brands b
                on b.id = m.brand_id and b.organization_id = v_org
             where c.organization_id = v_org and c.product_id = v_id
               and c.is_active and (not m.is_active or not b.is_active)
          ) into v_inactive_compat;
          if v_inactive_compat then
            product_id := v_id; success := false;
            message := 'No se puede activar: tiene modelos compatibles o marcas inactivos.';
            return next; continue;
          end if;
        else
          perform pg_advisory_xact_lock(hashtext(v_org::text), hashtext(v_id::text));
          perform 1
            from erp.stock_balances sb
           where sb.organization_id = v_org
             and sb.product_id = v_id
           order by sb.id
           for share;
          select greatest(
            coalesce((
              select sum(sr.quantity)
                from erp.stock_reservations sr
                join erp.stock_reservation_batches srb
                  on srb.id = sr.batch_id
                 and srb.organization_id = sr.organization_id
               where sr.organization_id = v_org
                 and sr.product_id = v_id
                 and srb.status = 'active'
            ), 0::numeric),
            coalesce((
              select sum(sb.quantity_reserved)
                from erp.stock_balances sb
               where sb.organization_id = v_org
                 and sb.product_id = v_id
                 and sb.quantity_reserved > 0
            ), 0::numeric)
          ) into v_reserved;
          if v_reserved > 0 then
            product_id := v_id; success := false;
            message := format(
              'Tiene %s unidades reservadas para reparaciones u órdenes',
              rtrim(to_char(v_reserved, 'FM999999999999999990.9999'), '.')
            );
            return next; continue;
          end if;
        end if;

        update erp.products p
           set is_active = active, updated_by = auth.uid()
         where p.id = v_id and p.organization_id = v_org;
        insert into erp.audit_events(
          organization_id, actor_user_id, schema_name, table_name,
          record_id, action, reason, old_values, new_values
        ) values (
          v_org, auth.uid(), 'erp', 'products', v_id::text, 'update',
          btrim(operation_reason),
          jsonb_build_object('is_active', v_prod.is_active),
          jsonb_build_object('is_active', active)
        );
      end if;

      product_id := v_id;
      success := true;
      message := case when v_prod.is_active = active then 'Sin cambios' else 'Actualizado' end;
      return next;
    exception when others then
      product_id := v_id; success := false; message := sqlerrm; return next;
    end;
  end loop;
end $$;

revoke all on function erp.set_products_active(uuid[], boolean, text) from public, anon;
grant execute on function erp.set_products_active(uuid[], boolean, text) to authenticated;

create or replace function erp.get_catalog_sheet_cost(p_product_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_base numeric;
  v_direct numeric;
  v_components numeric;
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('catalog.manage') then
    raise exception using errcode = '42501', message = 'catalog.manage permission required';
  end if;
  select p.base_cost, p.direct_cost into v_base, v_direct
    from erp.products p
   where p.id = p_product_id and p.organization_id = v_org;
  if not found then
    raise exception using errcode = 'P0002', message = 'producto no encontrado';
  end if;
  select coalesce(sum(c.amount), 0::numeric) into v_components
    from erp.product_cost_components c
   where c.organization_id = v_org
     and c.product_id = p_product_id
     and c.variant_id is null
     and c.is_active;
  return jsonb_build_object(
    'direct_cost', coalesce(v_direct, greatest(0::numeric, v_base - v_components)),
    'effective_cost', v_base
  );
end $$;

revoke all on function erp.get_catalog_sheet_cost(uuid) from public, anon;
grant execute on function erp.get_catalog_sheet_cost(uuid) to authenticated;

create or replace function erp.product_has_sales(product_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_product_id uuid := product_id;
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('catalog.view') then
    raise exception using errcode = '42501', message = 'catalog.view permission required';
  end if;
  if v_product_id is null then
    return false;
  end if;
  if not exists (
    select 1 from erp.products p
     where p.id = v_product_id and p.organization_id = v_org
  ) then
    return false;
  end if;
  return exists (
    select 1 from erp.sale_lines sl
     where sl.organization_id = v_org and sl.product_id = v_product_id
  ) or exists (
    select 1 from erp.web_order_lines wol
     where wol.organization_id = v_org and wol.product_id = v_product_id
  );
end $$;

revoke all on function erp.product_has_sales(uuid) from public, anon;
grant execute on function erp.product_has_sales(uuid) to authenticated;

create or replace function erp.search_catalog_identifier_products(p_search text)
returns table(product_id uuid)
language sql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
  select distinct i.product_id from erp.product_identifiers i
   where auth.uid() is not null and erp.has_permission('catalog.view')
     and i.organization_id = erp.current_organization_id() and i.is_active
     and i.value ilike '%' || p_search || '%'
$$;

revoke all on function erp.search_catalog_identifier_products(text) from public, anon;
grant execute on function erp.search_catalog_identifier_products(text) to authenticated;

create or replace function erp.get_catalog_kpis(
  search_text text default null,
  target_category_id uuid default null,
  include_inactive boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_term text := nullif(
    translate(regexp_replace(search_text, '^\s+|\s+$', '', 'g'), ',()', ''),
    ''
  );
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('catalog.view') then
    raise exception using errcode = 'insufficient_privilege',
      message = 'catalog.view permission required';
  end if;

  return (
    with stock_by_product as (
      select s.product_id, sum(s.available) as available,
        sum(s.stock_value_ars) as stock_value_ars
      from erp.catalog_sellable_stock(v_org) s
      group by s.product_id
    )
    select jsonb_build_object(
      'total_products', count(*),
      'stock_value_ars', coalesce(sum(s.stock_value_ars), 0),
      'low_stock_count', count(*) filter (
        where p.is_active and p.inventory_tracking <> 'none' and s.available between 1 and 3
      ),
      'out_of_stock_count', count(*) filter (
        where p.is_active and p.inventory_tracking <> 'none' and coalesce(s.available, 0) <= 0
      )
    )
    from erp.products p
    left join stock_by_product s on s.product_id = p.id
    where p.organization_id = v_org
      and (include_inactive or p.is_active)
      and (target_category_id is null or p.category_id = target_category_id)
      and (
        v_term is null
        or p.internal_name ilike '%' || v_term || '%'
        or p.internal_code ilike '%' || v_term || '%'
        or p.supplier_code ilike '%' || v_term || '%'
        or p.secondary_code ilike '%' || v_term || '%'
        or exists (
          select 1 from erp.product_identifiers i
           where i.organization_id = v_org and i.product_id = p.id
             and i.is_active and i.value ilike '%' || v_term || '%'
        )
      )
  );
end;
$$;

create or replace function erp.list_catalog_suppliers()
returns table(id uuid, display_name text, is_active boolean)
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
begin
  if auth.uid() is null or erp.current_organization_id() is null
     or not erp.has_permission('catalog.manage') then
    raise exception using errcode = '42501', message = 'catalog.manage permission required';
  end if;
  return query select s.id, s.display_name, s.is_active from erp.suppliers s
   where s.organization_id = erp.current_organization_id() order by s.display_name;
end $$;

revoke all on function erp.list_catalog_suppliers() from public, anon;
grant execute on function erp.list_catalog_suppliers() to authenticated;
