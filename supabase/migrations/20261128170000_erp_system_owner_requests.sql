-- Etapa 7 (tanda A): roles personalizados, descripciones de permisos en español y lectura consistente para administradores.

create or replace function erp.save_custom_role(
  p_role_id uuid,
  p_name text,
  p_permissions text[]
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_owner boolean := false;
  v_admin boolean := false;
  v_id uuid := p_role_id;
  v_name text;
  v_now timestamptz;
begin
  if v_actor is null or v_org is null or not erp.has_permission('users.manage') then
    raise exception 'Se requiere permiso de administración de usuarios' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text, 16600000));
  v_now := clock_timestamp();

  select
    coalesce(bool_or(r.code = 'owner'), false),
    coalesce(bool_or(r.code = 'admin'), false)
  into v_owner, v_admin
  from erp.profile_roles pr
  join erp.roles r
    on r.id = pr.role_id
   and r.organization_id = pr.organization_id
  where pr.profile_id = v_actor
    and pr.organization_id = v_org
    and pr.branch_id is null
    and pr.valid_from <= v_now
    and (pr.valid_until is null or pr.valid_until > v_now)
    and r.is_active;

  if not (v_owner or v_admin) then
    raise exception 'Solo responsable o administrador global puede gestionar roles' using errcode = '42501';
  end if;

  v_name := nullif(btrim(p_name), '');
  if v_name is null or length(v_name) > 100 or p_permissions is null then
    raise exception 'Nombre o permisos inválidos' using errcode = '22023';
  end if;

  if exists (
    select 1
    from unnest(p_permissions) as requested(code)
    where requested.code is null
       or not exists (
         select 1
         from erp.permissions p
         where p.code = requested.code
           and p.is_active
       )
  ) then
    raise exception 'Permiso desconocido o inactivo' using errcode = '22023';
  end if;

  if exists (
    select 1 from unnest(p_permissions) requested(code)
    where not erp.has_permission(requested.code)
  ) then
    raise exception 'No podés delegar permisos que no tenés' using errcode = '42501';
  end if;

  if v_id is not null and not exists (
    select 1
    from erp.roles r
    where r.id = v_id
      and r.organization_id = v_org
      and not r.is_system
      and r.is_active
  ) then
    raise exception 'Rol personalizado no encontrado' using errcode = '22023';
  end if;

  if not v_owner and (
    exists (
      select 1
      from erp.permissions p
      where p.code = any(p_permissions)
        and (p.is_sensitive or not erp.has_permission(p.code))
    )
    or (
      v_id is not null and (
        exists (
          select 1
          from erp.role_permissions rp
          join erp.permissions p on p.id = rp.permission_id
          where rp.role_id = v_id
            and rp.organization_id = v_org
            and rp.is_active
            and (p.is_sensitive or not erp.has_permission(p.code))
        )
        or exists (
          select 1
          from erp.profile_roles pr
          join erp.profile_roles privileged
            on privileged.profile_id = pr.profile_id
           and privileged.organization_id = pr.organization_id
          join erp.roles r
            on r.id = privileged.role_id
           and r.organization_id = privileged.organization_id
          where pr.role_id = v_id
            and pr.organization_id = v_org
            and (pr.valid_until is null or pr.valid_until > v_now)
            and (privileged.valid_until is null or privileged.valid_until > v_now)
            and r.is_active
            and r.code in ('owner', 'admin')
        )
      )
    )
  ) then
    raise exception 'No podés modificar este rol o sus permisos' using errcode = '42501';
  end if;

  if v_id is null then
    insert into erp.roles (organization_id, code, name, is_system)
    values (
      v_org,
      'custom_' || replace(gen_random_uuid()::text, '-', ''),
      v_name,
      false
    )
    returning id into v_id;
  else
    update erp.roles
    set name = v_name
    where id = v_id
      and organization_id = v_org;
  end if;

  update erp.role_permissions rp
  set is_active = false,
      updated_by = v_actor
  from erp.permissions p
  where rp.permission_id = p.id
    and rp.role_id = v_id
    and rp.organization_id = v_org
    and rp.is_active
    and not (p.code = any(p_permissions));

  insert into erp.role_permissions (
    organization_id,
    role_id,
    permission_id,
    is_active,
    created_by,
    updated_by
  )
  select v_org, v_id, p.id, true, v_actor, v_actor
  from erp.permissions p
  where p.code = any(p_permissions)
    and p.is_active
  on conflict (role_id, permission_id) do update
    set is_active = true,
        updated_by = excluded.updated_by
    where not erp.role_permissions.is_active;

  return v_id;
