alter table erp.products drop constraint if exists products_sheet_template_check;
alter table erp.products add constraint products_sheet_template_check
  check (sheet_template in ('celular', 'accesorio', 'funda', 'generic'));
alter table erp.products add column if not exists type_attributes jsonb not null default '{}'::jsonb;
alter table erp.product_types
  add column if not exists sheet_template text not null default 'generic';

do $$ begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'product_types_sheet_template_check'
       and conrelid = 'erp.product_types'::regclass
  ) then
    alter table erp.product_types add constraint product_types_sheet_template_check
      check (sheet_template in ('celular', 'accesorio', 'funda', 'generic'));
  end if;
end $$;

grant select (type_attributes) on erp.products to authenticated;
grant select (sheet_template) on erp.product_types to authenticated;

create table if not exists erp.product_type_attributes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references erp.organizations(id),
  product_type_id uuid not null,
  key text not null check (key ~ '^[a-z][a-z0-9_]*$'),
  label text not null check (btrim(label) <> ''),
  kind text not null check (kind in ('text', 'number', 'select', 'boolean')),
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  required boolean not null default false,
  position integer not null default 0,
  is_active boolean not null default true,
  foreign key (product_type_id, organization_id)
    references erp.product_types(id, organization_id),
  unique (product_type_id, key)
);

alter table erp.product_type_attributes enable row level security;
drop policy if exists product_type_attributes_read on erp.product_type_attributes;
create policy product_type_attributes_read on erp.product_type_attributes
  for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('catalog.view'));
revoke all on erp.product_type_attributes from public, anon, authenticated;
grant select on erp.product_type_attributes to authenticated;

insert into erp.product_types(
  organization_id, code, name, item_kind, default_tracking_mode, sheet_template
)
select o.id, 'SHEET-' || upper(t.template), t.name, 'product', 'quantity', t.template
  from erp.organizations o
 cross join (values ('celular', 'Celular'), ('accesorio', 'Accesorio'), ('funda', 'Funda'))
   as t(template, name)
on conflict (organization_id, code) do nothing;

insert into erp.product_types(
  organization_id, code, name, item_kind, default_tracking_mode, sheet_template
)
select o.id, 'REPUESTO', 'Repuesto', 'product', 'quantity', 'generic'
  from erp.organizations o
on conflict (organization_id, code) do nothing;

insert into erp.product_type_attributes(
  organization_id, product_type_id, key, label, kind, options, position
)
select p.organization_id, p.id, a.key, a.label, a.kind, a.options, a.position
  from erp.product_types p
 cross join (values
   ('compatible_con', 'Compatible con', 'text', '[]'::jsonb, 1),
   ('calidad', 'Calidad', 'select', '["Original","Alternativo"]'::jsonb, 2),
   ('ubicacion_deposito', 'Ubicación en depósito', 'text', '[]'::jsonb, 3)
 ) as a(key, label, kind, options, position)
 where p.code = 'REPUESTO'
on conflict (product_type_id, key) do nothing;

-- Idempotent retroactive link of historical products to the matching base sheet type.
update erp.products p
   set product_type_id = bt.id
  from erp.product_types cur,
       erp.product_types bt
 where cur.id = p.product_type_id
   and cur.organization_id = p.organization_id
   and p.item_kind = 'product'
   and p.sheet_template in ('celular', 'accesorio', 'funda')
   and cur.sheet_template = 'generic'
   and cur.code not like 'SHEET-%'
   and cur.code <> 'REPUESTO'
   and cur.code not like 'CUSTOM-%'
   and bt.organization_id = p.organization_id
   and bt.code = 'SHEET-' || upper(p.sheet_template)
   and bt.item_kind = 'product'
   and p.product_type_id is distinct from bt.id;

create or replace function erp.count_active_products_for_type(
  p_org uuid,
  p_type_id uuid,
  p_type_code text,
  p_sheet_template text
)
returns integer
language sql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
  select count(*)::integer
    from erp.products p
    join erp.product_types cur
      on cur.id = p.product_type_id and cur.organization_id = p.organization_id
   where p.organization_id = p_org
     and p.is_active
     and (
       p.product_type_id = p_type_id
       or (
         p_type_code in ('SHEET-CELULAR', 'SHEET-ACCESORIO', 'SHEET-FUNDA')
         and p.item_kind = 'product'
         and p.sheet_template = p_sheet_template
         and cur.sheet_template = 'generic'
         and cur.code not like 'SHEET-%'
         and cur.code <> 'REPUESTO'
         and cur.code not like 'CUSTOM-%'
       )
     )
$$;

revoke all on function erp.count_active_products_for_type(uuid, uuid, text, text)
  from public, anon, authenticated;

