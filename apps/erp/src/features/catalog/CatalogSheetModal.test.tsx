import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { CatalogSheetModal } from "./CatalogSheetModal";
import type { DbCatalogProduct, MasterLocation } from "./schemas";

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  upload: vi.fn(),
  publicUrl: vi.fn(),
  loadError: null as { code: string; message: string } | null,
  barcodeLookups: 0,
  hasSales: false,
  costData: { direct_cost: 50, effective_cost: 50 } as {
    direct_cost: number;
    effective_cost: number;
  },
  costComponents: [] as Array<{ concept: string; amount: number }>,
  types: [] as Array<{
    id: string;
    name: string;
    code?: string;
    sheet_template: string;
    product_type_attributes: Array<{
      key: string;
      label: string;
      kind: string;
      options: string[];
      required: boolean;
      position: number;
      is_active: boolean;
    }>;
  }>,
}));
const supplier = {
  id: "80000000-0000-4000-8000-000000000008",
  display_name: "Distribuidor",
  is_active: true,
};
const red = { id: "70000000-0000-4000-8000-000000000007", name: "Rojo" };
const color = { id: "60000000-0000-4000-8000-000000000006", name: "Negro" };
vi.mock("../../lib/supabase", () => ({
  supabase: {
    rpc: (name: string, args: unknown) => {
      if (name === "get_catalog_sheet_cost") {
        return Promise.resolve({ data: mock.costData, error: null });
      }
      if (name === "product_has_sales") {
        return Promise.resolve({ data: mock.hasSales, error: null });
      }
      if (name === "list_catalog_suppliers") {
        return Promise.resolve({ data: [supplier], error: null });
      }
      return mock.rpc(name, args);
    },
    from: (table: string) => {
      const result = {
        data:
          table === "colors"
            ? [color, red]
            : table === "product_types"
              ? mock.types
              : table === "product_cost_components"
                ? mock.costComponents
                : [],
        error: mock.loadError,
      };
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => Promise.resolve(result),
        limit: () => {
          mock.barcodeLookups += 1;
          return Promise.resolve({
            data: mock.barcodeLookups === 1 ? [{ id: "used" }] : [],
            error: null,
          });
        },
        then: (
          resolve: (value: typeof result) => unknown,
          reject: (error: unknown) => unknown,
        ) => Promise.resolve(result).then(resolve, reject),
      };
      return chain;
    },
    storage: { from: () => ({ upload: mock.upload, getPublicUrl: mock.publicUrl }) },
  },
}));
const category = { id: "10000000-0000-4000-8000-000000000001", code: "ACC", name: "Accesorios" };
const brand = { id: "20000000-0000-4000-8000-000000000002", code: "GEN", name: "Genérico" };
const product: DbCatalogProduct = { id: "90000000-0000-4000-8000-000000000009", internal_code: "ACC-001", internal_name: "Cable USB", public_name: null, public_description: "Anterior", category_id: category.id, brand_id: brand.id, base_sale_price: 100, tax_rate_percent: 21, is_active: true, item_kind: "product", inventory_tracking: "quantity", created_at: "2026-01-01", updated_at: "2026-01-01T00:00:00.123456+00:00", sheet_template: "accesorio", web_status: "draft", media_initialized: true };
const location = { id: "30000000-0000-4000-8000-000000000003", branch_id: "40000000-0000-4000-8000-000000000004", code: "DEP", name: "Depósito", allows_sale: true, is_active: true };
const quarantine = { ...location, id: "30000000-0000-4000-8000-000000000006", name: "Cuarentena de canjes", allows_sale: false };
const inactive = { ...location, id: "30000000-0000-4000-8000-000000000007", name: "Depósito inactivo", is_active: false };
const counter = { ...location, id: "30000000-0000-4000-8000-000000000008", name: "Mostrador" };
const renderSheet = (item: DbCatalogProduct | null = null, onClose = vi.fn(), locations: MasterLocation[] = [location]) => render(<CatalogSheetModal isOpen onClose={onClose} onSuccess={vi.fn()} product={item} categories={[category]} brands={[brand]} models={[]} locations={locations} />);
const fill = () => { fireEvent.change(screen.getByLabelText("Categoría (obligatorio)"), { target: { value: category.id } }); fireEvent.change(screen.getByLabelText("Marca (obligatorio)"), { target: { value: brand.id } }); fireEvent.change(screen.getByLabelText("Nombre (obligatorio)"), { target: { value: "Cable USB" } }); fireEvent.change(screen.getByLabelText("Costo estimado ARS (obligatorio)"), { target: { value: "50" } }); };
const addColor = () => {
  fireEvent.change(screen.getByLabelText("Color del catálogo"), { target: { value: color.id } });
  fireEvent.click(screen.getByRole("button", { name: "Agregar color" }));
};
const save = () => fireEvent.click(screen.getByRole("button", { name: "Guardar ficha" }));
beforeEach(() => {
  mock.loadError = null;
  mock.barcodeLookups = 0;
  mock.hasSales = false;
  mock.costData = { direct_cost: 50, effective_cost: 50 };
  mock.costComponents = [];
  mock.types = [];
  mock.rpc.mockReset();
  mock.upload.mockReset();
  mock.publicUrl.mockReset();
  mock.rpc.mockResolvedValue({ data: {}, error: null });
});
afterEach(cleanup);
describe("ficha guiada", () => {
  it("permite volver de un tipo personalizado al tipo base con la misma plantilla", async () => {
    const custom = "10000000-0000-4000-8000-000000000023";
    const builtin = "10000000-0000-4000-8000-000000000024";
    mock.types = [
      { id: custom, name: "Cargador", sheet_template: "accesorio", product_type_attributes: [] },
      { id: builtin, name: "Accesorio", code: "SHEET-ACCESORIO", sheet_template: "accesorio", product_type_attributes: [] },
    ];
    renderSheet({ ...product, product_type_id: custom });
    await screen.findByRole("option", { name: "Cargador" });
    fireEvent.change(screen.getByLabelText("Tipo (obligatorio)"), { target: { value: "accesorio" } });
    save();
    expect(await screen.findByText(/Tipo: Cargador → Accesorio/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.objectContaining({
      payload: expect.objectContaining({ product_type_id: builtin, sheet_template: "accesorio" }),
    })));
  });
  it("muestra atributos de un tipo con plantilla de accesorio", async () => {
    const id = "10000000-0000-4000-8000-000000000023";
    mock.types = [{ id, name: "Cargador", sheet_template: "accesorio", product_type_attributes: [{
      key: "potencia", label: "Potencia", kind: "number", options: [], required: true, position: 1, is_active: true,
    }] }];
    renderSheet();
    await screen.findByRole("option", { name: "Cargador" });
    fill();
    fireEvent.change(screen.getByLabelText("Tipo (obligatorio)"), { target: { value: `custom:${id}` } });
    fireEvent.change(screen.getByLabelText("Potencia (obligatorio)"), { target: { value: "20" } });
    save();
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.objectContaining({
      payload: expect.objectContaining({ product_type_id: id, sheet_template: "accesorio", type_attributes: { potencia: 20 } }),
    })));
  });
  it("muestra los atributos del tipo genérico elegido y los guarda", async () => {
    const id = "10000000-0000-4000-8000-000000000022";
    mock.types = [{ id, name: "Repuesto", sheet_template: "generic", product_type_attributes: [{
      key: "calidad", label: "Calidad", kind: "select", options: ["Original", "Alternativo"],
      required: true, position: 1, is_active: true,
    }] }];
    renderSheet();
    await screen.findByRole("option", { name: "Repuesto" });
    fill();
    fireEvent.change(screen.getByLabelText("Tipo (obligatorio)"), { target: { value: `generic:${id}` } });
    fireEvent.change(screen.getByLabelText("Calidad (obligatorio)"), { target: { value: "Original" } });
    save();
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.objectContaining({
      payload: expect.objectContaining({ product_type_id: id, sheet_template: "generic", type_attributes: { calidad: "Original" } }),
    })));
  });
  it("guarda un código de barras manual para un producto sin variantes", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    fill();
    fireEvent.change(screen.getByLabelText("Código de barras del producto"), { target: { value: "7790000000001" } });
    save();
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.objectContaining({
      payload: expect.objectContaining({ barcode: "7790000000001" }),
    })));
  });
  it("busca unicidad y reintenta si el EAN generado ya existe", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    addColor();
    fireEvent.click(screen.getByRole("button", { name: "Generar EAN-13 interno Negro" }));
    await waitFor(() => expect(mock.barcodeLookups).toBe(2));
    expect((screen.getByLabelText("Código de barras") as HTMLInputElement).value).toMatch(/^2[0-9]\d{11}$/);
  });
  it("muestra rentabilidad y persiste costos prorrateados y proveedor", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    fill();
    fireEvent.change(screen.getByLabelText("Precio final ARS con IVA incluido (obligatorio)"), { target: { value: "120" } });
    fireEvent.change(screen.getByLabelText("Envío total ARS"), { target: { value: "40" } });
    fireEvent.change(screen.getByLabelText("Unidades para prorratear"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar envío por unidad" }));
    const summary = screen.getByRole("group", { name: "Resumen de costos" });
    expect(summary).toHaveTextContent(/Costo efectivo\s*ARS\s*60,00/);
    expect(summary).toHaveTextContent("Markup 100,00%");
    expect(summary).toHaveTextContent("Margen 50,00%");
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: supplier.id } });
    fireEvent.change(screen.getByLabelText("Código de proveedor"), { target: { value: "PROV-1" } });
    fireEvent.change(screen.getByLabelText("Código secundario"), { target: { value: "ALT-1" } });
    save();
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith(
        "save_catalog_product_sheet",
        expect.objectContaining({
          payload: expect.objectContaining({
            direct_cost: 50,
            supplier_code: "PROV-1",
            secondary_code: "ALT-1",
            preferred_supplier_id: supplier.id,
            cost_components: [{ concept: "Envío", amount: 10 }],
          }),
        }),
      ),
    );
    expect(mock.rpc.mock.calls[0][1].payload).not.toHaveProperty("base_cost");
  });
  it("reconstruye el costo directo desde la RPC sin recortar al reabrir", async () => {
    mock.costData = { direct_cost: 100, effective_cost: 220 };
    mock.costComponents = [{ concept: "Envío", amount: 120 }];
    renderSheet(product);
    await screen.findByRole("option", { name: "Negro" });
    expect(screen.getByLabelText("Costo ARS (solo si lo actualizás)")).toHaveValue("100");
    expect(screen.getByRole("group", { name: "Resumen de costos" })).toHaveTextContent(/Costo efectivo\s*ARS\s*220,00/);
  });
  it("confirma cambios por variante y advierte por ventas previas sin stock", async () => {
    mock.hasSales = true;
    renderSheet({
      ...product,
      stock_balances: [],
      product_variants: [
        {
          id: "var-1",
          code: "COL-1",
          name: "Negro",
          color_id: color.id,
          price_delta: 0,
          final_price_ars: null,
          is_active: true,
        },
      ],
    });
    await screen.findByRole("option", { name: "Rojo" });
    fireEvent.change(screen.getByLabelText("Precio Negro"), { target: { value: "own" } });
    fireEvent.change(screen.getByLabelText("Precio propio Negro"), { target: { value: "180" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Activo" }));
    save();
    const msg = await screen.findByText(/Precio Negro: Heredado → \$180/);
    expect(msg).toHaveTextContent("Estado Negro: Activa → Inactiva");
    expect(msg).toHaveTextContent("Este producto tiene ventas registradas.");
    expect(msg).not.toHaveTextContent("Este producto tiene stock.");
    expect(mock.rpc).not.toHaveBeenCalledWith("save_catalog_product_sheet", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.anything()),
    );
  });
  it("confirma precio y costo con stock antes de guardar", async () => {
    renderSheet({ ...product, stock_balances: [{ quantity_on_hand: 2, quantity_reserved: 0, variant_id: null }] });
    await screen.findByRole("option", { name: "Negro" });
    fireEvent.change(screen.getByLabelText("Precio final ARS con IVA incluido (obligatorio)"), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText("Costo ARS (solo si lo actualizás)"), { target: { value: "70" } });
    save();
    expect(await screen.findByText(/Precio: 100 → 150/)).toHaveTextContent("Costo efectivo: 50 → 70");
    expect(screen.getByText(/Este producto tiene stock/)).toBeInTheDocument();
    expect(mock.rpc).not.toHaveBeenCalledWith("save_catalog_product_sheet", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.anything()));
  });
  it("muestra el error de categoría junto al campo y con estilo de error", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    fill();
    const select = screen.getByLabelText("Categoría (obligatorio)");
    fireEvent.change(select, { target: { value: "" } });
    save();

    const alert = await screen.findByText("Elegí una categoría.");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert.getAttribute("style")).toContain("--rose-text");
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveAccessibleDescription("Elegí una categoría.");
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("solo ofrece ubicaciones activas de venta y no elige una si hay varias", async () => {
    renderSheet(null, vi.fn(), [quarantine, location, inactive, counter]);
    await screen.findByRole("option", { name: "Negro" });
    addColor();

    const select = screen.getByLabelText("Ubicación inicial Negro");
    expect(select).toHaveValue("");
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Elegí una ubicación…", "Depósito", "Mostrador",
    ]);
    expect(screen.getByLabelText("Sirve para")).toHaveAttribute("role", "combobox");
  });
  it("ofrece un botón claro para gestionar tipos, categorías, marcas y modelos", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    expect(screen.getByRole("button", { name: "Gestionar tipos, categorías, marcas y modelos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ Nuevo tipo" })).not.toBeInTheDocument();
  });
  it("elige modelos compatibles con búsqueda y chips", async () => {
    const model = { id: "50000000-0000-4000-8000-000000000005", brand_id: brand.id, code: "M1", name: "Galaxy A15" };
    const other = { id: "50000000-0000-4000-8000-000000000015", brand_id: brand.id, code: "M2", name: "Moto G24" };
    render(<CatalogSheetModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} product={null} categories={[category]} brands={[brand]} models={[model, other]} locations={[location]} />);
    await screen.findByRole("option", { name: "Negro" });
    const input = screen.getByLabelText("Sirve para");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "galaxy" } });
    expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(1);
    fireEvent.click(screen.getByRole("option", { name: "Genérico Galaxy A15" }));
    expect(screen.getByRole("button", { name: "Quitar Genérico Galaxy A15" })).toBeInTheDocument();
  });
  it("no pierde lo editado si la lista entrega otro objeto del mismo producto", async () => {
    const view = (item: DbCatalogProduct) => (
      <CatalogSheetModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} product={item} categories={[category]} brands={[brand]} models={[]} locations={[location]} />
    );
    const { rerender } = render(view(product));
    await screen.findByRole("option", { name: "Negro" });
    fireEvent.change(screen.getByLabelText("Nombre (obligatorio)"), { target: { value: "Cable editado" } });
    rerender(view({ ...product, internal_name: "Cable recargado", updated_at: "2026-02-02T00:00:00+00:00" }));
    await waitFor(() => expect(screen.getByLabelText("Nombre (obligatorio)")).toHaveValue("Cable editado"));
  });
  it("crea el producto con el RPC de ficha sin publicar", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Guardar ficha" }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith(
        "save_catalog_product_sheet",
        expect.objectContaining({
          payload: expect.objectContaining({ internal_name: "Cable USB", direct_cost: 50 }),
        }),
      ),
    );
    expect(mock.rpc.mock.calls[0][1].payload).not.toHaveProperty("base_cost");
    expect(mock.rpc).not.toHaveBeenCalledWith("publish_catalog_product", expect.anything());
  });
  it("separa la descripción interna de la web", async () => {
    renderSheet(product); await screen.findByRole("option", { name: "Negro" });
    fireEvent.change(screen.getByLabelText("Descripción interna (no se publica)"), { target: { value: "Uso interno" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar ficha" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", { payload: { id: product.id, internal_description: "Uso interno" }, p_expected_updated_at: product.updated_at }));
  });
  it("envía el ingreso inicial por color y ubicación", async () => {
    renderSheet(null, vi.fn(), [quarantine, location, inactive]); await screen.findByRole("option", { name: "Negro" }); fill();
    addColor();
    expect(screen.getByLabelText("Ubicación inicial Negro")).toHaveValue(location.id);
    expect(screen.getByLabelText("Cantidad inicial Negro")).toHaveDisplayValue("");
    expect(screen.getByLabelText("Costo unitario inicial Negro")).toHaveDisplayValue("");
    fireEvent.change(screen.getByLabelText("Cantidad inicial Negro"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Costo unitario inicial Negro"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar ficha" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.objectContaining({ payload: expect.objectContaining({ initial_stock: [expect.objectContaining({ quantity: 3, location_id: location.id, unit_cost: 12, variant_code: expect.any(String) })] }) })));
  });
  it("propaga el costo común sin reemplazar una variante editada manualmente", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    fill();
    addColor();
    fireEvent.change(screen.getByLabelText("Color del catálogo"), { target: { value: red.id } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar color" }));
    fireEvent.change(screen.getByLabelText("Costo unitario para todas las variantes"), { target: { value: "12" } });
    expect(screen.getByLabelText("Costo unitario inicial Negro")).toHaveValue("12");
    expect(screen.getByLabelText("Costo unitario inicial Rojo")).toHaveValue("12");
    fireEvent.change(screen.getByLabelText("Cantidad inicial Negro"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Cantidad inicial Rojo"), { target: { value: "3" } });
    expect(screen.getByLabelText("Costo unitario inicial Negro")).toHaveValue("12");
    expect(screen.getByLabelText("Costo unitario inicial Rojo")).toHaveValue("12");
    fireEvent.change(screen.getByLabelText("Costo unitario inicial Rojo"), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText("Costo unitario para todas las variantes"), { target: { value: "14" } });
    expect(screen.getByLabelText("Costo unitario inicial Negro")).toHaveValue("14");
    expect(screen.getByLabelText("Costo unitario inicial Rojo")).toHaveValue("15");
    save();
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.objectContaining({
      payload: expect.objectContaining({ initial_stock: [
        expect.objectContaining({ quantity: 2, unit_cost: 14 }),
        expect.objectContaining({ quantity: 3, unit_cost: 15 }),
      ] }),
    })));
  });
  it("pide costo inicial explícito y confirma el costo cero antes de guardar", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    fill();
    addColor();
    fireEvent.change(screen.getByLabelText("Cantidad inicial Negro"), { target: { value: "3" } });
    save();
    expect(await screen.findByText("Ingresá el costo unitario.")).toHaveAttribute("role", "alert");
    expect(mock.rpc).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Costo unitario inicial Negro"), { target: { value: "0" } });
    save();
    expect(await screen.findByText("Confirmá que el costo es cero.")).toHaveAttribute("role", "alert");
    expect(mock.rpc).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Confirmo que el costo es cero" }));
    save();
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.objectContaining({
      payload: expect.objectContaining({ initial_stock: [expect.objectContaining({ unit_cost: 0 })] }),
    })));
  });
  it("sin stock omite initial_stock y no cierra si falla el RPC", async () => {
    const onClose = vi.fn(); mock.rpc.mockResolvedValue({ data: null, error: { message: "Error al guardar" } });
    renderSheet(null, onClose); await screen.findByRole("option", { name: "Negro" }); fill();
    fireEvent.click(screen.getByRole("button", { name: "Guardar ficha" }));
    const alert = await within(screen.getByRole("dialog")).findByRole("alert");
    expect(alert).toHaveTextContent("Error al guardar");
    expect(alert.getAttribute("style")).toContain("--rose-text");
    expect(mock.rpc.mock.calls[0][1].payload).not.toHaveProperty("initial_stock");
    expect(onClose).not.toHaveBeenCalled();
  });
  it("muestra el checklist antes de publicar", async () => {
    mock.rpc.mockResolvedValue({ data: { ready: false, missing: ["missing_primary_image", "invalid_base_price"] }, error: null });
    renderSheet(product); await screen.findByRole("option", { name: "Negro" }); fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
    expect(await screen.findByText("Falta la foto principal.")).toBeInTheDocument(); expect(screen.getByText("El precio debe ser mayor a cero.")).toBeInTheDocument();
    expect(mock.rpc).not.toHaveBeenCalledWith("publish_catalog_product", expect.anything());
  });
  it("editar descripción no envía nombre ni existencias y conserva timestamp exacto", async () => {
    renderSheet(product); await screen.findByRole("option", { name: "Negro" }); fireEvent.change(screen.getByLabelText("Descripción web"), { target: { value: "Nueva" } }); fireEvent.click(screen.getByRole("button", { name: "Guardar ficha" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", { payload: { id: product.id, public_description: "Nueva" }, p_expected_updated_at: product.updated_at }));
    expect(screen.getByLabelText("Nombre (obligatorio)")).toHaveValue("Cable USB");
  });
  it("agregar color lo envía como variante de catálogo", async () => {
    renderSheet(); await screen.findByRole("option", { name: "Negro" }); fill(); fireEvent.change(screen.getByLabelText("Color del catálogo"), { target: { value: color.id } }); fireEvent.click(screen.getByRole("button", { name: "Agregar color" })); fireEvent.click(screen.getByRole("button", { name: "Guardar ficha" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_product_sheet", expect.objectContaining({ payload: expect.objectContaining({ variants: [expect.objectContaining({ color_id: color.id, name: "Negro", final_price_mode: "inherit" })] }) })));
    expect(mock.rpc.mock.calls[0][1].payload).not.toHaveProperty("initial_stock");
  });
  it("si falla una foto informa el archivo y no llama al RPC", async () => {
    mock.upload.mockResolvedValue({ error: { message: "Storage no disponible" } }); renderSheet(); await screen.findByRole("option", { name: "Negro" }); fill();
    fireEvent.change(screen.getByLabelText("Agregar fotos"), { target: { files: [new File(["x"], "cable.jpg", { type: "image/jpeg" })] } }); fireEvent.click(screen.getByRole("button", { name: "Guardar ficha" }));
    expect(await screen.findByText(/No se pudo subir cable.jpg/)).toBeInTheDocument(); expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("pausa un producto publicado", async () => {
    renderSheet({ ...product, web_status: "published" });
    await screen.findByRole("option", { name: "Negro" });
    fireEvent.click(screen.getByRole("button", { name: "Pausar" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("unpublish_catalog_product", { p_product_id: product.id }));
  });
  it("reanuda solo después del checklist", async () => {
    mock.rpc.mockResolvedValue({ data: { ready: true, missing: [] }, error: null });
    renderSheet({ ...product, web_status: "paused" });
    await screen.findByRole("option", { name: "Negro" });
    fireEvent.click(screen.getByRole("button", { name: "Reanudar" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("publish_catalog_product", { p_product_id: product.id }));
    expect(mock.rpc.mock.calls[0][0]).toBe("get_catalog_publish_checklist");
  });
  it("muestra aviso si faltan las migraciones", async () => {
    mock.loadError = { code: "PGRST202", message: "unavailable" };
    renderSheet();
    expect(await screen.findByText("La ficha nueva requiere actualizar la base.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar ficha" })).toBeDisabled();
  });
  it("no sobrescribe el nombre editado al cambiar precio o foto", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    fill();
    fireEvent.change(screen.getByLabelText("Precio final ARS con IVA incluido (obligatorio)"), { target: { value: "120" } });
    fireEvent.change(screen.getByLabelText("Agregar fotos"), { target: { files: [new File(["x"], "foto.jpg", { type: "image/jpeg" })] } });
    expect(screen.getByLabelText("Nombre (obligatorio)")).toHaveValue("Cable USB");
  });

  it("organiza la ficha en secciones y permite reordenar y quitar fotos", async () => {
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    for (const title of ["Clasificación", "Costos y precio", "Códigos", "Variantes y stock", "Publicación web", "Fotos"]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    fireEvent.change(screen.getByLabelText("Agregar fotos"), {
      target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" }), new File(["y"], "b.jpg", { type: "image/jpeg" })] },
    });
    expect(screen.getAllByRole("radio", { name: "Principal" })[0]).toBeChecked();
    expect(screen.getByRole("button", { name: "Subir a.jpg" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Bajar a.jpg" }));
    expect(screen.getByRole("button", { name: "Subir b.jpg" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Quitar a.jpg" }));
    expect(screen.queryByRole("button", { name: "Quitar a.jpg" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quitar b.jpg" })).toBeInTheDocument();
  });

  it("confirma la recodificación en el diálogo del ERP", async () => {
    renderSheet(product);
    await screen.findByRole("option", { name: "Negro" });
    fireEvent.change(screen.getByLabelText("Nuevo código"), { target: { value: "ACC-002" } });
    fireEvent.click(screen.getByRole("button", { name: "Recodificar" }));
    expect(mock.rpc).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole("button", { name: "Recodificar" });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("recode_catalog_product", { p_product_id: product.id, p_new_code: "ACC-002" }));
  });
  it("crea un color del catálogo mediante el RPC autorizado", async () => {
    mock.rpc.mockResolvedValue({ data: { id: "70000000-0000-4000-8000-000000000007", name: "Azul" }, error: null });
    renderSheet();
    await screen.findByRole("option", { name: "Negro" });
    fireEvent.change(screen.getByLabelText("Crear color nuevo"), { target: { value: "Azul" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear color" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_catalog_color", { p_name: "Azul" }));
    expect(await screen.findByRole("option", { name: "Azul" })).toBeInTheDocument();
  });

  it("omite direct_cost si se vacía el campo de costo al editar otros costos", async () => {
    mock.costData = { direct_cost: 100, effective_cost: 100 };
    renderSheet(product);
    await screen.findByRole("option", { name: "Negro" });
    fireEvent.change(screen.getByLabelText("Costo ARS (solo si lo actualizás)"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Agregar costo" }));
    fireEvent.change(screen.getByLabelText("Concepto 1"), { target: { value: "Envío" } });
    fireEvent.change(screen.getByLabelText("Monto 1"), { target: { value: "20" } });
    expect(screen.getByRole("group", { name: "Resumen de costos" })).toHaveTextContent(/Costo efectivo\s*ARS\s*120,00/);
    save();
    expect(await screen.findByText(/Costo efectivo: 100 → 120/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith(
        "save_catalog_product_sheet",
        expect.objectContaining({
          payload: expect.objectContaining({
            id: product.id,
            cost_components: [{ concept: "Envío", amount: 20 }],
          }),
        }),
      ),
    );
    expect(mock.rpc.mock.calls[0][1].payload).not.toHaveProperty("direct_cost");
  });

});
