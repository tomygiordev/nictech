import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migrations = join(process.cwd(), "supabase", "migrations");
const sql = readFileSync(join(migrations, "20261128170400_erp_web_checkout_reservations.sql"), "utf8").replace(/\r\n/g, "\n");
const functionBody = (name: string) => {
  const start = sql.indexOf(`create or replace function ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf("\n$$;", start));
};

describe("migración de reservas del checkout web", () => {
  it("crea la tabla con RLS, sin políticas ni permisos para la API", () => {
    expect(sql).toContain("create table erp.web_checkout_reservations (");
    expect(sql).toContain("alter table erp.web_checkout_reservations enable row level security;");
    expect(sql).toContain("revoke all on erp.web_checkout_reservations from public, anon, authenticated, service_role;");
    expect(sql).not.toMatch(/create policy[^;]*web_checkout_reservations/i);
    expect(sql).not.toMatch(/grant [^;]*on erp\.web_checkout_reservations/i);
  });

  it("todas las funciones son security definer con search_path fijo y sin acceso público", () => {
    const names = [
      "erp.web_checkout_stock_shortage", "erp.reserve_web_checkout_stock", "erp.release_web_checkout_reservation",
      "erp.consume_web_checkout_reservation", "erp.release_web_checkout_reservation_on_order_close",
      "erp.check_web_payment_preconditions", "erp.process_mercadopago_payment",
    ];
    for (const name of names) {
      const body = functionBody(name);
      expect(body, name).toContain("security definer");
      expect(body, name).toContain("set search_path = pg_catalog, erp, pg_temp");
      const escaped = name.split(".").join(String.raw`\.`);
      expect(sql, name).toMatch(new RegExp(String.raw`revoke all on function ${escaped}\([^)]*\)\s+from public, anon, authenticated, service_role;`));
    }
    const granted = [...sql.matchAll(/grant execute on function (erp\.\w+)\(/g)].map((match) => match[1]).sort();
    expect(granted).toEqual([
      "erp.check_web_payment_preconditions", "erp.process_mercadopago_payment", "erp.release_web_checkout_reservation",
      "erp.reserve_web_checkout_stock", "erp.web_checkout_stock_shortage",
    ]);
    expect(sql).not.toMatch(/grant execute on function erp\.consume_web_checkout_reservation/);
  });

  it("reserva con un advisory lock por producto, en orden, y no escribe nada si falta stock", () => {
    const reserve = functionBody("erp.reserve_web_checkout_stock");
    expect(reserve).toContain("auth.role() is distinct from 'service_role'");
    expect(reserve).toContain("order by 1");
    expect(reserve).toContain("pg_advisory_xact_lock(hashtextextended('erp.web_reservation:'");
    expect(reserve.indexOf("pg_advisory_xact_lock(")).toBeLessThan(reserve.indexOf("erp.web_checkout_stock_shortage("));
    expect(reserve.indexOf("erp.web_checkout_stock_shortage(")).toBeLessThan(reserve.indexOf("insert into erp.web_checkout_reservations"));
    expect(reserve).toContain("return jsonb_build_object('reserved', false) || v_shortage;");
    expect(reserve).toContain("p_expires_at <= now()");
    const shortage = functionBody("erp.web_checkout_stock_shortage");
    expect(shortage).toContain("b.quantity_on_hand - b.quantity_reserved");
    expect(shortage).toContain("r.status = 'active' and r.expires_at > now()");
  });

  it("las precondiciones descuentan reservas ajenas activas y excluyen la del propio checkout", () => {
    const body = functionBody("erp.check_web_payment_preconditions");
    expect(body).toContain("p_checkout uuid default null, p_ignore_reservations boolean default false");
    expect(body).toContain("case when coalesce(p_ignore_reservations, false) then 0 else coalesce((");
    expect(body).toContain("from erp.web_checkout_reservations r");
    expect(body).toContain("r.status = 'active' and r.expires_at > now()");
    expect(body).toContain("r.storefront_order_id is distinct from p_checkout");
    expect(body).toContain("erp.reset_web_publication_status(p_org)");
    expect(sql).toContain("drop function if exists erp.check_web_payment_preconditions(uuid, uuid, uuid, uuid, uuid, jsonb);");
    expect(sql).toContain("revoke all on function erp.check_web_payment_preconditions(uuid, uuid, uuid, uuid, uuid, jsonb, uuid, boolean)");
    expect(sql).toContain("grant execute on function erp.check_web_payment_preconditions(uuid, uuid, uuid, uuid, uuid, jsonb, uuid, boolean) to service_role;");
  });

  it("el cobro aprobado consume la reserva en la misma función, antes de las precondiciones y del asiento", () => {
    const body = functionBody("erp.process_mercadopago_payment");
    const consume = body.indexOf("erp.consume_web_checkout_reservation(");
    expect(consume).toBeGreaterThan(body.indexOf("record_cancelled_storefront_payment"));
    expect(consume).toBeLessThan(body.indexOf("erp.check_web_payment_preconditions("));
    // El cobro ya ocurrió: solo importa el stock físico, no las reservas de otros pedidos.
    expect(body).toContain("p_storefront_order_id, true\n  ) then");
    expect(body.indexOf("erp.check_web_payment_preconditions(")).toBeLessThan(body.indexOf("return erp.process_mercadopago_payment_before_reset_guard("));
    expect(body).toContain("if lower(btrim(p_status)) = 'approved' then");
    expect(functionBody("erp.consume_web_checkout_reservation")).toContain("r.status = 'active' and r.expires_at > now()");
  });

  it("purga filas inactivas viejas con límite y las FKs en cascada no bloquean la baja del maestro", () => {
    const reserve = functionBody("erp.reserve_web_checkout_stock");
    expect(reserve).toContain("delete from erp.web_checkout_reservations d");
    expect(reserve).toContain("r.updated_at < now() - interval '7 days'");
    expect(reserve).toContain("(r.status <> 'active' or r.expires_at <= now())");
    expect(reserve).toContain("limit 200");
    expect(reserve.indexOf("delete from erp.web_checkout_reservations")).toBeLessThan(reserve.indexOf("insert into erp.web_checkout_reservations"));
    for (const fk of ["location_fk", "product_fk", "variant_fk"]) {
      expect(sql).toMatch(new RegExp(String.raw`web_checkout_reservations_${fk} foreign key[^;]*?on delete cascade,`));
    }
    expect(sql).toMatch(/organization_id uuid not null references erp\.organizations\(id\) on delete restrict/);
  });

  it("los pedidos cancelados o rechazados liberan lo reservado", () => {
    const trigger = functionBody("erp.release_web_checkout_reservation_on_order_close");
    expect(trigger).toContain("new.status::text = 'cancelled'");
    expect(trigger).not.toContain("'rejected'");
    expect(sql).toContain("after update of status on public.orders");
    expect(sql).toContain("if to_regclass('public.orders') is not null then");
  });
});
