import { describe, expect, it, vi } from "vitest";
import { nextCheckoutAttemptId, stockUnavailableMessage } from "./checkout-attempt";

describe("identidad del intento de checkout", () => {
  it("renueva el checkout_id cuando el servidor confirma el cierre", () => {
    const createId = vi.fn(() => "nuevo");
    expect(nextCheckoutAttemptId("anterior", { attempt_closed: true }, createId)).toBe("nuevo");
    expect(createId).toHaveBeenCalledOnce();
  });

  it.each([undefined, null, { error: "Timeout" }, { attempt_closed: false }, { attempt_closed: "true" }])(
    "conserva el checkout_id ante un cierre no confirmado (%j)", (body) => {
      const createId = vi.fn();
      expect(nextCheckoutAttemptId("anterior", body, createId)).toBe("anterior");
      expect(createId).not.toHaveBeenCalled();
    },
  );
});

describe("aviso de stock agotado por otro cliente", () => {
  it("devuelve el mensaje del servidor solo para el código stock_unavailable", () => {
    const error = "Otro cliente acaba de comprar la última unidad de Teléfono";
    expect(stockUnavailableMessage({ code: "stock_unavailable", error })).toBe(error);
    expect(stockUnavailableMessage({ error })).toBeNull();
    expect(stockUnavailableMessage({ code: "otro", error })).toBeNull();
    expect(stockUnavailableMessage({ code: "stock_unavailable", error: "" })).toBeNull();
    expect(stockUnavailableMessage({ code: "stock_unavailable", error: "x".repeat(301) })).toBeNull();
    expect(stockUnavailableMessage(null)).toBeNull();
  });
});