create or replace function erp.protect_product_type_integrity()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_count integer;
begin
  if old.code in ('SHEET-CELULAR', 'SHEET-ACCESORIO', 'SHEET-FUNDA')
     and new.sheet_template is distinct from old.sheet_template then
    raise exception using errcode = '23514',
      message = 'No se puede cambiar la plantilla de un tipo base del catálogo.';
  end if;
  if new.sheet_template is distinct from old.sheet_template then
    perform 1 from erp.product_types where id = old.id for update;
    v_count := erp.count_active_products_for_type(
      old.organization_id, old.id, old.code, old.sheet_template
    );
    if v_count > 0 then
      raise exception using errcode = '23514',
        message = 'No se puede cambiar la plantilla mientras haya productos activos.';
    end if;
  end if;
  if old.is_active and not new.is_active then
    perform 1 from erp.product_types where id = old.id for update;
    v_count := erp.count_active_products_for_type(
      old.organization_id, old.id, old.code, old.sheet_template
    );
    if v_count > 0 then
      raise exception using errcode = '23514',
        message = format('No se puede dar de baja el tipo: lo usan %s productos activos.', v_count);
    end if;
  end if;
  return new;
end $$;

revoke all on function erp.protect_product_type_integrity() from public, anon, authenticated;
drop trigger if exists product_types_protect_integrity on erp.product_types;
create trigger product_types_protect_integrity
  before update of is_active, sheet_template on erp.product_types
  for each row execute function erp.protect_product_type_integrity();

create or replace function erp.protect_category_deactivation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_count integer;
begin
  if old.is_active and not new.is_active then
    perform 1 from erp.product_categories where id = old.id for update;
    select count(*) into v_count
      from erp.products p
     where p.organization_id = old.organization_id
       and p.category_id = old.id
       and p.is_active;
    if v_count > 0 then
      raise exception using errcode = '23514',
        message = format(
          'No se puede dar de baja la categoría: la usan %s productos activos.', v_count
        );
    end if;
  end if;
  return new;
end $$;

revoke all on function erp.protect_category_deactivation() from public, anon, authenticated;
drop trigger if exists product_categories_protect_deactivation on erp.product_categories;
create trigger product_categories_protect_deactivation
  before update of is_active on erp.product_categories
  for each row execute function erp.protect_category_deactivation();

create or replace function erp.protect_brand_deactivation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_count integer;
begin
  if old.is_active and not new.is_active then
    perform 1 from erp.brands where id = old.id for update;
    select count(distinct p.id) into v_count
      from erp.products p
      left join erp.product_compatible_models c
        on c.product_id = p.id and c.organization_id = old.organization_id and c.is_active
      left join erp.product_models m
        on m.id = c.model_id and m.organization_id = old.organization_id
     where p.organization_id = old.organization_id
       and p.is_active
       and (p.brand_id = old.id or m.brand_id = old.id);
    if v_count > 0 then
      raise exception using errcode = '23514',
        message = format(
          'No se puede dar de baja la marca: la usan %s productos activos.', v_count
        );
    end if;
  end if;
  return new;
end $$;

revoke all on function erp.protect_brand_deactivation() from public, anon, authenticated;
drop trigger if exists brands_protect_deactivation on erp.brands;
create trigger brands_protect_deactivation
  before update of is_active on erp.brands
  for each row execute function erp.protect_brand_deactivation();

create or replace function erp.protect_model_deactivation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_count integer;
begin
  if old.is_active and not new.is_active then
    perform 1 from erp.product_models where id = old.id for update;
    select count(distinct p.id) into v_count
      from erp.products p
      left join erp.product_compatible_models c
        on c.product_id = p.id and c.organization_id = old.organization_id and c.is_active
     where p.organization_id = old.organization_id
       and p.is_active
       and (p.model_id = old.id or c.model_id = old.id);
    if v_count > 0 then
      raise exception using errcode = '23514',
        message = format(
          'No se puede dar de baja el modelo: lo usan %s productos activos.', v_count
        );
    end if;
  end if;
  return new;
end $$;

revoke all on function erp.protect_model_deactivation() from public, anon, authenticated;
drop trigger if exists product_models_protect_deactivation on erp.product_models;
create trigger product_models_protect_deactivation
  before update of is_active on erp.product_models
  for each row execute function erp.protect_model_deactivation();

create or replace function erp.require_active_catalog_masters()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_full_check boolean;
  v_flag boolean;
  v_inactive_compat boolean;
