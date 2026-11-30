import { useContext, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { ChevronLeft, ChevronRight, Globe, Receipt, Search, Store, TrendingUp, Wallet, Wrench } from "lucide-react";
import { ErpAuthContext } from "../../auth/ErpAuthContext";
import { KpiCard, Modal, StatePanel, WorkspaceHeader } from "../../components/erp/WorkspaceUi";
import { toUserMessage } from "../../lib/errors";
import { formatCurrency, formatDateTime } from "../../lib/formatters";
import { supabase } from "../../lib/supabase";
import { SaleDeliveries } from "./SaleDeliveries";
import "./sales.css";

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
  occurred_at: z.string().optional(),
  branch_name: z.string().nullable().optional(),
  total_amount: z.number().optional(),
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

const PAGE_SIZE = 20;
const ORIGIN_PILLS: Array<{ id: Origin; label: string }> = [
  { id: "", label: "Todos" },
  { id: "mostrador", label: "Mostrador" },
  { id: "web", label: "Web" },
  { id: "reparacion", label: "Reparación" },
];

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

function OriginIcon({ origin }: { origin: string }) {
  if (origin === "web") return <Globe size={14} aria-hidden />;
  if (origin === "reparacion") return <Wrench size={14} aria-hidden />;
  return <Store size={14} aria-hidden />;
}

/** Resumen de la página cargada: la RPC no devuelve totales del período. */
function summarizeRows(rows: Row[]) {
  const valid = rows.filter((row) => row.status_label !== "cancelled");
  const ars = valid.filter((row) => row.currency_code === "ARS");
  const revenue = ars.reduce((sum, row) => sum + row.total_amount, 0);
  return {
    revenue,
    otherCurrency: valid.length - ars.length,
    cancelled: rows.length - valid.length,
    average: ars.length > 0 ? revenue / ars.length : 0,
    web: valid.filter((row) => row.origin === "web").length,
    counter: valid.filter((row) => row.origin === "mostrador").length,
    repair: valid.filter((row) => row.origin === "reparacion").length,
  };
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
        p_page_size: PAGE_SIZE,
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
  const summary = useMemo(() => summarizeRows(rows), [rows]);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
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
      {!loading && !error && (
        <div className="kpi-grid" aria-label="Resumen de ventas">
          <KpiCard
            icon={Wallet}
            iconVariant="green"
            label="Facturación"
            value={formatCurrency(summary.revenue, "ARS")}
            sublabel={`En esta página${summary.otherCurrency > 0 ? ` · sin ${summary.otherCurrency} en otra moneda` : ""}${summary.cancelled > 0 ? ` · sin ${summary.cancelled} anuladas` : ""}`}
          />
          <KpiCard
            icon={Receipt}
            iconVariant="navy"
            label="Ventas del período"
            value={total}
            sublabel={`${rows.length} en esta página`}
          />
          <KpiCard
            icon={TrendingUp}
            iconVariant="purple"
            label="Ticket promedio"
            value={formatCurrency(summary.average, "ARS")}
            sublabel="En esta página, en ARS"
          />
          <KpiCard
            icon={Globe}
            iconVariant="amber"
            label="Web vs mostrador"
            value={`${summary.web} / ${summary.counter}`}
            sublabel={`Reparaciones: ${summary.repair} · en esta página`}
          />
        </div>
      )}

      <section className="flow-card" aria-labelledby="sales-filters-title">
        <div className="flow-card__header">
          <div>
            <h2 id="sales-filters-title" className="flow-card__title">Filtros</h2>
            <p className="flow-card__subtitle">Acotá el período, el origen y el medio de pago de las ventas.</p>
          </div>
        </div>
        <div className="sales-filters">
          <div className="sales-filters__top">
            <div className="web-filter-pills" role="group" aria-label="Origen">
              {ORIGIN_PILLS.map((pill) => (
                <button
                  key={pill.id || "all"}
                  type="button"
                  aria-pressed={origin === pill.id}
                  className={`btn-pill ${origin === pill.id ? "btn-pill--active" : ""}`}
                  onClick={() => change(setOrigin, pill.id)}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <div className="flow-search-pill web-search-box">
              <Search size={15} aria-hidden />
              <input
                type="search"
                aria-label="Búsqueda"
                placeholder="Comprobante, cliente o sucursal"
                value={search}
                onChange={(e) => change(setSearch, e.target.value)}
              />
            </div>
          </div>
          <div className="sales-filters__grid">
            <label className="erp-form-group">
              Desde
              <input type="date" className="erp-form-input" value={from} onChange={(e) => change(setFrom, e.target.value)} />
            </label>
            <label className="erp-form-group">
              Hasta
              <input type="date" className="erp-form-input" value={to} onChange={(e) => change(setTo, e.target.value)} />
            </label>
            <label className="erp-form-group">
              Método de pago
              <select className="erp-form-input" value={method} onChange={(e) => change(setMethod, e.target.value)}>
                <option value="">Todos</option>
                {methods.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </section>

      {loading ? (
        <StatePanel type="loading" message="Cargando ventas…" />
      ) : error ? (
        <StatePanel type="error" message={error} />
      ) : rows.length === 0 ? (
        <StatePanel type="empty" title="Sin ventas" message="No hay ventas para los filtros seleccionados." />
      ) : (
        <section className="flow-card" aria-label="Listado de ventas">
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
                      <td>
                        <span className="sales-origin-cell">
                          <OriginIcon origin={row.origin} />
                          {formatOriginLabel(row.origin)}
                        </span>
                      </td>
                      <td><span className="sales-ref">{row.reference_code}</span></td>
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
          <div className="sales-footer">
            <span>
              Mostrando {rows.length} de {total} resultados (Página {page} de {totalPages})
            </span>
            <div className="sales-footer__nav">
              <button type="button" className="pag-btn" disabled={page === 1} onClick={() => setPage(page - 1)}>
                <ChevronLeft size={14} /> Anterior
              </button>
              <button type="button" className="pag-btn" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                Siguiente <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </section>
      )}

      <Modal isOpen={!!selected} onClose={() => setSelected(null)} title="Detalle de venta" maxWidth="640px">
        {detailError ? (
          <StatePanel type="error" message={detailError} />
        ) : !detail ? (
          <StatePanel type="loading" message="Cargando detalle…" />
        ) : (
          <div className="sale-detail">
            <header className="sale-detail__header">
              <div>
                <span className="sale-detail__eyebrow">Comprobante</span>
                <strong className="sale-detail__number">{detail.document?.document_number ?? "Sin comprobante"}</strong>
                <span className="sale-detail__date">{formatDateTime(detail.occurred_at ?? selected?.occurred_at ?? "")}</span>
              </div>
              {selected && (
                <span className={getRowStatus({ ...selected, status_label: detailStatus ?? selected.status_label, payment_state: detail.payment_state ?? selected.payment_state }).className}>
                  {detailStatus === "cancelled" ? "Venta anulada" : getRowStatus({ ...selected, status_label: detailStatus ?? selected.status_label, payment_state: detail.payment_state ?? selected.payment_state }).label}
                </span>
              )}
            </header>

            <dl className="sale-detail__summary sale-detail__summary--4">
              <div className="sale-detail__stat">
                <dt>Cliente</dt>
                <dd>{detail.customer.display_name}</dd>
              </div>
              <div className="sale-detail__stat">
                <dt>Origen</dt>
                <dd>{selected ? formatOriginLabel(selected.origin) : "—"}</dd>
              </div>
              <div className="sale-detail__stat">
                <dt>Sucursal</dt>
                <dd>{detail.branch_name ?? "—"}</dd>
              </div>
              <div className="sale-detail__stat sale-detail__stat--total">
                <dt>Total</dt>
                <dd>{formatCurrency(detail.total_amount ?? selected?.total_amount ?? 0, currencyCode)}</dd>
              </div>
            </dl>

            <section className="sale-detail__section">
              <h3 className="sale-detail__title">Ítems comerciales</h3>
              {detail.items.length === 0 ? (
                <p className="sale-detail__empty">Sin ítems registrados.</p>
              ) : (
                <div className="sale-detail__table flow-table-wrapper">
                  <table className="flow-table">
                    <thead>
                      <tr><th>Producto</th><th className="num">Cant.</th><th className="num">Precio unit.</th><th className="num">Subtotal</th></tr>
                    </thead>
                    <tbody>
                      {detail.items.map((item, index) => (
                        <tr key={index}>
                          <td>{item.description}</td>
                          <td className="num">{item.quantity}</td>
                          <td className="num">{formatCurrency(item.quantity > 0 ? item.line_total / item.quantity : item.line_total, currencyCode)}</td>
                          <td className="num"><span className="amount-val">{formatCurrency(item.line_total, currencyCode)}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {detail.operational_items.length > 0 && (
              <section className="sale-detail__section">
                <h3 className="sale-detail__title">Trabajos y repuestos operativos</h3>
                <div className="sale-detail__table flow-table-wrapper">
                  <table className="flow-table">
                    <thead><tr><th>Descripción</th><th className="num">Cant.</th></tr></thead>
                    <tbody>
                      {detail.operational_items.map((item, index) => (
                        <tr key={index}><td>{item.description}</td><td className="num">{item.quantity}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {selected?.record_type === "sale" && (
              <SaleDeliveries
                key={selected.record_id}
                saleId={selected.record_id}
                canDeliver={detailStatus !== "cancelled" && canCreateSales}
                reference={selected.reference_code}
                customer={detail.customer.display_name}
              />
            )}

            <section className="sale-detail__section">
              <h3 className="sale-detail__title">Pagos</h3>
              {detail.payments.length === 0 ? (
                <p className="sale-detail__empty">Sin pagos registrados.</p>
              ) : (
                <ul className="sale-detail__payments">
                  {detail.payments.map((payment, index) => {
                    const installments = payment.installment_count > 1 ? ` · ${payment.installment_count} cuotas` : "";
                    const surcharge = payment.surcharge_amount > 0
                      ? ` · Recargo ${formatCurrency(payment.surcharge_amount, payment.currency_code)}`
                      : "";
                    const paymentSummary = `${payment.method_name} · ${formatCurrency(payment.amount, payment.currency_code)}`
                      + `${installments}${surcharge}`;
                    return (
                      <li key={index} className="sale-detail__payment">
                        <span
                          style={
                            payment.reversed
                              ? { textDecoration: "line-through", color: "var(--text-muted)" }
                              : undefined
                          }
                        >
                          {paymentSummary}
                        </span>
                        {payment.reversed && <span className="flow-status-pill cancelled">Revertido</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="sale-detail__section">
              <h3 className="sale-detail__title">Envío</h3>
              <dl className="sale-detail__summary">
                <div className="sale-detail__stat">
                  <dt>Cobrado</dt>
                  <dd>{detail.shipping ? formatCurrency(detail.shipping.charged_amount_ars, "ARS") : "Sin envío"}</dd>
                </div>
                {detail.shipping?.internal_cost_ars != null && (
                  <div className="sale-detail__stat">
                    <dt>Costo del envío</dt>
                    <dd>{formatCurrency(detail.shipping.internal_cost_ars, "ARS")}</dd>
                  </div>
                )}
              </dl>
            </section>
          </div>
        )}
      </Modal>
    </div>
  );
}
