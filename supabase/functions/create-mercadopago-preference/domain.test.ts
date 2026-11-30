import { describe, expect, it } from "vitest";
import {
  aggregateCartItems, buildMercadoPagoItems, buildOrderItems, checkoutPriceKey, checkoutTotal, confirmedPreferenceExpiry,
  encodeMercadoPagoItemId, isDefinitivePreferenceRejection, preferenceRequestedUntil, preferenceValidity,
  requireCheckoutPrice, validateCatalogItems,
} from "./domain";

const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
const VARIANT_ID = "33333333-3333-4333-8333-333333333333";

describe("Mercado Pago checkout domain", () => {
  it("agrega sólo las líneas del mismo producto y variante", () => {
    expect(aggregateCartItems([
      { id: PRODUCT_ID, variant_id: VARIANT_ID, quantity: 1 },
      { id: PRODUCT_ID, variant_id: VARIANT_ID, quantity: 2 },
      { id: PRODUCT_ID, variant_id: null, quantity: 1 },
    ])).toEqual([
      { product_id: PRODUCT_ID, variant_id: VARIANT_ID, quantity: 3 },
      { product_id: PRODUCT_ID, variant_id: null, quantity: 1 },
    ]);
  });

  it("verifica que la variante pertenezca al producto", () => {
    expect(() => validateCatalogItems(
      [{ product_id: PRODUCT_ID, variant_id: VARIANT_ID, quantity: 1 }],
      [{ id: PRODUCT_ID, name: "Teléfono", image_url: null }],
      [{ id: VARIANT_ID, product_id: OTHER_PRODUCT_ID, color: "Azul", image_url: null }],
      new Map(),
    )).toThrow("variante seleccionada");
  });

  it.each([12100, 1000, 3499.99, 369600])("conserva el precio final %s sin volver a sumar IVA", (price) => {
    expect(requireCheckoutPrice(price)).toBe(price);
  });

  it("usa el precio de la variante y falla cerrado ante precios inválidos", () => {
    const requested = [{ product_id: PRODUCT_ID, variant_id: VARIANT_ID, quantity: 2 }];
    const products = [{ id: PRODUCT_ID, name: "Teléfono", image_url: null }];
    const variants = [{ id: VARIANT_ID, product_id: PRODUCT_ID, color: "Azul", image_url: null }];
    const items = validateCatalogItems(requested, products, variants, new Map([[checkoutPriceKey(PRODUCT_ID, VARIANT_ID), 3499.99]]));
    expect(items[0].unit_price).toBe(3499.99);
    expect(checkoutTotal(items)).toBe(6999.98);
    expect(buildOrderItems(items)[0].unit_price).toBe(3499.99);
    expect(buildMercadoPagoItems(items)[0].unit_price).toBe(3499.99);
    expect(() => validateCatalogItems(requested, products, variants, new Map())).toThrow("precio vigente");
    expect(() => requireCheckoutPrice(100.001)).toThrow("dos decimales");
  });

  it("fija 24 horas para el enlace y el pago offline sin cambiar la ventana en un reintento", () => {
    const now = Date.parse("2026-11-30T12:00:00Z");
    const until = preferenceRequestedUntil(now);
    expect(preferenceValidity(until)).toEqual({
      expires: true,
      expiration_date_from: "2026-11-30T12:00:00.000Z",
      expiration_date_to: "2026-12-01T12:00:00.000Z",
      date_of_expiration: "2026-12-01T12:00:00.000Z",
    });
  });

  it("no trata una preferencia sin expiración confirmada como vencida", () => {
    const until = "2026-12-01T12:00:00.000Z";
    expect(confirmedPreferenceExpiry({ expires: false, expiration_date_to: until }, until)).toBeNull();
    expect(confirmedPreferenceExpiry({}, until)).toBeNull();
    expect(confirmedPreferenceExpiry({
      expires: true, expiration_date_to: until, date_of_expiration: "2026-12-02T12:00:00.000Z",
    }, until)).toBe("2026-12-02T12:00:00.000Z");
  });

  it("no cancela el pedido si la respuesta de creación es ambigua o transitoria", () => {
    expect(isDefinitivePreferenceRejection(400)).toBe(true);
    expect(isDefinitivePreferenceRejection(422)).toBe(true);
    expect(isDefinitivePreferenceRejection(409)).toBe(false);
    expect(isDefinitivePreferenceRejection(429)).toBe(false);
    expect(isDefinitivePreferenceRejection(500)).toBe(false);
  });

  it("genera un identificador que preserva producto y variante", () => {
    expect(encodeMercadoPagoItemId(PRODUCT_ID, VARIANT_ID)).toBe(`${PRODUCT_ID}.${VARIANT_ID}`);
    expect(encodeMercadoPagoItemId(PRODUCT_ID, null)).toBe(PRODUCT_ID);
  });
});
