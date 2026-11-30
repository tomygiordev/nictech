import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ErpModuleId } from "@nictech/domain";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { receiptFormatKey, stickerFormatKey } from "../repairs/printing";
import { listPaymentPlans } from "../payments/installmentPlans";
import { SystemWorkspace } from "./SystemWorkspace";
import {
  getOrganizationProfile,
  listBranches,
  listLocations,
  listRoleAssignmentAccess,
  listRoleEditorData,
  listRolesAndAssignments,
  listSystemSettings,
  listSystemUsers,
  listWorkshopChecklists,
  updateOrganizationProfile,
} from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    listBranches: vi.fn(),
    listLocations: vi.fn(),
    listSystemUsers: vi.fn(),
    listSystemSettings: vi.fn(),
    listRolesAndAssignments: vi.fn(),
    listRoleAssignmentAccess: vi.fn(),
    listRoleEditorData: vi.fn(),
    getOrganizationProfile: vi.fn(),
    updateOrganizationProfile: vi.fn(),
    listWorkshopChecklists: vi.fn(),
    guardarAjuste: vi.fn(),
    assignProfileRole: vi.fn(),
    saveCustomRole: vi.fn(),
  };
});

vi.mock("../payments/installmentPlans", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../payments/installmentPlans")>();
  return {
    ...actual,
    listPaymentPlans: vi.fn(),
    savePaymentPlan: vi.fn(),
  };
});

vi.mock("../payments/paymentMethodSettingsApi", () => ({
  listPaymentMethodSettings: async () => [],
  createPaymentMethodSetting: vi.fn(),
  setPaymentMethodActive: vi.fn(),
}));

vi.mock("./resetDataApi", () => ({
  getResetWebPublicationPaused: async () => false,
  listResetPendingStorefrontOrders: async () => [],
  cancelResetPendingStorefrontOrder: vi.fn(),
  downloadOperationalBackup: vi.fn(), resetOperationalData: vi.fn(), resumeResetWebPublication: vi.fn(),
}));

vi.mock("../web/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../web/api")>();
  return {
    ...actual,
    listWebSettingsSummary: vi.fn().mockResolvedValue({
      publishedCount: 12,
      totalActiveCount: 20,
      featuredCount: 3,
      customPriceCount: 4,
      customStockModeCount: 2,
      webLocationsCount: 1,
      defaultStockDisplayMode: "availability",
    }),
  };
});

const userId = "10000000-0000-0000-0000-000000000010";
const otherUserId = "10000000-0000-0000-0000-000000000011";
const ownerRoleId = "20000000-0000-0000-0000-000000000010";
const salesRoleId = "20000000-0000-0000-0000-000000000011";

const authContext: ErpAuthContextValue = {
  session: {
    access_token: "test",
    refresh_token: "test",
    token_type: "bearer",
    expires_in: 3600,
    user: {
      id: userId,
      aud: "authenticated",
      created_at: "",
      app_metadata: {},
      user_metadata: {},
    },
  },
  organizationId: "org",
  branchIds: ["branch-1"],
  permissions: [
    "configuration.view",
    "configuration.manage",
    "system.manage",
    "users.view",
    "users.manage",
    "repair_tests.view",
  ],
  loading: false,
  error: null,
  hasPermission: () => true,
};

