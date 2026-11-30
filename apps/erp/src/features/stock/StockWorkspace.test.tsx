import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import {
  StockWorkspace,
  type DbStockCountCatalogItem,
  type StockWorkspaceProps,
} from "./StockWorkspace";
import { ErpAuthContext } from "../../auth/ErpAuthContext";

interface MockBalanceRpcRow {
  balance_id: string;
  product_id: string;
  variant_id: string | null;
  location_id: string;
  branch_id: string;
  location_name: string;
  location_code: string;
  internal_code: string;
  internal_name: string;
  supplier_code: string | null;
  secondary_code: string | null;
  item_kind: string;
  inventory_tracking: string;
  product_is_active: boolean;
  product_type_id: string;
  product_type_name: string;
  variant_name: string | null;
  variant_code: string | null;
  barcodes: string[];
  quantity_on_hand: number;
  quantity_reserved: number;
  updated_at: string;
}

const mock = vi.hoisted(() => ({
  queries: [] as Array<{ table: string; filters: string[] }>,
  balanceRows: [] as MockBalanceRpcRow[],
  countCatalog: [] as DbStockCountCatalogItem[],
  locations: [] as Array<{
    id: string;
    branch_id: string;
    code: string;
    name: string;
    allows_sale: boolean;
    is_active: boolean;
  }>,
  stockDocuments: [] as Array<{
    id: string;
    kind: string;
    reason: string;
    created_at: string;
    stock_document_lines?: Array<{
      id: string;
      quantity: number;
      from_location_id: string | null;
      to_location_id: string | null;
      products?: { internal_name: string } | null;
      product_variants?: { name: string } | null;
    }>;
  }>,
  rpcResult: { data: "doc-new", error: null as { code?: string; message: string } | null },
  rpcCalls: [] as Array<{ fn: string; params: unknown }>,
  locationsError: null as { message: string } | null,
}));

vi.mock("../../lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      const query = { table, filters: [] as string[] };
      const chain = {
        select: () => {
          mock.queries.push(query);
          return chain;
        },
        eq: (key: string, value: unknown) => {
          query.filters.push(`${key}=${String(value)}`);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        then: (
          resolve: (value: unknown) => unknown,
          reject: (reason: unknown) => unknown,
        ) => {
          const data =
            table === "stock_documents"
              ? mock.stockDocuments
              : table === "locations"
                ? mock.locations
                : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return chain;
    },
    rpc: (fn: string, params: unknown) => {
      mock.rpcCalls.push({ fn, params });
      if (fn === "list_stock_balances") {
        return Promise.resolve({ data: mock.balanceRows, error: null });
      }
      if (fn === "list_stock_locations") {
        return Promise.resolve({ data: mock.locations, error: mock.locationsError });
      }
      if (fn === "list_stock_count_catalog") {
        return Promise.resolve({ data: mock.countCatalog, error: null });
      }
      return Promise.resolve(mock.rpcResult);
    },
  },
}));

const branchId = "11111111-1111-4111-8111-111111111111";
const locationId = "44444444-4444-4444-8444-444444444444";
const destLocationId = "55555555-5555-4555-8555-555555555555";

const makeBalance = (overrides: Partial<MockBalanceRpcRow> = {}): MockBalanceRpcRow => ({
  balance_id: "22222222-2222-4222-8222-222222222222",
  product_id: "33333333-3333-4333-8333-333333333333",
  variant_id: null,
  location_id: locationId,
  branch_id: branchId,
  location_name: "Depósito",
  location_code: "DEP",
  internal_code: "FND-01",
  internal_name: "Funda Silicone",
  supplier_code: null,
  secondary_code: null,
  item_kind: "product",
  inventory_tracking: "quantity",
  product_is_active: true,
  product_type_id: "type-funda",
  product_type_name: "Funda",
  variant_name: "Negro",
  variant_code: "NEG",
  barcodes: [],
  quantity_on_hand: 5,
  quantity_reserved: 0,
  updated_at: "2026-11-18T10:00:00Z",
  ...overrides,
});

