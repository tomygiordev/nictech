import { useContext, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ErpModuleId } from "@nictech/domain";
import { ErpAuthContext } from "../../auth/ErpAuthContext";
import { WorkspaceHeader, WorkspaceModuleTabs } from "../../components/erp/WorkspaceUi";
import { fetchReport, listReportOptions, type ReportData, type ReportId } from "./api";
import { formatReportRowCell, formatReportValue, REPORT_METADATA } from "./metadata";
import { getBirthdayRange, getDateShortcut, serializeCsv, type DateShortcut } from "./utils";

const groups: { title: string; reports: { label: string; id: ReportId }[] }[] = [
  { title: "Ventas y cobros", reports: [
    { label: "Ventas", id: "sales" }, { label: "Ranking de productos", id: "product_ranking" },
    { label: "Cobros", id: "collections" },
  ] },
  { title: "Stock", reports: [{ label: "Stock por categoría", id: "stock" }] },
  { title: "Compras y proveedores", reports: [{ label: "Compras", id: "purchases" },
    { label: "Pagos a proveedores", id: "supplier_payments" }] },
  { title: "Caja y egresos", reports: [
    { label: "Ingresos y egresos", id: "cash_flow" }, { label: "Cajas", id: "cash" },
  ] },
  { title: "Resultados", reports: [{ label: "Beneficio, markup y margen", id: "profitability" },
    { label: "Estado de resultados", id: "income_statement" },
    { label: "Comparativo mensual", id: "monthly_comparison" }, { label: "Envíos", id: "shipping" }] },
  { title: "Clientes", reports: [{ label: "Cumpleaños", id: "birthdays" },
    { label: "Presupuestos", id: "quotes" }] },
  { title: "Taller", reports: [{ label: "Órdenes de taller", id: "workshop" }] },
];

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
    "td,th{border:1px solid #888;padding:5px;text-align:left}svg{max-height:150px}";
  doc.head.appendChild(style);
  doc.body.appendChild(element.cloneNode(true));
  target.addEventListener("afterprint", () => frame.remove(), { once: true });
  window.setTimeout(() => frame.remove(), 120000);
  target.focus();
  target.print();
}

