insert into erp.permissions (code, module, name, is_sensitive)
values
  ('quotes.view', 'quotes', 'Ver presupuestos', false),
  ('quotes.manage', 'quotes', 'Gestionar presupuestos', false)
on conflict (code) do nothing;

insert into erp.role_permissions (organization_id, role_id, permission_id)
select r.organization_id, r.id, p.id
from erp.roles r cross join erp.permissions p
where (r.code in ('owner', 'admin', 'administrator', 'technician') and p.code in ('quotes.view', 'quotes.manage'))
   or (r.code = 'sales' and p.code = 'quotes.view')
on conflict (role_id, permission_id) do nothing;

-- No se modifican asignaciones existentes: si el dueño activó o desactivó un permiso, se respeta.

create or replace function erp.get_quote_exchange_snapshot(target_repair_order_id uuid, quote_currency text)
returns uuid
language plpgsql
security definer
set search_path = erp, public
as $$
declare
  org_id uuid := erp.current_organization_id();
  order_branch uuid;
  snapshot_id uuid;
begin
  select repair.branch_id into order_branch
  from erp.repair_orders repair
  where repair.id = target_repair_order_id and repair.organization_id = org_id;

  if order_branch is null or not erp.has_permission('quotes.manage', order_branch) then
    raise exception using errcode = 'insufficient_privilege', message = 'quotes.manage permission is required';
  end if;

  select snapshot.id into snapshot_id
  from erp.exchange_rate_snapshots snapshot
  where snapshot.organization_id = org_id
    and snapshot.quote_currency = upper(btrim(get_quote_exchange_snapshot.quote_currency))
  order by snapshot.quoted_at desc, snapshot.id desc
  limit 1;
  return snapshot_id;
end;
$$;

revoke execute on function erp.get_quote_exchange_snapshot(uuid, text) from public, anon, service_role;
grant execute on function erp.get_quote_exchange_snapshot(uuid, text) to authenticated;
