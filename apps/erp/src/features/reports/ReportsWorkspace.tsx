import { useContext, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle, Coins, Download, Hash, Percent, Printer, TrendingUp, Wallet, type LucideIcon,
} from "lucide-react";
import type { ErpModuleId } from "@nictech/domain";
import { ErpAuthContext } from "../../auth/ErpAuthContext";
import {
  FeedbackAlert, KpiCard, StatePanel, WorkspaceHeader, WorkspaceModuleTabs, type KpiCardProps,
} from "../../components/erp/WorkspaceUi";
import { formatDate } from "../../lib/formatters";
import { fetchReport, listReportOptions, type ReportData, type ReportId } from "./api";
import { buildChartModel } from "./chartModel";
import { formatReportRowCell, formatReportValue, REPORT_METADATA, type ColumnFormat, type ReportColumnDef } from "./metadata";
import { REPORT_GROUPS, getReportEntry } from "./reportCatalog";
import { ReportChart } from "./ReportChart";
import { getBirthdayRange, getDateShortcut, serializeCsv, type DateShortcut } from "./utils";
import "./reports.css";

function printReport(element: HTMLElement): void {
  const frame = document.createElement("iframe");
  frame.title = "Impresión de informe";
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const target = frame.contentWindow;
  if (!doc || !target) { frame.remove(); throw new Error("No se pudo preparar la impresión."); }
  doc.open();
  doc.write("<!doctype html><html><head><meta charset='utf-8'><title>Informe Nictech</title></head><body></body></html>");
  doc.close();
  const style = doc.createElement("style");
  style.textContent = "body{font:12px Arial;color:#000}table{border-collapse:collapse;width:100%}" +
    "td,th{border:1px solid #888;padding:5px;text-align:left}td.num,th.num{text-align:right}" +
    "svg{max-height:150px}.reports-kpi-grid{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}" +
    ".flow-kpi-card{border:1px solid #888;padding:4px 8px}.flow-kpi-card__icon-box{display:none}" +
    ".flow-kpi-card__label{display:block;font-size:10px}.flow-kpi-card__sub{display:none}" +
    ".total-row td{font-weight:700}[data-print-hide]{display:none}" +
    ".flow-card__title::before{display:none}.flow-card__header{margin:8px 0}";
  doc.head.appendChild(style);
  doc.body.appendChild(element.cloneNode(true));
  target.addEventListener("afterprint", () => frame.remove(), { once: true });
  window.setTimeout(() => frame.remove(), 120000);
  target.focus();
  target.print();
}

type KpiVisual = { icon: LucideIcon; variant: NonNullable<KpiCardProps["iconVariant"]> };

const PROFIT_KEYS = new Set(["profit", "result", "gross_margin", "net", "margin", "markup", "conversion", "approved"]);
const ALERT_KEYS = new Set(["overdue", "missing", "low_stock", "excluded", "rejected", "difference"]);
const COST_KEYS = new Set(["cost", "goods_cost", "parts_cost", "labor_cost", "shipping_cost", "expenses", "surcharge"]);

function kpiVisual(kpi: ReportColumnDef): KpiVisual {
  if (ALERT_KEYS.has(kpi.key)) return { icon: AlertTriangle, variant: "rose" };
  if (PROFIT_KEYS.has(kpi.key)) return { icon: kpi.format === "percent" ? Percent : TrendingUp, variant: "green" };
  if (COST_KEYS.has(kpi.key)) return { icon: Coins, variant: "amber" };
  if (kpi.format === "currency") return { icon: Wallet, variant: "navy" };
  if (kpi.format === "percent") return { icon: Percent, variant: "purple" };
  return { icon: Hash, variant: "steel" };
}

const kpiSublabel = (format: ColumnFormat, id: ReportId): string => {
  if (id === "stock") return "Stock actual";
  if (format === "currency") return "Total del período";
  if (format === "percent") return "Sobre el período";
  return "Acumulado del período";
};

const isNumeric = (format: ColumnFormat) => format !== "text" && format !== "date";

