import { describe, expect, it, vi } from "vitest";
import { nextCheckoutAttemptId } from "./checkout-attempt";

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
