import { supabase } from "../../lib/supabase";
import { type StockDisplayMode, stockDisplayModeSchema } from "./schemas";

export interface WebCatalogVariant {
  id: string;
  code: string;
  name: string;
  final_price_ars: number | null;
  web_price_ars: number | null;
  is_active: boolean;
  local_stock: number;
  web_stock: number;
}

export interface WebCatalogProduct {
  id: string;
  internal_code: string;
  internal_name: string;
  public_name: string | null;
  public_description: string | null;
  web_image_path: string | null;
  primary_image_url: string | null;
  base_sale_price: number;
  web_price_ars: number | null;
  effective_web_price: number;
  is_active: boolean;
  publish_on_web: boolean;
  allow_online_sale: boolean;
  web_status: "draft" | "published" | "paused";
  is_featured: boolean;
  is_purchasable?: boolean;
  web_stock_display_mode: StockDisplayMode | null;
  category_name: string | null;
  brand_name: string | null;
  local_stock: number;
  web_stock: number;
  variants: WebCatalogVariant[];
}

export interface WebLocationStockConfig {
  id: string;
  branch_id: string;
  code: string;
  name: string;
  allows_sale: boolean;
  contributes_to_web_stock: boolean;
  is_online_integration: boolean;
  is_active: boolean;
}

export interface WebPublicationState {
  products: WebCatalogProduct[];
  locations: WebLocationStockConfig[];
  defaultStockDisplayMode: StockDisplayMode;
  settingsUpdatedAt: string | null;
  nextOffset?: number;
}

export interface WebPublishChecklist {
  product_id: string;
  ready: boolean;
  missing: string[];
}

export interface WebSettingsSummary {
  publishedCount: number;
  totalActiveCount: number;
  featuredCount: number;
  customPriceCount: number;
  customStockModeCount: number;
  webLocationsCount: number;
  defaultStockDisplayMode: StockDisplayMode;
}

export const webPublicationQueryKey = (organizationId: string | null) =>
  ["web-publication", organizationId] as const;

export const webSettingsSummaryQueryKey = (organizationId: string | null) =>
  ["web-settings-summary", organizationId] as const;

const parseStockMode = (value: unknown): StockDisplayMode => {
  const parsed = stockDisplayModeSchema.safeParse(value);
  return parsed.success ? parsed.data : "availability";
};

