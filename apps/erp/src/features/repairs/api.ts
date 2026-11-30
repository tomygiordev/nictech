import { z } from "zod";
import { supabase } from "../../lib/supabase";
import type { ErpDatabase } from "../../lib/supabase";
import { isManualRepairTransition } from "./transitions";
import type { Database, Json } from "../../types/supabase";

const client = () => {
  if (!supabase) throw new Error("El ERP no está configurado para conectarse a Supabase.");
  return supabase;
};

export interface RepairOrderOverview {
  id: string;
  organization_id: string;
  branch_id: string;
  order_number: number;
  order_code: string;
  public_tracking_code: string;
  status_public_stage: string | null;
  opened_at: string;
  customer_id: string;
  customer_code: string;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  equipment_id: string;
  equipment_type: string;
  brand_snapshot: string;
  model_snapshot: string;
  reported_fault: string;
  intake_condition: string;
  intake_damage: string | null;
  intake_notes: string | null;
  intake_accessories: string[];
  status_id: string;
  status_code: string;
  status_name: string;
  status_is_initial: boolean;
  status_is_terminal: boolean;
  status_requires_final_tests: boolean;
  status_updated_at: string;
  status_public_message: string;
  delivery_id: string | null;
  recipient_name: string | null;
  recipient_document_suffix: string | null;
  delivered_at: string | null;
  warranty_id: string | null;
  warranty_ends_at: string | null;
  latest_quote: {
    id: string;
    version: number;
    total_amount: number;
    currency_code: string;
    issued_at: string | null;
    expires_at: string | null;
    decision: "approved" | "rejected" | null;
  } | null;
  active_parts_count: number;
  qc_passed: boolean;
  assigned_profile_id?: string | null;
  assigned_name?: string | null;
  due_at?: string | null;
  has_credentials?: boolean;
}

export const getRepairStatusLabel = (repair: {
  delivery_id?: string | null;
  status_name?: string | null;
}): string => repair.delivery_id ? "Entregado" : repair.status_name || "Sin estado";

export interface RepairStateEvent {
  id: string;
  repair_order_id: string;
  status_id: string;
  status_name: string;
  status_code: string;
  public_message: string;
  internal_reason: string;
  occurred_at: string;
  actor_id: string | null;
}

export interface RepairTransitionOption {
  id: string;
  to_status_id: string;
  to_status_name: string;
  to_status_code: string;
  requires_final_tests: boolean;
  is_terminal: boolean;
}

export interface IntakeRepairInput {
  branchId: string;
  customerId: string;
  equipmentType: string;
  brandName: string;
  modelName: string;
  serialNumber?: string;
  imei?: string;
  accessories?: string[];
  intakeCondition?: string;
  intakeDamage?: string;
  intakeNotes?: string;
  reportedFault: string;
  operationReason?: string;
}

export interface TestTemplateVersion {
  id: string;
  template_id: string;
  template_name: string;
  template_code: string;
  kind: "intake" | "final";
  version: number;
  definition: Array<{ key: string; label: string; required?: boolean }>;
}

const parseTestTemplateDefinition = (value: Json): TestTemplateVersion["definition"] => {
  if (!Array.isArray(value)) {
    throw new Error("La definición de la plantilla de control debe ser una lista.");
  }

  return value.map((item, index) => {
    if (!isJsonObject(item)) {
      throw new Error(`El ítem ${index + 1} de la plantilla de control no es un objeto válido.`);
    }

    const { key, label, required } = item;
    if (typeof key !== "string" || key.trim() === "" || typeof label !== "string" || label.trim() === "") {
      throw new Error(`El ítem ${index + 1} de la plantilla de control no tiene key y label válidos.`);
    }
    if (required !== undefined && typeof required !== "boolean") {
      throw new Error(`El campo required del ítem ${index + 1} debe ser booleano.`);
    }

    return required === undefined
      ? { key: key.trim(), label: label.trim() }
      : { key: key.trim(), label: label.trim(), required };
  });
};

const parseIntakeRepairResult = (value: Json): {
  repair_order_id: string;
  order_code: string;
  tracking_token: string;
  equipment_id: string;
  public_tracking_code: string;
} => {
  if (!isJsonObject(value)) {
    throw new Error("La recepción de la reparación devolvió una respuesta inválida.");
  }

  const {
    repair_order_id: repairOrderId,
    order_code: orderCode,
    tracking_token: trackingToken,
    equipment_id: equipmentId,
    public_tracking_code: publicCode,
  } = value;
  if (
    typeof repairOrderId !== "string" ||
    typeof orderCode !== "string" ||
    typeof trackingToken !== "string" ||
    typeof equipmentId !== "string" ||
    typeof publicCode !== "string"
  ) {
    throw new Error("La recepción de la reparación devolvió identificadores incompletos.");
  }

  return {
    repair_order_id: repairOrderId,
    order_code: orderCode,
    tracking_token: trackingToken,
    equipment_id: equipmentId,
    public_tracking_code: publicCode,
  };
};

