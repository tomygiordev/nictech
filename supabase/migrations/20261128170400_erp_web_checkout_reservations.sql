-- Reserva de stock del checkout web: dos compradores no pueden pagar la misma última unidad.
--
-- Diseño:
--  * Se reserva al crear la preferencia de Mercado Pago, por producto/variante y depósito web, con un advisory lock por producto.
--  * La reserva tiene su propia ventana corta (60 min, definida por la Edge Function y nunca mayor al vencimiento de la preferencia
--    de 24 h). Una reserva vencida no cuenta. Un pago aprobado tardío igual se asienta si hay stock físico: ignora las reservas.
--  * No se reutiliza erp.stock_reservations: esa reserva mueve stock_balances.quantity_reserved, exige auth.uid() y permisos de
--    usuario ERP y solo vence si alguien ejecuta erp.expire_stock_reservations. Acá la reserva es un compromiso blando del canal
--    web: nunca toca saldos ni el libro de stock y vence sola por fecha.
--  * El cobro aprobado la consume en la misma transacción que asienta la venta (erp.process_mercadopago_payment).
--    Un pago individual rechazado NO la libera (la preferencia sigue pagable y el cliente puede reintentar con otra tarjeta);
--    la libera el cierre del pedido (cancelled, por webhook o trigger sobre public.orders) o su vencimiento.

create table erp.web_checkout_reservations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references erp.organizations(id) on delete restrict,
  storefront_order_id uuid not null,
  location_id uuid not null,
  product_id uuid not null,
  variant_id uuid,
  variant_key uuid generated always as (coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)) stored,
  quantity numeric(18, 4) not null check (quantity <> 'NaN'::numeric and quantity > 0),
  status text not null default 'active' check (status in ('active', 'consumed', 'released', 'expired')),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint web_checkout_reservations_location_fk foreign key (location_id, organization_id)
    references erp.locations(id, organization_id) on delete cascade,
  constraint web_checkout_reservations_product_fk foreign key (product_id, organization_id)
    references erp.products(id, organization_id) on delete cascade,
  constraint web_checkout_reservations_variant_fk foreign key (variant_id, product_id, organization_id)
    references erp.product_variants(id, product_id, organization_id) on delete cascade,
  constraint web_checkout_reservations_line_unique unique (organization_id, storefront_order_id, product_id, variant_key),
  constraint web_checkout_reservations_lifecycle check (
    (status = 'active' and consumed_at is null and released_at is null)
    or (status = 'consumed' and consumed_at is not null and released_at is null)
    or (status in ('released', 'expired') and released_at is not null and consumed_at is null)
  )
);

create index web_checkout_reservations_active_idx
  on erp.web_checkout_reservations (organization_id, product_id, variant_key)
  where status = 'active';
create index web_checkout_reservations_order_idx
  on erp.web_checkout_reservations (storefront_order_id);
create index web_checkout_reservations_purge_idx
  on erp.web_checkout_reservations (organization_id, updated_at);

alter table erp.web_checkout_reservations enable row level security;
revoke all on erp.web_checkout_reservations from public, anon, authenticated, service_role;

comment on table erp.web_checkout_reservations is
  'Reservas blandas del checkout web (una por línea de pedido). Solo las funciones security definer de esta migración las escriben.';