const renderWorkspace = (
  activeModuleId: "users" | "locations" | "settings" = "settings",
  authOverrides: Partial<ErpAuthContextValue> = {},
  onSelectModule?: (id: ErpModuleId) => void,
) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ErpAuthContext.Provider value={{ ...authContext, ...authOverrides }}>
        <SystemWorkspace activeModuleId={activeModuleId} onSelectModule={onSelectModule} />
      </ErpAuthContext.Provider>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(listBranches).mockResolvedValue([
    { id: "br-1", code: "CENTRAL", name: "Casa Central", phone: "11-5555-0000", is_active: true },
  ]);
  vi.mocked(listLocations).mockResolvedValue([]);
  vi.mocked(listSystemUsers).mockResolvedValue([]);
  vi.mocked(listSystemSettings).mockResolvedValue([]);
  vi.mocked(getOrganizationProfile).mockResolvedValue({
    id: "org",
    display_name: "Nictech",
    legal_name: "Nictech SRL",
    tax_id: "30-71234567-9",
    default_currency: "ARS",
    timezone: "America/Argentina/Buenos_Aires",
  });
  vi.mocked(updateOrganizationProfile).mockResolvedValue();
  vi.mocked(listWorkshopChecklists).mockResolvedValue([
    {
      id: "tpl-1",
      code: "intake_smartphone",
      kind: "intake",
      name: "Ingreso smartphone",
      version: 1,
      items: [{ key: "enciende", label: "Enciende", required: true }],
    },
  ]);
  vi.mocked(listPaymentPlans).mockResolvedValue([]);
  vi.mocked(listRoleEditorData).mockResolvedValue({
    roles: [{ id: ownerRoleId, code: "owner", name: "Responsable del sistema", is_system: true }],
    permissions: [
      { id: "p1", code: "sales.view", module: "sales", name: "Ver ventas", description: null, is_sensitive: false },
    ],
    links: [],
    globalPermissions: ["sales.view"],
  });
  vi.mocked(listRoleAssignmentAccess).mockResolvedValue({
    canManage: true,
    allowedRoleIds: [ownerRoleId, salesRoleId],
  });
  vi.mocked(listRolesAndAssignments).mockResolvedValue({
    roles: [
      { id: ownerRoleId, code: "owner", name: "Responsable del sistema (owner)" },
      { id: salesRoleId, code: "sales", name: "Ventas" },
    ],
    assignments: [
      {
        profile_id: userId,
        role_id: ownerRoleId,
        branch_id: null,
        valid_from: "2020-01-01T00:00:00Z",
        valid_until: null,
      },
      {
        profile_id: userId,
        role_id: salesRoleId,
        branch_id: null,
        valid_from: "2020-01-01T00:00:00Z",
        valid_until: "2021-01-01T00:00:00Z",
      },
      {
        profile_id: otherUserId,
        role_id: salesRoleId,
        branch_id: null,
        valid_from: "2020-01-01T00:00:00Z",
        valid_until: null,
      },
    ],
  });
});

