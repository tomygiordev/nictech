import { supabase } from "../../lib/supabase";
import type { Json } from "../../types/supabase";

const client = () => {
  if (!supabase) throw new Error("El ERP no está configurado para conectarse a Supabase.");
  return supabase;
};

export interface QuoteOverview {
  type?: "repair" | "commercial";
  id: string;
  repair_order_id: string;
  order_code: string;
  customer_name: string;
  customer_phone: string | null;
  version: number;
  currency_code: string;
  subtotal_amount: number;
  tax_amount: number;
  total_amount: number;
  issued_at: string | null;
  expires_at: string | null;
  created_at: string;
  decision: "approved" | "rejected" | null;
  decision_at: string | null;
  lines: QuoteLineRecord[];
}

export interface QuoteLineRecord {
  id: string;
  line_number: number;
  kind: "product" | "service" | "free_concept";
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate_percent: number;
  tax_amount: number;
  line_total: number;
}

export interface CreateQuoteInput {
  repairOrderId: string;
  currencyCode?: string;
  lines: Array<{
    kind: "product" | "service" | "free_concept";
    product_id?: string;
    variant_id?: string;
    description: string;
    quantity: number;
    unit_price: number;
    unit_cost?: number;
    tax_rate_percent?: number;
  }>;
  reason?: string;
}

export const listQuotes = async (): Promise<QuoteOverview[]> => {
  const { data, error } = await client()
    .from("repair_quotes")
    .select(`
      id,
      repair_order_id,
      version,
      currency_code,
      subtotal_amount,
      tax_amount,
      total_amount,
      issued_at,
      expires_at,
      created_at,
      repair_orders (
        order_code,
        customers ( display_name, phone )
      ),
      repair_quote_lines (
        id,
        line_number,
        kind,
        description,
        quantity,
        unit_price,
        tax_rate_percent,
        tax_amount,
        line_total
      )
    `)
    .order("created_at", { ascending: false });

  if (error) throw error;

  // Also fetch decisions from response events
  const { data: responses } = await client()
    .from("repair_quote_response_events")
    .select("quote_id, decision, occurred_at");

  const decisionMap = new Map<string, { decision: "approved" | "rejected"; at: string }>();
  (responses ?? []).forEach((r) => {
    decisionMap.set(r.quote_id, { decision: r.decision, at: r.occurred_at });
  });

  return (data ?? []).map((q) => {
    const dec = decisionMap.get(q.id);
    return {
      id: q.id,
      repair_order_id: q.repair_order_id,
      order_code: q.repair_orders?.order_code ?? "—",
      customer_name: q.repair_orders?.customers?.display_name ?? "Cliente Taller",
      customer_phone: q.repair_orders?.customers?.phone ?? null,
      version: q.version,
      currency_code: q.currency_code,
      subtotal_amount: Number(q.subtotal_amount),
      tax_amount: Number(q.tax_amount),
      total_amount: Number(q.total_amount),
      issued_at: q.issued_at,
      expires_at: q.expires_at,
      created_at: q.created_at,
      decision: dec?.decision ?? null,
      decision_at: dec?.at ?? null,
      lines: (q.repair_quote_lines ?? []).map((l) => ({
        id: l.id,
        line_number: l.line_number,
        kind: l.kind,
        description: l.description,
        quantity: Number(l.quantity),
        unit_price: Number(l.unit_price),
        tax_rate_percent: Number(l.tax_rate_percent),
        tax_amount: Number(l.tax_amount),
        line_total: Number(l.line_total),
      })),
    };
  });
};

export const createRepairQuote = async (input: CreateQuoteInput): Promise<string> => {
  const currency = input.currencyCode || "ARS";

  const { data: snapshotId, error: snapshotError } = await client().rpc("get_quote_exchange_snapshot", {
    target_repair_order_id: input.repairOrderId,
    quote_currency: currency,
  });
  if (snapshotError?.code === "42501") {
    throw new Error("Necesitás permiso para gestionar presupuestos en la sucursal de esta orden.");
  }
  if (snapshotError) throw snapshotError;
  if (!snapshotId) {
    throw new Error(
      `No hay una cotización FX aprobada para ${currency}. Registrala en Precios antes de emitir el presupuesto.`,
    );
  }

  const opKey = `quote-create-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const formattedLines = input.lines.map((l) => ({
    kind: l.kind,
    product_id: l.product_id || null,
    variant_id: l.variant_id || null,
    description: l.description.trim(),
    quantity: l.quantity,
    unit_price: l.unit_price,
    unit_cost: l.unit_cost !== undefined ? l.unit_cost : 0,
    tax_rate_percent: l.tax_rate_percent !== undefined ? l.tax_rate_percent : 21,
  })) satisfies Json;

  const { data, error } = await client().rpc("create_repair_quote_version", {
    target_repair_order_id: input.repairOrderId,
    quote_currency: currency,
    target_exchange_snapshot_id: snapshotId,
    lines: formattedLines,
    operation_key: opKey,
    operation_reason: input.reason || "Emisión de cotización formal",
  });

  if (error) throw error;
  if (typeof data !== "string") throw new Error("Respuesta inválida al crear el presupuesto.");
  return data;
};

export const issueRepairQuote = async (quoteId: string): Promise<{ quote_id: string; response_token: string }> => {
  const opKey = `quote-issue-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const expiresAt = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000).toISOString();

  const { data, error } = await client().rpc("issue_repair_quote", {
    target_quote_id: quoteId,
    expires_at: expiresAt,
    operation_key: opKey,
    operation_reason: "Emisión de presupuesto para cliente",
  });

  if (error) throw error;
  const result = data?.[0];
  if (!result) throw new Error("La emisión del presupuesto no devolvió un token de respuesta.");
  return result;
};

export const respondQuoteDecision = async (
  quoteId: string,
  decision: "approved" | "rejected",
  notes?: string
): Promise<string> => {
  const { data, error } = await client().rpc("respond_quote_direct", {
    target_quote_id: quoteId,
    decision,
    customer_message: notes?.trim() || undefined,
  });

  if (error) throw error;
  if (typeof data !== "string") throw new Error("Respuesta inválida al registrar la decisión.");
  return data;
};
