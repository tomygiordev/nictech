import { useState, type ReactNode } from "react";
import { FormError } from "../../components/erp/FormFeedback";
import { toUserMessage } from "../../lib/errors";
import { supabase } from "../../lib/supabase";
import {
  getRepairTestTemplateVersion,
  listRepairOrders,
  listRepairPayments,
  listRepairTestRuns,
} from "./api";
import {
  getReceiptFormat,
  printRepairReceipt,
  printRepairSticker,
  receiptFormatKey,
  type ReceiptFormat,
} from "./printing";
import type { RepairPrintData } from "./RepairReceiptPrint";

async function loadPrintData(orderId: string, kind: "receipt" | "sticker"): Promise<RepairPrintData> {
  const order = (await listRepairOrders()).find((item) => item.id === orderId);
  if (!order) throw new Error("No se encontró la orden para imprimir.");
  const basic: RepairPrintData = {
    orderId: order.id,
    orderCode: order.order_code,
    trackingCode: order.public_tracking_code,
    openedAt: order.opened_at,
    shopName: "Nictech",
    branchName: "Sucursal",
    customerName: order.customer_name,
    customerPhone: order.customer_phone,
    equipment: `${order.equipment_type} ${order.brand_snapshot} ${order.model_snapshot}`,
    fault: order.reported_fault,
    accessories: order.intake_accessories,
    condition: order.intake_condition,
    checklist: "Sin registro",
    technician: order.assigned_name,
    dueAt: order.due_at,
  };
  if (kind === "sticker") return basic;
  const [branchResult, organizationResult, identifiersResult, runs, payments] = await Promise.all([
    supabase.from("branches").select("name,address,phone").eq("id", order.branch_id).maybeSingle(),
    supabase.from("organizations").select("display_name").eq("id", order.organization_id).maybeSingle(),
    supabase.rpc("get_customer_equipment_identifiers", { target_equipment_id: order.equipment_id }),
    listRepairTestRuns(order.id),
    listRepairPayments(order.id),
  ]);
  const run = runs.find((item) => item.kind === "intake");
  const template = run ? await getRepairTestTemplateVersion(run.template_version_id) : null;
  const failures = run?.results.filter((item) => item.result === "fail") ?? [];
  const checklist = run
    ? failures.length
      ? failures
          .map(
            (item) =>
              template?.definition.find((entry) => entry.key === item.item_key)?.label ?? item.item_key,
          )
          .join(", ")
      : "Todo OK"
    : order.intake_notes?.startsWith("Checklist de ingreso no realizado:")
      ? order.intake_notes
      : "Sin registro";
  const addressValue = branchResult.data?.address;
  const address =
    typeof addressValue === "string"
      ? addressValue
      : addressValue && typeof addressValue === "object" && !Array.isArray(addressValue)
        ? Object.values(addressValue)
            .filter((value): value is string => typeof value === "string")
            .join(", ")
        : "";
  const identifier = identifiersResult.data?.[0];
  const total = payments.reduce((sum, payment) => sum + payment.amount_base, 0);
  return {
    ...basic,
    shopName: organizationResult.data?.display_name || "Nictech",
    branchName: branchResult.data?.name || "Sucursal",
    address,
    phone: branchResult.data?.phone,
    identifier: identifier?.imei || identifier?.serial_number,
    checklist,
    advance: total ? `$ ${total.toLocaleString("es-AR")}` : undefined,
  };
}

type Props = { orderId: string; children?: ReactNode; primaryReceipt?: boolean };

export function RepairPrintActions({ orderId, children, primaryReceipt = false }: Props) {
  const [format, setFormat] = useState<ReceiptFormat>(getReceiptFormat);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const print = async (kind: "receipt" | "sticker") => {
    setBusy(true);
    setError(null);
    try {
      const data = await loadPrintData(orderId, kind);
      if (kind === "receipt") await printRepairReceipt(data, format);
      else setError(await printRepairSticker(data));
    } catch (cause) {
      setError(toUserMessage(cause, "No se pudo preparar la impresión."));
    } finally {
      setBusy(false);
    }
  };

  const changeFormat = (value: ReceiptFormat) => {
    setFormat(value);
    localStorage.setItem(receiptFormatKey, value);
  };

  return (
    <div className="repair-print-actions">
      <label>
        Formato del recibo
        <select
          className="erp-form-input"
          value={format}
          onChange={(event) => changeFormat(event.target.value as ReceiptFormat)}
        >
          <option value="80mm">Térmica 80 mm</option>
          <option value="58mm">Térmica 58 mm</option>
          <option value="A4">A4</option>
        </select>
      </label>
      <div className="repair-print-actions__buttons">
        <button
          type="button"
          className={primaryReceipt ? "btn-primary" : "btn-secondary"}
          disabled={busy}
          onClick={() => void print("receipt")}
        >
          Imprimir recibo
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void print("sticker")}>
          Imprimir sticker
        </button>
        {children}
      </div>
      {busy && <p className="repair-muted">Preparando impresión…</p>}
      <FormError message={error} />
    </div>
  );
}
