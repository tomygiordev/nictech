import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import Checkout from "./Checkout";

const mock = vi.hoisted(() => ({ invoke: vi.fn(), validateCart: vi.fn(), toastError: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mock.invoke } } }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/contexts/CartContext", () => ({
  useCart: () => ({
    items: [{ id: "item", name: "Cable", quantity: 1, price: 100 }],
    totalPrice: 100, validateCart: mock.validateCart, isValidating: false,
  }),
}));
vi.mock("sonner", () => ({ toast: { error: mock.toastError, info: vi.fn() } }));

describe("reintento de pago en Checkout", () => {
  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  it.each([true, false])("solo cambia el ID que envía si Mercado Pago cerró el intento (%s)", async (closed) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mock.validateCart.mockResolvedValue({ removedItems: [], adjustedItems: [] });
    mock.invoke.mockImplementation(async () => ({
      error: { context: Response.json(closed ? { attempt_closed: true } : { error: "Timeout" }, { status: 400 }) },
    }));
    render(<HelmetProvider><MemoryRouter><Checkout /></MemoryRouter></HelmetProvider>);
    fireEvent.change(screen.getByLabelText(/Nombre Completo/), { target: { value: "Cliente de prueba" } });
    fireEvent.change(screen.getByLabelText(/DNI \/ CUIL/), { target: { value: "12345678" } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: "cliente@example.test" } });
    fireEvent.change(screen.getByLabelText(/Teléfono \/ WhatsApp/), { target: { value: "1123456789" } });

    const pay = screen.getByRole("button", { name: /^Pagar/ });
    fireEvent.click(pay);
    await waitFor(() => expect(mock.toastError).toHaveBeenCalledTimes(1));
    fireEvent.click(pay);
    await waitFor(() => expect(mock.invoke).toHaveBeenCalledTimes(2));
    const first = mock.invoke.mock.calls[0][1].body.checkout_id;
    const retry = mock.invoke.mock.calls[1][1].body.checkout_id;
    if (closed) expect(retry).not.toBe(first);
    else expect(retry).toBe(first);
  });
});