const parseNullableStockMode = (value: unknown): StockDisplayMode | null => {
  if (value === null || value === undefined) return null;
  const parsed = stockDisplayModeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

export const resolveWebImagePreviewUrl = (path: string | null | undefined): string | null => {
  const clean = path?.trim();
  if (!clean) return null;
  if (/^https?:\/\//i.test(clean) || clean.startsWith("/")) return clean;
  if (!supabase) return clean;
  const { data } = supabase.storage.from("product_images").getPublicUrl(clean);
  return data.publicUrl || clean;
};

interface RawProductRow {
  id: string;
  internal_code: string;
  internal_name: string;
  public_name: string | null;
  public_description: string | null;
  web_image_path: string | null;
  base_sale_price: number;
  web_price_ars: number | null;
  is_active: boolean;
  publish_on_web: boolean;
  allow_online_sale: boolean;
  inventory_tracking: string;
  web_status: "draft" | "published" | "paused";
  is_featured: boolean;
  web_stock_display_mode: StockDisplayMode | null;
  product_categories: { name: string } | { name: string }[] | null;
  brands: { name: string } | { name: string }[] | null;
  product_media: Array<{
    storage_path: string;
    is_primary: boolean;
    is_active: boolean;
    variant_id: string | null;
  }> | null;
  product_variants: Array<{
    id: string;
    code: string;
    name: string;
    final_price_ars: number | null;
    web_price_ars: number | null;
    is_active: boolean;
  }> | null;
  stock_balances: Array<{
    variant_id: string | null;
    location_id: string;
    quantity_on_hand: number;
    quantity_reserved: number;
  }> | null;
}

const firstRelationName = (
  rel: { name: string } | { name: string }[] | null | undefined,
): string | null => {
  if (!rel) return null;
  if (Array.isArray(rel)) return rel[0]?.name ?? null;
  return rel.name ?? null;
};

export const isWebSchemaMissing = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  return (
    /^(PGRST202|PGRST204|PGRST205|42703|42883|42P01)$/.test(code) ||
    /schema cache|column .* does not exist|relation .* does not exist/i.test(message)
  );
};

export const WEB_PRODUCTS_SELECT = [
  "id, internal_code, internal_name, public_name, public_description, web_image_path,",
  "base_sale_price, web_price_ars, is_active, publish_on_web, allow_online_sale,",
  "web_status, is_featured, web_stock_display_mode, inventory_tracking,",
  "product_categories!products_category_organization_fk(name), brands!products_brand_organization_fk(name),",
  "product_media!product_media_product_fk(storage_path, is_primary, is_active, variant_id),",
  "product_variants!product_variants_product_fk(id, code, name, final_price_ars, web_price_ars, is_active),",
  "stock_balances!stock_balances_product_fk(variant_id, location_id, quantity_on_hand, quantity_reserved)",
].join(" ");

export const WEB_PRODUCTS_PAGE_SIZE = 50;

type ListWebPublicationOptions = {
  offset?: number;
  search?: string;
  signal?: AbortSignal;
};

export const listWebPublicationState = async (
  { offset = 0, search = "", signal }: ListWebPublicationOptions = {},
): Promise<WebPublicationState> => {
  if (!supabase) throw new Error("Supabase no configurado.");

  let productsQuery = supabase.from("products")
    .select(WEB_PRODUCTS_SELECT)
    .eq("item_kind", "product")
    .eq("is_active", true)
    .order("is_featured", { ascending: false })
    .order("internal_name", { ascending: true })
    .order("id", { ascending: true });

  const term = search.trim().slice(0, 120);
  if (term) {
    const pattern = JSON.stringify(`%${term.replace(/[\\%_]/g, "\\$&")}%`);
    productsQuery = productsQuery.or(
      ["internal_name", "public_name", "internal_code"].map((column) => `${column}.ilike.${pattern}`).join(","),
    );
  }

  if (signal) productsQuery = productsQuery.abortSignal(signal);
  const [productsRes, locationsRes, settingsRes] = await Promise.all([
    productsQuery.range(offset, offset + WEB_PRODUCTS_PAGE_SIZE),
    supabase
      .from("locations")
      .select("id, branch_id, code, name, allows_sale, contributes_to_web_stock, is_active")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("web_publication_settings")
      .select("default_stock_display_mode, updated_at, integration_location_id")
      .maybeSingle(),
  ]);

  if (productsRes.error) throw productsRes.error;
  if (locationsRes.error) throw locationsRes.error;
  if (settingsRes.error && !isWebSchemaMissing(settingsRes.error)) {
    throw settingsRes.error;
  }

  const locations: WebLocationStockConfig[] = (locationsRes.data ?? []).map((loc) => ({
    id: loc.id,
    branch_id: loc.branch_id,
    code: loc.code,
    name: loc.name,
    allows_sale: Boolean(loc.allows_sale),
    contributes_to_web_stock: Boolean(loc.contributes_to_web_stock),
    is_online_integration: loc.id === settingsRes.data?.integration_location_id,
    is_active: Boolean(loc.is_active),
  }));

  const sellableLocationIds = new Set(
    locations.filter((loc) => loc.is_active && loc.allows_sale).map((loc) => loc.id),
  );
  const webLocationIds = new Set(
    locations.filter((loc) => loc.is_active && loc.contributes_to_web_stock).map((loc) => loc.id),
  );

  const rawRows = (productsRes.data ?? []) as unknown as RawProductRow[];
  const products: WebCatalogProduct[] = rawRows.slice(0, WEB_PRODUCTS_PAGE_SIZE).map((row) => {
    const balances = row.stock_balances ?? [];
    const computeStock = (allowedLocations: Set<string>, variantId?: string): number =>
      balances.reduce((acc, bal) => {
        if (!allowedLocations.has(bal.location_id)) return acc;
        if (variantId !== undefined && bal.variant_id !== variantId) return acc;
        const available = Math.max(0, Number(bal.quantity_on_hand ?? 0) - Number(bal.quantity_reserved ?? 0));
        return acc + available;
      }, 0);

    const activePrimaryMedia = (row.product_media ?? []).find(
      (media) => media.is_active && media.is_primary && media.variant_id === null,
    );
    const primaryImagePath = activePrimaryMedia?.storage_path ?? row.web_image_path ?? null;

    const basePrice = Number(row.base_sale_price ?? 0);
    const webPrice = row.web_price_ars === null ? null : Number(row.web_price_ars);

    const variants: WebCatalogVariant[] = (row.product_variants ?? [])
      .filter((variant) => variant.is_active)
      .map((variant) => ({
        id: variant.id,
        code: variant.code,
        name: variant.name,
        final_price_ars: variant.final_price_ars === null ? null : Number(variant.final_price_ars),
        web_price_ars: variant.web_price_ars === null ? null : Number(variant.web_price_ars),
        is_active: variant.is_active,
        local_stock: computeStock(sellableLocationIds, variant.id),
        web_stock: computeStock(webLocationIds, variant.id),
      }));

    return {
      id: row.id,
      internal_code: row.internal_code,
      internal_name: row.internal_name,
      public_name: row.public_name,
      public_description: row.public_description,
      web_image_path: row.web_image_path,
      primary_image_url: resolveWebImagePreviewUrl(primaryImagePath),
      base_sale_price: basePrice,
      web_price_ars: webPrice,
      effective_web_price: webPrice ?? basePrice,
      is_active: row.is_active,
      publish_on_web: row.publish_on_web,
      allow_online_sale: row.allow_online_sale,
      web_status: row.web_status,
      is_featured: Boolean(row.is_featured),
      is_purchasable: row.inventory_tracking === "quantity",
      web_stock_display_mode: parseNullableStockMode(row.web_stock_display_mode),
      category_name: firstRelationName(row.product_categories),
      brand_name: firstRelationName(row.brands),
      local_stock: computeStock(sellableLocationIds),
      web_stock: computeStock(webLocationIds),
      variants,
    };
  });

  return {
    products,
    locations,
    defaultStockDisplayMode: parseStockMode(settingsRes.data?.default_stock_display_mode),
    settingsUpdatedAt: settingsRes.data?.updated_at ?? null,
    nextOffset: rawRows.length > WEB_PRODUCTS_PAGE_SIZE ? offset + WEB_PRODUCTS_PAGE_SIZE : undefined,
  };
};

export const listWebSettingsSummary = async (): Promise<WebSettingsSummary> => {
  const state = await listWebPublicationState();
  const activeProducts = state.products.filter((item) => item.is_active);
  let offset = state.nextOffset;
  while (offset !== undefined) {
    const page = await listWebPublicationState({ offset });
    activeProducts.push(...page.products);
    offset = page.nextOffset;
  }
  return {
    publishedCount: activeProducts.filter((item) => item.web_status === "published").length,
    totalActiveCount: activeProducts.length,
    featuredCount: activeProducts.filter((item) => item.is_featured).length,
    customPriceCount: activeProducts.filter(
      (item) => item.web_price_ars !== null || item.variants.some((v) => v.web_price_ars !== null),
    ).length,
    customStockModeCount: activeProducts.filter((item) => item.web_stock_display_mode !== null).length,
    webLocationsCount: state.locations.filter((loc) => loc.contributes_to_web_stock).length,
    defaultStockDisplayMode: state.defaultStockDisplayMode,
  };
};

export const getWebPublishChecklist = async (productId: string): Promise<WebPublishChecklist> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { data, error } = await supabase.rpc("get_catalog_publish_checklist", {
    p_product_id: productId,
  });
  if (error) throw error;
  return data as unknown as WebPublishChecklist;
};

