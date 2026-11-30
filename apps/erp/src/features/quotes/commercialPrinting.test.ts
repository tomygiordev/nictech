import { afterEach, describe, expect, it, vi } from "vitest";
import { commercialQuoteMarkup, printCommercialQuote } from "./commercialPrinting";
import type { QuoteOverview } from "./api";
const quote: QuoteOverview = { type: "commercial", id: "1", repair_order_id: "", order_code: "PRES-1",
  customer_name: "Ana <script>alert(1)</script>", customer_phone: "123", version: 1, currency_code: "ARS",
  subtotal_amount: 500, tax_amount: 0, total_amount: 500, issued_at: "2026-11-28T12:00:00Z",
  expires_at: "2026-12-05T23:59:59-03:00", created_at: "2026-11-28T12:00:00Z", decision: null, decision_at: null,
  lines: [{ id: "line", line_number: 1, kind: "free_concept", description: "Armado", quantity: 1,
    unit_price: 500, tax_rate_percent: 0, tax_amount: 0, line_total: 500 }] };
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); document.querySelectorAll("iframe").forEach((f) => f.remove()); });
describe("Impresión comercial", () => {
  it("escapa datos y escribe un documento imprimible en un iframe", () => {
    vi.useFakeTimers();
    const markup = commercialQuoteMarkup(quote);
    expect(markup).toContain("Armado");
    expect(markup).toContain("&lt;script&gt;");
    expect(markup).not.toContain("<script>");
    const original = document.body.appendChild.bind(document.body);
    const print = vi.fn();
    vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      const result = original(node);
      if (node instanceof HTMLIFrameElement && node.contentWindow) {
        node.contentWindow.focus = vi.fn(); node.contentWindow.print = print;
      }
      return result;
    });
    printCommercialQuote(quote);
    const frame = document.querySelector<HTMLIFrameElement>("iframe[title='Impresión de presupuesto']");
    expect(frame?.contentDocument?.body.textContent).toContain("PRES-1");
    expect(frame?.contentDocument?.body.textContent).toContain("Armado");
    expect(print).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(document.querySelector("iframe")).toBeNull();
  });
});
