import { supabase } from "../../lib/supabase";

export async function listPaymentMethodSettings() {
  const { data, error } = await supabase.rpc("list_payment_methods_settings", {});
  if (error) throw new Error(error.message);
  return data;
}

export async function createPaymentMethodSetting(values: { code: string; name: string; kind: string }): Promise<void> {
  const { error } = await supabase.rpc("create_payment_method_setting", {
    p_code: values.code, p_name: values.name, p_kind: values.kind,
  });
  if (error) throw new Error(error.code === "23505" ? "Ya existe un medio de pago con ese código." : error.message);
}

export async function setPaymentMethodActive(id: string, active: boolean): Promise<void> {
  const { error } = await supabase.rpc("set_payment_method_setting_active", { p_id: id, p_active: active });
  if (error) throw new Error(error.message);
}
