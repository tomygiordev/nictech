import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pathFromRoot = "supabase/migrations";
const migrations = existsSync(pathFromRoot) ? resolve(pathFromRoot) : resolve("../../", pathFromRoot);
const resetName = "20261128170200_erp_setup_and_reset.sql";
const readMigration = (name: string) => readFileSync(resolve(migrations, name), "utf8");
const reset = readMigration(resetName);
const list = (label: "delete" | "keep") => [...reset.matchAll(new RegExp(`^-- reset:${label} (.+)$`, "gm"))]
  .flatMap((match) => match[1].split(/[\s,]+/)).filter(Boolean);

describe("cobertura del reset de datos", () => {
  it("clasifica exactamente una vez cada tabla declarada en las migraciones ERP", () => {
    const tables = new Set(readdirSync(migrations).filter((name) => name.endsWith(".sql")).flatMap((name) =>
      [...readMigration(name).matchAll(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?erp\."?([a-z_][a-z_0-9]*)"?/gi)]
        .map((match) => match[1].toLowerCase()),
    ));
    const classified = [...list("delete"), ...list("keep")];
    expect(tables.size).toBeGreaterThan(100);
    expect(new Set(classified).size).toBe(classified.length);
    expect(classified.sort()).toEqual([...tables].sort());
  });

  it("borra hasta el límite exacto de la lista y siempre con filtro de organización", () => {
    const body = reset.split("create or replace function erp.reset_organization_operational_data(")[1];
    const deletes = [...body.matchAll(/\bdelete from erp\.(\w+)\b([^\n]*)/gi)];
    const operations = deletes.filter((entry) => entry[1] !== "data_reset_authorizations");
    expect(operations.map((entry) => entry[1])).toEqual(list("delete"));
    expect(operations.every((entry) => /^ where organization_id = \$1'/.test(entry[2]))).toBe(true);
    expect(deletes.find((entry) => entry[1] === "data_reset_authorizations")?.[2])
      .toContain("where txid = txid_current() and organization_id = v_org");
    expect(list("keep")).toEqual(expect.arrayContaining([
      "audit_events", "organizations", "branches", "profiles", "roles", "profile_roles", "profile_permission_overrides",
      "role_permissions", "permissions", "system_settings", "payment_methods", "payment_method_installment_plans",
      "web_publication_settings", "product_categories", "product_types", "brands", "product_models", "product_type_attributes",
      "locations", "exchange_rate_snapshots", "external_payment_tombstones", "data_reset_challenges", "reset_web_products",
    ]));
  });

  it("valida mantenimiento y consume el challenge antes del inicio de auditoría", () => {
    const body = reset.split("create or replace function erp.reset_organization_operational_data(")[1];
    const before = body.slice(0, body.indexOf("'reset.started'"));
    for (const check of ["erp.storefront_catalog_sync", "erp.storefront_stock_capture", "erp.cash_closures", "public.orders",
      "consumed_at is null", "issued_session_id <> v_session", "extensions.digest(p_challenge_token", "pg_advisory_xact_lock"]) {
      expect(before).toContain(check);
    }
    expect(body).not.toMatch(/\block table\b/i);
    expect(before).not.toContain("v_amr");
    expect(body.indexOf("insert into erp.external_payment_tombstones")).toBeLessThan(body.indexOf("execute v_plan"));
    expect(body).toContain("'publication_paused', true");
  });

  it("activa la proyección de catálogo sin habilitar el puente inverso", () => {
    const projection = reset.split("create or replace function erp.ensure_storefront_projection(")[1].split("$$;")[0];
    const resume = reset.split("create or replace function erp.resume_reset_web_publication(")[1].split("$$;")[0];
    const hardening = readMigration("20261128170300_erp_web_and_roles_hardening.sql");
    expect(projection).toContain("storefront_projection_enabled = true");
    expect(projection).toContain("perform erp.project_catalog_sheet(p_org, v_product)");
    expect(projection).not.toContain("storefront_catalog_sync");
    expect(resume).toContain("perform erp.ensure_storefront_projection(v_org)");
    expect(resume).toContain("b.organization_id = v_org and b.location_id = v_location");
    expect(resume).toContain("b.quantity_on_hand - b.quantity_reserved >= 1");
    expect(resume).toContain("d.is_purchasable and p.inventory_tracking = 'quantity'");
    expect(resume).toContain("w.price > 0");
    expect(resume).toContain("v.variant_id = b.variant_id and v.product_id = p.id and v.price > 0");
    expect(resume).toContain("Cargá stock en el depósito de la tienda online (%) antes de reactivar");
    expect(hardening).toContain("coalesce(w.storefront_projection_enabled, false)");
  });

  it("solo deja pasar pendientes con preferencia registrada y vencida, sin evidencia de pago", () => {
    const start = reset.indexOf("with candidates as (");
    const preflight = reset.slice(start, reset.indexOf("'reset.started'", start));
    expect(preflight).toContain("o.status::text <> 'pending'");
    expect(preflight).not.toContain("o.created_at");
    expect(preflight).toContain("o.mercadopago_preference_expires_at > statement_timestamp()");
    expect(preflight).toContain("nullif(btrim(o.payment_id), '') is not null");
    expect(preflight).toContain("nullif(btrim(o.mercadopago_preference_id), '') is null");
    expect(preflight).toContain("not erp.reset_has_storefront_payment_evidence(v_org, o.id)");
    expect(preflight).toContain("array_agg(id order by id) filter (where can_ignore)");
    expect(reset).toContain("'expired_pending_orders', v_expired_pending");
  });

  it("reserva la cancelación al owner y concilia un aprobado cancelado antes de intentar el asiento", () => {
    const cancel = reset.split("create or replace function erp.cancel_reset_pending_storefront_order(")[1].split("$$;")[0];
    const payment = reset.split("create or replace function erp.process_mercadopago_payment(")[1].split("$$;")[0];
    expect(cancel).toContain("erp.is_system_data_reset_owner");
    expect(cancel).toContain("p_confirmed is distinct from true");
    expect(cancel).toContain("for update");
    expect(cancel).toContain("erp.reset_has_storefront_payment_evidence");
    expect(cancel).toContain("storefront.pending_order_cancelled");
    expect(payment.indexOf("for update")).toBeLessThan(payment.indexOf("erp.record_cancelled_storefront_payment"));
    expect(payment.indexOf("erp.record_cancelled_storefront_payment"))
      .toBeLessThan(payment.indexOf("return erp.process_mercadopago_payment_before_reset_guard"));
    expect(reset).toContain("storefront.cancelled_payment_requires_reconciliation");
  });

  it("proyecta UUIDs públicos por identidad o nombre exacto, incluidos los modelos dentro de la marca mapeada", () => {
    const web = readMigration("20261128170100_erp_web_publication.sql");
    const sheet = web.split("create or replace function erp.project_catalog_sheet(")[1].split("$$;")[0];
    expect(sheet).toContain("join public.categories w on w.id = c.id or w.name = c.name");
    expect(sheet).toContain("join public.brands w on w.id = b.id or w.name = b.name");
    expect(sheet).toContain("join public.models w on w.brand_id = v_model_brand and (w.id = m.id or w.name = m.name)");
    expect(sheet).toContain("on conflict do nothing;");
    expect(sheet).toContain("category_id = v_category");
    expect(sheet).toContain("brand_id = v_brand");
    expect(sheet).toContain("model_id = v_model");
  });
});
