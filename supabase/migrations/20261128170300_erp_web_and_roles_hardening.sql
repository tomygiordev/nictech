-- Eliminar caminos directos de escritura: las definiciones se modifican por save_custom_role.
revoke insert, update, delete on erp.roles, erp.role_permissions, erp.profile_permission_overrides
  from authenticated, anon, public, service_role;
drop policy if exists roles_insert on erp.roles;
drop policy if exists roles_update on erp.roles;
drop policy if exists roles_delete on erp.roles;
drop policy if exists roles_manage on erp.roles;
drop policy if exists role_permissions_manage on erp.role_permissions;
drop policy if exists role_permissions_update on erp.role_permissions;
drop policy if exists overrides_manage on erp.profile_permission_overrides;
drop policy if exists overrides_update on erp.profile_permission_overrides;

-- Una edición de ficha sin cambio de precio conserva el precio local.
create or replace function erp.sync_storefront_product_to_erp()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, public, pg_temp
as $$
declare
  target_org uuid;
  existing erp.products%rowtype;
  resolved_category uuid;
  resolved_brand uuid;
  resolved_model uuid;
  v_type uuid;
  v_unit uuid;
  img text;
  ord integer := 0;
  old_row boolean;
  v_condition text;
  v_tags text[];
  v_capacity text;
  v_legacy_condition boolean;
  v_images text[];
begin
  if pg_trigger_depth() > 1 or current_setting('erp.projecting_storefront_catalog', true) = 'on' then
    return coalesce(new, old);
  end if;
  if (select count(*) from erp.storefront_catalog_sync) <> 1 then
    return coalesce(new, old);
  end if;
  select organization_id into target_org from erp.storefront_catalog_sync;
  if not erp.storefront_catalog_write_allowed(target_org) then
    raise exception using errcode = '42501', message = 'catalog.manage is required for storefront catalog changes';
  end if;
  if tg_op = 'DELETE' then
    update erp.products set is_active = false, publish_on_web = false, allow_online_sale = false
    where id = old.id and organization_id = target_org;
    return old;
  end if;
  select * into existing from erp.products where id = new.id;
  old_row := found;
  if old_row and existing.organization_id <> target_org then
    raise exception using errcode = '23505', message = 'storefront UUID belongs to another ERP organization';
  end if;
  resolved_category := nullif(to_jsonb(new) ->> 'category_id', '')::uuid;
  resolved_model := nullif(to_jsonb(new) ->> 'model_id', '')::uuid;
  resolved_brand := coalesce(
    nullif(to_jsonb(new) ->> 'brand_id', '')::uuid,
    (select brand_id from erp.product_models where id = resolved_model and organization_id = target_org)
  );
  if nullif(btrim(new.name), '') is null or new.price is null or new.price < 0
     or new.price > 99999999999999.9999 or new.price = 'NaN'::numeric then
    raise exception using errcode = '23514', message = 'invalid storefront product name or price';
  end if;
  v_condition := lower(nullif(btrim(to_jsonb(new) ->> 'condition'), ''));
  v_legacy_condition := v_condition is not null and v_condition not in ('nuevo', 'usado', 'reacondicionado');
  if v_legacy_condition then
    v_condition := null;
  end if;
  select coalesce(array_agg(x.value order by x.ord), '{}')
    into v_tags
  from jsonb_array_elements_text(
    case when jsonb_typeof(to_jsonb(new) -> 'tags') = 'array' then to_jsonb(new) -> 'tags' else '[]'::jsonb end
  ) with ordinality x(value, ord);
  select coalesce(array_agg(x.value order by x.ord), '{}')
    into v_images
  from jsonb_array_elements_text(
    case when jsonb_typeof(to_jsonb(new) -> 'additional_images') = 'array' then to_jsonb(new) -> 'additional_images' else '[]'::jsonb end
  ) with ordinality x(value, ord);
  v_capacity := to_jsonb(new) ->> 'capacity';
  if old_row then
    update erp.products
       set internal_name = new.name,
           public_name = new.name,
           public_description = new.description,
           base_sale_price = case
             when tg_op = 'UPDATE' and new.price is not distinct from old.price then existing.base_sale_price
             else new.price
           end,
           web_image_path = new.image_url,
           category_id = resolved_category,
           brand_id = resolved_brand,
           model_id = resolved_model,
           tags = v_tags,
           condition = v_condition,
           capacity = v_capacity,
           sheet_fields_initialized = not v_legacy_condition,
           is_active = new.is_active,
           publish_on_web = new.is_active,
           allow_online_sale = new.is_active
     where id = new.id and organization_id = target_org;
  else
    select id into v_type from erp.product_types where organization_id = target_org and item_kind = 'product' and is_active order by created_at limit 1;
    select id into v_unit from erp.units_of_measure where organization_id = target_org and is_active order by created_at limit 1;
    insert into erp.products (
      id, organization_id, product_type_id, item_kind, category_id, brand_id, model_id, unit_id,
      internal_code, internal_name, public_name, public_description, inventory_tracking,
      base_sale_price, can_sell, publish_on_web, allow_online_sale, web_image_path,
      is_active, created_at, tags, condition, capacity, sheet_fields_initialized
    ) values (
      new.id, target_org, v_type, 'product', resolved_category, resolved_brand, resolved_model, v_unit,
      'WEB-' || replace(new.id::text, '-', ''), new.name, new.name, new.description, 'quantity',
      new.price, true, new.is_active, new.is_active, new.image_url,
      new.is_active, coalesce(new.created_at, now()), v_tags, v_condition, v_capacity, not v_legacy_condition
    );
  end if;
  if tg_op = 'INSERT'
     or (old.image_url, to_jsonb(old) -> 'additional_images') is distinct from (new.image_url, to_jsonb(new) -> 'additional_images') then
    update erp.products set media_initialized = true where id = new.id and organization_id = target_org;
    select coalesce(max(sort_order) + 1, 0) into ord
    from erp.product_media
    where organization_id = target_org and product_id = new.id and variant_id is not null and is_active;
    update erp.product_media
       set is_active = false, is_primary = false
     where organization_id = target_org and product_id = new.id and variant_id is null and is_active;
    if nullif(btrim(new.image_url), '') is not null then
      insert into erp.product_media (organization_id, product_id, storage_path, sort_order, is_primary)
      values (target_org, new.id, new.image_url, ord, true);
      ord := ord + 1;
    end if;
    foreach img in array v_images loop
      if nullif(btrim(img), '') is not null then
        insert into erp.product_media (organization_id, product_id, storage_path, sort_order, is_primary)
        values (target_org, new.id, img, ord, false);
        ord := ord + 1;
      end if;
    end loop;
  end if;
  return new;
