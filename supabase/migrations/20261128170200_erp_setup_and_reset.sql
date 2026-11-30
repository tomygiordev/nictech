-- Etapa 7 C: importación inicial idempotente y reset exclusivo de la organización.
-- Las listas cubren el schema ERP; los esquemas public, auth y storage quedan fuera del reset.
-- Se preservan canarios, backups de cutover y límites/intentos del seguimiento público (son globales o de seguridad).
-- Se preservan credenciales criptográficas, parámetros de integraciones, promociones (no sus asignaciones) y contadores.

-- reset:keep accounting_account_roles, accounting_periods, audit_events, branches, brands, cash_registers,
-- reset:keep catalog_code_counters, catalog_recode_capabilities, chart_of_accounts, colors, commercial_quote_counters,
-- reset:keep communication_automation_rules, configuration_values, cutover_function_backups, data_reset_authorizations,
-- reset:keep document_counters, document_template_versions, document_templates, exchange_rates, fiscal_counters,
-- reset:keep fiscal_points, legacy_write_canary_events, locations, message_template_versions, message_templates,
-- reset:keep organization_currencies, organizations, payment_method_installment_plans, payment_methods,
-- reset:keep pc_compatibility_rule_set_versions, pc_compatibility_rule_sets, pc_compatibility_rules,
-- reset:keep pc_compatibility_spec_versions, pc_compatibility_specs, pc_test_template_versions, pc_test_templates,
-- reset:keep permissions, price_lists, product_categories, product_models, product_type_attributes, product_types,
-- reset:keep profile_permission_overrides, profile_roles, profiles, promotions, repair_credential_keys,
-- reset:keep repair_number_counters, repair_status_transitions, repair_statuses, repair_test_template_versions,
-- reset:keep repair_test_templates, repair_tracking_attempts, repair_tracking_rate_config, role_permissions, roles,
-- reset:keep storefront_catalog_sync, storefront_cutover_groups, storefront_stock_capture, storefront_stock_projection,
-- reset:keep system_settings, units_of_measure, web_publication_settings, exchange_rate_snapshots
-- reset:keep data_reset_challenges, external_payment_tombstones, reset_web_products
-- reset:delete account_reconciliations, accounting_source_events, cash_close_counts, cash_movements, commercial_quote_events,
-- reset:delete commercial_quote_lines, communication_attachments, communication_automation_executions,
-- reset:delete communication_consents, communication_message_events, conversation_assignments, customer_account_entries,
-- reset:delete customer_private_details, direct_purchase_commands, document_events, equipment_ownership_events,
-- reset:delete financing_account_entries, fiscal_events, integration_attempts, integration_dead_letters,
-- reset:delete integration_retry_claims, inventory_cost_balances, inventory_count_lines, journal_entry_lines,
-- reset:delete online_order_refunds, pc_build_atomic_commands, pc_build_reservations, pc_build_state_events,
-- reset:delete pc_compatibility_results, pc_component_lineage, pc_test_results, pos_v2_zero_accounting_outcomes,
-- reset:delete price_change_preview_lines, product_compatible_models, product_cost_components, product_identifiers,
-- reset:delete product_media, promotion_targets, provider_webhook_events, purchase_approval_events,
-- reset:delete purchase_expense_allocations, receivable_payment_allocations, repair_assignment_events, repair_commands,
-- reset:delete repair_credentials, repair_due_date_events, repair_label_events, repair_labor_facts, repair_notes,
-- reset:delete repair_part_events, repair_private_media, repair_quote_lines, repair_quote_response_events,
-- reset:delete repair_state_events, repair_test_results, repair_tracking_tokens, repair_warranty_claims,
-- reset:delete sale_delivery_fact_lines, sale_discount_authorizations, sale_shipping_records, serialized_acquisition_costs,
-- reset:delete setup_import_claims, stage7_commands, stage8_commands, stock_balances, stock_cost_movements,
-- reset:delete stock_reservations, web_checkout_reservations, storefront_payment_syncs, supplier_account_entries,
-- reset:delete trade_in_evaluation_reviews,
-- reset:delete trade_in_imei_results, trade_in_provenance_declarations, trade_in_provenance_evidence,
-- reset:delete trade_in_provenance_reviews, trade_in_refurbishments, trade_in_releases, trade_in_sale_payment_events,
-- reset:delete web_order_events, web_order_fulfillments, web_order_lines, web_provider_payments, cash_closures,
-- reset:delete cash_session_opening_counts, commercial_quotes, communication_messages, customer_receivables,
-- reset:delete financing_installments, fiscal_requests, integration_retry_requests, inventory_cost_entries, inventory_counts,
-- reset:delete payments, pc_build_completions, pc_build_components, pc_compatibility_runs, pc_test_runs, price_entries,
-- reset:delete purchase_receipt_expenses, receivable_payments, repair_media_upload_tokens, repair_quote_response_tokens,
-- reset:delete repair_test_runs, repair_warranties, sale_delivery_facts, sale_lines, sale_state_events, stock_movements,
-- reset:delete supplier_payment_reversals, trade_in_evaluations, trade_in_imei_requests, web_payment_events, conversations,
-- reset:delete documents, financing_contracts, integration_outbox, pc_build_revisions, price_change_applications,
-- reset:delete purchase_receipt_lines, repair_deliveries, repair_quotes, sales, stock_document_lines, supplier_payments,
-- reset:delete trade_ins, web_orders, cash_sessions, inventory_units, journal_entries, pc_build_projects,
-- reset:delete price_change_previews, purchase_order_lines, repair_orders, stock_reservation_batches, supplier_payables,
-- reset:delete customer_equipment, customers, product_variants, purchase_receipts, products, purchase_orders,
-- reset:delete stock_documents, suppliers

create table if not exists erp.data_reset_authorizations (
  txid bigint primary key,
  organization_id uuid not null,
  created_at timestamptz default now()
);

alter table erp.data_reset_authorizations enable row level security;
revoke all on erp.data_reset_authorizations from public, anon, authenticated, service_role;