begin
  if not new.is_active then
    return new;
  end if;
  v_full_check := (tg_op = 'INSERT') or (not old.is_active);

  if v_full_check or new.product_type_id is distinct from old.product_type_id then
    select t.is_active into v_flag
      from erp.product_types t
     where t.id = new.product_type_id
       and t.organization_id = new.organization_id
       and t.item_kind = new.item_kind
       for update;
    if not coalesce(v_flag, false) then
      raise exception using errcode = '23514', message = 'El tipo de producto está inactivo.';
    end if;
  end if;

  if new.category_id is not null
     and (v_full_check or new.category_id is distinct from old.category_id) then
    select c.is_active into v_flag
      from erp.product_categories c
     where c.id = new.category_id and c.organization_id = new.organization_id for update;
    if not coalesce(v_flag, false) then
      raise exception using errcode = '23514', message = 'La categoría está inactiva.';
    end if;
  end if;

  if new.brand_id is not null
     and (v_full_check or new.brand_id is distinct from old.brand_id) then
    select b.is_active into v_flag
      from erp.brands b
     where b.id = new.brand_id and b.organization_id = new.organization_id for update;
    if not coalesce(v_flag, false) then
      raise exception using errcode = '23514', message = 'La marca está inactiva.';
    end if;
  end if;

  if new.model_id is not null
     and (v_full_check or new.model_id is distinct from old.model_id) then
    select m.is_active into v_flag
      from erp.product_models m
     where m.id = new.model_id and m.organization_id = new.organization_id for update;
    if not coalesce(v_flag, false) then
      raise exception using errcode = '23514', message = 'El modelo está inactivo.';
    end if;
  end if;

  if tg_op = 'UPDATE' and not old.is_active then
    perform 1 from erp.brands b
     where b.organization_id = new.organization_id and b.id in (
       select m.brand_id
         from erp.product_compatible_models c
         join erp.product_models m
           on m.id = c.model_id and m.organization_id = new.organization_id
        where c.organization_id = new.organization_id
          and c.product_id = new.id and c.is_active
     ) order by b.id for update;
    perform 1 from erp.product_models m
     where m.organization_id = new.organization_id and m.id in (
       select c.model_id from erp.product_compatible_models c
        where c.organization_id = new.organization_id
          and c.product_id = new.id and c.is_active
     ) order by m.id for update;
    select exists (
      select 1
        from erp.product_compatible_models c
        join erp.product_models m
          on m.id = c.model_id and m.organization_id = new.organization_id
        join erp.brands b
          on b.id = m.brand_id and b.organization_id = new.organization_id
       where c.organization_id = new.organization_id
         and c.product_id = new.id and c.is_active
         and (not m.is_active or not b.is_active)
    ) into v_inactive_compat;
    if v_inactive_compat then
      raise exception using errcode = '23514',
        message = 'Hay modelos compatibles o marcas inactivos en este producto.';
    end if;
  end if;

  return new;
end $$;

revoke all on function erp.require_active_catalog_masters() from public, anon, authenticated;
drop trigger if exists products_require_active_type on erp.products;
drop trigger if exists products_require_active_masters on erp.products;
create trigger products_require_active_masters
  before insert or update of product_type_id, category_id, brand_id, model_id, is_active
  on erp.products
  for each row execute function erp.require_active_catalog_masters();

create or replace function erp.require_active_compatible_model()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_brand_id uuid;
  v_flag boolean;
begin
  if not new.is_active then
    return new;
  end if;
  if not exists (
    select 1 from erp.products p
     where p.id = new.product_id and p.organization_id = new.organization_id and p.is_active
  ) then
    return new;
  end if;

  select m.brand_id into v_brand_id
    from erp.product_models m
   where m.id = new.model_id and m.organization_id = new.organization_id;
  if v_brand_id is null then
    raise exception using errcode = '23514', message = 'El modelo compatible no existe.';
  end if;
  select b.is_active into v_flag
    from erp.brands b
   where b.id = v_brand_id and b.organization_id = new.organization_id for update;
  if not coalesce(v_flag, false) then
    raise exception using errcode = '23514', message = 'La marca del modelo está inactiva.';
  end if;
  select m.is_active into v_flag
    from erp.product_models m
   where m.id = new.model_id and m.organization_id = new.organization_id for update;
  if not coalesce(v_flag, false) then
    raise exception using errcode = '23514', message = 'El modelo compatible está inactivo.';
  end if;
  return new;
end $$;

revoke all on function erp.require_active_compatible_model() from public, anon, authenticated;
drop trigger if exists compatible_models_require_active_master on erp.product_compatible_models;
create trigger compatible_models_require_active_master
  before insert or update of model_id, is_active on erp.product_compatible_models
  for each row execute function erp.require_active_compatible_model();