const renderStock = (
  permissions: string[] = ["stock.view", "stock.adjust", "stock.move"],
  props: StockWorkspaceProps = {},
) =>
  render(
    <ErpAuthContext.Provider
      value={{
        session: null,
        organizationId: "org",
        branchIds: [branchId],
        permissions,
        loading: false,
        error: null,
        hasPermission: (perm) => permissions.includes(perm),
      }}
    >
      <StockWorkspace {...props} />
    </ErpAuthContext.Provider>,
  );

beforeEach(() => {
  mock.queries = [];
  mock.balanceRows = [];
  mock.countCatalog = [];
  mock.locations = [
    {
      id: locationId,
      branch_id: branchId,
      code: "DEP",
      name: "Depósito",
      allows_sale: false,
      is_active: true,
    },
  ];
  mock.stockDocuments = [];
  mock.rpcResult = { data: "doc-new", error: null };
  mock.rpcCalls = [];
  mock.locationsError = null;
});

afterEach(cleanup);

describe("existencias", () => {
  it("consulta la proyección limitada e incluye inactivos solo al activar el filtro", async () => {
    renderStock();
    await waitFor(() =>
      expect(mock.rpcCalls).toContainEqual({
        fn: "list_stock_balances",
        params: { p_include_inactive: false },
      }),
    );
    expect(mock.queries.some((q) => q.table === "stock_balances")).toBe(false);
    expect(mock.queries.some((q) => q.table === "product_identifiers")).toBe(false);
    fireEvent.click(screen.getByLabelText("Ver inactivos"));
    await waitFor(() =>
      expect(mock.rpcCalls).toContainEqual({
        fn: "list_stock_balances",
        params: { p_include_inactive: true },
      }),
    );
  });

  it("muestra estado vacío explícito en inventario cuando no hay artículos", async () => {
    renderStock(["stock.view", "stock.adjust", "stock.move"], { activeModuleId: "stock-counts" });
    expect(await screen.findByRole("heading", { name: "Inventario y conteos" })).toBeInTheDocument();
    expect(screen.getByText("No hay artículos para contar")).toBeInTheDocument();
    expect(screen.getByLabelText("Producto a contar")).toBeInTheDocument();
  });

  it("en conteos arranca en la ubicación principal con stock y no en cuarentena", async () => {
    const quarantineId = "66666666-6666-4666-8666-666666666666";
    mock.locations = [
      {
        id: quarantineId,
        branch_id: branchId,
        code: "CUAR",
        name: "Cuarentena de canjes",
        allows_sale: false,
        is_active: true,
      },
      {
        id: locationId,
        branch_id: branchId,
        code: "LOC",
        name: "Local Urdinarrain",
        allows_sale: true,
        is_active: true,
      },
    ];
    mock.balanceRows = [makeBalance({ quantity_on_hand: 7 })];
    mock.countCatalog = [
      {
        product_id: "33333333-3333-4333-8333-333333333333",
        variant_id: null,
        internal_code: "FND-01",
        internal_name: "Funda Silicone",
        supplier_code: null,
        secondary_code: null,
        inventory_tracking: "quantity",
        product_type_id: "type-funda",
        product_type_name: "Funda",
        variant_name: null,
        variant_code: null,
        barcodes: [],
      },
    ];
    renderStock(["stock.view", "stock.adjust", "stock.move"], { activeModuleId: "stock-counts" });
    const select = await screen.findByLabelText("Ubicación a contar");
    expect(select).toHaveValue(locationId);
    expect(await screen.findByText("Funda Silicone")).toBeInTheDocument();
    expect(screen.queryByText(/no tiene artículos con stock/)).not.toBeInTheDocument();
  });

  it("explica el estado vacío cuando la ubicación no tiene artículos con stock", async () => {
    mock.balanceRows = [];
    mock.countCatalog = [
      {
        product_id: "33333333-3333-4333-8333-333333333377",
        variant_id: null,
        internal_code: "CAB-7",
        internal_name: "Cable C",
        supplier_code: null,
        secondary_code: null,
        inventory_tracking: "quantity",
        product_type_id: "acc",
        product_type_name: "Accesorio",
        variant_name: null,
        variant_code: null,
        barcodes: [],
      },
    ];
    renderStock(["stock.view", "stock.adjust", "stock.move"], { activeModuleId: "stock-counts" });
    expect(
      await screen.findByText("Esta ubicación no tiene artículos con stock; elegí otra ubicación."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar artículos sin stock" }));
    expect(await screen.findByText("Cable C")).toBeInTheDocument();
  });

  it("muestra el error con reintentar si falla la carga del inventario", async () => {
    mock.locationsError = { message: "network down" };
    renderStock(["stock.view", "stock.adjust", "stock.move"], { activeModuleId: "stock-counts" });
    expect(await screen.findByRole("button", { name: "Reintentar" })).toBeInTheDocument();
    expect(screen.queryByText("Cargando inventario…")).not.toBeInTheDocument();
  });

  it("elige la fila correcta entre varias al buscar por código de proveedor en ajuste", async () => {
    mock.balanceRows = [
      makeBalance({
        balance_id: "22222222-2222-4222-8222-222222222221",
        product_id: "33333333-3333-4333-8333-333333333331",
        internal_code: "CBL-1",
        internal_name: "Cable USB",
        supplier_code: "PROV-01",
        variant_name: null,
        variant_code: null,
      }),
      makeBalance({
        balance_id: "22222222-2222-4222-8222-222222222222",
        product_id: "33333333-3333-4333-8333-333333333332",
        internal_code: "R-1",
        internal_name: "Módulo",
        supplier_code: "PROV-42",
        variant_name: null,
        variant_code: null,
      }),
      makeBalance({
        balance_id: "22222222-2222-4222-8222-222222222223",
        product_id: "33333333-3333-4333-8333-333333333333",
        internal_code: "CAR-3",
        internal_name: "Cargador",
        supplier_code: "PROV-99",
        variant_name: null,
        variant_code: null,
      }),
    ];
    renderStock();
    await screen.findByText("Módulo");
    fireEvent.click(screen.getByRole("button", { name: /Ajustar Stock/i }));
    const dialog = await screen.findByRole("dialog");
    const search = within(dialog).getByLabelText("Variante / ubicación a ajustar (obligatorio)");
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: "PROV-42" } });
    const listbox = within(dialog).getByRole("listbox");
    await waitFor(() => expect(within(listbox).getAllByRole("option")).toHaveLength(1));
    expect(within(listbox).getByRole("option")).toHaveTextContent("Módulo");
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.change(within(dialog).getByLabelText(/Costo unitario de ingreso/), {
      target: { value: "20" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Motivo de auditoría/), {
      target: { value: "Ingreso manual" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar movimiento" }));
    await waitFor(() =>
      expect(mock.rpcCalls).toContainEqual(
        expect.objectContaining({
          fn: "post_stock_document",
          params: expect.objectContaining({
            lines: [
              expect.objectContaining({
                product_id: "33333333-3333-4333-8333-333333333332",
              }),
            ],
          }),
        }),
      ),
    );
  });

  it("permite contar un artículo sin saldo previo con esperado 0 y conserva el resultado tras recargar", async () => {
    const productId = "33333333-3333-4333-8333-333333333399";
    mock.balanceRows = [];
    mock.countCatalog = [
      {
        product_id: productId,
        variant_id: null,
        internal_code: "REP-99",
        internal_name: "Pin de carga",
        supplier_code: "PROV-PIN",
        secondary_code: null,
        inventory_tracking: "quantity",
        product_type_id: "repuesto",
        product_type_name: "Repuesto",
        variant_name: null,
        variant_code: null,
        barcodes: ["2012345678904"],
      },
    ];
    renderStock(["stock.view", "stock.adjust", "stock.move"], { activeModuleId: "stock-counts" });
    fireEvent.click(await screen.findByLabelText("Incluir artículos sin stock"));
    expect(await screen.findByText("Pin de carga")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Filtrar por tipo"), { target: { value: "repuesto" } });
    const search = screen.getByLabelText("Producto a contar");
    fireEvent.focus(search);
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.change(screen.getByLabelText("Cantidad contada"), { target: { value: "4" } });
    expect(screen.getByText(/Stock registrado: 0 · Diferencia: 4/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Costo unitario del ingreso"), {
      target: { value: "1500" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar ajuste" }));
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    await waitFor(() =>
      expect(mock.rpcCalls).toContainEqual(
        expect.objectContaining({
          fn: "post_physical_count",
          params: expect.objectContaining({
            p_product_id: productId,
            p_variant_id: null,
            p_location_id: locationId,
            p_expected: 0,
            p_counted: 4,
            p_unit_cost: 1500,
          }),
        }),
      ),
    );
    expect(
      await screen.findByText("Conteo aplicado para Pin de carga: 0 → 4."),
    ).toBeInTheDocument();
  });

  it("bloquea el ajuste por cantidad para productos serializados o con IMEI", async () => {
    mock.countCatalog = [
      {
        product_id: "33333333-3333-4333-8333-333333333388",
        variant_id: null,
        internal_code: "CEL-15",
        internal_name: "iPhone 15 128GB",
        supplier_code: null,
        secondary_code: null,
        inventory_tracking: "imei",
        product_type_id: "celular",
        product_type_name: "Celular",
        variant_name: null,
        variant_code: null,
        barcodes: [],
      },
    ];
    renderStock(["stock.view", "stock.adjust", "stock.move"], { activeModuleId: "stock-counts" });
    fireEvent.click(await screen.findByLabelText("Incluir artículos sin stock"));
    await screen.findByText("iPhone 15 128GB");
    const search = screen.getByLabelText("Producto a contar");
    fireEvent.focus(search);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Este producto se cuenta por unidad (IMEI/serie).",
    );
    expect(screen.getByLabelText("Cantidad contada")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Confirmar ajuste" })).toBeDisabled();
    expect(mock.rpcCalls.some((c) => c.fn === "post_physical_count")).toBe(false);
  });

  it("muestra tipos traducidos en el historial y textos de negocio en el modal de ajuste", async () => {
    mock.stockDocuments = [
      {
        id: "doc-1",
        kind: "sale",
        reason: "Venta en mostrador",
        created_at: "2026-11-18T10:00:00Z",
        stock_document_lines: [],
      },
      {
        id: "doc-2",
        kind: "adjustment",
        reason: "Conteo mensual",
        created_at: "2026-11-18T09:00:00Z",
        stock_document_lines: [],
      },
      {
        id: "doc-3",
        kind: "reservation_fulfillment",
        reason: "Entrega de pedido web",
        created_at: "2026-11-18T08:00:00Z",
        stock_document_lines: [],
      },
    ];

    renderStock();
    await waitFor(() => expect(mock.queries.some((q) => q.table === "stock_documents")).toBe(true));

    fireEvent.click(screen.getByRole("tab", { name: /Historial de movimientos/i }));

    expect(await screen.findByText("Venta")).toBeInTheDocument();
    expect(screen.getByText("Ajuste")).toBeInTheDocument();
    expect(screen.getByText("Entrega de reserva")).toBeInTheDocument();
    expect(screen.queryByText("SALE")).not.toBeInTheDocument();
    expect(screen.queryByText("ADJUSTMENT")).not.toBeInTheDocument();
    expect(screen.queryByText("RESERVATION_FULFILLMENT")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Existencias por Variante/i }));
    fireEvent.click(screen.getByRole("button", { name: /Ajustar Stock/i }));

    const modal = await screen.findByRole("dialog");
    expect(modal).toHaveTextContent("Registrar movimiento de stock");
    expect(modal).toHaveTextContent("El stock se actualiza al confirmar.");
    expect(
      within(modal).getByLabelText("Variante / ubicación a ajustar (obligatorio)"),
    ).toBeInTheDocument();
    expect(within(modal).getByLabelText("Cantidad (unidades) (obligatorio)")).toBeInTheDocument();
    expect(modal).not.toHaveTextContent(/ledger|stock_balances/i);
  });

  it("deshabilita botones primarios y oculta acciones de fila sin permisos", async () => {
    mock.balanceRows = [makeBalance()];

    renderStock(["stock.view"]);

    expect(await screen.findByText("Funda Silicone")).toBeInTheDocument();
    const adjustBtn = screen.getByRole("button", { name: /Ajustar Stock/i });
    const transferBtn = screen.getByRole("button", { name: /Transferir stock/i });
    expect(adjustBtn).toBeDisabled();
    expect(adjustBtn).toHaveAttribute("title", "Requiere permiso: ajustar y mover stock");
    expect(transferBtn).toBeDisabled();
    expect(transferBtn).toHaveAttribute("title", "Requiere permiso: mover stock");
    expect(screen.queryByRole("button", { name: /^Ajustar$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Transferir$/i })).not.toBeInTheDocument();
  });

  it("permite transferir solo con stock.move y mantiene deshabilitado ajustar sin stock.adjust", async () => {
    mock.balanceRows = [makeBalance()];

    renderStock(["stock.view", "stock.move"]);

    expect(await screen.findByText("Funda Silicone")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ajustar Stock/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Transferir stock/i })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /^Ajustar$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Transferir$/i })).toBeEnabled();
  });

  it("muestra el error del RPC dentro de los modales de ajuste y transferencia", async () => {
    mock.balanceRows = [makeBalance()];
    mock.locations = [
      {
        id: locationId,
        branch_id: branchId,
        code: "DEP",
        name: "Depósito",
        allows_sale: false,
        is_active: true,
      },
      {
        id: destLocationId,
        branch_id: branchId,
        code: "MOS",
        name: "Mostrador",
        allows_sale: true,
        is_active: true,
      },
    ];
    mock.rpcResult = {
      data: null as unknown as string,
      error: { code: "42501", message: "stock.adjust permission is required" },
    };

    renderStock(["stock.view", "stock.adjust", "stock.move"]);

    expect(await screen.findByText("Funda Silicone")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Ajustar Stock/i }));
    const adjDialog = await screen.findByRole("dialog");
    fireEvent.change(within(adjDialog).getByLabelText(/Costo unitario de ingreso/i), {
      target: { value: "1000" },
    });
    fireEvent.change(within(adjDialog).getByLabelText(/Motivo de auditoría/i), {
      target: { value: "Conteo mensual" },
    });
    fireEvent.click(within(adjDialog).getByRole("button", { name: /Confirmar movimiento/i }));

    expect(await within(adjDialog).findByRole("alert")).toHaveTextContent(
      "No tenés permiso para realizar esta acción.",
    );

    fireEvent.click(within(adjDialog).getByRole("button", { name: /Cancelar/i }));

    mock.rpcResult = {
      data: null as unknown as string,
      error: { message: "insufficient available stock on line 1" },
    };
    fireEvent.click(screen.getByRole("button", { name: /Transferir stock/i }));
    const transferDialog = await screen.findByRole("dialog");
    fireEvent.change(within(transferDialog).getByLabelText(/Motivo de auditoría/i), {
      target: { value: "Reposición mostrador" },
    });
    fireEvent.click(within(transferDialog).getByRole("button", { name: /Confirmar transferencia/i }));

    expect(await within(transferDialog).findByRole("alert")).toHaveTextContent(
      "No hay stock suficiente. Revisá las cantidades y reintentá.",
    );
  });

  it("filtra ubicaciones fuera de las sucursales visibles del operador en conteos", async () => {
    const otherBranchId = "99999999-9999-4999-8999-999999999999";
    mock.locations = [
      {
        id: locationId,
        branch_id: branchId,
        code: "DEP-B",
        name: "Depósito Sucursal B",
        allows_sale: false,
        is_active: true,
      },
      {
        id: destLocationId,
        branch_id: otherBranchId,
        code: "DEP-A",
        name: "Depósito Sucursal A",
        allows_sale: false,
        is_active: true,
      },
    ];
    renderStock(["stock.view", "stock.adjust", "stock.move"], { activeModuleId: "stock-counts" });
    const select = await screen.findByLabelText("Ubicación a contar");
    expect(mock.rpcCalls.some((c) => c.fn === "list_stock_locations")).toBe(true);
    expect(within(select).getByRole("option", { name: "Depósito Sucursal B" })).toBeInTheDocument();
    expect(within(select).queryByRole("option", { name: "Depósito Sucursal A" })).not.toBeInTheDocument();
  });

  it("conserva la clave al reintentar y la rota al cambiar cantidad, costo, producto o ubicación", async () => {
    const prodA = "33333333-3333-4333-8333-333333333301";
    const prodB = "33333333-3333-4333-8333-333333333302";
    mock.countCatalog = [
      {
        product_id: prodA,
        variant_id: null,
        internal_code: "CAB-1",
        internal_name: "Cable USB",
        supplier_code: null,
        secondary_code: null,
        inventory_tracking: "quantity",
        product_type_id: "acc",
        product_type_name: "Accesorio",
        variant_name: null,
        variant_code: null,
        barcodes: [],
      },
      {
        product_id: prodB,
        variant_id: null,
        internal_code: "CAR-2",
        internal_name: "Cargador 20W",
        supplier_code: null,
        secondary_code: null,
        inventory_tracking: "quantity",
        product_type_id: "acc",
        product_type_name: "Accesorio",
        variant_name: null,
        variant_code: null,
        barcodes: [],
      },
    ];
    mock.rpcResult = { data: null as unknown as string, error: { message: "network timeout" } };
    mock.locations.push({
      id: destLocationId,
      branch_id: branchId,
      code: "DEP-2",
      name: "Segundo depósito",
      allows_sale: false,
      is_active: true,
    });

    renderStock(["stock.view", "stock.adjust", "stock.move"], { activeModuleId: "stock-counts" });
    fireEvent.click(await screen.findByLabelText("Incluir artículos sin stock"));
    await screen.findByText("Cable USB");
    const search = screen.getByLabelText("Producto a contar");
    const selectProduct = async (name: string) => {
      fireEvent.focus(search);
      fireEvent.change(search, { target: { value: name } });
      await waitFor(() => {
        const options = within(screen.getByRole("listbox")).getAllByRole("option");
        expect(options).toHaveLength(1);
        expect(options[0]).toHaveTextContent(name);
      });
      fireEvent.keyDown(search, { key: "Enter" });
    };

    await selectProduct("Cable USB");
    fireEvent.change(screen.getByLabelText("Cantidad contada"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Costo unitario del ingreso"), {
      target: { value: "500" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Confirmar ajuste" }));
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    await waitFor(() =>
      expect(mock.rpcCalls.filter((c) => c.fn === "post_physical_count")).toHaveLength(1),
    );

    // Identical retry must keep the exact same operation key.
    fireEvent.click(screen.getByRole("button", { name: "Confirmar ajuste" }));
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    await waitFor(() =>
      expect(mock.rpcCalls.filter((c) => c.fn === "post_physical_count")).toHaveLength(2),
    );

    // Changing quantity rotates the operation key.
    fireEvent.change(screen.getByLabelText("Cantidad contada"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar ajuste" }));
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    await waitFor(() =>
      expect(mock.rpcCalls.filter((c) => c.fn === "post_physical_count")).toHaveLength(3),
    );

    // Changing cost rotates the operation key.
    fireEvent.change(screen.getByLabelText("Costo unitario del ingreso"), { target: { value: "600" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar ajuste" }));
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    await waitFor(() =>
      expect(mock.rpcCalls.filter((c) => c.fn === "post_physical_count")).toHaveLength(4),
    );

    // Changing product rotates the operation key.
    await selectProduct("Cargador 20W");
    fireEvent.change(screen.getByLabelText("Cantidad contada"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Costo unitario del ingreso"), { target: { value: "600" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar ajuste" }));
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    await waitFor(() =>
      expect(mock.rpcCalls.filter((c) => c.fn === "post_physical_count")).toHaveLength(5),
    );

    // Changing location rotates the operation key.
    fireEvent.change(screen.getByLabelText("Ubicación a contar"), { target: { value: destLocationId } });
    await selectProduct("Cargador 20W");
    fireEvent.change(screen.getByLabelText("Cantidad contada"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Costo unitario del ingreso"), { target: { value: "600" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar ajuste" }));
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    await waitFor(() =>
      expect(mock.rpcCalls.filter((c) => c.fn === "post_physical_count")).toHaveLength(6),
    );

    const countCalls = mock.rpcCalls.filter((c) => c.fn === "post_physical_count");
    const params = countCalls.map(
      (call) =>
        call.params as { p_operation_key: string; p_product_id: string; p_location_id: string },
    );
    expect(params[1].p_operation_key).toBe(params[0].p_operation_key);
    expect(params[2].p_operation_key).not.toBe(params[0].p_operation_key);
    expect(params[4]).toMatchObject({ p_product_id: prodB, p_location_id: locationId });
    expect(params[5]).toMatchObject({ p_product_id: prodB, p_location_id: destLocationId });
    const distinctKeys = [params[0], ...params.slice(2)].map((item) => item.p_operation_key);
    expect(new Set(distinctKeys).size).toBe(5);
  });
});
