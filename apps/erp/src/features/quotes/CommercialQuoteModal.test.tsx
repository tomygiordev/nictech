import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommercialQuoteModal } from "./CommercialQuoteModal";
import { createCommercialQuote, getCommercialQuoteOptions } from "./commercialApi";
vi.mock("./commercialApi", () => ({ getCommercialQuoteOptions: vi.fn(), createCommercialQuote: vi.fn() }));
const branch = "10000000-0000-4000-8000-000000000001";
const customer = "10000000-0000-4000-8000-000000000002";
const product = "10000000-0000-4000-8000-000000000003";
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getCommercialQuoteOptions).mockResolvedValue({ branches: [{ id: branch, name: "Centro" }],
    customers: [{ id: customer, name: "Ana", phone: "5491112345678" }],
    products: [{ id: product, name: "Cable", code: "CAB", kind: "product", price: 100 }] });
  vi.mocked(createCommercialQuote).mockResolvedValue("quote-id");
});
describe("Presupuesto comercial", () => {
  it("valida cliente y líneas, permite búsqueda, líneas libres y envía payload", async () => {
    const user = userEvent.setup();
    const created = vi.fn();
    render(<CommercialQuoteModal onClose={vi.fn()} onCreated={created} />);
    const dialog = within(screen.getByRole("dialog", { name: "Nuevo presupuesto comercial" }));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Crear presupuesto" })).toBeEnabled());
    await user.click(dialog.getByRole("button", { name: "Crear presupuesto" }));
    expect(await dialog.findByText("Ingresá el nombre del cliente.")).toBeInTheDocument();
    expect(createCommercialQuote).not.toHaveBeenCalled();
    await user.selectOptions(dialog.getByLabelText("Cliente existente"), customer);
    await user.type(dialog.getByLabelText("Buscar en catálogo"), "CAB");
    await user.click(dialog.getByRole("button", { name: "Agregar Cable (CAB)" }));
    await user.clear(dialog.getByLabelText(/^Cantidad 1/));
    await user.type(dialog.getByLabelText(/^Cantidad 1/), "2");
    await user.clear(dialog.getByLabelText(/^Precio 1/));
    await user.type(dialog.getByLabelText(/^Precio 1/), "150");
    await user.click(dialog.getByRole("button", { name: "Agregar línea libre" }));
    await user.type(dialog.getByLabelText(/^Descripción 2/), "Armado");
    await user.type(dialog.getByLabelText(/^Precio 2/), "500");
    await user.click(dialog.getByRole("button", { name: "Crear presupuesto" }));
    await waitFor(() => expect(created).toHaveBeenCalledOnce());
    expect(createCommercialQuote).toHaveBeenCalledWith(expect.objectContaining({ branchId: branch, customerId: customer,
      customerName: "Ana", customerPhone: "5491112345678", operationKey: expect.stringMatching(/^commercial-quote-/),
      validUntil: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), lines: [
        { kind: "product", product_id: product, description: "Cable", quantity: 2, unit_price: 150, tax_rate_percent: 0 },
        { kind: "free_concept", product_id: null, description: "Armado", quantity: 1, unit_price: 500, tax_rate_percent: 0 },
      ] }));
  });
  it("acepta nombre y teléfono libres y rechaza vigencia inválida", async () => {
    render(<CommercialQuoteModal onClose={vi.fn()} onCreated={vi.fn()} />);
    await screen.findByRole("option", { name: "Ana" });
    fireEvent.change(screen.getByLabelText(/^Nombre del cliente/), { target: { value: "Cliente libre" } });
    fireEvent.change(screen.getByLabelText("Teléfono"), { target: { value: "123456789" } });
    fireEvent.change(screen.getByLabelText(/^Vigencia en días/), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear presupuesto" }));
    expect(await screen.findByText("La vigencia debe ser entre 1 y 3650 días.")).toBeInTheDocument();
    expect(createCommercialQuote).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^Vigencia en días/), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar línea libre" }));
    fireEvent.change(screen.getByLabelText(/^Descripción 1/), { target: { value: "Trabajo" } });
    fireEvent.change(screen.getByLabelText(/^Precio 1/), { target: { value: "1200" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear presupuesto" }));
    await waitFor(() => expect(createCommercialQuote).toHaveBeenCalledWith(expect.objectContaining({
      customerId: null, customerName: "Cliente libre", customerPhone: "123456789",
    })));
  });

  it("usa ConfirmDialog del ERP al descartar un intento pendiente", async () => {
    vi.mocked(createCommercialQuote).mockRejectedValueOnce(new Error("Failed to fetch"));
    const confirmSpy = vi.spyOn(window, "confirm");
    const onClose = vi.fn();
    render(<CommercialQuoteModal onClose={onClose} onCreated={vi.fn()} />);
    await screen.findByRole("option", { name: "Ana" });
    fireEvent.change(screen.getByLabelText(/^Nombre del cliente/), { target: { value: "Cliente libre" } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar línea libre" }));
    fireEvent.change(screen.getByLabelText(/^Descripción 1/), { target: { value: "Trabajo" } });
    fireEvent.change(screen.getByLabelText(/^Precio 1/), { target: { value: "1200" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear presupuesto" }));
    fireEvent.click(await screen.findByRole("button", { name: "Descartar intento" }));
    expect(confirmSpy).not.toHaveBeenCalled();
    const confirmDialog = within(screen.getByRole("dialog", { name: "Descartar intento de presupuesto" }));
    fireEvent.click(confirmDialog.getByRole("button", { name: "Descartar intento" }));
    expect(onClose).toHaveBeenCalledOnce();
    confirmSpy.mockRestore();
  });

  it("muestra estado vacío, tabla de líneas con subtotal y total destacado", async () => {
    const user = userEvent.setup();
    render(<CommercialQuoteModal onClose={vi.fn()} onCreated={vi.fn()} />);
    const dialog = within(await screen.findByRole("dialog", { name: "Nuevo presupuesto comercial" }));
    expect(dialog.getByRole("region", { name: "Cliente y vigencia" })).toBeInTheDocument();
    const lines = dialog.getByRole("region", { name: "Líneas" });
    expect(within(lines).getByText("Todavía no hay líneas")).toBeInTheDocument();
    expect(within(lines).queryByRole("table")).not.toBeInTheDocument();
    expect(dialog.getByLabelText("Total del presupuesto")).toHaveTextContent(/ARS\s*0,00/);

    await user.type(dialog.getByLabelText("Buscar en catálogo"), "CAB");
    await user.click(dialog.getByRole("button", { name: "Agregar Cable (CAB)" }));
    const table = within(lines).getByRole("table");
    for (const header of ["Concepto", "Cantidad", "Precio", "Subtotal"]) {
      expect(within(table).getByRole("columnheader", { name: header })).toBeInTheDocument();
    }
    await user.clear(dialog.getByLabelText(/^Cantidad 1/));
    await user.type(dialog.getByLabelText(/^Cantidad 1/), "3");
    expect(within(table).getAllByText(/ARS\s*300,00/)).toHaveLength(1);
    expect(dialog.getByLabelText("Total del presupuesto")).toHaveTextContent(/ARS\s*300,00/);

    await user.click(dialog.getByRole("button", { name: "Quitar ítem 1" }));
    expect(within(lines).getByText("Todavía no hay líneas")).toBeInTheDocument();
  });
});