create or replace function erp.save_catalog_type(
  p_id uuid,
  p_name text,
  p_template text,
  p_attributes jsonb,
  p_operation_key text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_id uuid := p_id;
  v_item jsonb;
  v_old_code text;
  v_old_template text;
  v_code text;
  v_keys text[] := '{}';
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('catalog.manage') then
    raise exception using errcode = '42501', message = 'catalog.manage permission required';
  end if;
  if nullif(btrim(p_name), '') is null
     or p_template not in ('celular', 'accesorio', 'funda', 'generic')
     or jsonb_typeof(p_attributes) <> 'array' then
    raise exception using errcode = '22023', message = 'tipo inválido';
  end if;

  if v_id is null then
    v_code := 'CUSTOM-' || coalesce(nullif(btrim(p_operation_key), ''), gen_random_uuid()::text);
    insert into erp.product_types(
      organization_id, code, name, item_kind, default_tracking_mode, sheet_template
    ) values (v_org, v_code, btrim(p_name), 'product', 'quantity', p_template)
    on conflict (organization_id, code) do update
      set name = excluded.name, sheet_template = excluded.sheet_template
    where erp.product_types.item_kind = 'product' and erp.product_types.is_active
    returning id into v_id;
    if v_id is null then
      raise exception using errcode = '23514', message = 'No se pudo crear el tipo.';
    end if;
  else
    select code, sheet_template into v_old_code, v_old_template
      from erp.product_types
     where id = v_id and organization_id = v_org and item_kind = 'product' and is_active
       for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'tipo no encontrado';
    end if;
    if v_old_code in ('SHEET-CELULAR', 'SHEET-ACCESORIO', 'SHEET-FUNDA')
       and v_old_template is distinct from p_template then
      raise exception using errcode = '23514',
        message = 'No se puede cambiar la plantilla de un tipo base del catálogo.';
    end if;
    if v_old_template is distinct from p_template
       and erp.count_active_products_for_type(v_org, v_id, v_old_code, v_old_template) > 0 then
      raise exception using errcode = '23514',
        message = 'No se puede cambiar la plantilla mientras haya productos activos.';
    end if;
    update erp.product_types set name = btrim(p_name), sheet_template = p_template
     where id = v_id and organization_id = v_org and item_kind = 'product' and is_active;
  end if;

  for v_item in select value from jsonb_array_elements(p_attributes) loop
    if coalesce(v_item->>'key', '') !~ '^[a-z][a-z0-9_]*$'
       or nullif(btrim(v_item->>'label'), '') is null
       or v_item->>'kind' not in ('text', 'number', 'select', 'boolean')
       or jsonb_typeof(coalesce(v_item->'options', '[]'::jsonb)) <> 'array'
       or (v_item->>'key') = any(v_keys) then
      raise exception using errcode = '22023', message = 'atributo inválido';
    end if;
    v_keys := array_append(v_keys, v_item->>'key');
    insert into erp.product_type_attributes(
      organization_id, product_type_id, key, label, kind, options, required, position
    ) values (
      v_org, v_id, v_item->>'key', btrim(v_item->>'label'), v_item->>'kind',
      coalesce(v_item->'options', '[]'::jsonb),
      coalesce((v_item->>'required')::boolean, false),
      coalesce((v_item->>'position')::integer, 0)
    )
    on conflict(product_type_id, key) do update set
      label = excluded.label,
      kind = excluded.kind,
      options = excluded.options,
      required = excluded.required,
      position = excluded.position,
      is_active = true;
  end loop;

  update erp.product_type_attributes set is_active = false
   where organization_id = v_org and product_type_id = v_id and not (key = any(v_keys));
  insert into erp.audit_events(
    organization_id, actor_user_id, schema_name, table_name, record_id, action, new_values
  ) values (
    v_org, auth.uid(), 'erp', 'product_types', v_id::text, 'execute',
    jsonb_build_object('name', p_name, 'attributes', p_attributes)
  );
  return v_id;
end $$;

revoke all on function erp.save_catalog_type(uuid, text, text, jsonb, text) from public, anon;
grant execute on function erp.save_catalog_type(uuid, text, text, jsonb, text) to authenticated;

create or replace function erp.deactivate_catalog_type(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_type erp.product_types%rowtype;
  v_count integer;
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('catalog.manage') then
    raise exception using errcode = '42501', message = 'catalog.manage permission required';
  end if;
  select * into v_type from erp.product_types
   where id = p_id and organization_id = v_org for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'tipo no encontrado';
  end if;
  v_count := erp.count_active_products_for_type(
    v_org, v_type.id, v_type.code, v_type.sheet_template
  );
  if v_count > 0 then
    return jsonb_build_object('success', false, 'active_products', v_count);
  end if;
  update erp.product_types set is_active = false where id = p_id and organization_id = v_org;
  insert into erp.audit_events(
    organization_id, actor_user_id, schema_name, table_name, record_id, action, new_values
  ) values (
    v_org, auth.uid(), 'erp', 'product_types', p_id::text, 'update',
    jsonb_build_object('is_active', false)
  );
  return jsonb_build_object('success', true, 'active_products', 0);
end $$;

revoke all on function erp.deactivate_catalog_type(uuid) from public, anon;
grant execute on function erp.deactivate_catalog_type(uuid) to authenticated;

do $$ begin
  if to_regprocedure('erp.save_catalog_product_sheet_base(jsonb,timestamp with time zone)')
     is null then
    alter function erp.save_catalog_product_sheet(jsonb, timestamptz)
      rename to save_catalog_product_sheet_base;
  end if;
end $$;
revoke all on function erp.save_catalog_product_sheet_base(jsonb, timestamptz)
  from public, anon, authenticated;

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
  v_org uuid := erp.current_organization_id();
  v_type uuid;
  v_template text;
  v_attr jsonb;
  v_definition record;
  v_value jsonb;
  v_result jsonb;
  v_id uuid;
  v_payload jsonb := payload;
  v_assign boolean := false;
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('catalog.manage') then
    raise exception using errcode = '42501', message = 'catalog.manage permission required';
  end if;
  v_id := nullif(payload->>'id', '')::uuid;
  select product_type_id, sheet_template, type_attributes into v_type, v_template, v_attr
    from erp.products where id = v_id and organization_id = v_org;
  v_type := coalesce(nullif(payload->>'product_type_id', '')::uuid, v_type);
  v_template := coalesce(nullif(payload->>'sheet_template', ''), v_template, 'accesorio');
  v_attr := coalesce(payload->'type_attributes', v_attr, '{}'::jsonb);

  if v_template <> 'generic' and payload ? 'sheet_template'
     and not payload ? 'product_type_id' then
    select id into v_type from erp.product_types
     where organization_id = v_org
       and code = 'SHEET-' || upper(v_template)
       and is_active
       for update;
    v_assign := v_type is not null;
    if not v_assign then
      raise exception using errcode = '22023', message = 'plantilla no disponible';
    end if;
  end if;

  if v_template = 'generic' or payload ? 'product_type_id'
     or payload ? 'type_attributes' or v_assign then
    perform 1 from erp.product_types
     where id = v_type and organization_id = v_org
       and is_active and item_kind = 'product' and sheet_template = v_template
       for update;
    if not found then
      raise exception using errcode = '22023', message = 'tipo genérico inválido';
    end if;
  end if;

  if v_template = 'generic' or payload ? 'type_attributes' then
    if jsonb_typeof(v_attr) <> 'object' then
      raise exception using errcode = '22023', message = 'atributos inválidos';
    end if;
    if exists (
      select 1 from jsonb_object_keys(v_attr) as t(attr_key)
       where not exists (
         select 1 from erp.product_type_attributes a
          where a.organization_id = v_org and a.product_type_id = v_type
            and a.is_active and a.key = t.attr_key
       )
    ) then
      raise exception using errcode = '22023', message = 'atributo desconocido';
    end if;
    for v_definition in
      select * from erp.product_type_attributes
       where organization_id = v_org and product_type_id = v_type and is_active
    loop
      v_value := v_attr->v_definition.key;
      if v_value is null or v_value = 'null'::jsonb or v_value = '""'::jsonb then
        if v_definition.required then
          raise exception using errcode = '22023',
            message = 'atributo obligatorio: ' || v_definition.label;
        end if;
        continue;
      end if;
      if (v_definition.kind = 'boolean' and jsonb_typeof(v_value) <> 'boolean')
         or (v_definition.kind = 'number' and jsonb_typeof(v_value) <> 'number')
         or (v_definition.kind in ('text', 'select') and jsonb_typeof(v_value) <> 'string')
         or (v_definition.kind = 'select'
             and not (v_definition.options @> jsonb_build_array(v_value))) then
        raise exception using errcode = '22023',
          message = 'atributo inválido: ' || v_definition.label;
      end if;
    end loop;
  end if;

  if v_template = 'generic' then
    v_payload := jsonb_set(v_payload, '{sheet_template}', '"accesorio"'::jsonb);
  end if;
  v_result := erp.save_catalog_product_sheet_base(v_payload, p_expected_updated_at);
  v_id := (v_result->'product'->>'id')::uuid;

  if v_template = 'generic' or payload ? 'product_type_id'
     or payload ? 'type_attributes' or v_assign then
    update erp.products set
      product_type_id = v_type,
      sheet_template = v_template,
      type_attributes = case when v_template = 'generic' or payload ? 'type_attributes'
        then v_attr else type_attributes end,
      updated_by = auth.uid()
     where id = v_id and organization_id = v_org;
    v_result := jsonb_set(
      v_result, '{product}',
      (select to_jsonb(p) from erp.products p where p.id = v_id and p.organization_id = v_org)
    );
  end if;
  return v_result;
end $$;

revoke all on function erp.save_catalog_product_sheet(jsonb, timestamptz) from public, anon;
grant execute on function erp.save_catalog_product_sheet(jsonb, timestamptz)
  to authenticated, service_role;

create or replace function erp.save_catalog_master(
  p_kind text,
  p_id uuid,
  p_name text,
  p_brand_id uuid default null,
  p_operation_key text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_id uuid := p_id;
  v_code text := 'CUSTOM-' || coalesce(nullif(btrim(p_operation_key), ''), gen_random_uuid()::text);
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('catalog.manage') then
    raise exception using errcode = '42501', message = 'catalog.manage permission required';
  end if;
  if p_kind not in ('category', 'brand', 'model') or nullif(btrim(p_name), '') is null then
    raise exception using errcode = '22023', message = 'datos inválidos';
  end if;
  if p_kind = 'model' then
    perform 1 from erp.brands
     where id = p_brand_id and organization_id = v_org and is_active for update;
    if not found then
      raise exception using errcode = '22023', message = 'marca inválida';
    end if;
  end if;

  if v_id is null then
    if p_kind = 'category' then
      insert into erp.product_categories(organization_id, code, name)
      values (v_org, v_code, btrim(p_name))
      on conflict (organization_id, code) do update set name = excluded.name
       where erp.product_categories.is_active
      returning id into v_id;
    elsif p_kind = 'brand' then
      insert into erp.brands(organization_id, code, name)
      values (v_org, v_code, btrim(p_name))
      on conflict (organization_id, code) do update set name = excluded.name
       where erp.brands.is_active
      returning id into v_id;
    else
      insert into erp.product_models(organization_id, code, name, brand_id)
      values (v_org, v_code, btrim(p_name), p_brand_id)
      on conflict (organization_id, brand_id, code) do update set name = excluded.name
       where erp.product_models.is_active
      returning id into v_id;
    end if;
    if v_id is null then
      raise exception using errcode = '23514', message = 'No se pudo crear el registro.';
    end if;
  else
    if p_kind = 'category' then
      update erp.product_categories set name = btrim(p_name)
       where id = v_id and organization_id = v_org;
    elsif p_kind = 'brand' then
      update erp.brands set name = btrim(p_name)
       where id = v_id and organization_id = v_org;
    else
      update erp.product_models set name = btrim(p_name)
       where id = v_id and organization_id = v_org and brand_id = p_brand_id;
    end if;
    if not found then
      raise exception using errcode = 'P0002', message = 'registro no encontrado';
    end if;
  end if;
  return v_id;
end $$;

revoke all on function erp.save_catalog_master(text, uuid, text, uuid, text) from public, anon;
grant execute on function erp.save_catalog_master(text, uuid, text, uuid, text) to authenticated;

create or replace function erp.deactivate_catalog_master(p_kind text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_count integer;
begin
  if auth.uid() is null or v_org is null or not erp.has_permission('catalog.manage') then
    raise exception using errcode = '42501', message = 'catalog.manage permission required';
  end if;
  if p_kind = 'category' then
    perform 1 from erp.product_categories where id = p_id and organization_id = v_org for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'categoría no encontrada';
    end if;
    select count(*) into v_count from erp.products
     where organization_id = v_org and category_id = p_id and is_active;
    if v_count = 0 then
      update erp.product_categories set is_active = false
       where id = p_id and organization_id = v_org;
    end if;
  elsif p_kind = 'brand' then
    perform 1 from erp.brands where id = p_id and organization_id = v_org for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'marca no encontrada';
    end if;
    select count(distinct p.id) into v_count
      from erp.products p
      left join erp.product_compatible_models c
        on c.product_id = p.id and c.organization_id = v_org and c.is_active
      left join erp.product_models m
        on m.id = c.model_id and m.organization_id = v_org
     where p.organization_id = v_org and p.is_active
       and (p.brand_id = p_id or m.brand_id = p_id);
    if v_count = 0 then
      update erp.brands set is_active = false where id = p_id and organization_id = v_org;
    end if;
  elsif p_kind = 'model' then
    perform 1 from erp.product_models where id = p_id and organization_id = v_org for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'modelo no encontrado';
    end if;
    select count(distinct p.id) into v_count
      from erp.products p
      left join erp.product_compatible_models c
        on c.product_id = p.id and c.organization_id = v_org and c.is_active
     where p.organization_id = v_org and p.is_active
       and (p.model_id = p_id or c.model_id = p_id);
    if v_count = 0 then
      update erp.product_models set is_active = false
       where id = p_id and organization_id = v_org;
    end if;
  else
    raise exception using errcode = '22023', message = 'recurso inválido';
  end if;
  return jsonb_build_object('success', v_count = 0, 'active_products', v_count);
end $$;

revoke all on function erp.deactivate_catalog_master(text, uuid) from public, anon;
grant execute on function erp.deactivate_catalog_master(text, uuid) to authenticated;

create or replace function erp.post_physical_count(
  p_product_id uuid,
  p_variant_id uuid,
  p_location_id uuid,
  p_expected numeric,
  p_counted numeric,
  p_unit_cost numeric,
  p_operation_key text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_branch uuid;
  v_tracking erp.inventory_tracking_mode;
  v_item_kind erp.catalog_item_kind;
  v_active boolean;
  v_actual_on_hand numeric;
  v_difference numeric;
  v_lines jsonb;
  v_existing boolean;
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  select l.branch_id into v_branch from erp.locations l
   where l.id = p_location_id and l.organization_id = v_org and l.is_active;
  if v_branch is null then
    raise exception using errcode = 'P0002', message = 'ubicación no encontrada';
  end if;
  if not erp.has_permission('stock.move', v_branch)
     or not erp.has_permission('stock.adjust', v_branch) then
    raise exception using errcode = '42501',
      message = 'stock.move and stock.adjust permissions required';
  end if;

  select p.inventory_tracking, p.item_kind, p.is_active
    into v_tracking, v_item_kind, v_active
    from erp.products p
   where p.id = p_product_id and p.organization_id = v_org;
  if not found or not v_active or v_item_kind <> 'product' then
    raise exception using errcode = 'P0002', message = 'producto activo no encontrado';
  end if;
  if v_tracking in ('serial', 'imei') then
    raise exception using errcode = '23514',
      message = 'Este producto se cuenta por unidad (IMEI/serie).';
  end if;
  if v_tracking = 'none' then
    raise exception using errcode = '23514',
      message = 'Este artículo no lleva control de stock por cantidad.';
  end if;

  if p_variant_id is not null then
    if not exists (
      select 1 from erp.product_variants v
       where v.id = p_variant_id and v.product_id = p_product_id
         and v.organization_id = v_org and v.is_active
    ) then
      raise exception using errcode = 'P0002', message = 'variante activa no encontrada';
    end if;
  elsif exists (
    select 1 from erp.product_variants v
     where v.product_id = p_product_id and v.organization_id = v_org
  ) then
    raise exception using errcode = '22023',
      message = 'Seleccioná una variante para contar este producto.';
  end if;

  if p_expected is null or p_counted is null
     or p_expected = 'NaN'::numeric or p_counted = 'NaN'::numeric
     or p_expected < 0 or p_counted < 0 or p_counted <> trunc(p_counted)
     or nullif(btrim(p_operation_key), '') is null then
    raise exception using errcode = '22023', message = 'conteo inválido';
  end if;
  v_difference := p_counted - p_expected;
  if v_difference = 0 or (
    v_difference > 0 and (p_unit_cost is null or p_unit_cost <= 0 or p_unit_cost = 'NaN'::numeric)
  ) then
    raise exception using errcode = '22023', message = 'diferencia o costo inválido';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_branch::text, 0));
  select exists (
    select 1 from erp.stock_documents d
     where d.organization_id = v_org and d.branch_id = v_branch
       and d.kind = 'adjustment' and d.idempotency_key = p_operation_key
  ) into v_existing;

  select sb.quantity_on_hand into v_actual_on_hand
    from erp.stock_balances sb
   where sb.organization_id = v_org
     and sb.location_id = p_location_id
     and sb.product_id = p_product_id
     and sb.variant_key = coalesce(p_variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
     for update;
  if not found then
    v_actual_on_hand := 0;
  end if;

  if not v_existing and v_actual_on_hand is distinct from p_expected then
    raise exception using errcode = '23514',
      message = 'El stock cambió desde el conteo. Actualizá y volvé a contar.';
  end if;

  v_lines := jsonb_build_array(jsonb_build_object(
    'product_id', p_product_id,
    'variant_id', p_variant_id,
    'quantity', abs(v_difference),
    'unit_cost', case when v_difference > 0 then p_unit_cost else 0 end,
    'from_location_id', case when v_difference < 0 then p_location_id else null end,
    'to_location_id', case when v_difference > 0 then p_location_id else null end
  ));
  return erp.post_stock_document(
    'adjustment', v_branch, p_operation_key, 'Ajuste por conteo físico', v_lines
  );
end $$;

revoke all on function erp.post_physical_count(
  uuid, uuid, uuid, numeric, numeric, numeric, text
) from public, anon;
grant execute on function erp.post_physical_count(
  uuid, uuid, uuid, numeric, numeric, numeric, text
) to authenticated;

create or replace function erp.seed_catalog_types_for_organization()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into erp.product_types(
    organization_id, code, name, item_kind, default_tracking_mode, sheet_template
  )
  select new.id, 'SHEET-' || upper(t.template), t.name, 'product', 'quantity', t.template
    from (values ('celular', 'Celular'), ('accesorio', 'Accesorio'), ('funda', 'Funda'))
      as t(template, name)
  on conflict (organization_id, code) do nothing;

  insert into erp.product_types(
    organization_id, code, name, item_kind, default_tracking_mode, sheet_template
  ) values (new.id, 'REPUESTO', 'Repuesto', 'product', 'quantity', 'generic')
  on conflict (organization_id, code) do nothing;

  select id into v_id from erp.product_types
   where organization_id = new.id and code = 'REPUESTO';
  insert into erp.product_type_attributes(
    organization_id, product_type_id, key, label, kind, options, position
  ) values
    (new.id, v_id, 'compatible_con', 'Compatible con', 'text', '[]'::jsonb, 1),
    (new.id, v_id, 'calidad', 'Calidad', 'select', '["Original","Alternativo"]'::jsonb, 2),
    (new.id, v_id, 'ubicacion_deposito', 'Ubicación en depósito', 'text', '[]'::jsonb, 3)
  on conflict (product_type_id, key) do nothing;
  return new;
end $$;

revoke all on function erp.seed_catalog_types_for_organization() from public, anon, authenticated;
drop trigger if exists seed_catalog_types_for_organization on erp.organizations;
create trigger seed_catalog_types_for_organization after insert on erp.organizations
  for each row execute function erp.seed_catalog_types_for_organization();

-- Limited-projection RPCs for Stock screens: avoids widening RLS on catalog tables.
create index if not exists stock_balances_product_lookup_idx
  on erp.stock_balances(organization_id, product_id, variant_id, branch_id);

create or replace function erp.list_stock_balances(p_include_inactive boolean default false)
returns table(
  balance_id uuid,
  product_id uuid,
  variant_id uuid,
  location_id uuid,
  branch_id uuid,
  location_name text,
  location_code text,
  internal_code text,
  internal_name text,
  supplier_code text,
  secondary_code text,
  item_kind text,
  inventory_tracking text,
  product_is_active boolean,
  product_type_id uuid,
  product_type_name text,
  variant_name text,
  variant_code text,
  barcodes text[],
  quantity_on_hand numeric,
  quantity_reserved numeric,
  updated_at timestamptz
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
    raise exception using errcode = '42501', message = 'stock.view permission required';
  end if;
  if not (
    erp.has_permission('stock.view')
    or exists (
      select 1 from erp.branches br
       where br.organization_id = v_org and br.is_active
         and erp.has_permission('stock.view', br.id)
    )
  ) then
    raise exception using errcode = '42501', message = 'stock.view permission required';
  end if;

  return query
  select
    b.id as balance_id,
    b.product_id,
    b.variant_id,
    b.location_id,
    b.branch_id,
    l.name as location_name,
    l.code as location_code,
    p.internal_code,
    p.internal_name,
    p.supplier_code,
    p.secondary_code,
    p.item_kind::text,
    p.inventory_tracking::text,
    p.is_active as product_is_active,
    p.product_type_id,
    pt.name as product_type_name,
    v.name as variant_name,
    v.code as variant_code,
    coalesce((
      select array_agg(distinct pi.value order by pi.value)
        from erp.product_identifiers pi
       where pi.organization_id = v_org
         and pi.product_id = b.product_id
         and pi.is_active
         and pi.kind = 'barcode'
         and (pi.variant_id is null or pi.variant_id = b.variant_id)
    ), '{}'::text[]) as barcodes,
    b.quantity_on_hand,
    b.quantity_reserved,
    b.updated_at
  from erp.stock_balances b
  join erp.products p
    on p.id = b.product_id and p.organization_id = b.organization_id
  join erp.product_types pt
    on pt.id = p.product_type_id and pt.organization_id = p.organization_id
  join erp.locations l
    on l.id = b.location_id and l.organization_id = b.organization_id
  left join erp.product_variants v
    on v.id = b.variant_id and v.product_id = b.product_id
   and v.organization_id = b.organization_id
  where b.organization_id = v_org
    and erp.has_permission('stock.view', b.branch_id)
    and (coalesce(p_include_inactive, false) or p.is_active)
  order by b.updated_at desc;
end $$;

revoke all on function erp.list_stock_balances(boolean) from public, anon;
grant execute on function erp.list_stock_balances(boolean) to authenticated;

create or replace function erp.list_stock_count_catalog(
  p_search text default null,
  p_type_id uuid default null
)
returns table(
  product_id uuid,
  variant_id uuid,
  internal_code text,
  internal_name text,
  supplier_code text,
  secondary_code text,
  inventory_tracking text,
  product_type_id uuid,
  product_type_name text,
  variant_name text,
  variant_code text,
  barcodes text[]
)
language plpgsql
stable
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_term text := nullif(btrim(p_search), '');
begin
  if auth.uid() is null or v_org is null then
    raise exception using errcode = '42501', message = 'stock.view permission required';
  end if;
  if not (
    erp.has_permission('stock.view')
    or exists (
      select 1 from erp.branches br
       where br.organization_id = v_org and br.is_active
         and erp.has_permission('stock.view', br.id)
    )
  ) then
    raise exception using errcode = '42501', message = 'stock.view permission required';
  end if;

  return query
  with countable as (
    select
      p.id as product_id,
      v.id as variant_id,
      p.internal_code,
      p.internal_name,
      p.supplier_code,
      p.secondary_code,
      p.inventory_tracking::text as inventory_tracking,
      p.product_type_id,
      pt.name as product_type_name,
      v.name as variant_name,
      v.code as variant_code
    from erp.products p
    join erp.product_types pt
      on pt.id = p.product_type_id and pt.organization_id = p.organization_id
    left join erp.product_variants v
      on v.product_id = p.id and v.organization_id = p.organization_id and v.is_active
    where p.organization_id = v_org
      and p.is_active
      and p.item_kind = 'product'
      and (p_type_id is null or p.product_type_id = p_type_id)
      and (
        v.id is not null
        or not exists (
          select 1 from erp.product_variants any_v
           where any_v.product_id = p.id and any_v.organization_id = p.organization_id
        )
      )
  )
  select
    c.product_id,
    c.variant_id,
    c.internal_code,
    c.internal_name,
    c.supplier_code,
    c.secondary_code,
    c.inventory_tracking,
    c.product_type_id,
    c.product_type_name,
    c.variant_name,
    c.variant_code,
    coalesce((
      select array_agg(distinct pi.value order by pi.value)
        from erp.product_identifiers pi
       where pi.organization_id = v_org
         and pi.product_id = c.product_id
         and pi.is_active
         and pi.kind = 'barcode'
         and (pi.variant_id is null or pi.variant_id = c.variant_id)
    ), '{}'::text[]) as barcodes
  from countable c
  where v_term is null
     or c.internal_name ilike '%' || v_term || '%'
     or c.internal_code ilike '%' || v_term || '%'
     or coalesce(c.supplier_code, '') ilike '%' || v_term || '%'
     or coalesce(c.secondary_code, '') ilike '%' || v_term || '%'
     or coalesce(c.variant_name, '') ilike '%' || v_term || '%'
     or coalesce(c.variant_code, '') ilike '%' || v_term || '%'
     or exists (
       select 1 from erp.product_identifiers pi
        where pi.organization_id = v_org
          and pi.product_id = c.product_id
          and pi.is_active
          and pi.kind = 'barcode'
          and (pi.variant_id is null or pi.variant_id = c.variant_id)
          and pi.value ilike '%' || v_term || '%'
     )
  order by c.internal_name, c.variant_name nulls first;
end $$;

revoke all on function erp.list_stock_count_catalog(text, uuid) from public, anon;
grant execute on function erp.list_stock_count_catalog(text, uuid) to authenticated;

create or replace function erp.list_stock_locations()
returns table(
  id uuid,
  branch_id uuid,
  code text,
  name text,
  allows_sale boolean,
  is_active boolean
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
    raise exception using errcode = '42501', message = 'stock.view permission required';
  end if;
  if not (
    erp.has_permission('stock.view')
    or exists (
      select 1 from erp.branches br
       where br.organization_id = v_org and br.is_active
         and erp.has_permission('stock.view', br.id)
    )
  ) then
    raise exception using errcode = '42501', message = 'stock.view permission required';
  end if;

  return query
  select l.id, l.branch_id, l.code, l.name, l.allows_sale, l.is_active
    from erp.locations l
    join erp.branches br
      on br.id = l.branch_id and br.organization_id = l.organization_id and br.is_active
   where l.organization_id = v_org
     and l.is_active
     and erp.has_permission('stock.view', l.branch_id)
   order by l.name asc;
end $$;

revoke all on function erp.list_stock_locations() from public, anon;
grant execute on function erp.list_stock_locations() to authenticated;
