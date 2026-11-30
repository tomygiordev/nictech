import { describe, expect, it, vi } from "vitest";
import { calculateInstallmentSurcharge, listPaymentPlans, savePaymentPlan } from "./installmentPlans";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("../../lib/supabase", () => ({ supabase: { rpc } }));
describe("recargo de cuotas", () => {
  it("redondea a centavos sin error binario", () => {
    expect(calculateInstallmentSurcharge(100.005, 10)).toBe(10);
    expect(calculateInstallmentSurcharge(10.05, 10)).toBe(1.01);
    expect(calculateInstallmentSurcharge(0.05, 10)).toBe(0.01);
  });
});

it("lista y guarda los planes mediante las RPC de cuotas", async () => {
  rpc.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({ data: "id", error: null });
  expect(await listPaymentPlans()).toEqual([]);
  await savePaymentPlan("method", 3, 10, false);
  expect(rpc).toHaveBeenNthCalledWith(1, "list_payment_methods_with_plans", {});
  expect(rpc).toHaveBeenNthCalledWith(2, "save_payment_method_installment_plan", {
    p_payment_method_id: "method", p_installment_count: 3, p_surcharge_percent: 10, p_is_active: false,
  });
});
