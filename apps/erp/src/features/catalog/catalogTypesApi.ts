import { supabase } from "../../lib/supabase";

export interface TypeAttribute {
  key: string; label: string; kind: "text" | "number" | "select" | "boolean";
  options: string[]; required: boolean; position: number; is_active: boolean;
}
export interface CatalogType {
  id: string; name: string; code?: string; sheet_template: "celular" | "accesorio" | "funda" | "generic";
  product_type_attributes: TypeAttribute[];
}
export async function loadCatalogTypes(): Promise<CatalogType[]> {
  const result = await supabase.from("product_types").select<string, CatalogType>(
    "id,name,code,sheet_template,product_type_attributes(key,label,kind,options,required,position,is_active)",
  ).eq("is_active", true).eq("item_kind", "product").order("name");
  if (result.error) throw result.error;
  return result.data ?? [];
}
