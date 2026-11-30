import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { RoleEditor } from "./RoleEditor";
import { ROLE_TEMPLATES } from "./roleEditorCatalog";
import { listRoleEditorData, saveCustomRole } from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    listRoleEditorData: vi.fn(),
    saveCustomRole: vi.fn(),
  };
});

const auth = {
  organizationId: "org",
  hasPermission: () => true,
} as unknown as ErpAuthContextValue;

const data = {
  isOwner: true,
  globalPermissions: ["sales.create", "sales.view", "cash.view", "cash.open", "cash.close", "cash.adjust",
    "customers.view", "customers.manage", "stock.view", "stock.adjust", "repairs.view", "repairs.manage", "quotes.manage"],
  roles: [
    { id: "sys-owner", code: "owner", name: "Responsable del sistema", is_system: true },
    { id: "custom-1", code: "custom_1", name: "Mi rol", is_system: false },
  ],
  permissions: [
    { id: "1", code: "sales.create", module: "sales", name: "Crear ventas", description: null, is_sensitive: false },
    { id: "2", code: "sales.view", module: "sales", name: "Ver ventas", description: null, is_sensitive: false },
    { id: "3", code: "cash.view", module: "cash", name: "Ver caja", description: null, is_sensitive: true },
    { id: "4", code: "cash.open", module: "cash", name: "Abrir caja", description: null, is_sensitive: true },
    { id: "5", code: "cash.close", module: "cash", name: "Cerrar caja", description: null, is_sensitive: true },
    { id: "6", code: "cash.adjust", module: "cash", name: "Registrar diferencias de caja", description: null, is_sensitive: true },
    { id: "7", code: "customers.view", module: "customers", name: "Ver clientes", description: null, is_sensitive: false },
    { id: "8", code: "customers.manage", module: "customers", name: "Gestionar clientes", description: null, is_sensitive: false },
    { id: "9", code: "stock.view", module: "stock", name: "Ver existencias", description: null, is_sensitive: false },
    { id: "10", code: "stock.adjust", module: "stock", name: "Ajustar existencias", description: null, is_sensitive: true },
    { id: "11", code: "repairs.view", module: "repairs", name: "Ver reparaciones", description: null, is_sensitive: false },
    { id: "12", code: "repairs.manage", module: "repairs", name: "Gestionar reparaciones", description: null, is_sensitive: false },
    { id: "13", code: "quotes.manage", module: "quotes", name: "Gestionar presupuestos", description: null, is_sensitive: false },
  ],
  links: [{ role_id: "custom-1", permission_id: "1" }],
};

function setup(authOverrides: Partial<ErpAuthContextValue> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ErpAuthContext.Provider value={{ ...auth, ...authOverrides }}>
        <RoleEditor />
      </ErpAuthContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listRoleEditorData).mockResolvedValue(data);
  vi.mocked(saveCustomRole).mockResolvedValue("custom-new");
});