-- Primera línea que no alcanza (saldo del depósito menos reservas activas de otros pedidos), o null si alcanza todo.
-- Es la única regla de disponibilidad del checkout: la usan la reserva y el diagnóstico de la Edge Function.
create or replace function erp.web_checkout_stock_shortage(
  p_org uuid, p_location uuid, p_items jsonb, p_exclude_order uuid default null
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_line record;
  v_available numeric;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Se requiere service_role' using errcode = '42501';
  end if;
  if p_org is null or p_location is null or jsonb_typeof(p_items) is distinct from 'array' then
    return null;
  end if;
  for v_line in
    select i.product_id, i.variant_id, sum(i.quantity) as quantity
    from jsonb_to_recordset(p_items) as i(product_id uuid, variant_id uuid, quantity numeric)
    group by i.product_id, i.variant_id
    order by i.product_id, i.variant_id
  loop
    select coalesce(sum(b.quantity_on_hand - b.quantity_reserved), 0) into v_available
    from erp.stock_balances b
    where b.organization_id = p_org and b.location_id = p_location
      and b.product_id = v_line.product_id and b.variant_id is not distinct from v_line.variant_id;
    v_available := v_available - coalesce((
      select sum(r.quantity) from erp.web_checkout_reservations r
      where r.organization_id = p_org and r.location_id = p_location
        and r.product_id = v_line.product_id and r.variant_id is not distinct from v_line.variant_id
        and r.status = 'active' and r.expires_at > now()
        and r.storefront_order_id is distinct from p_exclude_order
    ), 0);
    if v_available < v_line.quantity then
      return jsonb_build_object(
        'product_id', v_line.product_id,
        'variant_id', v_line.variant_id,
        'requested', v_line.quantity,
        'available', greatest(v_available, 0)
      );
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function erp.web_checkout_stock_shortage(uuid, uuid, jsonb, uuid)
  from public, anon, authenticated, service_role;
grant execute on function erp.web_checkout_stock_shortage(uuid, uuid, jsonb, uuid) to service_role;

-- Reservar de forma atómica. Devuelve {reserved: true} o {reserved: false, product_id, variant_id, requested, available}.
create or replace function erp.reserve_web_checkout_stock(
  p_org uuid, p_order uuid, p_location uuid, p_items jsonb, p_expires_at timestamptz
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_product uuid;
  v_shortage jsonb;
  v_existing integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Se requiere service_role' using errcode = '42501';
  end if;
  if p_org is null or p_order is null or p_location is null or p_expires_at is null
     or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Datos de reserva inválidos' using errcode = '22023';
  end if;
  if p_expires_at <= now() then
    raise exception 'La reserva debe vencer en el futuro' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as i(product_id uuid, variant_id uuid, quantity numeric)
    where i.product_id is null or i.quantity is null or i.quantity <= 0 or i.quantity <> trunc(i.quantity)
  ) then
    raise exception 'Cantidad o producto de reserva inválido' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock_shared(hashtextextended('erp.reset:' || p_org::text, 0));
  if erp.reset_web_publication_status(p_org) then
    raise exception 'La tienda está temporalmente pausada' using errcode = '55000';
  end if;
  perform 1 from erp.locations l
  where l.id = p_location and l.organization_id = p_org and l.is_active and l.contributes_to_web_stock;
  if not found then
    raise exception 'El depósito de la tienda online no está disponible' using errcode = '55000';
  end if;

  -- Un lock por producto, siempre en el mismo orden: serializa a los compradores del mismo producto sin interbloqueos.
  for v_product in
    select distinct i.product_id
    from jsonb_to_recordset(p_items) as i(product_id uuid)
    order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('erp.web_reservation:' || p_org::text || ':' || v_product::text, 0));
  end loop;

  -- Reintento del mismo pedido: idempotente si la reserva sigue vigente y coincide; si no, no se reutiliza.
  select count(*) into v_existing
  from erp.web_checkout_reservations r
  where r.organization_id = p_org and r.storefront_order_id = p_order;
  if v_existing > 0 then
    if exists (
      select 1
      from (
        select i.product_id, i.variant_id, sum(i.quantity) as quantity
        from jsonb_to_recordset(p_items) as i(product_id uuid, variant_id uuid, quantity numeric)
        group by i.product_id, i.variant_id
      ) req
      full join (
        select r.* from erp.web_checkout_reservations r
        where r.organization_id = p_org and r.storefront_order_id = p_order
      ) held on held.product_id = req.product_id and held.variant_id is not distinct from req.variant_id
      where req.product_id is null or held.id is null or held.quantity <> req.quantity
        or held.status <> 'active' or held.expires_at <= now()
    ) then
      raise exception 'La reserva de este pedido ya no está vigente' using errcode = '55000';
    end if;
    return jsonb_build_object('reserved', true, 'idempotent', true, 'expires_at', p_expires_at);
  end if;

  -- Purga acotada de filas efímeras ya inactivas hace más de 7 días (la tabla no crece sin límite).
  delete from erp.web_checkout_reservations d
  where d.id in (
    select r.id from erp.web_checkout_reservations r
    where r.organization_id = p_org and r.updated_at < now() - interval '7 days'
      and (r.status <> 'active' or r.expires_at <= now())
    order by r.updated_at
    limit 200
  );

  -- Las vencidas dejan de contar por fecha; acá solo se ordena la tabla.
  update erp.web_checkout_reservations r
  set status = 'expired', released_at = now(), updated_at = now()
  where r.organization_id = p_org and r.status = 'active' and r.expires_at <= now()
    and r.product_id in (select i.product_id from jsonb_to_recordset(p_items) as i(product_id uuid));

  -- Primero se verifica todo; si una línea no alcanza no se escribe ninguna reserva.
  v_shortage := erp.web_checkout_stock_shortage(p_org, p_location, p_items, p_order);
  if v_shortage is not null then
    return jsonb_build_object('reserved', false) || v_shortage;
  end if;

  insert into erp.web_checkout_reservations (
    organization_id, storefront_order_id, location_id, product_id, variant_id, quantity, expires_at
  )
  select p_org, p_order, p_location, i.product_id, i.variant_id, sum(i.quantity), p_expires_at
  from jsonb_to_recordset(p_items) as i(product_id uuid, variant_id uuid, quantity numeric)
  group by i.product_id, i.variant_id;

  return jsonb_build_object('reserved', true, 'expires_at', p_expires_at);
