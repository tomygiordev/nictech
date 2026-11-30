-- Pantalla de precios del ERP: listado paginado con costo efectivo y
-- actualización de precios en lote (productos y variantes con precio propio).
-- No crea tablas: el historial queda en el audit trigger existente de
-- erp.products / erp.product_variants (erp.audit_row_change).

create or replace function erp.list_catalog_price_grid(
  p_search text default null,
  p_type_id uuid default null,
  p_category_id uuid default null,
  p_brand_id uuid default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_pattern text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_can_cost boolean;
  v_total integer;
  v_rows jsonb;
begin
  if auth.uid() is null or v_org is null or not (
    erp.has_permission('pricing.view')
    or erp.has_permission('pricing.manage')
    or erp.has_permission('catalog.manage')
  ) then
    raise exception using errcode = '42501', message = 'Se requiere permiso de precios';
  end if;

  v_can_cost := erp.has_permission('costs.view') or erp.has_permission('costs.manage');
  if v_search is not null then
    v_pattern := '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  select count(*) into v_total
    from erp.products p
   where p.organization_id = v_org
     and p.is_active
     and p.item_kind = 'product'
     and (p_type_id is null or p.product_type_id = p_type_id)
     and (p_category_id is null or p.category_id = p_category_id)
     and (p_brand_id is null or p.brand_id = p_brand_id)
     and (v_pattern is null
       or p.internal_name ilike v_pattern
       or p.internal_code ilike v_pattern
       or coalesce(p.public_name, '') ilike v_pattern);

  select coalesce(jsonb_agg(item order by item_name, item_id), '[]'::jsonb) into v_rows
  from (
    select
      page.id as item_id,
      page.internal_name as item_name,
      jsonb_build_object(
        'product_id', page.id,
        'internal_code', page.internal_code,
        'name', page.internal_name,
        'type_id', page.product_type_id,
        'type_name', t.name,
        'category_id', page.category_id,
        'category_name', c.name,
        'brand_id', page.brand_id,
        'brand_name', b.name,
        'price', page.base_sale_price,
        'cost', case when v_can_cost then page.base_cost else null end,
        'tax_rate_percent', page.tax_rate_percent,
        'web_status', page.web_status,
        'web_price', page.web_price_ars,
        'variants', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', v.id,
            'code', v.code,
            'name', v.name,
            'price', v.final_price_ars,
            'web_price', v.web_price_ars
          ) order by v.code)
          from erp.product_variants v
          where v.organization_id = v_org
            and v.product_id = page.id
            and v.is_active
            and v.final_price_ars is not null
        ), '[]'::jsonb)
      ) as item
    from (
      select p.*
        from erp.products p
       where p.organization_id = v_org
         and p.is_active
         and p.item_kind = 'product'
         and (p_type_id is null or p.product_type_id = p_type_id)
         and (p_category_id is null or p.category_id = p_category_id)
         and (p_brand_id is null or p.brand_id = p_brand_id)
         and (v_pattern is null
           or p.internal_name ilike v_pattern
           or p.internal_code ilike v_pattern
           or coalesce(p.public_name, '') ilike v_pattern)
       order by p.internal_name, p.id
       limit v_limit offset v_offset
    ) page
    left join erp.product_types t on t.id = page.product_type_id and t.organization_id = v_org
    left join erp.product_categories c on c.id = page.category_id and c.organization_id = v_org
    left join erp.brands b on b.id = page.brand_id and b.organization_id = v_org
  ) ordered;

  return jsonb_build_object(
    'total', v_total,
    'can_view_cost', v_can_cost,
    'rows', v_rows
  );
end;
$$;

revoke all on function erp.list_catalog_price_grid(text, uuid, uuid, uuid, integer, integer)
  from public, anon, service_role;
grant execute on function erp.list_catalog_price_grid(text, uuid, uuid, uuid, integer, integer)
  to authenticated;

