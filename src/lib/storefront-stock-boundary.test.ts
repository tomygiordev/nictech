import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = join(process.cwd(), "src");
const legacyTables = new Set(["products", "product_variants"]);
const rawColumn = /\bstock\b|\*/;

function* publicSources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== "admin") yield* publicSources(path);
    if (entry.isFile() && /\.tsx?$/.test(path) && !/(?:\.test\.|\.d\.ts$)/.test(path) && path !== join(root, "pages", "Admin.tsx")) {
      yield path;
    }
  }
}

function stringValue(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return stringValue(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = stringValue(node.left);
    const right = stringValue(node.right);
    if (left !== undefined && right !== undefined) return left + right;
  }
}

function tableOf(node: ts.Expression): string | undefined {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
  return node.expression.name.text === "from" ? stringValue(node.arguments[0]) : tableOf(node.expression.expression);
}

describe("privacidad del stock público", () => {
  it("el código público nunca selecciona ni filtra stock crudo de productos o variantes", () => {
    const violations: string[] = [];
    for (const path of publicSources(root)) {
      const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
      function visit(node: ts.Node) {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
          const method = node.expression.name.text;
          const table = tableOf(node.expression.expression);
          const argument = stringValue(node.arguments[0]);
          const embedded = method === "select" && argument &&
            /\b(?:products|product_variants)(?:![\w]+)*\s*\([^)]*(?:\bstock\b|\*)/.test(argument);
          const direct = table && legacyTables.has(table) && (
            method === "select" ? argument === undefined || rawColumn.test(argument) : argument === "stock"
          );
          if (direct || embedded) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
            violations.push(`${relative(root, path)}:${line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
    expect(violations).toEqual([]);
  });

  it("las vistas solo exponen cantidades en exact y mantienen equipos serializados como consulta", () => {
    const migrations = join(process.cwd(), "supabase", "migrations");
    const sql = readFileSync(join(migrations, "20261128170300_erp_web_and_roles_hardening.sql"), "utf8");
    // 170400 redefine las vistas para descontar reservas activas; la definición vigente es la última.
    const reservations = readFileSync(join(migrations, "20261128170400_erp_web_checkout_reservations.sql"), "utf8");
    const [product, variant] = ["product", "variant"].map((kind) =>
      reservations.split(`create or replace view public.storefront_${kind}_display`)[1]?.split(";")[0] ?? "",
    );
    for (const view of [product, variant]) {
      expect(view).toMatch(/case when \w+\.stock_display_mode = 'exact' then stock.units end as display_stock/);
      expect(view).toContain("l.is_active and l.contributes_to_web_stock");
      expect(view).toContain("sum(b.quantity_on_hand - b.quantity_reserved)");
      expect(view).toContain("from erp.web_checkout_reservations r");
      expect(view).toContain("r.status = 'active' and r.expires_at > now()");
      expect(view).toContain("rl.is_active and rl.contributes_to_web_stock");
    }
    expect(reservations).toContain("grant select on public.storefront_product_display, public.storefront_variant_display to anon, authenticated, service_role;");
    expect(reservations).toMatch(/revoke all on public\.storefront_product_display, public\.storefront_variant_display from public, anon, authenticated;/);
    expect(product).toContain("p.inventory_tracking = 'quantity' as is_purchasable");
    expect(variant).toContain("d.is_purchasable");
    const publication = readFileSync(join(migrations, "20261128170100_erp_web_publication.sql"), "utf8");
    expect(publication).toMatch(/inventory_tracking is distinct from 'quantity' then\s+missing := array_append/);
    expect(publication).toMatch(/checklist := erp.get_catalog_publish_checklist\(p_product_id\);\s+if not/);
    // El grant anónimo se arma con las columnas reales de cada tabla, siempre sin el stock crudo.
    expect(sql).toContain("array['products', 'product_variants']");
    expect(sql).toContain("and a.attname <> 'stock'");
    expect(sql).toContain("execute format('revoke select on public.%I from public, anon', v_table);");
    expect(sql).toContain("execute format('revoke select (stock) on public.%I from public, anon', v_table);");
    expect(sql).toContain("execute format('grant select (%s) on public.%I to anon', v_columns, v_table);");
    expect(sql).not.toMatch(/grant select \([^()]*\bstock\b[^()]*\) on public\.(products|product_variants) to anon/);
    expect(legacyTables.size).toBe(2);
  });
});