end;
$$;
revoke all on function erp.reserve_web_checkout_stock(uuid, uuid, uuid, jsonb, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function erp.reserve_web_checkout_stock(uuid, uuid, uuid, jsonb, timestamptz) to service_role;

-- Liberar las reservas activas de un pedido (rechazado, cancelado o vencido). Idempotente.
create or replace function erp.release_web_checkout_reservation(p_org uuid, p_order uuid)
returns integer
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_rows integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Se requiere service_role' using errcode = '42501';
  end if;
  if p_org is null or p_order is null then
    raise exception 'Datos de liberación inválidos' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.reset:' || p_org::text, 0));
  update erp.web_checkout_reservations r
  set status = case when r.expires_at <= now() then 'expired' else 'released' end,
      released_at = now(), updated_at = now()
  where r.organization_id = p_org and r.storefront_order_id = p_order and r.status = 'active';
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;
revoke all on function erp.release_web_checkout_reservation(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function erp.release_web_checkout_reservation(uuid, uuid) to service_role;

-- Consumir la reserva vigente de un pedido cobrado. Solo la llama erp.process_mercadopago_payment, en su misma transacción:
-- si el asiento falla, la consumición se revierte con él. Una reserva vencida no se consume (queda el comportamiento anterior).
create or replace function erp.consume_web_checkout_reservation(p_org uuid, p_order uuid)
returns integer
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_rows integer;
begin
  update erp.web_checkout_reservations r
  set status = 'consumed', consumed_at = now(), updated_at = now()
  where r.organization_id = p_org and r.storefront_order_id = p_order
    and r.status = 'active' and r.expires_at > now();
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;
revoke all on function erp.consume_web_checkout_reservation(uuid, uuid)
  from public, anon, authenticated, service_role;

-- El cierre del pedido (cancelled: webhook, cancelación del reinicio, rechazo definitivo de la preferencia) libera lo reservado.
-- 'rejected' en public.orders es solo el último pago individual rechazado: la preferencia sigue pagable, así que NO libera.
create or replace function erp.release_web_checkout_reservation_on_order_close()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
begin
  if new.status::text = 'cancelled' and old.status::text is distinct from new.status::text then
    update erp.web_checkout_reservations r
    set status = case when r.expires_at <= now() then 'expired' else 'released' end,
        released_at = now(), updated_at = now()
    where r.storefront_order_id = new.id and r.status = 'active';
  end if;
  return new;
end;
$$;
revoke all on function erp.release_web_checkout_reservation_on_order_close()
  from public, anon, authenticated, service_role;

do $$
begin
  if to_regclass('public.orders') is not null then
    drop trigger if exists release_web_checkout_reservation_on_close on public.orders;
    create trigger release_web_checkout_reservation_on_close
    after update of status on public.orders
    for each row execute function erp.release_web_checkout_reservation_on_order_close();
  end if;
end;
$$;

-- La disponibilidad pública descuenta las reservas activas de los depósitos que aportan stock web.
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
  select least(2147483647, greatest(0, trunc(
    coalesce((
      select sum(b.quantity_on_hand - b.quantity_reserved)
      from erp.stock_balances b
      join erp.locations l on l.id = b.location_id and l.organization_id = b.organization_id
      where b.product_id = p.id
        and b.organization_id = p.organization_id
        and l.is_active and l.contributes_to_web_stock
    ), 0) - coalesce((
      select sum(r.quantity)
      from erp.web_checkout_reservations r
      join erp.locations rl on rl.id = r.location_id and rl.organization_id = r.organization_id
      where r.product_id = p.id
        and r.organization_id = p.organization_id
        and r.status = 'active' and r.expires_at > now()
        and rl.is_active and rl.contributes_to_web_stock
    ), 0)
  )))::integer as units
) stock
where (s.organization_id is not null or coalesce(w.storefront_projection_enabled, false))
  and not coalesce(w.publication_paused, false)
  and p.item_kind = 'product'
  and p.is_active
  and p.can_sell
  and p.publish_on_web
  and p.allow_online_sale
  and p.web_status = 'published';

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
  select least(2147483647, greatest(0, trunc(
    coalesce((
      select sum(b.quantity_on_hand - b.quantity_reserved)
      from erp.stock_balances b
      join erp.locations l on l.id = b.location_id and l.organization_id = b.organization_id
      where b.product_id = v.product_id
        and b.organization_id = v.organization_id
        and b.variant_id = v.id
        and l.is_active and l.contributes_to_web_stock
    ), 0) - coalesce((
      select sum(r.quantity)
      from erp.web_checkout_reservations r
      join erp.locations rl on rl.id = r.location_id and rl.organization_id = r.organization_id
      where r.product_id = v.product_id
        and r.organization_id = v.organization_id
        and r.variant_id = v.id
        and r.status = 'active' and r.expires_at > now()
        and rl.is_active and rl.contributes_to_web_stock
    ), 0)
  )))::integer as units
) stock
where v.is_active;