export const publishWebProduct = async (productId: string): Promise<void> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { error } = await supabase.rpc("publish_catalog_product", {
    p_product_id: productId,
  });
  if (error) throw error;
};

export const unpublishWebProduct = async (productId: string): Promise<void> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { error } = await supabase.rpc("unpublish_catalog_product", {
    p_product_id: productId,
  });
  if (error) throw error;
};

export const updateWebCatalogItem = async (input: {
  productId: string;
  publicName: string;
  publicDescription: string;
  webImagePath: string;
  isFeatured: boolean;
}): Promise<void> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { error } = await supabase.rpc("update_web_catalog_item", {
    p_product_id: input.productId,
    p_public_name: input.publicName.trim() || null,
    p_public_description: input.publicDescription.trim() || null,
    p_web_image_path: input.webImagePath.trim() || null,
    p_is_featured: input.isFeatured,
  });
  if (error) throw error;
};

export const setProductWebFeatured = async (
  productId: string,
  isFeatured: boolean,
): Promise<void> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { error } = await supabase.rpc("set_product_web_featured", {
    p_product_id: productId,
    p_is_featured: isFeatured,
  });
  if (error) throw error;
};

export const uploadWebProductImage = async (file: File): Promise<string> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const extension = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "webp";
  const path = `erp/web-${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage.from("product_images").upload(path, file, {
    upsert: false,
    contentType: file.type || undefined,
  });
  if (error) throw error;
  const { data } = supabase.storage.from("product_images").getPublicUrl(path);
  return data.publicUrl || path;
};

export const setWebPrice = async (
  productId: string,
  variantId: string | null,
  webPriceArs: number | null,
): Promise<void> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { error } = await supabase.rpc("set_web_price", {
    p_product_id: productId,
    p_variant_id: variantId,
    p_web_price_ars: webPriceArs,
  });
  if (error) throw error;
};

export const applyBulkWebPriceAdjustment = async (
  productIds: string[],
  mode: "percent_over_local" | "clear_override",
  percent: number | null,
): Promise<number> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { data, error } = await supabase.rpc("apply_bulk_web_price_adjustment", {
    p_product_ids: productIds,
    p_mode: mode,
    p_percent: percent,
  });
  if (error) throw error;
  return Number(data ?? 0);
};

export const setWebStockDisplayDefault = async (mode: StockDisplayMode): Promise<void> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { error } = await supabase.rpc("set_web_stock_display_default", {
    p_mode: mode,
  });
  if (error) throw error;
};

export const setProductWebStockDisplayMode = async (
  productId: string,
  mode: StockDisplayMode | null,
): Promise<void> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { error } = await supabase.rpc("set_product_web_stock_display_mode", {
    p_product_id: productId,
    p_mode: mode,
  });
  if (error) throw error;
};

export const setLocationWebStockContribution = async (
  locationId: string,
  contributes: boolean,
): Promise<void> => {
  if (!supabase) throw new Error("Supabase no configurado.");
  const { error } = await supabase.rpc("set_location_web_stock_contribution", {
    p_location_id: locationId,
    p_contributes: contributes,
  });
  if (error) throw error;
};
