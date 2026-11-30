create table if not exists erp.repair_due_date_events (
  id uuid primary key default gen_random_uuid(),
  event_sequence bigint generated always as identity unique,
  organization_id uuid not null references erp.organizations(id) on delete restrict,
  branch_id uuid not null,
  repair_order_id uuid not null,
  due_at timestamptz,
  reason text not null check (btrim(reason) <> '' and length(reason) <= 1000),
  occurred_at timestamptz not null default clock_timestamp(),
  actor_id uuid references auth.users(id) on delete restrict,
  constraint repair_due_date_order_fk foreign key (repair_order_id, organization_id, branch_id)
    references erp.repair_orders(id, organization_id, branch_id) on delete restrict
);
create index if not exists repair_due_date_order_sequence_idx on erp.repair_due_date_events (repair_order_id, event_sequence desc);
alter table erp.repair_due_date_events enable row level security;
drop policy if exists repair_due_date_select on erp.repair_due_date_events;
create policy repair_due_date_select on erp.repair_due_date_events for select to authenticated
  using (organization_id = erp.current_organization_id() and erp.has_permission('repairs.view', branch_id));
revoke all on erp.repair_due_date_events from public, anon, authenticated, service_role;
grant select on erp.repair_due_date_events to authenticated, service_role;
drop trigger if exists repair_due_date_events_immutable on erp.repair_due_date_events;
create trigger repair_due_date_events_immutable before update or delete on erp.repair_due_date_events for each row execute function erp.prevent_fact_mutation();
drop trigger if exists repair_due_date_events_audit on erp.repair_due_date_events;
create trigger repair_due_date_events_audit after insert on erp.repair_due_date_events for each row execute function erp.audit_repair_fact();

