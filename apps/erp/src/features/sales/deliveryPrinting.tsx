import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DeliveryReceiptContent, type DeliveryReceipt } from "./DeliveryReceiptContent";

export function printDeliveryReceipt(receipt: DeliveryReceipt): void {
  const frame = document.createElement("iframe");
  frame.title = "Impresión de entrega";
  frame.className = "repair-print-frame";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const target = frame.contentWindow;
  if (!doc || !target) { frame.remove(); throw new Error("No se pudo preparar la impresión."); }
  const content = renderToStaticMarkup(createElement(DeliveryReceiptContent, { receipt }));
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><style>
    body{font:12px Arial;color:#000} table{width:100%;border-collapse:collapse}
    th,td{border-bottom:1px solid #999;text-align:left;padding:6px}.signature{margin-top:45px}
    </style></head><body>${content}</body></html>`);
  doc.close();
  target.addEventListener("afterprint", () => frame.remove(), { once: true });
  window.setTimeout(() => frame.remove(), 120000);
  target.focus();
  target.print();
}
