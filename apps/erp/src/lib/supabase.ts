import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "../types/supabase";
import { resolveSupabaseConfig } from "./supabaseConfig";

type ErpTables = Database["erp"]["Tables"];
type ErpFunctions = Database["erp"]["Functions"];

// Keep RPC nullability and structured JSON contracts outside the generated file.
export type CatalogSheetPayload = {
  id?: string;
  internal_name?: string;
  public_name?: string | null;
  public_description?: string | null;
  internal_description?: string | null;
  category_id?: string;
  brand_id?: string;
  model_id?: string | null;
  sheet_template?: "celular" | "accesorio" | "funda" | "generic";
  product_type_id?: string;
  type_attributes?: Record<string, string | number | boolean>;
  direct_cost?: number;
  cost_components?: Array<{ concept: string; amount: number }>;
  barcode?: string | null;
  supplier_code?: string | null;
  secondary_code?: string | null;
  preferred_supplier_id?: string | null;
  base_sale_price?: number;
  tax_rate_percent?: number;
  tags?: string[];
  condition?: "nuevo" | "usado" | "reacondicionado" | null;
  capacity?: string | null;
  compatible_model_ids?: string[];
  variants?: Array<{
    id?: string | null; code: string; name: string; barcode?: string | null;
    color_id?: string | null; is_active?: boolean;
    final_price_mode?: "inherit" | "own"; final_price_ars?: number | null;
  }>;
  media?: Array<{
    id?: string; variant_id?: string | null; variant_code?: string;
    storage_path: string; sort_order: number; is_primary?: boolean; alt_text?: string | null;
  }>;
  initial_stock?: Array<{
    variant_code?: string;
    variant_id?: string;
    quantity: number;
    location_id: string;
    unit_cost: number;
  }>;
};
export type CatalogMediaRow = {
  id: string; organization_id: string; product_id: string; variant_id: string | null;
  storage_path: string; sort_order: number; is_primary: boolean; alt_text: string | null;
  is_active: boolean; created_at: string; updated_at: string; created_by: string | null; updated_by: string | null;
};
export type CatalogPriceGridRow = {
  product_id: string;
  internal_code: string;
  name: string;
  type_id: string | null;
  type_name: string | null;
  category_id: string | null;
  category_name: string | null;
  brand_id: string | null;
  brand_name: string | null;
  price: number;
  cost: number | null;
  tax_rate_percent: number;
  web_status: "draft" | "published" | "paused" | null;
  web_price?: number | null;
  variants: Array<{ id: string; code: string; name: string; price: number; web_price?: number | null }>;
};
export type CatalogPriceGridResult = {
  total: number;
  can_view_cost: boolean;
  rows: CatalogPriceGridRow[];
};
export type CatalogColorRow = {
  id: string; organization_id: string; name: string; hex: string | null; is_active: boolean;
  created_at: string; updated_at: string; created_by: string | null; updated_by: string | null;
};