create or replace function erp.set_repair_due_date(target_repair_order_id uuid, due_at timestamptz, operation_key text, operation_reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog,erp as $$
declare org_id uuid := erp.current_organization_id(); branch uuid; cmd erp.repair_commands%rowtype; event_id uuid;
begin
  select branch_id into branch from erp.repair_orders where id=target_repair_order_id and organization_id=org_id for update;
  if branch is null or not erp.has_permission('repairs.manage',branch) then raise exception using errcode='insufficient_privilege',message='repairs.manage permission is required'; end if;
  cmd := erp.claim_repair_command('repair.order.due_date',org_id,branch,operation_key,jsonb_build_object('order_id',target_repair_order_id,'due_at',due_at,'reason',operation_reason));
  if cmd.result_id is not null then return cmd.result_id; end if;
  insert into erp.repair_due_date_events(organization_id,branch_id,repair_order_id,due_at,reason,actor_id)
  values(org_id,branch,target_repair_order_id,due_at,operation_reason,auth.uid()) returning id into event_id;
  perform erp.complete_repair_command(cmd.id,event_id); return event_id;
end; $$;
revoke all on function erp.set_repair_due_date(uuid,timestamptz,text,text) from public,anon,service_role;
grant execute on function erp.set_repair_due_date(uuid,timestamptz,text,text) to authenticated;

-- These helpers expose only the fields needed by workshop readers, never credential contents.
create or replace function erp.repair_order_has_credentials(target_order_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,erp as $$
  select exists(select 1 from erp.repair_orders o join erp.repair_credentials c on c.repair_order_id=o.id and c.organization_id=o.organization_id
    where o.id=target_order_id and o.organization_id=erp.current_organization_id() and erp.has_permission('repairs.view',o.branch_id));
$$;
create or replace function erp.repair_assignee_name(target_order_id uuid, target_profile_id uuid)
returns text language sql stable security definer set search_path=pg_catalog,erp as $$
  select p.display_name from erp.repair_orders o join erp.profiles p on p.id=target_profile_id and p.organization_id=o.organization_id
  where o.id=target_order_id and o.organization_id=erp.current_organization_id() and erp.has_permission('repairs.view',o.branch_id)
    and exists(select 1 from erp.repair_assignment_events a where a.repair_order_id=o.id and a.assigned_profile_id=p.id);
$$;
create or replace function erp.list_repair_assignable_profiles()
returns table(id uuid, display_name text) language sql stable security definer set search_path=pg_catalog,erp as $$
  select p.id,p.display_name from erp.profiles p where p.organization_id=erp.current_organization_id() and p.is_active and exists(select 1 from erp.branches b where b.organization_id=p.organization_id and erp.has_permission('repairs.view',b.id)) order by p.display_name;
$$;
revoke all on function erp.repair_order_has_credentials(uuid),erp.repair_assignee_name(uuid,uuid),erp.list_repair_assignable_profiles() from public,anon,service_role;
grant execute on function erp.repair_order_has_credentials(uuid),erp.repair_assignee_name(uuid,uuid),erp.list_repair_assignable_profiles() to authenticated;

create or replace view erp.repair_orders_overview with (security_invoker = true) as
select
  r.id,
  r.organization_id,
  r.branch_id,
  r.order_number,
  r.order_code,
  r.opened_at,
  r.customer_id,
  c.code as customer_code,
  c.display_name as customer_name,
  c.phone as customer_phone,
  c.email as customer_email,
  r.equipment_id,
  e.equipment_type,
  e.brand_snapshot,
  e.model_snapshot,
  r.reported_fault,
  r.intake_condition,
  r.intake_damage,
  r.intake_notes,
  r.intake_accessories,
  -- Current status
  latest_event.status_id,
  latest_status.code as status_code,
  latest_status.name as status_name,
  latest_status.is_initial as status_is_initial,
  latest_status.is_terminal as status_is_terminal,
  latest_status.requires_final_tests as status_requires_final_tests,
  latest_event.occurred_at as status_updated_at,
  latest_event.public_message as status_public_message,
  -- Delivery info
  d.id as delivery_id,
  d.recipient_name,
  d.recipient_document_suffix,
  d.delivered_at,
  w.id as warranty_id,
  w.ends_at as warranty_ends_at,
  -- Quote summary
  (
    select jsonb_build_object(
      'id', q.id,
      'version', q.version,
      'total_amount', q.total_amount,
      'currency_code', q.currency_code,
      'issued_at', q.issued_at,
      'expires_at', q.expires_at,
      'decision', (
        select decision from erp.repair_quote_response_events re
        where re.repair_order_id = r.id order by re.occurred_at desc limit 1
      )
    )
    from erp.repair_quotes q
    where q.repair_order_id = r.id
    order by q.version desc limit 1
  ) as latest_quote,
  -- Parts count
  (
    select count(*) from erp.repair_part_events p
    where p.repair_order_id = r.id and p.action = 'consumed'
    and not exists (select 1 from erp.repair_part_events rev where rev.reverses_event_id = p.id)
  ) as active_parts_count,
  -- QC pass check
  erp.repair_latest_final_test_passes(r.id, r.organization_id) as qc_passed,
  r.public_tracking_code,
  latest_status.public_stage as status_public_stage,
  (select a.assigned_profile_id from erp.repair_assignment_events a where a.repair_order_id=r.id and a.organization_id=r.organization_id order by a.event_sequence desc limit 1) as assigned_profile_id,
  erp.repair_assignee_name(r.id, (select a.assigned_profile_id from erp.repair_assignment_events a where a.repair_order_id=r.id and a.organization_id=r.organization_id order by a.event_sequence desc limit 1)) as assigned_name,
  (select de.due_at from erp.repair_due_date_events de where de.repair_order_id=r.id and de.organization_id=r.organization_id order by de.event_sequence desc limit 1) as due_at,
  erp.repair_order_has_credentials(r.id) as has_credentials
from erp.repair_orders r
join erp.customers c on c.id = r.customer_id and c.organization_id = r.organization_id
join erp.customer_equipment e on e.id = r.equipment_id and e.organization_id = r.organization_id
left join lateral (
  select se.status_id, se.public_message, se.occurred_at
  from erp.repair_state_events se
  where se.repair_order_id = r.id and se.organization_id = r.organization_id
  order by se.event_sequence desc limit 1
) latest_event on true
left join erp.repair_statuses latest_status on latest_status.id = latest_event.status_id and latest_status.organization_id = r.organization_id
left join erp.repair_deliveries d on d.repair_order_id = r.id and d.organization_id = r.organization_id
left join erp.repair_warranties w on w.delivery_id = d.id and w.organization_id = r.organization_id;


grant select on erp.repair_orders_overview to authenticated,service_role;

insert into erp.repair_credential_keys(organization_id,key_version,key_material)
select o.id, coalesce((select max(k.key_version)+1 from erp.repair_credential_keys k where k.organization_id=o.id),1), extensions.gen_random_bytes(32)
from erp.organizations o where not exists(select 1 from erp.repair_credential_keys k where k.organization_id=o.id and k.is_active)
on conflict do nothing;

with definitions(code,name,definition) as (values
  ('intake_smartphone','Ingreso smartphone','[{"key":"pantalla_sin_rayones","label":"Pantalla sin rayones","required":true},{"key":"touch","label":"Touch","required":true},{"key":"camaras_traseras","label":"Cámaras traseras","required":true},{"key":"camara_frontal","label":"Cámara frontal","required":true},{"key":"lentes_sanos","label":"Lentes de cámara sanos","required":true},{"key":"biometria","label":"Face ID / huella","required":true},{"key":"bocina_superior","label":"Bocina superior","required":true},{"key":"bocina_inferior","label":"Bocina inferior","required":true},{"key":"microfono","label":"Micrófono","required":true},{"key":"carga","label":"Carga","required":true},{"key":"puerto_carga","label":"Puerto de carga","required":true},{"key":"bateria","label":"Batería (condición)","required":true},{"key":"wifi","label":"WiFi","required":true},{"key":"bluetooth","label":"Bluetooth","required":true},{"key":"senal_sim","label":"Señal / SIM","required":true},{"key":"proximidad","label":"Sensor de proximidad","required":true},{"key":"brillo_automatico","label":"Brillo automático","required":true},{"key":"rotacion","label":"Rotación","required":true},{"key":"vibracion","label":"Vibración","required":true},{"key":"volumen","label":"Botones de volumen","required":true},{"key":"encendido_boton","label":"Botón de encendido","required":true},{"key":"tapa_trasera","label":"Tapa trasera sana","required":true},{"key":"marco","label":"Marco sin golpes","required":true},{"key":"tornillos","label":"Tornillos presentes","required":true},{"key":"porta_sim","label":"Trae porta SIM","required":true},{"key":"pieza_no_original","label":"Mensaje de pieza no original","required":true},{"key":"sin_humedad","label":"Sin humedad","required":true},{"key":"enciende","label":"Enciende","required":true},{"key":"cuenta_desvinculada","label":"Cuenta iCloud / Google desvinculada","required":true}]'::jsonb),
  ('intake_notebook','Ingreso notebook','[{"key":"enciende","label":"Enciende","required":true},{"key":"pantalla","label":"Pantalla","required":true},{"key":"teclado","label":"Teclado","required":true},{"key":"touchpad","label":"Touchpad","required":true},{"key":"bisagras","label":"Bisagras","required":true},{"key":"carga","label":"Carga","required":true},{"key":"bateria","label":"Batería","required":true},{"key":"usb","label":"Puertos USB","required":true},{"key":"wifi","label":"WiFi","required":true},{"key":"audio","label":"Audio","required":true},{"key":"camara","label":"Cámara","required":true},{"key":"carcasa","label":"Carcasa","required":true},{"key":"tornillos","label":"Tornillos","required":true},{"key":"sin_humedad","label":"Sin humedad","required":true}]'::jsonb),
  ('intake_tablet','Ingreso tablet','[{"key":"enciende","label":"Enciende","required":true},{"key":"pantalla","label":"Pantalla","required":true},{"key":"touch","label":"Touch","required":true},{"key":"camara","label":"Cámaras","required":true},{"key":"audio","label":"Audio","required":true},{"key":"microfono","label":"Micrófono","required":true},{"key":"carga","label":"Carga","required":true},{"key":"bateria","label":"Batería","required":true},{"key":"wifi","label":"WiFi","required":true},{"key":"bluetooth","label":"Bluetooth","required":true},{"key":"botones","label":"Botones","required":true},{"key":"carcasa","label":"Carcasa","required":true},{"key":"sin_humedad","label":"Sin humedad","required":true}]'::jsonb),
  ('intake_consola','Ingreso consola','[{"key":"enciende","label":"Enciende","required":true},{"key":"hdmi","label":"Video HDMI","required":true},{"key":"lectora","label":"Lectora","required":true},{"key":"joysticks","label":"Joysticks","required":true},{"key":"puertos","label":"Puertos","required":true},{"key":"ventilacion","label":"Ventilación","required":true},{"key":"carcasa","label":"Carcasa","required":true},{"key":"sin_humedad","label":"Sin humedad","required":true},{"key":"wifi","label":"WiFi","required":true},{"key":"audio","label":"Audio","required":true},{"key":"alimentacion","label":"Alimentación","required":true}]'::jsonb),
  ('intake_pc','Ingreso pc','[{"key":"enciende","label":"Enciende","required":true},{"key":"video","label":"Video","required":true},{"key":"alimentacion","label":"Alimentación","required":true},{"key":"usb","label":"Puertos USB","required":true},{"key":"red","label":"Red","required":true},{"key":"audio","label":"Audio","required":true},{"key":"ventilacion","label":"Ventilación","required":true},{"key":"carcasa","label":"Carcasa","required":true},{"key":"tornillos","label":"Tornillos","required":true},{"key":"sin_humedad","label":"Sin humedad","required":true},{"key":"almacenamiento","label":"Almacenamiento","required":true}]'::jsonb),
  ('intake_otro','Ingreso otro','[{"key":"enciende","label":"Enciende","required":true},{"key":"alimentacion","label":"Alimentación","required":true},{"key":"pantalla","label":"Pantalla","required":true},{"key":"controles","label":"Controles","required":true},{"key":"conectores","label":"Conectores","required":true},{"key":"carcasa","label":"Carcasa","required":true},{"key":"accesorios","label":"Accesorios","required":true},{"key":"audio","label":"Audio","required":true},{"key":"funcion_principal","label":"Función principal","required":true},{"key":"sin_humedad","label":"Sin humedad","required":true}]'::jsonb)
), inserted as (
  insert into erp.repair_test_templates(organization_id,code,kind,name)
  select o.id,d.code,'intake',d.name from erp.organizations o cross join definitions d
  where d.code <> 'intake_otro' or not exists(select 1 from erp.repair_test_templates t where t.organization_id=o.id and t.code='standard_intake')
  on conflict (organization_id,code) do nothing returning id,organization_id,code
)
insert into erp.repair_test_template_versions(organization_id,template_id,version,definition)
select i.organization_id,i.id,1,d.definition from inserted i join definitions d on d.code=i.code
on conflict (template_id,version) do nothing;

insert into erp.role_permissions(organization_id,role_id,permission_id)
select r.organization_id,r.id,p.id from erp.roles r cross join erp.permissions p
where r.code in ('owner','admin','administrator','technician') and p.code in ('repairs.manage','repairs.view_credentials','repair_tests.manage','labels.print')
on conflict (role_id,permission_id) do nothing;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('repair-media','repair-media',false,10485760,array['image/jpeg','image/png','image/webp']) on conflict (id) do nothing;

create or replace function erp.can_access_repair_media(target_path text, required_permission text)
returns boolean language sql stable security definer set search_path=pg_catalog,erp as $$
  select required_permission in ('repairs.view','repairs.manage') and exists(
    select 1 from erp.repair_private_media m where m.object_path=target_path
    and m.organization_id=erp.current_organization_id() and erp.has_permission(required_permission,m.branch_id));
$$;
revoke all on function erp.can_access_repair_media(text,text) from public,anon,service_role;
grant execute on function erp.can_access_repair_media(text,text) to authenticated;
drop policy if exists repair_media_insert on storage.objects;
create policy repair_media_insert on storage.objects for insert to authenticated
with check (bucket_id='repair-media' and erp.can_access_repair_media(name,'repairs.manage'));
drop policy if exists repair_media_select on storage.objects;
create policy repair_media_select on storage.objects for select to authenticated
using (bucket_id='repair-media' and erp.can_access_repair_media(name,'repairs.view'));

create or replace function erp.list_repair_media(target_repair_order_id uuid)
returns table(id uuid,object_path text,mime_type text,byte_size bigint,client_filename text,recorded_at timestamptz)
language plpgsql stable security definer set search_path=pg_catalog,erp as $$
declare org_id uuid:=erp.current_organization_id(); branch uuid;
begin
  select o.branch_id into branch from erp.repair_orders o where o.id=target_repair_order_id and o.organization_id=org_id;
  if branch is null or not erp.has_permission('repairs.view',branch) then raise exception using errcode='insufficient_privilege',message='repairs.view permission is required'; end if;
  return query select m.id,m.object_path,m.mime_type,m.byte_size,m.client_filename,m.recorded_at from erp.repair_private_media m
  where m.repair_order_id=target_repair_order_id and m.organization_id=org_id and m.branch_id=branch order by m.recorded_at;
end; $$;
revoke all on function erp.list_repair_media(uuid) from public,anon,service_role;
grant execute on function erp.list_repair_media(uuid) to authenticated;
