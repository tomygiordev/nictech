import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SetupWizard } from "./SetupWizard";
import {
  guardarAjuste, getOrganizationProfile, listSystemSettings, saveSetupBranch, updateOrganizationProfile, type SystemBranch,
} from "./api";
import { importSetupRow, listImportMasters } from "./setupImportApi";
import {
  createPaymentMethodSetting, listPaymentMethodSettings, setPaymentMethodActive,
} from "../payments/paymentMethodSettingsApi";

vi.mock("./api", () => ({
  guardarAjuste: vi.fn(), getOrganizationProfile: vi.fn(), listSystemSettings: vi.fn(),
  saveSetupBranch: vi.fn(), updateOrganizationProfile: vi.fn(),
}));
vi.mock("./setupImportApi", () => ({ importSetupRow: vi.fn(), listImportMasters: vi.fn() }));
vi.mock("./UpdatesCard", () => ({ UpdatesCard: () => null }));
vi.mock("./NavigationSettings", () => ({ NavigationSettings: () => <div>Formulario de módulos</div> }));
vi.mock("./RoleAssignment", () => ({ RoleAssignment: () => <div>Asignación de roles</div> }));
vi.mock("./RoleEditor", () => ({ RoleEditor: () => <div>Editor de roles</div> }));
vi.mock("../payments/InstallmentPlanSettings", () => ({ InstallmentPlanSettings: () => <div>Planes de pago</div> }));
vi.mock("../payments/paymentMethodSettingsApi", () => ({
  listPaymentMethodSettings: vi.fn(), createPaymentMethodSetting: vi.fn(), setPaymentMethodActive: vi.fn(),
}));
vi.mock("../catalog/CatalogTypesManagement", () => ({
  CatalogTypesManagement: ({ onClose }: { onClose: () => void }) =>
    <button type="button" onClick={onClose}>Cerrar maestros</button>,
}));
vi.mock("../../auth/ErpAuthContext", () => ({
  useErpAuth: () => ({ organizationId: "org", hasPermission: () => true }),
}));

const branch: SystemBranch = { id: "branch", name: "Centro", code: "CENTRO", phone: null, is_active: true };
const renderWizard = (branches: SystemBranch[] = []) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <SetupWizard branches={branches} users={[]} loading={false} error={null} />
  </QueryClientProvider>);
};
const startAt = (step: number, completed = false) => {
  vi.mocked(listSystemSettings).mockResolvedValue([{
    key: "setup.progress", branch_id: null, value: { step, completed }, updated_at: "",
  }]);
};
const upload = async (text: string, filename = "clientes.csv") => {
  const input = await screen.findByLabelText("Archivo CSV");
  const file = new File([text], filename, { type: "text/csv" });
  Object.defineProperty(file, "text", { value: async () => text });
  fireEvent.change(input, { target: { files: [file] } });
};