create or replace function erp.apply_catalog_price_changes(
  p_changes jsonb,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_reason text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Actualización de precios desde la pantalla de precios');
  v_item jsonb;
  v_product uuid;
  v_variant uuid;
  v_new numeric;
  v_expected numeric;
  v_current numeric;
  v_updated integer := 0;
  v_unchanged integer := 0;
  v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if v_actor is null or v_org is null or not erp.has_permission('pricing.manage') then
    raise exception using errcode = '42501', message = 'Se requiere permiso para actualizar precios';
  end if;

  if p_changes is null or jsonb_typeof(p_changes) <> 'array'
     or jsonb_array_length(p_changes) = 0 or jsonb_array_length(p_changes) > 500 then
    raise exception using errcode = '22023', message = 'Indicá entre 1 y 500 cambios de precio';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_changes) e(item)
    where jsonb_typeof(e.item) <> 'object'
       or coalesce(e.item->>'product_id', '') !~ v_uuid_re
       or (nullif(e.item->>'variant_id', '') is not null and (e.item->>'variant_id') !~ v_uuid_re)
       or coalesce(e.item->>'new_price', '') !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'
       or (nullif(e.item->>'expected_price', '') is not null
           and (e.item->>'expected_price') !~ '^[0-9]{1,10}(\.[0-9]{1,4})?$')
       or (e.item->>'new_price') ~ '^0+(\.0+)?$'
  ) then
    raise exception using errcode = '22023',
      message = 'Cada cambio necesita un producto y un precio mayor a cero con hasta dos decimales';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_changes) e(item)
    group by lower(e.item->>'product_id'), lower(coalesce(nullif(e.item->>'variant_id', ''), ''))
    having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'Un mismo producto o variante no puede repetirse en el lote';
  end if;

  perform set_config('erp.operation_reason', v_reason, true);

  -- Orden estable para evitar bloqueos cruzados entre lotes concurrentes.
  for v_item in
    select e.item
    from jsonb_array_elements(p_changes) e(item)
    order by lower(e.item->>'product_id'), lower(coalesce(nullif(e.item->>'variant_id', ''), ''))
  loop
    v_product := (v_item->>'product_id')::uuid;
    v_variant := nullif(v_item->>'variant_id', '')::uuid;
    v_new := (v_item->>'new_price')::numeric;
    v_expected := nullif(v_item->>'expected_price', '')::numeric;

    if v_variant is null then
      select p.base_sale_price into v_current
        from erp.products p
       where p.id = v_product and p.organization_id = v_org and p.item_kind = 'product'
       for update;
      if not found then
        raise exception using errcode = 'P0002', message = 'Producto no encontrado';
      end if;
      if v_expected is not null and v_current is distinct from v_expected then
        raise exception using errcode = '40001',
          message = 'El precio cambió mientras lo editabas. Recargá la lista e intentá de nuevo.';
      end if;
      if v_current = v_new then
        v_unchanged := v_unchanged + 1;
      else
        update erp.products
           set base_sale_price = v_new, updated_by = v_actor
         where id = v_product and organization_id = v_org;
        v_updated := v_updated + 1;
      end if;
    else
      select v.final_price_ars into v_current
        from erp.product_variants v
       where v.id = v_variant and v.product_id = v_product and v.organization_id = v_org
       for update;
      if not found then
        raise exception using errcode = 'P0002', message = 'Variante no encontrada para este producto';
      end if;
      if v_current is null then
        raise exception using errcode = '22023',
          message = 'La variante hereda el precio del producto; editá el precio del producto.';
      end if;
      if v_expected is not null and v_current is distinct from v_expected then
        raise exception using errcode = '40001',
          message = 'El precio cambió mientras lo editabas. Recargá la lista e intentá de nuevo.';
      end if;
      if v_current = v_new then
        v_unchanged := v_unchanged + 1;
      else
        update erp.product_variants
           set final_price_ars = v_new
         where id = v_variant and product_id = v_product and organization_id = v_org;
        v_updated := v_updated + 1;
      end if;
    end if;
  end loop;

  return jsonb_build_object('updated', v_updated, 'unchanged', v_unchanged);
end;
$$;

revoke all on function erp.apply_catalog_price_changes(jsonb, text)
  from public, anon, service_role;
grant execute on function erp.apply_catalog_price_changes(jsonb, text)
  to authenticated;
