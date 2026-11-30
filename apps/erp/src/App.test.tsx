import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { ErpAuthContext } from "./auth/ErpAuthContext";
import { KEYBOARD_SHORTCUTS } from "./features/help/tutorialData";

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

const renderAppWithPermissions = (permissions: string[]) => {
  const queryClient = createTestQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <ErpAuthContext.Provider
        value={{
          session: {
            access_token: "test-token",
            token_type: "bearer",
            expires_in: 3600,
            refresh_token: "test-refresh",
            user: {
              id: "test-user-id",
              email: "operador@example.com",
              app_metadata: { permissions },
              user_metadata: { full_name: "Test User" },
              aud: "authenticated",
              created_at: new Date().toISOString(),
            },
          },
          organizationId: "test-org",
          branchIds: ["test-branch"],
          permissions,
          loading: false,
          error: null,
          hasPermission: (perm: string) => permissions.includes(perm),
        }}
      >
        <App />
      </ErpAuthContext.Provider>
    </QueryClientProvider>,
  );
};

const ALL_PERMISSIONS = [
  "dashboard.view",
  "sales.create",
  "cash.view",
  "orders.view",
  "catalog.view",
  "web.manage",
  "pricing.view",
  "stock.view",
  "stock_counts.view",
  "labels.print",
  "purchases.view",
  "suppliers.view",
  "customers.view",
  "quotes.view",
  "repairs.view",
  "repair_tests.view",
  "warranties.view",
  "pc_builds.view",
  "trade_ins.view",
  "accounts_receivable.view",
  "accounting.view",
  "profitability.view",
  "reports.view",
  "documents.view",
  "messages.view",
  "integrations.view",
  "users.view",
  "locations.view",
  "configuration.view",
  "audit.view",
];

