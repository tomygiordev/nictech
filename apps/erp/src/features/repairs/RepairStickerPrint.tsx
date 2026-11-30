import type { RepairPrintData } from "./RepairReceiptPrint";

export function RepairStickerPrint({ data, qr }: { data: RepairPrintData; qr: string }) {
  return <article className="sticker"><div><strong className="order-code">{data.orderCode}</strong>
    <p>{data.customerName}</p><p>{data.equipment}</p>
    <p>{new Date(data.openedAt).toLocaleDateString("es-AR")}</p></div>
    <img src={qr} alt="QR de orden" />
  </article>;
}
