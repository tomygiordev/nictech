import { describe, expect, it } from "vitest";
import {
  formatCardStockLabel,
  formatDetailStockLabel,
  formatVariantSwatchTitle,
  indexProductDisplay,
  normalizeStockDisplayMode,
  shouldShowLowStockWarning,
} from "./web-stock-display";

describe("web-stock-display", () => {
  it("normaliza modos desconocidos a availability", () => {
    expect(normalizeStockDisplayMode("exact")).toBe("exact");
    expect(normalizeStockDisplayMode("availability")).toBe("availability");
    expect(normalizeStockDisplayMode("hidden")).toBe("hidden");
    expect(normalizeStockDisplayMode("unknown")).toBe("availability");
    expect(normalizeStockDisplayMode(null)).toBe("availability");
  });

  it("formatea tarjetas según los 3 modos de publicación de stock", () => {
    expect(formatCardStockLabel(7, "exact")).toBe("7 disp.");
    expect(formatCardStockLabel(0, "exact")).toBe("Sin stock");

    expect(formatCardStockLabel(7, "availability")).toBe("Disponible");
    expect(formatCardStockLabel(0, "availability")).toBe("Sin stock");

    expect(formatCardStockLabel(7, "hidden")).toBeNull();
    expect(formatCardStockLabel(0, "hidden")).toBeNull();
  });

  it("formatea el detalle sin revelar cantidades en availability ni mostrar fila en hidden", () => {
    expect(
      formatDetailStockLabel({ stock: 4, hasVariants: false, mode: "exact" }),
    ).toEqual({ text: "4 unidades", tone: "available" });

    expect(
      formatDetailStockLabel({ stock: 4, hasVariants: false, mode: "availability" }),
    ).toEqual({ text: "Disponible", tone: "available" });

    expect(
      formatDetailStockLabel({ stock: 0, hasVariants: false, mode: "availability" }),
    ).toEqual({ text: "Sin stock", tone: "out" });

    expect(
      formatDetailStockLabel({ stock: 4, hasVariants: false, mode: "hidden" }),
    ).toBeNull();

    expect(
      formatDetailStockLabel({
        stock: 5,
        hasVariants: true,
        selectedVariantStock: 3,
        anyVariantInStock: true,
        mode: "availability",
      }),
    ).toEqual({ text: "Disponible", tone: "available" });

    expect(
      formatDetailStockLabel({
        stock: 5,
        hasVariants: true,
        selectedVariantStock: null,
        totalVariantStock: 5,
        anyVariantInStock: true,
        mode: "availability",
      }),
    ).toEqual({ text: "Disponible · Seleccioná un color", tone: "muted" });
  });

  it("formatea tooltips de variantes y alerta de bajo stock respetando los 3 modos", () => {
    expect(formatVariantSwatchTitle("Negro", 3, "exact")).toBe("Negro (3 disponibles)");
    expect(formatVariantSwatchTitle("Negro", 3, "availability")).toBe("Negro (Disponible)");
    expect(formatVariantSwatchTitle("Negro", 0, "availability")).toBe("Negro (Sin stock)");
    expect(formatVariantSwatchTitle("Negro", 3, "hidden")).toBe("Negro");

    expect(shouldShowLowStockWarning(2, "exact")).toBe(true);
    expect(shouldShowLowStockWarning(2, "availability")).toBe(false);
    expect(shouldShowLowStockWarning(2, "hidden")).toBe(false);
  });

  it("indexa filas de storefront_product_display por product_id", () => {
    const index = indexProductDisplay([
      { product_id: "p1", is_featured: true, is_available: true, display_stock: null, is_purchasable: true, stock_display_mode: "availability" },
      { product_id: "p2", is_featured: false, is_available: true, display_stock: null, is_purchasable: false, stock_display_mode: "hidden" },
    ]);
    expect(index.get("p1")).toEqual({
      product_id: "p1",
      is_featured: true,
      is_available: true, display_stock: null, is_purchasable: true, stock_display_mode: "availability",
    });
    expect(index.get("p2")?.stock_display_mode).toBe("hidden");
  });
});
