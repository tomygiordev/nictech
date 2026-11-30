import { describe, expect, it } from "vitest";
import { classifyArchivedPayment, getResetPaymentReplay, mapPaymentStatus, normalizeOrderItems, shouldReleaseReservation } from "./domain";

describe("Mercado Pago webhook domain", () => {
  it("distingue devoluciones posteriores de un aprobado archivado", () => {
    expect(classifyArchivedPayment(mapPaymentStatus("refunded"))).toBe("refund");
    expect(classifyArchivedPayment(mapPaymentStatus("charged_back"))).toBe("refund");
    expect(classifyArchivedPayment(mapPaymentStatus("approved"))).toBe("replay");
    expect(classifyArchivedPayment(mapPaymentStatus("pending"))).toBe("ignore");
  });
  it("reconoce un pago archivado y deja seguir solo a los que no están en el registro", async () => {
    await expect(getResetPaymentReplay(async () => ({ data: true, error: null })))
      .resolves.toEqual({ success: true, already_processed: true });
    await expect(getResetPaymentReplay(async () => ({ data: false, error: null }))).resolves.toBeNull();
  });

  it("no trata una falla al consultar el registro como un pago nuevo", async () => {
    await expect(getResetPaymentReplay(async () => ({ data: null, error: { message: "no disponible" } })))
      .rejects.toThrow("no disponible");
    await expect(getResetPaymentReplay(async () => ({ data: null, error: null }))).rejects.toThrow("inválida");
  });

  it("preserva producto y variante de la orden persistida", () => {
    expect(normalizeOrderItems([{
      product_id: "11111111-1111-4111-8111-111111111111",
      variant_id: "22222222-2222-4222-8222-222222222222",
      inventory_unit_id: null,
      quantity: 2,
      unit_price: 100,
      title: "Teléfono - Azul",
    }])).toEqual([{
      product_id: "11111111-1111-4111-8111-111111111111",
      variant_id: "22222222-2222-4222-8222-222222222222",
      inventory_unit_id: null,
      quantity: 2,
      unit_price: 100,
      title: "Teléfono - Azul",
    }]);
  });

  it("rechaza líneas duplicadas y normaliza estados del proveedor", () => {
    const item = {
      product_id: "11111111-1111-4111-8111-111111111111",
      variant_id: null,
      inventory_unit_id: null,
      quantity: 1,
      unit_price: 100,
      title: "Teléfono",
    };
    expect(() => normalizeOrderItems([item, item])).toThrow("duplicadas");
    expect(mapPaymentStatus("charged_back")).toBe("refunded");
    expect(mapPaymentStatus("in_process")).toBe("pending");
  });
});

describe("liberación de reservas de stock", () => {
  it.each([["rejected", false], ["cancelled", true], ["approved", false], ["pending", false], ["in_process", false],
    ["refunded", false], ["charged_back", false]])("pago %s libera la reserva: %s", (providerStatus, released) => {
    expect(shouldReleaseReservation(mapPaymentStatus(providerStatus))).toBe(released);
  });
});
