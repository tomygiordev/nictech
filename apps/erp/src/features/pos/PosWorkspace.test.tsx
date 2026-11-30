import React from "react";
import { act, fireEvent, render, screen, waitFor, within, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PosWorkspace } from "./PosWorkspace";
import { PosCoordinator } from "./posCoordinator";

const mocks = vi.hoisted(() => ({
  organizationId: "org-a",
  branchIds: [] as string[],
  branchesData: null as Array<{ id: string; code: string; name: string }> | null,
  locationsData: null as Array<{ id: string; branch_id: string; name: string }> | null,
  rpc: vi.fn(),
  receipt: vi.fn(),
  productLoad: vi.fn(),
  catalogQuotes: vi.fn(),
  planData: [] as unknown[],
}));
const ids = {
  branch: "11111111-1111-4111-8111-111111111111",
  branchAlt: "11111111-1111-4111-8111-111111111112",
  location: "22222222-2222-4222-8222-222222222222",
  locationAlt: "22222222-2222-4222-8222-222222222223",
  product: "33333333-3333-4333-8333-333333333333",
  productZero: "33333333-3333-4333-8333-333333333334",
  productService: "33333333-3333-4333-8333-333333333335",
  payment: "44444444-4444-4444-8444-444444444444",
  snapshot: "55555555-5555-4555-8555-555555555555",
  customer: "66666666-6666-4666-8666-666666666666",
  sale: "77777777-7777-4777-8777-777777777777",
  document: "88888888-8888-4888-8888-888888888888",
};
vi.mock("../../auth/ErpAuthContext", () => ({
  useErpAuth: () => ({ organizationId: mocks.organizationId, branchIds: mocks.branchIds }),
}));
vi.mock("../documents/api", () => ({ getDocumentSaleReceipt: (id: string) => mocks.receipt(id) }));
vi.mock("../../lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mocks.rpc(...args),
    from: (table: string) => {
      const result = () => {
        let data: unknown = [];
        if (table === "exchange_rate_snapshots") data = { rate_to_base: 1000 };
        if (table === "branches") data = mocks.branchesData ?? [{ id: ids.branch, code: "CENTRAL", name: "Central" }];
        if (table === "locations") data = mocks.locationsData ?? [{ id: ids.location, branch_id: ids.branch, name: "Depósito" }];
        if (table === "payment_methods") data = [{ id: ids.payment, code: "BANK", name: "Transferencia",
          settlement_kind: "bank", requires_cash_session: false }];
        if (table === "products") return mocks.productLoad();
        return Promise.resolve({ data, error: null });
      };
      const builder = {
        select: () => builder, eq: () => builder, order: () => builder, limit: () => builder,
        maybeSingle: result,
        then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => result().then(resolve, reject),
      };
      return builder;
    },
  },
}));