function periodText(id: ReportId, range: { from: string; to: string }): string {
  if (id === "stock") return "Stock actual";
  if (id === "monthly_comparison") return `12 meses hasta ${range.to.slice(0, 7)}`;
  return `${formatDate(range.from)} — ${formatDate(range.to)}`;
}

function ReportView({ data, id }: { data: ReportData; id: ReportId }) {
  const meta = REPORT_METADATA[id];
  const chart = useMemo(() => buildChartModel(id, data), [id, data]);
  const hasTotals = Object.keys(data.totals).length > 0;
  const entry = getReportEntry(id);

  return <>
    {meta.kpis.length > 0 && (
      <div className="reports-kpi-grid">
        {meta.kpis.map((kpi) => {
          const visual = kpiVisual(kpi);
          return (
            <KpiCard
              key={kpi.key}
              icon={visual.icon}
              iconVariant={visual.variant}
              label={kpi.label}
              value={formatReportValue(data.kpis[kpi.key], kpi.format)}
              sublabel={kpiSublabel(kpi.format, id)}
            />
          );
        })}
      </div>
    )}
    {chart.kind === "chart" && (
      <section className="flow-card" aria-labelledby="reports-chart-title">
        <div className="flow-card__header">
          <div>
            <h3 className="flow-card__title" id="reports-chart-title">{entry.label}</h3>
            <p className="flow-card__subtitle">
              {chart.model.title === "Composición" ? "Composición del resultado del período" : `${chart.model.title} por período`}
            </p>
          </div>
        </div>
        <ReportChart model={chart.model} />
      </section>
    )}
    {chart.kind === "mixed-currency" && (
      <p className="reports-chart-note" data-print-hide>
        Hay importes en más de una moneda: se omite el gráfico para no mezclar monedas. Revisá el detalle de la tabla.
      </p>
    )}
    <section className="flow-card" aria-labelledby="reports-table-title">
      <div className="flow-card__header">
        <div>
          <h3 className="flow-card__title" id="reports-table-title">Detalle</h3>
          <p className="flow-card__subtitle">
            {data.rows.length === 1 ? "1 registro" : `${data.rows.length} registros`}
          </p>
        </div>
      </div>
      {data.rows.length === 0 ? (
        <StatePanel
          type="empty"
          title="Sin datos"
          message="No hay datos para los filtros seleccionados."
        />
      ) : (
        <div className="flow-table-wrapper">
          <table className="flow-table flow-table--dense reports-table">
            <thead>
              <tr>
                {meta.columns.map((column) => (
                  <th key={column.key} className={isNumeric(column.format) ? "num" : undefined}>{column.label}</th>
                ))}
                {meta.hasWhatsAppAction && <th>Contacto</th>}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, index) => (
                <tr key={index}>
                  {meta.columns.map((column) => (
                    <td key={column.key} className={isNumeric(column.format) ? "num" : undefined}>
                      {formatReportRowCell(column, row, meta)}
                    </td>
                  ))}
                  {meta.hasWhatsAppAction && (
                    <td>
                      {typeof row.phone === "string" && row.phone.replace(/\D/g, "") && (
                        <a
                          className="reports-whatsapp"
                          href={`https://wa.me/${row.phone.replace(/\D/g, "")}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          WhatsApp
                        </a>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            {hasTotals && (
              <tfoot>
                <tr className="total-row">
                  {meta.columns.map((column, index) => {
                    const className = isNumeric(column.format) ? "num" : undefined;
                    if (index === 0) {
                      if (column.key in data.totals) {
                        return <td key={column.key} className={className}>{`Total: ${formatReportValue(data.totals[column.key], column.format)}`}</td>;
                      }
                      if (id === "birthdays" && "customers" in data.totals) {
                        return <td key={column.key}>{`Total: ${formatReportValue(data.totals.customers, "number")}`}</td>;
                      }
                      return <td key={column.key}>Total</td>;
                    }
                    return (
                      <td key={column.key} className={className}>
                        {column.key in data.totals ? formatReportValue(data.totals[column.key], column.format) : ""}
                      </td>
                    );
                  })}
                  {meta.hasWhatsAppAction && <td />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </section>
  </>;
}

export function ReportsWorkspace({
  activeModuleId = "reports",
  onSelectModule,
}: {
  activeModuleId?: ErpModuleId;
  onSelectModule?: (id: ErpModuleId) => void;
} = {}) {
  const auth = useContext(ErpAuthContext);
  const [id, setId] = useState<ReportId>("sales");
  const [range, setRange] = useState(() => getDateShortcut("thisMonth"));
  const [branchId, setBranchId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const printable = useRef<HTMLDivElement>(null);
  const entry = getReportEntry(id);
  const title = entry.label;
  const categorySupported = !["collections", "cash", "cash_flow", "supplier_payments", "shipping",
    "income_statement", "birthdays", "quotes", "workshop"].includes(id);
  const filters = {
    from: range.from,
    to: range.to,
    branchId: id === "birthdays" ? null : branchId || null,
    categoryId: categorySupported ? categoryId || null : null,
  };
  const options = useQuery({ queryKey: ["erp", "reports", "options"], queryFn: listReportOptions });
  const visibleBranches = useMemo(() => {
    const branches = options.data?.branches ?? [];
    if (!auth || auth.branchIds.length === 0) return branches;
    const allowed = new Set(auth.branchIds);
    return branches.filter((branch) => allowed.has(branch.id));
  }, [auth, options.data?.branches]);
  const validRange = Boolean(range.from && range.to && range.from <= range.to);
  const report = useQuery({
    queryKey: ["erp", "reports", id, filters],
    queryFn: () => fetchReport(id, filters),
    enabled: validRange,
  });
  const download = () => {
    if (!report.data) return;
    const meta = REPORT_METADATA[id];
    const rows: (string | number | null | undefined)[][] = [
      meta.columns.map((column) => column.label),
      ...report.data.rows.map((row) => meta.columns.map((column) => row[column.key])),
    ];
    if (Object.keys(report.data.totals).length > 0) {
      rows.push(meta.columns.map((column, index) => {
        if (column.key in report.data.totals) return report.data.totals[column.key];
        if (index === 0) {
          return id === "birthdays" && "customers" in report.data.totals
            ? `Total: ${report.data.totals.customers}`
            : "Total";
        }
        return "";
      }));
    }
    const url = URL.createObjectURL(new Blob([serializeCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `informe-${id}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const shortcuts: [DateShortcut, string][] = [
    ["today", "Hoy"], ["thisMonth", "Este mes"], ["lastMonth", "Mes anterior"], ["thisYear", "Este año"],
  ];
  const sameRange = (candidate: { from: string; to: string }) =>
    candidate.from === range.from && candidate.to === range.to;
  const pill = (active: boolean) => `btn-pill${active ? " btn-pill--active" : ""}`;
  const period = periodText(id, range);
  const excluded = report.data?.totals.excluded;

  return <section className="flow-dashboard reports-workspace">
    <WorkspaceHeader
      title="Informes"
      badge={period}
      description="Consultá ventas, stock, compras, caja, resultados, clientes y taller."
    />
    {onSelectModule && (
      <WorkspaceModuleTabs
        moduleIds={["accounting", "profitability", "reports"]}
        activeModuleId={activeModuleId}
        onSelectModule={onSelectModule}
      />
    )}
    <div className="system-settings-layout reports-layout">
      <nav className="flow-card system-settings-nav reports-nav" aria-label="Catálogo de informes">
        {REPORT_GROUPS.map((group) => (
          <div key={group.title} role="group" aria-label={group.title}>
            <h3 className="reports-nav__group">{group.title}</h3>
            {group.reports.map((item) => {
              const Icon = item.icon;
              const selected = item.id === id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.label}
                  aria-current={selected ? "page" : undefined}
                  className={`system-settings-nav__item ${selected ? "is-active" : ""}`}
                  onClick={() => {
                    setId(item.id);
                    if (item.id === "birthdays") setRange(getBirthdayRange("month"));
                  }}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span className="system-settings-nav__text">
                    <strong>{item.label}</strong>
                    <small>{item.hint}</small>
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>
      <main className="reports-content">
        <section className="flow-card" aria-labelledby="reports-filters-title">
          <div className="flow-card__header">
            <div>
              <h3 className="flow-card__title" id="reports-filters-title">Filtros</h3>
              <p className="flow-card__subtitle">Elegí el período y el alcance del informe</p>
            </div>
            <div className="flow-card__tools">
              <button className="btn-secondary" type="button" disabled={!report.data} onClick={download}>
                <Download size={15} aria-hidden="true" /> Exportar CSV
              </button>
              <button
                className="btn-secondary"
                type="button"
                disabled={!report.data}
                onClick={() => { if (printable.current) printReport(printable.current); }}
              >
                <Printer size={15} aria-hidden="true" /> Imprimir
              </button>
            </div>
          </div>
          <div className="reports-shortcuts">
            {shortcuts.map(([shortcut, text]) => (
              <button
                className={pill(sameRange(getDateShortcut(shortcut)))}
                type="button"
                key={shortcut}
                onClick={() => setRange(getDateShortcut(shortcut))}
              >
                {text}
              </button>
            ))}
            {id === "birthdays" && (
              <>
                <button type="button" className={pill(sameRange(getBirthdayRange("week")))}
                  onClick={() => setRange(getBirthdayRange("week"))}>Esta semana</button>
                <button type="button" className={pill(sameRange(getBirthdayRange("month")))}
                  onClick={() => setRange(getBirthdayRange("month"))}>Este mes completo</button>
              </>
            )}
          </div>
          <div className="reports-filter-grid">
            <label className="erp-form-group">
              <span className="erp-form-label">Desde</span>
              <input className="erp-form-input" type="date" value={range.from}
                onChange={(event) => setRange({ ...range, from: event.target.value })} />
            </label>
            <label className="erp-form-group">
              <span className="erp-form-label">Hasta</span>
              <input className="erp-form-input" type="date" value={range.to}
                onChange={(event) => setRange({ ...range, to: event.target.value })} />
            </label>
            <label className="erp-form-group">
              <span className="erp-form-label">Sucursal</span>
              <select className="erp-form-input" disabled={id === "birthdays"} value={branchId}
                onChange={(event) => setBranchId(event.target.value)}>
                <option value="">Todas</option>
                {visibleBranches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="erp-form-group">
              <span className="erp-form-label">Categoría</span>
              <select className="erp-form-input" disabled={!categorySupported} value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}>
                <option value="">Todas</option>
                {options.data?.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          </div>
          {options.isError && <p className="reports-filter-error" role="alert">No se pudieron cargar las opciones de filtros.</p>}
          {range.from > range.to && <p className="reports-filter-error" role="alert">La fecha inicial debe ser anterior a la final.</p>}
        </section>
        <div ref={printable} className="reports-content">
          <div className="reports-notes">
            <h2 className="flow-card__title">{title}</h2>
            <p className="flow-card__subtitle">{period}</p>
          </div>
          {id === "income_statement" && (
            <FeedbackAlert
              type="info"
              message="Cómo se calcula"
              submessage="Los movimientos sin conversión quedan excluidos. No incluye cuentas a pagar ajenas a mercadería, asientos contables manuales ni intereses o mora de financiación."
            />
          )}
          {id === "income_statement" && typeof excluded === "number" && excluded > 0 && (
            <FeedbackAlert
              type="warning"
              message={`Se excluyeron ${excluded} registros sin conversión a moneda base.`}
            />
          )}
          {!validRange && (
            <StatePanel type="info" title="Rango de fechas inválido"
              message="Corregí las fechas para ver el informe." />
          )}
          {validRange && report.isLoading && (
            <StatePanel type="loading" title="Cargando informe" message="Cargando informe…" />
          )}
          {validRange && report.isError && (
            <StatePanel
              type="error"
              title="No se pudo cargar el informe"
              message="No se pudo cargar el informe. Probá de nuevo en unos segundos."
              action={<button type="button" className="btn-secondary" onClick={() => void report.refetch()}>Reintentar</button>}
            />
          )}
          {report.data && <ReportView data={report.data} id={id} />}
        </div>
      </main>
    </div>
  </section>;
}
