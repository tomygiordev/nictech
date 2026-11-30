import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql160300 = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261128160300_erp_sale_partial_deliveries.sql"),
  "utf8",
);

const incomeStatementBody = sql160300.split("create or replace function erp.report_income_statement(")[1];

type StatementInputs = {
  v_sales: number;
  v_goods_cost: number | null;
  v_repair_income: number;
  v_parts_cost: number | null;
  v_labor_cost: number;
  v_shipping_income: number;
  v_shipping_cost: number;
  v_expenses: number;
};

function evaluateSqlStatement(inputs: StatementInputs) {
  const vars: Record<string, number | null> = { ...inputs };
  const marginMatch = incomeStatementBody.match(/v_margin\s*:=\s*([^;]+);/);
  const resultMatch = incomeStatementBody.match(/v_result\s*:=\s*([^;]+);/);
  if (!marginMatch || !resultMatch) throw new Error("Falta la expresión SQL de estado de resultados en 160300");

  const evalLinear = (expr: string): number | null => {
    let total = 0;
    for (const [, sign, name] of expr.matchAll(/([+-]?)\s*(v_\w+)/g)) {
      const val = vars[name];
      if (val === undefined) throw new Error(`Variable SQL desconocida: ${name}`);
      if (val === null) return null;
      total += sign === "-" ? -val : val;
    }
    return total;
  };

  vars.v_margin = evalLinear(marginMatch[1]);
  vars.v_result = evalLinear(resultMatch[1]);
  return { margin: vars.v_margin, result: vars.v_result };
}

describe("cálculo SQL vigente del estado de resultados (160300)", () => {
  it("calcula margen bruto y resultado neto integrando ventas, taller, envíos y gastos", () => {
    expect(
      evaluateSqlStatement({
        v_sales: 1000,
        v_goods_cost: 600,
        v_repair_income: 200,
        v_parts_cost: 50,
        v_labor_cost: 25,
        v_shipping_income: 30,
        v_shipping_cost: 20,
        v_expenses: 50,
      }),
    ).toEqual({ margin: 400, result: 485 });
  });

  it("propaga null cuando el costo de mercadería o repuestos es desconocido", () => {
    expect(
      evaluateSqlStatement({
        v_sales: 1000,
        v_goods_cost: null,
        v_repair_income: 200,
        v_parts_cost: 50,
        v_labor_cost: 25,
        v_shipping_income: 30,
        v_shipping_cost: 20,
        v_expenses: 50,
      }),
    ).toEqual({ margin: null, result: null });

    expect(
      evaluateSqlStatement({
        v_sales: 1000,
        v_goods_cost: 600,
        v_repair_income: 200,
        v_parts_cost: null,
        v_labor_cost: 25,
        v_shipping_income: 30,
        v_shipping_cost: 20,
        v_expenses: 50,
      }),
    ).toEqual({ margin: 400, result: null });
  });

  it("netea gastos manuales revertidos en v_expenses (C1)", () => {
    type CashRow = {
      id: string;
      kind: "payment" | "contribution" | "withdrawal" | "expense" | "refund";
      amount: number;
      currency_code: string;
      supplier_payment_id: string | null;
      reversal_of_movement_id: string | null;
    };
    const movements: CashRow[] = [
      { id: "m1", kind: "expense", amount: -500000, currency_code: "ARS", supplier_payment_id: null, reversal_of_movement_id: null },
      { id: "m2", kind: "contribution", amount: 500000, currency_code: "ARS", supplier_payment_id: null, reversal_of_movement_id: "m1" },
      { id: "m3", kind: "expense", amount: -50000, currency_code: "ARS", supplier_payment_id: null, reversal_of_movement_id: null },
      { id: "m4", kind: "withdrawal", amount: -80000, currency_code: "ARS", supplier_payment_id: "sp1", reversal_of_movement_id: null },
    ];
    const byId = new Map(movements.map((m) => [m.id, m]));
    const included = movements.filter((m) => {
      const orig = m.reversal_of_movement_id ? byId.get(m.reversal_of_movement_id) : undefined;
      return (
        (m.reversal_of_movement_id === null && m.kind === "expense" && m.supplier_payment_id === null)
        || (orig?.kind === "expense" && orig.supplier_payment_id === null)
      );
    });
    const expenses = -included.reduce((acc, m) => acc + m.amount, 0);
    expect(expenses).toBe(50000);
    expect(incomeStatementBody).toContain("orig.id = m.reversal_of_movement_id");
    expect(incomeStatementBody).toContain("orig.kind = 'expense' and orig.supplier_payment_id is null");
  });
});
