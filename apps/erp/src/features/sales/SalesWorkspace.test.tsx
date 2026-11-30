import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { SalesWorkspace } from "./SalesWorkspace";

const rpc = vi.fn().mockResolvedValue({ data: { rows: [], total_count: 0 }, error: null });
vi.mock("../../lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => args[0] === "list_commercial_sales_payment_methods"
      ? Promise.resolve({ data: [{ id: "old-card", name: "Tarjeta histórica" }], error: null })
      : rpc(...args),
    from: () => ({ select: () => ({ eq: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) }) }),
  },
}));

afterEach(cleanup);

describe("Ventas", () => {
  it("permite filtrar por un método histórico devuelto por la consulta autorizada", async () => {
    rpc.mockReset().mockResolvedValue({ data: { rows: [], total_count: 0 }, error: null });
    render(<SalesWorkspace />);
    await screen.findByRole("option", { name: "Tarjeta histórica" });
    fireEvent.change(screen.getByLabelText("Método de pago"), { target: { value: "old-card" } });
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("list_commercial_sales", expect.objectContaining({
      p_payment_method_id: "old-card",
    })));
  });

  it("envía el filtro de origen al servidor", async () => {
    rpc.mockReset().mockResolvedValue({ data: { rows: [], total_count: 0 }, error: null });
    render(<SalesWorkspace />);
    await screen.findByText(/No hay ventas/);
    fireEvent.click(within(screen.getByRole("group", { name: "Origen" })).getByRole("button", { name: "Reparación" }));
    await waitFor(() => expect(rpc).toHaveBeenLastCalledWith("list_commercial_sales", expect.objectContaining({
      p_origin: "reparacion", p_page: 1,
    })));
  });

  it("envía fechas y búsqueda con debounce al servidor", async () => {
    rpc.mockReset().mockResolvedValue({ data: { rows: [], total_count: 0 }, error: null });
    render(<SalesWorkspace />);
    await screen.findByText(/No hay ventas/);
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-11-30" } });
    const callsBeforeSearch = rpc.mock.calls.length;
    fireEvent.change(screen.getByLabelText("Búsqueda"), { target: { value: "A" } });
    fireEvent.change(screen.getByLabelText("Búsqueda"), { target: { value: "An" } });
    fireEvent.change(screen.getByLabelText("Búsqueda"), { target: { value: "Ana" } });
    expect(rpc.mock.calls.length).toBe(callsBeforeSearch);
    await waitFor(() => expect(rpc).toHaveBeenLastCalledWith("list_commercial_sales", expect.objectContaining({
      p_date_from: "2026-11-01", p_date_to: "2026-11-30", p_search: "Ana", p_page: 1, p_page_size: 20,
    })));
    const searchCalls = rpc.mock.calls.filter(
      ([name, args]) => name === "list_commercial_sales" && (args as { p_search?: string | null }).p_search !== null,
    );
    expect(searchCalls).toHaveLength(1);
  });

  it("muestra el detalle de ítems, pagos en cuotas, comprobante y envío", async () => {
    rpc.mockReset().mockImplementation((name: string) => Promise.resolve(name === "list_commercial_sales" ? {
      data: {
        total_count: 1,
        rows: [{
          record_type: "sale",
          record_id: "venta",
          origin: "mostrador",
          reference_code: "NF-1",
          occurred_at: "2026-11-28T12:00:00Z",
          customer_name: "Ana",
          currency_code: "ARS",
          total_amount: 1210,
          status_label: "confirmed",
          payment_state: "paid",
        }],
      },
      error: null,
    } : {
      data: {
        status_label: "confirmed",
        payment_state: "paid",
        customer: { display_name: "Ana" },
        document: { document_number: "NF-1" },
        shipping: { charged_amount_ars: 100, internal_cost_ars: 70 },
        operational_items: [{ description: "Trabajo realizado", quantity: 1 }],
        items: [{ description: "Cable", quantity: 1, line_total: 1000 }],
        payments: [{
          method_name: "Crédito",
          amount: 1210,
          currency_code: "USD",
          installment_count: 3,
          surcharge_amount: 110,
          reversed: false,
        }],
      },
      error: null,
    }));
    render(<SalesWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Ver detalle" }));
    const dialogDetail = within(await screen.findByRole("dialog", { name: "Detalle de venta" }));
    expect(await dialogDetail.findByText("Cliente")).toBeInTheDocument();
    expect(dialogDetail.getByText("Ana")).toBeInTheDocument();
    expect(dialogDetail.getByText("NF-1")).toBeInTheDocument();
    expect(screen.getByText(/Cable/)).toBeInTheDocument();
    expect(screen.getByText(/Crédito.*3 cuotas.*Recargo/)).toHaveTextContent("USD");
    expect(screen.getByText("Trabajos y repuestos operativos")).toBeInTheDocument();
    expect(screen.getByText(/Trabajo realizado/)).toBeInTheDocument();
    expect(screen.getByText(/Costo del envío/)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith("get_commercial_sale_detail", { p_record_type: "sale", p_record_id: "venta" });
  });

  it("marca ventas anuladas y diferencia pagos revertidos en el detalle", async () => {
    rpc.mockReset().mockImplementation((name: string) => Promise.resolve(name === "list_commercial_sales" ? {
      data: {
        total_count: 1,
        rows: [{
          record_type: "sale",
          record_id: "venta-anulada",
          origin: "mostrador",
          reference_code: "NF-99",
          occurred_at: "2026-11-28T14:00:00Z",
          customer_name: "Luis",
          currency_code: "ARS",
          total_amount: 5000,
          status_label: "cancelled",
          payment_state: "refunded",
        }],
      },
      error: null,
    } : {
      data: {
        status_label: "cancelled",
        payment_state: "refunded",
        customer: { display_name: "Luis" },
        document: { document_number: "NF-99" },
        shipping: null,
        items: [{ description: "Funda", quantity: 1, line_total: 5000 }],
        payments: [
          {
            method_name: "Tarjeta Crédito",
            amount: 5500,
            installment_count: 3,
            surcharge_amount: 500,
            reversed: true,
          },
          {
            method_name: "Transferencia",
            amount: 5000,
            installment_count: 1,
            surcharge_amount: 0,
            reversed: false,
          },
        ],
      },
      error: null,
    }));
    render(<SalesWorkspace />);
    expect(await screen.findByText("Anulada")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ver detalle" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Detalle de venta" }));
    expect(await dialog.findByText("Venta anulada")).toBeInTheDocument();
    const reversedText = dialog.getByText(/Tarjeta Crédito.*3 cuotas/);
    expect(reversedText).toHaveStyle({ textDecoration: "line-through" });
    expect(dialog.getByText("Revertido")).toBeInTheDocument();
    const activeText = dialog.getByText(/Transferencia/);
    expect(activeText).not.toHaveStyle({ textDecoration: "line-through" });
    expect(dialog.queryByText(/1 cuotas/)).not.toBeInTheDocument();
  });

  it("muestra origen Reparación legible y traduce errores técnicos del servidor", async () => {
    rpc.mockReset().mockResolvedValueOnce({
      data: {
        total_count: 1,
        rows: [{
          record_type: "repair",
          record_id: "rep-1",
          origin: "reparacion",
          reference_code: "REP-001",
          occurred_at: "2026-11-28T15:00:00Z",
          customer_name: "Sofía",
          currency_code: "ARS",
          total_amount: 85000,
          status_label: "Entregado",
          payment_state: "paid",
        }],
      },
      error: null,
    }).mockResolvedValueOnce({
      data: null,
      error: { code: "42501", message: "repairs.view permission required" },
    });
    render(<SalesWorkspace />);
    const table = await screen.findByRole("table");
    expect(table).toHaveClass("flow-table");
    expect(within(table).getByText("Reparación")).toBeInTheDocument();
    expect(within(table).queryByText("reparacion")).not.toBeInTheDocument();
    fireEvent.click(within(table).getByRole("button", { name: "Ver detalle" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Detalle de venta" }));
    expect(await dialog.findByText("No tenés permiso para realizar esta acción.")).toBeInTheDocument();
    expect(dialog.queryByText(/repairs\.view/)).not.toBeInTheDocument();
  });

  it("M4: deshabilita Registrar entrega parcial cuando falta sales.create y lo habilita con permiso", async () => {
    const setupRpc = () => {
      rpc.mockReset().mockImplementation((name: string) => {
        if (name === "list_commercial_sales") {
          return Promise.resolve({
            data: {
              total_count: 1,
              rows: [{
                record_type: "sale",
                record_id: "venta-entrega",
                origin: "mostrador",
                reference_code: "NF-200",
                occurred_at: "2026-11-28T12:00:00Z",
                customer_name: "Ana",
                currency_code: "ARS",
                total_amount: 1000,
                status_label: "confirmed",
                payment_state: "paid",
              }],
            },
            error: null,
          });
        }
        if (name === "get_sale_delivery_status") {
          return Promise.resolve({
            data: {
              lines: [{ sale_line_id: "11111111-1111-4111-8111-111111111111", description: "Cable", sold: 3, delivered: 1, pending: 2 }],
              deliveries: [],
            },
            error: null,
          });
        }
        return Promise.resolve({
          data: {
            status_label: "confirmed",
            payment_state: "paid",
            customer: { display_name: "Ana" },
            document: { document_number: "NF-200" },
            shipping: null,
            operational_items: [],
            items: [{ description: "Cable", quantity: 3, line_total: 1000 }],
            payments: [],
          },
          error: null,
        });
      });
    };

    const makeAuth = (permissions: string[]): ErpAuthContextValue => ({
      session: null,
      organizationId: "org-1",
      branchIds: ["branch-1"],
      permissions,
      loading: false,
      error: null,
      hasPermission: (permission: string) => permissions.includes(permission),
    });

    setupRpc();
    render(<ErpAuthContext.Provider value={makeAuth(["sales.view"])}><SalesWorkspace /></ErpAuthContext.Provider>);
    fireEvent.click(await screen.findByRole("button", { name: "Ver detalle" }));
    expect(await screen.findByRole("button", { name: "Registrar entrega parcial" })).toBeDisabled();

    cleanup();
    setupRpc();
    render(<ErpAuthContext.Provider value={makeAuth(["sales.view", "sales.create"])}><SalesWorkspace /></ErpAuthContext.Provider>);
    fireEvent.click(await screen.findByRole("button", { name: "Ver detalle" }));
    expect(await screen.findByRole("button", { name: "Registrar entrega parcial" })).toBeEnabled();
  });

  it("muestra KPIs de la página cargada excluyendo anuladas", async () => {
    const base = { record_type: "sale", origin: "web", occurred_at: "2026-11-28T12:00:00Z", customer_name: "Ana", currency_code: "ARS", payment_state: "paid" };
    rpc.mockReset().mockResolvedValue({
      data: {
        total_count: 40,
        rows: [
          { ...base, record_id: "a", reference_code: "A", total_amount: 1000, status_label: "confirmed" },
          { ...base, record_id: "b", reference_code: "B", origin: "mostrador", total_amount: 3000, status_label: "confirmed" },
          { ...base, record_id: "c", reference_code: "C", total_amount: 9000, status_label: "cancelled" },
        ],
      },
      error: null,
    });
    render(<SalesWorkspace />);
    const kpis = within(await screen.findByLabelText("Resumen de ventas"));
    expect(kpis.getByText("40")).toBeInTheDocument();
    expect(kpis.getByText(/4\.000,00/)).toBeInTheDocument();
    expect(kpis.getByText(/2\.000,00/)).toBeInTheDocument();
    expect(kpis.getByText("1 / 1")).toBeInTheDocument();
  });
});
