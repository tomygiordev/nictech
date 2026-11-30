import { describe, expect, it } from "vitest";
import {
  calculateCosts,
  ean13CheckDigit,
  generateInternalEan,
  prorateShipping,
  prorateShippingShares,
} from "./catalogCalculations";

describe("costos y EAN", () => {
  it("calcula markup y margen sobre el costo efectivo y prorratea", () => {
    const shipping = prorateShipping(40, 4);
    expect(shipping).toBe(10);
    expect(calculateCosts(50, [shipping ?? 0], 120)).toEqual({
      effective: 60,
      markup: 100,
      margin: 50,
    });
    expect(prorateShipping(40, 0)).toBeNull();
  });

  it("asigna el residuo del redondeo a la última unidad al prorratear", () => {
    const result = prorateShippingShares(100, 3);
    expect(result).toEqual({
      perUnit: 33.33,
      lastUnit: 33.34,
      shares: [33.33, 33.33, 33.34],
      remainder: 0.01,
    });
    const totalCents = (result?.shares ?? []).reduce(
      (sum, value) => sum + Math.round(value * 100),
      0,
    );
    expect(totalCents).toBe(10000);

    const sixWays = prorateShippingShares(100, 6);
    expect(sixWays?.shares).toEqual([16.66, 16.66, 16.66, 16.66, 16.66, 16.7]);
    expect(prorateShippingShares(100, 0)).toBeNull();
    expect(prorateShippingShares(-5, 2)).toBeNull();
  });

  it("genera EAN-13 con prefijo interno y verificador válido", () => {
    expect(ean13CheckDigit("400638133393")).toBe("1");
    for (let i = 0; i < 100; i += 1) {
      const ean = generateInternalEan();
      expect(ean).toMatch(/^2[0-9]\d{11}$/);
      expect(ean[12]).toBe(ean13CheckDigit(ean.slice(0, 12)));
    }
  });
});
