import { useContext, useEffect, useState } from "react";
import { z } from "zod";
import { ErpAuthContext } from "../../auth/ErpAuthContext";
import { Modal, StatePanel, WorkspaceHeader } from "../../components/erp/WorkspaceUi";
import { toUserMessage } from "../../lib/errors";
import { formatCurrency, formatDateTime } from "../../lib/formatters";
import { supabase } from "../../lib/supabase";
import { SaleDeliveries } from "./SaleDeliveries";

const rowSchema = z.object({
  record_type: z.enum(["sale", "repair"]),
  record_id: z.string(),
  origin: z.string(),
  reference_code: z.string(),
  occurred_at: z.string(),
  customer_name: z.string(),
  currency_code: z.string(),
  total_amount: z.number(),
  status_label: z.string().default("confirmed"),
  payment_state: z.string().default("paid"),
});
const listSchema = z.object({
  rows: z.array(rowSchema),
  total_count: z.number(),
});
const detailSchema = z.object({
  status_label: z.string().optional(),
  payment_state: z.string().optional(),
  customer: z.object({ display_name: z.string() }),
  document: z.object({ document_number: z.string().nullable() }).nullable(),
  shipping: z.object({
    charged_amount_ars: z.number(),
    internal_cost_ars: z.number().nullable(),
  }).nullable(),
  items: z.array(z.object({
    description: z.string(),
    quantity: z.number(),
    line_total: z.number(),
  })),
  operational_items: z.array(z.object({ description: z.string(), quantity: z.number() })).default([]),
  payments: z.array(z.object({
    method_name: z.string(),
    amount: z.number(),
    currency_code: z.string().default("ARS"),
    installment_count: z.number(),
    surcharge_amount: z.number(),
    reversed: z.boolean().default(false),
  })),
});

type Row = z.infer<typeof rowSchema>;
type Detail = z.infer<typeof detailSchema>;
type Origin = "" | "mostrador" | "web" | "reparacion";

const ORIGIN_LABELS: Record<string, string> = {
  mostrador: "Mostrador",
  web: "Web",
  reparacion: "Reparación",
};

function formatOriginLabel(origin: string): string {
  return ORIGIN_LABELS[origin] ?? origin;
}

function getRowStatus(row: Row): { label: string; className: string } {
  if (row.status_label === "cancelled") {
    return { label: "Anulada", className: "flow-status-pill cancelled" };
  }
  if (row.record_type === "repair") {
    return { label: row.status_label || "Reparación", className: "flow-status-pill completed" };
  }
  if (row.payment_state === "partial") {
    return { label: "Pago parcial", className: "flow-status-pill pending" };
  }
  if (row.payment_state === "unpaid") {
    return { label: "Impaga", className: "flow-status-pill pending" };
  }
  return { label: "Confirmada", className: "flow-status-pill confirmed" };
}

