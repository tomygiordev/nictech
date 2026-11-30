import { z } from "zod";
import { supabase } from "../../lib/supabase";
import type { QuoteOverview } from "./api";

const optionsSchema = z.object({
  branches: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  customers: z.array(z.object({ id: z.string().uuid(), name: z.string(), phone: z.string().nullable() })),
  products: z.array(z.object({ id: z.string().uuid(), name: z.string(), code: z.string(),
    kind: z.enum(["product", "service"]), price: z.number().finite().nonnegative() })),
});
export type CommercialOptions = z.infer<typeof optionsSchema>;
export async function getCommercialQuoteOptions(): Promise<CommercialOptions> {
  const { data, error } = await supabase.rpc("list_commercial_quote_options", {});
  if (error) throw error;
  return optionsSchema.parse(data);
}
export type CommercialQuoteInput = {
  branchId: string; customerId: string | null; customerName: string; customerPhone: string | null;
  validUntil: string; operationKey: string;
  lines: Array<{ kind: "product" | "service" | "free_concept"; product_id: string | null;
    description: string; quantity: number; unit_price: number; tax_rate_percent: number }>;
};
export async function createCommercialQuote(input: CommercialQuoteInput): Promise<string> {
  const { data, error } = await supabase.rpc("create_commercial_quote", {
    target_branch_id: input.branchId, target_customer_id: input.customerId, customer_name: input.customerName,
    customer_phone: input.customerPhone, quote_currency: "ARS", valid_until: input.validUntil, notes: null,
    lines: input.lines, operation_key: input.operationKey,
  });
  if (error) throw error;
  if (!data) throw new Error("No se pudo confirmar la creación del presupuesto.");
  return data;
}
const quotePageSchema = z.array(z.object({
  id: z.string(), quote_code: z.string(), customer_name: z.string(), customer_phone: z.string().nullable(),
  currency_code: z.string(), valid_until: z.string(), subtotal_amount: z.number(), tax_amount: z.number(),
  total_amount: z.number(), created_at: z.string(),
  decision_event: z.object({ status: z.enum(["approved", "rejected"]), occurred_at: z.string() }).nullable(),
  lines: z.array(z.object({
    id: z.string(), line_number: z.number(), kind: z.enum(["product", "service", "free_concept"]),
    description: z.string(), quantity: z.number(), unit_price: z.number(), tax_rate_percent: z.number(),
    tax_amount: z.number(), line_total: z.number(),
  })),
}));
export async function listCommercialQuotes(): Promise<QuoteOverview[]> {
  const quotes: QuoteOverview[] = [];
  const seen = new Set<string>();
  let cursor: { createdAt: string; id: string } | null = null;
  while (true) {
    const { data, error } = await supabase.rpc("list_commercial_quotes_page", {
      p_page_size: 50, p_cursor_created_at: cursor?.createdAt ?? null, p_cursor_id: cursor?.id ?? null,
    });
    if (error) throw error;
    const rows = quotePageSchema.parse(data);
    quotes.push(...rows.filter((q) => !seen.has(q.id)).map((q): QuoteOverview => ({
      id: q.id, type: "commercial", repair_order_id: "", order_code: q.quote_code,
      customer_name: q.customer_name, customer_phone: q.customer_phone, version: 1, currency_code: q.currency_code,
      subtotal_amount: q.subtotal_amount, tax_amount: q.tax_amount, total_amount: q.total_amount,
      issued_at: q.created_at, expires_at: `${q.valid_until}T23:59:59-03:00`, created_at: q.created_at,
      decision: q.decision_event?.status ?? null, decision_at: q.decision_event?.occurred_at ?? null, lines: q.lines,
    })));
    rows.forEach((q) => seen.add(q.id));
    const last = rows.at(-1);
    if (rows.length < 50 || !last) return quotes;
    cursor = { createdAt: last.created_at, id: last.id };
  }
}
export async function decideCommercialQuote(id: string, decision: "approved" | "rejected", notes?: string): Promise<void> {
  const { error } = await supabase.rpc("record_commercial_quote_decision", {
    target_quote_id: id, decision, decision_notes: notes?.trim() || null,
    operation_key: `commercial-quote-decision-${id}`,
  });
  if (error) throw error;
}
