import { describe, expect, it } from "vitest";
import {
  buildAdjustmentPreview,
  computeNewPrice,
  flattenPriceRows,
  type PriceGridLine,
} from "./priceGrid";

const line = (over: Partial<PriceGridLine> = {}): PriceGridLine => ({
  key: "p1:base",
  productId: "p1",
  variantId: null,
  label: "Cable USB",
  code: "ACC-001",
  typeName: null,
  categoryName: null,
  brandName: null,
  price: 1000,
  cost: 500,
  webPrice: null,
  ...over,
});

describe("vista previa del ajuste masivo", () => {
  it("calcula porcentaje y monto con redondeo a centavos", () => {
    expect(computeNewPrice(1000, { mode: "percent", value: 10 })).toBe(1100);
    expect(computeNewPrice(99.99, { mode: "percent", value: 3.333 })).toBe(103.32);
    expect(computeNewPrice(1000, { mode: "amount", value: -250.5 })).toBe(749.5);
  });

  it("informa markup y margen antes y después usando el costo efectivo", () => {
    const preview = buildAdjustmentPreview([line()], { mode: "percent", value: 20 });
    const [item] = preview.lines;
    expect(item.newPrice).toBe(1200);
    expect(item.delta).toBe(200);
    expect(item.oldMarkup).toBe(100);
    expect(item.oldMargin).toBe(50);
    expect(item.newMarkup).toBe(140);
    expect(item.newMargin).toBeCloseTo(58.333, 2);
    expect(preview.applicable).toHaveLength(1);
  });

  it("omite precios que quedarían en cero o negativos", () => {
    const preview = buildAdjustmentPreview(
      [line({ key: "a", price: 100 }), line({ key: "b", price: 300 }), line({ key: "c", price: 0.4 })],
      { mode: "amount", value: -100 },
    );
    expect(preview.invalidCount).toBe(2);
    expect(preview.applicable.map((item) => [item.key, item.newPrice])).toEqual([["b", 200]]);
    expect(preview.lines[0].newPrice).toBeNull();
    expect(preview.lines[0].invalidReason).toMatch(/cero o negativo/);
  });

  it("no calcula rentabilidad sin permiso de costos", () => {
    const [item] = buildAdjustmentPreview([line({ cost: null })], { mode: "percent", value: 5 }).lines;
    expect(item.newPrice).toBe(1050);
    expect(item.newMargin).toBeNull();
    expect(item.oldMarkup).toBeNull();
  });

  it("aplana productos y variantes con precio propio", () => {
    const rows = flattenPriceRows([{
      product_id: "p1", internal_code: "ACC-001", name: "Funda", type_id: null, type_name: "Funda",
      category_id: null, category_name: null, brand_id: null, brand_name: null, price: 100, cost: 40,
      tax_rate_percent: 21, web_status: "draft",
      variants: [{ id: "v1", code: "ACC-001-N", name: "Negro", price: 120 }],
    }]);
    expect(rows.map((item) => [item.key, item.price, item.cost])).toEqual([["p1:base", 100, 40], ["p1:v1", 120, 40]]);
    expect(rows[1].variantId).toBe("v1");
  });
});

describe("precio web propio", () => {
  it("cuenta los cambios aplicables sobre filas con precio web propio", () => {
    const preview = buildAdjustmentPreview(
      [line(), line({ key: "p2:base", productId: "p2", webPrice: 1500 })],
      { mode: "percent", value: 10 },
    );
    expect(preview.webPriceCount).toBe(1);
  });

  it("propaga web_price de productos y variantes al aplanar", () => {
    const [base, variant] = flattenPriceRows([{
      product_id: "p1", internal_code: "A", name: "A", type_id: null, type_name: null, category_id: null,
      category_name: null, brand_id: null, brand_name: null, price: 100, cost: null, tax_rate_percent: 21,
      web_status: null, web_price: 90,
      variants: [{ id: "v1", code: "A-1", name: "N", price: 120, web_price: null }],
    }]);
    expect(base.webPrice).toBe(90);
    expect(variant.webPrice).toBeNull();
  });
});