export function SalesWorkspace() {
  const auth = useContext(ErpAuthContext);
  const canCreateSales = auth ? auth.hasPermission("sales.create") : false;
  const [origin, setOrigin] = useState<Origin>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [method, setMethod] = useState("");
  const [methods, setMethods] = useState<Array<{ id: string; name: string }>>([]);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Row | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const result = await supabase.rpc("list_commercial_sales_payment_methods", {});
      const parsed = z.array(z.object({ id: z.string(), name: z.string() })).safeParse(result.data);
      if (active && !result.error && parsed.success) setMethods(parsed.data);
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void (async () => {
      const result = await supabase.rpc("list_commercial_sales", {
        p_origin: origin || null,
        p_date_from: from || null,
        p_date_to: to || null,
        p_search: debouncedSearch.trim() || null,
        p_payment_method_id: method || null,
        p_page: page,
        p_page_size: 20,
      });
      if (!active) return;
      if (result.error) {
        setError(toUserMessage(result.error, "No se pudieron cargar las ventas."));
        setLoading(false);
        return;
      }
      const parsed = listSchema.safeParse(result.data);
      if (!parsed.success) {
        setError("No se pudo interpretar la lista de ventas.");
        setLoading(false);
        return;
      }
      setRows(parsed.data.rows);
      setTotal(parsed.data.total_count);
      setLoading(false);
    })();
    return () => { active = false; };
  }, [origin, from, to, debouncedSearch, method, page]);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    setDetail(null);
    setDetailError("");
    void (async () => {
      const result = await supabase.rpc("get_commercial_sale_detail", {
        p_record_type: selected.record_type,
        p_record_id: selected.record_id,
      });
      if (!active) return;
      if (result.error) {
        setDetailError(toUserMessage(result.error, "No se pudo cargar el detalle de la venta."));
        return;
      }
      const parsed = detailSchema.safeParse(result.data);
      if (!parsed.success) {
        setDetailError("No se pudo interpretar el detalle.");
        return;
      }
      setDetail(parsed.data);
    })();
    return () => { active = false; };
  }, [selected]);

  const change = <T,>(setter: (value: T) => void, value: T) => {
    setter(value);
    setPage(1);
  };
  const detailStatus = detail?.status_label ?? selected?.status_label;
  const currencyCode = selected?.currency_code ?? "ARS";

  return (
    <div className="flow-dashboard">
      <WorkspaceHeader
        title="Ventas"
        description="Ventas de mostrador, web y reparaciones"
        badge={`${total} resultados`}
        badgeTone="neutral"
      />
      <div className="flow-card" style={{ padding: "16px" }}>
        <div className="erp-form-row">
          <label className="erp-field-label">
            Desde
            <input
              type="date"
              className="erp-form-input"
              value={from}
              onChange={(e) => change(setFrom, e.target.value)}
            />
          </label>
          <label className="erp-field-label">
            Hasta
            <input
              type="date"
              className="erp-form-input"
              value={to}
              onChange={(e) => change(setTo, e.target.value)}
            />
          </label>
          <label className="erp-field-label">
            Origen
            <select
              className="erp-form-input"
              value={origin}
              onChange={(e) => change(setOrigin, e.target.value as Origin)}
            >
              <option value="">Todos</option>
              <option value="mostrador">Mostrador</option>
              <option value="web">Web</option>
              <option value="reparacion">Reparación</option>
            </select>
          </label>
          <label className="erp-field-label">
            Método de pago
            <select
              className="erp-form-input"
              value={method}
              onChange={(e) => change(setMethod, e.target.value)}
            >
              <option value="">Todos</option>
              {methods.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
          <label className="erp-field-label">
            Búsqueda
            <input
              type="text"
              className="erp-form-input"
              placeholder="Comprobante, cliente o sucursal"
              value={search}
              onChange={(e) => change(setSearch, e.target.value)}
            />
          </label>
        </div>
      </div>

      {loading ? (
        <StatePanel type="loading" message="Cargando ventas…" />
      ) : error ? (
        <StatePanel type="error" message={error} />
      ) : rows.length === 0 ? (
        <StatePanel type="empty" message="No hay ventas para los filtros seleccionados." />
      ) : (
        <div className="flow-card">
          <div className="flow-table-wrapper">
            <table className="flow-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Origen</th>
                  <th>Referencia</th>
                  <th>Cliente</th>
                  <th>Estado</th>
                  <th className="num">Total</th>
                  <th className="text-right">Detalle</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const status = getRowStatus(row);
                  const isCancelled = row.status_label === "cancelled";
                  return (
                    <tr key={`${row.record_type}-${row.record_id}`}>
                      <td className="nowrap">{formatDateTime(row.occurred_at)}</td>
                      <td>{formatOriginLabel(row.origin)}</td>
                      <td>{row.reference_code}</td>
                      <td>{row.customer_name}</td>
                      <td><span className={status.className}>{status.label}</span></td>
                      <td className="num">
                        <span
                          className="amount-val"
                          style={isCancelled ? { textDecoration: "line-through", color: "var(--text-muted)" } : undefined}
                        >
                          {formatCurrency(row.total_amount, row.currency_code)}
                        </span>
                      </td>
                      <td className="text-right">
                        <button type="button" className="btn-secondary" onClick={() => setSelected(row)}>
                          Ver detalle
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
        <button type="button" className="btn-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
          Anterior
        </button>
        <span>Página {page} · {total} resultados</span>
        <button
          type="button"
          className="btn-secondary"
          disabled={page * 20 >= total}
          onClick={() => setPage(page + 1)}
        >
          Siguiente
        </button>
      </div>

      <Modal isOpen={!!selected} onClose={() => setSelected(null)} title="Detalle de venta" maxWidth="640px">
        {detailError ? (
          <StatePanel type="error" message={detailError} />
        ) : !detail ? (
          <StatePanel type="loading" message="Cargando detalle…" />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {detailStatus === "cancelled" && (
              <div><span className="flow-status-pill cancelled">Venta anulada</span></div>
            )}
            <p style={{ margin: 0 }}>Cliente: {detail.customer.display_name}</p>
            <p style={{ margin: 0 }}>Comprobante: {detail.document?.document_number ?? "Sin comprobante"}</p>
            <h3 style={{ margin: "4px 0 0" }}>Ítems comerciales</h3>
            {detail.items.length === 0 ? (
              <p style={{ margin: 0, color: "var(--text-muted)" }}>Sin ítems registrados.</p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: "20px" }}>
                {detail.items.map((item, index) => (
                  <li key={index}>
                    {item.description} · {item.quantity} · {formatCurrency(item.line_total, currencyCode)}
                  </li>
                ))}
              </ul>
            )}
            {detail.operational_items.length > 0 && <>
              <h3 style={{ margin: "4px 0 0" }}>Trabajos y repuestos operativos</h3>
              <ul style={{ margin: 0, paddingLeft: "20px" }}>
                {detail.operational_items.map((item, index) => (
                  <li key={index}>{item.description} · {item.quantity}</li>
                ))}
              </ul>
            </>}
            {selected?.record_type === "sale" && (
              <SaleDeliveries
                key={selected.record_id}
                saleId={selected.record_id}
                canDeliver={detailStatus !== "cancelled" && canCreateSales}
                reference={selected.reference_code}
                customer={detail.customer.display_name}
              />
            )}
            <h3 style={{ margin: "4px 0 0" }}>Pagos</h3>
            {detail.payments.length === 0 ? (
              <p style={{ margin: 0, color: "var(--text-muted)" }}>Sin pagos registrados.</p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: "20px" }}>
                {detail.payments.map((payment, index) => {
                  const installments = payment.installment_count > 1 ? ` · ${payment.installment_count} cuotas` : "";
                  const surcharge = payment.surcharge_amount > 0
                    ? ` · Recargo ${formatCurrency(payment.surcharge_amount, payment.currency_code)}`
                    : "";
                  const summary = `${payment.method_name} · ${formatCurrency(payment.amount, payment.currency_code)}`
                    + `${installments}${surcharge}`;
                  return (
                    <li key={index} style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span
                        style={
                          payment.reversed
                            ? { textDecoration: "line-through", color: "var(--text-muted)" }
                            : undefined
                        }
                      >
                        {summary}
                      </span>
                      {payment.reversed && <span className="flow-status-pill cancelled">Revertido</span>}
                    </li>
                  );
                })}
              </ul>
            )}
            <p style={{ margin: 0 }}>
              Envío: {detail.shipping ? formatCurrency(detail.shipping.charged_amount_ars, "ARS") : "Sin envío"}
            </p>
            {detail.shipping?.internal_cost_ars != null && (
              <p style={{ margin: 0 }}>Costo del envío: {formatCurrency(detail.shipping.internal_cost_ars, "ARS")}</p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