create or replace function erp.is_data_reset_in_progress(p_organization_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
  select exists (
    select 1 from erp.data_reset_authorizations
    where txid = txid_current() and organization_id = p_organization_id
  )
$$;
revoke all on function erp.is_data_reset_in_progress(uuid) from public, anon, authenticated, service_role;

create table if not exists erp.setup_import_claims (
  organization_id uuid not null references erp.organizations(id) on delete restrict,
  kind text not null check (kind in ('clientes', 'productos')),
  operation_key text not null check (operation_key ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (organization_id, kind, operation_key)
);
alter table erp.setup_import_claims enable row level security;
revoke all on erp.setup_import_claims from public, anon, authenticated, service_role;

create or replace function erp.import_setup_row(p_organization_id uuid, p_kind text, p_operation_key text, p_payload jsonb)
returns boolean
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_existing_customer boolean;
begin
  if p_kind is null or p_kind not in ('clientes', 'productos')
     or p_operation_key is null or p_operation_key !~ '^[0-9a-f]{64}$'
     or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'Fila de importación inválida' using errcode = '22023';
  end if;
  if auth.uid() is null or v_org is null or p_organization_id is distinct from v_org or not erp.has_permission('system.manage')
     or not erp.has_permission(case when p_kind = 'clientes' then 'customers.manage' else 'catalog.manage' end) then
    raise exception 'No tenés permiso para importar en esta organización' using errcode = '42501';
  end if;
  insert into erp.setup_import_claims(organization_id, kind, operation_key)
  values (v_org, p_kind, p_operation_key)
  on conflict do nothing;
  if not found then return false; end if;

  if p_kind = 'clientes' then
    if nullif(p_payload->>'dni', '') is not null then
      if not erp.has_permission('customers.view_sensitive') then
        raise exception 'No tenés permiso para cargar DNI' using errcode = '42501';
      end if;
      select exists (
        select 1 from erp.customer_private_details
        where organization_id = v_org and regexp_replace(coalesce(identity_document, ''), '[^0-9]', '', 'g') = p_payload->>'dni'
      ) into v_existing_customer;
      if v_existing_customer then return false; end if;
    end if;
    perform erp.create_customer_with_birth_date(
      new_kind => 'person',
      new_display_name => p_payload->>'nombre',
      new_email => nullif(p_payload->>'email', ''),
      new_phone => nullif(p_payload->>'telefono', ''),
      new_identity_document => nullif(p_payload->>'dni', '')
    );
  else
    perform erp.save_catalog_product_sheet(jsonb_strip_nulls(jsonb_build_object(
      'internal_name', p_payload->'internal_name', 'sheet_template', p_payload->'sheet_template',
      'product_type_id', p_payload->'product_type_id', 'type_attributes', p_payload->'type_attributes',
      'brand_id', p_payload->'brand_id', 'category_id', p_payload->'category_id', 'model_id', p_payload->'model_id',
      'compatible_model_ids', p_payload->'compatible_model_ids', 'direct_cost', p_payload->'direct_cost',
      'base_sale_price', p_payload->'base_sale_price'
    )));
  end if;
  return true;
end;
$$;
revoke all on function erp.import_setup_row(uuid, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function erp.import_setup_row(uuid, text, text, jsonb) to authenticated;

insert into erp.permissions (code, module, name, description, is_sensitive)
values ('system.reset_data', 'system', 'Borrar datos operativos',
  'Eliminar los datos operativos de la organización. Exclusivo del responsable (owner).', true)
on conflict (code) do nothing;

insert into erp.role_permissions (organization_id, role_id, permission_id)
select r.organization_id, r.id, p.id
from erp.roles r cross join erp.permissions p
where r.code = 'owner' and r.is_system and p.code = 'system.reset_data'
on conflict (role_id, permission_id) do nothing;

create or replace function erp.provision_reset_owner_permission()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
begin
  if new.code = 'owner' and new.is_system then
    insert into erp.role_permissions (organization_id, role_id, permission_id)
    select new.organization_id, new.id, p.id from erp.permissions p where p.code = 'system.reset_data'
    on conflict (role_id, permission_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function erp.provision_reset_owner_permission() from public, anon, authenticated, service_role;
drop trigger if exists provision_reset_owner_permission on erp.roles;
create trigger provision_reset_owner_permission
after insert or update of code, is_system on erp.roles
for each row execute function erp.provision_reset_owner_permission();

create or replace function erp.protect_reset_permission_assignment()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
begin
  if not exists (select 1 from erp.permissions where id = new.permission_id and code = 'system.reset_data') then
    return new;
  end if;
  if tg_table_name = 'profile_permission_overrides' then
    if new.effect = 'allow' then
      raise exception 'El permiso de borrado no se puede asignar a un usuario' using errcode = '42501';
    end if;
  elsif not exists (
    select 1 from erp.roles
    where id = new.role_id and organization_id = new.organization_id and code = 'owner' and is_system
  ) then
    raise exception 'El permiso de borrado solo se puede asignar al responsable' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function erp.protect_reset_permission_assignment() from public, anon, authenticated, service_role;
drop trigger if exists protect_reset_role_permission on erp.role_permissions;
create trigger protect_reset_role_permission before insert or update on erp.role_permissions
for each row execute function erp.protect_reset_permission_assignment();
drop trigger if exists protect_reset_permission_override on erp.profile_permission_overrides;
create trigger protect_reset_permission_override before insert or update on erp.profile_permission_overrides
for each row execute function erp.protect_reset_permission_assignment();

create or replace function erp.protect_reset_owner_identity()
returns trigger
language plpgsql
set search_path = pg_catalog, erp, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if (old.code = 'owner' or new.code = 'owner')
       and (old.code, old.is_system, old.organization_id) is distinct from (new.code, new.is_system, new.organization_id) then
      raise exception 'La identidad del rol owner no se puede cambiar' using errcode = '42501';
    end if;
  elsif new.code = 'owner' and auth.uid() is not null then
    raise exception 'El rol owner se aprovisiona fuera del ERP' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function erp.protect_reset_owner_identity() from public, anon, authenticated, service_role;
drop trigger if exists protect_reset_owner_identity on erp.roles;
create trigger protect_reset_owner_identity before insert or update on erp.roles
for each row execute function erp.protect_reset_owner_identity();

-- Los triggers invoker conservan su contexto original. Solo quien pueda ejecutar el helper
-- (revocado a las API roles) llega a comprobar la autorización privada. UPDATE y TRUNCATE no tienen bypass.

create or replace function erp.guard_journal_line_integrity()
returns trigger
language plpgsql
security definer
set search_path = erp, pg_catalog, pg_temp
as $$
declare
  v_parent_contract text;
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    raise exception using
      errcode = 'integrity_constraint_violation',
      message = 'journal entry lines are immutable and cannot be updated';
  end if;

  select entry.accounting_contract into v_parent_contract
  from erp.journal_entries entry
  where entry.id = new.journal_entry_id
    and entry.organization_id = new.organization_id;

  if v_parent_contract is null then
    raise exception using
      errcode = 'foreign_key_violation',
      message = 'parent journal entry not found for journal line';
  end if;

  if v_parent_contract = 'legacy_v1' then
    if new.debit <> round(new.debit, 2) or new.credit <> round(new.credit, 2) then
      raise exception using
        errcode = 'check_violation',
        message = 'legacy_v1 journal lines cannot exceed 2 decimal places';
    end if;

    if new.debit >= 10000000000000000::numeric or new.credit >= 10000000000000000::numeric then
      raise exception using
        errcode = 'check_violation',
        message = 'legacy_v1 journal lines cannot exceed 16 integer digits';
    end if;
  elsif v_parent_contract = 'pos_gross_v2_exact4' then
    if new.debit <> round(new.debit, 4) or new.credit <> round(new.credit, 4) then
      raise exception using
        errcode = 'check_violation',
        message = 'pos_gross_v2_exact4 journal lines cannot exceed 4 decimal places';
    end if;

    if new.debit >= 10000000000000000::numeric or new.credit >= 10000000000000000::numeric then
      raise exception using
        errcode = 'check_violation',
        message = 'pos_gross_v2_exact4 journal lines cannot exceed 16 integer digits';
    end if;
  end if;

  return new;
end;
$$;

create or replace function erp.prevent_delete()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress((to_jsonb(old)->>'organization_id')::uuid) then
      return old;
    end if;
  end if;
  raise exception using
    errcode = 'integrity_constraint_violation',
    message = format('%I.%I records must be deactivated or reversed, not deleted', tg_table_schema, tg_table_name);
end;
$$;

create or replace function erp.prevent_fact_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  raise exception using errcode = 'integrity_constraint_violation',
    message = format('%I.%I facts are append-only', tg_table_schema, tg_table_name);
end;
$$;

create or replace function erp.prevent_finance_delete()
returns trigger
language plpgsql
set search_path = erp, pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  raise exception using errcode = 'integrity_constraint_violation',
    message = format('%I records are append-only; use a reversal', tg_table_name);
end;
$$;

create or replace function erp.protect_media_token_lifecycle()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op='UPDATE' and current_setting('erp.allow_media_token_revocation',true)='on'
    and old.revoked_at is null and new.revoked_at is not null
    and (to_jsonb(new)-'revoked_at')=(to_jsonb(old)-'revoked_at') then return new; end if;
  raise exception using errcode='integrity_constraint_violation',message='media token lifecycle is append-only';
end; $$;

create or replace function erp.protect_pc_compatibility_run()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op='UPDATE' and current_setting('erp.allow_pc_run_completion',true)='on' and old.outcome='pass'
     and (to_jsonb(new)-'outcome')=(to_jsonb(old)-'outcome') then
    return new;
  end if;
  raise exception using errcode='integrity_constraint_violation',message='PC compatibility runs are immutable';
end;
$$;

create or replace function erp.protect_pos_v2_zero_outcomes_append_only()
returns trigger
language plpgsql
security definer
set search_path = erp, pg_catalog, pg_temp
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  raise exception using
    errcode = 'integrity_constraint_violation',
    message = 'pos_v2_zero_accounting_outcomes is append-only: updates, deletes, and truncates are prohibited';
end;
$$;

create or replace function erp.protect_purchase_receipt()
returns trigger
language plpgsql
security definer
set search_path = erp, pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op = 'UPDATE'
    and old.stock_document_id is null
    and new.stock_document_id is not null
    and (to_jsonb(new) - 'stock_document_id') = (to_jsonb(old) - 'stock_document_id')
    and exists (
      select 1 from erp.stock_documents d
      where d.id = new.stock_document_id and d.organization_id = new.organization_id
        and d.branch_id = new.branch_id and d.kind = 'receipt'
        and d.source_type = 'purchase_receipt' and d.source_id = new.id
    ) then
    return new;
  end if;
  raise exception using errcode = 'integrity_constraint_violation',
    message = 'erp.purchase_receipts facts are append-only';
end;
$$;

create or replace function erp.protect_quote_header()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op='UPDATE' and current_setting('erp.allow_quote_issue',true)='on' and old.issued_at is null
     and new.issued_at is not null and new.expires_at is not null
     and (to_jsonb(new)-'issued_at'-'expires_at')=(to_jsonb(old)-'issued_at'-'expires_at') then
    return new;
  end if;
  raise exception using errcode='integrity_constraint_violation',message='repair quotes are immutable';
end; $$;

create or replace function erp.protect_repair_command()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op = 'UPDATE' and current_setting('erp.allow_repair_command_completion', true) = 'on'
    and old.result_id is null and new.result_id is not null
    and (to_jsonb(new) - 'result_id') = (to_jsonb(old) - 'result_id') then return new;
  end if;
  raise exception using errcode = 'integrity_constraint_violation', message = 'repair commands are immutable';
end;
$$;

create or replace function erp.protect_sale_header()
returns trigger
language plpgsql
security definer
set search_path = erp, pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op = 'UPDATE'
    and current_setting('erp.allow_sale_stock_link', true) = 'on'
    and old.stock_document_id is null and new.stock_document_id is not null
    and (to_jsonb(new) - 'stock_document_id') = (to_jsonb(old) - 'stock_document_id')
    and exists (
      select 1 from erp.stock_documents document
      where document.id = new.stock_document_id and document.organization_id = new.organization_id
        and document.branch_id = new.branch_id
        and (
          (document.kind = 'sale' and document.source_type = 'sale' and document.source_id = new.id)
          or (document.kind = 'reservation_fulfillment' and document.source_type = 'stock_reservation')
        )
    ) then return new;
  end if;
  raise exception using errcode = 'integrity_constraint_violation', message = 'erp.sales facts are append-only';
end;
$$;

create or replace function erp.protect_stage7_command()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op='UPDATE' and current_setting('erp.allow_stage7_command_completion',true)='on' and old.result_id is null
     and new.result_id is not null and (to_jsonb(new)-'result_id')=(to_jsonb(old)-'result_id') then
    return new;
  end if;
  raise exception using errcode='integrity_constraint_violation',message='stage 7 commands are immutable';
end;
$$;

create or replace function erp.protect_stage8_command()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op='UPDATE' and current_setting('erp.allow_stage8_command_completion',true)='on' and old.result_id is null
     and new.result_id is not null and (to_jsonb(new)-'result_id')=(to_jsonb(old)-'result_id') then
    return new;
  end if;
  raise exception using errcode='integrity_constraint_violation',message='stage 8 commands are immutable';
end;
$$;

create or replace function erp.protect_stage8_fact()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  raise exception using errcode='integrity_constraint_violation',message='stage 8 facts are append-only';
end;
$$;

create or replace function erp.protect_stock_document()
returns trigger
language plpgsql
set search_path = erp, pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op = 'UPDATE'
    and current_setting('erp.allow_stock_document_link', true) = 'on'
    and old.status = 'posted'
    and old.reversed_document_id is null
    and new.status = 'reversed'
    and new.reversed_document_id is not null
    and (to_jsonb(new) - array['status', 'reversed_document_id'])
      = (to_jsonb(old) - array['status', 'reversed_document_id']) then
    return new;
  end if;
  raise exception using errcode = 'integrity_constraint_violation',
    message = 'erp.stock_documents records are append-only and can only be linked by the reversal command';
end;
$$;

create or replace function erp.protect_stock_document_line()
returns trigger
language plpgsql
set search_path = erp, pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op = 'UPDATE'
    and current_setting('erp.allow_stock_line_state_restore', true) = 'on'
    and old.inventory_unit_id is not null
    and new.unit_status_after is not null
    and (to_jsonb(new) - 'unit_status_after') = (to_jsonb(old) - 'unit_status_after') then
    return new;
  end if;
  raise exception using errcode = 'integrity_constraint_violation',
    message = 'erp.stock_document_lines records are append-only';
end;
$$;

create or replace function erp.protect_token_lifecycle()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op='UPDATE' and (to_jsonb(new)-'used_at'-'revoked_at')=(to_jsonb(old)-'used_at'-'revoked_at')
     and old.used_at is null and old.revoked_at is null and num_nonnulls(new.used_at,new.revoked_at)=1 then
    return new;
  end if;
  raise exception using errcode='integrity_constraint_violation',message='token lifecycle is append-only';
end; $$;

create or replace function erp.protect_tracking_token_lifecycle()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op='UPDATE' and current_setting('erp.allow_tracking_token_revocation',true)='on'
    and old.revoked_at is null and new.revoked_at is not null
    and (to_jsonb(new)-'revoked_at')=(to_jsonb(old)-'revoked_at') then return new; end if;
  raise exception using errcode='integrity_constraint_violation',message='tracking token lifecycle is append-only';
end; $$;

create or replace function erp.protect_web_order_header()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op = 'UPDATE'
    and current_setting('erp.allow_web_reservation_link', true) = 'on'
    and old.reservation_batch_id is null and new.reservation_batch_id is not null
    and (to_jsonb(new) - 'reservation_batch_id') = (to_jsonb(old) - 'reservation_batch_id')
    and exists (
      select 1 from erp.stock_reservation_batches batch
      where batch.id = new.reservation_batch_id
        and batch.organization_id = new.organization_id
        and batch.branch_id = new.branch_id
        and batch.source_type = 'online_order'
        and batch.source_id = new.id
    ) then
    return new;
  end if;
  raise exception using errcode = 'integrity_constraint_violation', message = 'erp.web_orders facts are append-only';
end;
$$;

create or replace function erp.protect_web_payment_event()
returns trigger
language plpgsql
set search_path = erp, pg_catalog
as $$
begin
  if tg_op = 'DELETE' and has_function_privilege('erp.is_data_reset_in_progress(uuid)', 'EXECUTE') then
    if erp.is_data_reset_in_progress(old.organization_id) then
      return old;
    end if;
  end if;
  if tg_op = 'DELETE' then
    raise exception using errcode = 'integrity_constraint_violation',
      message = 'web payment events are immutable';
  end if;
  if current_setting('erp.allow_web_refund_apply', true) = 'on'
     and old.status = 'refunded'
     and not old.applied and new.applied
     and new.error_message is null
     and (to_jsonb(new) - array['applied', 'error_message'])
       = (to_jsonb(old) - array['applied', 'error_message']) then
    return new;
  end if;
  if to_jsonb(new) <> to_jsonb(old) then
    raise exception using errcode = 'integrity_constraint_violation',
      message = 'web payment events are immutable; use the atomic refund command';
  end if;
  return new;
end;
$$;

create table if not exists erp.data_reset_challenges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  actor_profile_id uuid not null,
  token_hash text not null unique,
  issued_session_id text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz
);
alter table erp.data_reset_challenges enable row level security;
revoke all on erp.data_reset_challenges from public, anon, authenticated, service_role;
create index if not exists data_reset_challenges_expiration_idx
  on erp.data_reset_challenges (organization_id, expires_at);

create or replace function erp.is_system_data_reset_owner(p_org uuid, p_actor uuid)
returns boolean
language sql volatile security definer
set search_path = pg_catalog, erp, pg_temp
as $$
  select p_actor is not null and p_actor = auth.uid() and p_org = erp.current_organization_id()
    and erp.has_permission('system.reset_data', null)
    and exists (
      select 1 from erp.profile_roles pr
      join erp.roles r on r.id = pr.role_id and r.organization_id = pr.organization_id
      where pr.organization_id = p_org and pr.profile_id = p_actor and pr.branch_id is null
        and r.code = 'owner' and r.is_system and r.is_active
        and pr.valid_from <= clock_timestamp() and (pr.valid_until is null or pr.valid_until > clock_timestamp())
    )
$$;
revoke all on function erp.is_system_data_reset_owner(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function erp.issue_data_reset_challenge()
returns text
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_session text := auth.jwt()->>'session_id';
  v_amr jsonb := auth.jwt()->'amr';
  v_epoch numeric := extract(epoch from clock_timestamp());
  v_token text;
begin
  if not coalesce(erp.is_system_data_reset_owner(v_org, v_actor), false) then
    raise exception 'Solo el responsable puede autorizar el borrado' using errcode = '42501';
  end if;
  if v_session is null or v_session !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
     or jsonb_typeof(v_amr) is distinct from 'array' then
    raise exception 'Volvé a verificar la contraseña antes de borrar los datos' using errcode = '42501';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_amr) as methods(method)
    where method->>'method' = 'password' and case when jsonb_typeof(method->'timestamp') = 'number'
      then (method->>'timestamp')::numeric between v_epoch - 60 and v_epoch + 5 else false end
  ) or not exists (
    select 1 from auth.sessions where id = v_session::uuid and user_id = v_actor
  ) then
    raise exception 'Volvé a verificar la contraseña antes de borrar los datos' using errcode = '42501';
  end if;

  delete from erp.data_reset_challenges where organization_id = v_org and expires_at <= clock_timestamp();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into erp.data_reset_challenges (
    organization_id, actor_profile_id, token_hash, issued_session_id, expires_at
  ) values (
    v_org, v_actor, encode(extensions.digest(v_token, 'sha256'), 'hex'),
    v_session, clock_timestamp() + interval '5 minutes'
  );
  return v_token;
end;
$$;
revoke all on function erp.issue_data_reset_challenge() from public, anon, authenticated, service_role;
grant execute on function erp.issue_data_reset_challenge() to authenticated;

create table if not exists erp.external_payment_tombstones (
  organization_id uuid not null,
  provider text not null,
  external_payment_id text not null,
  external_order_id text,
  recorded_at timestamptz not null,
  primary key (organization_id, provider, external_payment_id)
);
alter table erp.external_payment_tombstones enable row level security;
revoke all on erp.external_payment_tombstones from public, anon, authenticated, service_role;

create or replace function erp.has_external_payment_tombstone(p_org uuid, p_provider text, p_payment_id text)
returns boolean
language sql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
  select exists (
    select 1 from erp.external_payment_tombstones
    where organization_id = p_org and provider = p_provider and external_payment_id = p_payment_id
  )
$$;
revoke all on function erp.has_external_payment_tombstone(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function erp.has_external_payment_tombstone(uuid, text, text) to service_role;

alter table erp.web_publication_settings add column if not exists publication_paused boolean not null default false;
alter table erp.web_publication_settings
  add column if not exists integration_payment_method_id uuid,
  add column if not exists integration_location_id uuid;
alter table if exists public.orders
  add column if not exists mercadopago_preference_id text,
  add column if not exists mercadopago_preference_requested_until timestamptz,
  add column if not exists mercadopago_preference_expires_at timestamptz;

-- El escaparate no tiene tenant propio; retener las identidades ERP evita reexponer fichas legacy tras reabrir.
create table if not exists erp.reset_web_products (
  organization_id uuid not null,
  product_id uuid not null,
  primary key (organization_id, product_id)
);
alter table erp.reset_web_products enable row level security;
revoke all on erp.reset_web_products from public, anon, authenticated, service_role;
create index if not exists reset_web_products_product_idx on erp.reset_web_products (product_id);

create or replace function erp.reset_web_publication_status(p_org uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
  select coalesce((select publication_paused from erp.web_publication_settings where organization_id = p_org), false)
$$;
revoke all on function erp.reset_web_publication_status(uuid) from public, anon, authenticated, service_role;

create or replace function public.is_reset_web_product_visible(p_product_id uuid, p_variant_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
  select not exists (
    select 1 from erp.products p
    join erp.web_publication_settings w using (organization_id)
    where p.id = p_product_id and w.publication_paused
  ) and not exists (
    select 1 from erp.reset_web_products r
    where r.product_id = p_product_id and not exists (
      select 1 from erp.products p
      where p.id = p_product_id and p.organization_id = r.organization_id
        and p.is_active and p.publish_on_web and p.allow_online_sale and p.can_sell and p.web_status = 'published'
        and (p_variant_id is null or exists (
          select 1 from erp.product_variants v
          where v.id = p_variant_id and v.organization_id = p.organization_id and v.product_id = p.id and v.is_active
        ))
    )
  )
$$;
revoke all on function public.is_reset_web_product_visible(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.is_reset_web_product_visible(uuid, uuid) to anon, authenticated;

do $$
begin
  if to_regclass('public.products') is not null then
    drop policy if exists reset_publication_visibility on public.products;
    create policy reset_publication_visibility on public.products as restrictive for select to anon, authenticated
    using (public.is_reset_web_product_visible(id, null));
  end if;
  if to_regclass('public.product_variants') is not null then
    drop policy if exists reset_publication_visibility on public.product_variants;
    create policy reset_publication_visibility on public.product_variants as restrictive for select to anon, authenticated
    using (public.is_reset_web_product_visible(product_id, id));
  end if;
end;
$$;

create or replace function erp.get_reset_web_publication_paused()
returns boolean
language plpgsql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
begin
  if not coalesce(erp.is_system_data_reset_owner(v_org, auth.uid()), false) then
    raise exception 'Solo el responsable puede consultar esta pausa' using errcode = '42501';
  end if;
  return erp.reset_web_publication_status(v_org);
end;
$$;
revoke all on function erp.get_reset_web_publication_paused() from public, anon, authenticated, service_role;
grant execute on function erp.get_reset_web_publication_paused() to authenticated;

create or replace function erp.ensure_storefront_projection(p_org uuid)
returns void
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_product uuid;
begin
  -- La tienda pública es compartida y admite la misma organización que activate_storefront_bridge.
  if p_org is distinct from '10000000-0000-0000-0000-000000000001'::uuid then
    raise exception 'Esta organización no está vinculada a la tienda online' using errcode = '55000';
  end if;
  insert into erp.web_publication_settings (organization_id, storefront_projection_enabled)
  values (p_org, true)
  on conflict (organization_id) do update set storefront_projection_enabled = true;

  for v_product in
    select id from erp.products where organization_id = p_org and item_kind = 'product'
      and is_active and publish_on_web and allow_online_sale and can_sell and web_status = 'published'
    order by id
  loop
    perform erp.project_catalog_sheet(p_org, v_product);
    perform erp.project_storefront_variant_prices(p_org, v_product);
  end loop;
end;
$$;
revoke all on function erp.ensure_storefront_projection(uuid) from public, anon, authenticated, service_role;

create or replace function erp.resume_reset_web_publication()
returns void
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_location uuid;
  v_location_name text;
begin
  if not coalesce(erp.is_system_data_reset_owner(v_org, v_actor), false) then
    raise exception 'Solo el responsable puede reactivar la publicación' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.reset:' || v_org::text, 0));
  if not erp.reset_web_publication_status(v_org) then
    return;
  end if;
  if to_regclass('public.products') is null or to_regclass('public.product_variants') is null then
    raise exception 'La proyección de la tienda no está disponible' using errcode = '55000';
  end if;
  select l.id, l.name into v_location, v_location_name
  from erp.web_publication_settings w
  join erp.locations l on l.id = w.integration_location_id and l.organization_id = w.organization_id
  where w.organization_id = v_org;
  -- Si el depósito de la integración nunca se registró (no hubo checkout antes de la pausa), se usa el único depósito
  -- activo que aporta stock web. Con más de uno no se adivina: el mensaje de abajo pide resolverlo.
  if v_location is null then
    select l.id, l.name into v_location, v_location_name
    from erp.locations l
    where l.organization_id = v_org and l.is_active and l.contributes_to_web_stock
      and (select count(*) from erp.locations x
           where x.organization_id = v_org and x.is_active and x.contributes_to_web_stock) = 1;
    if v_location is not null then
      insert into erp.web_publication_settings as w (organization_id, integration_location_id)
      values (v_org, v_location)
      on conflict (organization_id) do update
        set integration_location_id = excluded.integration_location_id
        where w.integration_location_id is null;
    end if;
  end if;
  perform erp.ensure_storefront_projection(v_org);

  update erp.web_publication_settings
  set publication_paused = false, updated_at = now(), updated_by = v_actor
  where organization_id = v_org and publication_paused;
  if not exists (
    select 1
    from erp.stock_balances b
    join erp.locations l on l.id = b.location_id and l.organization_id = b.organization_id
    join erp.products p on p.id = b.product_id and p.organization_id = b.organization_id
    join public.storefront_product_display d on d.product_id = p.id
    join public.products w on w.id = p.id and w.is_active
    where b.organization_id = v_org and b.location_id = v_location
      and l.is_active and l.contributes_to_web_stock and b.quantity_on_hand - b.quantity_reserved >= 1
      and d.is_purchasable and p.inventory_tracking = 'quantity'
      and (
        (b.variant_id is null and w.price > 0 and not exists (
          select 1 from public.product_variants v where v.product_id = p.id
        )) or exists (
          select 1 from public.storefront_variant_display v
          join public.product_variants wv on wv.id = v.variant_id and wv.product_id = p.id and wv.is_active
          where v.variant_id = b.variant_id and v.product_id = p.id and v.price > 0
        )
      )
  ) then
    if v_location is null then
      raise exception 'Dejá un solo depósito publicando stock web (el de la tienda online) antes de reactivar'
        using errcode = '55000';
    end if;
    raise exception 'Cargá stock en el depósito de la tienda online (%) antes de reactivar',
      v_location_name using errcode = '55000';
  end if;
  insert into erp.audit_events (organization_id, actor_user_id, schema_name, table_name, record_id, action, metadata)
  values (v_org, v_actor, 'erp', 'web_publication_settings', v_org::text, 'update',
    jsonb_build_object('event', 'reset.publication_resumed'));
end;
$$;
revoke all on function erp.resume_reset_web_publication() from public, anon, authenticated, service_role;
grant execute on function erp.resume_reset_web_publication() to authenticated;

-- El checkout llama esta entrada con service_role, que no está sujeto a las políticas públicas de lectura.
create or replace function erp.resolve_catalog_effective_price_internal(
  p_organization_id uuid, p_product_id uuid, p_variant_id uuid default null, p_at timestamptz default now()
)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_channel text := case when auth.role() = 'service_role' then 'web' else 'pos' end;
begin
  if v_channel = 'web' and erp.reset_web_publication_status(p_organization_id) then
    raise exception 'La tienda está temporalmente pausada' using errcode = '55000';
  end if;
  return erp.resolve_catalog_price_for_channel(p_organization_id, p_product_id, p_variant_id, p_at, v_channel);
end;
$$;
revoke all on function erp.resolve_catalog_effective_price_internal(uuid, uuid, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function erp.resolve_catalog_effective_price_internal(uuid, uuid, uuid, timestamptz) to service_role;

-- El webhook comparte el lock antes de tomar locks de venta o stock, no a mitad de la operación.
do $$
begin
  if to_regprocedure(
    'erp.process_mercadopago_payment_before_reset_guard(' ||
    'uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,numeric,text,text,jsonb,jsonb,timestamptz,jsonb)'
  ) is null then
    alter function erp.process_mercadopago_payment(
      uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, numeric, text, text, jsonb, jsonb, timestamptz, jsonb
    ) rename to process_mercadopago_payment_before_reset_guard;
  end if;
end;
$$;
revoke all on function erp.process_mercadopago_payment_before_reset_guard(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, numeric, text, text, jsonb, jsonb, timestamptz, jsonb
) from public, anon, authenticated, service_role;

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
  if not exists (
    select 1 from erp.storefront_payment_syncs s where s.organization_id = p_organization_id
      and s.provider = 'mercadopago' and s.provider_payment_id = btrim(p_provider_payment_id)
  ) and not erp.check_web_payment_preconditions(
    p_organization_id, p_branch_id, p_location_id, p_payment_method_id, p_exchange_snapshot_id, p_items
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

-- Compartir el lock de la organización con las escrituras que pueden invalidar las precondiciones de caja/cobro.
create or replace function erp.guard_reset_operational_insert()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.reset:' || new.organization_id::text, 0));
  if tg_table_name in ('web_orders', 'web_payment_events') and erp.reset_web_publication_status(new.organization_id) then
    raise exception 'La tienda está temporalmente pausada' using errcode = '55000';
  end if;
  if tg_table_name = 'web_payment_events' then
    if erp.has_external_payment_tombstone(new.organization_id, lower(btrim(new.provider)), new.provider_payment_id) then
      raise exception 'El pago externo ya fue procesado antes del borrado' using errcode = '23505';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function erp.guard_reset_operational_insert() from public, anon, authenticated, service_role;
drop trigger if exists reset_serialize_cash_opening on erp.cash_sessions;
create trigger reset_serialize_cash_opening before insert on erp.cash_sessions
for each row execute function erp.guard_reset_operational_insert();
drop trigger if exists reset_serialize_web_orders on erp.web_orders;
create trigger reset_serialize_web_orders before insert on erp.web_orders
for each row execute function erp.guard_reset_operational_insert();
drop trigger if exists reset_serialize_web_payments on erp.web_payment_events;
create trigger reset_serialize_web_payments before insert on erp.web_payment_events
for each row execute function erp.guard_reset_operational_insert();
drop trigger if exists reset_serialize_cutover on erp.storefront_cutover_groups;
create trigger reset_serialize_cutover before insert or update on erp.storefront_cutover_groups
for each row execute function erp.guard_reset_operational_insert();
drop trigger if exists reset_serialize_catalog_bridge on erp.storefront_catalog_sync;
create trigger reset_serialize_catalog_bridge before insert on erp.storefront_catalog_sync
for each row execute function erp.guard_reset_operational_insert();
drop trigger if exists reset_serialize_stock_bridge on erp.storefront_stock_capture;
create trigger reset_serialize_stock_bridge before insert on erp.storefront_stock_capture
for each row execute function erp.guard_reset_operational_insert();

create or replace function erp.reset_storefront_product_ids(p_items jsonb)
returns setof uuid
language sql immutable
set search_path = pg_catalog, pg_temp
as $$
  select case when ids.product_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then ids.product_id::uuid end
  from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) item
  cross join lateral (select coalesce(nullif(item->>'product_id', ''), split_part(item->>'id', '.', 1))) ids(product_id)
$$;
revoke all on function erp.reset_storefront_product_ids(jsonb) from public, anon, authenticated, service_role;

create or replace function erp.reset_storefront_order_organizations(p_items jsonb)
returns setof uuid
language sql stable
set search_path = pg_catalog, erp, pg_temp
as $$
  with items as (select erp.reset_storefront_product_ids(p_items) as product_id), mapped as (
    select p.organization_id from erp.products p join items on items.product_id = p.id
    union
    select r.organization_id from erp.reset_web_products r join items on items.product_id = r.product_id
  )
  select organization_id from mapped
  union all
  -- La tienda legacy no tiene tenant propio. Un histórico sin mapeo no se puede descartar por eso.
  select '10000000-0000-0000-0000-000000000001'::uuid where not exists (select 1 from mapped)
$$;
revoke all on function erp.reset_storefront_order_organizations(jsonb) from public, anon, authenticated, service_role;

create or replace function erp.guard_reset_storefront_checkout()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid;
begin
  if new.status::text not in ('pending', 'in_process', 'in_mediation', 'authorized') then return new; end if;
  for v_org in
    select org.id from erp.reset_storefront_order_organizations(new.items::jsonb) org(id) order by org.id
  loop
    perform pg_advisory_xact_lock_shared(hashtextextended('erp.reset:' || v_org::text, 0));
    if erp.reset_web_publication_status(v_org) then
      raise exception 'La tienda está temporalmente pausada' using errcode = '55000';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function erp.guard_reset_storefront_checkout() from public, anon, authenticated, service_role;
do $$
begin
  if to_regclass('public.orders') is not null then
    drop trigger if exists reset_serialize_storefront_checkout on public.orders;
    create trigger reset_serialize_storefront_checkout
    before insert or update of status, items, mercadopago_preference_id, mercadopago_preference_expires_at on public.orders
    for each row execute function erp.guard_reset_storefront_checkout();
  end if;
end;
$$;

create or replace function erp.list_payment_methods_settings()
returns table(id uuid, name text, code text, settlement_kind text, is_active boolean, is_online_integration boolean)
language sql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
  select m.id, m.name, m.code, m.settlement_kind, m.is_active,
    coalesce(m.id = w.integration_payment_method_id, false)
  from erp.payment_methods m
  left join erp.web_publication_settings w on w.organization_id = m.organization_id
  where m.organization_id = erp.current_organization_id()
    and (erp.has_permission('pricing.view') or erp.has_permission('configuration.manage') or erp.has_permission('system.manage'))
  order by m.name, m.code
$$;
revoke all on function erp.list_payment_methods_settings() from public, anon, authenticated, service_role;
grant execute on function erp.list_payment_methods_settings() to authenticated;

create or replace function erp.create_payment_method_setting(p_code text, p_name text, p_kind text)
returns uuid
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_id uuid;
  v_code text := upper(btrim(p_code));
  v_name text := btrim(p_name);
begin
  if auth.uid() is null or v_org is null
     or not (erp.has_permission('configuration.manage') or erp.has_permission('system.manage')) then
    raise exception 'No tenés permiso para administrar medios de pago' using errcode = '42501';
  end if;
  if v_code is null or v_code !~ '^[A-Z0-9_-]{1,24}$' or v_name is null or v_name !~ '[^[:space:]]'
     or length(v_name) > 80 or p_kind is null or p_kind not in ('cash', 'card', 'bank', 'wallet', 'credit') then
    raise exception 'Nombre, código o tipo de medio de pago inválido' using errcode = '22023';
  end if;
  insert into erp.payment_methods (organization_id, code, name, settlement_kind, requires_cash_session)
  values (v_org, v_code, v_name, p_kind, p_kind = 'cash') returning id into v_id;
  return v_id;
end;
$$;
revoke all on function erp.create_payment_method_setting(text, text, text) from public, anon, authenticated, service_role;
grant execute on function erp.create_payment_method_setting(text, text, text) to authenticated;

create or replace function erp.set_payment_method_setting_active(p_id uuid, p_active boolean)
returns void
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
begin
  if auth.uid() is null or v_org is null
     or not (erp.has_permission('configuration.manage') or erp.has_permission('system.manage')) then
    raise exception 'No tenés permiso para administrar medios de pago' using errcode = '42501';
  end if;
  if p_active is null or not exists (select 1 from erp.payment_methods where id = p_id and organization_id = v_org) then
    raise exception 'El medio de pago no existe o el estado no es válido' using errcode = '22023';
  end if;
  update erp.payment_methods set is_active = p_active
  where id = p_id and organization_id = v_org and is_active is distinct from p_active;
end;
$$;
revoke all on function erp.set_payment_method_setting_active(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function erp.set_payment_method_setting_active(uuid, boolean) to authenticated;


create or replace function erp.reset_has_legacy_payment_approval(p_order uuid)
returns boolean
language plpgsql stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if to_regclass('public.payment_audit_log') is null then return false; end if;
  return exists (
    select 1 from public.payment_audit_log a where a.order_id = p_order and a.new_status = 'approved'
  );
end;
$$;
revoke all on function erp.reset_has_legacy_payment_approval(uuid) from public, anon, authenticated, service_role;

create or replace function erp.storefront_order_belongs_to(p_org uuid, p_items jsonb)
returns boolean
language sql stable
set search_path = pg_catalog, erp, pg_temp
as $$
  select exists (select 1 from erp.reset_storefront_order_organizations(p_items) org(id) where org.id = p_org)
$$;
revoke all on function erp.storefront_order_belongs_to(uuid, jsonb) from public, anon, authenticated, service_role;

create or replace function erp.reset_has_storefront_payment_evidence(p_org uuid, p_order uuid)
returns boolean
language sql stable
set search_path = pg_catalog, erp, pg_temp
as $$
  select exists (
    select 1 from erp.storefront_payment_syncs s where s.organization_id = p_org and s.storefront_order_id = p_order
  ) or exists (
    select 1 from erp.web_payment_events e where e.organization_id = p_org and e.status = 'approved'
      and e.applied and e.payload->>'external_reference' = p_order::text
  ) or exists (
    select 1 from erp.external_payment_tombstones t where t.organization_id = p_org
      and t.provider = 'mercadopago' and t.external_order_id = p_order::text
  ) or erp.reset_has_legacy_payment_approval(p_order)
$$;
revoke all on function erp.reset_has_storefront_payment_evidence(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function erp.list_reset_pending_storefront_orders()
returns table(id uuid, created_at timestamptz)
language plpgsql stable security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
begin
  if not coalesce(erp.is_system_data_reset_owner(v_org, auth.uid()), false) then
    raise exception 'Solo el responsable puede consultar estos pedidos pendientes' using errcode = '42501';
  end if;
  if to_regclass('public.orders') is null then return; end if;
  return query
    select o.id, o.created_at from public.orders o
    where o.status::text = 'pending' and nullif(btrim(o.payment_id), '') is null and not coalesce(o.stock_decremented, false)
      and (nullif(btrim(o.mercadopago_preference_id), '') is null or o.mercadopago_preference_expires_at is null)
      and erp.storefront_order_belongs_to(v_org, o.items::jsonb)
      and not erp.reset_has_storefront_payment_evidence(v_org, o.id)
    order by o.created_at, o.id;
end;
$$;
revoke all on function erp.list_reset_pending_storefront_orders() from public, anon, authenticated, service_role;
grant execute on function erp.list_reset_pending_storefront_orders() to authenticated;

create or replace function erp.cancel_reset_pending_storefront_order(p_order uuid, p_confirmed boolean)
returns void
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
begin
  if not coalesce(erp.is_system_data_reset_owner(v_org, v_actor), false) then
    raise exception 'Solo el responsable puede cancelar este pedido' using errcode = '42501';
  end if;
  if p_confirmed is distinct from true then
    raise exception 'Confirmá que verificaste el pedido en Mercado Pago' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.reset:' || v_org::text, 0));

  perform 1 from public.orders o
  where o.id = p_order and o.status::text = 'pending' and nullif(btrim(o.payment_id), '') is null
    and not coalesce(o.stock_decremented, false)
    and (nullif(btrim(o.mercadopago_preference_id), '') is null or o.mercadopago_preference_expires_at is null)
    and erp.storefront_order_belongs_to(v_org, o.items::jsonb)
  for update;
  if not found or erp.reset_has_storefront_payment_evidence(v_org, p_order) then
    raise exception 'El pedido ya no se puede cancelar desde este panel. Revisalo en Mercado Pago' using errcode = '55000';
  end if;

  update public.orders set status = 'cancelled', updated_at = now() where id = p_order;
  insert into erp.audit_events (organization_id, actor_user_id, schema_name, table_name, record_id, action, reason, metadata)
  values (v_org, v_actor, 'public', 'orders', p_order::text, 'update',
    'Pedido pendiente cancelado tras verificar en Mercado Pago',
    jsonb_build_object('event', 'storefront.pending_order_cancelled', 'verified_in_mercadopago', true));
end;
$$;
revoke all on function erp.cancel_reset_pending_storefront_order(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function erp.cancel_reset_pending_storefront_order(uuid, boolean) to authenticated;

create or replace function erp.record_cancelled_storefront_payment(p_org uuid, p_order uuid, p_payment text, p_total numeric)
returns boolean
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Se requiere service_role' using errcode = '42501';
  end if;
  if p_org is null or nullif(btrim(p_payment), '') is null or p_total is null or p_total <= 0 then return false; end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.reset:' || p_org::text, 0));
  perform 1 from public.orders o
  where o.id = p_order and o.status::text = 'cancelled' and o.total = p_total
    and erp.storefront_order_belongs_to(p_org, o.items::jsonb)
  for update;
  if not found then return false; end if;

  if not exists (
    select 1 from erp.audit_events a where a.organization_id = p_org and a.record_id = p_order::text and a.table_name = 'orders'
      and a.metadata->>'event' = 'storefront.cancelled_payment_requires_reconciliation'
      and a.metadata->>'payment_id' = btrim(p_payment)
  ) then
    insert into erp.audit_events (organization_id, schema_name, table_name, record_id, action, reason, metadata)
    values (p_org, 'public', 'orders', p_order::text, 'insert', 'Pago aprobado de pedido cancelado: requiere conciliación manual',
      jsonb_build_object('event', 'storefront.cancelled_payment_requires_reconciliation', 'provider', 'mercadopago',
        'payment_id', btrim(p_payment), 'total', p_total, 'currency', 'ARS'));
  end if;
  return true;
end;
$$;
revoke all on function erp.record_cancelled_storefront_payment(uuid, uuid, text, numeric) from public, anon, authenticated, service_role;
grant execute on function erp.record_cancelled_storefront_payment(uuid, uuid, text, numeric) to service_role;

drop function if exists erp.reset_organization_operational_data(text, text);

create or replace function erp.reset_organization_operational_data(
  p_confirmation_phrase text,
  p_operation_reason text,
  p_challenge_token text
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, erp, pg_temp
as $$
declare
  v_org uuid := erp.current_organization_id();
  v_actor uuid := auth.uid();
  v_name text;
  v_reason text := nullif(btrim(p_operation_reason), '');
  v_session text := auth.jwt()->>'session_id';
  v_correlation uuid := gen_random_uuid();
  v_display_result jsonb;
  v_expired_pending uuid[] := '{}';
  v_has_storefront_payments boolean := false;
  v_counts jsonb := '{}'::jsonb;
  v_rows bigint;
  v_index integer;
  v_fk text;
  v_relations regclass[];
  v_plan constant text[][] := array[
    ['account_reconciliations', 'delete from erp.account_reconciliations where organization_id = $1'],
    ['accounting_source_events', 'delete from erp.accounting_source_events where organization_id = $1'],
    ['cash_close_counts', 'delete from erp.cash_close_counts where organization_id = $1'],
    ['cash_movements', 'delete from erp.cash_movements where organization_id = $1'],
    ['commercial_quote_events', 'delete from erp.commercial_quote_events where organization_id = $1'],
    ['commercial_quote_lines', 'delete from erp.commercial_quote_lines where organization_id = $1'],
    ['communication_attachments', 'delete from erp.communication_attachments where organization_id = $1'],
    ['communication_automation_executions', 'delete from erp.communication_automation_executions where organization_id = $1'],
    ['communication_consents', 'delete from erp.communication_consents where organization_id = $1'],
    ['communication_message_events', 'delete from erp.communication_message_events where organization_id = $1'],
    ['conversation_assignments', 'delete from erp.conversation_assignments where organization_id = $1'],
    ['customer_account_entries', 'delete from erp.customer_account_entries where organization_id = $1'],
    ['customer_private_details', 'delete from erp.customer_private_details where organization_id = $1'],
    ['direct_purchase_commands', 'delete from erp.direct_purchase_commands where organization_id = $1'],
    ['document_events', 'delete from erp.document_events where organization_id = $1'],
    ['equipment_ownership_events', 'delete from erp.equipment_ownership_events where organization_id = $1'],
    ['financing_account_entries', 'delete from erp.financing_account_entries where organization_id = $1'],
    ['fiscal_events', 'delete from erp.fiscal_events where organization_id = $1'],
    ['integration_attempts', 'delete from erp.integration_attempts where organization_id = $1'],
    ['integration_dead_letters', 'delete from erp.integration_dead_letters where organization_id = $1'],
    ['integration_retry_claims', 'delete from erp.integration_retry_claims where organization_id = $1'],
    ['inventory_cost_balances', 'delete from erp.inventory_cost_balances where organization_id = $1'],
    ['inventory_count_lines', 'delete from erp.inventory_count_lines where organization_id = $1'],
    ['journal_entry_lines', 'delete from erp.journal_entry_lines where organization_id = $1'],
    ['online_order_refunds', 'delete from erp.online_order_refunds where organization_id = $1'],
    ['pc_build_atomic_commands', 'delete from erp.pc_build_atomic_commands where organization_id = $1'],
    ['pc_build_reservations', 'delete from erp.pc_build_reservations where organization_id = $1'],
    ['pc_build_state_events', 'delete from erp.pc_build_state_events where organization_id = $1'],
    ['pc_compatibility_results', 'delete from erp.pc_compatibility_results where organization_id = $1'],
    ['pc_component_lineage', 'delete from erp.pc_component_lineage where organization_id = $1'],
    ['pc_test_results', 'delete from erp.pc_test_results where organization_id = $1'],
    ['pos_v2_zero_accounting_outcomes', 'delete from erp.pos_v2_zero_accounting_outcomes where organization_id = $1'],
    ['price_change_preview_lines', 'delete from erp.price_change_preview_lines where organization_id = $1'],
    ['product_compatible_models', 'delete from erp.product_compatible_models where organization_id = $1'],
    ['product_cost_components', 'delete from erp.product_cost_components where organization_id = $1'],
    ['product_identifiers', 'delete from erp.product_identifiers where organization_id = $1'],
    ['product_media', 'delete from erp.product_media where organization_id = $1'],
    ['promotion_targets', 'delete from erp.promotion_targets where organization_id = $1'],
    ['provider_webhook_events', 'delete from erp.provider_webhook_events where organization_id = $1'],
    ['purchase_approval_events', 'delete from erp.purchase_approval_events where organization_id = $1'],
    ['purchase_expense_allocations', 'delete from erp.purchase_expense_allocations where organization_id = $1'],
    ['receivable_payment_allocations', 'delete from erp.receivable_payment_allocations where organization_id = $1'],
    ['repair_assignment_events', 'delete from erp.repair_assignment_events where organization_id = $1'],
    ['repair_commands', 'delete from erp.repair_commands where organization_id = $1'],
    ['repair_credentials', 'delete from erp.repair_credentials where organization_id = $1'],
    ['repair_due_date_events', 'delete from erp.repair_due_date_events where organization_id = $1'],
    ['repair_label_events', 'delete from erp.repair_label_events where organization_id = $1'],
    ['repair_labor_facts', 'delete from erp.repair_labor_facts where organization_id = $1'],
    ['repair_notes', 'delete from erp.repair_notes where organization_id = $1'],
    ['repair_part_events', 'delete from erp.repair_part_events where organization_id = $1'],
    ['repair_private_media', 'delete from erp.repair_private_media where organization_id = $1'],
    ['repair_quote_lines', 'delete from erp.repair_quote_lines where organization_id = $1'],
    ['repair_quote_response_events', 'delete from erp.repair_quote_response_events where organization_id = $1'],
    ['repair_state_events', 'delete from erp.repair_state_events where organization_id = $1'],
    ['repair_test_results', 'delete from erp.repair_test_results where organization_id = $1'],
    ['repair_tracking_tokens', 'delete from erp.repair_tracking_tokens where organization_id = $1'],
    ['repair_warranty_claims', 'delete from erp.repair_warranty_claims where organization_id = $1'],
    ['sale_delivery_fact_lines', 'delete from erp.sale_delivery_fact_lines where organization_id = $1'],
    ['sale_discount_authorizations', 'delete from erp.sale_discount_authorizations where organization_id = $1'],
    ['sale_shipping_records', 'delete from erp.sale_shipping_records where organization_id = $1'],
    ['serialized_acquisition_costs', 'delete from erp.serialized_acquisition_costs where organization_id = $1'],
    ['setup_import_claims', 'delete from erp.setup_import_claims where organization_id = $1'],
    ['stage7_commands', 'delete from erp.stage7_commands where organization_id = $1'],
    ['stage8_commands', 'delete from erp.stage8_commands where organization_id = $1'],
    ['stock_balances', 'delete from erp.stock_balances where organization_id = $1'],
    ['stock_cost_movements', 'delete from erp.stock_cost_movements where organization_id = $1'],
    ['stock_reservations', 'delete from erp.stock_reservations where organization_id = $1'],
    ['web_checkout_reservations', 'delete from erp.web_checkout_reservations where organization_id = $1'],
    ['storefront_payment_syncs', 'delete from erp.storefront_payment_syncs where organization_id = $1'],
    ['supplier_account_entries', 'delete from erp.supplier_account_entries where organization_id = $1'],
    ['trade_in_evaluation_reviews', 'delete from erp.trade_in_evaluation_reviews where organization_id = $1'],
    ['trade_in_imei_results', 'delete from erp.trade_in_imei_results where organization_id = $1'],
    ['trade_in_provenance_declarations', 'delete from erp.trade_in_provenance_declarations where organization_id = $1'],
    ['trade_in_provenance_evidence', 'delete from erp.trade_in_provenance_evidence where organization_id = $1'],
    ['trade_in_provenance_reviews', 'delete from erp.trade_in_provenance_reviews where organization_id = $1'],
    ['trade_in_refurbishments', 'delete from erp.trade_in_refurbishments where organization_id = $1'],
    ['trade_in_releases', 'delete from erp.trade_in_releases where organization_id = $1'],
    ['trade_in_sale_payment_events', 'delete from erp.trade_in_sale_payment_events where organization_id = $1'],
    ['web_order_events', 'delete from erp.web_order_events where organization_id = $1'],
    ['web_order_fulfillments', 'delete from erp.web_order_fulfillments where organization_id = $1'],
    ['web_order_lines', 'delete from erp.web_order_lines where organization_id = $1'],
    ['web_provider_payments', 'delete from erp.web_provider_payments where organization_id = $1'],
    ['cash_closures', 'delete from erp.cash_closures where organization_id = $1'],
    ['cash_session_opening_counts', 'delete from erp.cash_session_opening_counts where organization_id = $1'],
    ['commercial_quotes', 'delete from erp.commercial_quotes where organization_id = $1'],
    ['communication_messages', 'delete from erp.communication_messages where organization_id = $1'],
    ['customer_receivables', 'delete from erp.customer_receivables where organization_id = $1'],
    ['financing_installments', 'delete from erp.financing_installments where organization_id = $1'],
    ['fiscal_requests', 'delete from erp.fiscal_requests where organization_id = $1'],
    ['integration_retry_requests', 'delete from erp.integration_retry_requests where organization_id = $1'],
    ['inventory_cost_entries', 'delete from erp.inventory_cost_entries where organization_id = $1'],
    ['inventory_counts', 'delete from erp.inventory_counts where organization_id = $1'],
    ['payments', 'delete from erp.payments where organization_id = $1'],
    ['pc_build_completions', 'delete from erp.pc_build_completions where organization_id = $1'],
    ['pc_build_components', 'delete from erp.pc_build_components where organization_id = $1'],
    ['pc_compatibility_runs', 'delete from erp.pc_compatibility_runs where organization_id = $1'],
    ['pc_test_runs', 'delete from erp.pc_test_runs where organization_id = $1'],
    ['price_entries', 'delete from erp.price_entries where organization_id = $1'],
    ['purchase_receipt_expenses', 'delete from erp.purchase_receipt_expenses where organization_id = $1'],
    ['receivable_payments', 'delete from erp.receivable_payments where organization_id = $1'],
    ['repair_media_upload_tokens', 'delete from erp.repair_media_upload_tokens where organization_id = $1'],
    ['repair_quote_response_tokens', 'delete from erp.repair_quote_response_tokens where organization_id = $1'],
    ['repair_test_runs', 'delete from erp.repair_test_runs where organization_id = $1'],
    ['repair_warranties', 'delete from erp.repair_warranties where organization_id = $1'],
    ['sale_delivery_facts', 'delete from erp.sale_delivery_facts where organization_id = $1'],
    ['sale_lines', 'delete from erp.sale_lines where organization_id = $1'],
    ['sale_state_events', 'delete from erp.sale_state_events where organization_id = $1'],
    ['stock_movements', 'delete from erp.stock_movements where organization_id = $1'],
    ['supplier_payment_reversals', 'delete from erp.supplier_payment_reversals where organization_id = $1'],
    ['trade_in_evaluations', 'delete from erp.trade_in_evaluations where organization_id = $1'],
    ['trade_in_imei_requests', 'delete from erp.trade_in_imei_requests where organization_id = $1'],
    ['web_payment_events', 'delete from erp.web_payment_events where organization_id = $1'],
    ['conversations', 'delete from erp.conversations where organization_id = $1'],
    ['documents', 'delete from erp.documents where organization_id = $1'],
    ['financing_contracts', 'delete from erp.financing_contracts where organization_id = $1'],
    ['integration_outbox', 'delete from erp.integration_outbox where organization_id = $1'],
    ['pc_build_revisions', 'delete from erp.pc_build_revisions where organization_id = $1'],
    ['price_change_applications', 'delete from erp.price_change_applications where organization_id = $1'],
    ['purchase_receipt_lines', 'delete from erp.purchase_receipt_lines where organization_id = $1'],
    ['repair_deliveries', 'delete from erp.repair_deliveries where organization_id = $1'],
    ['repair_quotes', 'delete from erp.repair_quotes where organization_id = $1'],
    ['sales', 'delete from erp.sales where organization_id = $1'],
    ['stock_document_lines', 'delete from erp.stock_document_lines where organization_id = $1'],
    ['supplier_payments', 'delete from erp.supplier_payments where organization_id = $1'],
    ['trade_ins', 'delete from erp.trade_ins where organization_id = $1'],
    ['web_orders', 'delete from erp.web_orders where organization_id = $1'],
    ['cash_sessions', 'delete from erp.cash_sessions where organization_id = $1'],
    ['inventory_units', 'delete from erp.inventory_units where organization_id = $1'],
    ['journal_entries', 'delete from erp.journal_entries where organization_id = $1'],
    ['pc_build_projects', 'delete from erp.pc_build_projects where organization_id = $1'],
    ['price_change_previews', 'delete from erp.price_change_previews where organization_id = $1'],
    ['purchase_order_lines', 'delete from erp.purchase_order_lines where organization_id = $1'],
    ['repair_orders', 'delete from erp.repair_orders where organization_id = $1'],
    ['stock_reservation_batches', 'delete from erp.stock_reservation_batches where organization_id = $1'],
    ['supplier_payables', 'delete from erp.supplier_payables where organization_id = $1'],
    ['customer_equipment', 'delete from erp.customer_equipment where organization_id = $1'],
    ['customers', 'delete from erp.customers where organization_id = $1'],
    ['product_variants', 'delete from erp.product_variants where organization_id = $1'],
    ['purchase_receipts', 'delete from erp.purchase_receipts where organization_id = $1'],
    ['products', 'delete from erp.products where organization_id = $1'],
    ['purchase_orders', 'delete from erp.purchase_orders where organization_id = $1'],
    ['stock_documents', 'delete from erp.stock_documents where organization_id = $1'],
    ['suppliers', 'delete from erp.suppliers where organization_id = $1']
  ];
begin
  if v_actor is null or v_org is null or not erp.has_permission('system.reset_data', null) then
    raise exception 'Solo el responsable puede borrar datos de la organización' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.reset:' || v_org::text, 0));
  if not erp.has_permission('system.reset_data', null) or not exists (
    select 1
    from erp.profile_roles pr
    join erp.roles r on r.id = pr.role_id and r.organization_id = pr.organization_id
    where pr.organization_id = v_org and pr.profile_id = v_actor and pr.branch_id is null
      and r.code = 'owner' and r.is_system and r.is_active
      and pr.valid_from <= statement_timestamp() and (pr.valid_until is null or pr.valid_until > clock_timestamp())
  ) then
    raise exception 'Solo el responsable puede borrar datos de la organización' using errcode = '42501';
  end if;
  if v_reason is null or v_reason !~ '[^[:space:]]' or length(v_reason) > 500 then
    raise exception 'Ingresá un motivo de hasta 500 caracteres' using errcode = '22023';
  end if;

  select display_name into v_name from erp.organizations where id = v_org;
  if v_name is null or (p_confirmation_phrase collate "C") is distinct from ('BORRAR TODOS LOS DATOS DE ' || v_name) then
    raise exception 'La frase de confirmación no coincide' using errcode = '22023';
  end if;

  if v_session is null or v_session !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
     or p_challenge_token is null or p_challenge_token !~ '^[0-9a-f]{64}$' then
    raise exception 'La autorización de borrado no es válida. Volvé a verificar la contraseña' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.sessions where id = v_session::uuid and user_id = v_actor) then
    raise exception 'La sesión principal ya no está activa' using errcode = '42501';
  end if;

  -- Off y observe siguen permitiendo escrituras: el corte debe estar en modo block.
  if exists (select 1 from erp.storefront_catalog_sync where organization_id = v_org)
     or exists (select 1 from erp.storefront_stock_capture where organization_id = v_org)
     or (select count(*) from erp.storefront_cutover_groups
         where organization_id = v_org and group_code in ('catalog', 'stock', 'prices_promos', 'repairs', 'dashboard')
           and legacy_write_mode = 'block') <> 5 then
    raise exception 'Pausá la tienda y la sincronización antes de borrar: bloqueá la escritura legacy y desactivá el puente inverso'
      using errcode = '55000';
  end if;
  if exists (
    select 1 from erp.cash_sessions s
    where s.organization_id = v_org and not exists (
      select 1 from erp.cash_closures c where c.organization_id = v_org and c.cash_session_id = s.id
    )
  ) then
    raise exception 'Hay sesiones de caja abiertas. Cerralas antes de borrar' using errcode = '55000';
  end if;
  if to_regclass('public.orders') is not null then
    with candidates as (
      select o.id, case
        when o.status::text <> 'pending' or nullif(btrim(o.mercadopago_preference_id), '') is null
          or o.mercadopago_preference_expires_at is null
          -- Margen para webhooks demorados: Mercado Pago reintenta notificaciones durante días.
          or o.mercadopago_preference_expires_at > statement_timestamp() - interval '72 hours'
          or nullif(btrim(o.payment_id), '') is not null or coalesce(o.stock_decremented, false)
          then false
        else not erp.reset_has_storefront_payment_evidence(v_org, o.id)
      end as can_ignore
      from public.orders o
      where o.status::text in ('pending', 'in_process', 'in_mediation', 'authorized')
        and erp.storefront_order_belongs_to(v_org, o.items::jsonb)
    )
    select coalesce(bool_or(not can_ignore), false),
      coalesce(array_agg(id order by id) filter (where can_ignore), '{}')
    into v_has_storefront_payments, v_expired_pending from candidates;
  end if;

  if exists (
    select 1 from erp.web_orders w
    where w.organization_id = v_org and (
      (select e.status from erp.web_payment_events e where e.organization_id = v_org and e.web_order_id = w.id
       order by e.received_at desc, e.id desc limit 1) = 'pending'
      or (w.expires_at > clock_timestamp() and 'placed' = (
        select e.order_state from erp.web_order_events e
        where e.organization_id = v_org and e.web_order_id = w.id and e.order_state is not null
        order by e.event_sequence desc limit 1
      ))
    )
  ) or v_has_storefront_payments then
    raise exception 'Hay pedidos online en proceso de pago. Resolvelos antes de borrar' using errcode = '55000';
  end if;

  select array_agg(format('erp.%I', v_plan[i][1])::regclass order by i)
  into v_relations from generate_subscripts(v_plan, 1) as indexes(i);

  -- Detectar FKs nuevas o un orden inválido antes de escribir. Nunca borrar por cascada fuera del alcance.
  select c.conname into v_fk
  from pg_constraint c
  where c.contype = 'f' and c.confrelid::regclass = any(v_relations)
    and (
      array_position(v_relations, c.conrelid::regclass) is null
      or array_position(v_relations, c.conrelid::regclass) > array_position(v_relations, c.confrelid::regclass)
      or c.confdeltype not in ('a', 'r')
    )
  limit 1;
  if v_fk is not null then
    raise exception 'Dependencia no contemplada en el reinicio: %', v_fk using errcode = '55000';
  end if;

  update erp.data_reset_challenges
  set consumed_at = clock_timestamp()
  where token_hash = encode(extensions.digest(p_challenge_token, 'sha256'), 'hex')
    and organization_id = v_org and actor_profile_id = v_actor
    and expires_at > clock_timestamp() and consumed_at is null and issued_session_id <> v_session;
  if not found then
    raise exception 'La autorización de borrado no es válida o ya se usó. Volvé a verificar la contraseña' using errcode = '42501';
  end if;

  insert into erp.audit_events (
    organization_id, actor_user_id, schema_name, table_name, record_id, action, reason, correlation_id, metadata
  ) values (
    v_org, v_actor, 'erp', 'organizations', v_org::text, 'execute', v_reason, v_correlation,
    jsonb_build_object('event', 'reset.started')
  );

  insert into erp.external_payment_tombstones
    (organization_id, provider, external_payment_id, external_order_id, recorded_at)
  select organization_id, lower(btrim(provider)), provider_payment_id, storefront_order_id::text, processed_at
  from erp.storefront_payment_syncs where organization_id = v_org
  on conflict do nothing;

  insert into erp.external_payment_tombstones
    (organization_id, provider, external_payment_id, external_order_id, recorded_at)
  select organization_id, lower(btrim(provider)), provider_payment_id, nullif(payload->>'external_reference', ''), provider_occurred_at
  from erp.web_payment_events
  where organization_id = v_org and applied and status in ('approved', 'refunded') and nullif(btrim(provider_payment_id), '') is not null
  order by provider_occurred_at desc
  on conflict do nothing;

  insert into erp.reset_web_products (organization_id, product_id)
  select organization_id, id from erp.products where organization_id = v_org
  on conflict do nothing;

  insert into erp.data_reset_authorizations (txid, organization_id) values (txid_current(), v_org);

  for v_index in 1..array_length(v_plan, 1) loop
    execute v_plan[v_index][2] using v_org;
    get diagnostics v_rows = row_count;
    v_counts := v_counts || jsonb_build_object(v_plan[v_index][1], v_rows);
  end loop;

  delete from erp.data_reset_authorizations where txid = txid_current() and organization_id = v_org;

  -- Los pendientes vencidos que se ignoraron se cancelan: si llegara un aprobado tardío, el webhook lo deriva a
  -- conciliación manual (rama de pedidos cancelados) en lugar de dejarlo sin asiento ni conciliación.
  if coalesce(array_length(v_expired_pending, 1), 0) > 0 then
    update public.orders
    set status = 'cancelled', updated_at = now()
    where id = any(v_expired_pending) and status = 'pending';
  end if;

  insert into erp.web_publication_settings (organization_id, publication_paused, updated_by)
  values (v_org, true, v_actor)
  on conflict (organization_id) do update
  set publication_paused = true, updated_at = now(), updated_by = excluded.updated_by;
  v_display_result := jsonb_build_object(
    'counts', v_counts, 'publication_paused', true, 'expired_pending_orders', v_expired_pending
  );

  insert into erp.audit_events (
    organization_id, actor_user_id, schema_name, table_name, record_id, action, reason, correlation_id, metadata
  ) values (
    v_org, v_actor, 'erp', 'organizations', v_org::text, 'execute', v_reason, v_correlation,
    jsonb_build_object('event', 'reset.completed') || v_display_result
  );
  return v_display_result;
end;
$$;
revoke all on function erp.reset_organization_operational_data(text, text, text) from public, anon, authenticated, service_role;
grant execute on function erp.reset_organization_operational_data(text, text, text) to authenticated;
