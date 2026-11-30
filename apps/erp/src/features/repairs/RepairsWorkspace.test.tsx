import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "../../App";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { RepairsWorkspace } from "./RepairsWorkspace";
import * as api from "./api";

vi.mock("../../lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      const data = table === "repair_orders_overview" ? [{
        id: "11111111-1111-4111-8111-111111111111", order_code: "REP-0001", customer_name: "Ana Pérez",
        brand: "Samsung", model: "Galaxy S23", status: "Diagnóstico", status_is_terminal: false,
      }] : [];
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        then: (resolve: (v: unknown) => unknown, reject: (r: unknown) => unknown) =>
          Promise.resolve({ data, error: null }).then(resolve, reject),
      };
      return chain;
    },
  },
}));

vi.mock("../quotes/api", () => ({ listQuotes: vi.fn().mockResolvedValue([]) }));
vi.mock("../system/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../system/api")>(),
  listSystemSettings: vi.fn().mockResolvedValue([]),
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    listRepairOrders: vi.fn(),
    listRepairStateEvents: vi.fn(),
    listRepairNotes: vi.fn(),
    listAvailableTransitions: vi.fn(),
    listRepairParts: vi.fn(),
    listRepairLabor: vi.fn(),
    listRepairPayments: vi.fn(),
    listRepairPhotos: vi.fn(),
    listRepairTestRuns: vi.fn(),
    listAssignableTechnicians: vi.fn(),
    transitionRepairOrder: vi.fn(),
    getActiveTestTemplate: vi.fn(),
    recordRepairTestRun: vi.fn(),
  };
});

const baseOrder: api.RepairOrderOverview = {
  id: "11111111-1111-4111-8111-111111111111",
  organization_id: "org-1",
  branch_id: "branch-1",
  order_number: 1,
  order_code: "REP-0001",
  public_tracking_code: "ABCD-1234",
  status_public_stage: "Diagnostico",
  opened_at: "2026-10-01T12:00:00Z",
  customer_id: "cust-1",
  customer_code: "CLI-001",
  customer_name: "Ana Pérez",
  customer_phone: "1155551111",
  customer_email: null,
  equipment_id: "eq-1",
  equipment_type: "Smartphone",
  brand_snapshot: "Samsung",
  model_snapshot: "Galaxy S23",
  reported_fault: "No enciende",
  intake_condition: "Normal",
  intake_damage: null,
  intake_notes: null,
  intake_accessories: [],
  status_id: "st-diag",
  status_code: "diagnosis",
  status_name: "Diagnostico",
  status_is_initial: false,
  status_is_terminal: false,
  status_requires_final_tests: false,
  status_updated_at: "2026-10-01T12:00:00Z",
  status_public_message: "En diagnóstico",
  delivery_id: null,
  recipient_name: null,
  recipient_document_suffix: null,
  delivered_at: null,
  warranty_id: null,
  warranty_ends_at: null,
  latest_quote: null,
  active_parts_count: 0,
  qc_passed: false,
};

const repairOrder: api.RepairOrderOverview = {
  ...baseOrder,
  id: "22222222-2222-4222-8222-222222222222",
  order_number: 2,
  order_code: "REP-0002",
  public_tracking_code: "EFGH-5678",
  customer_name: "Luis Gómez",
  status_id: "st-rep",
  status_code: "repair",
  status_name: "Reparacion",
  status_public_stage: "Reparacion",
};

const deliveredWithWarranty: api.RepairOrderOverview = {
  ...baseOrder,
  id: "33333333-3333-4333-8333-333333333333",
  order_number: 3,
  order_code: "REP-0003",
  public_tracking_code: "IJKL-9012",
  status_code: "ready",
  status_name: "Listo para entregar",
  delivery_id: "deliv-1",
  recipient_name: "Carla Ruiz",
  delivered_at: "2026-10-02T12:00:00Z",
  warranty_id: "war-1",
  warranty_ends_at: "2027-01-01T12:00:00Z",
};

const deliveredWithoutWarranty: api.RepairOrderOverview = {
  ...deliveredWithWarranty,
  id: "44444444-4444-4444-8444-444444444444",
  order_number: 4,
  order_code: "REP-0004",
  public_tracking_code: "MNOP-3456",
  delivery_id: "deliv-2",
  warranty_id: null,
  warranty_ends_at: null,
};

