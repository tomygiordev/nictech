-- Etapa 7 (tanda B): sección Página web (catálogo web con destacado, precios web diferenciados y publicación de stock en 3 modos).

-- 1. Columnas de publicación web en erp.products y erp.product_variants.
alter table erp.products
  add column if not exists is_featured boolean not null default false,
  add column if not exists web_price_ars numeric(18, 4),
  add column if not exists web_stock_display_mode text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'products_web_price_ars_valid'
      and conrelid = 'erp.products'::regclass
  ) then
    alter table erp.products
      add constraint products_web_price_ars_valid
      check (
        web_price_ars is null
        or (web_price_ars > 0 and web_price_ars = round(web_price_ars, 2))
      );
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'products_web_stock_display_mode_valid'
      and conrelid = 'erp.products'::regclass
  ) then
    alter table erp.products
      add constraint products_web_stock_display_mode_valid
      check (
        web_stock_display_mode is null
        or web_stock_display_mode in ('exact', 'availability', 'hidden')
      );
  end if;
end
$$;

grant select (is_featured, web_price_ars, web_stock_display_mode) on erp.products to authenticated;

create index if not exists idx_erp_products_web_featured
  on erp.products (organization_id, is_featured)
  where is_active and publish_on_web and allow_online_sale;

alter table erp.product_variants
  add column if not exists web_price_ars numeric(18, 4);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'product_variants_web_price_ars_valid'
      and conrelid = 'erp.product_variants'::regclass
  ) then
    alter table erp.product_variants
      add constraint product_variants_web_price_ars_valid
      check (
        web_price_ars is null
        or (web_price_ars > 0 and web_price_ars = round(web_price_ars, 2))
      );
  end if;
end
$$;

grant select (web_price_ars) on erp.product_variants to authenticated;

