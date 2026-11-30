-- Cuotas con tarjeta al cobrar reparaciones.
--
-- Mismo criterio que el POS (erp.create_sale_v2 / 20261128150000): el servidor busca el plan
-- activo del medio de pago y recalcula el recargo; el cliente solo informa la cantidad de cuotas.
-- Se reutilizan las columnas erp.payments.installment_count / surcharge_percent / surcharge_amount
-- (agregadas en 20261128150000), por lo que no se crean tablas nuevas.
--
-- Semántica: `payment_amount` es el importe aplicado a la reparación (sin recargo). El recargo se
-- calcula como round(payment_amount * porcentaje / 100, 2) y el cobro se registra por el total
-- (payment_amount + recargo), igual que un pago POS que incluye el recargo. El movimiento de caja,
-- si corresponde, también usa el total cobrado.
--
-- Cambia la firma (agrega p_installment_count), por eso se elimina la versión anterior para no
-- dejar overloads ambiguos y se vuelven a otorgar los permisos.

drop function if exists erp.record_repair_payment(uuid,uuid,uuid,numeric,text,uuid,text,text,text);

create or replace function erp.record_repair_payment(target_repair_order_id uuid,target_payment_method_id uuid,target_cash_session_id uuid,payment_amount numeric,payment_currency text,target_exchange_snapshot_id uuid,operation_key text,operation_reason text,provider_reference text default null,p_installment_count integer default 1)
returns uuid language plpgsql security definer set search_path=pg_catalog,erp as $$
declare org_id uuid:=erp.current_organization_id(); declare branch uuid; declare rate numeric; declare requires_cash boolean; declare cmd erp.repair_commands%rowtype; declare payment_id uuid;
declare v_installments integer:=coalesce(p_installment_count,1); declare v_plan_surcharge numeric(9,4); declare v_surcharge_amount numeric:=0; declare v_total_amount numeric;
begin
  select branch_id into branch from erp.repair_orders where id=target_repair_order_id and organization_id=org_id for update;
  if branch is null or not erp.has_permission('repairs.manage',branch) then raise exception using errcode='insufficient_privilege',message='repairs.manage permission is required'; end if;
  if payment_amount is null or payment_amount='NaN'::numeric or payment_amount<=0 or payment_amount='Infinity'::numeric or payment_amount<>round(payment_amount,4) then raise exception using errcode='invalid_parameter_value',message='payment amount must be positive with at most 4 decimal places'; end if;
  if v_installments<1 or v_installments>60 then raise exception using errcode='invalid_parameter_value',message='installment count must be between 1 and 60'; end if;
  select rate_to_base into rate from erp.exchange_rate_snapshots where id=target_exchange_snapshot_id and organization_id=org_id and quote_currency=upper(btrim(payment_currency)); if rate is null then raise exception using errcode='foreign_key_violation',message='matching exchange snapshot not found'; end if;
  select requires_cash_session into requires_cash from erp.payment_methods where id=target_payment_method_id and organization_id=org_id and is_active; if requires_cash is null or (requires_cash and target_cash_session_id is null) or (not requires_cash and target_cash_session_id is not null) then raise exception using errcode='check_violation',message='payment cash session does not match its payment method'; end if;
  -- Plan de cuotas: el recargo lo fija el servidor desde el plan activo del medio de pago.
  select pl.surcharge_percent into v_plan_surcharge from erp.payment_method_installment_plans pl where pl.organization_id=org_id and pl.payment_method_id=target_payment_method_id and pl.installment_count=v_installments and pl.is_active for share;
  if v_plan_surcharge is null then
    if v_installments>1 then raise exception using errcode='invalid_parameter_value',message='plan de cuotas no configurado para este medio de pago'; end if;
    v_plan_surcharge:=0;
  end if;
  if v_plan_surcharge>0 then v_surcharge_amount:=round(payment_amount*v_plan_surcharge/100,2); end if;
  v_total_amount:=payment_amount+v_surcharge_amount;
  if target_cash_session_id is not null then perform pg_advisory_xact_lock(hashtextextended(org_id::text||':cash-session:'||target_cash_session_id::text,0)); if exists(select 1 from erp.cash_closures where cash_session_id=target_cash_session_id) or not exists(select 1 from erp.cash_sessions s join erp.cash_session_opening_counts o on o.cash_session_id=s.id and o.organization_id=s.organization_id and o.branch_id=s.branch_id where s.id=target_cash_session_id and s.organization_id=org_id and s.branch_id=branch and o.currency_code=upper(btrim(payment_currency))) then raise exception using errcode='object_not_in_prerequisite_state',message='open same-branch cash session with payment currency is required'; end if; end if;
  cmd:=erp.claim_repair_command('repair.payment.record',org_id,branch,operation_key,jsonb_build_object('order_id',target_repair_order_id,'method_id',target_payment_method_id,'session_id',target_cash_session_id,'amount',payment_amount,'currency',upper(btrim(payment_currency)),'snapshot_id',target_exchange_snapshot_id,'reason',operation_reason,'provider_reference',provider_reference,'installment_count',v_installments)); if cmd.result_id is not null then return cmd.result_id; end if;
  perform set_config('erp.operation_reason',operation_reason,true); insert into erp.payments(organization_id,branch_id,repair_order_id,payment_method_id,cash_session_id,currency_code,amount,amount_base,provider_reference,idempotency_key,request_hash,reason,actor_id,installment_count,surcharge_percent,surcharge_amount) values(org_id,branch,target_repair_order_id,target_payment_method_id,target_cash_session_id,upper(btrim(payment_currency)),v_total_amount,round(v_total_amount*rate,4),nullif(btrim(provider_reference),''),operation_key,cmd.request_hash,operation_reason,auth.uid(),v_installments,v_plan_surcharge,v_surcharge_amount) returning id into payment_id;
  if requires_cash then insert into erp.cash_movements(organization_id,branch_id,cash_session_id,kind,currency_code,amount,payment_id,idempotency_key,request_hash,reason,actor_id) values(org_id,branch,target_cash_session_id,'payment',upper(btrim(payment_currency)),v_total_amount,payment_id,operation_key||':cash',cmd.request_hash,operation_reason,auth.uid()); end if;
  perform erp.complete_repair_command(cmd.id,payment_id); return payment_id;
end; $$;

revoke all on function erp.record_repair_payment(uuid,uuid,uuid,numeric,text,uuid,text,text,text,integer) from public,anon,service_role;
grant execute on function erp.record_repair_payment(uuid,uuid,uuid,numeric,text,uuid,text,text,text,integer) to authenticated;