describe("ERP App Navigation & Workspaces", () => {
  it("renders all 21 workspaces in sidebar when user has full permissions", () => {
    renderAppWithPermissions(ALL_PERMISSIONS);

    // Verify presence of unified workspaces
    expect(screen.getByRole("button", { name: "Centro operativo" })).toBeInTheDocument();
    expect(screen.getByText("Página web")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pedidos online" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Catálogo web" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Precios web" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publicación de stock" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Catálogo de productos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Precios" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stock y movimientos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Inventario y conteos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compras y proveedores" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Servicio técnico" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Contabilidad y análisis" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Configuración y accesos" })).toBeInTheDocument();
  });

  it("filters sidebar navigation and finds workspace by submodule search term", async () => {
    renderAppWithPermissions(ALL_PERMISSIONS);
    const searchInput = screen.getByPlaceholderText("Buscar en ERP...");
    fireEvent.change(searchInput, { target: { value: "proveedores" } });

    expect(screen.getByRole("button", { name: "Compras y proveedores" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Punto de venta" })).not.toBeInTheDocument();
  });

  it("switches workspace and displays respective header", async () => {
    renderAppWithPermissions(ALL_PERMISSIONS);
    const user = userEvent.setup();

    const catalogBtn = screen.getByRole("button", { name: "Catálogo de productos" });
    await user.click(catalogBtn);

    expect(await screen.findByText("Catálogo Maestro de Productos", {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it("muestra informes en salida con su permiso", async () => {
    renderAppWithPermissions(["reports.view"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Contabilidad y análisis" }));
    expect(await screen.findByRole("heading", { name: "Informes" })).toBeInTheDocument();
  });

  it("only shows workspaces for which the user has authorized permissions", () => {
    renderAppWithPermissions(["stock.view"]);

    expect(screen.getByRole("button", { name: "Stock y movimientos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Contabilidad y análisis" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Configuración y accesos" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Nueva Venta POS" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mensajes" })).not.toBeInTheDocument();
  });

  it("exposes a skip link and keeps keyboard focus inside open dialogs", async () => {
    renderAppWithPermissions(ALL_PERMISSIONS);
    const user = userEvent.setup();

    expect(screen.getByRole("link", { name: "Saltar al contenido principal" })).toHaveAttribute(
      "href",
      "#erp-main-content",
    );

    const trigger = screen.getByRole("button", { name: "Notificaciones" });
    trigger.focus();
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Estado de operaciones" });
    const closeButton = within(dialog).getByRole("button", { name: "Cerrar modal" });
    await waitFor(() => expect(closeButton).toHaveFocus());

    expect(within(dialog).getByRole("status")).toHaveTextContent("Las alertas todavía no se reúnen en una bandeja única");
    expect(screen.queryByText("Nuevo pedido web recibido")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Estado de operaciones" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("shows only authenticated session context in the operator profile", async () => {
    renderAppWithPermissions(["dashboard.view", "stock.view"]);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Perfil de usuario" }));

    const dialog = await screen.findByRole("dialog", { name: "Ficha del Operador" });
    expect(within(dialog).getByText("operador@example.com")).toBeInTheDocument();
    expect(within(dialog).getByText("1 sucursal asignada")).toBeInTheDocument();
    expect(within(dialog).getByText("2 habilitados")).toBeInTheDocument();
    expect(within(dialog).getByText("No incluida en la sesión")).toBeInTheDocument();
    expect(within(dialog).queryByText("Super Administrador")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Caja 01 Mostrador")).not.toBeInTheDocument();
  });

  it("renders the new functional workspaces without empty states", async () => {
    renderAppWithPermissions(ALL_PERMISSIONS);
    const user = userEvent.setup();

    // 1. Online orders
    const ordersBtn = screen.getByRole("button", { name: "Pedidos online" });
    await user.click(ordersBtn);
    expect(await screen.findByText("Pedidos de la tienda online", {}, { timeout: 4000 })).toBeInTheDocument();

    // 2. Trade-ins (Equipos usados)
    const tradeInsBtn = screen.getByRole("button", { name: "Equipos usados" });
    await user.click(tradeInsBtn);
    expect(await screen.findByRole("heading", { name: "Equipos usados" }, { timeout: 4000 })).toBeInTheDocument();

    // 3. Documents (internal ERP invoices; provider authorization is future work)
    const docsBtn = screen.getByRole("button", { name: "Documentos y facturas" });
    await user.click(docsBtn);
    expect(await screen.findByRole("heading", { name: "Documentos y facturas" }, { timeout: 4000 })).toBeInTheDocument();

    // 4. WhatsApp
    const whatsappBtn = screen.getByRole("button", { name: "WhatsApp" });
    await user.click(whatsappBtn);
    expect(await screen.findByText("WhatsApp Business & Comunicaciones", {}, { timeout: 4000 })).toBeInTheDocument();

    // 5. Integration Health (Integraciones)
    const healthBtn = screen.getByRole("button", { name: "Integraciones" });
    await user.click(healthBtn);
    expect(await screen.findByText("Estado de las integraciones", {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it("renders login form when there is no active session", () => {
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ErpAuthContext.Provider
          value={{
            session: null,
            organizationId: null,
            branchIds: [],
            permissions: [],
            loading: false,
            error: null,
            hasPermission: () => false,
          }}
        >
          <App />
        </ErpAuthContext.Provider>
      </QueryClientProvider>,
    );
    expect(screen.getByText("Ingreso Nictech ERP")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ingresar al Sistema/i })).toBeInTheDocument();
  });

  it("muestra inventario y conteos como entrada independiente", async () => {
    renderAppWithPermissions(ALL_PERMISSIONS);
    const searchInput = screen.getByPlaceholderText("Buscar en ERP...");
    fireEvent.change(searchInput, { target: { value: "conteo" } });
    expect(screen.getByRole("button", { name: "Inventario y conteos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stock y movimientos" })).not.toBeInTheDocument();
  });

  it("expone solo los atajos de teclado reales en la ayuda", () => {
    expect(KEYBOARD_SHORTCUTS).toHaveLength(2);
    expect(KEYBOARD_SHORTCUTS.map((item) => item.key)).toEqual(["F2 / Ctrl + K", "Escape"]);
    expect(KEYBOARD_SHORTCUTS.some((item) => /alt/i.test(item.key) || /alt/i.test(item.action))).toBe(false);
  });
});