function renderWorkspace(userId?: string) {
  return render(
    <ErpAuthContext.Provider
      value={{
        session: userId ? { user: { id: userId } } as NonNullable<ErpAuthContextValue["session"]> : null,
        organizationId: "org-1",
        branchIds: ["branch-1"],
        permissions: ["repairs.view", "repairs.manage", "costs.view"],
        loading: false,
        error: null,
        hasPermission: (perm) => ["repairs.view", "repairs.manage", "costs.view"].includes(perm),
      }}
    >
      <RepairsWorkspace />
    </ErpAuthContext.Provider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.listRepairOrders).mockResolvedValue([
    baseOrder,
    repairOrder,
    deliveredWithWarranty,
    deliveredWithoutWarranty,
  ]);
  vi.mocked(api.listRepairStateEvents).mockResolvedValue([
    {
      id: "ev-1",
      repair_order_id: baseOrder.id,
      status_id: "st-diag",
      status_name: "Diagnostico",
      status_code: "diagnosis",
      public_message: "Ingreso a diagnóstico",
      internal_reason: "Inicio",
      occurred_at: "2026-10-01T12:00:00Z",
      actor_id: null,
    },
  ]);
  vi.mocked(api.listRepairNotes).mockResolvedValue([]);
  vi.mocked(api.listAvailableTransitions).mockResolvedValue([
    {
      id: "tr-1",
      to_status_id: "st-rep",
      to_status_name: "Reparacion",
      to_status_code: "repair",
      requires_final_tests: false,
      is_terminal: false,
    },
  ]);
  vi.mocked(api.listRepairParts).mockResolvedValue([]);
  vi.mocked(api.listRepairLabor).mockResolvedValue([]);
  vi.mocked(api.listRepairPhotos).mockResolvedValue([]);
  vi.mocked(api.listRepairTestRuns).mockResolvedValue([]);
  vi.mocked(api.listAssignableTechnicians).mockResolvedValue([]);
  vi.mocked(api.listRepairPayments).mockResolvedValue([]);
  vi.mocked(api.transitionRepairOrder).mockResolvedValue("ev-2");
  vi.mocked(api.getActiveTestTemplate).mockResolvedValue({
    id: "tpl-1",
    template_id: "tpl-root",
    template_name: "Control Final",
    template_code: "FINAL",
    kind: "final",
    version: 1,
    definition: [{ key: "power", label: "Encendido", required: true }],
  });
  vi.mocked(api.recordRepairTestRun).mockResolvedValue("run-1");
});