describe("editor de roles", () => {
  it("muestra permisos agrupados en español con descripciones, selecciona y guarda un rol personalizado", async () => {
    setup();

    const editSelect = await screen.findByLabelText("Editar rol existente");
    expect(screen.queryByRole("option", { name: "Responsable del sistema" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Ventas y punto de venta" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Stock y movimientos" })).toBeInTheDocument();
    expect(
      screen.getByText("Registrar nuevas ventas y cobros desde el punto de venta."),
    ).toBeInTheDocument();

    fireEvent.change(editSelect, { target: { value: "custom-1" } });

    const createSaleCheck = screen.getByRole("checkbox", { name: /Crear ventas/ });
    const viewCashCheck = screen.getByRole("checkbox", { name: /Ver caja/ });
    expect(createSaleCheck).toBeChecked();
    expect(viewCashCheck).not.toBeChecked();

    fireEvent.click(viewCashCheck);
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() =>
      expect(saveCustomRole).toHaveBeenCalledWith(
        "custom-1",
        "Mi rol",
        expect.arrayContaining(["sales.create", "cash.view"]),
      ),
    );
    expect(vi.mocked(saveCustomRole).mock.calls[0][2]).toHaveLength(2);
    expect(
      await screen.findByText("Rol guardado. Ya podés asignarlo a un operador."),
    ).toBeInTheDocument();
  });

  it("crea una copia editable con la plantilla Cajero / mostrador (POS, caja, clientes lectura y consulta de stock)", async () => {
    setup();

    const templatesGroup = await screen.findByRole("group", { name: "Plantillas de roles" });
    fireEvent.click(within(templatesGroup).getByRole("button", { name: "Cajero / mostrador" }));

    expect(screen.getByLabelText("Nombre del rol")).toHaveValue("Cajero / mostrador");
    expect(screen.getByRole("checkbox", { name: /Crear ventas/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Ver ventas/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Ver caja/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Abrir caja/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Cerrar caja/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Ver clientes/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Ver existencias/ })).toBeChecked();

    expect(screen.getByRole("checkbox", { name: /Gestionar clientes/ })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Ajustar existencias/ })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Registrar diferencias de caja/ })).not.toBeChecked();

    // Permite editar el rol antes de guardar
    fireEvent.change(screen.getByLabelText("Nombre del rol"), {
      target: { value: "Cajero tarde" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar rol" }));

    await waitFor(() =>
      expect(saveCustomRole).toHaveBeenCalledWith(
        null,
        "Cajero tarde",
        expect.arrayContaining([
          "sales.create",
          "sales.view",
          "cash.view",
          "cash.open",
          "cash.close",
          "customers.view",
          "stock.view",
        ]),
      ),
    );
    const savedPermissions = vi.mocked(saveCustomRole).mock.calls[0][2];
    expect(savedPermissions).not.toContain("stock.adjust");
    expect(savedPermissions).not.toContain("customers.manage");
    expect(savedPermissions).not.toContain("cash.adjust");
  });

  it("no incluye gestión web en la plantilla Cajero", () => {
    const cashier = ROLE_TEMPLATES.find((template) => template.id === "cashier");
    expect(cashier?.permissions).not.toContain("web.manage");
  });

  it("limita la plantilla Administrador a permisos delegables del administrador", async () => {
    vi.mocked(listRoleEditorData).mockResolvedValue({ ...data, isOwner: false, globalPermissions: ["sales.create", "cash.view"] });
    setup({ hasPermission: (code) => ["users.manage", "sales.create", "cash.view"].includes(code) });
    const templates = await screen.findByRole("group", { name: "Plantillas de roles" });
    fireEvent.click(within(templates).getByRole("button", { name: "Administrador" }));
    expect(screen.getByRole("checkbox", { name: /Crear ventas/ })).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: /Ver caja/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Ver ventas/ })).not.toBeInTheDocument();
  });

  it("ofrece plantillas Técnico, Vendedor y Administrador y valida campos requeridos", async () => {
    setup();

    const templatesGroup = await screen.findByRole("group", { name: "Plantillas de roles" });

    fireEvent.click(screen.getByRole("button", { name: "Guardar rol" }));
    expect(await screen.findByText("Ingresá un nombre para el rol.")).toBeInTheDocument();
    expect(screen.getByText("Seleccioná al menos un permiso para el rol.")).toBeInTheDocument();
    expect(saveCustomRole).not.toHaveBeenCalled();

    fireEvent.click(within(templatesGroup).getByRole("button", { name: "Técnico" }));
    expect(screen.getByRole("checkbox", { name: /Gestionar reparaciones/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Crear ventas/ })).not.toBeChecked();

    fireEvent.click(within(templatesGroup).getByRole("button", { name: "Vendedor" }));
    expect(screen.getByRole("checkbox", { name: /Gestionar clientes/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Gestionar presupuestos/ })).toBeChecked();

    fireEvent.click(within(templatesGroup).getByRole("button", { name: "Administrador" }));
    expect(screen.getByRole("checkbox", { name: /Ajustar existencias/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Gestionar reparaciones/ })).toBeChecked();
  });
});


describe("permisos delegables globales", () => {
  it("excluye permisos que el actor solo tiene en una sucursal", async () => {
    vi.mocked(listRoleEditorData).mockResolvedValue({
      ...data,
      isOwner: false,
      globalPermissions: ["sales.view"],
    });
    setup({ hasPermission: () => true });
    await screen.findByRole("checkbox", { name: /Ver ventas/ });
    expect(screen.queryByRole("checkbox", { name: /Ver existencias/ })).not.toBeInTheDocument();
  });
});
