import { createClient } from "@supabase/supabase-js";
import { neutralizeCsvFormula } from "../../lib/csv";
import { configResult, supabase, type ErpDatabase } from "../../lib/supabase";
import { serializeCsv, type CsvCell } from "../reports/utils";

export type ResetDataResult = {
  counts: Record<string, number>;
  publication_paused: boolean;
  expired_pending_orders: string[];
};

export async function listResetPendingStorefrontOrders() {
  const { data, error } = await supabase.rpc("list_reset_pending_storefront_orders", {});
  if (error) throw new Error(error.message);
  return data;
}

export async function cancelResetPendingStorefrontOrder(id: string): Promise<void> {
  const { error } = await supabase.rpc("cancel_reset_pending_storefront_order", { p_order: id, p_confirmed: true });
  if (error) throw new Error(error.message);
}

export async function resetOperationalData(
  user: { id: string; email: string },
  password: string,
  phrase: string,
  reason: string,
): Promise<ResetDataResult> {
  if (!configResult.ok) throw new Error(configResult.message);
  // reauthenticate() sends an OTP for password changes; it does not verify a password.
  const verifier = createClient<ErpDatabase, "erp">(configResult.config.url, configResult.config.publishableKey, {
    db: { schema: "erp" },
    auth: {
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
      storageKey: "nictech-erp-reset-verifier",
    },
  });
  const { data, error } = await verifier.auth.signInWithPassword({ email: user.email, password });
  if (error || !data.session) throw new Error("No se pudo verificar la contraseña. No se borraron datos.");
  let token: string;
  try {
    if (data.user?.id !== user.id) {
      throw new Error("La sesión cambió. Volvé a iniciar el borrado.");
    }
    const challenge = await verifier.rpc("issue_data_reset_challenge", {});
    if (challenge.error || !/^[0-9a-f]{64}$/.test(challenge.data ?? "")) {
      throw new Error(challenge.error?.message ?? "No se pudo autorizar el borrado. Volvé a verificar la contraseña.");
    }
    token = challenge.data;
  } finally {
    await verifier.auth.signOut({ scope: "local" }).catch(() => undefined);
  }
  const active = await supabase.auth.getSession();
  if (active.error || active.data.session?.user.id !== user.id) {
    throw new Error("La sesión cambió. Volvé a iniciar el borrado.");
  }
  const result = await supabase.rpc("reset_organization_operational_data", {
    p_confirmation_phrase: phrase, p_operation_reason: reason, p_challenge_token: token,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export async function getResetWebPublicationPaused(): Promise<boolean> {
  const { data, error } = await supabase.rpc("get_reset_web_publication_paused", {});
  if (error) throw new Error(error.message);
  return data;
}

export async function resumeResetWebPublication(): Promise<void> {
  const { error } = await supabase.rpc("resume_reset_web_publication", {});
  if (error) throw new Error(error.message);
}

const pageSize = 500;
async function readAll<T extends { id: string }>(
  query: (after: string) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const { data, error } = await query(after);
    if (error) throw new Error(error.message);
    if (!data?.length) return rows;
    rows.push(...data);
    after = data[data.length - 1].id;
  }
}

export async function downloadOperationalBackup(organizationId: string): Promise<void> {
  const [customers, products, stock, sales, repairs] = await Promise.all([
    readAll((after) => supabase.from("customers").select("id,display_name,email,phone")
      .eq("organization_id", organizationId).gt("id", after).order("id").limit(pageSize)),
    readAll((after) => supabase.from("products").select("id,internal_name,internal_code,base_sale_price")
      .eq("organization_id", organizationId).gt("id", after).order("id").limit(pageSize)),
    readAll((after) => supabase.from("stock_balances").select("id,product_id,quantity_on_hand,quantity_reserved")
      .eq("organization_id", organizationId).gt("id", after).order("id").limit(pageSize)),
    readAll((after) => supabase.from("sales").select("id,branch_id,customer_id,confirmed_at,total_amount,currency_code")
      .eq("organization_id", organizationId).gt("id", after).order("id").limit(pageSize)),
    readAll((after) => supabase.from("repair_orders").select("id,branch_id,customer_id,order_code,reported_fault,opened_at")
      .eq("organization_id", organizationId).gt("id", after).order("id").limit(pageSize)),
  ]);
  const balances = new Map<string, { stock: number; reserved: number }>();
  for (const row of stock) {
    const balance = balances.get(row.product_id) ?? { stock: 0, reserved: 0 };
    balance.stock += Number(row.quantity_on_hand);
    balance.reserved += Number(row.quantity_reserved);
    balances.set(row.product_id, balance);
  }
  const headers = [
    "registro", "id", "sucursal_id", "cliente_id", "codigo", "nombre", "email", "telefono",
    "fecha", "importe", "moneda", "stock", "reservado", "falla_reportada",
  ];
  const rows: CsvCell[][] = [
    ...customers.map((c) => ["cliente", c.id, null, null, null, c.display_name, c.email, c.phone]),
    ...products.map((p) => ["producto", p.id, null, null, p.internal_code, p.internal_name, null, null,
      null, p.base_sale_price, null, balances.get(p.id)?.stock ?? 0, balances.get(p.id)?.reserved ?? 0]),
    ...sales.map((s) => ["venta", s.id, s.branch_id, s.customer_id, null, null, null, null,
      s.confirmed_at, s.total_amount, s.currency_code]),
    ...repairs.map((r) => ["reparación", r.id, r.branch_id, r.customer_id, r.order_code, null, null, null,
      r.opened_at, null, null, null, null, r.reported_fault]),
  ];
  const csv = serializeCsv([headers, ...rows.map((row) => headers.map((_, i) => {
    const cell = row[i];
    return typeof cell === "string" ? neutralizeCsvFormula(cell) : cell;
  }))]);
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `nictech-respaldo-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