export type ErpDatabase = Omit<Database, "erp"> & {
  erp: Omit<Database["erp"], "Tables" | "Functions" | "Views"> & {
    Tables: Omit<
      ErpTables,
      | "product_variants"
      | "products"
      | "product_categories"
      | "repair_orders"
      | "repair_statuses"
      | "suppliers"
      | "payments"
    > & {
      suppliers: {
        Row: ErpTables["suppliers"]["Row"] & {
          tax_condition: string | null;
          contact_name: string | null;
          category: string | null;
        };
        Insert: ErpTables["suppliers"]["Insert"] & {
          tax_condition?: string | null;
          contact_name?: string | null;
          category?: string | null;
        };
        Update: ErpTables["suppliers"]["Update"] & {
          tax_condition?: string | null;
          contact_name?: string | null;
          category?: string | null;
        };
        Relationships: ErpTables["suppliers"]["Relationships"];
      };
      payments: {
        Row: ErpTables["payments"]["Row"] & {
          installment_count: number;
          surcharge_percent: number;
          surcharge_amount: number;
        };
        Insert: ErpTables["payments"]["Insert"] & {
          installment_count?: number;
          surcharge_percent?: number;
          surcharge_amount?: number;
        };
        Update: ErpTables["payments"]["Update"] & {
          installment_count?: number;
          surcharge_percent?: number;
          surcharge_amount?: number;
        };
        Relationships: ErpTables["payments"]["Relationships"];
      };
      payment_method_installment_plans: {
        Row: {
          id: string;
          organization_id: string;
          payment_method_id: string;
          installment_count: number;
          surcharge_percent: number;
          label: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
          created_by: string | null;
          updated_by: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      sale_shipping_records: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          sale_id: string;
          charged_amount_ars: number;
          notes: string | null;
          created_at: string;
          created_by: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      commercial_quotes: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          quote_code: string;
          customer_id: string | null;
          customer_name: string;
          customer_phone: string | null;
          currency_code: string;
          valid_until: string;
          subtotal_amount: number;
          tax_amount: number;
          total_amount: number;
          notes: string | null;
          idempotency_key: string;
          request_hash: string;
          created_at: string;
          created_by: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      commercial_quote_lines: {
        Row: {
          id: string;
          organization_id: string;
          quote_id: string;
          line_number: number;
          kind: "product" | "service" | "free_concept";
          product_id: string | null;
          variant_id: string | null;
          description: string;
          quantity: number;
          unit_price: number;
          tax_rate_percent: number;
          tax_amount: number;
          line_total: number;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      commercial_quote_events: {
        Row: {
          id: string;
          event_sequence: number;
          organization_id: string;
          branch_id: string;
          quote_id: string;
          status: "draft" | "sent" | "approved" | "rejected";
          notes: string | null;
          occurred_at: string;
          actor_id: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      repair_orders: {
        Row: ErpTables["repair_orders"]["Row"] & { public_tracking_code: string };
        Insert: ErpTables["repair_orders"]["Insert"] & { public_tracking_code?: never };
        Update: ErpTables["repair_orders"]["Update"] & { public_tracking_code?: never };
        Relationships: ErpTables["repair_orders"]["Relationships"];
      };
      repair_statuses: {
        Row: ErpTables["repair_statuses"]["Row"] & { public_stage: string | null };
        Insert: ErpTables["repair_statuses"]["Insert"] & { public_stage?: string | null };
        Update: ErpTables["repair_statuses"]["Update"] & { public_stage?: string | null };
        Relationships: ErpTables["repair_statuses"]["Relationships"];
      };
      repair_notes: {
        Row: { id: string; organization_id: string; branch_id: string; repair_order_id: string; content: string; is_public: boolean; created_at: string; created_by: string | null };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      product_categories: {
        Row: ErpTables["product_categories"]["Row"] & { code_prefix: string };
        Insert: ErpTables["product_categories"]["Insert"] & { code_prefix?: string };
        Update: ErpTables["product_categories"]["Update"] & { code_prefix?: string };
        Relationships: ErpTables["product_categories"]["Relationships"];
      };
      colors: {
        Row: CatalogColorRow;
        Insert: Partial<CatalogColorRow> & Pick<CatalogColorRow, "organization_id" | "name">;
        Update: Partial<CatalogColorRow>;
        Relationships: [];
      };
      catalog_code_counters: {
        Row: { organization_id: string; prefix: string; last_value: number };
        Insert: { organization_id: string; prefix: string; last_value?: number };
        Update: { organization_id?: string; prefix?: string; last_value?: number };
        Relationships: [];
      };
      product_compatible_models: {
        Row: { id: string; organization_id: string; product_id: string; model_id: string; created_at: string; created_by: string | null; is_active: boolean };
        Insert: { id?: string; organization_id: string; product_id: string; model_id: string; created_at?: string; created_by?: string | null; is_active?: boolean };
        Update: { id?: string; organization_id?: string; product_id?: string; model_id?: string; created_at?: string; created_by?: string | null; is_active?: boolean };
        Relationships: [];
      };
      product_type_attributes: {
        Row: { id: string; organization_id: string; product_type_id: string; key: string; label: string;
          kind: "text" | "number" | "select" | "boolean"; options: string[]; required: boolean; position: number; is_active: boolean };
        Insert: never; Update: never; Relationships: [];
      };
      product_cost_components: {
        Row: { id: string; product_id: string; concept: string; amount: number; currency: string; is_active: boolean };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      product_media: {
        Row: CatalogMediaRow;
        Insert: Partial<CatalogMediaRow> & Pick<CatalogMediaRow, "organization_id" | "product_id" | "storage_path" | "sort_order">;
        Update: Partial<CatalogMediaRow>;
        Relationships: [];
      };
      web_publication_settings: {
        Row: {
          organization_id: string;
          default_stock_display_mode: "exact" | "availability" | "hidden";
          integration_location_id: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      products: {
        Row: ErpTables["products"]["Row"] & {
          type_attributes: Json;
          supplier_code: string | null;
          secondary_code: string | null;
          preferred_supplier_id: string | null;
          tags: string[];
          condition: "nuevo" | "usado" | "reacondicionado" | null;
          capacity: string | null;
          sheet_template: "celular" | "accesorio" | "funda" | "generic";
          web_status: "draft" | "published" | "paused";
          media_initialized: boolean;
          sheet_fields_initialized: boolean;
          is_featured: boolean;
          web_price_ars: number | null;
          web_stock_display_mode: "exact" | "availability" | "hidden" | null;
        };
        Insert: ErpTables["products"]["Insert"] & {
          tags?: string[];
          condition?: "nuevo" | "usado" | "reacondicionado" | null;
          capacity?: string | null;
          sheet_template?: "celular" | "accesorio" | "funda";
          is_featured?: boolean;
          web_price_ars?: number | null;
          web_stock_display_mode?: "exact" | "availability" | "hidden" | null;
        };
        Update: ErpTables["products"]["Update"] & {
          tags?: string[];
          condition?: "nuevo" | "usado" | "reacondicionado" | null;
          capacity?: string | null;
          sheet_template?: "celular" | "accesorio" | "funda";
          is_featured?: boolean;
          web_price_ars?: number | null;
          web_stock_display_mode?: "exact" | "availability" | "hidden" | null;
        };
        Relationships: ErpTables["products"]["Relationships"];
      };
      product_variants: {
        Row: ErpTables["product_variants"]["Row"] & {
          final_price_ars: number | null;
          color_id: string | null;
          web_price_ars: number | null;
        };
        Insert: ErpTables["product_variants"]["Insert"] & {
          final_price_ars?: number | null;
          color_id?: string | null;
          web_price_ars?: number | null;
        };
        Update: ErpTables["product_variants"]["Update"] & {
          final_price_ars?: number | null;
          color_id?: string | null;
          web_price_ars?: number | null;
        };
        Relationships: ErpTables["product_variants"]["Relationships"];
      };
    };
    Views: Omit<Database["erp"]["Views"], "repair_orders_overview"> & {
      repair_orders_overview: { Row: Database["erp"]["Views"]["repair_orders_overview"]["Row"] & { public_tracking_code: string | null; status_public_stage: string | null }; Relationships: Database["erp"]["Views"]["repair_orders_overview"]["Relationships"] };
      active_catalog_products: {
        Row: Pick<
          ErpDatabase["erp"]["Tables"]["products"]["Row"],
          | "id" | "organization_id" | "product_type_id" | "item_kind" | "category_id" | "brand_id" | "model_id" | "unit_id"
          | "internal_code" | "normalized_internal_code" | "internal_name" | "public_name" | "internal_description"
          | "public_description" | "inventory_tracking" | "service_price_mode" | "base_sale_price" | "tax_rate_percent"
          | "warranty_days" | "minimum_stock" | "admission_date" | "can_sell" | "can_use_as_repair_part" | "publish_on_web"
          | "allow_online_sale" | "zero_stock_behavior" | "internal_image_path" | "web_image_path" | "is_active"
          | "created_at" | "updated_at" | "created_by" | "updated_by" | "tags" | "condition" | "capacity"
          | "sheet_template" | "web_status" | "media_initialized" | "sheet_fields_initialized"
        >;
        Relationships: [];
      };
      active_catalog_variants: { Row: ErpDatabase["erp"]["Tables"]["product_variants"]["Row"]; Relationships: [] };
      active_stock_balances: { Row: ErpTables["stock_balances"]["Row"]; Relationships: [] };
    };
    Functions: Omit<
      ErpFunctions,
      "record_repair_payment" | "intake_trade_in_direct" | "record_trade_in_refurbishment"
      | "save_catalog_product_sheet" | "set_product_compatible_models" | "manage_product_variants"
    > & {
      post_physical_count: {
        Args: {
          p_product_id: string;
          p_variant_id: string | null;
          p_location_id: string;
          p_expected: number;
          p_counted: number;
          p_unit_cost: number;
          p_operation_key: string;
        };
        Returns: string;
      };
      list_stock_balances: {
        Args: { p_include_inactive?: boolean };
        Returns: Array<{
          balance_id: string;
          product_id: string;
          variant_id: string | null;
          location_id: string;
          branch_id: string;
          location_name: string;
          location_code: string;
          internal_code: string;
          internal_name: string;
          supplier_code: string | null;
          secondary_code: string | null;
          item_kind: string;
          inventory_tracking: string;
          product_is_active: boolean;
          product_type_id: string;
          product_type_name: string;
          variant_name: string | null;
          variant_code: string | null;
          barcodes: string[];
          quantity_on_hand: number;
          quantity_reserved: number;
          updated_at: string;
        }>;
      };
      list_stock_locations: {
        Args: Record<string, never>;
        Returns: Array<{
          id: string;
          branch_id: string;
          code: string;
          name: string;
          allows_sale: boolean;
          is_active: boolean;
        }>;
      };
      list_purchase_catalog_products: {
        Args: Record<string, never>;
        Returns: Array<{
          id: string;
          internal_code: string;
          internal_name: string;
          supplier_code: string | null;
          secondary_code: string | null;
          preferred_supplier_id: string | null;
          base_sale_price: number;
          direct_cost: number | null;
          inventory_tracking: string;
          barcodes: string[];
          variants: Json;
        }>;
      };
      create_and_receive_purchase: {
        Args: {
          target_branch_id: string;
          target_supplier_id: string;
          target_location_id: string;
          order_currency: string;
          target_exchange_snapshot_id: string;
          operation_key: string;
          operation_reason: string;
          lines: Json;
          shipping_amount_base?: number;
          shipping_allocation_mode?: "by_unit" | "by_value";
          shipping_payable_to_supplier?: boolean;
          create_payable?: boolean;
        };
        Returns: Json;
      };
      list_payment_methods_with_plans: {
        Args: Record<string, never>;
        Returns: Json;
      };
      save_payment_method_installment_plan: {
        Args: {
          p_payment_method_id: string;
          p_installment_count: number;
          p_surcharge_percent: number;
          p_label?: string | null;
          p_is_active?: boolean;
        };
        Returns: string;
      };
      list_commercial_sales_payment_methods: {
        Args: Record<string, never>;
        Returns: Json;
      };
      list_commercial_sales: {
        Args: {
          p_date_from?: string | null;
          p_date_to?: string | null;
          p_origin?: "mostrador" | "web" | "reparacion" | null;
          p_payment_method_id?: string | null;
          p_search?: string | null;
          p_page?: number;
          p_page_size?: number;
        };
        Returns: Json;
      };
      get_commercial_sale_detail: {
        Args: {
          p_record_type: "sale" | "repair";
          p_record_id: string;
        };
        Returns: Json;
      };
      list_commercial_quotes_page: {
        Args: { p_page_size: number; p_cursor_created_at?: string | null; p_cursor_id?: string | null };
        Returns: Json;
      };
      list_commercial_quote_options: {
        Args: Record<string, never>;
        Returns: Json;
      };
      create_commercial_quote: {
        Args: {
          target_branch_id: string;
          target_customer_id: string | null;
          customer_name: string;
          customer_phone: string | null;
          quote_currency: string;
          valid_until: string;
          notes: string | null;
          lines: Json;
          operation_key: string;
        };
        Returns: string;
      };
      record_commercial_quote_decision: {
        Args: {
          target_quote_id: string;
          decision: "approved" | "rejected";
          decision_notes: string | null;
          operation_key: string;
        };
        Returns: string;
      };
      list_stock_count_catalog: {
        Args: { p_search?: string | null; p_type_id?: string | null };
        Returns: Array<{
          product_id: string;
          variant_id: string | null;
          internal_code: string;
          internal_name: string;
          supplier_code: string | null;
          secondary_code: string | null;
          inventory_tracking: string;
          product_type_id: string;
          product_type_name: string;
          variant_name: string | null;
          variant_code: string | null;
          barcodes: string[];
        }>;
      };
      save_catalog_type: {
        Args: {
          p_id: string | null;
          p_name: string;
          p_template: string;
          p_attributes: Json;
          p_operation_key?: string | null;
        };
        Returns: string;
      };
      deactivate_catalog_type: {
        Args: { p_id: string };
        Returns: { success: boolean; active_products: number };
      };
      save_catalog_master: {
        Args: {
          p_kind: string;
          p_id: string | null;
          p_name: string;
          p_brand_id: string | null;
          p_operation_key?: string | null;
        };
        Returns: string;
      };
      deactivate_catalog_master: {
        Args: { p_kind: string; p_id: string };
        Returns: { success: boolean; active_products: number };
      };
      list_catalog_suppliers: {
        Args: Record<string, never>;
        Returns: Array<{ id: string; display_name: string; is_active: boolean }>;
      };
      search_catalog_identifier_products: {
        Args: { p_search: string };
        Returns: Array<{ product_id: string }>;
      };
      get_catalog_sheet_cost: {
        Args: { p_product_id: string };
        Returns: { direct_cost: number; effective_cost: number };
      };
      product_has_sales: {
        Args: { product_id: string };
        Returns: boolean;
      };
      set_products_active: {
        Args: { product_ids: string[]; active: boolean; operation_reason: string };
        Returns: Array<{ product_id: string; success: boolean; message: string }>;
      };
      quote_pos_catalog_prices: { Args: { p_product_ids: string[] }; Returns: Json };
      search_repairs_by_document: { Args: { p_document: string }; Returns: Array<{ repair_order_id: string }> };
      add_repair_note: { Args: { p_repair_order_id: string; p_content: string; p_is_public: boolean }; Returns: string };
      save_catalog_product_sheet: {
        Args: { payload: CatalogSheetPayload; p_expected_updated_at?: string | null };
        Returns: { product: ErpDatabase["erp"]["Tables"]["products"]["Row"]; variants: ErpDatabase["erp"]["Tables"]["product_variants"]["Row"][]; media: CatalogMediaRow[] };
      };
      get_catalog_publish_checklist: {
        Args: { p_product_id: string }; Returns: { product_id: string; ready: boolean; missing: string[] };
      };
      publish_catalog_product: { Args: { p_product_id: string }; Returns: { product_id: string; web_status: "published" } };
      unpublish_catalog_product: { Args: { p_product_id: string }; Returns: { product_id: string; web_status: "draft" | "published" | "paused" } };
      recode_catalog_product: { Args: { p_product_id: string; p_new_code: string }; Returns: { product_id: string; old_code: string; internal_code: string } };
      save_catalog_color: { Args: { p_name: string; p_hex?: string | null; p_color_id?: string | null; p_is_active?: boolean }; Returns: CatalogColorRow };
      record_repair_payment: Omit<ErpFunctions["record_repair_payment"], "Args"> & {
        Args: Omit<ErpFunctions["record_repair_payment"]["Args"], "target_cash_session_id"> & {
          target_cash_session_id: string | null;
        };
      };
      intake_trade_in_direct: Omit<ErpFunctions["intake_trade_in_direct"], "Args"> & {
        Args: Omit<ErpFunctions["intake_trade_in_direct"]["Args"], "target_variant_id"> & {
          target_variant_id: string | null;
        };
      };
      record_trade_in_refurbishment: Omit<
        ErpFunctions["record_trade_in_refurbishment"],
        "Args"
      > & {
        Args: Omit<
          ErpFunctions["record_trade_in_refurbishment"]["Args"],
          "target_repair_order_id"
        > & {
          target_repair_order_id: string | null;
        };
      };
      set_product_compatible_models: {
        Args: {
          p_product_id: string;
          p_model_ids: string[];
          p_expected_updated_at?: string | null;
        };
        Returns: {
          product_id: string;
          compatible_model_ids: string[];
        };
      };
      get_product_compatible_models: {
        Args: {
          p_product_id: string;
        };
        Returns: Array<{
          id: string;
          model_id: string;
          model_code: string;
          model_name: string;
          brand_id: string | null;
          brand_name: string | null;
        }>;
      };
      manage_product_variants: {
        Args: {
          p_product_id: string;
          p_variants: Array<{
            id?: string | null;
            name: string;
            code: string;
            barcode?: string | null;
            is_active?: boolean;
            final_price_mode?: "inherit" | "own";
            final_price_ars?: number | null;
          }>;
          p_expected_updated_at?: string | null;
        };
        Returns: {
          product_id: string;
          variants: Array<{
            id: string;
            code: string;
            name: string;
            is_active: boolean;
            barcode: string | null;
            final_price_ars?: number | null;
            effective_price_ars?: number;
            is_override?: boolean;
          }>;
        };
      };
      resolve_catalog_effective_price: {
        Args: {
          p_product_id: string;
          p_variant_id?: string | null;
        };
        Returns: {
          product_id: string;
          variant_id: string | null;
          currency_code: string;
          final_price_ars: number;
          tax_rate_percent: number;
          price_source: "parent_base" | "parent_inherited" | "variant_override";
          is_override: boolean;
        };
      };
      get_catalog_product_variants: {
        Args: {
          p_product_id: string;
          p_include_inactive?: boolean;
        };
        Returns: Array<{
          id: string;
          code: string;
          name: string;
          attributes: Record<string, unknown>;
          price_delta: number;
          final_price_ars: number | null;
          effective_price_ars: number;
          is_override: boolean;
          is_active: boolean;
          barcode: string | null;
          sku: string | null;
        }>;
      };
      update_web_catalog_item: {
        Args: {
          p_product_id: string;
          p_public_name: string | null;
          p_public_description: string | null;
          p_web_image_path: string | null;
          p_is_featured: boolean;
        };
        Returns: {
          product_id: string;
          public_name: string | null;
          public_description: string | null;
          web_image_path: string | null;
          is_featured: boolean;
          web_status: "draft" | "published" | "paused";
        };
      };
      set_product_web_featured: {
        Args: {
          p_product_id: string;
          p_is_featured: boolean;
        };
        Returns: {
          product_id: string;
          is_featured: boolean;
        };
      };
      set_web_price: {
        Args: {
          p_product_id: string;
          p_variant_id?: string | null;
          p_web_price_ars?: number | null;
        };
        Returns: {
          product_id: string;
          variant_id: string | null;
          web_price_ars: number | null;
          effective_web_price_ars: number;
        };
      };
      apply_bulk_web_price_adjustment: {
        Args: {
          p_product_ids: string[];
          p_mode: "percent_over_local" | "clear_override";
          p_percent?: number | null;
        };
        Returns: number;
      };
      list_catalog_price_grid: {
        Args: {
          p_search?: string | null;
          p_type_id?: string | null;
          p_category_id?: string | null;
          p_brand_id?: string | null;
          p_limit?: number;
          p_offset?: number;
        };
        Returns: CatalogPriceGridResult;
      };
      apply_catalog_price_changes: {
        Args: {
          p_changes: Array<{
            product_id: string;
            variant_id?: string | null;
            new_price: number;
            expected_price?: number | null;
          }>;
          p_reason?: string | null;
        };
        Returns: { updated: number; unchanged: number };
      };
      set_web_stock_display_default: {
        Args: {
          p_mode: "exact" | "availability" | "hidden";
        };
        Returns: {
          organization_id: string;
          default_stock_display_mode: "exact" | "availability" | "hidden";
        };
      };
      set_product_web_stock_display_mode: {
        Args: {
          p_product_id: string;
          p_mode?: "exact" | "availability" | "hidden" | null;
        };
        Returns: {
          product_id: string;
          web_stock_display_mode: "exact" | "availability" | "hidden" | null;
          effective_stock_display_mode: "exact" | "availability" | "hidden";
        };
      };
      set_location_web_stock_contribution: {
        Args: {
          p_location_id: string;
          p_contributes: boolean;
        };
        Returns: {
          location_id: string;
          contributes_to_web_stock: boolean;
        };
      };
      import_setup_row: {
        Args: { p_organization_id: string; p_kind: "clientes" | "productos"; p_operation_key: string; p_payload: Json };
        Returns: boolean;
      };
      reset_organization_operational_data: {
        Args: { p_confirmation_phrase: string; p_operation_reason: string; p_challenge_token: string };
        Returns: { counts: Record<string, number>; publication_paused: boolean; expired_pending_orders: string[] };
      };
      issue_data_reset_challenge: { Args: Record<string, never>; Returns: string };
      get_reset_web_publication_paused: { Args: Record<string, never>; Returns: boolean };
      resume_reset_web_publication: { Args: Record<string, never>; Returns: undefined };
      list_reset_pending_storefront_orders: { Args: Record<string, never>; Returns: { id: string; created_at: string }[] };
      cancel_reset_pending_storefront_order: { Args: { p_order: string; p_confirmed: boolean }; Returns: undefined };
      list_payment_methods_settings: {
        Args: Record<string, never>;
        Returns: {
          id: string; name: string; code: string; settlement_kind: string; is_active: boolean; is_online_integration: boolean;
        }[];
      };
      create_payment_method_setting: { Args: { p_code: string; p_name: string; p_kind: string }; Returns: string };
      set_payment_method_setting_active: { Args: { p_id: string; p_active: boolean }; Returns: undefined };
    };
  };
};

export const configResult = resolveSupabaseConfig({
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
  VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
});

export const supabaseConfigError: string | null = configResult.ok ? null : configResult.message;

const unavailableClient = (): SupabaseClient<ErpDatabase, "erp"> =>
  createClient<ErpDatabase, "erp">("http://127.0.0.1:54321", "missing-supabase-configuration", {
    db: { schema: "erp" },
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: () =>
        Promise.reject(
          new Error(
            supabaseConfigError ??
              "Configuración de Supabase incompleta. Configure VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY.",
          ),
        ),
    },
  });

export const supabase: SupabaseClient<ErpDatabase, "erp"> = configResult.ok
  ? createClient(configResult.config.url, configResult.config.publishableKey, {
      db: { schema: "erp" },
      auth: { persistSession: true, autoRefreshToken: true, storage: localStorage },
    })
  : unavailableClient();