function ReportView({ data, id }: { data: ReportData; id: ReportId }) {
  const meta = REPORT_METADATA[id];
  const monthly = Boolean(meta.monthlyAggregate);
  const chartColumn = meta.chartKey ? meta.columns.find((column) => column.key === meta.chartKey) ?? null : null;
  const monthlyValues = new Map<string, number>();
  if (monthly) {
    data.rows.forEach((row) => {
      const month = String(row.month ?? "");
      monthlyValues.set(month, (monthlyValues.get(month) ?? 0) + Number(row.revenue ?? 0));
    });
  }
  const chartRows: ReportData["rows"] = monthly
    ? [...monthlyValues].map(([month, revenue]) => ({ month, revenue }))
    : data.rows.slice(0, 10);
  const chartKey = chartColumn?.key ?? "";
  const maximum = Math.max(1, ...chartRows.map((row) => Number(row[chartKey]) || 0));
  const hasTotals = Object.keys(data.totals).length > 0;

  return <>
    <div className="reports-kpis">
      {meta.kpis.map((kpi) => (
        <div className="flow-card reports-kpi" key={kpi.key}>
          <span>{kpi.label}</span>
          <strong>{formatReportValue(data.kpis[kpi.key], kpi.format)}</strong>
        </div>
      ))}
    </div>
    {chartColumn && data.rows.length > 0 && (
      <svg className="reports-chart" viewBox="0 0 600 120" role="img" aria-label={`Gráfico de ${chartColumn.label}`}>
        {chartRows.slice(0, monthly ? 12 : 10).map((row, index) => {
          const barHeight = Math.max(0, Number(row[chartColumn.key]) || 0) / maximum * 100;
          return (
            <rect key={index} x={index * (monthly ? 50 : 60) + 4} y={110 - barHeight}
              width={monthly ? 40 : 48} height={barHeight} />
          );
        })}
      </svg>
    )}
    <div className="reports-table-wrap">
      <table className="reports-table">
        <thead>
          <tr>
            {meta.columns.map((column) => <th key={column.key}>{column.label}</th>)}
            {meta.hasWhatsAppAction && <th>Contacto</th>}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row, index) => (
            <tr key={index}>
              {meta.columns.map((column) => (
                <td key={column.key}>{formatReportRowCell(column, row, meta)}</td>
              ))}
              {meta.hasWhatsAppAction && (
                <td>
                  {typeof row.phone === "string" && row.phone.replace(/\D/g, "") && (
                    <a href={`https://wa.me/${row.phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer">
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
            <tr>
              {meta.columns.map((column, index) => {
                if (index === 0) {
                  if (column.key in data.totals) {
                    return <td key={column.key}>{`Total: ${formatReportValue(data.totals[column.key], column.format)}`}</td>;
                  }
                  if (id === "birthdays" && "customers" in data.totals) {
                    return <td key={column.key}>{`Total: ${formatReportValue(data.totals.customers, "number")}`}</td>;
                  }
                  return <td key={column.key}>Total</td>;
                }
                return (
                  <td key={column.key}>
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
    {data.rows.length === 0 && <p>No hay datos para los filtros seleccionados.</p>}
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
  const title = useMemo(
    () => groups.flatMap((group) => group.reports).find((report) => report.id === id)?.label ?? "Informe",
    [id],
  );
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
  const report = useQuery({
    queryKey: ["erp", "reports", id, filters],
    queryFn: () => fetchReport(id, filters),
    enabled: Boolean(range.from && range.to && range.from <= range.to),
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

  return <section className="reports-workspace">
    <WorkspaceHeader
      title="Informes"
      description="Consultá ventas, stock, compras, caja, resultados, clientes y taller."
    />
    {onSelectModule && (
      <WorkspaceModuleTabs
        moduleIds={["accounting", "profitability", "reports"]}
        activeModuleId={activeModuleId}
        onSelectModule={onSelectModule}
      />
    )}
    <div className="reports-layout">
      <nav className="flow-card reports-catalog" aria-label="Catálogo de informes">
        {groups.map((group) => (
          <div key={group.title}>
            <h3>{group.title}</h3>
            {group.reports.map((entry) => (
              <button
                key={entry.label}
                type="button"
                aria-current={entry.id === id ? "page" : undefined}
                onClick={() => {
                  setId(entry.id);
                  if (entry.id === "birthdays") setRange(getBirthdayRange("month"));
                }}
              >
                {entry.label}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <main className="reports-main">
        <div className="flow-card reports-filters">
          <div className="reports-shortcuts">
            {shortcuts.map(([shortcut, text]) => (
              <button className="btn-pill" type="button" key={shortcut} onClick={() => setRange(getDateShortcut(shortcut))}>
                {text}
              </button>
            ))}
          </div>
          <label>
            Desde
            <input type="date" value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} />
          </label>
          <label>
            Hasta
            <input type="date" value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} />
          </label>
          {id === "birthdays" && (
            <div className="reports-shortcuts">
              <button type="button" className="btn-pill" onClick={() => setRange(getBirthdayRange("week"))}>Esta semana</button>
              <button type="button" className="btn-pill" onClick={() => setRange(getBirthdayRange("month"))}>
                Este mes completo
              </button>
            </div>
          )}
          <label>
            Sucursal
            <select disabled={id === "birthdays"} value={branchId} onChange={(event) => setBranchId(event.target.value)}>
              <option value="">Todas</option>
              {visibleBranches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label>
            Categoría
            <select disabled={!categorySupported} value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
              <option value="">Todas</option>
              {options.data?.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          {options.isError && <p role="alert">No se pudieron cargar las opciones de filtros.</p>}
          {range.from > range.to && <p role="alert">La fecha inicial debe ser anterior a la final.</p>}
        </div>
        <div className="reports-actions">
          <button className="btn-secondary" type="button" disabled={!report.data} onClick={download}>Exportar CSV</button>
          <button
            className="btn-secondary"
            type="button"
            disabled={!report.data}
            onClick={() => { if (printable.current) printReport(printable.current); }}
          >
            Imprimir
          </button>
        </div>
        <div ref={printable}>
          <h2>{title}</h2>
          {id === "income_statement" && (
            <p>
              Los movimientos sin conversión quedan excluidos. No incluye cuentas a pagar ajenas a mercadería,
              asientos contables manuales ni intereses o mora de financiación.
            </p>
          )}
          {id === "income_statement" && typeof report.data?.totals.excluded === "number"
            && report.data.totals.excluded > 0 && (
              <p role="alert">
                Se excluyeron {report.data.totals.excluded} registros sin conversión a moneda base.
              </p>
            )}
          <p>
            {id === "stock" ? "Stock actual" : id === "monthly_comparison"
              ? `12 meses hasta ${range.to.slice(0, 7)}` : `${range.from} — ${range.to}`}
          </p>
          {report.isLoading && <p>Cargando informe…</p>}
          {report.isError && <p role="alert">No se pudo cargar el informe.</p>}
          {report.data && <ReportView data={report.data} id={id} />}
        </div>
      </main>
    </div>
  </section>;
}