end;
$$;


-- Lecturas de gestión web sin exigir permisos de catálogo interno.
drop policy if exists web_products_read on erp.products;
create policy web_products_read on erp.products for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('web.manage'));
drop policy if exists web_categories_read on erp.product_categories;
create policy web_categories_read on erp.product_categories for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('web.manage'));
drop policy if exists web_brands_read on erp.brands;
create policy web_brands_read on erp.brands for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('web.manage'));
drop policy if exists web_variants_read on erp.product_variants;
create policy web_variants_read on erp.product_variants for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('web.manage'));
drop policy if exists web_media_read on erp.product_media;
create policy web_media_read on erp.product_media for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('web.manage'));
drop policy if exists web_stock_balances_read on erp.stock_balances;
create policy web_stock_balances_read on erp.stock_balances for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('web.manage', branch_id));
drop policy if exists web_product_images_insert on storage.objects;
create policy web_product_images_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'product_images' and (storage.foldername(name))[1] = 'erp'
    and erp.has_permission('web.manage'));

-- La disponibilidad pública sale del mismo conjunto de depósitos que la proyección de stock legacy.
create or replace view public.storefront_product_display with (security_barrier = true) as
select
  p.id as product_id,
  p.is_featured,
  mode.stock_display_mode,
  stock.units > 0 as is_available,
  case when mode.stock_display_mode = 'exact' then stock.units end as display_stock,
  p.inventory_tracking = 'quantity' as is_purchasable
