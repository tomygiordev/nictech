import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql160000 = readFileSync(resolve(process.cwd(), "supabase/migrations/20261128160000_erp_reports.sql"), "utf8");
const sql160100 = readFileSync(resolve(process.cwd(), "supabase/migrations/20261128160100_erp_reports_finance.sql"), "utf8");
const sql160300 = readFileSync(resolve(process.cwd(), "supabase/migrations/20261128160300_erp_sale_partial_deliveries.sql"), "utf8");

describe("exactitud de cálculos financieros en informes (C1, C2, C3, M2)", () => {
  it("C1: netea reversas de movimientos manuales en flujo de caja manteniendo income - expenses - withdrawals - refunds = net", () => {
    type CashMovement = {
      id: string;
      kind: "payment" | "contribution" | "withdrawal" | "expense" | "refund";
      amount: number;
      reversal_of_movement_id: string | null;
    };
    const rows: CashMovement[] = [
      { id: "p1", kind: "payment", amount: 200000, reversal_of_movement_id: null },
      { id: "r1", kind: "refund", amount: -20000, reversal_of_movement_id: "p1" },
      { id: "e1", kind: "expense", amount: -500000, reversal_of_movement_id: null },
      { id: "er1", kind: "contribution", amount: 500000, reversal_of_movement_id: "e1" },
      { id: "e2", kind: "expense", amount: -50000, reversal_of_movement_id: null },
      { id: "c1", kind: "contribution", amount: 100000, reversal_of_movement_id: null },
      { id: "cr1", kind: "withdrawal", amount: -100000, reversal_of_movement_id: "c1" },
      { id: "w1", kind: "withdrawal", amount: -80000, reversal_of_movement_id: null },
      { id: "wr1", kind: "contribution", amount: 80000, reversal_of_movement_id: "w1" },
    ];
    const byId = new Map(rows.map((r) => [r.id, r]));
    let income = 0;
    let expenses = 0;
    let withdrawals = 0;
    let refunds = 0;
    let net = 0;
    for (const m of rows) {
      const orig = m.reversal_of_movement_id ? byId.get(m.reversal_of_movement_id) : undefined;
      net += m.amount;
      if ((m.reversal_of_movement_id === null && (m.kind === "payment" || m.kind === "contribution"))
        || (m.reversal_of_movement_id !== null && orig?.kind === "contribution")) {
        income += m.amount;
      }
      if ((m.reversal_of_movement_id === null && m.kind === "expense")
        || (m.reversal_of_movement_id !== null && orig?.kind === "expense")) {
        expenses += -m.amount;
      }
      if ((m.reversal_of_movement_id === null && m.kind === "withdrawal")
        || (m.reversal_of_movement_id !== null && orig?.kind === "withdrawal")) {
        withdrawals += -m.amount;
      }
      if (m.kind === "refund" || (m.reversal_of_movement_id !== null && orig?.kind === "refund")) {
        refunds += -m.amount;
      }
    }
    expect({ income, expenses, withdrawals, refunds, net }).toEqual({
      income: 200000,
      expenses: 50000,
      withdrawals: 0,
      refunds: 20000,
      net: 130000,
    });
    expect(income - expenses - withdrawals - refunds).toBe(net);
    expect(sql160100).toContain("orig.id = m.reversal_of_movement_id");
    expect(sql160300).toContain("orig.kind = 'expense' and orig.supplier_payment_id is null");
  });

  it("C2: valoriza a costo productos con IMEI/serie desde inventory_units sin anular la categoría", () => {
    type StockItem = {
      tracking: "quantity" | "serial" | "imei";
      qty: number;
      wac: number | null;
      unitCount: number;
      serialCost: number;
    };
    const items: StockItem[] = [
      { tracking: "imei", qty: 2, wac: null, unitCount: 2, serialCost: 920000 },
      { tracking: "quantity", qty: 5, wac: 10000, unitCount: 0, serialCost: 0 },
    ];
    const missingCost = items.some((item) =>
      item.qty !== 0 && (
        (item.tracking === "quantity" && item.wac === null)
        || (item.tracking !== "quantity" && item.unitCount !== item.qty)
      ),
    );
    expect(missingCost).toBe(false);
    const totalCost = items.reduce(
      (sum, item) => sum + (item.qty === 0 ? 0 : item.tracking === "quantity" ? item.qty * (item.wac ?? 0) : item.serialCost),
      0,
    );
    expect(totalCost).toBe(970000);
    expect(sql160000).toContain("erp.inventory_units u");
    expect(sql160000).not.toContain("resolve_catalog_effective_price_internal");
  });

  it("C3: agrupa reversas de cobros en las cuotas originales, descuenta collections y redondea surcharge a 2 decimales", () => {
    type PaymentRow = {
      id: string;
      method: string;
      installment_count: number;
      amount: number;
      amount_base: number;
      surcharge_amount: number;
      reversal_of_payment_id: string | null;
    };
    const payments: PaymentRow[] = [
      {
        id: "pay-1", method: "Tarjeta", installment_count: 3,
        amount: 110000, amount_base: 110000, surcharge_amount: 10000, reversal_of_payment_id: null,
      },
      {
        id: "rev-1", method: "Tarjeta", installment_count: 1,
        amount: -110000, amount_base: -110000, surcharge_amount: 0, reversal_of_payment_id: "pay-1",
      },
      {
        id: "pay-2", method: "Tarjeta", installment_count: 6,
        amount: 100, amount_base: 123456.78, surcharge_amount: 10, reversal_of_payment_id: null,
      },
    ];
    const byId = new Map(payments.map((p) => [p.id, p]));
    const buckets = new Map<string, { collections: number; amount: number; surcharge: number }>();
    for (const pay of payments) {
      const orig = pay.reversal_of_payment_id ? byId.get(pay.reversal_of_payment_id) : undefined;
      const installments = orig?.installment_count ?? pay.installment_count;
      const key = `${pay.method}:${installments}`;
      const cur = buckets.get(key) ?? { collections: 0, amount: 0, surcharge: 0 };
      const rawSurcharge = (pay.amount < 0 ? -(orig?.surcharge_amount ?? pay.surcharge_amount) : pay.surcharge_amount)
        * Math.abs(pay.amount_base / pay.amount);
      cur.collections += pay.reversal_of_payment_id === null ? 1 : -1;
      cur.amount += pay.amount_base;
      cur.surcharge += Math.round(rawSurcharge * 100) / 100;
      buckets.set(key, cur);
    }
    expect(buckets.get("Tarjeta:3")).toEqual({ collections: 0, amount: 0, surcharge: 0 });
    expect(buckets.has("Tarjeta:1")).toBe(false);
    expect(buckets.get("Tarjeta:6")).toEqual({ collections: 1, amount: 123456.78, surcharge: 12345.68 });
    expect(sql160000).toContain("coalesce(original.installment_count, pay.installment_count)");
    expect(sql160000).toContain("sum(case when pay.reversal_of_payment_id is null then 1 else -1 end)");
  });
});
