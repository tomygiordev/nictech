import { formatCurrency, formatDate } from "../../lib/formatters";
import type { ReportId } from "./api";

export type ColumnFormat = "text" | "date" | "number" | "currency" | "percent";

export type ReportColumnDef = {
  key: string;
  label: string;
  format: ColumnFormat;
};

export type ReportMetadata = {
  columns: readonly ReportColumnDef[];
  kpis: readonly ReportColumnDef[];
  chartKey: string | null;
  rowCurrencyKey?: string;
  monthlyAggregate?: boolean;
  hasWhatsAppAction?: boolean;
};

const numberFormatter = new Intl.NumberFormat("es-AR", {
  maximumFractionDigits: 2,
});

export function formatReportValue(
  value: string | number | null | undefined,
  format: ColumnFormat,
  currencyCode: string = "ARS",
): string {
  if (value === null || value === undefined) return "—";
  if (format === "text") return String(value);
  if (format === "date") return formatDate(value);

  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return "—";

  if (format === "currency") {
    const code = /^[A-Z]{3}$/.test(currencyCode) ? currencyCode : "ARS";
    return formatCurrency(numeric, code);
  }
  if (format === "percent") {
    return `${numberFormatter.format(numeric)}%`;
  }
  return numberFormatter.format(numeric);
}

export function formatReportRowCell(
  column: ReportColumnDef,
  row: Record<string, string | number | null>,
  meta: ReportMetadata,
): string {
  const rawCurrency = meta.rowCurrencyKey ? row[meta.rowCurrencyKey] : undefined;
  const currencyCode = typeof rawCurrency === "string" ? rawCurrency : "ARS";
  return formatReportValue(row[column.key], column.format, currencyCode);
}

const col = (key: string, label: string, format: ColumnFormat): ReportColumnDef => ({
  key,
  label,
  format,
});

