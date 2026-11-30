import type { ReportData, ReportId } from "./api";
import { formatReportValue, REPORT_METADATA, type ColumnFormat } from "./metadata";

export type ChartPoint = { label: string; fullLabel: string; value: number };
export type ChartModel = {
  title: string;
  seriesLabel: string;
  format: ColumnFormat;
  currency: string;
  points: ChartPoint[];
};
export type ChartResult =
  | { kind: "none" }
  | { kind: "mixed-currency" }
  | { kind: "chart"; model: ChartModel };

type Row = ReportData["rows"][number];

/** Informes de una sola fila ancha: se grafican sus componentes en lugar de una serie. */
const COMPONENT_KEYS: Partial<Record<ReportId, readonly string[]>> = {
  income_statement: ["sales", "goods_cost", "gross_margin", "repair_income", "parts_cost", "labor_cost",
    "shipping_income", "shipping_cost", "expenses", "result"],
  cash_flow: ["income", "expenses", "withdrawals", "refunds", "net"],
  cash: ["opening_amount", "counted_amount", "difference"],
};

const LABEL_KEYS: Partial<Record<ReportId, readonly string[]>> = {
  sales: ["day"], shipping: ["day"], monthly_comparison: ["month"], collections: ["payment_method"],
  product_ranking: ["product"], stock: ["category"], purchases: ["supplier"], supplier_payments: ["supplier"],
  profitability: ["product", "category", "scope"], quotes: ["source"], workshop: ["status"],
};

const dayFormatter = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", timeZone: "UTC" });
const longDayFormatter = new Intl.DateTimeFormat("es-AR", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});
const monthFormatter = new Intl.DateTimeFormat("es-AR", { month: "short", year: "2-digit", timeZone: "UTC" });
const longMonthFormatter = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });

const toNumber = (value: string | number | null | undefined): number => {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
};

export function describeDay(value: string): { label: string; fullLabel: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return { label: value, fullLabel: value };
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return { label: dayFormatter.format(date).replace(".", ""), fullLabel: longDayFormatter.format(date) };
}

export function describeMonth(value: string): { label: string; fullLabel: string } {
  const match = /^(\d{4})-(\d{2})/.exec(value);
  if (!match) return { label: value, fullLabel: value };
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return { label: monthFormatter.format(date).replace(".", ""), fullLabel: longMonthFormatter.format(date) };
}

function distinctCurrencies(rows: readonly Row[], key: string | undefined): string[] {
  if (!key) return [];
  return [...new Set(rows.map((row) => String(row[key] ?? "ARS")))];
}

export function buildChartModel(id: ReportId, data: ReportData): ChartResult {
  const meta = REPORT_METADATA[id];
  const chartColumn = meta.chartKey ? meta.columns.find((column) => column.key === meta.chartKey) : undefined;
  if (!chartColumn || data.rows.length === 0) return { kind: "none" };

  const codes = distinctCurrencies(data.rows, meta.rowCurrencyKey);
  if (codes.length > 1) return { kind: "mixed-currency" };
  const currency = codes[0] && /^[A-Z]{3}$/.test(codes[0]) ? codes[0] : "ARS";

  const components = COMPONENT_KEYS[id];
  if (components) {
    const source = data.rows[0];
    const points = components.flatMap((key) => {
      const column = meta.columns.find((item) => item.key === key);
      if (!column || source[key] === null || source[key] === undefined) return [];
      return [{ label: column.label, fullLabel: column.label, value: toNumber(source[key]) }];
    });
    if (points.length === 0) return { kind: "none" };
    return { kind: "chart", model: { title: "Composición", seriesLabel: "Importe", format: "currency", currency, points } };
  }

  const labelKeys = LABEL_KEYS[id] ?? [];
  const isDay = id === "sales" || id === "shipping";
  const isMonth = id === "monthly_comparison";
  const totals = new Map<string, number>();
  for (const row of data.rows) {
    const found = labelKeys.map((name) => row[name]).find((value) => value !== null && value !== undefined && value !== "");
    const label = found === undefined ? "Sin dato" : String(found);
    totals.set(label, (totals.get(label) ?? 0) + toNumber(row[chartColumn.key]));
  }
  let entries = [...totals];
  if (isDay || isMonth) entries.sort((a, b) => a[0].localeCompare(b[0]));
  else entries = entries.sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (isMonth) entries = entries.slice(-12);

  const points = entries.map(([raw, value]) => {
    const names = isDay ? describeDay(raw) : isMonth ? describeMonth(raw) : { label: raw, fullLabel: raw };
    return { ...names, value };
  });
  return {
    kind: "chart",
    model: { title: chartColumn.label, seriesLabel: chartColumn.label, format: chartColumn.format, currency, points },
  };
}

export function formatChartValue(model: ChartModel, value: number): string {
  return formatReportValue(value, model.format, model.currency);
}