from erp.products p
left join erp.storefront_catalog_sync s on s.organization_id = p.organization_id
left join erp.web_publication_settings w on w.organization_id = p.organization_id
cross join lateral (
  select coalesce(p.web_stock_display_mode, w.default_stock_display_mode, 'availability') as stock_display_mode
) mode
cross join lateral (
  select least(2147483647, greatest(0, trunc(coalesce(sum(b.quantity_on_hand - b.quantity_reserved), 0))))::integer as units
  from erp.stock_balances b
  join erp.locations l on l.id = b.location_id and l.organization_id = b.organization_id
  where b.product_id = p.id
    and b.organization_id = p.organization_id
    and l.is_active and l.contributes_to_web_stock
) stock
where (s.organization_id is not null or coalesce(w.storefront_projection_enabled, false))
  and not coalesce(w.publication_paused, false)
  and p.item_kind = 'product'
  and p.is_active
  and p.can_sell
  and p.publish_on_web
  and p.allow_online_sale
  and p.web_status = 'published';

-- Las publicaciones antiguas de IMEI/serie permanecen visibles, pero ambas vistas las marcan solo consulta.
-- Los permisos de publicación existentes ya pasan por el checklist 170100, que exige inventario por cantidad.
create or replace view public.storefront_variant_display with (security_barrier = true) as
select
  v.id as variant_id,
  v.product_id,
  coalesce(nullif(v.attributes ->> 'color', ''), v.name) as color,
  v.image_path as image_url,
  round(coalesce(v.web_price_ars, v.final_price_ars, p.web_price_ars, p.base_sale_price), 2) as price,
  d.stock_display_mode,
  stock.units > 0 as is_available,
  case when d.stock_display_mode = 'exact' then stock.units end as display_stock,
  d.is_purchasable
from erp.product_variants v
join erp.products p on p.id = v.product_id and p.organization_id = v.organization_id
join public.storefront_product_display d on d.product_id = p.id
cross join lateral (
  select least(2147483647, greatest(0, trunc(coalesce(sum(b.quantity_on_hand - b.quantity_reserved), 0))))::integer as units
  from erp.stock_balances b
  join erp.locations l on l.id = b.location_id and l.organization_id = b.organization_id
  where b.product_id = v.product_id
    and b.organization_id = v.organization_id
    and b.variant_id = v.id
    and l.is_active and l.contributes_to_web_stock
) stock
where v.is_active;

revoke all on public.storefront_product_display, public.storefront_variant_display from public, anon, authenticated;
grant select on public.storefront_product_display, public.storefront_variant_display to anon, authenticated, service_role;

-- Las instalaciones que no importaron el esquema legacy no tienen estas tablas.
-- La lista de columnas se arma con las que existen realmente, excluyendo el stock crudo.
do $$
declare
  v_table text;
  v_columns text;
begin
  foreach v_table in array array['products', 'product_variants'] loop
    if to_regclass('public.' || v_table) is null then
      continue;
    end if;

    select string_agg(quote_ident(a.attname), ', ' order by a.attnum)
      into v_columns
    from pg_catalog.pg_attribute a
    where a.attrelid = to_regclass('public.' || v_table)
      and a.attnum > 0
      and not a.attisdropped
      and a.attname <> 'stock';

    execute format('revoke select on public.%I from public, anon', v_table);
    execute format('revoke select (stock) on public.%I from public, anon', v_table);
    execute format('grant select (%s) on public.%I to anon', v_columns, v_table);
  end loop;
end;
$$;

-- Registrar el primer par válido y no reemplazarlo si la configuración de la Edge Function diverge.
create or replace function erp.check_web_payment_preconditions(
  p_org uuid, p_branch uuid, p_location uuid, p_method uuid, p_snapshot uuid, p_items jsonb
) returns boolean
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_method uuid;
  v_location uuid;