export interface TestRunRecord {
  id: string;
  repair_order_id: string;
  order_code?: string;
  template_version_id: string;
  kind: "intake" | "final";
  run_sequence: number;
  run_notes: string | null;
  completed_at: string;
  results: Array<{
    item_key: string;
    result: Database["erp"]["Enums"]["repair_test_result"];
    notes: string | null;
  }>;
}

export interface WarrantyRecord {
  id: string;
  repair_order_id: string;
  delivery_id: string;
  order_code: string;
  customer_name: string;
  customer_phone: string | null;
  equipment_model: string;
  starts_at: string;
  ends_at: string;
  terms_snapshot: string;
  is_active: boolean;
}

export interface WarrantyClaimRecord {
  id: string;
  warranty_id: string;
  claim_code: string;
  reported_issue: string;
  opened_at: string;
  order_code?: string;
  customer_name?: string;
}

export interface ConsumedPartRecord {
  id: string;
  repair_order_id: string;
  action: string;
  reservation_batch_id: string | null;
  stock_document_id: string | null;
  occurred_at: string;
}

type RepairOrderOverviewRow = ErpDatabase["erp"]["Views"]["repair_orders_overview"]["Row"];

type JsonObject = { [key: string]: Json | undefined };

const isJsonObject = (value: Json): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const requireViewValue = <T>(value: T | null, field: string): T => {
  if (value === null) {
    throw new Error(`La vista de reparaciones devolvió ${field} nulo.`);
  }
  return value;
};

const parseStringArray = (value: Json | null, field: string): string[] => {
  if (value === null) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`La vista de reparaciones devolvió ${field} con un formato inválido.`);
  }
  return value;
};

const parseLatestQuote = (value: Json | null): RepairOrderOverview["latest_quote"] => {
  if (value === null) return null;
  if (!isJsonObject(value)) {
    throw new Error("La vista de reparaciones devolvió latest_quote con un formato inválido.");
  }

  const {
    id, version, total_amount: totalAmount, currency_code: currencyCode,
    issued_at: issuedAt, expires_at: expiresAt, decision,
  } = value;
  const nullableDateIsValid = (date: Json | undefined): date is string | null => date === null || typeof date === "string";
  const decisionIsValid = decision === null || decision === "approved" || decision === "rejected";

  if (
    typeof id !== "string" ||
    typeof version !== "number" ||
    typeof totalAmount !== "number" ||
    typeof currencyCode !== "string" ||
    !nullableDateIsValid(issuedAt) ||
    !nullableDateIsValid(expiresAt) ||
    !decisionIsValid
  ) {
    throw new Error("La vista de reparaciones devolvió latest_quote incompleto o inválido.");
  }

  return {
    id,
    version,
    total_amount: totalAmount,
    currency_code: currencyCode,
    issued_at: issuedAt,
    expires_at: expiresAt,
    decision,
  };
};

const mapRepairOrderOverview = (row: RepairOrderOverviewRow): RepairOrderOverview => ({
  id: requireViewValue(row.id, "id"),
  organization_id: requireViewValue(row.organization_id, "organization_id"),
  branch_id: requireViewValue(row.branch_id, "branch_id"),
  order_number: requireViewValue(row.order_number, "order_number"),
  order_code: requireViewValue(row.order_code, "order_code"),
  public_tracking_code: requireViewValue(row.public_tracking_code, "public_tracking_code"),
  status_public_stage: row.status_public_stage,
  opened_at: requireViewValue(row.opened_at, "opened_at"),
  customer_id: requireViewValue(row.customer_id, "customer_id"),
  customer_code: requireViewValue(row.customer_code, "customer_code"),
  customer_name: requireViewValue(row.customer_name, "customer_name"),
  customer_phone: row.customer_phone,
  customer_email: row.customer_email,
  equipment_id: requireViewValue(row.equipment_id, "equipment_id"),
  equipment_type: requireViewValue(row.equipment_type, "equipment_type"),
  brand_snapshot: requireViewValue(row.brand_snapshot, "brand_snapshot"),
  model_snapshot: requireViewValue(row.model_snapshot, "model_snapshot"),
  reported_fault: requireViewValue(row.reported_fault, "reported_fault"),
  intake_condition: requireViewValue(row.intake_condition, "intake_condition"),
  intake_damage: row.intake_damage,
  intake_notes: row.intake_notes,
  intake_accessories: parseStringArray(row.intake_accessories, "intake_accessories"),
  status_id: requireViewValue(row.status_id, "status_id"),
  status_code: requireViewValue(row.status_code, "status_code"),
  status_name: requireViewValue(row.status_name, "status_name"),
  status_is_initial: requireViewValue(row.status_is_initial, "status_is_initial"),
  status_is_terminal: requireViewValue(row.status_is_terminal, "status_is_terminal"),
  status_requires_final_tests: requireViewValue(row.status_requires_final_tests, "status_requires_final_tests"),
  status_updated_at: requireViewValue(row.status_updated_at, "status_updated_at"),
  status_public_message: requireViewValue(row.status_public_message, "status_public_message"),
  delivery_id: row.delivery_id,
  recipient_name: row.recipient_name,
  recipient_document_suffix: row.recipient_document_suffix,
  delivered_at: row.delivered_at,
  warranty_id: row.warranty_id,
  warranty_ends_at: row.warranty_ends_at,
  latest_quote: parseLatestQuote(row.latest_quote),
  active_parts_count: row.active_parts_count ?? 0,
  qc_passed: row.qc_passed ?? false,
  assigned_profile_id: row.assigned_profile_id,
  assigned_name: row.assigned_name,
  due_at: row.due_at,
  has_credentials: row.has_credentials ?? false,
});