end;
$$;

revoke all on function erp.save_custom_role(uuid, text, text[]) from public, anon, service_role;
grant execute on function erp.save_custom_role(uuid, text, text[]) to authenticated;

-- Mantener lectura consistente de permisos y asignaciones de rol para quienes tienen users.view o users.manage.
drop policy if exists permissions_select_allowed on erp.permissions;
create policy permissions_select_allowed
on erp.permissions for select to authenticated
using (erp.has_permission('users.view') or erp.has_permission('users.manage'));

drop policy if exists role_permissions_select_allowed on erp.role_permissions;
create policy role_permissions_select_allowed
on erp.role_permissions for select to authenticated
using (
  organization_id = erp.current_organization_id()
  and (erp.has_permission('users.view') or erp.has_permission('users.manage'))
);

-- Completar descripciones en español en el catálogo de permisos sin sobrescribir textos existentes ni tocar asignaciones.
with descriptions(code, description) as (
  values
    ('dashboard.view', 'Consultar indicadores, tareas pendientes y estado diario del local.'),
    ('sales.view', 'Consultar el historial de ventas realizadas y sus comprobantes.'),
    ('sales.create', 'Registrar nuevas ventas y cobros desde el punto de venta.'),
    ('sales.discount', 'Aplicar o autorizar descuentos especiales en ventas.'),
    ('sales.cancel', 'Anular ventas confirmadas y generar sus reversiones.'),
    ('cash.view', 'Consultar estado de cajas, saldos y movimientos del turno.'),
    ('cash.open', 'Abrir un turno de caja con fondo inicial.'),
    ('cash.close', 'Realizar el arqueo y cierre del turno de caja.'),
    ('cash.adjust', 'Registrar diferencias o ajustes manuales en caja.'),
    ('orders.view', 'Consultar pedidos recibidos desde la tienda web.'),
    ('orders.manage', 'Preparar, confirmar, despachar y gestionar devoluciones de pedidos web.'),
    ('catalog.view', 'Consultar el catálogo de productos, variantes y servicios.'),
    ('catalog.manage', 'Crear, editar y publicar productos, categorías y variantes.'),
    ('stock.view', 'Consultar existencias disponibles por sucursal y depósito.'),
    ('stock.view_identifiers', 'Consultar números de serie e IMEI de unidades en stock.'),
    ('stock.move', 'Registrar ingresos, transferencias y movimientos de stock.'),
    ('stock.reservations_expire', 'Liberar manualmente reservas de stock vencidas.'),
    ('stock.adjust', 'Realizar ajustes manuales de inventario por diferencias.'),
    ('stock.override_negative', 'Autorizar operaciones que dejen existencias en negativo.'),
    ('stock_counts.view', 'Consultar inventarios físicos y conteos realizados.'),
    ('stock_counts.manage', 'Iniciar, registrar y conciliar conteos físicos de inventario.'),
    ('labels.print', 'Imprimir etiquetas de código de barras, QR, series e IMEI.'),
    ('purchases.view', 'Consultar órdenes de compra y recepciones de mercadería.'),
    ('purchases.manage', 'Cargar compras directas, órdenes y recepciones de proveedores.'),
    ('purchases.approve', 'Aprobar órdenes de compra que requieren autorización.'),
    ('suppliers.view', 'Consultar el listado de proveedores y sus condiciones.'),
    ('suppliers.manage', 'Crear y modificar proveedores y registrar pagos a cuenta.'),
    ('customers.view', 'Consultar ficha e historial de clientes en solo lectura.'),
    ('customers.manage', 'Crear y editar fichas de clientes y sus equipos.'),
    ('customers.view_sensitive', 'Ver DNI y datos privados protegidos de clientes.'),
    ('quotes.view', 'Consultar presupuestos comerciales y de reparación.'),
    ('quotes.manage', 'Crear, editar, enviar y registrar respuestas de presupuestos.'),
    ('repairs.view', 'Consultar órdenes de reparación y su trazabilidad.'),
    ('repairs.manage', 'Ingresar equipos, avanzar estados, cargar trabajos y entregar.'),
    ('repairs.view_identifiers', 'Ver números de serie e IMEI de equipos en taller.'),
    ('repairs.view_credentials', 'Revelar claves o patrones de desbloqueo de equipos en taller.'),
    ('repair_tests.view', 'Consultar checklists de ingreso y controles de calidad.'),
    ('repair_tests.manage', 'Registrar controles técnicos y resultados de calidad.'),
    ('pc_builds.view', 'Consultar proyectos de armado de PC y compatibilidad.'),
    ('pc_builds.manage', 'Crear armados de PC, reservar piezas y registrar pruebas.'),
    ('trade_ins.view', 'Consultar equipos usados recibidos en parte de pago.'),
    ('trade_ins.manage', 'Registrar tasaciones, controles y cuarentena de usados.'),
    ('trade_ins.approve', 'Aprobar procedencia, evaluación y liberación de canjes a stock.'),
    ('warranties.view', 'Consultar pólizas de garantía emitidas y reclamos.'),
    ('warranties.manage', 'Registrar y resolver reclamos de garantía.'),
    ('pricing.view', 'Consultar listas de precios, monedas y cotizaciones.'),
    ('pricing.manage', 'Actualizar precios, márgenes, listas y tipos de cambio.'),
    ('costs.view', 'Consultar costos de adquisición y mano de obra.'),
    ('costs.manage', 'Registrar y ajustar costos operativos y trabajos de taller.'),
    ('profitability.view', 'Consultar márgenes y rentabilidad por producto y operación.'),
    ('accounts_receivable.view', 'Consultar saldos, cuotas y vencimientos de clientes.'),
    ('accounts_receivable.manage', 'Registrar cobros, acuerdos y movimientos en cuentas corrientes.'),
    ('accounting.view', 'Consultar libro diario, períodos y conciliaciones contables.'),
    ('accounting.post', 'Publicar asientos contables en el libro diario.'),
    ('accounting.close_period', 'Cerrar períodos contables para impedir modificaciones.'),
    ('reports.view', 'Consultar informes de ventas, stock, caja y taller.'),
    ('reports.export', 'Exportar informes y listados del ERP.'),
    ('documents.view', 'Consultar facturas y comprobantes emitidos.'),
    ('documents.issue', 'Emitir comprobantes y documentos comerciales.'),
    ('messages.view', 'Consultar conversaciones y avisos de WhatsApp.'),
    ('messages.manage', 'Responder mensajes y administrar reglas de comunicación.'),
    ('integrations.view', 'Consultar estado de integraciones y webhooks.'),
    ('integrations.retry', 'Reintentar operaciones fallidas de integraciones.'),
    ('users.view', 'Consultar operadores, roles y permisos vigentes.'),
    ('users.manage', 'Crear roles personalizados y asignar roles a operadores.'),
    ('users.assign_sensitive', 'Asignar permisos o roles con alcance sensible.'),
    ('locations.view', 'Consultar sucursales y depósitos del local.'),
    ('locations.manage', 'Administrar sucursales, depósitos y ubicaciones.'),
    ('configuration.view', 'Consultar los parámetros generales del ERP.'),
    ('configuration.view_secret', 'Consultar parámetros marcados como confidenciales.'),
    ('configuration.manage', 'Modificar datos del local y configuración del sistema.'),
    ('system.manage', 'Administrar visibilidad de módulos y ajustes globales del sistema.'),
    ('audit.view', 'Consultar el registro inmutable de auditoría de operaciones.')
)
update erp.permissions p
set description = d.description
from descriptions d
where p.code = d.code
  and nullif(btrim(p.description), '') is null;