revoke all on public.storefront_product_display, public.storefront_variant_display from public, anon, authenticated;
grant select on public.storefront_product_display, public.storefront_variant_display to anon, authenticated, service_role;

-- Precondiciones de pago: descuentan las reservas activas de otros pedidos. p_checkout excluye la reserva del propio
-- pedido (reintento idempotente del mismo checkout_id). p_ignore_reservations := true valida solo el stock físico: lo usa el
-- cobro ya aprobado, que no puede perder contra una reserva ajena. Se reemplaza la firma de 6 argumentos por la de 8.
drop function if exists erp.check_web_payment_preconditions(uuid, uuid, uuid, uuid, uuid, jsonb);
drop function if exists erp.check_web_payment_preconditions(uuid, uuid, uuid, uuid, uuid, jsonb, uuid);
create or replace function erp.check_web_payment_preconditions(
  p_org uuid, p_branch uuid, p_location uuid, p_method uuid, p_snapshot uuid, p_items jsonb,
  p_checkout uuid default null, p_ignore_reservations boolean default false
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
    ), 0) - case when coalesce(p_ignore_reservations, false) then 0 else coalesce((
      select sum(r.quantity) from erp.web_checkout_reservations r
      where r.organization_id = p_org and r.location_id = p_location
        and r.product_id = i.product_id and r.variant_id is not distinct from i.variant_id
        and r.status = 'active' and r.expires_at > now()
        and r.storefront_order_id is distinct from p_checkout
    ), 0) end < sum(i.quantity)
  );