export interface RepairLaborRecord {
  id: string;
  repair_order_id: string;
  description: string;
  quantity_hours: number;
  unit_cost_base: number;
  total_cost_base: number | null;
  performed_at: string;
}

export interface RepairPaymentRecord {
  id: string;
  repair_order_id: string;
  payment_method_id: string;
  cash_session_id: string | null;
  currency_code: string;
  amount: number;
  amount_base: number;
  reversal_of_payment_id: string | null;
  reason: string;
  occurred_at: string;
  installment_count: number;
  surcharge_percent: number;
  surcharge_amount: number;
}

export interface RepairPaymentMethod {
  id: string;
  code: string;
  name: string;
  requires_cash_session: boolean;
}

export interface RepairExchangeSnapshot {
  id: string;
  quote_currency: string;
  rate_to_base: number;
  source: string;
  quoted_at: string;
}

// 1. Overview and orders listing
type RepairOpeningDates = { from?: string; to?: string };

function localOpeningBoundary(value: string, daysToAdd = 0): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day + daysToAdd).toISOString();
}

export const listRepairOrders = async (
  { from, to }: RepairOpeningDates = {},
): Promise<RepairOrderOverview[]> => {
  let query = client().from("repair_orders_overview").select("*");
  if (!from && !to) {
    const { data, error } = await query.order("opened_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(mapRepairOrderOverview);
  }

  if (from) query = query.gte("opened_at", localOpeningBoundary(from));
  if (to) query = query.lt("opened_at", localOpeningBoundary(to, 1));
  query = query.order("opened_at", { ascending: false }).order("id", { ascending: false });

  const pageSize = 200;
  const repairs: RepairOrderOverview[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) throw error;
    repairs.push(...(data ?? []).map(mapRepairOrderOverview));
    if (!data || data.length < pageSize) return repairs;
  }
};

// 2. State events for a ticket
export const listRepairStateEvents = async (repairOrderId: string): Promise<RepairStateEvent[]> => {
  const { data, error } = await client()
    .from("repair_state_events")
    .select(`
      id,
      repair_order_id,
      status_id,
      public_message,
      internal_reason,
      occurred_at,
      actor_id,
      repair_statuses (
        id,
        name,
        code
      )
    `)
    .eq("repair_order_id", repairOrderId)
    .order("event_sequence", { ascending: true });

  if (error) throw error;

  return (data ?? []).map((row) => ({
    id: row.id,
    repair_order_id: row.repair_order_id,
    status_id: row.status_id,
    status_name: row.repair_statuses?.name ?? "Actualización",
    status_code: row.repair_statuses?.code ?? "unknown",
    public_message: row.public_message,
    internal_reason: row.internal_reason,
    occurred_at: row.occurred_at,
    actor_id: row.actor_id,
  }));
};

// 3. Available transitions from current status
export const listAvailableTransitions = async (fromStatusId: string): Promise<RepairTransitionOption[]> => {
  const { data: transitions, error: transitionsError } = await client()
    .from("repair_status_transitions")
    .select("id,to_status_id")
    .eq("from_status_id", fromStatusId)
    .eq("is_active", true);

  if (transitionsError) throw transitionsError;
  if (!transitions || transitions.length === 0) return [];

  const { data: statuses, error: statusesError } = await client()
    .from("repair_statuses")
    .select("id,name,code,requires_final_tests,is_terminal")
    .in("id", transitions.map((transition) => transition.to_status_id));

  if (statusesError) throw statusesError;
  const statusesById = new Map((statuses ?? []).map((status) => [status.id, status]));

  return transitions.map((transition) => {
    const status = statusesById.get(transition.to_status_id);
    if (!status) throw new Error(`La transición ${transition.id} referencia un estado inexistente.`);
    return {
      id: transition.id,
      to_status_id: transition.to_status_id,
      to_status_name: status.name,
      to_status_code: status.code,
      requires_final_tests: status.requires_final_tests,
      is_terminal: status.is_terminal,
    };
  }).filter((transition) => isManualRepairTransition(transition.to_status_code));
};

