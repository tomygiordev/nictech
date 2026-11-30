import {
  Banknote, Cake, CalendarRange, FileText, Landmark, Package, PiggyBank, Receipt,
  ShoppingBag, ShoppingCart, Trophy, Truck, TrendingUp, Wallet, Wrench, type LucideIcon,
} from "lucide-react";
import type { ReportId } from "./api";

export type ReportEntry = { id: ReportId; label: string; hint: string; icon: LucideIcon };
export type ReportGroup = { title: string; reports: ReportEntry[] };

export const REPORT_GROUPS: ReportGroup[] = [
  { title: "Ventas y cobros", reports: [
    { id: "sales", label: "Ventas", hint: "Facturación por día, origen y vendedor", icon: ShoppingCart },
    { id: "product_ranking", label: "Ranking de productos", hint: "Lo más vendido y su ganancia", icon: Trophy },
    { id: "collections", label: "Cobros", hint: "Medios de pago, cuotas y recargos", icon: Wallet },
  ] },
  { title: "Stock", reports: [
    { id: "stock", label: "Stock por categoría", hint: "Unidades, valor y faltantes", icon: Package },
  ] },
  { title: "Compras y proveedores", reports: [
    { id: "purchases", label: "Compras", hint: "Recepciones y costo por proveedor", icon: ShoppingBag },
    { id: "supplier_payments", label: "Pagos a proveedores", hint: "Importes pagados en el período", icon: Receipt },
  ] },
  { title: "Caja y egresos", reports: [
    { id: "cash_flow", label: "Ingresos y egresos", hint: "Entradas, gastos y neto por moneda", icon: Banknote },
    { id: "cash", label: "Cajas", hint: "Aperturas, cierres y diferencias", icon: PiggyBank },
  ] },
  { title: "Resultados", reports: [
    { id: "profitability", label: "Beneficio, markup y margen", hint: "Rentabilidad por producto", icon: TrendingUp },
    { id: "income_statement", label: "Estado de resultados", hint: "Ventas, costos, gastos y resultado", icon: Landmark },
    { id: "monthly_comparison", label: "Comparativo mensual", hint: "Últimos 12 meses de facturación", icon: CalendarRange },
    { id: "shipping", label: "Envíos", hint: "Cobrado, costo y ganancia", icon: Truck },
  ] },
  { title: "Clientes", reports: [
    { id: "birthdays", label: "Cumpleaños", hint: "Clientes que cumplen años", icon: Cake },
    { id: "quotes", label: "Presupuestos", hint: "Emitidos, aprobados y conversión", icon: FileText },
  ] },
  { title: "Taller", reports: [
    { id: "workshop", label: "Órdenes de taller", hint: "Estado, técnicos y atrasos", icon: Wrench },
  ] },
];

export const REPORT_ENTRIES: ReportEntry[] = REPORT_GROUPS.flatMap((group) => group.reports);

export function getReportEntry(id: ReportId): ReportEntry {
  return REPORT_ENTRIES.find((entry) => entry.id === id) ?? REPORT_ENTRIES[0];
}