export const REPORT_METADATA: Record<ReportId, ReportMetadata> = {
  sales: {
    columns: [
      col("day", "Día", "date"),
      col("origin", "Origen", "text"),
      col("payment_method", "Medio de pago", "text"),
      col("seller", "Vendedor", "text"),
      col("sales", "Ventas", "number"),
      col("revenue", "Facturación", "currency"),
    ],
    kpis: [
      col("sales", "Ventas", "number"),
      col("revenue", "Facturación", "currency"),
    ],
    chartKey: "revenue",
  },
  product_ranking: {
    columns: [
      col("product", "Producto", "text"),
      col("units", "Unidades", "number"),
      col("revenue", "Facturación", "currency"),
      col("profit", "Ganancia", "currency"),
    ],
    kpis: [
      col("units", "Unidades", "number"),
      col("revenue", "Facturación", "currency"),
      col("profit", "Ganancia", "currency"),
    ],
    chartKey: "revenue",
  },
  collections: {
    columns: [
      col("payment_method", "Medio de pago", "text"),
      col("installments", "Cuotas", "number"),
      col("collections", "Cobros", "number"),
      col("amount", "Importe", "currency"),
      col("surcharge", "Recargo", "currency"),
    ],
    kpis: [
      col("collections", "Cobros", "number"),
      col("amount", "Importe", "currency"),
      col("surcharge", "Recargo", "currency"),
    ],
    chartKey: "amount",
  },
  stock: {
    columns: [
      col("category", "Categoría", "text"),
      col("units", "Unidades", "number"),
      col("sale_value", "Valor a precio", "currency"),
      col("cost_value", "Valor a costo", "currency"),
      col("missing", "Faltantes", "number"),
      col("low_stock", "Stock bajo", "number"),
    ],
    kpis: [
      col("units", "Unidades", "number"),
      col("sale_value", "Valor a precio", "currency"),
      col("cost_value", "Valor a costo", "currency"),
      col("missing", "Faltantes", "number"),
      col("low_stock", "Stock bajo", "number"),
    ],
    chartKey: "sale_value",
  },
  purchases: {
    columns: [
      col("supplier", "Proveedor", "text"),
      col("receipts", "Recepciones", "number"),
      col("units", "Unidades", "number"),
      col("cost", "Costo", "currency"),
    ],
    kpis: [
      col("receipts", "Recepciones", "number"),
      col("units", "Unidades", "number"),
      col("cost", "Costo", "currency"),
    ],
    chartKey: "cost",
  },
  supplier_payments: {
    columns: [
      col("supplier", "Proveedor", "text"),
      col("payments", "Pagos", "number"),
      col("amount", "Importe", "currency"),
    ],
    kpis: [
      col("payments", "Pagos", "number"),
      col("amount", "Importe", "currency"),
    ],
    chartKey: "amount",
  },
  cash_flow: {
    columns: [
      col("currency", "Moneda", "text"),
      col("income", "Ingresos", "currency"),
      col("expenses", "Gastos", "currency"),
      col("withdrawals", "Retiros", "currency"),
      col("refunds", "Reintegros", "currency"),
      col("net", "Neto", "currency"),
    ],
    kpis: [col("currencies", "Monedas", "number")],
    chartKey: "income",
    rowCurrencyKey: "currency",
  },
  cash: {
    columns: [
      col("currency", "Moneda", "text"),
      col("openings", "Aperturas", "number"),
      col("closings", "Cierres", "number"),
      col("opening_amount", "Apertura", "currency"),
      col("counted_amount", "Contado", "currency"),
      col("difference", "Diferencia", "currency"),
    ],
    kpis: [col("currencies", "Monedas", "number")],
    chartKey: "counted_amount",
    rowCurrencyKey: "currency",
  },
  profitability: {
    columns: [
      col("scope", "Nivel", "text"),
      col("product", "Producto", "text"),
      col("category", "Categoría", "text"),
      col("units", "Unidades", "number"),
      col("revenue", "Facturación", "currency"),
      col("cost", "Costo", "currency"),
      col("profit", "Ganancia", "currency"),
      col("markup", "Markup (%)", "percent"),
      col("margin", "Margen (%)", "percent"),
    ],
    kpis: [
      col("units", "Unidades", "number"),
      col("revenue", "Facturación", "currency"),
      col("cost", "Costo", "currency"),
      col("profit", "Ganancia", "currency"),
      col("markup", "Markup (%)", "percent"),
      col("margin", "Margen (%)", "percent"),
    ],
    chartKey: "revenue",
  },
  income_statement: {
    columns: [
      col("sales", "Ventas", "currency"),
      col("goods_cost", "Costo de mercadería", "currency"),
      col("gross_margin", "Margen bruto", "currency"),
      col("repair_income", "Cobros de taller", "currency"),
      col("parts_cost", "Costo de repuestos", "currency"),
      col("labor_cost", "Costo de mano de obra", "currency"),
      col("shipping_income", "Envíos cobrados", "currency"),
      col("shipping_cost", "Costo de envíos", "currency"),
      col("expenses", "Gastos", "currency"),
      col("result", "Resultado", "currency"),
      col("excluded", "Registros sin conversión", "number"),
    ],
    kpis: [
      col("sales", "Ventas", "currency"),
      col("goods_cost", "Costo de mercadería", "currency"),
      col("gross_margin", "Margen bruto", "currency"),
      col("repair_income", "Cobros de taller", "currency"),
      col("parts_cost", "Costo de repuestos", "currency"),
      col("labor_cost", "Costo de mano de obra", "currency"),
      col("shipping_income", "Envíos cobrados", "currency"),
      col("shipping_cost", "Costo de envíos", "currency"),
      col("expenses", "Gastos", "currency"),
      col("result", "Resultado", "currency"),
      col("excluded", "Registros sin conversión", "number"),
    ],
    chartKey: "sales",
  },
  monthly_comparison: {
    columns: [
      col("month", "Mes", "text"),
      col("category", "Categoría", "text"),
      col("units", "Unidades", "number"),
      col("revenue", "Facturación", "currency"),
    ],
    kpis: [
      col("units", "Unidades", "number"),
      col("revenue", "Facturación", "currency"),
    ],
    chartKey: "revenue",
    monthlyAggregate: true,
  },
  shipping: {
    columns: [
      col("day", "Día", "date"),
      col("shipments", "Envíos", "number"),
      col("charged", "Cobrado", "currency"),
      col("cost", "Costo", "currency"),
      col("profit", "Ganancia", "currency"),
    ],
    kpis: [
      col("shipments", "Envíos", "number"),
      col("charged", "Cobrado", "currency"),
      col("cost", "Costo", "currency"),
      col("profit", "Ganancia", "currency"),
    ],
    chartKey: "charged",
  },
  birthdays: {
    columns: [
      col("customer", "Cliente", "text"),
      col("phone", "Teléfono", "text"),
      col("birthday", "Cumpleaños", "date"),
    ],
    kpis: [col("customers", "Clientes", "number")],
    chartKey: null,
    hasWhatsAppAction: true,
  },
  quotes: {
    columns: [
      col("source", "Origen", "text"),
      col("issued", "Emitidos", "number"),
      col("approved", "Aprobados", "number"),
      col("rejected", "Rechazados", "number"),
      col("conversion", "Conversión (%)", "percent"),
    ],
    kpis: [
      col("issued", "Emitidos", "number"),
      col("approved", "Aprobados", "number"),
      col("rejected", "Rechazados", "number"),
      col("conversion", "Conversión (%)", "percent"),
    ],
    chartKey: "issued",
  },
  workshop: {
    columns: [
      col("status", "Estado", "text"),
      col("technician", "Técnico", "text"),
      col("orders", "Órdenes", "number"),
      col("overdue", "Atrasadas", "number"),
      col("average_days", "Promedio (días)", "number"),
    ],
    kpis: [
      col("orders", "Órdenes", "number"),
      col("overdue", "Atrasadas", "number"),
      col("average_days", "Promedio (días)", "number"),
    ],
    chartKey: "orders",
  },
};
