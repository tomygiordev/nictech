import { z } from "zod";
import { supabase } from "../../lib/supabase";

export type ReportId =
  | "stock" | "sales" | "product_ranking" | "collections" | "cash" | "purchases" | "supplier_payments"
  | "birthdays" | "quotes" | "workshop" | "cash_flow" | "profitability" | "monthly_comparison" | "shipping" | "income_statement";
export type ReportFilters = { from: string; to: string; branchId: string | null; categoryId: string | null };
const cell = z.union([z.string(), z.number(), z.null()]);
const reportSchema = z.object({
  kpis: z.record(z.string(), cell),
  rows: z.array(z.record(z.string(), cell)),
  totals: z.record(z.string(), cell),
});
export type ReportData = z.infer<typeof reportSchema>;

export async function fetchReport(id: ReportId, filters: ReportFilters): Promise<ReportData> {
  if (!supabase) throw new Error("El ERP no está configurado para conectarse a Supabase.");
  const { data, error } = await supabase.rpc(`report_${id}`, {
    p_from: filters.from, p_to: filters.to, p_branch_id: filters.branchId, p_category_id: filters.categoryId,
  });
  if (error) throw error;
  return reportSchema.parse(data);
}

export async function listReportOptions(): Promise<{ branches: Option[]; categories: Option[] }> {
  if (!supabase) throw new Error("El ERP no está configurado para conectarse a Supabase.");
  const [branches, categories] = await Promise.all([
    supabase.from("branches").select("id,name").order("name"),
    supabase.from("product_categories").select("id,name").order("name"),
  ]);
  if (branches.error) throw branches.error;
  if (categories.error) throw categories.error;
  return { branches: branches.data ?? [], categories: categories.data ?? [] };
}
export type Option = { id: string; name: string };