end;
$$;
revoke all on function erp.check_web_payment_preconditions(uuid, uuid, uuid, uuid, uuid, jsonb, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function erp.check_web_payment_preconditions(uuid, uuid, uuid, uuid, uuid, jsonb, uuid, boolean) to service_role;

-- Mismo asiento que en 170200, con un paso previo: el aprobado consume su reserva (si sigue vigente) y valida solo el stock
-- físico, sin restar reservas de otros pedidos: el dinero ya fue cobrado. Todo ocurre en una sola transacción.
create or replace function erp.process_mercadopago_payment(
  p_organization_id uuid, p_branch_id uuid, p_location_id uuid, p_storefront_order_id uuid, p_customer_id uuid,
  p_exchange_snapshot_id uuid, p_payment_method_id uuid, p_provider_payment_id text, p_provider_event_id text,
  p_status text, p_total numeric, p_currency_code text, p_external_reference text, p_payer jsonb, p_items jsonb,
  p_provider_occurred_at timestamptz, p_raw_data jsonb
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_order_status text;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'Se requiere service_role' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.reset:' || p_organization_id::text, 0));
  if erp.has_external_payment_tombstone(p_organization_id, 'mercadopago', btrim(p_provider_payment_id)) then
    raise exception 'El pago externo ya fue procesado antes del borrado' using errcode = '23505';
  end if;
  -- Los reintentos ya asentados no vuelven a exigir el stock que consumieron.
  perform pg_advisory_xact_lock(hashtextextended(
    p_organization_id::text || ':mercadopago:' || btrim(p_provider_payment_id), 0
  ));
  select o.status::text into v_order_status from public.orders o where o.id = p_storefront_order_id for update;
  if v_order_status = 'cancelled' then
    if lower(btrim(p_status)) = 'approved' and
      erp.record_cancelled_storefront_payment(p_organization_id, p_storefront_order_id, p_provider_payment_id, p_total) then
      return jsonb_build_object('requires_manual_reconciliation', true);
    end if;
    raise exception 'El pago no corresponde a un pedido de esta tienda' using errcode = '55000';
  end if;
  if erp.reset_web_publication_status(p_organization_id) then
    raise exception 'La tienda está temporalmente pausada' using errcode = '55000';
  end if;
  if lower(btrim(p_status)) = 'approved' then
    perform erp.consume_web_checkout_reservation(p_organization_id, p_storefront_order_id);
  end if;
  if not exists (
    select 1 from erp.storefront_payment_syncs s where s.organization_id = p_organization_id
      and s.provider = 'mercadopago' and s.provider_payment_id = btrim(p_provider_payment_id)
  ) and not erp.check_web_payment_preconditions(
    p_organization_id, p_branch_id, p_location_id, p_payment_method_id, p_exchange_snapshot_id, p_items,
    p_storefront_order_id, true
  ) then
    raise exception 'La configuración o el stock del depósito de la tienda no permite asentar el pago'
      using errcode = '55000';
  end if;
  return erp.process_mercadopago_payment_before_reset_guard(
    p_organization_id, p_branch_id, p_location_id, p_storefront_order_id, p_customer_id,
    p_exchange_snapshot_id, p_payment_method_id, p_provider_payment_id, p_provider_event_id,
    p_status, p_total, p_currency_code, p_external_reference, p_payer, p_items, p_provider_occurred_at, p_raw_data
  );
end;
$$;
revoke all on function erp.process_mercadopago_payment(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, numeric, text, text, jsonb, jsonb, timestamptz, jsonb
) from public, anon, authenticated, service_role;
grant execute on function erp.process_mercadopago_payment(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, numeric, text, text, jsonb, jsonb, timestamptz, jsonb
) to service_role;
