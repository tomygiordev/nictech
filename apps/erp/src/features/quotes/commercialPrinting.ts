import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formatCurrency, formatDate } from "../../lib/formatters";
import type { QuoteOverview } from "./api";

export function commercialQuoteMarkup(quote: QuoteOverview): string {
  return renderToStaticMarkup(createElement("article", null,
    createElement("h1", null, "Nictech · Presupuesto comercial"),
    createElement("p", null, `Número: ${quote.order_code}`),
    createElement("p", null, `Cliente: ${quote.customer_name}`),
    createElement("p", null, `Teléfono: ${quote.customer_phone || "No informado"}`),
    createElement("p", null, `Válido hasta: ${quote.expires_at ? formatDate(quote.expires_at) : "Sin vencimiento"}`),
    createElement("table", null,
      createElement("thead", null, createElement("tr", null,
        ...["Descripción", "Cantidad", "Precio", "Total"].map((label) => createElement("th", { key: label }, label)))),
      createElement("tbody", null, ...quote.lines.map((line) => createElement("tr", { key: line.id },
        createElement("td", null, line.description), createElement("td", null, line.quantity),
        createElement("td", null, formatCurrency(line.unit_price, quote.currency_code)),
        createElement("td", null, formatCurrency(line.line_total, quote.currency_code)))))),
    createElement("p", null, `Total: ${formatCurrency(quote.total_amount, quote.currency_code)}`)));
}
export function printCommercialQuote(quote: QuoteOverview): void {
  const frame = document.createElement("iframe");
  frame.title = "Impresión de presupuesto";
  frame.className = "repair-print-frame";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const target = frame.contentWindow;
  if (!doc || !target) { frame.remove(); throw new Error("No se pudo preparar la impresión."); }
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 12mm; } body { color: #000; background: #fff; font: 11pt Arial, sans-serif; }
    table { width: 100%; border-collapse: collapse; } th, td { text-align: left; border-bottom: 1px solid #999; padding: 5px; }
  </style></head><body>${commercialQuoteMarkup(quote)}</body></html>`);
  doc.close();
  target.addEventListener("afterprint", () => frame.remove(), { once: true });
  window.setTimeout(() => frame.remove(), 120000);
  target.focus(); target.print();
}
