import { supabase, type CatalogPriceGridResult } from "../../lib/supabase";
import type { PriceGridLine } from "./priceGrid";

export interface PriceGridFilters {
  search?: string;
  typeId?: string;
  categoryId?: string;
  brandId?: string;
}

export const PRICE_GRID_PAGE_SIZE = 25;
const FETCH_ALL_PAGE_SIZE = 100;

const EMPTY_RESULT: CatalogPriceGridResult = { total: 0, can_view_cost: false, rows: [] };

export async function loadPriceGridPage(
  filters: PriceGridFilters,
  page: number,
  pageSize = PRICE_GRID_PAGE_SIZE,
): Promise<CatalogPriceGridResult> {
  const result = await supabase.rpc("list_catalog_price_grid", {
    p_search: filters.search || null,
    p_type_id: filters.typeId || null,
    p_category_id: filters.categoryId || null,
    p_brand_id: filters.brandId || null,
    p_limit: pageSize,
    p_offset: page * pageSize,
  });
  if (!result) return EMPTY_RESULT;
  if (result.error) throw result.error;
  return result.data ?? EMPTY_RESULT;
}

/** Recorre todas las páginas del filtro hasta `maxProducts`; avisa si quedó truncado. */
export async function loadAllPriceGridRows(filters: PriceGridFilters, maxProducts: number) {
  const rows: CatalogPriceGridResult["rows"] = [];
  let total = 0;
  for (let page = 0; rows.length < maxProducts; page += 1) {
    const result = await loadPriceGridPage(filters, page, FETCH_ALL_PAGE_SIZE);
    total = result.total;
    rows.push(...result.rows);
    if (result.rows.length < FETCH_ALL_PAGE_SIZE || rows.length >= total) break;
  }
  return { rows: rows.slice(0, maxProducts), total, truncated: total > maxProducts };
}

export interface PriceChangeInput {
  line: Pick<PriceGridLine, "productId" | "variantId" | "price">;
  newPrice: number;
}

export async function applyPriceChanges(changes: PriceChangeInput[], reason: string) {
  const result = await supabase.rpc("apply_catalog_price_changes", {
    p_changes: changes.map(({ line, newPrice }) => ({
      product_id: line.productId,
      variant_id: line.variantId,
      new_price: newPrice,
      expected_price: line.price,
    })),
    p_reason: reason,
  });
  if (result.error) throw result.error;
  return result.data;
}
