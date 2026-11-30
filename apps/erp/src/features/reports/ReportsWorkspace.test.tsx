import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@testing-library/jest-dom/vitest";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import type { ReportData, ReportId } from "./api";
import { buildChartModel, formatChartValue } from "./chartModel";
import { REPORT_METADATA } from "./metadata";
import { ReportsWorkspace } from "./ReportsWorkspace";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("../../lib/supabase", () => ({ supabase: { rpc: mocks.rpc, from: mocks.from } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const createClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const mockOptions = (
  branches = [{ id: "branch-1", name: "Centro" }, { id: "branch-2", name: "Norte" }],
  categories = [{ id: "cat-1", name: "Celulares" }],
) => {
  mocks.from.mockImplementation((table: string) => ({
    select: () => ({
      order: async () => ({ data: table === "branches" ? branches : categories, error: null }),
    }),
  }));
};

// Fixtures con claves desordenadas (como serializa jsonb en Postgres por longitud y orden alfabético).
const SCRAMBLED_FIXTURES: Record<ReportId, { button: string; data: ReportData; expectedCell: RegExp }> = {
  sales: {
    button: "Ventas",
    data: {
      kpis: { sales: 4, revenue: 1584320.5 },
      rows: [{ day: "2026-11-29", sales: 4, origin: "Local", seller: "Ana", revenue: 1584320.5, payment_method: "Transferencia" }],
      totals: { sales: 4, revenue: 1584320.5 },
    },
    expectedCell: /ARS\s+1\.584\.320,50/,
  },
  stock: {
    button: "Stock por categoría",
    data: {
      kpis: { units: 12, missing: 1, low_stock: 2, cost_value: 600000, sale_value: 950000 },
      rows: [{ units: 12, missing: 1, category: "Celulares", low_stock: 2, cost_value: 600000, sale_value: 950000 }],
      totals: { units: 12, missing: 1, low_stock: 2, cost_value: 600000, sale_value: 950000 },
    },
    expectedCell: /ARS\s+950\.000,00/,
  },
  product_ranking: {
    button: "Ranking de productos",
    data: {
      kpis: { units: 8, profit: 180000, revenue: 500000 },
      rows: [{ units: 8, profit: 180000, product: "iPhone 15", revenue: 500000 }],
      totals: { units: 8, profit: 180000, revenue: 500000 },
    },
    expectedCell: /ARS\s+180\.000,00/,
  },
  collections: {
    button: "Cobros",
    data: {
      kpis: { amount: 110000, surcharge: 10000, collections: 2 },
      rows: [{ amount: 110000, surcharge: 10000, collections: 2, installments: 3, payment_method: "Tarjeta" }],
      totals: { amount: 110000, surcharge: 10000, collections: 2 },
    },
    expectedCell: /ARS\s+10\.000,00/,
  },
  quotes: {
    button: "Presupuestos",
    data: {
      kpis: { issued: 10, approved: 6, rejected: 2, conversion: 60 },
      rows: [{ issued: 10, source: "Taller", approved: 6, rejected: 2, conversion: 60 }],
      totals: { issued: 10, approved: 6, rejected: 2, conversion: 60 },
    },
    expectedCell: /60%/,
  },
  workshop: {
    button: "Órdenes de taller",
    data: {
      kpis: { orders: 15, overdue: 2, average_days: 3.5 },
      rows: [{ orders: 15, status: "Reparación", overdue: 2, technician: "Luis", average_days: 3.5 }],
      totals: { orders: 15, overdue: 2, average_days: 3.5 },
    },
    expectedCell: /3,5/,
  },
  birthdays: {
    button: "Cumpleaños",
    data: {
      kpis: { customers: 2 },
      rows: [
        { phone: "+54 9 11 1234-5678", birthday: "2024-02-29", customer: "Ana" },
        { phone: null, birthday: "2024-02-28", customer: "Luis" },
      ],
      totals: { customers: 2 },
    },
    expectedCell: /29\/02\/2024/,
  },
  cash: {
    button: "Cajas",
    data: {
      kpis: { currencies: 2 },
      rows: [
        { closings: 1, currency: "ARS", openings: 2, difference: -500, counted_amount: 12000, opening_amount: 5000 },
        { closings: 1, currency: "USD", openings: 1, difference: 0, counted_amount: 250, opening_amount: 100 },
      ],
      totals: {},
    },
    expectedCell: /USD\s+250,00/,
  },
  cash_flow: {
    button: "Ingresos y egresos",
    data: {
      kpis: { currencies: 1 },
      rows: [{ net: 130000, income: 200000, refunds: 20000, currency: "ARS", expenses: 50000, withdrawals: 0 }],
      totals: {},
    },
    expectedCell: /ARS\s+50\.000,00/,
  },
  purchases: {
    button: "Compras",
    data: {
      kpis: { cost: 420000, units: 20, receipts: 3 },
      rows: [{ cost: 420000, units: 20, receipts: 3, supplier: "Mayorista Norte" }],
      totals: { cost: 420000, units: 20, receipts: 3 },
    },
    expectedCell: /ARS\s+420\.000,00/,
  },
  shipping: {
    button: "Envíos",
    data: {
      kpis: { cost: 3500, profit: 1500, charged: 5000, shipments: 4 },
      rows: [{ day: "2026-11-28", cost: 3500, profit: 1500, charged: 5000, shipments: 4 }],
      totals: { cost: 3500, profit: 1500, charged: 5000, shipments: 4 },
    },
    expectedCell: /ARS\s+5\.000,00/,
  },
  income_statement: {
    button: "Estado de resultados",
    data: {
      kpis: {
        sales: 1000000, result: 485000, excluded: 0, expenses: 50000,
        goods_cost: 600000, labor_cost: 25000, parts_cost: 50000,
        gross_margin: 400000, repair_income: 200000, shipping_cost: 20000, shipping_income: 30000,
      },
      rows: [{
        sales: 1000000, result: 485000, excluded: 0, expenses: 50000,
        goods_cost: 600000, labor_cost: 25000, parts_cost: 50000,
        gross_margin: 400000, repair_income: 200000, shipping_cost: 20000, shipping_income: 30000,
      }],
      totals: {
        sales: 1000000, result: 485000, excluded: 0, expenses: 50000,
        goods_cost: 600000, labor_cost: 25000, parts_cost: 50000,
        gross_margin: 400000, repair_income: 200000, shipping_cost: 20000, shipping_income: 30000,
      },
    },
    expectedCell: /ARS\s+485\.000,00/,
  },
  monthly_comparison: {
    button: "Comparativo mensual",
    data: {
      kpis: { units: 30, revenue: 750000 },
      rows: [{ month: "2026-11", units: 30, revenue: 750000, category: "Celulares" }],
      totals: { units: 30, revenue: 750000 },
    },
    expectedCell: /ARS\s+750\.000,00/,
  },
  profitability: {
    button: "Beneficio, markup y margen",
    data: {
      kpis: { cost: 600000, units: 10, margin: 40, markup: 66.67, profit: 400000, revenue: 1000000 },
      rows: [{
        cost: 600000, scope: "Producto", units: 10, margin: 40, markup: 66.67,
        profit: 400000, product: "iPhone 15", revenue: 1000000, category: "Celulares",
      }],
      totals: { cost: 600000, units: 10, margin: 40, markup: 66.67, profit: 400000, revenue: 1000000 },
    },
    expectedCell: /66,67%/,
  },
  supplier_payments: {
    button: "Pagos a proveedores",
    data: {
      kpis: { amount: 250000, payments: 3 },
      rows: [{ amount: 250000, payments: 3, supplier: "Mayorista Norte" }],
      totals: { amount: 250000, payments: 3 },
    },
    expectedCell: /ARS\s+250\.000,00/,
  },
};

const ALL_ENTRIES = (Object.keys(SCRAMBLED_FIXTURES) as ReportId[]).map((id) => ({
  id,
  rpc: `report_${id}`,
  ...SCRAMBLED_FIXTURES[id],
}));

describe("Cumpleaños (I2)", () => {
  it("ofrece WhatsApp solo cuando hay teléfono, sin columna fantasma y con pie alineado", async () => {
    mockOptions();
    mocks.rpc.mockResolvedValue({ data: SCRAMBLED_FIXTURES.birthdays.data, error: null });
    const client = createClient();
    render(<QueryClientProvider client={client}><ReportsWorkspace /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Cumpleaños" }));
    const link = await screen.findByRole("link", { name: "WhatsApp" });
    expect(link).toHaveAttribute("href", "https://wa.me/5491112345678");
    expect(screen.getAllByRole("link", { name: "WhatsApp" })).toHaveLength(1);
    const table = screen.getByRole("table");
    const headers = within(table).getAllByRole("columnheader").map((el) => el.textContent);
    expect(headers).toEqual(["Cliente", "Teléfono", "Cumpleaños", "Contacto"]);
    const footerCells = table.querySelectorAll("tfoot td");
    expect(footerCells).toHaveLength(headers.length);
    expect(footerCells[0]).toHaveTextContent("Total: 2");
    client.clear();
  });
});

describe("Comparativo mensual", () => {
  it("grafica 12 meses sumando categorías de un mismo mes", async () => {
    mockOptions();
    const rows = Array.from({ length: 12 }, (_, index) => ({
      month: `2026-${String(index + 1).padStart(2, "0")}`,
      category: "Uno",
      units: 1,
      revenue: 1000,
    }));
    rows.push({ month: "2026-01", category: "Dos", units: 2, revenue: 2000 });
    const data = { kpis: { units: 14, revenue: 14000 }, rows, totals: { units: 14, revenue: 14000 } };
    mocks.rpc.mockResolvedValue({ data, error: null });
    const client = createClient();
    render(<QueryClientProvider client={client}><ReportsWorkspace /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Comparativo mensual" }));
    expect(await screen.findByRole("img", { name: "Gráfico de Facturación" })).toBeInTheDocument();
    const result = buildChartModel("monthly_comparison", data);
    if (result.kind !== "chart") throw new Error("Se esperaba un gráfico");
    expect(result.model.points).toHaveLength(12);
    expect(result.model.points[0]).toMatchObject({ label: "ene 26", fullLabel: "enero de 2026", value: 3000 });
    client.clear();
  });
});

describe("Gráficos (modelo de datos)", () => {
  it("agrupa ventas por día con fechas en español y moneda ARS", () => {
    const result = buildChartModel("sales", {
      kpis: {},
      rows: [
        { day: "2026-11-29", revenue: 100 }, { day: "2026-11-28", revenue: 50 }, { day: "2026-11-29", revenue: 25 },
      ],
      totals: {},
    });
    if (result.kind !== "chart") throw new Error("Se esperaba un gráfico");
    expect(result.model.points.map((point) => [point.label, point.value])).toEqual([["28 nov", 50], ["29 nov", 125]]);
    expect(result.model.points[1].fullLabel).toBe("29 de noviembre de 2026");
    expect(formatChartValue(result.model, 125)).toMatch(/ARS\s+125,00/);
  });

  it("no mezcla monedas en Cajas y grafica componentes del Estado de resultados", () => {
    expect(buildChartModel("cash_flow", {
      kpis: {},
      rows: [{ currency: "ARS", income: 1 }, { currency: "USD", income: 2 }],
      totals: {},
    }).kind).toBe("mixed-currency");
    const result = buildChartModel("income_statement", SCRAMBLED_FIXTURES.income_statement.data);
    if (result.kind !== "chart") throw new Error("Se esperaba un gráfico");
    expect(result.model.points.map((point) => point.label)).toContain("Resultado");
  });

  it("no grafica sin filas ni en informes sin serie", () => {
    expect(buildChartModel("sales", { kpis: {}, rows: [], totals: {} }).kind).toBe("none");
    expect(buildChartModel("birthdays", SCRAMBLED_FIXTURES.birthdays.data).kind).toBe("none");
  });
});

describe("Estados de carga, vacío y error", () => {
  it("muestra el estado vacío con ícono y texto cuando no hay filas", async () => {
    mockOptions();
    mocks.rpc.mockResolvedValue({ data: { kpis: {}, rows: [], totals: {} }, error: null });
    const client = createClient();
    render(<QueryClientProvider client={client}><ReportsWorkspace /></QueryClientProvider>);
    expect(await screen.findByText("No hay datos para los filtros seleccionados.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    client.clear();
  });

  it("muestra el error con botón de reintento y vuelve a consultar", async () => {
    mockOptions();
    mocks.rpc.mockResolvedValueOnce({ data: null, error: new Error("boom") });
    const client = createClient();
    render(<QueryClientProvider client={client}><ReportsWorkspace /></QueryClientProvider>);
    expect(await screen.findByText("No se pudo cargar el informe")).toBeInTheDocument();
    mocks.rpc.mockResolvedValue({ data: SCRAMBLED_FIXTURES.sales.data, error: null });
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    client.clear();
  });

  it("muestra carga mientras consulta y avisa si el rango es inválido", async () => {
    mockOptions();
    mocks.rpc.mockReturnValue(new Promise(() => undefined));
    const client = createClient();
    render(<QueryClientProvider client={client}><ReportsWorkspace /></QueryClientProvider>);
    expect(await screen.findByText("Cargando informe…")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2099-01-01" } });
    expect(await screen.findByText("La fecha inicial debe ser anterior a la final.")).toBeInTheDocument();
    expect(screen.getByText("Rango de fechas inválido")).toBeInTheDocument();
    client.clear();
  });
});

describe("Navegación, permisos por sucursal y aviso de Estado de resultados (I1, M3)", () => {
  it("muestra WorkspaceModuleTabs cuando se integra con Contabilidad y Rentabilidad y limita sucursales autorizadas", async () => {
    mockOptions();
    mocks.rpc.mockResolvedValue({ data: SCRAMBLED_FIXTURES.sales.data, error: null });
    const onSelectModule = vi.fn();
    const authValue: ErpAuthContextValue = {
      session: null,
      organizationId: "org-1",
      branchIds: ["branch-1"],
      permissions: ["accounting.view", "profitability.view", "reports.view"],
      loading: false,
      error: null,
      hasPermission: (permission: string) => ["accounting.view", "profitability.view", "reports.view"].includes(permission),
    };
    const client = createClient();
    render(
      <ErpAuthContext.Provider value={authValue}>
        <QueryClientProvider client={client}>
          <ReportsWorkspace activeModuleId="reports" onSelectModule={onSelectModule} />
        </QueryClientProvider>
      </ErpAuthContext.Provider>,
    );
    await screen.findByRole("option", { name: "Centro" });
    expect(screen.queryByRole("option", { name: "Norte" })).not.toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledWith("report_sales", expect.objectContaining({ p_branch_id: null }));

    const tabs = screen.getByRole("tablist", { name: "Submódulos del área" });
    fireEvent.click(within(tabs).getByRole("tab", { name: "Contabilidad" }));
    expect(onSelectModule).toHaveBeenCalledWith("accounting");
    client.clear();
  });

  it("advierte sobre asientos contables manuales e intereses de financiación en Estado de resultados", async () => {
    mockOptions();
    mocks.rpc.mockResolvedValue({ data: SCRAMBLED_FIXTURES.income_statement.data, error: null });
    const client = createClient();
    render(<QueryClientProvider client={client}><ReportsWorkspace /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Estado de resultados" }));
    expect(await screen.findByText(/asientos contables manuales ni intereses o mora de financiación/i)).toBeInTheDocument();
    client.clear();
  });
});

describe("Informes (orden de columnas, formato y filtros para los 15 informes)", () => {
  it.each(ALL_ENTRIES)("carga $button en orden explícito con formato es-AR", async ({ id, button, rpc, data, expectedCell }) => {
    mockOptions();
    mocks.rpc.mockImplementation(async (name: string) => {
      const targetId = name.replace(/^report_/, "") as ReportId;
      return { data: SCRAMBLED_FIXTURES[targetId]?.data ?? data, error: null };
    });
    const client = createClient();
    render(<QueryClientProvider client={client}><ReportsWorkspace /></QueryClientProvider>);
    await screen.findByRole("option", { name: "Centro" });
    fireEvent.click(screen.getByRole("button", { name: button }));
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-11-29" } });
    fireEvent.change(screen.getByLabelText("Sucursal"), { target: { value: "branch-1" } });

    const categorySupported = ![
      "collections", "cash", "cash_flow", "supplier_payments", "shipping",
      "income_statement", "quotes", "workshop", "birthdays",
    ].includes(id);
    if (categorySupported) {
      fireEvent.change(screen.getByLabelText("Categoría"), { target: { value: "cat-1" } });
    }
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith(rpc, {
      p_from: "2026-01-01",
      p_to: "2026-11-29",
      p_branch_id: id === "birthdays" ? null : "branch-1",
      p_category_id: categorySupported ? "cat-1" : null,
    }));

    const table = await screen.findByRole("table");
    const meta = REPORT_METADATA[id];
    const expectedHeaders = [
      ...meta.columns.map((col) => col.label),
      ...(meta.hasWhatsAppAction ? ["Contacto"] : []),
    ];
    await waitFor(() => {
      const headers = within(table).getAllByRole("columnheader").map((el) => el.textContent);
      expect(headers).toEqual(expectedHeaders);
    });
    expect(within(table).getAllByText(expectedCell).length).toBeGreaterThan(0);

    if (Object.keys(data.totals).length === 0) {
      expect(table.querySelector("tfoot")).toBeNull();
    } else {
      expect(table.querySelectorAll("tfoot td")).toHaveLength(expectedHeaders.length);
    }

    if (id === "cash") {
      expect(screen.queryByRole("img", { name: /Gráfico/ })).not.toBeInTheDocument();
      expect(screen.getByText(/se omite el gráfico/)).toBeInTheDocument();
    } else if (meta.chartKey) {
      const chartLabel = meta.columns.find((col) => col.key === meta.chartKey)?.label ?? "";
      const chartTitle = ["income_statement", "cash_flow", "cash"].includes(id) ? "Composición" : chartLabel;
      expect(screen.getByRole("img", { name: `Gráfico de ${chartTitle}` })).toBeInTheDocument();
    } else {
      expect(screen.queryByRole("img", { name: /Gráfico/ })).not.toBeInTheDocument();
    }
    client.clear();
  });
});
