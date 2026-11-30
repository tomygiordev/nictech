import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { PriceGridPanel } from "./PriceGridPanel";

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock("../../lib/supabase", () => ({
  supabase: {
    rpc: mock.rpc,
    from: () => {
      const result = { data: [], error: null };
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        then: (
          resolve: (value: typeof result) => unknown,
          reject: (error: unknown) => unknown,
        ) => Promise.resolve(result).then(resolve, reject),
      };
      return chain;
    },
  },
}));

const grid = {
  total: 2,
  can_view_cost: true,
  rows: [
    {
      product_id: "p1", internal_code: "ACC-001", name: "Cable USB", type_id: null, type_name: "Accesorio",
      category_id: null, category_name: "Cables", brand_id: null, brand_name: "Genérico", price: 1000, cost: 500,
      tax_rate_percent: 21, web_status: "draft" as const, web_price: 900, variants: [],
    },
    {
      product_id: "p2", internal_code: "ACC-002", name: "Funda", type_id: null, type_name: "Funda",
      category_id: null, category_name: "Fundas", brand_id: null, brand_name: "Genérico", price: 200, cost: 100,
      tax_rate_percent: 21, web_status: "draft" as const,
      variants: [{ id: "v1", code: "ACC-002-N", name: "Negro", price: 250 }],
    },
  ],
};

const renderPanel = (permissions: string[] = ["pricing.view", "pricing.manage"]) => {
  const value: ErpAuthContextValue = {
    session: null,
    organizationId: "org-1",
    branchIds: ["branch-1"],
    permissions,
    loading: false,
    error: null,
    hasPermission: (permission: string) => permissions.includes(permission),
  };
  return render(
    <ErpAuthContext.Provider value={value}>
      <PriceGridPanel />
    </ErpAuthContext.Provider>,
  );
};

beforeEach(() => {
  mock.rpc.mockReset();
  mock.rpc.mockImplementation((name: string) => {
    if (name === "list_catalog_price_grid") return Promise.resolve({ data: grid, error: null });
    if (name === "apply_catalog_price_changes") return Promise.resolve({ data: { updated: 1, unchanged: 0 }, error: null });
    return Promise.resolve({ data: null, error: null });
  });
});
afterEach(cleanup);

describe("PriceGridPanel", () => {
  it("muestra costo efectivo, precio, markup y margen, con variantes con precio propio", async () => {
    renderPanel();
    expect(await screen.findByText("Cable USB")).toBeInTheDocument();
    const row = screen.getByText("Cable USB").closest("tr") as HTMLElement;
    expect(within(row).getByText("100 %")).toBeInTheDocument();
    expect(within(row).getByText("50 %")).toBeInTheDocument();
    expect(screen.getByText("Funda · Negro")).toBeInTheDocument();
    expect(within(row).getByText("50 %")).toHaveClass("completed");
    const low = screen.getByText("Funda", { selector: "strong" }).closest("tr") as HTMLElement;
    expect(within(low).getAllByText("100 %").length).toBeGreaterThan(0);
  });

  it("avisa cuando una fila tiene precio web propio", async () => {
    renderPanel();
    const row = (await screen.findByText("Cable USB")).closest("tr") as HTMLElement;
    expect(within(row).getByText(/Tiene precio web propio/)).toBeInTheDocument();
    expect(within(row).getByText(/no afecta la tienda/)).toBeInTheDocument();
    const other = screen.getByText("Funda", { selector: "strong" }).closest("tr") as HTMLElement;
    expect(within(other).queryByText(/Tiene precio web propio/)).toBeNull();
  });

  it("edita el precio en línea con confirmación y llama a la RPC", async () => {
    renderPanel();
    await screen.findByText("Cable USB");
    fireEvent.click(screen.getByRole("button", { name: "Editar precio de Cable USB" }));
    fireEvent.change(screen.getByLabelText("Nuevo precio de Cable USB"), { target: { value: "1250.5" } });
    fireEvent.keyDown(screen.getByLabelText("Nuevo precio de Cable USB"), { key: "Enter" });

    expect(await screen.findByText("Confirmar cambio de precio")).toBeInTheDocument();
    expect(mock.rpc).not.toHaveBeenCalledWith("apply_catalog_price_changes", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Cambiar precio" }));

    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith("apply_catalog_price_changes", {
        p_changes: [{ product_id: "p1", variant_id: null, new_price: 1250.5, expected_price: 1000 }],
        p_reason: "Edición de precio desde la pantalla de precios",
      }),
    );
  });

  it("rechaza un precio en cero sin llamar a la RPC", async () => {
    renderPanel();
    await screen.findByText("Cable USB");
    fireEvent.click(screen.getByRole("button", { name: "Editar precio de Cable USB" }));
    fireEvent.change(screen.getByLabelText("Nuevo precio de Cable USB"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText(/cero o negativo/)).toBeInTheDocument();
    expect(mock.rpc).not.toHaveBeenCalledWith("apply_catalog_price_changes", expect.anything());
  });

  it("muestra la vista previa del ajuste masivo y recién aplica al confirmar", async () => {
    renderPanel();
    await screen.findByText("Cable USB");
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar Cable USB" }));
    fireEvent.change(screen.getByLabelText("Valor (negativo para bajar)"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Ver vista previa" }));

    const dialog = await screen.findByText("Vista previa del ajuste de precios");
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText(/1\.100,00/)).toBeInTheDocument();
    const totals = within(screen.getByLabelText("Totales de la vista previa"));
    expect(totals.getByText("Precios a cambiar").nextSibling).toHaveTextContent("1");
    expect(totals.getByText("Variación promedio").nextSibling).toHaveTextContent("10 %");
    expect(mock.rpc).not.toHaveBeenCalledWith("apply_catalog_price_changes", expect.anything());

    fireEvent.click(screen.getByRole("button", { name: "Aplicar 1 cambios" }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith("apply_catalog_price_changes", {
        p_changes: [{ product_id: "p1", variant_id: null, new_price: 1100, expected_price: 1000 }],
        p_reason: "Ajuste masivo de precios desde la pantalla de precios",
      }),
    );
  });

  it("sin pricing.manage es solo lectura y sin costos si el servidor los oculta", async () => {
    mock.rpc.mockImplementation(() => Promise.resolve({ data: { ...grid, can_view_cost: false, rows: grid.rows.map((row) => ({ ...row, cost: null })) }, error: null }));
    renderPanel(["pricing.view"]);
    await screen.findByText("Cable USB");
    expect(screen.queryByRole("button", { name: /Editar precio/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ver vista previa" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Costo efectivo" })).not.toBeInTheDocument();
  });
});
