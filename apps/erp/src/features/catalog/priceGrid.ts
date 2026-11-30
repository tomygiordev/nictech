import { calculateCosts } from "./catalogCalculations";
import type { CatalogPriceGridRow } from "../../lib/supabase";

export interface PriceGridLine {
  key: string;
  productId: string;
  variantId: string | null;
  label: string;
  code: string;
  typeName: string | null;
  categoryName: string | null;
  brandName: string | null;
  price: number;
  cost: number | null;
  /** Precio web propio (prioridad en la tienda); null si usa el precio de venta. */
  webPrice: number | null;
}

export type AdjustmentMode = "percent" | "amount";

export interface PriceAdjustment {
  mode: AdjustmentMode;
  /** Valor con signo: 10 sube 10 %, -5 baja 5 %; en monto, suma o resta pesos. */
  value: number;
}

export interface PriceAdjustmentPreviewLine extends PriceGridLine {
  newPrice: number | null;
  delta: number | null;
  oldMarkup: number | null;
  oldMargin: number | null;
  newMarkup: number | null;
  newMargin: number | null;
  invalidReason: string | null;
}

export interface PriceAdjustmentPreview {
  lines: PriceAdjustmentPreviewLine[];
  applicable: PriceAdjustmentPreviewLine[];
  invalidCount: number;
  unchangedCount: number;
  /** Cambios aplicables sobre filas con precio web propio (no afectan la tienda). */
  webPriceCount: number;
}

export const MAX_PRICE_CHANGES = 500;
export const MAX_PRICE = 9999999999.99;

export const roundPrice = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

export const lineKey = (productId: string, variantId: string | null): string =>
  `${productId}:${variantId ?? "base"}`;

/** Aplana productos y variantes con precio propio en filas editables de la grilla. */
export function flattenPriceRows(rows: CatalogPriceGridRow[]): PriceGridLine[] {
  return rows.flatMap((row) => {
    const base: PriceGridLine = {
      key: lineKey(row.product_id, null),
      productId: row.product_id,
      variantId: null,
      label: row.name,
      code: row.internal_code,
      typeName: row.type_name,
      categoryName: row.category_name,
      brandName: row.brand_name,
      price: Number(row.price),
      cost: row.cost === null ? null : Number(row.cost),
      webPrice: row.web_price == null ? null : Number(row.web_price),
    };
    const variants = row.variants.map<PriceGridLine>((variant) => ({
      ...base,
      key: lineKey(row.product_id, variant.id),
      variantId: variant.id,
      label: `${row.name} · ${variant.name}`,
      code: variant.code,
      price: Number(variant.price),
      webPrice: variant.web_price == null ? null : Number(variant.web_price),
    }));
    return [base, ...variants];
  });
}

export function computeNewPrice(price: number, adjustment: PriceAdjustment): number {
  return roundPrice(
    adjustment.mode === "percent"
      ? price * (1 + adjustment.value / 100)
      : price + adjustment.value,
  );
}

export function priceMetrics(price: number, cost: number | null) {
  if (cost === null) return { markup: null, margin: null };
  const { markup, margin } = calculateCosts(cost, [], price);
  return { markup, margin };
}

export function validatePrice(price: number): string | null {
  if (!Number.isFinite(price)) return "El precio no es válido.";
  if (price <= 0) return "El precio resultante sería cero o negativo.";
  if (price > MAX_PRICE) return "El precio resultante supera el máximo permitido.";
  return null;
}

export function buildAdjustmentPreview(
  lines: PriceGridLine[],
  adjustment: PriceAdjustment,
): PriceAdjustmentPreview {
  const preview = lines.map<PriceAdjustmentPreviewLine>((line) => {
    const newPrice = computeNewPrice(line.price, adjustment);
    const invalidReason = validatePrice(newPrice);
    const old = priceMetrics(line.price, line.cost);
    const next = invalidReason ? { markup: null, margin: null } : priceMetrics(newPrice, line.cost);
    return {
      ...line,
      newPrice: invalidReason ? null : newPrice,
      delta: invalidReason ? null : roundPrice(newPrice - line.price),
      oldMarkup: old.markup,
      oldMargin: old.margin,
      newMarkup: next.markup,
      newMargin: next.margin,
      invalidReason,
    };
  });
  const applicable = preview.filter((line) => line.newPrice !== null && line.newPrice !== line.price);
  return {
    lines: preview,
    applicable,
    invalidCount: preview.filter((line) => line.invalidReason !== null).length,
    webPriceCount: applicable.filter((line) => line.webPrice !== null).length,
    unchangedCount: preview.filter((line) => line.invalidReason === null && line.newPrice === line.price).length,
  };
}