describe("SystemWorkspace", () => {
  it("agrupa la pantalla de Configuración en 7 secciones y muestra el rol real en el badge", async () => {
    renderWorkspace("settings");

    expect(await screen.findByText("Responsable del sistema")).toBeInTheDocument();
    expect(screen.queryByText("Super Admin")).not.toBeInTheDocument();
    expect(screen.queryByText(/Responsable del sistema \(owner\)/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Configuración general" })).toBeInTheDocument();

    const nav = screen.getByRole("tablist", { name: "Secciones de configuración" });
    expect(within(nav).getByRole("tab", { name: "Datos del local" })).toBeInTheDocument();
    expect(within(nav).getByRole("tab", { name: "Impresión" })).toBeInTheDocument();
    expect(within(nav).getByRole("tab", { name: "Métodos de pago y cuotas" })).toBeInTheDocument();
    expect(within(nav).getByRole("tab", { name: "Taller y checklists" })).toBeInTheDocument();
    expect(within(nav).getByRole("tab", { name: "Roles y módulos" })).toBeInTheDocument();
    expect(within(nav).getByRole("tab", { name: "Web" })).toBeInTheDocument();
    expect(within(nav).getByRole("tab", { name: "Datos" })).toBeInTheDocument();

    // Datos del local (activa por defecto)
    expect(await screen.findByDisplayValue("Nictech SRL")).toBeInTheDocument();
    expect(screen.getByText("Casa Central")).toBeInTheDocument();

    // Impresión
    fireEvent.click(within(nav).getByRole("tab", { name: "Impresión" }));
    fireEvent.change(screen.getByLabelText("Comprobante de taller"), { target: { value: "58mm" } });
    fireEvent.change(screen.getByLabelText("Etiqueta QR"), { target: { value: "60x30mm" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar impresión" }));
    expect(
      await screen.findByText("Preferencias de impresión guardadas en este equipo."),
    ).toBeInTheDocument();
    expect(localStorage.getItem(receiptFormatKey)).toBe("58mm");
    expect(localStorage.getItem(stickerFormatKey)).toBe("60x30mm");

    // Métodos de pago y cuotas
    fireEvent.click(within(nav).getByRole("tab", { name: "Métodos de pago y cuotas" }));
    expect(await screen.findByRole("heading", { name: "Planes de cuotas" })).toBeInTheDocument();

    // Taller y checklists
    fireEvent.click(within(nav).getByRole("tab", { name: "Taller y checklists" }));
    expect(await screen.findByText("Ingreso smartphone")).toBeInTheDocument();

    // Roles y módulos
    fireEvent.click(within(nav).getByRole("tab", { name: "Roles y módulos" }));
    expect(await screen.findByRole("heading", { name: "Roles personalizados" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Módulos visibles" })).toBeInTheDocument();
    expect(await screen.findByRole("switch", { name: "Ventas" })).toBeInTheDocument();

    // Web y configuración inicial
    fireEvent.click(within(nav).getByRole("tab", { name: "Web" }));
    expect(screen.getByRole("heading", { name: "Página web" })).toBeInTheDocument();
    expect(screen.queryByText("Próxima tanda")).not.toBeInTheDocument();
    expect(await screen.findByText(/12 de 20 productos publicados/)).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole("tab", { name: "Datos" }));
    expect(await screen.findByRole("heading", { name: "Configuración inicial" })).toBeInTheDocument();

    expect(screen.queryByText(/Autenticación en Dos Pasos/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cierre Automático/i)).not.toBeInTheDocument();
  });

  it("ofrece accesos directos desde Configuración → Web a las cuatro pantallas de Página web", async () => {
    const onSelectModule = vi.fn();
    renderWorkspace("settings", {}, onSelectModule);

    const nav = screen.getByRole("tablist", { name: "Secciones de configuración" });
    fireEvent.click(within(nav).getByRole("tab", { name: "Web" }));

    fireEvent.click(await screen.findByRole("button", { name: "Ir a pedidos online" }));
    fireEvent.click(screen.getByRole("button", { name: "Ir al catálogo web" }));
    fireEvent.click(screen.getByRole("button", { name: "Ir a precios web" }));
    fireEvent.click(screen.getByRole("button", { name: "Ir a publicación de stock" }));

    expect(onSelectModule).toHaveBeenNthCalledWith(1, "online-orders");
    expect(onSelectModule).toHaveBeenNthCalledWith(2, "web-catalog");
    expect(onSelectModule).toHaveBeenNthCalledWith(3, "web-pricing");
    expect(onSelectModule).toHaveBeenNthCalledWith(4, "web-stock");
  });

  it("muestra Sin rol asignado cuando el usuario no tiene asignaciones vigentes", async () => {
    vi.mocked(listRolesAndAssignments).mockResolvedValue({
      roles: [{ id: ownerRoleId, code: "owner", name: "Responsable del sistema (owner)" }],
      assignments: [],
    });

    renderWorkspace("users");

    await waitFor(() => {
      expect(screen.getByText("Sin rol asignado")).toBeInTheDocument();
    });
    expect(screen.queryByText("Super Admin")).not.toBeInTheDocument();
  });

  it("muestra por sucursal sus ubicaciones, tipo, stock web y KPIs", async () => {
    vi.mocked(listLocations).mockResolvedValue([
      {
        id: "loc-1",
        branch_id: "br-1",
        code: "DEP",
        name: "Depósito principal",
        kind: "warehouse",
        allows_sale: true,
        contributes_to_web_stock: true,
        is_active: true,
      },
      {
        id: "loc-2",
        branch_id: "br-1",
        code: "CUAR",
        name: "Cuarentena de canjes",
        kind: "quarantine",
        allows_sale: false,
        contributes_to_web_stock: false,
        is_active: true,
      },
    ]);
    renderWorkspace("locations");
    const branch = await screen.findByRole("region", { name: "Sucursal Casa Central" });
    expect(await within(branch).findByText("Depósito principal")).toBeInTheDocument();
    expect(within(branch).getByText("Cuarentena")).toBeInTheDocument();
    expect(within(branch).getByText("Publica")).toBeInTheDocument();
    expect(within(branch).getByText("No publica")).toBeInTheDocument();
    expect(screen.getByText("Publican stock web")).toBeInTheDocument();
    expect(screen.getByText("2 ubicaciones")).toBeInTheDocument();
  });

  it("explica una sucursal sin ubicaciones", async () => {
    renderWorkspace("locations");
    expect(await screen.findByText("Sin ubicaciones")).toBeInTheDocument();
  });
});
