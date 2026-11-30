import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { App } from "../../App";
import { WorkspaceModuleTabs } from "../../components/erp/WorkspaceModuleTabs";
import { NavigationSettings } from "./NavigationSettings";
import {
  NAVIGATION_SETTING_KEY,
  NavigationVisibilityContext,
  visibleFromSetting,
} from "./navigation";
import { guardarAjuste, listSystemSettings, type SystemSetting } from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    listSystemSettings: vi.fn(),
    guardarAjuste: vi.fn(),
    listBranches: vi.fn().mockResolvedValue([]),
    listSystemUsers: vi.fn().mockResolvedValue([]),
    listRolesAndAssignments: vi.fn().mockResolvedValue({ roles: [], assignments: [] }),
    listRoleAssignmentAccess: vi.fn().mockResolvedValue({ canManage: false, allowedRoleIds: [] }),
    listRoleEditorData: vi.fn().mockResolvedValue({ roles: [], permissions: [], links: [] }),
    getOrganizationProfile: vi.fn().mockResolvedValue(null),
    listWorkshopChecklists: vi.fn().mockResolvedValue([]),
  };
});

const auth: ErpAuthContextValue = {
  session: {
    access_token: "test-token",
    token_type: "bearer",
    expires_in: 3600,
    refresh_token: "test-refresh",
    user: {
      id: "test-user",
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: "2026-11-19T00:00:00Z",
    },
  },
  organizationId: "org",
  branchIds: [],
  permissions: [],
  loading: false,
  error: null,
  hasPermission: () => true,
};

const wrap = (component: React.ReactNode, queryClient?: QueryClient) =>
  render(
    <QueryClientProvider
      client={
        queryClient ??
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ErpAuthContext.Provider value={auth}>{component}</ErpAuthContext.Provider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listSystemSettings).mockResolvedValue([]);
  vi.mocked(guardarAjuste).mockResolvedValue();
});

describe("visibilidad de módulos", () => {
  it("incluye presupuestos en el perfil salida predeterminado", () => {
    expect(visibleFromSetting({ profile: "salida" })).toContain("quotes");
  });

  it("aplica salida en el menú y filtra resultados ocultos", async () => {
    wrap(<App />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Compras y proveedores" })).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Punto de venta" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Configuración y accesos" })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Buscar en ERP..."), {
      target: { value: "precios" },
    });
    expect(screen.queryByRole("button", { name: "Productos y servicios" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Compras y proveedores" })).not.toBeInTheDocument();
  });

  it("ante error muestra todo y avisa sin bloquear", async () => {
    vi.mocked(listSystemSettings).mockRejectedValue(new Error("sin conexión"));
    wrap(<App />);
    expect(await screen.findByText(/No se pudo leer el perfil de módulos/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compras y proveedores" })).toBeInTheDocument();
  });

  it("filtra subpestañas agrupadas", () => {
    wrap(
      <NavigationVisibilityContext.Provider value={["stock", "labels"]}>
        <WorkspaceModuleTabs
          moduleIds={["stock", "stock-counts", "labels"]}
          activeModuleId="stock"
          onSelectModule={vi.fn()}
        />
      </NavigationVisibilityContext.Provider>,
    );
    expect(screen.getByRole("tab", { name: "Stock y movimientos" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Conteo físico/ })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Códigos y etiquetas" })).toBeInTheDocument();
  });

  it("guarda switches por módulo agrupados por área con alcance global", async () => {
    wrap(<NavigationSettings />);

    expect(await screen.findByRole("group", { name: "Compras y clientes" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Página web" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Pedidos online" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Catálogo web" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Precios web" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Publicación de stock" })).toBeChecked();
    expect(screen.getByRole("group", { name: "Servicio técnico" })).toBeInTheDocument();

    const purchasesSwitch = screen.getByRole("switch", { name: "Compras" });
    expect(purchasesSwitch).toBeChecked();
    fireEvent.click(purchasesSwitch);
    fireEvent.click(screen.getByRole("button", { name: "Guardar módulos" }));

    await waitFor(() => expect(guardarAjuste).toHaveBeenCalledTimes(1));
    const [key, value, branch] = vi.mocked(guardarAjuste).mock.calls[0];
    expect(key).toBe(NAVIGATION_SETTING_KEY);
    expect(branch).toBeUndefined();
    expect(value).toEqual(
      expect.objectContaining({
        profile: "salida",
        visible: expect.arrayContaining(["settings", "users"]),
      }),
    );
    expect(value).not.toEqual(
      expect.objectContaining({ visible: expect.arrayContaining(["purchases"]) }),
    );
    expect(await screen.findByText("Visibilidad de módulos guardada.")).toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: /Personalizar módulos/ })).getByRole("switch", {
        name: "Configuración",
      }),
    ).toBeDisabled();
  });

  it("aplica los switches guardados a la navegación del ERP", async () => {
    let storedSettings: SystemSetting[] = [];
    vi.mocked(listSystemSettings).mockImplementation(async () => storedSettings);
    vi.mocked(guardarAjuste).mockImplementation(async (key, value) => {
      storedSettings = [
        {
          key,
          branch_id: null,
          value,
          updated_at: "2026-11-29T12:00:00Z",
        },
      ];
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    wrap(
      <>
        <App />
        <NavigationSettings />
      </>,
      queryClient,
    );

    const sidebar = screen.getByRole("complementary", { name: "Navegación del ERP" });
    await waitFor(() =>
      expect(within(sidebar).queryByRole("button", { name: "Equipos usados" })).not.toBeInTheDocument(),
    );
    expect(within(sidebar).getByRole("button", { name: "Presupuestos" })).toBeInTheDocument();

    const quotesSwitch = await screen.findByRole("switch", { name: "Presupuestos" });
    const tradeInsSwitch = screen.getByRole("switch", { name: "Equipos usados" });
    expect(quotesSwitch).toBeChecked();
    expect(tradeInsSwitch).not.toBeChecked();

    fireEvent.click(quotesSwitch);
    fireEvent.click(tradeInsSwitch);
    fireEvent.click(screen.getByRole("button", { name: "Guardar módulos" }));

    await waitFor(() =>
      expect(within(sidebar).queryByRole("button", { name: "Presupuestos" })).not.toBeInTheDocument(),
    );
    expect(within(sidebar).getByRole("button", { name: "Equipos usados" })).toBeInTheDocument();
  });
});