const saleResponse = { sale_id: ids.sale, document_id: ids.document, document_number: "F-0001", invoice_kind: "fiscal" };
const productResponse = () => ({ data: [{ id: ids.product, internal_code: "ITEM", internal_name: "Producto prueba",
  base_sale_price: 100.005, tax_rate_percent: 21, inventory_tracking: "quantity",
  product_categories: null, product_variants: [],
  stock_balances: [{ location_id: ids.location, quantity_on_hand: 10, quantity_reserved: 0, variant_id: null }],
}], error: null });
const quote = (price = 100.005, promotionId: string | null = null) => ({
  product_id: ids.product, variant_id: null, list_price_ars: 100.005,
  final_price_ars: price, promotion_id: promotionId, tax_rate_percent: 21,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}
const saleCalls = () => mocks.rpc.mock.calls.filter(([name]) => name === "create_sale_with_invoice");
async function ready() {
  await waitFor(() => expect(screen.getByRole("button", { name: "Agregar Producto prueba al carrito" })).toBeEnabled());
}
async function charge() {
  fireEvent.click(screen.getByRole("button", { name: "Agregar Producto prueba al carrito" }));
  fireEvent.click(screen.getByRole("button", { name: "Cobrar y Emitir Comprobante" }));
  await waitFor(() => expect(saleCalls()).toHaveLength(1));
}
describe("POS Workspace financial flow", () => {
  beforeEach(() => {
    mocks.organizationId = "org-a";
    mocks.branchIds = [];
    mocks.branchesData = null;
    mocks.locationsData = null;
    mocks.planData = [];
    mocks.rpc.mockReset(); mocks.receipt.mockReset(); mocks.productLoad.mockReset(); mocks.catalogQuotes.mockReset();
    mocks.productLoad.mockImplementation(async () => productResponse());
    mocks.catalogQuotes.mockResolvedValue({ data: [quote()], error: null });
    mocks.receipt.mockResolvedValue(null);
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "get_or_create_exchange_snapshot") return { data: ids.snapshot, error: null };
      if (name === "get_or_create_pos_customer") return { data: ids.customer, error: null };
      if (name === "quote_pos_catalog_prices") return mocks.catalogQuotes();
      if (name === "list_payment_methods_with_plans") return { data: mocks.planData, error: null };
      if (name === "create_sale_with_invoice") return { data: saleResponse, error: null };
      return { data: [], error: null };
    });
  });
  afterEach(cleanup);

  it("muestra cuotas solo si hay planes activos y envía el pago con recargo", async () => {
    mocks.planData = [{ id: ids.payment, code: "BANK", name: "Transferencia", settlement_kind: "bank",
      installment_plans: [
        { id: "99999999-9999-4999-8999-999999999991", installment_count: 1, surcharge_percent: 0, label: null, is_active: true },
        { id: "99999999-9999-4999-8999-999999999993", installment_count: 3, surcharge_percent: 10, label: null, is_active: true },
      ] }];
    render(<PosWorkspace />);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Agregar Producto prueba al carrito" }));
    fireEvent.change(screen.getByLabelText("Cuotas"), { target: { value: "3" } });
    expect(screen.getByText(/Recargo:/)).toHaveTextContent("10,00");
    fireEvent.click(screen.getByRole("button", { name: "Cobrar y Emitir Comprobante" }));
    await waitFor(() => expect(saleCalls()).toHaveLength(1));
    expect(saleCalls()[0][1]).toEqual(expect.objectContaining({ payment_lines: [expect.objectContaining({
      amount: 110.005, installment_count: 3, surcharge_percent: 10, surcharge_amount: 10,
    })] }));
  });

  it("no muestra selector de cuotas sin planes activos", async () => {
    mocks.planData = [{ id: ids.payment, code: "BANK", name: "Transferencia", settlement_kind: "bank",
      installment_plans: [{ id: "99999999-9999-4999-8999-999999999993", installment_count: 3,
        surcharge_percent: 10, label: null, is_active: false }] }];
    render(<PosWorkspace />);
    await ready();
    expect(screen.queryByLabelText("Cuotas")).not.toBeInTheDocument();
  });

  it("suma el envío y conserva su cobro y costo en el payload", async () => {
    render(<PosWorkspace />);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Agregar Producto prueba al carrito" }));
    fireEvent.click(screen.getByRole("button", { name: "Agregar envío" }));
    fireEvent.change(screen.getByLabelText("Cobrado por envío"), { target: { value: "15.50" } });
    fireEvent.change(screen.getByLabelText("Costo para el local"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Cobrar y Emitir Comprobante" }));
    await waitFor(() => expect(saleCalls()).toHaveLength(1));
    expect(saleCalls()[0][1]).toEqual(expect.objectContaining({ shipping_charged_ars: 15.5, shipping_cost_ars: 10,
      payment_lines: [expect.objectContaining({ amount: 115.505 })] }));
  });

  it("muestra la sucursal única y su ubicación al cargar las opciones", async () => {
    const coordinator = new PosCoordinator();
    render(<PosWorkspace coordinator={coordinator} />);
    await screen.findByRole("option", { name: "Central" });

    expect(coordinator.getCurrentContext()).toMatchObject({
      branchId: ids.branch,
      locationId: ids.location,
    });
    expect(screen.getByRole("combobox", { name: /Sucursal/ })).toHaveValue(ids.branch);
    expect(screen.getByRole("combobox", { name: /Ubicación/ })).toHaveValue(ids.location);
  });

  it("selecciona la sucursal única asignada al usuario cuando hay múltiples sucursales", async () => {
    mocks.branchIds = [ids.branchAlt];
    mocks.branchesData = [
      { id: ids.branch, code: "CENTRAL", name: "Central" },
      { id: ids.branchAlt, code: "NORTE", name: "Sucursal Norte" },
    ];
    mocks.locationsData = [
      { id: ids.location, branch_id: ids.branch, name: "Depósito Central" },
      { id: ids.locationAlt, branch_id: ids.branchAlt, name: "Salón Norte" },
    ];
    const coordinator = new PosCoordinator();
    render(<PosWorkspace coordinator={coordinator} />);
    await screen.findByRole("option", { name: "Sucursal Norte" });

    expect(screen.getByRole("combobox", { name: /Sucursal/ })).toHaveValue(ids.branchAlt);
    expect(screen.getByRole("combobox", { name: /Ubicación/ })).toHaveValue(ids.locationAlt);
  });

  it("muestra importes con 2 decimales en UI, emite un único panel de éxito con scrollIntoView y deshabilita '+' sin stock solo en inventario", async () => {
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      mocks.productLoad.mockResolvedValue({
        data: [
          {
            id: ids.product, internal_code: "ITEM", internal_name: "Producto prueba",
            base_sale_price: 1500, tax_rate_percent: 21, inventory_tracking: "quantity",
            product_categories: null, product_variants: [],
            stock_balances: [{ location_id: ids.location, quantity_on_hand: 10, quantity_reserved: 0, variant_id: null }],
          },
          {
            id: ids.productZero, internal_code: "ZERO", internal_name: "Producto agotado",
            base_sale_price: 500, tax_rate_percent: 21, inventory_tracking: "quantity",
            product_categories: null, product_variants: [],
            stock_balances: [{ location_id: ids.location, quantity_on_hand: 0, quantity_reserved: 0, variant_id: null }],
          },
          {
            id: ids.productService, internal_code: "SRV", internal_name: "Servicio técnico",
            base_sale_price: 800, tax_rate_percent: 21, inventory_tracking: "none",
            product_categories: null, product_variants: [],
            stock_balances: [],
          },
        ],
        error: null,
      });
      mocks.catalogQuotes.mockResolvedValue({
        data: [
          { product_id: ids.product, variant_id: null, list_price_ars: 1500, final_price_ars: 1500, promotion_id: null, tax_rate_percent: 21 },
          { product_id: ids.productZero, variant_id: null, list_price_ars: 500, final_price_ars: 500, promotion_id: null, tax_rate_percent: 21 },
          { product_id: ids.productService, variant_id: null, list_price_ars: 800, final_price_ars: 800, promotion_id: null, tax_rate_percent: 21 },
        ],
        error: null,
      });

      render(<PosWorkspace coordinator={new PosCoordinator()} />);
      await ready();

      const zeroBtn = screen.getByRole("button", { name: "Agregar Producto agotado al carrito" });
      expect(zeroBtn).toBeDisabled();
      expect(zeroBtn).toHaveAttribute("title", "Sin stock en esta ubicación");

      const serviceBtn = screen.getByRole("button", { name: "Agregar Servicio técnico al carrito" });
      expect(serviceBtn).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Agregar Producto prueba al carrito" }));
      // 1500 ARS with 21% VAT -> Net 1239.6694 -> 1.239,67 / IVA 260.3306 -> 260,33
      expect(screen.getByText(/ARS\s+1\.239,67 \/ ARS\s+260,33/)).toBeInTheDocument();
      expect(screen.queryByText(/1\.239,6694/)).toBeNull();

      // Service with 0 stock can also be added and incremented
      fireEvent.click(serviceBtn);
      expect(screen.getAllByRole("button", { name: "Sumar 1" })[1]).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Cobrar y Emitir Comprobante" }));
      await screen.findByTestId("pos-receipt-panel");
      expect(screen.queryByText(/¡Venta completada!/)).toBeNull();
      expect(scrollIntoViewMock).toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it("muestra el precio de lista tachado, usa la cotización POS y recotiza cuando vence", async () => {
    mocks.catalogQuotes.mockResolvedValueOnce({ data: [quote(90, ids.document)], error: null });
    const baseRpc = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async (...args: unknown[]) => {
      if (args[0] === "create_sale_with_invoice" && saleCalls().length === 1) {
        return { data: null, error: { code: "23514", message: "stale quote: catalog price or tax rate has changed, requote required" } };
      }
      return baseRpc(...args);
    });
    render(<PosWorkspace coordinator={new PosCoordinator()} />);
    await ready();
    await charge();
    expect(screen.getAllByTitle("Precio de lista").map((element) => element.tagName)).toEqual(["DEL", "DEL"]);
    expect(saleCalls()[0][1]).toMatchObject({
      lines: [expect.objectContaining({ expected_unit_price: 90 })],
      payment_lines: [expect.objectContaining({ amount: 90 })],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Actualizar precios del carrito" }));
    await waitFor(() => expect(screen.queryByTitle("Precio de lista")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Cobrar y Emitir Comprobante" }));
    await waitFor(() => expect(saleCalls()[1]?.[1]).toMatchObject({
      lines: [expect.objectContaining({ expected_unit_price: 100.005 })],
      payment_lines: [expect.objectContaining({ amount: 100.005 })],
    }));
  });

  it("mounts, adopts defaults, charges through the real API, and completes the queued catalog refresh", async () => {
    const coordinator = new PosCoordinator();
    mocks.receipt.mockImplementation(async () => {
      expect(coordinator.getFinancialAttempt()?.status).toBe("confirmed");
      throw new Error("Receipt read failed");
    });
    render(<PosWorkspace coordinator={coordinator} />);
    await ready();
    expect(coordinator.isContextLoaded()).toBe(true);
    await charge();
    await screen.findByText("El carrito está vacío");
    await waitFor(() => expect(coordinator.isIdle()).toBe(true));
    expect(mocks.productLoad).toHaveBeenCalledTimes(2);
    expect(coordinator.getFinancialAttempt()?.status).toBe("confirmed");
    fireEvent.click(screen.getByRole("button", { name: "Agregar Producto prueba al carrito" }));
    expect(screen.getByRole("button", { name: "Cobrar y Emitir Comprobante" })).toBeEnabled();
  });

  it("retries the frozen original payload with an empty invalid draft after A→B→A; no repeated preflight", async () => {
    const coordinator = new PosCoordinator();
    const baseRpc = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async (...args: unknown[]) => {
      if (args[0] === "create_sale_with_invoice" && saleCalls().length === 1) throw new Error("Network timeout");
      return baseRpc(...args);
    });
    const view = render(<PosWorkspace coordinator={coordinator} />);
    await ready(); await charge();
    await screen.findByRole("button", { name: "Reintentar cobro pendiente" });
    const originalArgs = saleCalls()[0][1];
    fireEvent.click(screen.getByRole("button", { name: "Vaciar" }));
    mocks.organizationId = "org-b"; view.rerender(<PosWorkspace coordinator={coordinator} />);
    await screen.findByText("Volvé a la organización de origen para reintentar el mismo cobro.");
    expect(screen.queryByRole("button", { name: "Reintentar cobro pendiente" })).toBeNull();
    mocks.organizationId = "org-a"; view.rerender(<PosWorkspace coordinator={coordinator} />);
    await ready();
    fireEvent.change(screen.getByLabelText("Nombre del cliente"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Reintentar cobro pendiente" }));
    await waitFor(() => expect(coordinator.getFinancialAttempt()?.status).toBe("confirmed"));
    expect(saleCalls()).toHaveLength(2);
    expect(saleCalls()[1][1]).toBe(originalArgs);
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "get_or_create_exchange_snapshot")).toHaveLength(1);
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "get_or_create_pos_customer")).toHaveLength(1);
    expect(screen.getByText("El carrito está vacío")).toBeInTheDocument();
  });

  it("clears only the unchanged charged draft when retry confirms", async () => {
    const coordinator = new PosCoordinator();
    const baseRpc = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async (...args: unknown[]) => {
      if (args[0] === "create_sale_with_invoice" && saleCalls().length === 1) throw new Error("Network timeout");
      return baseRpc(...args);
    });
    render(<PosWorkspace coordinator={coordinator} />);
    await ready(); await charge();
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar cobro pendiente" }));
    await screen.findByText("El carrito está vacío");
    await waitFor(() => expect(coordinator.isIdle()).toBe(true));
    expect(saleCalls()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Cobrar y Emitir Comprobante" })).toBeDisabled();
  });

  it("discards a failed preflight after org changes without dispatch or stale feedback", async () => {
    const snapshot = deferred<{ data: null; error: { message: string } }>();
    const coordinator = new PosCoordinator();
    const baseRpc = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation((...args: unknown[]) => args[0] === "get_or_create_exchange_snapshot" ? snapshot.promise : baseRpc(...args));
    const view = render(<PosWorkspace coordinator={coordinator} />);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Agregar Producto prueba al carrito" }));
    fireEvent.click(screen.getByRole("button", { name: "Cobrar y Emitir Comprobante" }));
    await waitFor(() => expect(coordinator.isCheckoutActive()).toBe(true));
    mocks.organizationId = "org-b"; view.rerender(<PosWorkspace coordinator={coordinator} />);
    await act(async () => snapshot.resolve({ data: null, error: { message: "old-org-error" } }));
    await ready();
    expect(saleCalls()).toHaveLength(0);
    expect(screen.queryByText(/old-org-error/)).toBeNull();
    expect(coordinator.isIdle()).toBe(true);
  });

  it("finalizes an invalidated real UI requote and permits another requote", async () => {
    const coordinator = new PosCoordinator();
    const baseRpc = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async (...args: unknown[]) => args[0] === "create_sale_with_invoice"
      ? { data: null, error: { code: "23514", message: "stale quote: catalog price or tax rate has changed, requote required" } }
      : baseRpc(...args));
    render(<PosWorkspace coordinator={coordinator} />);
    await ready(); await charge();
    const quote = await screen.findByRole("button", { name: "Actualizar precios del carrito" });
    const pending = deferred<ReturnType<typeof productResponse>>();
    mocks.productLoad.mockImplementationOnce(() => pending.promise);
    fireEvent.click(quote);
    expect(coordinator.isRequoteActive()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Sumar 1" }));
    await act(async () => pending.resolve(productResponse()));
    await waitFor(() => expect(coordinator.isIdle()).toBe(true));
    expect(quote).toBeEnabled();
    fireEvent.click(quote);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Actualizar precios del carrito" })).toBeNull());
    expect(coordinator.isIdle()).toBe(true);
  });

  it("drains the latest queued real UI fetch after an obsolete org response without applying old catalog", async () => {
    const pending = deferred<ReturnType<typeof productResponse>>();
    const coordinator = new PosCoordinator();
    mocks.productLoad.mockImplementationOnce(() => pending.promise);
    const view = render(<PosWorkspace coordinator={coordinator} />);
    await waitFor(() => expect(mocks.productLoad).toHaveBeenCalledTimes(1));
    mocks.organizationId = "org-b"; view.rerender(<PosWorkspace coordinator={coordinator} />);
    const old = productResponse(); old.data[0].internal_name = "Old org product";
    await act(async () => pending.resolve(old));
    await ready();
    expect(mocks.productLoad).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Old org product")).toBeNull();
    expect(coordinator.getCurrentContext().organizationId).toBe("org-b");
    expect(coordinator.isContextLoaded()).toBe(true);
    expect(coordinator.isIdle()).toBe(true);
  });

  it.each(["malformed", "gateway"])("retains the dispatched attempt after %s RPC output and blocks a new charge", async (kind) => {
    const coordinator = new PosCoordinator();
    const baseRpc = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async (...args: unknown[]) => args[0] === "create_sale_with_invoice"
      ? kind === "malformed"
        ? { data: { sale_id: "", document_id: "not-a-uuid", document_number: " ", invoice_kind: "fiscal" }, error: null }
        : { data: null, error: { code: "500", message: "Internal Server Error" } }
      : baseRpc(...args));
    render(<PosWorkspace coordinator={coordinator} />);
    await ready(); await charge();
    await screen.findByRole("button", { name: "Reintentar cobro pendiente" });
    expect(coordinator.getFinancialAttempt()?.status).toBe("uncertain");
    expect(coordinator.getFinancialAttempt()?.uncertaintyHistory).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Cobrar y Emitir Comprobante" })).toBeDisabled();
    expect(mocks.receipt).not.toHaveBeenCalled();
  });

  it("busca por código de proveedor, secundario y EAN del producto y agrega en escaneo exacto", async () => {
    const variantIdA = "99999999-9999-4999-8999-999999999991";
    const variantIdB = "99999999-9999-4999-8999-999999999992";
    mocks.productLoad.mockResolvedValue({
      data: [
        {
          id: ids.product,
          internal_code: "MOD-01",
          internal_name: "Módulo pantalla A54",
          supplier_code: "SUP-A54",
          secondary_code: "ALT-540",
          inventory_tracking: "quantity",
          product_categories: { name: "Repuestos" },
          product_identifiers: [
            { kind: "barcode", value: "2012345678904", variant_id: null, is_active: true },
          ],
          product_variants: [],
          stock_balances: [
            { location_id: ids.location, quantity_on_hand: 6, quantity_reserved: 0, variant_id: null },
          ],
        },
        {
          id: ids.productZero,
          internal_code: "FND-01",
          internal_name: "Funda silicona",
          supplier_code: "SUP-FUNDA",
          secondary_code: null,
          inventory_tracking: "quantity",
          product_categories: { name: "Fundas" },
          product_identifiers: [
            { kind: "barcode", value: "2099999999994", variant_id: null, is_active: true },
          ],
          product_variants: [
            { id: variantIdA, code: "FND-N", name: "Negro", is_active: true, product_identifiers: [] },
            { id: variantIdB, code: "FND-A", name: "Azul", is_active: true, product_identifiers: [] },
          ],
          stock_balances: [
            { location_id: ids.location, quantity_on_hand: 4, quantity_reserved: 0, variant_id: variantIdA },
            { location_id: ids.location, quantity_on_hand: 3, quantity_reserved: 0, variant_id: variantIdB },
          ],
        },
      ],
      error: null,
    });
    mocks.catalogQuotes.mockResolvedValue({
      data: [
        {
          product_id: ids.product, variant_id: null,
          list_price_ars: 25000, final_price_ars: 25000, promotion_id: null, tax_rate_percent: 21,
        },
        {
          product_id: ids.productZero, variant_id: null,
          list_price_ars: 5000, final_price_ars: 5000, promotion_id: null, tax_rate_percent: 21,
        },
        {
          product_id: ids.productZero, variant_id: variantIdA,
          list_price_ars: 5000, final_price_ars: 5000, promotion_id: null, tax_rate_percent: 21,
        },
        {
          product_id: ids.productZero, variant_id: variantIdB,
          list_price_ars: 5200, final_price_ars: 5200, promotion_id: null, tax_rate_percent: 21,
        },
      ],
      error: null,
    });

    render(<PosWorkspace coordinator={new PosCoordinator()} />);
    await screen.findByText("Módulo pantalla A54");
    const searchInput = screen.getByLabelText("Buscar productos por código de barras o nombre");

    // Search by supplier_code filters list
    fireEvent.change(searchInput, { target: { value: "SUP-A54" } });
    expect(screen.getByText("Módulo pantalla A54")).toBeInTheDocument();
    expect(screen.queryByText("Funda silicona")).toBeNull();

    // Search by secondary_code filters list
    fireEvent.change(searchInput, { target: { value: "ALT-540" } });
    expect(screen.getByText("Módulo pantalla A54")).toBeInTheDocument();
    expect(screen.queryByText("Funda silicona")).toBeNull();

    // Exact scan of product EAN adds simple product directly
    fireEvent.change(searchInput, { target: { value: "2012345678904" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(screen.getByText("Agregado por código: Módulo pantalla A54")).toBeInTheDocument();
    expect(searchInput).toHaveValue("");

    // Exact scan of product with variants opens variant selector instead of auto-adding
    fireEvent.change(searchInput, { target: { value: "SUP-FUNDA" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    const pickerDialog = await screen.findByRole("dialog", { name: "Elegir variante" });
    expect(screen.queryByText(/Agregado por código: Funda silicona/)).toBeNull();

    fireEvent.click(within(pickerDialog).getByRole("button", { name: /Azul/ }));
    expect(screen.getByText("Agregado por código: Funda silicona (Azul)")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Elegir variante" })).toBeNull();
  });
});