// 4. Atomic repair intake
export const intakeRepairOrder = async (input: IntakeRepairInput): Promise<{
  repair_order_id: string;
  order_code: string;
  tracking_token: string;
  equipment_id: string;
  public_tracking_code: string;
}> => {
  const { data, error } = await client().rpc("intake_repair_order", {
    target_branch_id: input.branchId,
    target_customer_id: input.customerId,
    equipment_type: input.equipmentType,
    brand_name: input.brandName,
    model_name: input.modelName,
    serial_number: input.serialNumber || undefined,
    imei: input.imei || undefined,
    accessories: input.accessories || [],
    intake_condition: input.intakeCondition || "Recibido en taller",
    intake_damage: input.intakeDamage || undefined,
    intake_notes: input.intakeNotes || undefined,
    reported_fault: input.reportedFault,
    operation_reason: input.operationReason || "Ingreso técnico taller",
  });

  if (error) throw error;
  return parseIntakeRepairResult(data);
};

// 5. Controlled transition
export const transitionRepairOrder = async (
  repairOrderId: string,
  targetStatusId: string,
  publicMessage?: string,
  internalReason?: string
): Promise<string> => {
  const opKey = `trans-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { data, error } = await client().rpc("transition_repair_order", {
    target_repair_order_id: repairOrderId,
    target_status_id: targetStatusId,
    public_message: publicMessage || "",
    operation_key: opKey,
    operation_reason: internalReason || "Avance de ciclo de taller",
  });

  if (error) throw error;
  return data;
};

// 6. Test Templates and QC Test Runs
export const getActiveTestTemplate = async (kind: "intake" | "final" = "final"): Promise<TestTemplateVersion | null> => {
  const { data, error } = await client()
    .from("repair_test_template_versions")
    .select(`
      id,
      template_id,
      version,
      definition,
      repair_test_templates (
        id,
        code,
        name,
        kind
      )
    `)
    .order("version", { ascending: false });

  if (error) throw error;

  const match = (data ?? []).find((version) => version.repair_test_templates?.kind === kind);
  if (!match) return null;

  const tpl = match.repair_test_templates;

  return {
    id: match.id,
    template_id: match.template_id,
    template_name: tpl?.name ?? "Protocolo de Control de Calidad",
    template_code: tpl?.code ?? "QC",
    kind,
    version: match.version,
    definition: parseTestTemplateDefinition(match.definition),
  };
};

export const recordRepairTestRun = async (
  repairOrderId: string,
  templateVersionId: string,
  results: Array<{ item_key: string; result: "pass" | "fail" | "not_applicable"; notes?: string }>,
  notes?: string
): Promise<string> => {
  const opKey = `qc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { data, error } = await client().rpc("record_repair_test_run", {
    target_repair_order_id: repairOrderId,
    target_template_version_id: templateVersionId,
    results,
    run_notes: notes || "",
    operation_key: opKey,
  });

  if (error) throw error;
  return data;
};

export const listRepairTestRuns = async (repairOrderId?: string): Promise<TestRunRecord[]> => {
  let query = client()
    .from("repair_test_runs")
    .select(`
      id,
      repair_order_id,
      template_version_id,
      kind,
      run_sequence,
      notes,
      completed_at,
      repair_orders ( order_code ),
      repair_test_results ( item_key, result, notes )
    `)
    .order("completed_at", { ascending: false });

  if (repairOrderId) {
    query = query.eq("repair_order_id", repairOrderId);
  }

  const { data, error } = await query;
  if (error) throw error;

  return (data ?? []).map((r) => ({
    id: r.id,
    repair_order_id: r.repair_order_id,
    order_code: r.repair_orders?.order_code ?? undefined,
    template_version_id: r.template_version_id,
    kind: r.kind,
    run_sequence: r.run_sequence,
    run_notes: r.notes,
    completed_at: r.completed_at,
    results: r.repair_test_results || [],
  }));
};

// 7. Parts Consumption and Traceability (Finding H07)
export const consumeRepairPart = async (
  repairOrderId: string,
  locationId: string,
  productId: string,
  variantId?: string,
  quantity = 1,
  reason = "Instalación de repuesto"
): Promise<string> => {
  const { data, error } = await client().rpc("consume_repair_part_direct", {
    target_repair_order_id: repairOrderId,
    target_location_id: locationId,
    target_product_id: productId,
    target_variant_id: variantId || undefined,
    target_quantity: quantity,
    operation_reason: reason,
  });

  if (error) throw error;
  return data;
};

