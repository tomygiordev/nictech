import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readMigration = (file: string) =>
  readFileSync(resolve(process.cwd(), "supabase/migrations", file), "utf8");

const sql160000 = readMigration("20261128160000_erp_reports.sql");
const sql160100 = readMigration("20261128160100_erp_reports_finance.sql");
const sql160200 = readMigration("20261128160200_erp_reports_customers_workshop.sql");
const sql160300 = readMigration("20261128160300_erp_sale_partial_deliveries.sql");

const extractFunction = (sql: string, name: string): string => {
  const marker = `create or replace function erp.${name}(`;
  const parts = sql.split(marker);
  if (parts.length < 2) throw new Error(`Función erp.${name} no encontrada`);
  return parts[1].split(/end;?\s*\$\$;/)[0];
};

describe("contratos SQL de las migraciones de Etapa 6", () => {
  it("I4: fija search_path = pg_catalog, erp, pg_temp en todas las funciones de 160000–160300", () => {
    for (const [name, sql] of [
      ["160000", sql160000],
      ["160100", sql160100],
      ["160200", sql160200],
      ["160300", sql160300],
    ] as const) {
      expect(sql, `${name} no debe usar public en search_path`).not.toContain("search_path = erp, public");
      const headers = [...sql.matchAll(/create or replace function erp\.(\w+)\([\s\S]*?as \$\$/g)];
      expect(headers.length).toBeGreaterThan(0);
      for (const match of headers) {
        expect(match[0], `${name} erp.${match[1]}`).toContain("set search_path = pg_catalog, erp, pg_temp");
      }
    }
  });

  it("C2: report_stock valoriza serial/imei con inventory_units y elimina el N+1 de precios", () => {
    const fn = extractFunction(sql160000, "report_stock");
    expect(fn).toContain("from erp.inventory_units u");
    expect(fn).toContain("join erp.locations l on l.id = u.current_location_id");
    expect(fn).toContain("p.inventory_tracking in ('serial', 'imei')");
    expect(fn).toContain("coalesce(pv.final_price_ars, p.base_sale_price, 0)");
    expect(fn).not.toContain("resolve_catalog_effective_price_internal");
  });

  it("I3: report_sales excluye medios de pago de cobros revertidos", () => {
    const fn = extractFunction(sql160000, "report_sales");
    expect(fn).toContain("rev.reversal_of_payment_id = pay.id");
    expect(fn).toContain("and not exists");
  });

  it("C3: report_collections usa cuotas originales, netea cantidad de cobros y redondea surcharge", () => {
    const fn = extractFunction(sql160000, "report_collections");
    expect(fn).toContain("coalesce(original.installment_count, pay.installment_count) as installments");
    expect(fn).toContain("group by pm.name, coalesce(original.installment_count, pay.installment_count)");
    expect(fn).toContain("sum(case when pay.reversal_of_payment_id is null then 1 else -1 end) as collections");
    expect(fn).toMatch(/sum\(round\([\s\S]*?,\s*2\s*\)\) as surcharge/);
  });

  it("C1 y M2: cash_flow netea reversas, supplier_payments descuenta pagos revertidos e income_statement netea gastos revertidos", () => {
    const cashFlow = extractFunction(sql160100, "report_cash_flow");
    expect(cashFlow).toContain("left join erp.cash_movements orig");
    expect(cashFlow).toContain("orig.kind = 'expense'");
    expect(cashFlow).toContain("orig.kind = 'withdrawal'");
    expect(cashFlow).toContain("orig.kind = 'contribution'");

    const supplierPayments = extractFunction(sql160100, "report_supplier_payments");
    expect(supplierPayments).toContain("select p.supplier_id, -p.amount_base, -1");

    const incomeStatement = extractFunction(sql160300, "report_income_statement");
    expect(incomeStatement).toContain("left join erp.cash_movements orig");
    expect(incomeStatement).toContain("orig.kind = 'expense' and orig.supplier_payment_id is null");
    expect(incomeStatement).toContain("l.description = 'Costo de envío'");
    expect(incomeStatement).toContain("m.currency_code <> v_base");
  });

  it("I1: permite p_branch_id = null a roles por sucursal en los 15 informes y en report_birthdays", () => {
    const checks: [string, string][] = [
      [sql160000, "report_stock"],
      [sql160000, "report_sales"],
      [sql160000, "report_product_ranking"],
      [sql160000, "report_collections"],
      [sql160100, "report_cash"],
      [sql160100, "report_purchases"],
      [sql160100, "report_supplier_payments"],
      [sql160100, "report_cash_flow"],
      [sql160100, "report_profitability"],
      [sql160100, "report_monthly_comparison"],
      [sql160200, "report_shipping"],
      [sql160200, "report_birthdays"],
      [sql160200, "report_quotes"],
      [sql160200, "report_workshop"],
      [sql160300, "report_income_statement"],
    ];
    for (const [sql, name] of checks) {
      const fn = extractFunction(sql, name);
      expect(fn, `erp.${name}`).toContain("from erp.branches b");
      expect(fn, `erp.${name}`).toContain("b.is_active");
    }
    const birthdays = extractFunction(sql160200, "report_birthdays");
    expect(birthdays).not.toContain("erp.has_permission('reports.view', p_branch_id)");
    expect(birthdays).toContain("erp.has_permission('reports.view', b.id)");

    const stock = extractFunction(sql160000, "report_stock");
    expect(stock).toContain("bool_and(erp.has_permission('costs.view', ab.id))");
    const ranking = extractFunction(sql160000, "report_product_ranking");
    expect(ranking).toContain("bool_and(erp.has_permission('costs.view', b.id))");
  });

  it("M1 y M4: excluye versiones reemplazadas en report_quotes, valida birth_date en tabla y evita duplicados en report_birthdays", () => {
    const shipping = extractFunction(sql160200, "report_shipping");
    expect(shipping).toContain("sum(ship.internal_cost_ars)");
    expect(shipping).not.toContain("get_commercial_sale_detail");
    for (const permission of ["reports.view", "sales.view", "costs.view"]) {
      expect(shipping).toContain(`erp.has_permission('${permission}', ship.branch_id)`);
    }

    const quotes = extractFunction(sql160200, "report_quotes");
    expect(quotes).toContain("nq.supersedes_quote_id = q.id and nq.issued_at is not null");

    expect(sql160200).toContain("customers_birth_date_valid");
    expect(sql160200).toContain("check (birth_date is null or (isfinite(birth_date) and birth_date <= current_date))");

    const birthdays = extractFunction(sql160200, "report_birthdays");
    expect(birthdays).toContain("p_to - p_from > 365");
    expect(birthdays).toContain("select distinct on (c.id)");
    expect(birthdays).toContain("extract(day from c.birth_date) = 29");
    expect(birthdays).toContain("extract(day from d.day) = 28");
    expect(birthdays).toContain("extract(month from d.day + 1) = 3");
  });
});
