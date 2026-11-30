import { expectTypeOf, it } from "vitest";
import type { ErpDatabase } from "./supabase";

type ActiveProduct = ErpDatabase["erp"]["Views"]["active_catalog_products"]["Row"];
type HasKey<K extends PropertyKey> = K extends keyof ActiveProduct ? true : false;
it("mantiene la proyección fija de la vista de catálogo activo", () => {
  expectTypeOf<HasKey<"internal_name">>().toEqualTypeOf<true>();
  expectTypeOf<HasKey<"type_attributes">>().toEqualTypeOf<false>();
  expectTypeOf<HasKey<"supplier_code">>().toEqualTypeOf<false>();
  expectTypeOf<HasKey<"secondary_code">>().toEqualTypeOf<false>();
  expectTypeOf<HasKey<"preferred_supplier_id">>().toEqualTypeOf<false>();
  expectTypeOf<HasKey<"direct_cost">>().toEqualTypeOf<false>();
});
