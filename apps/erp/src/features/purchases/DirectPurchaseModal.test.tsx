import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DirectPurchaseModal } from "./DirectPurchaseModal";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("../../lib/supabase", () => ({ supabase: { rpc } }));
const branch = "550e8400-e29b-41d4-a716-446655440001";
const supplier = "550e8400-e29b-41d4-a716-446655440002";
const location = "550e8400-e29b-41d4-a716-446655440003";
const product = "550e8400-e29b-41d4-a716-446655440004";
const variant = "550e8400-e29b-41d4-a716-446655440005";

describe("Registrar compra", () => {
  it("valida y envía los artículos y el envío a la RPC", async () => {
    rpc.mockReset().mockImplementation((name: string) => {
      if (name === "has_permission") return Promise.resolve({ data: true, error: null });
      if (name === "list_purchase_catalog_products") return Promise.resolve({ data: [{ id: product,
        internal_name: "Cable", internal_code: "CAB", supplier_code: "PROV", secondary_code: null, barcodes: ["789"],
        direct_cost: 100, inventory_tracking: "quantity",
        variants: [{ id: variant, code: "NEG", name: "Negro", barcodes: [] }] }], error: null });
      if (name === "get_or_create_exchange_snapshot") return Promise.resolve({ data: "snapshot", error: null });
      return Promise.resolve({ data: {}, error: null });
    });
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    render(<DirectPurchaseModal isOpen onClose={vi.fn()} onSuccess={onSuccess}
      suppliers={[{ id: supplier, name: "Proveedor" }]} branches={[{ id: branch, name: "Centro" }]}
      locations={[{ id: location, branch_id: branch, name: "Depósito", kind: "stock" }]} />);
    const dialog = within(screen.getByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Confirmar compra" })).toBeEnabled());
    await user.click(dialog.getByRole("button", { name: "Confirmar compra" }));
    expect(await dialog.findByText("Elegí un proveedor.")).toBeInTheDocument();
    await user.selectOptions(dialog.getByLabelText(/^Proveedor/), supplier);
    await user.selectOptions(dialog.getByLabelText(/^Ubicación de ingreso/), location);
    await user.type(dialog.getByLabelText("Buscar producto"), "789");
    await user.click(dialog.getByRole("button", { name: "Agregar Cable (CAB)" }));
    expect(dialog.queryByLabelText(/^IMEI/)).not.toBeInTheDocument();
    expect(dialog.queryByLabelText(/^Series/)).not.toBeInTheDocument();
    await user.selectOptions(dialog.getByLabelText(/^Variante 1/), variant);
    await user.clear(dialog.getByLabelText(/^Costo de envío/));
    await user.type(dialog.getByLabelText(/^Costo de envío/), "1.01");
    await user.selectOptions(dialog.getByLabelText("Prorrateo"), "by_value");
    await user.click(dialog.getByRole("button", { name: "Confirmar compra" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(rpc).toHaveBeenCalledWith("create_and_receive_purchase", expect.objectContaining({
      target_branch_id: branch, target_supplier_id: supplier, target_location_id: location,
      target_exchange_snapshot_id: "snapshot", shipping_amount_base: 1.01, shipping_allocation_mode: "by_value",
      lines: [{ product_id: product, variant_id: variant, quantity: 1, unit_price: 100 }],
    }));
  });

  it("valida en vivo y envía los IMEI de cada unidad en serials", async () => {
    rpc.mockReset().mockImplementation((name: string) => {
      if (name === "has_permission") return Promise.resolve({ data: true, error: null });
      if (name === "list_purchase_catalog_products") return Promise.resolve({ data: [{ id: product,
        internal_name: "Teléfono", internal_code: "TEL", supplier_code: null, secondary_code: null, barcodes: [],
        direct_cost: 100, inventory_tracking: "imei", variants: [] }], error: null });
      if (name === "get_or_create_exchange_snapshot") return Promise.resolve({ data: "snapshot", error: null });
      return Promise.resolve({ data: {}, error: null });
    });
    const user = userEvent.setup();
    const success = vi.fn();
    render(<DirectPurchaseModal isOpen onClose={vi.fn()} onSuccess={success}
      suppliers={[{ id: supplier, name: "Proveedor" }]} branches={[{ id: branch, name: "Centro" }]}
      locations={[{ id: location, branch_id: branch, name: "Depósito", kind: "stock" }]} />);
    const dialog = within(screen.getByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Confirmar compra" })).toBeEnabled());
    await user.selectOptions(dialog.getByLabelText(/^Proveedor/), supplier);
    await user.selectOptions(dialog.getByLabelText(/^Ubicación de ingreso/), location);
    await user.type(dialog.getByLabelText("Buscar producto"), "TEL");
    await user.click(dialog.getByRole("button", { name: "Agregar Teléfono (TEL)" }));
    await user.clear(dialog.getByLabelText(/^Cantidad 1/));
    await user.type(dialog.getByLabelText(/^Cantidad 1/), "2");
    const imeis = dialog.getByLabelText(/^IMEI 1/);
    await user.type(imeis, "490154203237518");
    expect(dialog.getByText("1 de 2")).toBeInTheDocument();
    expect(dialog.getByText(/cantidad de identificadores debe coincidir/i)).toBeInTheDocument();
    await user.type(imeis, "{Enter}490154203237519");
    expect(dialog.getByText("2 de 2")).toBeInTheDocument();
    expect(dialog.getByText(/dígito verificador válido/i)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Confirmar compra" }));
    expect(rpc).not.toHaveBeenCalledWith("create_and_receive_purchase", expect.anything());
    await user.clear(imeis);
    await user.type(imeis, "490154203237518{Enter}356938035643809");
    expect(dialog.queryByText(/dígito verificador válido/i)).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Confirmar compra" }));
    await waitFor(() => expect(success).toHaveBeenCalledOnce());
    expect(rpc).toHaveBeenCalledWith("create_and_receive_purchase", expect.objectContaining({
      lines: [{ product_id: product, variant_id: null, quantity: 2, unit_price: 100,
        serials: ["490154203237518", "356938035643809"] }],
    }));
  });

  it("rechaza identificadores duplicados entre líneas", async () => {
    rpc.mockReset().mockImplementation((name: string) => Promise.resolve(name === "has_permission"
      ? { data: true, error: null } : name === "list_purchase_catalog_products"
      ? { data: [{ id: product, internal_name: "Teléfono", internal_code: "TEL", supplier_code: null,
        secondary_code: null, barcodes: [], direct_cost: 100, inventory_tracking: "serial", variants: [] }], error: null }
      : { data: "snapshot", error: null }));
    const user = userEvent.setup();
    render(<DirectPurchaseModal isOpen onClose={vi.fn()} onSuccess={vi.fn()}
      suppliers={[{ id: supplier, name: "Proveedor" }]} branches={[{ id: branch, name: "Centro" }]}
      locations={[{ id: location, branch_id: branch, name: "Depósito", kind: "stock" }]} />);
    const dialog = within(screen.getByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Confirmar compra" })).toBeEnabled());
    for (let i = 0; i < 2; i++) {
      await user.type(dialog.getByLabelText("Buscar producto"), "TEL");
      await user.click(dialog.getByRole("button", { name: "Agregar Teléfono (TEL)" }));
    }
    await user.type(dialog.getByLabelText(/^Series 1/), "A-12");
    await user.type(dialog.getByLabelText(/^Series 2/), "a12");
    expect(dialog.getAllByText(/identificadores duplicados en la compra/i)).toHaveLength(2);
  });

  it("reintenta con la misma clave, snapshot e identificadores ante resultado incierto", async () => {
    let attempts = 0;
    rpc.mockReset().mockImplementation((name: string) => {
      if (name === "has_permission") return Promise.resolve({ data: true, error: null });
      if (name === "list_purchase_catalog_products") return Promise.resolve({ data: [{ id: product,
        internal_name: "Equipo", internal_code: "EQ", supplier_code: null, secondary_code: null, barcodes: [],
        direct_cost: 100, inventory_tracking: "serial", variants: [] }], error: null });
      if (name === "get_or_create_exchange_snapshot") return Promise.resolve({ data: "snapshot", error: null });
      attempts++;
      return Promise.resolve(attempts === 1 ? { data: null, error: new Error("Failed to fetch") } : { data: {}, error: null });
    });
    const user = userEvent.setup();
    const success = vi.fn();
    render(<DirectPurchaseModal isOpen onClose={vi.fn()} onSuccess={success}
      suppliers={[{ id: supplier, name: "Proveedor" }]} branches={[{ id: branch, name: "Centro" }]}
      locations={[{ id: location, branch_id: branch, name: "Depósito", kind: "stock" }]} />);
    const dialog = within(screen.getByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Confirmar compra" })).toBeEnabled());
    await user.selectOptions(dialog.getByLabelText(/^Proveedor/), supplier);
    await user.selectOptions(dialog.getByLabelText(/^Ubicación de ingreso/), location);
    await user.type(dialog.getByLabelText("Buscar producto"), "EQ");
    await user.click(dialog.getByRole("button", { name: "Agregar Equipo (EQ)" }));
    await user.type(dialog.getByLabelText(/^Series 1/), "ABC-1");
    await user.click(dialog.getByRole("button", { name: "Confirmar compra" }));
    expect(await dialog.findByRole("button", { name: "Reintentar compra" })).toBeEnabled();
    await user.click(dialog.getByRole("button", { name: "Reintentar compra" }));
    await waitFor(() => expect(success).toHaveBeenCalledOnce());
    const calls = rpc.mock.calls.filter(([name]) => name === "create_and_receive_purchase");
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toEqual(calls[1][1]);
    expect(calls[0][1]).toEqual(expect.objectContaining({ lines: [expect.objectContaining({ serials: ["ABC-1"] })] }));
    expect(rpc.mock.calls.filter(([name]) => name === "get_or_create_exchange_snapshot")).toHaveLength(1);
  });

  it("no permite confirmar sin permiso de ajuste para artículos serializados", async () => {
    rpc.mockReset().mockImplementation((name: string, args: { permission_code?: string }) => {
      if (name === "has_permission") return Promise.resolve({ data: args.permission_code !== "stock.adjust", error: null });
      return Promise.resolve({ data: [{ id: product, internal_name: "Equipo", internal_code: "EQ",
        supplier_code: null, secondary_code: null, barcodes: [], direct_cost: 100,
        inventory_tracking: "serial", variants: [] }], error: null });
    });
    const user = userEvent.setup();
    render(<DirectPurchaseModal isOpen onClose={vi.fn()} onSuccess={vi.fn()}
      suppliers={[{ id: supplier, name: "Proveedor" }]} branches={[{ id: branch, name: "Centro" }]}
      locations={[{ id: location, branch_id: branch, name: "Depósito", kind: "stock" }]} />);
    const dialog = within(screen.getByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Confirmar compra" })).toBeEnabled());
    await user.type(dialog.getByLabelText("Buscar producto"), "EQ");
    await user.click(dialog.getByRole("button", { name: "Agregar Equipo (EQ)" }));
    expect(dialog.getByRole("button", { name: "Confirmar compra" })).toBeDisabled();
    expect(dialog.getByText(/Faltan permisos/)).toBeInTheDocument();
  });

  it.each(["42501", "40P01", "PGRST202"])("deja editable el formulario después de un rechazo definitivo (%s)", async (code) => {
    rpc.mockReset().mockImplementation((name: string) => {
      if (name === "has_permission") return Promise.resolve({ data: true, error: null });
      if (name === "list_purchase_catalog_products") return Promise.resolve({ data: [{ id: product,
        internal_name: "Cable", internal_code: "CAB", supplier_code: null, secondary_code: null, barcodes: [],
        direct_cost: 100, inventory_tracking: "quantity", variants: [] }], error: null });
      if (name === "get_or_create_exchange_snapshot") return Promise.resolve({ data: "snapshot", error: null });
      return Promise.resolve({ data: null, error: { code, message: "rejected" } });
    });
    const user = userEvent.setup();
    render(<DirectPurchaseModal isOpen onClose={vi.fn()} onSuccess={vi.fn()}
      suppliers={[{ id: supplier, name: "Proveedor" }]} branches={[{ id: branch, name: "Centro" }]}
      locations={[{ id: location, branch_id: branch, name: "Depósito", kind: "stock" }]} />);
    const dialog = within(screen.getByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Confirmar compra" })).toBeEnabled());
    await user.selectOptions(dialog.getByLabelText(/^Proveedor/), supplier);
    await user.selectOptions(dialog.getByLabelText(/^Ubicación de ingreso/), location);
    await user.type(dialog.getByLabelText("Buscar producto"), "CAB");
    await user.click(dialog.getByRole("button", { name: "Agregar Cable (CAB)" }));
    await user.click(dialog.getByRole("button", { name: "Confirmar compra" }));
    await waitFor(() => expect(dialog.getByLabelText(/^Proveedor/)).toBeEnabled());
    expect(dialog.queryByText(/resultado puede estar pendiente/i)).not.toBeInTheDocument();
  });

  it("usa ConfirmDialog del ERP al descartar un intento pendiente", async () => {
    rpc.mockReset().mockImplementation((name: string) => {
      if (name === "has_permission") return Promise.resolve({ data: true, error: null });
      if (name === "list_purchase_catalog_products") {
        return Promise.resolve({
          data: [{
            id: product, internal_name: "Cable", internal_code: "CAB", supplier_code: null,
            secondary_code: null, barcodes: [], direct_cost: 100, inventory_tracking: "quantity", variants: [],
          }],
          error: null,
        });
      }
      if (name === "get_or_create_exchange_snapshot") return Promise.resolve({ data: "snapshot", error: null });
      return Promise.resolve({ data: null, error: new Error("Failed to fetch") });
    });
    const confirmSpy = vi.spyOn(window, "confirm");
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <DirectPurchaseModal
        isOpen
        onClose={onClose}
        onSuccess={vi.fn()}
        suppliers={[{ id: supplier, name: "Proveedor" }]}
        branches={[{ id: branch, name: "Centro" }]}
        locations={[{ id: location, branch_id: branch, name: "Depósito", kind: "stock" }]}
      />,
    );
    const dialog = within(screen.getByRole("dialog", { name: "Registrar compra" }));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Confirmar compra" })).toBeEnabled());
    await user.selectOptions(dialog.getByLabelText(/^Proveedor/), supplier);
    await user.selectOptions(dialog.getByLabelText(/^Ubicación de ingreso/), location);
    await user.type(dialog.getByLabelText("Buscar producto"), "CAB");
    await user.click(dialog.getByRole("button", { name: "Agregar Cable (CAB)" }));
    await user.click(dialog.getByRole("button", { name: "Confirmar compra" }));
    await user.click(await dialog.findByRole("button", { name: "Descartar intento" }));
    expect(confirmSpy).not.toHaveBeenCalled();
    const confirmDialog = within(screen.getByRole("dialog", { name: "Descartar intento de compra" }));
    await user.click(confirmDialog.getByRole("button", { name: "Descartar intento" }));
    expect(onClose).toHaveBeenCalledOnce();
    confirmSpy.mockRestore();
  });
});

