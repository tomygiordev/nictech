import { describe, expect, it } from "vitest";
import type { ReportId } from "./api";
import { formatReportRowCell, formatReportValue, REPORT_METADATA } from "./metadata";

const ALL_REPORT_IDS: ReportId[] = [
  "stock",
  "sales",
  "product_ranking",
  "collections",
  "cash",
  "purchases",
  "supplier_payments",
  "birthdays",
  "quotes",
  "workshop",
  "cash_flow",
  "profitability",
  "monthly_comparison",
  "shipping",
  "income_statement",
];

describe("report metadata & formatting", () => {
  it("define metadatos explícitos para los 15 informes", () => {
    expect(Object.keys(REPORT_METADATA).sort()).toEqual([...ALL_REPORT_IDS].sort());
    for (const id of ALL_REPORT_IDS) {
      const meta = REPORT_METADATA[id];
      expect(meta.columns.length).toBeGreaterThan(0);
      expect(meta.kpis.length).toBeGreaterThan(0);
      if (meta.chartKey) {
        expect(meta.columns.some((col) => col.key === meta.chartKey)).toBe(true);
      }
    }
  });

  it("formatea moneda es-AR, números, porcentajes, fechas y valores nulos", () => {
    const ars = formatReportValue(1584320.5, "currency", "ARS");
    expect(ars).toMatch(/ARS\s+1\.584\.320,50/);

    const usd = formatReportValue(1250, "currency", "USD");
    expect(usd).toMatch(/USD\s+1\.250,00/);

    expect(formatReportValue(12345.678, "number")).toBe("12.345,68");
    expect(formatReportValue(1200, "number")).toBe("1.200");
    expect(formatReportValue(33.33, "percent")).toBe("33,33%");
    expect(formatReportValue(50, "percent")).toBe("50%");
    expect(formatReportValue("2026-11-29", "date")).toBe("29/11/2026");
    expect(formatReportValue("Local", "text")).toBe("Local");
    expect(formatReportValue(null, "currency")).toBe("—");
    expect(formatReportValue(undefined, "percent")).toBe("—");
  });

  it("distingue la clave sales como cantidad en Ventas y como moneda en Estado de resultados", () => {
    const salesCol = REPORT_METADATA.sales.columns.find((col) => col.key === "sales");
    const incomeCol = REPORT_METADATA.income_statement.columns.find((col) => col.key === "sales");
    expect(salesCol?.format).toBe("number");
    expect(incomeCol?.format).toBe("currency");
  });

  it("no incluye columna fantasma Clientes en Cumpleaños", () => {
    expect(REPORT_METADATA.birthdays.columns.map((col) => col.key)).toEqual(["customer", "phone", "birthday"]);
    expect(REPORT_METADATA.birthdays.kpis.map((kpi) => kpi.key)).toEqual(["customers"]);
    expect(REPORT_METADATA.birthdays.hasWhatsAppAction).toBe(true);
    expect(REPORT_METADATA.birthdays.chartKey).toBeNull();
  });

  it("usa la moneda de la fila para Cajas e Ingresos y egresos", () => {
    const cashMeta = REPORT_METADATA.cash;
    const differenceCol = cashMeta.columns.find((col) => col.key === "difference")!;
    expect(formatReportRowCell(differenceCol, { currency: "USD", difference: -25.5 }, cashMeta)).toMatch(/-?USD\s+25,50|USD\s+-25,50/);

    const flowMeta = REPORT_METADATA.cash_flow;
    const incomeCol = flowMeta.columns.find((col) => col.key === "income")!;
    expect(formatReportRowCell(incomeCol, { currency: "EUR", income: 300 }, flowMeta)).toMatch(/EUR\s+300,00/);
  });
});