describe("RepairsWorkspace", () => {
  it("pide al servidor el rango al aplicar y lo quita al limpiar", async () => {
    const { listRepairOrders } = api;
    renderWorkspace();
    await waitFor(() => expect(listRepairOrders).toHaveBeenCalled());
    fireEvent.click(await screen.findByText("Filtros avanzados"));
    fireEvent.change(screen.getByLabelText("Ingreso desde"), { target: { value: "2025-03-01" } });
    fireEvent.change(screen.getByLabelText("Ingreso hasta"), { target: { value: "2025-03-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(listRepairOrders).toHaveBeenLastCalledWith({ from: "2025-03-01", to: "2025-03-02" }));
    fireEvent.click(screen.getByRole("button", { name: "Limpiar" }));
    await waitFor(() => expect(listRepairOrders).toHaveBeenLastCalledWith());
  });

  it("muestra todas las órdenes por defecto y filtra las activas", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    expect(await screen.findByText("REP-0001")).toBeInTheDocument();
    expect(screen.getByText("REP-0003")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Órdenes de reparación" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Activas" }));
    expect(screen.getByText("REP-0001")).toBeInTheDocument();
    expect(screen.queryByText("REP-0003")).not.toBeInTheDocument();
  });

  it("abre presupuestos desde la ficha con la orden preseleccionada", async () => {
    const user = userEvent.setup();
    const permissions = ["dashboard.view", "repairs.view", "repairs.manage", "quotes.view", "quotes.manage"];
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ErpAuthContext.Provider value={{
          session: {
            access_token: "token", refresh_token: "refresh", token_type: "bearer", expires_in: 3600,
            user: { id: "user", app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "2026-01-01" },
          },
          organizationId: "org-1", branchIds: ["branch-1"], permissions, loading: false, error: null,
          hasPermission: (permission) => permissions.includes(permission),
        }}>
          <App />
        </ErpAuthContext.Provider>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Servicio técnico" }));
    const row = await screen.findByRole("button", { name: /REP-0001/ });
    await user.click(within(row).getByRole("button", { name: "Ficha" }));
    await user.click(await screen.findByRole("button", { name: "Crear presupuesto" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Nuevo presupuesto" }));
    await dialog.findByRole("option", { name: /REP-0001/ });
    await waitFor(() => expect(dialog.getByRole("combobox", { name: /Orden de reparación/ })).toHaveValue(baseOrder.id));
  });

  it("filtra órdenes propias y atrasadas sin incluir entregas", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listRepairOrders).mockResolvedValue([
      { ...baseOrder, assigned_profile_id: "profile-1", due_at: "2020-01-01T00:00:00Z" },
      { ...repairOrder, assigned_profile_id: "profile-2", due_at: "2999-01-01T00:00:00Z" },
      { ...deliveredWithWarranty, assigned_profile_id: "profile-1", due_at: "2020-01-01T00:00:00Z" },
    ]);
    renderWorkspace("profile-1");
    await screen.findByText("REP-0001");
    await user.click(screen.getByRole("button", { name: "Mis órdenes" }));
    expect(screen.getByText("REP-0001")).toBeInTheDocument();
    expect(screen.queryByText("REP-0002")).not.toBeInTheDocument();
    expect(screen.queryByText("REP-0003")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Atrasadas" }));
    expect(screen.getByText("REP-0001")).toBeInTheDocument();
    expect(screen.queryByText("REP-0002")).not.toBeInTheDocument();
    expect(screen.queryByText("REP-0003")).not.toBeInTheDocument();
  });
  it("normaliza los estados con tildes en lista, filtros, ficha e historial y cuenta solo entregas con garantía", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    const row1 = await screen.findByRole("button", { name: /REP-0001/ });
    const row2 = screen.getByRole("button", { name: /REP-0002/ });
    expect(within(row1).getByText("Diagnóstico")).toBeInTheDocument();
    expect(within(row2).getByText("En reparación")).toBeInTheDocument();

    const filterBar = screen.getByRole("group", { name: "Filtrar reparaciones por estado" });
    expect(within(filterBar).getByRole("button", { name: "Diagnóstico" })).toBeInTheDocument();
    expect(within(filterBar).getByRole("button", { name: "En reparación" })).toBeInTheDocument();
    expect(within(filterBar).getByRole("button", { name: "Listo para entregar" })).toBeInTheDocument();

    const warrantyKpiCard = screen.getByText("Entregados con Garantía").closest(".flow-kpi-card");
    expect(warrantyKpiCard).not.toBeNull();
    expect(within(warrantyKpiCard as HTMLElement).getByText("1")).toBeInTheDocument();

    await user.click(row1);
    const detailDialog = await screen.findByRole("dialog", { name: "Ficha de Reparación: REP-0001" });
    expect(within(detailDialog).getByRole("button", { name: "Avanzar a En reparación" })).toBeInTheDocument();

    await user.click(within(detailDialog).getByRole("tab", { name: /Historial de Trazabilidad/ }));
    expect(within(detailDialog).getByText("Diagnóstico", { selector: "strong" })).toBeInTheDocument();
  });

  it("pide confirmación al avanzar estado, envía nota opcional y muestra error dentro del diálogo si falla", async () => {
    const user = userEvent.setup();
    vi.mocked(api.transitionRepairOrder).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderWorkspace();

    await user.click(await screen.findByRole("button", { name: /REP-0001/ }));
    const detailDialog = await screen.findByRole("dialog", { name: "Ficha de Reparación: REP-0001" });

    await user.click(within(detailDialog).getByRole("button", { name: "Avanzar a En reparación" }));
    expect(api.transitionRepairOrder).not.toHaveBeenCalled();

    const confirmDialog = within(screen.getByRole("dialog", { name: "Pasar a En reparación" }));
    await user.type(confirmDialog.getByLabelText("Nota (opcional)"), "  Se inicia cambio de módulo  ");
    await user.click(confirmDialog.getByRole("button", { name: "Confirmar" }));

    expect(confirmDialog.getByRole("alert")).toHaveTextContent("Sin conexión con el servidor.");
    expect(screen.getByRole("dialog", { name: "Pasar a En reparación" })).toBeInTheDocument();

    await user.click(confirmDialog.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Pasar a En reparación" })).not.toBeInTheDocument());
    expect(api.transitionRepairOrder).toHaveBeenLastCalledWith(
      baseOrder.id,
      "st-rep",
      "Se inicia cambio de módulo",
      "Se inicia cambio de módulo",
    );
  });

  it("muestra errores del control de calidad dentro de su diálogo sin cerrarlo", async () => {
    const user = userEvent.setup();
    vi.mocked(api.recordRepairTestRun).mockRejectedValueOnce({ code: "42501" });
    renderWorkspace();

    await user.click(await screen.findByRole("button", { name: /REP-0001/ }));
    const detailDialog = await screen.findByRole("dialog", { name: "Ficha de Reparación: REP-0001" });
    await user.click(within(detailDialog).getByRole("button", { name: "Iniciar control final" }));

    const qcDialog = within(await screen.findByRole("dialog", { name: "Control de calidad: REP-0001" }));
    await user.click(qcDialog.getByRole("button", { name: "Aprobado" }));
    await user.click(qcDialog.getByRole("button", { name: "Guardar control de calidad" }));

    expect(qcDialog.getByRole("alert")).toHaveTextContent("No tenés permiso para realizar esta acción.");
    expect(screen.getByRole("dialog", { name: "Control de calidad: REP-0001" })).toBeInTheDocument();
  });

  it("muestra mano de obra y cobros en una tabla compacta con monto alineado a la derecha y clase estándar", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listRepairLabor).mockResolvedValueOnce([
      {
        id: "lab-1",
        repair_order_id: baseOrder.id,
        description: "Limpieza de conectores",
        quantity_hours: 2,
        unit_cost_base: 350,
        total_cost_base: 700,
        performed_at: "2026-10-01T13:00:00Z",
      },
    ]);
    vi.mocked(api.listRepairPayments).mockResolvedValueOnce([
      {
        id: "pay-1",
        repair_order_id: baseOrder.id,
        payment_method_id: "pm-1",
        cash_session_id: "cs-1",
        currency_code: "ARS",
        amount: 2000,
        amount_base: 2000,
        reversal_of_payment_id: null,
        reason: "Seña inicial",
        occurred_at: "2026-10-01T14:00:00Z",
        installment_count: 1,
        surcharge_percent: 0,
        surcharge_amount: 0,
      },
    ]);
    renderWorkspace();

    await user.click(await screen.findByRole("button", { name: /REP-0001/ }));
    const detailDialog = await screen.findByRole("dialog", { name: "Ficha de Reparación: REP-0001" });
    const workSection = within(detailDialog).getByRole("region", { name: "Trabajos y cobros" });
    const table = within(workSection).getByRole("table");
    expect(table).toHaveClass("flow-table", "flow-table--compact");

    expect(within(table).getByText("Trabajo")).toBeInTheDocument();
    expect(within(table).getByText("Limpieza de conectores")).toBeInTheDocument();
    expect(within(table).queryByText(/2\s*h/)).not.toBeInTheDocument();
    expect(within(workSection).queryByText(/mano de obra|horas/i)).not.toBeInTheDocument();
    const laborAmount = within(table).getByText(/ARS\s*700,00/);
    expect(laborAmount).toHaveClass("amount-val");
    expect(laborAmount.closest("td")).toHaveClass("num");

    const paymentAmount = within(table).getByText(/ARS\s*2\.000,00/);
    expect(paymentAmount).toHaveClass("amount-val");
    expect(paymentAmount.closest("td")).toHaveClass("num");
    expect(within(table).getByRole("button", { name: "Revertir cobro" })).toBeInTheDocument();

    const totals = within(workSection.querySelector("dl") as HTMLElement);
    expect(totals.getByText("Trabajos").nextElementSibling).toHaveTextContent(/ARS\s*700,00/);
    expect(totals.getByText("Cobrado").nextElementSibling).toHaveTextContent(/ARS\s*2\.000,00/);
    expect(totals.getByText("Saldo a favor").nextElementSibling).toHaveTextContent(/ARS\s*1\.300,00/);
  });

  it("en una orden entregada no ofrece cargar fotos y muestra el título de fotos una sola vez", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listRepairPhotos).mockResolvedValue([]);
    renderWorkspace();

    await user.click(await screen.findByRole("button", { name: /REP-0003/ }));
    const detailDialog = await screen.findByRole("dialog", { name: "Ficha de Reparación: REP-0003" });
    const photos = await within(detailDialog).findByRole("region", { name: "Fotos del equipo" });
    expect(within(photos).getAllByText("Fotos del equipo")).toHaveLength(1);
    expect(within(photos).getByText(/La orden está cerrada/)).toBeInTheDocument();
    expect(within(photos).queryByLabelText("Agregar fotos")).not.toBeInTheDocument();
    expect(within(photos).queryByRole("button", { name: "Agregar fotos" })).not.toBeInTheDocument();
    expect(within(detailDialog).getByRole("region", { name: "Entrega y garantía" })).toBeInTheDocument();
  });

  it("en una orden abierta muestra la carga de fotos sin título duplicado", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listRepairPhotos).mockResolvedValue([]);
    renderWorkspace();

    await user.click(await screen.findByRole("button", { name: /REP-0001/ }));
    const detailDialog = await screen.findByRole("dialog", { name: "Ficha de Reparación: REP-0001" });
    const photos = await within(detailDialog).findByRole("region", { name: "Fotos del equipo" });
    expect(within(photos).getAllByText("Fotos del equipo")).toHaveLength(1);
    expect(within(photos).getByLabelText("Agregar fotos")).toBeInTheDocument();
    expect(within(detailDialog).getByText("Falla reportada")).toBeInTheDocument();
  });

  it("abre el modal de ingreso al montar con initialIntakeOpen y avisa que ya lo atendió", async () => {
    const handled = vi.fn();
    render(
      <ErpAuthContext.Provider
        value={{
          session: null, organizationId: "org-1", branchIds: ["branch-1"],
          permissions: ["repairs.view", "repairs.manage"], loading: false, error: null,
          hasPermission: (perm) => ["repairs.view", "repairs.manage"].includes(perm),
        }}
      >
        <RepairsWorkspace initialIntakeOpen onIntakeHandled={handled} />
      </ErpAuthContext.Provider>,
    );
    expect(await screen.findByRole("dialog", { name: "Ingreso de Reparación a Taller" })).toBeInTheDocument();
    expect(handled).toHaveBeenCalledOnce();
  });

  it("el acceso directo Nuevo Ingreso Taller del Centro operativo abre Reparaciones con el ingreso listo", async () => {
    const user = userEvent.setup();
    const permissions = ["dashboard.view", "repairs.view", "repairs.manage"];
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ErpAuthContext.Provider value={{
          session: {
            access_token: "token", refresh_token: "refresh", token_type: "bearer", expires_in: 3600,
            user: { id: "user", app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "2026-01-01" },
          },
          organizationId: "org-1", branchIds: ["branch-1"], permissions, loading: false, error: null,
          hasPermission: (permission) => permissions.includes(permission),
        }}>
          <App />
        </ErpAuthContext.Provider>
      </QueryClientProvider>,
    );
    const actions = await screen.findByRole("region", { name: "Acciones Rápidas" });
    await user.click(within(actions).getByRole("button", { name: "Nuevo Ingreso Taller" }));
    expect(await screen.findByRole("dialog", { name: "Ingreso de Reparación a Taller" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Órdenes de reparación" })).toBeInTheDocument();
  });

  it("filtra la lista desde el panel opcional de filtros avanzados y limpia correctamente", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listRepairOrders).mockResolvedValue([
      {
        ...baseOrder,
        assigned_profile_id: "tech-1",
        assigned_name: "Sofía Técnica",
        equipment_type: "Smartphone",
        opened_at: "2026-10-01T14:00:00Z",
      },
      {
        ...repairOrder,
        assigned_profile_id: "tech-2",
        assigned_name: "Marcos Taller",
        equipment_type: "Notebook",
        opened_at: "2026-10-05T14:00:00Z",
      },
      deliveredWithWarranty,
    ]);
    renderWorkspace();

    expect(await screen.findByText("REP-0001")).toBeInTheDocument();
    expect(screen.getByText("REP-0002")).toBeInTheDocument();
    expect(screen.getByText("REP-0003")).toBeInTheDocument();

    await user.click(screen.getByText("Filtros avanzados"));
    await user.selectOptions(screen.getByLabelText("Técnico"), "tech-2");
    await user.selectOptions(screen.getByLabelText("Tipo de equipo"), "Notebook");
    await user.selectOptions(screen.getByLabelText("Estado"), "repair");
    await user.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(screen.queryByText("REP-0001")).not.toBeInTheDocument();
    expect(screen.getByText("REP-0002")).toBeInTheDocument();
    expect(screen.queryByText("REP-0003")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    expect(screen.getByText("REP-0001")).toBeInTheDocument();
    expect(screen.getByText("REP-0002")).toBeInTheDocument();
    expect(screen.getByText("REP-0003")).toBeInTheDocument();
  });
});
