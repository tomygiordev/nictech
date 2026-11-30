import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Modal } from "../../components/erp/WorkspaceUi";
import { formatDateTime } from "../../lib/formatters";
import { supabase } from "../../lib/supabase";
import { toUserMessage } from "../../lib/errors";
import { printDeliveryReceipt } from "./deliveryPrinting";

const statusSchema = z.object({
  lines: z.array(z.object({ sale_line_id: z.string().uuid(), description: z.string(),
    sold: z.number(), delivered: z.number(), pending: z.number() })),
  deliveries: z.array(z.object({ id: z.string().uuid(), delivered_at: z.string(), notes: z.string().nullable(),
    lines: z.array(z.object({ description: z.string(), delivered: z.number(), pending: z.number() })) })),
});
type Status = z.infer<typeof statusSchema>;
const deliveryFormSchema = z.object({
  quantities: z.record(z.string(), z.string()), notes: z.string().trim().max(2000),
}).superRefine((form, context) => {
  const numbers = Object.values(form.quantities);
  if (!numbers.some((item) => Number(item) > 0)) {
    context.addIssue({ code: "custom", message: "Ingresá al menos una cantidad a entregar." });
  }
  if (numbers.some((item) => item !== "" && (!/^\d+(?:\.\d{1,4})?$/.test(item) || !Number.isFinite(Number(item))))) {
    context.addIssue({ code: "custom", message: "Ingresá cantidades válidas con hasta cuatro decimales." });
  }
});

export function SaleDeliveries({ saleId, reference, customer, canDeliver = true }: {
  saleId: string; reference: string; customer: string; canDeliver?: boolean;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const operation = useRef<{ fingerprint: string; key: string } | null>(null);
  const load = useCallback(async () => {
    const result = await supabase.rpc("get_sale_delivery_status", { target_sale_id: saleId });
    if (result.error) throw result.error;
    setStatus(statusSchema.parse(result.data));
  }, [saleId]);
  useEffect(() => {
    setError("");
    void load().catch((err: unknown) => setError(toUserMessage(err, "No se pudieron cargar las entregas.")));
  }, [load]);
  const submit = async () => {
    const parsed = deliveryFormSchema.safeParse({ quantities, notes });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Datos inválidos."); return; }
    if (!status) return;
    const lines = status.lines.flatMap((line) => {
      const quantity = Number(parsed.data.quantities[line.sale_line_id] || 0);
      return quantity > 0 ? [{ sale_line_id: line.sale_line_id, quantity }] : [];
    });
    if (lines.some((line) => line.quantity > (status.lines.find((item) => item.sale_line_id === line.sale_line_id)?.pending ?? 0))) {
      setError("La cantidad no puede superar lo pendiente."); return;
    }
    const fingerprint = JSON.stringify({ saleId, lines, notes: parsed.data.notes });
    if (operation.current?.fingerprint !== fingerprint) operation.current = { fingerprint, key: crypto.randomUUID() };
    setSaving(true); setError("");
    try {
      const result = await supabase.rpc("record_sale_partial_delivery", {
        target_sale_id: saleId, lines, operation_key: operation.current.key, notes: parsed.data.notes || null,
      });
      if (result.error) throw result.error;
      await load();
      operation.current = null; setOpen(false); setQuantities({}); setNotes("");
    } catch (err) { setError(toUserMessage(err, "No se pudo registrar la entrega.")); }
    finally { setSaving(false); }
  };
  return <section className="sale-detail__section">
    <h3 className="sale-detail__title">Entregas</h3>
    {error && !open && <p role="alert" className="sale-detail__empty">{error}</p>}
    {!status && !error && <p className="sale-detail__empty">Cargando entregas…</p>}
    {status && <>
      <div className="sale-detail__table flow-table-wrapper">
        <table className="flow-table">
          <thead><tr>
            <th>Producto</th><th className="num">Vendido</th><th className="num">Entregado</th><th className="num">Pendiente</th>
          </tr></thead>
          <tbody>{status.lines.map((line) => <tr key={line.sale_line_id}>
            <td>{line.description}</td>
            <td className="num">{line.sold}</td>
            <td className="num"><span className={`flow-status-pill ${line.delivered > 0 ? "completed" : "neutral"}`}>{line.delivered}</span></td>
            <td className="num"><span className={`flow-status-pill ${line.pending > 0 ? "pending" : "completed"}`}>{line.pending}</span></td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="sale-detail__actions">
        <button type="button" className="btn-secondary" disabled={!canDeliver || !status.lines.some((line) => line.pending > 0)}
          onClick={() => { setError(""); setOpen(true); }}>Registrar entrega parcial</button>
      </div>
      {status.deliveries.length > 0 && <ul className="sale-detail__payments">
        {status.deliveries.map((delivery) => {
          const formattedDate = formatDateTime(delivery.delivered_at);
          return <li key={delivery.id} className="sale-detail__payment">
            <span className="sale-detail__grow">{formattedDate}</span>
            <button type="button" className="btn-secondary" onClick={() => printDeliveryReceipt({
              reference, customer, date: formattedDate, notes: delivery.notes, lines: delivery.lines,
            })}>Imprimir recibo de entrega</button></li>;
        })}
      </ul>}
      <Modal isOpen={open} onClose={() => { if (!saving) setOpen(false); }} title="Registrar entrega parcial" maxWidth="520px">
        <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          {status.lines.filter((line) => line.pending > 0).map((line) => <label key={line.sale_line_id}>
            {line.description} · Pendiente {line.pending}
            <input type="number" min="0" max={line.pending} step="0.0001" value={quantities[line.sale_line_id] ?? ""}
              onChange={(event) => setQuantities({ ...quantities, [line.sale_line_id]: event.target.value })} />
          </label>)}
          <label>Observaciones<textarea value={notes} maxLength={2000} onChange={(event) => setNotes(event.target.value)} /></label>
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="btn-primary" disabled={saving}>Guardar entrega</button>
        </form>
      </Modal>
    </>}
  </section>;
}