export const reverseRepairPart = async (
  repairOrderId: string,
  stockDocumentId: string,
  reason = "Reversión de repuesto"
): Promise<string> => {
  const opKey = `rev-part-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { data, error } = await client().rpc("reverse_repair_part_consumption", {
    target_repair_order_id: repairOrderId,
    target_stock_document_id: stockDocumentId,
    operation_key: opKey,
    operation_reason: reason,
  });

  if (error) throw error;
  return data;
};

export const listRepairParts = async (repairOrderId: string): Promise<ConsumedPartRecord[]> => {
  const { data, error } = await client()
    .from("repair_part_events")
    .select("id, repair_order_id, action, reservation_batch_id, stock_document_id, occurred_at")
    .eq("repair_order_id", repairOrderId)
    .order("occurred_at", { ascending: true });

  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    repair_order_id: row.repair_order_id,
    action: row.action,
    reservation_batch_id: row.reservation_batch_id,
    stock_document_id: row.stock_document_id,
    occurred_at: row.occurred_at,
  }));
};

export const listRepairLabor = async (repairOrderId: string): Promise<RepairLaborRecord[]> => {
  const { data, error } = await client()
    .from("repair_labor_facts")
    .select("id,repair_order_id,description,quantity_hours,unit_cost_base,total_cost_base,performed_at")
    .eq("repair_order_id", repairOrderId)
    .order("performed_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    repair_order_id: row.repair_order_id,
    description: row.description,
    quantity_hours: row.quantity_hours,
    unit_cost_base: row.unit_cost_base,
    total_cost_base: row.total_cost_base,
    performed_at: row.performed_at,
  }));
};

export const recordRepairLabor = async (
  repairOrderId: string,
  description: string,
  quantityHours: number,
  unitCostBase: number,
  operationKey: string,
): Promise<string> => {
  const { data, error } = await client().rpc("record_repair_labor", {
    target_repair_order_id: repairOrderId,
    description: description.trim(),
    quantity_hours: quantityHours,
    unit_cost_base: unitCostBase,
    operation_key: operationKey,
  });
  if (error) throw error;
  if (typeof data !== "string") throw new Error("Respuesta inválida al registrar el trabajo.");
  return data;
};

export const listRepairPayments = async (repairOrderId: string): Promise<RepairPaymentRecord[]> => {
  const { data, error } = await client()
    .from("payments")
    .select(
      "id,repair_order_id,payment_method_id,cash_session_id,currency_code,amount,amount_base,reversal_of_payment_id,reason,occurred_at,installment_count,surcharge_percent,surcharge_amount",
    )
    .eq("repair_order_id", repairOrderId)
    .order("occurred_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    repair_order_id: requireViewValue(row.repair_order_id, "payments.repair_order_id"),
    payment_method_id: row.payment_method_id,
    cash_session_id: row.cash_session_id,
    currency_code: row.currency_code,
    amount: row.amount,
    amount_base: row.amount_base,
    reversal_of_payment_id: row.reversal_of_payment_id,
    reason: row.reason,
    occurred_at: row.occurred_at,
    installment_count: row.installment_count,
    surcharge_percent: row.surcharge_percent,
    surcharge_amount: row.surcharge_amount,
  }));
};

export const listRepairPaymentMethods = async (): Promise<RepairPaymentMethod[]> => {
  const { data, error } = await client()
    .from("payment_methods")
    .select("id,code,name,requires_cash_session")
    .eq("is_active", true)
    .order("name", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    requires_cash_session: row.requires_cash_session,
  }));
};

export const listRepairExchangeSnapshots = async (): Promise<RepairExchangeSnapshot[]> => {
  const { data, error } = await client()
    .from("exchange_rate_snapshots")
    .select("id,quote_currency,rate_to_base,source,quoted_at")
    .order("quoted_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    quote_currency: row.quote_currency,
    rate_to_base: row.rate_to_base,
    source: row.source,
    quoted_at: row.quoted_at,
  }));
};

export const recordRepairPayment = async (input: {
  repairOrderId: string;
  paymentMethodId: string;
  cashSessionId: string | null;
  amount: number;
  currency: string;
  exchangeSnapshotId: string;
  operationKey: string;
  reason: string;
  providerReference?: string;
  /** Cuotas con tarjeta; el servidor valida el plan activo y fija el recargo. */
  installmentCount?: number;
}): Promise<string> => {
  const { data, error } = await client().rpc("record_repair_payment", {
    target_repair_order_id: input.repairOrderId,
    target_payment_method_id: input.paymentMethodId,
    target_cash_session_id: input.cashSessionId,
    payment_amount: input.amount,
    payment_currency: input.currency,
    target_exchange_snapshot_id: input.exchangeSnapshotId,
    operation_key: input.operationKey,
    operation_reason: input.reason.trim(),
    provider_reference: input.providerReference?.trim() || undefined,
    p_installment_count: input.installmentCount ?? 1,
  });
  if (error) throw error;
  if (typeof data !== "string") throw new Error("Respuesta inválida al registrar el cobro.");
  return data;
};

export const reverseRepairPayment = async (input: {
  paymentId: string;
  refundCashSessionId: string | null;
  operationKey: string;
  reason: string;
}): Promise<string> => {
  const { data, error } = await client().rpc("reverse_repair_payment", {
    target_payment_id: input.paymentId,
    target_refund_cash_session_id: input.refundCashSessionId || undefined,
    operation_key: input.operationKey,
    operation_reason: input.reason.trim(),
  });
  if (error) throw error;
  if (typeof data !== "string") throw new Error("Respuesta inválida al revertir el cobro.");
  return data;
};

// 8. Delivery & Warranties (Finding H05, H08)
export const deliverRepairOrder = async (
  repairOrderId: string,
  recipientName: string,
  recipientDocumentSuffix: string,
  warrantyDays = 90,
  warrantyTerms = "Garantía de 90 días sobre mano de obra y repuestos instalados."
): Promise<string> => {
  const opKey = `deliv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { data, error } = await client().rpc("deliver_repair_order", {
    target_repair_order_id: repairOrderId,
    recipient_name: recipientName,
    recipient_document_suffix: recipientDocumentSuffix,
    signature_method: "typed_name",
    signature_reference: recipientName,
    warranty_days: warrantyDays,
    warranty_terms: warrantyTerms,
    operation_key: opKey,
    operation_reason: "Entrega física de equipo reparado",
  });

  if (error) throw error;
  return data;
};

