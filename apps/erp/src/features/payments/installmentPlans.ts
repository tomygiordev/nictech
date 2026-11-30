import { z } from "zod";
import { supabase } from "../../lib/supabase";
import { toArbitraryScaledBigInt } from "../pos/pricing";

export const installmentPlanSchema = z.object({
  id: z.string().uuid(), installment_count: z.number().int().min(1).max(60),
  surcharge_percent: z.number().finite().min(0).max(500), label: z.string().nullable(), is_active: z.boolean(),
});
export const paymentMethodPlansSchema = z.object({
  id: z.string().uuid(), code: z.string(), name: z.string(), settlement_kind: z.string(),
  installment_plans: z.array(installmentPlanSchema),
});
export type InstallmentPlan = z.infer<typeof installmentPlanSchema>;
export type PaymentMethodPlans = z.infer<typeof paymentMethodPlansSchema>;
export async function listPaymentPlans(): Promise<PaymentMethodPlans[]> {
  const { data, error } = await supabase.rpc("list_payment_methods_with_plans", {});
  if (error) throw error;
  return z.array(paymentMethodPlansSchema).parse(data);
}
export async function savePaymentPlan(methodId: string, count: number, surcharge: number, active: boolean): Promise<void> {
  const { error } = await supabase.rpc("save_payment_method_installment_plan", {
    p_payment_method_id: methodId, p_installment_count: count, p_surcharge_percent: surcharge, p_is_active: active,
  });
  if (error) throw error;
}
export function calculateInstallmentSurcharge(base: number, percentage: number): number {
  const amount = toArbitraryScaledBigInt(base).scaled;
  const rate = toArbitraryScaledBigInt(percentage).scaled;
  if (amount < 0n || rate < 0n) throw new Error("Los importes no pueden ser negativos.");
  const divisor = 100000000n;
  return Number((amount * rate + divisor / 2n) / divisor) / 100;
}
