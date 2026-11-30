import { describe, expect, it } from "vitest";
import { allocateShipping, purchaseSchema } from "./directPurchaseSchema";
import { isValidCuit, supplierSchema, emptySupplier } from "./supplierSchema";

describe("prorrateo de compra", () => {
  const lines = [{ quantity: 1, unitPrice: 10 }, { quantity: 2, unitPrice: 20 }, { quantity: 1, unitPrice: 30 }];
  it("distribuye por unidad y deja el residuo en la última línea", () => {
    expect(allocateShipping(lines, 1.01, "by_unit")).toEqual([0.25, 0.51, 0.25]);
  });
  it("distribuye por valor y deja el residuo en la última línea", () => {
    expect(allocateShipping(lines, 1.01, "by_value")).toEqual([0.13, 0.51, 0.37]);
  });
  it("impide sucursal, proveedor, ubicación e ítems vacíos", () => {
    expect(purchaseSchema.safeParse({ branchId: "", supplierId: "", locationId: "", lines: [], shipping: "0", mode: "by_unit" }).success)
      .toBe(false);
  });
});

describe("proveedores", () => {
  it("valida el dígito verificador y formato de CUIT", () => {
    expect(isValidCuit("20-12345678-6")).toBe(true);
    expect(isValidCuit("20-12345678-7")).toBe(false);
    expect(isValidCuit("20x123456786")).toBe(false);
  });
  it("valida el formulario del proveedor", () => {
    expect(supplierSchema.safeParse({ ...emptySupplier, name: "Proveedor", taxId: "20-12345678-6" }).success).toBe(true);
    expect(supplierSchema.safeParse({ ...emptySupplier, name: "P", taxId: "20-12345678-7" }).success).toBe(false);
  });
});
