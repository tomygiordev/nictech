import { supabase } from "../../lib/supabase";
import { loadCatalogTypes } from "../catalog/catalogTypesApi";
import type { ImportKind, ImportMasters } from "./importCsv";
import type { Json } from "../../types/supabase";

export async function listImportMasters(organizationId: string): Promise<ImportMasters> {
  const [categories, brands, models, types] = await Promise.all([
    supabase.from("product_categories").select("id,code,name").eq("organization_id", organizationId).eq("is_active", true).order("name"),
    supabase.from("brands").select("id,code,name").eq("organization_id", organizationId).eq("is_active", true).order("name"),
    supabase.from("product_models").select("id,brand_id,code,name")
      .eq("organization_id", organizationId).eq("is_active", true).order("name"),
    loadCatalogTypes(),
  ]);
  const error = categories.error || brands.error || models.error;
  if (error) throw new Error(error.message);
  return { categories: categories.data ?? [], brands: brands.data ?? [], models: models.data ?? [], types };
}

export async function importSetupRow(organizationId: string, kind: ImportKind, key: string, payload: Json): Promise<boolean> {
  const { data, error } = await supabase.rpc("import_setup_row", {
    p_organization_id: organizationId, p_kind: kind, p_operation_key: key, p_payload: payload,
  });
  if (error) throw new Error(error.message);
  return data;
}
