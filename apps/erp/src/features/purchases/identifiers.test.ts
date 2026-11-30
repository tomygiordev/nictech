import { describe, expect, it } from "vitest";
import { isValidImei, validatePurchaseIdentifiers } from "./identifiers";
describe("identificadores de compra", () => {
  it("valida formato y dígito Luhn del IMEI", () => {
    expect(isValidImei("490154203237518")).toBe(true);
    expect(isValidImei("490154203237519")).toBe(false);
    expect(isValidImei("49015420323751")).toBe(false);
  });
  it("rechaza duplicados y cantidad distinta", () => {
    expect(validatePurchaseIdentifiers("serie-a\nSERIE-A", 2, "serial").error).toMatch(/duplicados/);
    expect(validatePurchaseIdentifiers("490154203237518", 2, "imei").error).toMatch(/cantidad/);
  });
});