export const listWarranties = async (): Promise<WarrantyRecord[]> => {
  const { data, error } = await client()
    .from("repair_warranties")
    .select(`
      id,
      repair_order_id,
      delivery_id,
      starts_at,
      ends_at,
      terms_snapshot,
      repair_orders (
        order_code,
        customers ( display_name, phone ),
        customer_equipment ( model_snapshot, brand_snapshot )
      )
    `)
    .order("starts_at", { ascending: false });

  if (error) throw error;

  const now = new Date().toISOString();
  return (data ?? []).map((w) => ({
    id: w.id,
    repair_order_id: w.repair_order_id,
    delivery_id: w.delivery_id,
    order_code: w.repair_orders?.order_code ?? "—",
    customer_name: w.repair_orders?.customers?.display_name ?? "Cliente Taller",
    customer_phone: w.repair_orders?.customers?.phone ?? null,
    equipment_model:
      `${w.repair_orders?.customer_equipment?.brand_snapshot ?? ""} ${w.repair_orders?.customer_equipment?.model_snapshot ?? ""}`.trim() ||
      "Dispositivo",
    starts_at: w.starts_at,
    ends_at: w.ends_at,
    terms_snapshot: w.terms_snapshot,
    is_active: w.starts_at <= now && now <= w.ends_at,
  }));
};

export const listWarrantyClaims = async (): Promise<WarrantyClaimRecord[]> => {
  const { data, error } = await client()
    .from("repair_warranty_claims")
    .select(`
      id,
      warranty_id,
      claim_code,
      reported_issue,
      opened_at,
      repair_warranties (
        repair_orders (
          order_code,
          customers ( display_name )
        )
      )
    `)
    .order("opened_at", { ascending: false });

  if (error) throw error;

  return (data ?? []).map((c) => ({
    id: c.id,
    warranty_id: c.warranty_id,
    claim_code: c.claim_code,
    reported_issue: c.reported_issue,
    opened_at: c.opened_at,
    order_code: c.repair_warranties?.repair_orders?.order_code ?? undefined,
    customer_name: c.repair_warranties?.repair_orders?.customers?.display_name ?? undefined,
  }));
};

