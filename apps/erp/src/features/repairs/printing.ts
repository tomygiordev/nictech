import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import QRCode from "qrcode";
import { recordRepairLabelPrint } from "./api";
import { RepairReceiptPrint, type RepairPrintData } from "./RepairReceiptPrint";
import { RepairStickerPrint } from "./RepairStickerPrint";

export type ReceiptFormat = "80mm" | "58mm" | "A4";
export const receiptFormatKey = "erp.print.receiptFormat";
export const stickerFormatKey = "erp.print.stickerFormat";

export function getReceiptFormat(): ReceiptFormat {
  const stored = localStorage.getItem(receiptFormatKey);
  return stored === "58mm" || stored === "A4" ? stored : "80mm";
}

export function getStickerFormat(): string {
  const stored = localStorage.getItem(stickerFormatKey);
  return stored && /^\d{2,3}x\d{2,3}mm$/.test(stored) ? stored : "50x25mm";
}

async function printDocument(content: string, pageSize: string): Promise<void> {
  const frame = document.createElement("iframe");
  frame.title = "Impresión de reparación";
  frame.className = "repair-print-frame";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const target = frame.contentWindow;
  if (!doc || !target) {
    frame.remove();
    throw new Error("No se pudo preparar la impresión.");
  }
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: ${pageSize}; margin: 3mm; }
    * { box-sizing: border-box; }
    body { color:#000; background:#fff; font: 9pt Arial,sans-serif; margin:0; overflow-wrap:anywhere; }
    h1,h2,p { margin:0 0 2mm; } h1 { font-size:14pt; } h2 { font-size:10pt; }
    .receipt__header, .receipt__order, .receipt__qr { text-align:center; }
    .receipt__header, .receipt__order, .receipt__table, .receipt__terms { border-bottom:1px dashed #000; }
    .receipt__header, .receipt__order, .receipt__terms { padding:2mm 0; }
    .receipt__order strong { font-size:15pt; overflow-wrap:anywhere; }
    .receipt__table { width:100%; table-layout:fixed; border-collapse:collapse; margin:2mm 0; }
    .receipt__table th, .receipt__table td { text-align:left; vertical-align:top; padding:1mm 0; }
    .receipt__table th { width:35%; padding-right:2mm; }
    .receipt__signature { margin:12mm 0 4mm; overflow-wrap:anywhere; }
    .receipt__qr img { display:block; width:28mm; height:28mm; margin:1mm auto; }
    .sticker { display:flex; align-items:center; justify-content:space-between; gap:1mm; font-size:7pt; }
    .sticker p { margin:0; } .sticker img { width:17mm; height:17mm; } .order-code { font-size:12pt; }
  </style></head><body>${content}</body></html>`);
  doc.close();
  const images = Array.from(doc.images);
  target.addEventListener("afterprint", () => frame.remove(), { once: true });
  window.setTimeout(() => frame.remove(), 120000);
  await Promise.all(
    images.map((image) =>
      typeof image.decode === "function" ? image.decode().catch(() => undefined) : Promise.resolve(),
    ),
  );
  target.focus();
  target.print();
}

export async function printRepairReceipt(data: RepairPrintData, format = getReceiptFormat()): Promise<void> {
  const url = `https://nictech.com.ar/seguimiento?codigo=${encodeURIComponent(data.trackingCode)}`;
  const qr = await QRCode.toDataURL(url, { margin: 1 });
  const markup = renderToStaticMarkup(createElement(RepairReceiptPrint, { data, qr }));
  await printDocument(markup, format === "A4" ? "A4" : `${format} 297mm`);
}

export async function printRepairSticker(data: RepairPrintData): Promise<string | null> {
  const format = getStickerFormat();
  const qr = await QRCode.toDataURL(data.orderCode, { margin: 1 });
  const markup = renderToStaticMarkup(createElement(RepairStickerPrint, { data, qr }));
  const [width, height] = format.replace("mm", "").split("x");
  await printDocument(markup, `${width}mm ${height}mm`);
  try {
    await recordRepairLabelPrint(data.orderId, "repair_sticker", 1, format);
    return null;
  } catch {
    return "Se abrió la impresión, pero no se pudo registrar el sticker.";
  }
}
