import { describe, expect, it, vi } from "vitest";
import { createCommercialQuote, decideCommercialQuote, getCommercialQuoteOptions, listCommercialQuotes } from "./commercialApi";
const mock = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("../../lib/supabase", () => ({ supabase: { rpc: mock.rpc, from: mock.from } }));
describe("API de presupuestos comerciales", () => {
  it("envía la vigencia, el cliente libre, la clave y las líneas a la RPC", async () => {
    mock.rpc.mockReset().mockResolvedValue({ data: "quote-id", error: null });
    const input = { branchId: "branch", customerId: null, customerName: "Ana", customerPhone: "123",
      validUntil: "2026-12-05", operationKey: "stable-key", lines: [{ kind: "free_concept" as const, product_id: null,
        description: "Armado", quantity: 1, unit_price: 500, tax_rate_percent: 0 }] };
    expect(await createCommercialQuote(input)).toBe("quote-id");
    expect(mock.rpc).toHaveBeenCalledWith("create_commercial_quote", { target_branch_id: "branch", target_customer_id: null,
      customer_name: "Ana", customer_phone: "123", quote_currency: "ARS", valid_until: "2026-12-05",
      notes: null, lines: input.lines, operation_key: "stable-key" });
  });
  it("reutiliza la clave de decisión entre intentos", async () => {
    mock.rpc.mockReset().mockResolvedValue({ data: "event", error: null });
    await decideCommercialQuote("quote-1", "approved", " ok ");
    await decideCommercialQuote("quote-1", "approved", " ok ");
    expect(mock.rpc.mock.calls[0]).toEqual(mock.rpc.mock.calls[1]);
    expect(mock.rpc).toHaveBeenCalledWith("record_commercial_quote_decision", {
      target_quote_id: "quote-1", decision: "approved", decision_notes: "ok",
      operation_key: "commercial-quote-decision-quote-1",
    });
  });
  it("interpreta opciones y combina cabecera, líneas y estado", async () => {
    mock.rpc.mockReset().mockResolvedValue({ data: { branches: [], customers: [], products: [] }, error: null });
    expect(await getCommercialQuoteOptions()).toEqual({ branches: [], customers: [], products: [] });
    mock.rpc.mockResolvedValueOnce({ data: [{
      id: "q", quote_code: "PRES-1", customer_name: "Ana", customer_phone: null,
      currency_code: "ARS", valid_until: "2026-12-05", subtotal_amount: 500, tax_amount: 0,
      total_amount: 500, created_at: "2026-11-28T12:00:00Z",
      lines: [{ id: "l", line_number: 1, kind: "free_concept", description: "Armado",
        quantity: 1, unit_price: 500, tax_rate_percent: 0, tax_amount: 0, line_total: 500 }],
      decision_event: { status: "approved", occurred_at: "2026-11-28" },
    }], error: null });
    const [quote] = await listCommercialQuotes();
    expect(quote).toMatchObject({ type: "commercial", order_code: "PRES-1", decision: "approved",
      expires_at: "2026-12-05T23:59:59-03:00", lines: [expect.objectContaining({ description: "Armado" })] });
  });
});