-- 2. Configuración global de publicación de stock por organización.
create table if not exists erp.web_publication_settings (
  organization_id uuid primary key references erp.organizations(id) on delete cascade,
  default_stock_display_mode text not null default 'availability'
    constraint web_publication_settings_stock_mode_valid
    check (default_stock_display_mode in ('exact', 'availability', 'hidden')),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

alter table erp.web_publication_settings add column if not exists storefront_projection_enabled boolean not null default false;
alter table erp.web_publication_settings enable row level security;

create or replace function erp.is_storefront_projection_enabled(p_org uuid)
returns boolean
language sql stable
set search_path = pg_catalog, erp, pg_temp
as $$
  select exists (select 1 from erp.storefront_catalog_sync where organization_id = p_org)
    or exists (select 1 from erp.web_publication_settings where organization_id = p_org and storefront_projection_enabled)
$$;
revoke all on function erp.is_storefront_projection_enabled(uuid) from public, anon, authenticated, service_role;


drop policy if exists web_publication_settings_select_allowed on erp.web_publication_settings;
create policy web_publication_settings_select_allowed
on erp.web_publication_settings for select to authenticated
using (
  organization_id = erp.current_organization_id()
  and (
    erp.has_permission('catalog.view')
    or erp.has_permission('pricing.view')
    or erp.has_permission('stock.view')
    or erp.has_permission('orders.view')
    or erp.has_permission('configuration.view')
    or erp.has_permission('web.manage')
  )
);

revoke all on erp.web_publication_settings from public, anon, authenticated;
grant select on erp.web_publication_settings to authenticated;
grant all on erp.web_publication_settings to service_role;

-- 3. Permiso específico de gestión web (solo se agrega, sin modificar asignaciones previas).
insert into erp.permissions (code, module, name, description, is_sensitive, is_active)
values (
  'web.manage',
  'web',
  'Administrar página web',
  'Publicar productos en la tienda, configurar precios web y controlar la visualización de stock.',
  false,
  true
)
on conflict (code) do nothing;

insert into erp.role_permissions (organization_id, role_id, permission_id, is_active)
select r.organization_id, r.id, p.id, true
from erp.roles r
join erp.permissions p on p.code = 'web.manage'
where r.code in ('owner', 'admin')
  and r.is_system
on conflict (role_id, permission_id) do nothing;

-- 4. Columnas proyectadas en la tienda pública (si public.products existe en el entorno).
do $$
begin
  if to_regclass('public.products') is not null then
    alter table public.products
      add column if not exists is_featured boolean not null default false,
      add column if not exists stock_display_mode text not null default 'availability';

    if not exists (
      select 1
      from pg_constraint
      where conname = 'products_stock_display_mode_valid'
        and conrelid = 'public.products'::regclass
    ) then
      alter table public.products
        add constraint products_stock_display_mode_valid
        check (stock_display_mode in ('exact', 'availability', 'hidden'));
    end if;
  end if;
end
$$;

-- 5. Resolución de precio por canal: mantiene intacto POS y aplica precio web opcional en canal 'web'.
create or replace function erp.resolve_catalog_price_for_channel(
  p_org uuid,
  p_product uuid,
  p_variant uuid,
  p_at timestamptz,
  p_channel text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_product erp.products%rowtype;
  v_variant erp.product_variants%rowtype;
  v_list numeric(18, 4);
  v_price numeric;
  v_promo uuid;
  v_promo_ends_at timestamptz;
  v_source text := 'parent_base';
  v_override boolean := false;
begin
  if p_channel not in ('web', 'pos') or p_at is null then
    raise exception 'Canal o fecha inválidos' using errcode = '22023';
  end if;

  select * into v_product
  from erp.products
  where id = p_product
    and organization_id = p_org;

  if not found then
    raise exception 'product not found in current organization' using errcode = 'P0002';
  end if;

  if p_channel = 'web' and v_product.web_price_ars is not null then
    v_list := v_product.web_price_ars;
    v_source := 'web_product_override';
    v_override := true;
  else
    v_list := coalesce(v_product.base_sale_price, 0);
  end if;

  if p_variant is not null then
    select * into v_variant
    from erp.product_variants
    where id = p_variant
      and product_id = p_product
      and organization_id = p_org;

    if not found then
      raise exception 'variant not found for product in current organization' using errcode = 'P0002';
    end if;

    if p_channel = 'web' then
      if v_variant.web_price_ars is not null then
        v_list := v_variant.web_price_ars;
        v_source := 'web_variant_override';
        v_override := true;
      elsif v_variant.final_price_ars is not null then
        v_list := v_variant.final_price_ars;
        v_source := 'variant_override';
        v_override := true;
      elsif v_product.web_price_ars is not null then
        v_list := v_product.web_price_ars;
        v_source := 'web_parent_inherited';
        v_override := true;
      else
        v_list := coalesce(v_product.base_sale_price, 0);
        v_source := 'parent_inherited';
        v_override := false;
      end if;
    else
      if v_variant.final_price_ars is not null then
        v_list := v_variant.final_price_ars;
        v_source := 'variant_override';
        v_override := true;
      else
        v_list := coalesce(v_product.base_sale_price, 0);
        v_source := 'parent_inherited';
        v_override := false;
      end if;
    end if;
  end if;

  if v_list < 0 or v_list = 'NaN'::numeric then
    raise exception 'product price cannot be negative' using errcode = '23514';
  end if;

  select x.price, x.id, x.ends_at
    into v_price, v_promo, v_promo_ends_at
  from (
    select
      p.id,
      p.ends_at,
      greatest(
        0,
        round(
          case
            when p.kind = 'porcentaje' then v_list * (100 - p.value) / 100
            else p.value
          end,
          2
        )
      ) as price
    from erp.promotions p
    join erp.promotion_targets t
      on t.promotion_id = p.id
     and t.organization_id = p.organization_id
    where p.organization_id = p_org
      and p.is_active
      and t.is_active
      and t.product_id = p_product
      and (t.variant_id is null or t.variant_id = p_variant)
      and p_channel = any(p.channels)
      and p.starts_at <= p_at
      and (p.ends_at is null or p_at < p.ends_at)
  ) x
  where x.price < v_list
  order by x.price, x.id
  limit 1;

  return jsonb_build_object(
    'product_id', p_product,
    'variant_id', p_variant,
    'currency_code', 'ARS',
    'final_price_ars', coalesce(v_price, v_list),
    'list_price_ars', v_list,
    'promotion_id', v_promo,
    'promotion_ends_at', v_promo_ends_at,
    'tax_rate_percent', v_product.tax_rate_percent,
    'price_source', v_source,
    'is_override', v_override
  );
end;
$$;

revoke all on function erp.resolve_catalog_price_for_channel(uuid, uuid, uuid, timestamptz, text)
  from public, anon, authenticated, service_role;

-- 6. Proyección ERP -> tienda pública: usa precio web si existe, destacado y modo de stock efectivo.
create or replace function erp.project_catalog_sheet(p_org uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  p erp.products%rowtype;
  v_image text;
  v_gallery text[];
  v_visible boolean;
  v_tags text[];
  v_condition text;
  v_capacity text;
  v_web_price numeric(18, 4);
  v_stock_mode text;
  v_inserted integer;
  v_public jsonb;
  v_prev_projection text;
  v_category uuid;
  v_brand uuid;
  v_model uuid;
  v_model_brand uuid;
begin
  if to_regclass('public.products') is null or to_regclass('public.product_variants') is null then
    return;
  end if;
  if not erp.is_storefront_projection_enabled(p_org) then
    return;
  end if;
  select * into p
  from erp.products
  where id = p_id
    and organization_id = p_org
    and item_kind = 'product';
  if not found then
    return;
  end if;

  select coalesce(
    (
      select m.storage_path
      from erp.product_media m
      where m.organization_id = p_org
        and m.product_id = p_id
        and m.variant_id is null
        and m.is_active
        and m.is_primary
      limit 1
    ),
    p.web_image_path
  ) into v_image;

  execute 'select to_jsonb(w) from public.products w where id = $1' into v_public using p_id;

  if p.media_initialized then
    select coalesce(array_agg(m.storage_path order by m.sort_order, m.id), '{}')
      into v_gallery
    from erp.product_media m
    where m.organization_id = p_org
      and m.product_id = p_id
      and m.variant_id is null
      and m.is_active
      and not m.is_primary;
  else
    select coalesce(array_agg(x.value order by x.ord), '{}')
      into v_gallery
    from jsonb_array_elements_text(
      case
        when jsonb_typeof(v_public -> 'additional_images') = 'array'
          then v_public -> 'additional_images'
        else '[]'::jsonb
      end
    ) with ordinality x(value, ord);
  end if;

  if p.sheet_fields_initialized then
    v_tags := p.tags;
    v_condition := initcap(p.condition);
    v_capacity := p.capacity;
  else
    select coalesce(array_agg(x.value order by x.ord), p.tags)
      into v_tags
    from jsonb_array_elements_text(
      case
        when jsonb_typeof(v_public -> 'tags') = 'array' then v_public -> 'tags'
        else '[]'::jsonb
      end
    ) with ordinality x(value, ord);
    v_condition := v_public ->> 'condition';
    v_capacity := v_public ->> 'capacity';
  end if;

  v_visible := p.is_active and p.publish_on_web and p.allow_online_sale and p.can_sell;
  v_web_price := coalesce(p.web_price_ars, p.base_sale_price);
  select coalesce(
    p.web_stock_display_mode,
    (
      select s.default_stock_display_mode
      from erp.web_publication_settings s
      where s.organization_id = p_org
    ),
    'availability'
  ) into v_stock_mode;

  v_prev_projection := current_setting('erp.projecting_storefront_catalog', true);
  perform set_config('erp.projecting_storefront_catalog', 'on', true);

  begin
    v_category := p.category_id;
    v_brand := p.brand_id;
    v_model := p.model_id;
    if v_visible and not exists (select 1 from erp.storefront_catalog_sync where organization_id = p_org) then
      -- Reusar la identidad pública por nombre exacto sin cambiar la identidad ERP ni editar la ficha compartida.
      insert into public.categories (id, name)
      select c.id, c.name from erp.product_categories c where c.id = p.category_id and c.organization_id = p_org
      on conflict do nothing;
      select w.id into v_category
      from erp.product_categories c
      join public.categories w on w.id = c.id or w.name = c.name
      where c.id = p.category_id and c.organization_id = p_org
      order by (w.id = c.id) desc, w.id limit 1;

      insert into public.brands (id, name)
      select b.id, b.name from erp.brands b
      where b.organization_id = p_org and (b.id = p.brand_id or b.id in (
        select m.brand_id from erp.product_models m where m.id = p.model_id and m.organization_id = p_org
      ))
      on conflict do nothing;
      select w.id into v_brand
      from erp.brands b join public.brands w on w.id = b.id or w.name = b.name
      where b.id = p.brand_id and b.organization_id = p_org
      order by (w.id = b.id) desc, w.id limit 1;
      select w.id into v_model_brand
      from erp.product_models m
      join erp.brands b on b.id = m.brand_id and b.organization_id = m.organization_id
      join public.brands w on w.id = b.id or w.name = b.name
      where m.id = p.model_id and m.organization_id = p_org
      order by (w.id = b.id) desc, w.id limit 1;
      v_brand := coalesce(v_brand, v_model_brand);

      insert into public.models (id, brand_id, name)
      select case when exists (select 1 from public.models w where w.id = m.id and w.brand_id is distinct from v_model_brand)
          then gen_random_uuid() else m.id end,
        v_model_brand, m.name
      from erp.product_models m
      where m.id = p.model_id and m.organization_id = p_org and v_model_brand is not null
      on conflict do nothing;
      select w.id into v_model
      from erp.product_models m
      join public.models w on w.brand_id = v_model_brand and (w.id = m.id or w.name = m.name)
      where m.id = p.model_id and m.organization_id = p_org
      order by (w.id = m.id) desc, w.id limit 1;
    end if;

    if v_public is not null then
      update public.products
         set name = coalesce(nullif(p.public_name, ''), p.internal_name),
             description = p.public_description,
             price = v_web_price,
             image_url = v_image,
             is_active = v_visible,
             category_id = v_category,
             brand_id = v_brand,
             model_id = v_model
       where id = p_id
         and (name, description, price, image_url, is_active, category_id, brand_id, model_id)
          is distinct from (
            coalesce(nullif(p.public_name, ''), p.internal_name),
            p.public_description,
            v_web_price,
            v_image,
            v_visible,
            v_category,
            v_brand,
            v_model
          );
    elsif v_visible then
      insert into public.products (
        id, name, description, price, image_url, stock, is_active, category_id, brand_id, model_id
      )
      values (
        p.id,
        coalesce(nullif(p.public_name, ''), p.internal_name),
        p.public_description,
        v_web_price,
        v_image,
        0,
        true,
        v_category,
        v_brand,
        v_model
      );
    else
      perform set_config('erp.projecting_storefront_catalog', coalesce(v_prev_projection, ''), true);
      return;
    end if;

    if exists (
      select 1 from pg_attribute
      where attrelid = to_regclass('public.products') and attname = 'additional_images' and not attisdropped
    ) then
      execute
        'update public.products set additional_images = $1 '
        || 'where id = $2 and coalesce(additional_images, ''{}''::text[]) is distinct from $1'
        using v_gallery, p_id;
    end if;
    if exists (
      select 1 from pg_attribute
      where attrelid = to_regclass('public.products') and attname = 'tags' and not attisdropped
    ) then
      execute 'update public.products set tags = $1 where id = $2 and coalesce(tags, ''{}''::text[]) is distinct from $1'
        using v_tags, p_id;
    end if;
    if exists (
      select 1 from pg_attribute
      where attrelid = to_regclass('public.products') and attname = 'condition' and not attisdropped
    ) then
      execute 'update public.products set condition = $1 where id = $2 and condition is distinct from $1'
        using v_condition, p_id;
    end if;
    if exists (
      select 1 from pg_attribute
      where attrelid = to_regclass('public.products') and attname = 'capacity' and not attisdropped
    ) then
      execute 'update public.products set capacity = $1 where id = $2 and capacity is distinct from $1'
        using v_capacity, p_id;
    end if;
    if exists (
      select 1 from pg_attribute
      where attrelid = to_regclass('public.products') and attname = 'is_featured' and not attisdropped
    ) then
      execute 'update public.products set is_featured = $1 where id = $2 and is_featured is distinct from $1'
        using p.is_featured, p_id;
    end if;
    if exists (
      select 1 from pg_attribute
      where attrelid = to_regclass('public.products') and attname = 'stock_display_mode' and not attisdropped
    ) then
      execute 'update public.products set stock_display_mode = $1 where id = $2 and stock_display_mode is distinct from $1'
        using v_stock_mode, p_id;
    end if;

    if v_visible then
      insert into public.product_variants (id, product_id, color, image_url, stock, is_active)
      select
        v.id,
        v.product_id,
        coalesce(nullif(v.attributes ->> 'color', ''), v.name),
        v.image_path,
        0,
        v.is_active
      from erp.product_variants v
      where v.organization_id = p_org
        and v.product_id = p_id
      on conflict (id) do update
        set color = excluded.color, image_url = excluded.image_url, is_active = excluded.is_active
        where public.product_variants.product_id = excluded.product_id
          and (public.product_variants.color, public.product_variants.image_url, public.product_variants.is_active)
            is distinct from (excluded.color, excluded.image_url, excluded.is_active);
      get diagnostics v_inserted = row_count;
      if v_public is null or v_inserted > 0 then
        perform erp.project_storefront_product_stock(p_org, p_id);
      end if;
    end if;

    perform set_config('erp.projecting_storefront_catalog', coalesce(v_prev_projection, ''), true);
  exception when others then
    perform set_config('erp.projecting_storefront_catalog', coalesce(v_prev_projection, ''), true);
    raise;
  end;
end;
$$;

revoke all on function erp.project_catalog_sheet(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function erp.project_storefront_variant_prices(p_org uuid, p_product uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_prev_projection text;
begin
  if to_regclass('public.product_variants') is null
     or not exists (
       select 1 from pg_attribute
       where attrelid = to_regclass('public.product_variants') and attname = 'price' and not attisdropped
     )
     or not erp.is_storefront_projection_enabled(p_org) then
    return;
  end if;

  v_prev_projection := current_setting('erp.projecting_storefront_catalog', true);
  perform set_config('erp.projecting_storefront_catalog', 'on', true);

  begin
    update public.product_variants w
       set price = resolved.price
      from (
        select
          v.id,
          v.product_id,
          round(
            coalesce(v.web_price_ars, v.final_price_ars, p.web_price_ars, p.base_sale_price, 0),
            2
          )::numeric(12, 2) as price
        from erp.product_variants v
        join erp.products p
          on p.id = v.product_id
         and p.organization_id = v.organization_id
        where v.organization_id = p_org
          and v.product_id = p_product
      ) resolved
     where w.id = resolved.id
       and w.product_id = resolved.product_id
       and w.price is distinct from resolved.price;

    perform set_config('erp.projecting_storefront_catalog', coalesce(v_prev_projection, ''), true);
  exception when others then
    perform set_config('erp.projecting_storefront_catalog', coalesce(v_prev_projection, ''), true);
    raise;
  end;
end;
$$;

revoke all on function erp.project_storefront_variant_prices(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function erp.sync_erp_variant_to_storefront()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, public, pg_temp
as $$
declare
  color_name text;
  v_prev_projection text;
begin
  if new.organization_id <> '10000000-0000-0000-0000-000000000001'::uuid
     or not erp.is_storefront_projection_enabled(new.organization_id) then
    return new;
  end if;

  color_name := coalesce(nullif(new.attributes ->> 'color', ''), new.name);
  v_prev_projection := current_setting('erp.projecting_storefront_catalog', true);
  perform set_config('erp.projecting_storefront_catalog', 'on', true);

  begin
    if exists (select 1 from public.product_variants where id = new.id) then
      update public.product_variants
         set color = color_name,
             image_url = new.image_path,
             is_active = new.is_active
       where id = new.id
         and (color, image_url, is_active) is distinct from (color_name, new.image_path, new.is_active);
    elsif exists (select 1 from public.products where id = new.product_id) then
      insert into public.product_variants (id, product_id, color, image_url, stock, is_active)
      values (new.id, new.product_id, color_name, new.image_path, 0, new.is_active);
      perform erp.project_storefront_product_stock(new.organization_id, new.product_id);
    end if;

    perform set_config('erp.projecting_storefront_catalog', coalesce(v_prev_projection, ''), true);
  exception when others then
    perform set_config('erp.projecting_storefront_catalog', coalesce(v_prev_projection, ''), true);
    raise;
  end;

  return new;
end;
$$;

revoke all on function erp.sync_erp_variant_to_storefront() from public, anon, authenticated, service_role;

-- Actualizar triggers de proyección para incluir web_price_ars, is_featured y web_stock_display_mode.
drop trigger if exists a_erp_product_storefront_catalog on erp.products;
create trigger a_erp_product_storefront_catalog
after insert or update of
  internal_name, public_name, public_description, base_sale_price, web_price_ars,
  web_image_path, is_active, publish_on_web, allow_online_sale, can_sell,
  category_id, brand_id, model_id, tags, condition, capacity,
  media_initialized, sheet_fields_initialized, is_featured, web_stock_display_mode
on erp.products
for each row execute function erp.sync_erp_product_to_storefront();

drop trigger if exists z_erp_product_price_projection on erp.products;
create trigger z_erp_product_price_projection
after insert or update of base_sale_price, web_price_ars, publish_on_web, allow_online_sale, can_sell, is_active
on erp.products
for each row execute function erp.sync_storefront_variant_prices();

drop trigger if exists z_erp_variant_price_projection on erp.product_variants;
create trigger z_erp_variant_price_projection
after insert or update of final_price_ars, web_price_ars, name, attributes, image_path, is_active
on erp.product_variants
for each row execute function erp.sync_storefront_variant_prices();

-- 7. Vista pública segura para que la tienda lea destacado y modo efectivo de stock (fail-open en src/).
create or replace view public.storefront_product_display with (security_barrier = true) as
select
  p.id as product_id,
  p.is_featured,
  coalesce(p.web_stock_display_mode, w.default_stock_display_mode, 'availability') as stock_display_mode
from erp.products p
left join erp.storefront_catalog_sync s on s.organization_id = p.organization_id
left join erp.web_publication_settings w on w.organization_id = p.organization_id
where (s.organization_id is not null or coalesce(w.storefront_projection_enabled, false))
  and p.is_active
  and p.can_sell
  and p.publish_on_web
  and p.allow_online_sale
  and p.web_status = 'published';

revoke all on public.storefront_product_display from public, anon, authenticated;
grant select on public.storefront_product_display to anon, authenticated, service_role;

-- 8. Habilitar también web.manage en las RPC existentes de checklist/publicación.
create or replace function erp.get_catalog_publish_checklist(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  org_id uuid := erp.current_organization_id();
  p erp.products%rowtype;
  missing text[] := '{}';
begin
  if auth.uid() is null or org_id is null or not (
    erp.has_permission('catalog.view')
    or erp.has_permission('catalog.manage')
    or erp.has_permission('web.manage')
  ) then
    raise exception using errcode = '42501', message = 'catalog.view, catalog.manage or web.manage is required';
  end if;

  select * into p from erp.products where id = p_product_id and organization_id = org_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'producto no encontrado';
  end if;

  if not exists (
    select 1 from erp.product_media m
    where m.organization_id = org_id
      and m.product_id = p.id
      and m.variant_id is null
      and m.is_active
      and m.is_primary
  ) and nullif(btrim(p.web_image_path), '') is null then
    missing := array_append(missing, 'missing_primary_image');
  end if;
  if p.inventory_tracking is distinct from 'quantity' then
    missing := array_append(missing, 'online_sale_requires_quantity_inventory');
  end if;
  if p.base_sale_price <= 0 then
    missing := array_append(missing, 'invalid_base_price');
  end if;
  if p.base_sale_price <> round(p.base_sale_price, 2) then
    missing := array_append(missing, 'base_price_precision');
  end if;
  if p.category_id is null then
    missing := array_append(missing, 'missing_category');
  end if;
  if nullif(btrim(coalesce(nullif(btrim(p.public_name), ''), p.internal_name)), '') is null then
    missing := array_append(missing, 'missing_name');
  end if;
  if p.brand_id is null then
    missing := array_append(missing, 'missing_brand');
  end if;
  if not p.is_active then
    missing := array_append(missing, 'inactive_product');
  end if;
  if exists (
    select 1 from erp.product_variants v
    where v.organization_id = org_id and v.product_id = p.id
  ) and not exists (
    select 1 from erp.product_variants v
    where v.organization_id = org_id and v.product_id = p.id and v.is_active
  ) then
    missing := array_append(missing, 'no_active_variant');
  end if;
  if exists (
    select 1 from erp.product_variants v
    where v.organization_id = org_id
      and v.product_id = p.id
      and v.is_active
      and v.final_price_ars is not null
      and v.final_price_ars <= 0
  ) then
    missing := array_append(missing, 'invalid_variant_price');
  end if;
  if exists (
    select 1 from erp.product_variants v
    where v.organization_id = org_id
      and v.product_id = p.id
      and v.is_active
      and v.final_price_ars is not null
      and v.final_price_ars <> round(v.final_price_ars, 2)
  ) then
    missing := array_append(missing, 'variant_price_precision');
  end if;

  return jsonb_build_object('product_id', p.id, 'ready', cardinality(missing) = 0, 'missing', to_jsonb(missing));
end;
$$;

create or replace function erp.publish_catalog_product(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  org_id uuid := erp.current_organization_id();
  checklist jsonb;
begin
  if auth.uid() is null or org_id is null or not (
    erp.has_permission('catalog.manage') or erp.has_permission('web.manage')
  ) then
    raise exception using errcode = '42501', message = 'catalog.manage or web.manage permission is required';
  end if;

  perform 1 from erp.products where id = p_product_id and organization_id = org_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'producto no encontrado';
  end if;

  checklist := erp.get_catalog_publish_checklist(p_product_id);
  if not (checklist ->> 'ready')::boolean then
    raise exception using
      errcode = '23514',
      message = 'No se puede publicar: ' || (checklist -> 'missing')::text,
      detail = (checklist -> 'missing')::text;
  end if;

  update erp.products
     set publish_on_web = true,
         allow_online_sale = true,
         can_sell = true,
         updated_by = auth.uid()
   where id = p_product_id
     and organization_id = org_id;

  return jsonb_build_object('product_id', p_product_id, 'web_status', 'published');
end;
$$;

create or replace function erp.unpublish_catalog_product(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  org_id uuid := erp.current_organization_id();
  status text;
begin
  if auth.uid() is null or org_id is null or not (
    erp.has_permission('catalog.manage') or erp.has_permission('web.manage')
  ) then
    raise exception using errcode = '42501', message = 'catalog.manage or web.manage permission is required';
  end if;

  update erp.products
     set publish_on_web = true,
         allow_online_sale = false,
         updated_by = auth.uid()
   where id = p_product_id
     and organization_id = org_id
  returning web_status into status;

  if not found then
    raise exception using errcode = 'P0002', message = 'producto no encontrado';
  end if;

  return jsonb_build_object('product_id', p_product_id, 'web_status', status);
end;
$$;

revoke all on function
  erp.get_catalog_publish_checklist(uuid),
  erp.publish_catalog_product(uuid),
  erp.unpublish_catalog_product(uuid)
from public, anon;

grant execute on function
  erp.get_catalog_publish_checklist(uuid),
  erp.publish_catalog_product(uuid),
  erp.unpublish_catalog_product(uuid)
to authenticated, service_role;

-- 9. RPCs dedicadas del módulo Página web.
create or replace function erp.update_web_catalog_item(
  p_product_id uuid,
  p_public_name text,
  p_public_description text,
  p_web_image_path text,
  p_is_featured boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_product erp.products%rowtype;
  v_clean_name text := nullif(btrim(p_public_name), '');
  v_clean_desc text := nullif(btrim(p_public_description), '');
  v_clean_image text := nullif(btrim(p_web_image_path), '');
  v_primary_media_id uuid;
  v_next_sort integer;
begin
  if v_actor is null or v_org is null or not (
    erp.has_permission('catalog.manage') or erp.has_permission('web.manage')
  ) then
    raise exception 'Se requiere permiso de catálogo o página web' using errcode = '42501';
  end if;

  select * into v_product
  from erp.products
  where id = p_product_id
    and organization_id = v_org
    and item_kind = 'product'
  for update;

  if not found then
    raise exception 'Producto no encontrado' using errcode = 'P0002';
  end if;

  if v_clean_name is not null and length(v_clean_name) > 180 then
    raise exception 'El nombre web no puede superar los 180 caracteres' using errcode = '22023';
  end if;

  if v_clean_desc is not null and length(v_clean_desc) > 4000 then
    raise exception 'La descripción web no puede superar los 4000 caracteres' using errcode = '22023';
  end if;

  -- Actualizar media primaria antes del producto para que la proyección tome la foto vigente.
  select m.id into v_primary_media_id
  from erp.product_media m
  where m.organization_id = v_org
    and m.product_id = p_product_id
    and m.variant_id is null
    and m.is_active
    and m.is_primary
  limit 1;

  if v_clean_image is not null then
    if v_primary_media_id is not null then
      update erp.product_media
         set storage_path = v_clean_image,
             updated_by = v_actor
       where id = v_primary_media_id
         and organization_id = v_org;
    elsif v_product.media_initialized then
      select coalesce(max(sort_order) + 1, 0) into v_next_sort
      from erp.product_media
      where organization_id = v_org
        and product_id = p_product_id
        and is_active;

      insert into erp.product_media (
        organization_id, product_id, variant_id, storage_path, sort_order,
        is_primary, is_active, created_by, updated_by
      )
      values (
        v_org, p_product_id, null, v_clean_image, v_next_sort,
        true, true, v_actor, v_actor
      );
    end if;
  elsif v_primary_media_id is not null then
    update erp.product_media
       set is_active = false,
           is_primary = false,
           updated_by = v_actor
     where id = v_primary_media_id
       and organization_id = v_org;
  end if;

  update erp.products
     set public_name = v_clean_name,
         public_description = v_clean_desc,
         web_image_path = v_clean_image,
         is_featured = coalesce(p_is_featured, false),
         updated_by = v_actor
   where id = p_product_id
     and organization_id = v_org
  returning * into v_product;

  return jsonb_build_object(
    'product_id', v_product.id,
    'public_name', v_product.public_name,
    'public_description', v_product.public_description,
    'web_image_path', v_product.web_image_path,
    'is_featured', v_product.is_featured,
    'web_status', v_product.web_status
  );
end;
$$;

revoke all on function erp.update_web_catalog_item(uuid, text, text, text, boolean)
  from public, anon, service_role;
grant execute on function erp.update_web_catalog_item(uuid, text, text, text, boolean)
  to authenticated;

create or replace function erp.set_product_web_featured(
  p_product_id uuid,
  p_is_featured boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_featured boolean;
begin
  if v_actor is null or v_org is null or not (
    erp.has_permission('catalog.manage') or erp.has_permission('web.manage')
  ) then
    raise exception 'Se requiere permiso de catálogo o página web' using errcode = '42501';
  end if;

  if p_is_featured is null then
    raise exception 'Indicador de destacado inválido' using errcode = '22023';
  end if;

  update erp.products
     set is_featured = p_is_featured,
         updated_by = v_actor
   where id = p_product_id
     and organization_id = v_org
     and item_kind = 'product'
  returning is_featured into v_featured;

  if not found then
    raise exception 'Producto no encontrado' using errcode = 'P0002';
  end if;

  return jsonb_build_object('product_id', p_product_id, 'is_featured', v_featured);
end;
$$;

revoke all on function erp.set_product_web_featured(uuid, boolean)
  from public, anon, service_role;
grant execute on function erp.set_product_web_featured(uuid, boolean)
  to authenticated;

create or replace function erp.set_web_price(
  p_product_id uuid,
  p_variant_id uuid default null,
  p_web_price_ars numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_effective numeric(18, 4);
  v_product erp.products%rowtype;
  v_variant erp.product_variants%rowtype;
begin
  if v_actor is null or v_org is null or not (
    erp.has_permission('pricing.manage') or erp.has_permission('web.manage')
  ) then
    raise exception 'Se requiere permiso de precios o página web' using errcode = '42501';
  end if;

  if p_web_price_ars is not null and (
    p_web_price_ars <= 0
    or p_web_price_ars = 'NaN'::numeric
    or p_web_price_ars <> round(p_web_price_ars, 2)
  ) then
    raise exception 'El precio web debe ser mayor a cero y tener hasta dos decimales' using errcode = '22023';
  end if;

  select * into v_product
  from erp.products
  where id = p_product_id
    and organization_id = v_org
    and item_kind = 'product'
  for update;

  if not found then
    raise exception 'Producto no encontrado' using errcode = 'P0002';
  end if;

  if p_variant_id is null then
    update erp.products
       set web_price_ars = p_web_price_ars,
           updated_by = v_actor
     where id = p_product_id
       and organization_id = v_org;

    v_effective := coalesce(p_web_price_ars, v_product.base_sale_price, 0);
  else
    select * into v_variant
    from erp.product_variants
    where id = p_variant_id
      and product_id = p_product_id
      and organization_id = v_org
    for update;

    if not found then
      raise exception 'Variante no encontrada para este producto' using errcode = 'P0002';
    end if;

    update erp.product_variants
       set web_price_ars = p_web_price_ars
     where id = p_variant_id
       and product_id = p_product_id
       and organization_id = v_org;

    v_effective := coalesce(p_web_price_ars, v_variant.final_price_ars, v_product.web_price_ars, v_product.base_sale_price, 0);
  end if;

  return jsonb_build_object(
    'product_id', p_product_id,
    'variant_id', p_variant_id,
    'web_price_ars', p_web_price_ars,
    'effective_web_price_ars', round(v_effective, 2)
  );
end;
$$;

revoke all on function erp.set_web_price(uuid, uuid, numeric)
  from public, anon, service_role;
grant execute on function erp.set_web_price(uuid, uuid, numeric)
  to authenticated;

create or replace function erp.apply_bulk_web_price_adjustment(
  p_product_ids uuid[],
  p_mode text,
  p_percent numeric default null
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_updated integer := 0;
begin
  if v_actor is null or v_org is null or not (
    erp.has_permission('pricing.manage') or erp.has_permission('web.manage')
  ) then
    raise exception 'Se requiere permiso de precios o página web' using errcode = '42501';
  end if;

  if p_product_ids is null or cardinality(p_product_ids) = 0 then
    raise exception 'Seleccioná al menos un producto' using errcode = '22023';
  end if;

  if p_mode not in ('percent_over_local', 'clear_override') then
    raise exception 'Modo de ajuste web inválido' using errcode = '22023';
  end if;

  if p_mode = 'clear_override' then
    update erp.product_variants
       set web_price_ars = null
     where organization_id = v_org
       and product_id = any(p_product_ids)
       and web_price_ars is not null;

    update erp.products
       set web_price_ars = null,
           updated_by = v_actor
     where organization_id = v_org
       and id = any(p_product_ids)
       and item_kind = 'product';
    get diagnostics v_updated = row_count;
    return v_updated;
  end if;

  if p_percent is null or p_percent = 'NaN'::numeric or p_percent <= -100 or p_percent > 1000 then
    raise exception 'Porcentaje de ajuste inválido' using errcode = '22023';
  end if;

  update erp.products
     set web_price_ars = greatest(0.01, round(base_sale_price * (1 + p_percent / 100.0), 2)),
         updated_by = v_actor
   where organization_id = v_org
     and id = any(p_product_ids)
     and item_kind = 'product'
     and base_sale_price > 0;
  get diagnostics v_updated = row_count;

  update erp.product_variants v
     set web_price_ars = greatest(0.01, round(v.final_price_ars * (1 + p_percent / 100.0), 2))
   where v.organization_id = v_org
     and v.product_id = any(p_product_ids)
     and v.is_active
     and v.final_price_ars is not null
     and v.final_price_ars > 0;

  return v_updated;
end;
$$;

revoke all on function erp.apply_bulk_web_price_adjustment(uuid[], text, numeric)
  from public, anon, service_role;
grant execute on function erp.apply_bulk_web_price_adjustment(uuid[], text, numeric)
  to authenticated;

create or replace function erp.set_web_stock_display_default(p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_prev_projection text;
begin
  if v_actor is null or v_org is null or not (
    erp.has_permission('catalog.manage')
    or erp.has_permission('stock.adjust')
    or erp.has_permission('system.manage')
    or erp.has_permission('web.manage')
  ) then
    raise exception 'Se requiere permiso para configurar la publicación de stock web' using errcode = '42501';
  end if;

  if p_mode is null or p_mode not in ('exact', 'availability', 'hidden') then
    raise exception 'Modo de publicación de stock inválido' using errcode = '22023';
  end if;

  insert into erp.web_publication_settings (
    organization_id, default_stock_display_mode, updated_at, updated_by
  )
  values (v_org, p_mode, now(), v_actor)
  on conflict (organization_id) do update
    set default_stock_display_mode = excluded.default_stock_display_mode,
        updated_at = now(),
        updated_by = excluded.updated_by;

  -- Mantener sincronizada la columna proyectada en public.products para quienes heredan el modo global.
  if to_regclass('public.products') is not null
     and exists (
       select 1 from pg_attribute
       where attrelid = to_regclass('public.products') and attname = 'stock_display_mode' and not attisdropped
     )
     and erp.is_storefront_projection_enabled(v_org) then
    v_prev_projection := current_setting('erp.projecting_storefront_catalog', true);
    perform set_config('erp.projecting_storefront_catalog', 'on', true);
    begin
      update public.products w
         set stock_display_mode = p_mode
        from erp.products p
       where w.id = p.id
         and p.organization_id = v_org
         and p.web_stock_display_mode is null
         and w.stock_display_mode is distinct from p_mode;
      perform set_config('erp.projecting_storefront_catalog', coalesce(v_prev_projection, ''), true);
    exception when others then
      perform set_config('erp.projecting_storefront_catalog', coalesce(v_prev_projection, ''), true);
      raise;
    end;
  end if;

  return jsonb_build_object(
    'organization_id', v_org,
    'default_stock_display_mode', p_mode
  );
end;
$$;

revoke all on function erp.set_web_stock_display_default(text)
  from public, anon, service_role;
grant execute on function erp.set_web_stock_display_default(text)
  to authenticated;

create or replace function erp.set_product_web_stock_display_mode(
  p_product_id uuid,
  p_mode text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_default_mode text;
begin
  if v_actor is null or v_org is null or not (
    erp.has_permission('catalog.manage')
    or erp.has_permission('stock.adjust')
    or erp.has_permission('system.manage')
    or erp.has_permission('web.manage')
  ) then
    raise exception 'Se requiere permiso para configurar la publicación de stock web' using errcode = '42501';
  end if;

  if p_mode is not null and p_mode not in ('exact', 'availability', 'hidden') then
    raise exception 'Modo de publicación de stock inválido' using errcode = '22023';
  end if;

  update erp.products
     set web_stock_display_mode = p_mode,
         updated_by = v_actor
   where id = p_product_id
     and organization_id = v_org
     and item_kind = 'product';

  if not found then
    raise exception 'Producto no encontrado' using errcode = 'P0002';
  end if;

  select coalesce(
    (
      select s.default_stock_display_mode
      from erp.web_publication_settings s
      where s.organization_id = v_org
    ),
    'availability'
  ) into v_default_mode;

  return jsonb_build_object(
    'product_id', p_product_id,
    'web_stock_display_mode', p_mode,
    'effective_stock_display_mode', coalesce(p_mode, v_default_mode)
  );
end;
$$;

revoke all on function erp.set_product_web_stock_display_mode(uuid, text)
  from public, anon, service_role;
grant execute on function erp.set_product_web_stock_display_mode(uuid, text)
  to authenticated;

create or replace function erp.set_location_web_stock_contribution(
  p_location_id uuid,
  p_contributes boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_branch_id uuid;
begin
  if v_actor is null or v_org is null then
    raise exception 'Sesión autenticada requerida' using errcode = '42501';
  end if;

  if p_contributes is null then
    raise exception 'Estado de publicación del depósito inválido' using errcode = '22023';
  end if;

  select branch_id into v_branch_id
  from erp.locations
  where id = p_location_id
    and organization_id = v_org
  for update;

  if not found then
    raise exception 'Depósito no encontrado' using errcode = 'P0002';
  end if;

  if not (
    erp.has_permission('locations.manage', v_branch_id)
    or erp.has_permission('system.manage')
    or erp.has_permission('web.manage')
  ) then
    raise exception 'Se requiere permiso para definir qué depósitos publican stock web' using errcode = '42501';
  end if;

  update erp.locations
     set contributes_to_web_stock = p_contributes
   where id = p_location_id
     and organization_id = v_org;

  return jsonb_build_object(
    'location_id', p_location_id,
    'contributes_to_web_stock', p_contributes
  );
end;
$$;

revoke all on function erp.set_location_web_stock_contribution(uuid, boolean)
  from public, anon, service_role;
grant execute on function erp.set_location_web_stock_contribution(uuid, boolean)
  to authenticated;