begin
  if auth.role() is distinct from 'service_role' or p_org is null then return false; end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.reset:' || p_org::text, 0));
  -- La pausa no impide registrar el par de integración (la reapertura lo necesita); solo impide vender, más abajo.
  if not exists (select 1 from erp.branches b where b.id = p_branch and b.organization_id = p_org and b.is_active)
     or not exists (select 1 from erp.exchange_rate_snapshots e where e.id = p_snapshot
       and e.organization_id = p_org and e.quote_currency = 'ARS') then
    return false;
  end if;

  -- Los cambios protegidos por triggers esperarán a que se registre el par o falle la validación.
  perform 1 from erp.payment_methods m where m.id = p_method and m.organization_id = p_org
    and m.is_active and not m.requires_cash_session for share;
  if not found then return false; end if;
  perform 1 from erp.locations l where l.id = p_location and l.organization_id = p_org and l.branch_id = p_branch
    and l.is_active and l.contributes_to_web_stock for share;
  if not found then return false; end if;

  select w.integration_payment_method_id, w.integration_location_id into v_method, v_location
  from erp.web_publication_settings w where w.organization_id = p_org;
  if v_method is null or v_location is null then
    insert into erp.web_publication_settings as w (organization_id, integration_payment_method_id, integration_location_id)
    values (p_org, p_method, p_location)
    on conflict (organization_id) do update
      set integration_payment_method_id = excluded.integration_payment_method_id,
          integration_location_id = excluded.integration_location_id
      where (w.integration_payment_method_id is null or w.integration_payment_method_id = p_method)
        and (w.integration_location_id is null or w.integration_location_id = p_location)
        and (w.integration_payment_method_id is null or w.integration_location_id is null);
    select w.integration_payment_method_id, w.integration_location_id into v_method, v_location
    from erp.web_publication_settings w where w.organization_id = p_org;
  end if;
  if v_method is distinct from p_method or v_location is distinct from p_location then return false; end if;
  if erp.reset_web_publication_status(p_org) then return false; end if;

  if jsonb_typeof(p_items) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_items) = 0 then return false; end if;
  return not exists (
    select 1 from jsonb_to_recordset(p_items) as i(product_id uuid, variant_id uuid, quantity numeric)
    group by i.product_id, i.variant_id
    having bool_or(i.quantity is null or i.quantity <= 0) or coalesce((
      select sum(b.quantity_on_hand - b.quantity_reserved) from erp.stock_balances b
      where b.organization_id = p_org and b.location_id = p_location
        and b.product_id = i.product_id and b.variant_id is not distinct from i.variant_id
    ), 0) < sum(i.quantity)
  );
end;
$$;
revoke all on function erp.check_web_payment_preconditions(uuid, uuid, uuid, uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function erp.check_web_payment_preconditions(uuid, uuid, uuid, uuid, uuid, jsonb) to service_role;

create or replace function erp.guard_web_payment_integration()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
begin
  if tg_table_name = 'payment_methods' then
    if (case when tg_op = 'DELETE' then true
        else not new.is_active or new.requires_cash_session
          or (new.id, new.organization_id) is distinct from (old.id, old.organization_id)
        end)
       and exists (select 1 from erp.web_publication_settings w where w.organization_id = old.organization_id
         and w.integration_payment_method_id = old.id) then
      raise exception 'Es el medio de pago de la tienda online' using errcode = '55000';
    end if;
  elsif (case when tg_op = 'DELETE' then true
         else not new.is_active or not new.contributes_to_web_stock
           or (new.id, new.organization_id, new.branch_id) is distinct from (old.id, old.organization_id, old.branch_id)
         end)
      and exists (select 1 from erp.web_publication_settings w where w.organization_id = old.organization_id
        and w.integration_location_id = old.id) then
    raise exception 'Es el depósito de la tienda online' using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function erp.guard_web_payment_integration() from public, anon, authenticated, service_role;

drop trigger if exists protect_web_payment_method on erp.payment_methods;
create trigger protect_web_payment_method before update or delete on erp.payment_methods
for each row execute function erp.guard_web_payment_integration();

drop trigger if exists protect_web_payment_location on erp.locations;
create trigger protect_web_payment_location before update or delete on erp.locations
for each row execute function erp.guard_web_payment_integration();