export const openWarrantyClaim = async (
  warrantyId: string,
  reportedIssue: string
): Promise<string> => {
  const opKey = `claim-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { data, error } = await client().rpc("open_repair_warranty_claim", {
    target_warranty_id: warrantyId,
    reported_issue: reportedIssue,
    operation_key: opKey,
    operation_reason: "Reclamo de garantía formal",
  });

  if (error) throw error;
  return data;
};

export type RepairNote = ErpDatabase["erp"]["Tables"]["repair_notes"]["Row"];
export const listRepairNotes = async (repairOrderId: string): Promise<RepairNote[]> => {
  const { data, error } = await client().from("repair_notes").select("*").eq("repair_order_id", repairOrderId).order("created_at");
  if (error) throw error;
  return data ?? [];
};
export const addRepairNote = async (repairOrderId: string, content: string, isPublic: boolean): Promise<void> => {
  const { error } = await client().rpc("add_repair_note", { p_repair_order_id: repairOrderId, p_content: content, p_is_public: isPublic });
  if (error) throw error;
};

export const searchRepairsByDocument = async (document: string): Promise<string[]> => {
  const { data, error } = await client().rpc("search_repairs_by_document", { p_document: document });
  if (error) throw error;
  return (data ?? []).map((item) => item.repair_order_id);
};


const repairOperationKey = (prefix: string): string => `${prefix}-${crypto.randomUUID()}`;

export const assignRepairOrder = async (
  orderId: string,
  profileId: string | null,
  reason: string,
): Promise<string> => {
  const { data, error } = await client().rpc("assign_repair_order", {
    target_repair_order_id: orderId,
    target_profile_id: profileId,
    operation_key: repairOperationKey("assign"),
    operation_reason: reason,
  });
  if (error) throw error;
  return data;
};

export const setRepairDueDate = async (
  orderId: string,
  dueAt: string | null,
  reason: string,
): Promise<string> => {
  const { data, error } = await client().rpc("set_repair_due_date", {
    target_repair_order_id: orderId,
    due_at: dueAt,
    operation_key: repairOperationKey("due"),
    operation_reason: reason,
  });
  if (error) throw error;
  return data;
};

const credentialSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pin"), value: z.string().regex(/^\d{4,16}$/) }).strict(),
  z.object({ kind: z.literal("password"), value: z.string().min(1).max(128) }).strict(),
  z
    .object({
      kind: z.literal("pattern"),
      sequence: z
        .array(z.number().int().min(1).max(9))
        .min(4)
        .max(9)
        .refine(
          (points) => new Set(points).size === points.length,
          "El patrón no puede repetir puntos.",
        ),
    })
    .strict(),
]);
export type RepairCredential = z.infer<typeof credentialSchema> | { kind: "none" };
export const parseRepairCredentials = (
  value: unknown,
): Exclude<RepairCredential, { kind: "none" }> => credentialSchema.parse(value);

export const saveRepairCredentials = async (
  orderId: string,
  credential: RepairCredential,
): Promise<string | null> => {
  if (credential.kind === "none") return null;
  const parsed = credentialSchema.parse(credential);
  const { data, error } = await client().rpc("rotate_repair_credentials", {
    target_repair_order_id: orderId,
    credentials: parsed,
    operation_reason: "Registro de credenciales de ingreso",
  });
  if (error) throw error;
  return data;
};
export const getRepairCredentials = async (
  orderId: string,
): Promise<Exclude<RepairCredential, { kind: "none" }>> => {
  const { data, error } = await client().rpc("get_repair_credentials", {
    target_repair_order_id: orderId,
  });
  if (error) throw error;
  return parseRepairCredentials(data);
};

export const getIntakeTemplateForEquipment = async (
  equipmentType: string,
): Promise<TestTemplateVersion | null> => {
  const code = `intake_${equipmentType.toLowerCase()}`;
  const { data, error } = await client()
    .from("repair_test_template_versions")
    .select(
      `id,template_id,version,definition,repair_test_templates!inner(id,code,name,kind,is_active)`,
    )
    .eq("repair_test_templates.is_active", true)
    .order("version", { ascending: false });
  if (error) throw error;
  const versions = (data ?? []).filter((v) => v.repair_test_templates?.kind === "intake");
  const match =
    (code === "intake_otro"
      ? versions.find((v) => v.repair_test_templates?.code === "standard_intake")
      : undefined) ??
    versions.find((v) => v.repair_test_templates?.code === code) ??
    versions.find((v) => v.repair_test_templates?.code === "standard_intake");
  if (!match) return null;
  return {
    id: match.id,
    template_id: match.template_id,
    template_name: match.repair_test_templates.name,
    template_code: match.repair_test_templates.code,
    kind: "intake",
    version: match.version,
    definition: parseTestTemplateDefinition(match.definition),
  };
};

export const getRepairTestTemplateVersion = async (versionId: string): Promise<TestTemplateVersion | null> => {
  const { data, error } = await client()
    .from("repair_test_template_versions")
    .select("id,template_id,version,definition,repair_test_templates!inner(id,code,name,kind,is_active)")
    .eq("id", versionId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: data.id,
    template_id: data.template_id,
    template_name: data.repair_test_templates.name,
    template_code: data.repair_test_templates.code,
    kind: data.repair_test_templates.kind,
    version: data.version,
    definition: parseTestTemplateDefinition(data.definition),
  };
};

export const recordRepairIntakeChecklist = (
  orderId: string,
  versionId: string,
  results: Array<{ item_key: string; result: "pass" | "fail" | "not_applicable"; notes?: string }>,
  notes?: string,
): Promise<string> => recordRepairTestRun(orderId, versionId, results, notes);

export interface RepairPhotoError {
  file: string;
  message: string;
}
export const uploadRepairPhotos = async (
  orderId: string,
  files: File[],
): Promise<{ uploaded: number; errors: RepairPhotoError[] }> => {
  if (files.length === 0) return { uploaded: 0, errors: [] };
  const mimeTypes = ["image/jpeg", "image/png", "image/webp"];
  const { data: tokens, error: tokenError } = await client().rpc(
    "create_repair_media_upload_token",
    {
      target_repair_order_id: orderId,
      expires_at: new Date(Date.now() + 3600000).toISOString(),
      max_file_count: 5,
      max_total_bytes: 52428800,
      allowed_mime_types: mimeTypes,
      operation_key: repairOperationKey("media"),
    },
  );
  if (tokenError) throw tokenError;
  const token = tokens?.[0];
  if (!token) throw new Error("No se recibió el token de carga.");
  let uploaded = 0;
  const errors: RepairPhotoError[] = [];
  for (const [index, file] of files.entries()) {
    try {
      if (index >= 5) throw new Error("Se permiten hasta cinco fotos por carga.");
      if (!mimeTypes.includes(file.type) || file.size <= 0 || file.size > 10485760)
        throw new Error("La foto debe ser JPEG, PNG o WebP y pesar hasta 10 MB.");
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const { data: mediaId, error: registerError } = await client()
        .schema("public")
        .rpc("register_repair_private_media", {
          upload_token: token.upload_token,
          file_slot: index + 1,
          client_filename: file.name,
          mime_type: file.type,
          byte_size: file.size,
          sha256_digest: sha256,
        });
      if (registerError) throw registerError;
      const { data: media, error: listError } = await client().rpc("list_repair_media", {
        target_repair_order_id: orderId,
      });
      if (listError) throw listError;
      const row = media?.find((item) => item.id === mediaId);
      if (!row) throw new Error("No se encontró la foto registrada.");
      const { error: uploadError } = await client()
        .storage.from("repair-media")
        .upload(row.object_path, file, { upsert: false, contentType: file.type });
      if (uploadError) throw uploadError;
      uploaded++;
    } catch (error) {
      errors.push({
        file: file.name,
        message:
          error instanceof Error
            ? error.message
            : typeof error === "object" &&
                error !== null &&
                "message" in error &&
                typeof error.message === "string"
              ? error.message
              : String(error),
      });
    }
  }
  return { uploaded, errors };
};

export interface RepairPhoto {
  id: string;
  object_path: string;
  mime_type: string;
  byte_size: number;
  client_filename: string;
  recorded_at: string;
  signedUrl: string;
}

/**
 * Lists the order photos with short-lived signed URLs. Media rows are registered before the
 * upload, so a failed upload leaves a row without a stored object: those are skipped instead
 * of failing the whole gallery.
 */
export const listRepairPhotos = async (orderId: string): Promise<RepairPhoto[]> => {
  const { data, error } = await client().rpc("list_repair_media", {
    target_repair_order_id: orderId,
  });
  if (error) throw error;
  const photos = await Promise.all(
    (data ?? []).map(async (item): Promise<RepairPhoto | null> => {
      const { data: signed, error: signedError } = await client()
        .storage.from("repair-media")
        .createSignedUrl(item.object_path, 600);
      if (signedError || !signed) return null;
      return { ...item, signedUrl: signed.signedUrl };
    }),
  );
  return photos.filter((photo): photo is RepairPhoto => photo !== null);
};
export const recordRepairLabelPrint = async (
  orderId: string,
  templateCode: string,
  copies: number,
  printer: string,
): Promise<string> => {
  const { data, error } = await client().rpc("record_repair_label_event", {
    target_repair_order_id: orderId,
    template_code: templateCode,
    copies,
    printer_snapshot: printer,
    operation_key: repairOperationKey("label"),
  });
  if (error) throw error;
  return data;
};
export const listAssignableTechnicians = async (): Promise<
  Array<{ id: string; display_name: string }>
> => {
  const { data, error } = await client().rpc("list_repair_assignable_profiles");
  if (error) throw error;
  return data ?? [];
};
export const listRepairAssignmentEvents = async (orderId: string) => {
  const { data, error } = await client()
    .from("repair_assignment_events")
    .select("*")
    .eq("repair_order_id", orderId)
    .order("event_sequence", { ascending: true });
  if (error) throw error;
  return data ?? [];
};
export const listRepairDueDateEvents = async (orderId: string) => {
  const { data, error } = await client()
    .from("repair_due_date_events")
    .select("*")
    .eq("repair_order_id", orderId)
    .order("event_sequence", { ascending: true });
  if (error) throw error;
  return data ?? [];
};
