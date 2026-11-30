import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import "@testing-library/jest-dom/vitest";
import { formatDateTime } from "../../lib/formatters";
import { SaleDeliveries } from "./SaleDeliveries";
import { DeliveryReceiptContent } from "./DeliveryReceiptContent";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), printDeliveryReceipt: vi.fn() }));
vi.mock("../../lib/supabase", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("./deliveryPrinting", () => ({ printDeliveryReceipt: mocks.printDeliveryReceipt }));

const lineId = "11111111-1111-4111-8111-111111111111";
const deliveryId = "22222222-2222-4222-8222-222222222222";
const isoDate = "2026-11-29T15:30:00Z";
const status = {
  lines: [{ sale_line_id: lineId, description: "Cable", sold: 3, delivered: 1, pending: 2 }],
  deliveries: [{
    id: deliveryId,
    delivered_at: isoDate,
    notes: "Retiro parcial",
    lines: [{ description: "Cable", delivered: 1, pending: 2 }],
  }],
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("entregas parciales", () => {
  it("valida cantidades y envía solo las líneas entregadas", async () => {
    mocks.rpc.mockImplementation(async (name: string) => name === "get_sale_delivery_status"
      ? { data: status, error: null }
      : { data: "delivery-id", error: null });
    render(<SaleDeliveries saleId="sale-1" reference="V-1" customer="Ana" />);
    fireEvent.click(await screen.findByRole("button", { name: "Registrar entrega parcial" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar entrega" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("al menos una cantidad");
    const input = within(dialog).getByLabelText(/Cable/);
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("superar lo pendiente");
    fireEvent.change(input, { target: { value: "2" } });
    fireEvent.change(within(dialog).getByLabelText("Observaciones"), { target: { value: "Retiró Ana" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("record_sale_partial_delivery", {
      target_sale_id: "sale-1",
      lines: [{ sale_line_id: lineId, quantity: 2 }],
      operation_key: expect.any(String),
      notes: "Retiró Ana",
    }));
  });

  it("M4: oculta el mensaje de carga si falla get_sale_delivery_status", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "sales.view required" } });
    render(<SaleDeliveries saleId="sale-1" reference="V-1" customer="Ana" />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Cargando entregas…")).not.toBeInTheDocument();
  });

  it("M4: formatea delivered_at con formatDateTime en pantalla y al imprimir recibo", async () => {
    mocks.rpc.mockResolvedValue({ data: status, error: null });
    render(<SaleDeliveries saleId="sale-1" reference="V-1" customer="Ana" />);
    const formatted = formatDateTime(isoDate);
    expect(await screen.findByText(formatted)).toBeInTheDocument();
    expect(screen.queryByText(isoDate)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Imprimir recibo de entrega" }));
    expect(mocks.printDeliveryReceipt).toHaveBeenCalledWith({
      reference: "V-1",
      customer: "Ana",
      date: formatted,
      notes: "Retiro parcial",
      lines: status.deliveries[0].lines,
    });
  });

  it("imprime entrega, pendiente y firma escapando el contenido", () => {
    const html = renderToStaticMarkup(<DeliveryReceiptContent receipt={{
      reference: "V-1",
      customer: "Ana <X>",
      date: "29/11/2026, 12:30",
      notes: null,
      lines: [{ description: "Cable", delivered: 2, pending: 1 }],
    }} />);
    expect(html).toContain("Nictech");
    expect(html).toContain("Entregado");
    expect(html).toContain("Pendiente");
    expect(html).toContain("Firma del cliente");
    expect(html).toContain("Aclaración");
    expect(html).toContain("Ana &lt;X&gt;");
    expect(html).toContain("<td>2</td><td>1</td>");
  });
});
