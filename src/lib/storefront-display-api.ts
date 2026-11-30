import { storefrontSupabase, type StorefrontDatabase } from "@/integrations/supabase/types.extensions";
import { indexProductDisplay, normalizeDisplayStock } from "./web-stock-display";

const PRODUCT_COLUMNS = "product_id, is_featured, stock_display_mode, is_available, display_stock, is_purchasable";
const VARIANT_COLUMNS =
  "variant_id, product_id, color, image_url, price, stock_display_mode, is_available, display_stock, is_purchasable";
const PRODUCT_ID_BATCH = 100;

export type StorefrontVariantDisplay = StorefrontDatabase["public"]["Views"]["storefront_variant_display"]["Row"];

export async function fetchStorefrontProductDisplay(productIds: readonly string[]) {
  const requests = [];
  for (let offset = 0; offset < productIds.length; offset += PRODUCT_ID_BATCH) {
    requests.push(storefrontSupabase.from("storefront_product_display").select(PRODUCT_COLUMNS)
      .in("product_id", productIds.slice(offset, offset + PRODUCT_ID_BATCH)));
  }
  const pages = await Promise.all(requests);
  return indexProductDisplay(pages.flatMap(({ data, error }) => {
    if (error) throw error;
    return data ?? [];
  }));
}

export async function fetchStorefrontVariantDisplay(
  productIds: readonly string[],
  variantIds?: readonly string[],
): Promise<StorefrontVariantDisplay[]> {
  if (!productIds.length || variantIds?.length === 0) return [];
  let query = storefrontSupabase.from("storefront_variant_display").select(VARIANT_COLUMNS);
  query = productIds.length === 1 ? query.eq("product_id", productIds[0]) : query.in("product_id", productIds);
  if (variantIds) query = query.in("variant_id", [...variantIds]);
  const { data, error } = await query.order("variant_id");
  if (error) throw error;
  return (data ?? []).map(normalizeDisplayStock);
}