describe("asistente de configuración", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("crypto", webcrypto);
    vi.mocked(listSystemSettings).mockResolvedValue([]);
    vi.mocked(guardarAjuste).mockResolvedValue();
    vi.mocked(getOrganizationProfile).mockResolvedValue({
      id: "org", display_name: "Mi Local", legal_name: "Mi Local", tax_id: null,
      default_currency: "ARS", timezone: "America/Argentina/Buenos_Aires",
    });
    vi.mocked(listPaymentMethodSettings).mockResolvedValue([]);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("avanza y guarda cada paso", async () => {
    renderWizard();
    expect(await screen.findByDisplayValue("ARS")).toBeInTheDocument();
    const panels = ["Sucursales", "Planes de pago", "Formulario de módulos", "Asignación de roles", "Importar CSV"];
    for (const [index, panel] of panels.entries()) {
      fireEvent.click(screen.getByRole("button", { name: "Guardar y continuar" }));
      if (panel === "Importar CSV") expect(await screen.findByRole("heading", { name: panel })).toBeInTheDocument();
      else expect(await screen.findByText(panel)).toBeInTheDocument();
      expect(guardarAjuste).toHaveBeenLastCalledWith("setup.progress", { step: index + 1, completed: false });
    }
  });

  it("muestra el stepper de seis pasos y permite volver a un paso hecho", async () => {
    startAt(2);
    renderWizard();
    const stepper = await screen.findByRole("list", { name: "Pasos de la configuración inicial" });
    expect(within(stepper).getAllByRole("listitem")).toHaveLength(6);
    expect(within(stepper).getByRole("button", { name: "Paso 3: Métodos de pago" })).toHaveAttribute("aria-current", "step");
    expect(within(stepper).getByRole("button", { name: "Paso 4: Módulos" })).toBeDisabled();
    fireEvent.click(within(stepper).getByRole("button", { name: "Paso 1: Datos del local (hecho)" }));
    await waitFor(() => expect(guardarAjuste).toHaveBeenCalledWith("setup.progress", { step: 0, completed: false }));
    expect(await screen.findByText("Paso 1 de 6: Datos del local")).toBeInTheDocument();
  });

  it("no avanza si se editan los datos del local antes de guardarlos", async () => {
    vi.mocked(updateOrganizationProfile).mockResolvedValue();
    renderWizard();
    const name = await screen.findByLabelText(/Nombre comercial/i);
    fireEvent.change(name, { target: { value: "Local renovado" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar y continuar" }));
    expect(await screen.findByText(/Hay cambios sin guardar/)).toBeInTheDocument();
    expect(guardarAjuste).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Guardar datos del local" }));
    expect(await screen.findByText("Datos del local guardados.")).toBeInTheDocument();
    expect(updateOrganizationProfile).toHaveBeenCalledWith("org", expect.objectContaining({ display_name: "Local renovado" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar y continuar" }));
    expect(await screen.findByText("Paso 2 de 6: Sucursal")).toBeInTheDocument();
  });

  it("identifica y bloquea el medio de pago de la tienda", async () => {
    startAt(2);
    vi.mocked(listPaymentMethodSettings).mockResolvedValue([{
      id: "mp", name: "Mercado Pago", code: "MP", settlement_kind: "wallet", is_active: true, is_online_integration: true,
    }]);
    renderWizard();
    const button = await screen.findByRole("button", { name: "Deshabilitar Mercado Pago" });
    expect(screen.getByText("Tienda online")).toBeInTheDocument();
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(setPaymentMethodActive).not.toHaveBeenCalled();
  });

  it("crea y habilita o deshabilita medios de pago sin reemplazar las cuotas", async () => {
    startAt(2);
    const method = {
      id: "pm", name: "Transferencia", code: "TRANSF", settlement_kind: "bank", is_active: true, is_online_integration: false,
    };
    vi.mocked(listPaymentMethodSettings).mockResolvedValue([method]);
    vi.mocked(setPaymentMethodActive).mockImplementation(async (_id, active) => {
      vi.mocked(listPaymentMethodSettings).mockResolvedValue([{ ...method, is_active: active }]);
    });
    vi.mocked(createPaymentMethodSetting).mockResolvedValue();
    renderWizard();
    fireEvent.click(await screen.findByRole("button", { name: "Deshabilitar Transferencia" }));
    expect(await screen.findByText("Medio de pago deshabilitado.")).toBeInTheDocument();
    expect(setPaymentMethodActive).toHaveBeenCalledWith("pm", false);
    fireEvent.click(await screen.findByRole("button", { name: "Habilitar Transferencia" }));
    expect(await screen.findByText("Medio de pago habilitado.")).toBeInTheDocument();
    expect(setPaymentMethodActive).toHaveBeenLastCalledWith("pm", true);

    fireEvent.click(screen.getByRole("button", { name: "Nuevo medio de pago" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar medio de pago" }));
    expect(await screen.findByText("Ingresá un nombre.")).toBeInTheDocument();
    expect(createPaymentMethodSetting).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Nombre del medio"), { target: { value: "Billetera" } });
    fireEvent.change(screen.getByLabelText("Código del medio"), { target: { value: "billetera" } });
    fireEvent.change(screen.getByLabelText("Tipo de cobro"), { target: { value: "wallet" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar y continuar" }));
    expect(await screen.findByText(/Hay cambios sin guardar/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar medio de pago" }));
    expect(await screen.findByText("Medio de pago creado.")).toBeInTheDocument();
    expect(createPaymentMethodSetting).toHaveBeenCalledWith({ name: "Billetera", code: "BILLETERA", kind: "wallet" });
    expect(screen.getByText("Planes de pago")).toBeInTheDocument();
  });

  it("retoma el paso persistido y marca completado", async () => {
    startAt(5);
    renderWizard();
    expect(await screen.findByRole("heading", { name: "Importar CSV" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Finalizar" }));
    await waitFor(() => expect(guardarAjuste).toHaveBeenCalledWith("setup.progress", { step: 5, completed: true }));
    expect(await screen.findByText("Configuración inicial completada.")).toBeInTheDocument();
  });

  it("permite crear o editar una sucursal usando la selección del paso", async () => {
    startAt(1);
    vi.mocked(saveSetupBranch).mockResolvedValue(branch);
    renderWizard([branch]);
    const selection = await screen.findByLabelText("Sucursal");
    fireEvent.change(selection, { target: { value: branch.id } });
    expect(screen.getByLabelText("Nombre")).toHaveValue("Centro");
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Centro renovada" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar sucursal" }));
    await waitFor(() => expect(saveSetupBranch).toHaveBeenCalledWith("org", branch.id, {
      name: "Centro renovada", code: "CENTRO", phone: "",
    }));
    expect(await screen.findByText("Sucursal guardada.")).toBeInTheDocument();
    fireEvent.change(selection, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Norte" } });
    fireEvent.change(screen.getByLabelText("Código"), { target: { value: "NORTE" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar sucursal" }));
    await waitFor(() => expect(saveSetupBranch).toHaveBeenLastCalledWith("org", null, { name: "Norte", code: "NORTE", phone: "" }));
  });

  it("muestra la vista previa y envía solamente filas que pasan la validación", async () => {
    startAt(5);
    vi.mocked(importSetupRow).mockResolvedValue(true);
    renderWizard();
    await upload("nombre,email,telefono\nAna,ana@example.com,123\nLuis,mal,456");
    expect(await screen.findByText("Válida")).toBeInTheDocument();
    expect(screen.getByText("email: Correo inválido")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Importar filas válidas (1)" }));
    expect(await screen.findByText("Importada")).toBeInTheDocument();
    expect(importSetupRow).toHaveBeenCalledExactlyOnceWith("org", "clientes", expect.stringMatching(/^[0-9a-f]{64}$/), {
      nombre: "Ana", email: "ana@example.com", telefono: "123", dni: "",
    });
  });

  it("reusa la misma operation_key al reimportar y muestra las filas que ya existían", async () => {
    startAt(5);
    const seen = new Set<string>();
    vi.mocked(importSetupRow).mockImplementation(async (_org, _kind, key) => {
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const source = "nombre,dni\nAna,20.010.020";
    const first = renderWizard();
    await upload(source);
    fireEvent.click(await screen.findByRole("button", { name: "Importar filas válidas (1)" }));
    expect(await screen.findByText("Importada")).toBeInTheDocument();
    first.unmount();

    renderWizard();
    await upload(source);
    fireEvent.click(await screen.findByRole("button", { name: "Importar filas válidas (1)" }));
    expect(await screen.findByText("Ya existía")).toBeInTheDocument();
    expect(importSetupRow).toHaveBeenCalledTimes(2);
    expect(vi.mocked(importSetupRow).mock.calls[0]).toEqual(vi.mocked(importSetupRow).mock.calls[1]);
    expect(seen.size).toBe(1);
  });

  it("revalida productos al cerrar el alta de maestros y respeta tipos no accesorios", async () => {
    startAt(5);
    const catalog = {
      types: [{ id: "repuesto", name: "Repuesto", sheet_template: "generic" as const, product_type_attributes: [] }],
      brands: [{ id: "brand", name: "Nictech", code: "NIC" }],
      categories: [{ id: "category", name: "Pantallas", code: "PAN" }],
      models: [],
    };
    vi.mocked(listImportMasters).mockResolvedValueOnce({ ...catalog, categories: [] }).mockResolvedValue(catalog);
    vi.mocked(importSetupRow).mockResolvedValue(true);
    renderWizard();
    fireEvent.change(await screen.findByLabelText("Tipo de datos"), { target: { value: "productos" } });
    await upload("nombre,tipo,categoria,marca,precio,costo\nPantalla,Repuesto,Pantallas,Nictech,120,80", "productos.csv");
    expect(await screen.findByText("Categoría: «Pantallas» no está en el catálogo activo.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Crear o editar maestros del catálogo" }));
    fireEvent.click(screen.getByRole("button", { name: "Cerrar maestros" }));
    fireEvent.click(await screen.findByRole("button", { name: "Importar filas válidas (1)" }));
    expect(await within(screen.getByRole("table", { name: "Vista previa" })).findByText("Importada")).toBeInTheDocument();
    expect(importSetupRow).toHaveBeenCalledWith("org", "productos", expect.any(String), {
      internal_name: "Pantalla", product_type_id: "repuesto", sheet_template: "generic",
      brand_id: "brand", category_id: "category", base_sale_price: 120, direct_cost: 80, type_attributes: {},
    });
  });
});
