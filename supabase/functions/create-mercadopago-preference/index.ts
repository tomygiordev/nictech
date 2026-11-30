import { createClient } from "./client.ts";
import {
  aggregateCartItems,
  assertUuid,
  checkoutPriceKey,
  checkoutTotal,
  buildMercadoPagoItems,
  buildOrderItems,
  buildReservationItems,
  confirmedPreferenceExpiry,
  isDefinitivePreferenceRejection,
  parseReservationOutcome,
  parseStockShortage,
  preferenceRequestedUntil,
  preferenceValidity,
  reservationExpiry,
  shortageTitle,
  stockConflictMessage,
  validateCatalogItems,
  type ProductRecord,
  type VariantRecord,
} from "./domain.ts";

const DEFAULT_ORIGINS = [
  "https://nictech.com.ar",
  "https://www.nictech.com.ar",
  "https://nictech.vercel.app",
  "https://www.nictech.vercel.app",
  "http://localhost:8080",
  "http://localhost:5173",
];

interface PayerData {
  name: string;
  email: string;
  phone: string;
  dni: string;
  address: string;
}

interface RequestBody {
  checkout_id?: unknown;
  items?: unknown;
  payer?: unknown;
  origin?: unknown;
  expected_total?: unknown;
}

function getAllowedOrigins(): string[] {
  const configured = Deno.env.get("STOREFRONT_ALLOWED_ORIGINS")
    ?.split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return configured?.length ? configured : DEFAULT_ORIGINS;
}

function getCorsHeaders(req: Request): Record<string, string> {
  const allowedOrigins = getAllowedOrigins();
  const requestOrigin = req.headers.get("origin")?.replace(/\/$/, "") ?? "";
  const allowedOrigin = allowedOrigins.includes(requestOrigin) ? requestOrigin : allowedOrigins[0];
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function jsonResponse(req: Request, body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...getCorsHeaders(req), "Content-Type": "application/json" },
  });
}

function requireEnvironment(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) {
    throw new Error(`${name} no está configurado`);
  }
  return value;
}

function parsePayer(value: unknown): PayerData {
  if (!value || typeof value !== "object") {
    throw new Error("Faltan los datos del comprador");
  }

  const payer = value as Record<string, unknown>;
  const field = (name: keyof PayerData, maxLength: number): string => {
    const raw = payer[name];
    if (typeof raw !== "string" || !raw.trim() || raw.trim().length > maxLength) {
      throw new Error(`Dato de comprador inválido: ${name}`);
    }
    return raw.trim();
  };

  const parsed = {
    name: field("name", 120),
    email: field("email", 254).toLowerCase(),
    phone: field("phone", 40),
    dni: field("dni", 20).replace(/[.\s-]/g, ""),
    address: field("address", 300),
  };

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parsed.email)) {
    throw new Error("Email inválido");
  }
  if (!/^\d{7,11}$/.test(parsed.dni)) {
    throw new Error("DNI o CUIL inválido");
  }

  return parsed;
}

function resolveStorefrontOrigin(req: Request, requestedOrigin: unknown): string {
  const allowedOrigins = getAllowedOrigins();
  const candidate = typeof requestedOrigin === "string"
    ? requestedOrigin.replace(/\/$/, "")
    : req.headers.get("origin")?.replace(/\/$/, "") ?? "";
  return allowedOrigins.includes(candidate) ? candidate : allowedOrigins[0];
}

function resolveNotificationUrl(supabaseUrl: string): string {
  const configured = Deno.env.get("MERCADOPAGO_NOTIFICATION_URL")?.trim();
  const notificationUrl = configured || new URL(
    "/functions/v1/mercadopago-webhook",
    supabaseUrl,
  ).toString();
  const parsed = new URL(notificationUrl);
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(isLocal && parsed.protocol === "http:")) {
    throw new Error("MERCADOPAGO_NOTIFICATION_URL debe usar HTTPS");
  }
  return notificationUrl;
}

async function parseJsonResponse(response: Response): Promise<Record<string, unknown>> {
  const data: unknown = await response.json();
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Mercado Pago devolvió una respuesta inválida");
  }
  return data as Record<string, unknown>;
}

function comparableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(comparableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => (
      `${JSON.stringify(key)}:${comparableJson(record[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: getCorsHeaders(req) });
  }
  if (req.method !== "POST") {
    return jsonResponse(req, { error: "Método no permitido" }, 405);
  }
  if (Deno.env.get("ERP_CHECKOUT_PAUSED") === "true") {
    return jsonResponse(req, { error: "Los pagos están momentáneamente pausados. Intentá nuevamente en unos minutos." }, 503);
  }

  // Reserva tomada y todavía sin preferencia en Mercado Pago: si la creación falla de forma no definitiva se devuelve.
  let releaseOrderId: string | null = null;
  let releaseOrganizationId: string | null = null;
  let supabaseClient: ReturnType<typeof createClient> | null = null;
  try {
    const accessToken = requireEnvironment("MERCADOPAGO_ACCESS_TOKEN");
    const supabaseUrl = requireEnvironment("SUPABASE_URL");
    const supabaseKey = requireEnvironment("SUPABASE_SERVICE_ROLE_KEY");
    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    supabaseClient = supabase;

    const body = await req.json() as RequestBody;
    assertUuid(body.checkout_id, "Identificador de checkout");
    const checkoutId = body.checkout_id;
    const payer = parsePayer(body.payer);
    const requestedItems = aggregateCartItems(body.items);

    const productIds = [...new Set(requestedItems.map((item) => item.product_id))];
    const variantIds = requestedItems
      .map((item) => item.variant_id)
      .filter((variantId): variantId is string => Boolean(variantId));
    const [productsResult, variantsResult, productVariantsResult] = await Promise.all([
      supabase.from("products").select("id, name, image_url").eq("is_active", true).in("id", productIds),
      variantIds.length
        ? supabase.from("product_variants").select("id, product_id, color, image_url").eq("is_active", true).in("id", variantIds)
        : Promise.resolve({ data: [] as VariantRecord[], error: null }),
      supabase.from("product_variants").select("product_id").in("product_id", productIds),
    ]);

    if (productsResult.error || variantsResult.error || productVariantsResult.error) {
      console.error("Catalog validation failed", productsResult.error ?? variantsResult.error ?? productVariantsResult.error);
      throw new Error("No se pudo comprobar el inventario");
    }
    const productsWithVariants = new Set((productVariantsResult.data ?? []).map((variant) => variant.product_id));
    if (requestedItems.some((item) => !item.variant_id && productsWithVariants.has(item.product_id))) {
      throw new Error("Seleccioná una variante para este producto antes de pagar");
    }

    // Never offer a payment that the canonical ERP cannot identify and fulfill.
    const organizationId = requireEnvironment("ERP_ORGANIZATION_ID");
    assertUuid(organizationId, "Organización ERP");
    const { data: erpProducts, error: erpProductsError } = await supabase.schema("erp")
      .from("products").select("id, inventory_tracking")
      .eq("organization_id", organizationId).eq("is_active", true)
      .eq("can_sell", true).eq("publish_on_web", true).eq("allow_online_sale", true)
      .eq("item_kind", "product").in("id", productIds);
    if (erpProductsError || erpProducts?.length !== productIds.length ||
      erpProducts.some((product) => product.inventory_tracking !== "quantity")) {
      throw new Error("El catálogo no está habilitado para cobro online en el ERP. Contactá al local.");
    }
    if (variantIds.length) {
      const { data: erpVariants, error: erpVariantsError } = await supabase.schema("erp")
        .from("product_variants").select("id, product_id")
        .eq("organization_id", organizationId).eq("is_active", true).in("id", variantIds);
      if (erpVariantsError || requestedItems.some((item) => item.variant_id &&
        !erpVariants?.some((variant) => variant.id === item.variant_id && variant.product_id === item.product_id))) {
        throw new Error("La variante no está habilitada para cobro online en el ERP.");
      }
    }
    const preconditions = await supabase.schema("erp").rpc("check_web_payment_preconditions", {
      p_org: organizationId,
      p_branch: Deno.env.get("ERP_BRANCH_ID")?.trim() || null,
      p_location: Deno.env.get("ERP_STOREFRONT_LOCATION_ID")?.trim() || null,
      p_method: Deno.env.get("ERP_MERCADOPAGO_PAYMENT_METHOD_ID")?.trim() || null,
      p_snapshot: Deno.env.get("ERP_STORE_EXCHANGE_SNAPSHOT_ID")?.trim() || null,
      p_items: requestedItems,
      p_checkout: checkoutId,
    });
    if (preconditions.error || preconditions.data !== true) {
      console.error("ERP checkout preconditions failed", preconditions.error);
      // Si el motivo es stock (ya vendido o reservado por otro cliente) se avisa con el producto afectado.
      const diagnosis = await supabase.schema("erp").rpc("web_checkout_stock_shortage", {
        p_org: organizationId,
        p_location: Deno.env.get("ERP_STOREFRONT_LOCATION_ID")?.trim() || null,
        p_items: requestedItems,
        p_exclude_order: checkoutId,
      });
      const shortage = diagnosis.error ? null : parseStockShortage(diagnosis.data);
      if (shortage) {
        const title = shortageTitle(
          shortage,
          (productsResult.data ?? []) as ProductRecord[],
          (variantsResult.data ?? []) as VariantRecord[],
        );
        return jsonResponse(req, { error: stockConflictMessage(title, shortage.available), code: "stock_unavailable" }, 409);
      }
      return jsonResponse(req, { error: "No se puede iniciar el pago. Intentá más tarde o contactá al local." }, 409);
    }
    const resolvedPrices = await Promise.all(requestedItems.map(async (item) => {
      const { data, error } = await supabase.schema("erp").rpc("resolve_catalog_effective_price_internal", {
        p_organization_id: organizationId,
        p_product_id: item.product_id,
        p_variant_id: item.variant_id,
      });
      if (error || !data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("No se pudo obtener el precio vigente. Intentá nuevamente o contactá al local.");
      }
      return [checkoutPriceKey(item.product_id, item.variant_id), (data as Record<string, unknown>).final_price_ars] as const;
    }));
    const validatedItems = validateCatalogItems(
      requestedItems,
      (productsResult.data ?? []) as ProductRecord[],
      (variantsResult.data ?? []) as VariantRecord[],
      new Map(resolvedPrices),
    );
    const total = checkoutTotal(validatedItems);
    if (body.expected_total !== undefined) {
      if (typeof body.expected_total !== "number" || !Number.isFinite(body.expected_total) || body.expected_total < 0 ||
        !Number.isSafeInteger(Math.round(body.expected_total * 100)) ||
        Math.abs(body.expected_total * 100 - Math.round(body.expected_total * 100)) > 0.000001) {
        throw new Error("Total esperado inválido");
      }
      if (Math.round(body.expected_total * 100) !== Math.round(total * 100)) {
        return jsonResponse(req, {
          total,
          items: validatedItems.map(({ product_id, variant_id, unit_price }) => ({ product_id, variant_id, unit_price })),
        }, 409);
      }
    }
    const persistedItems = buildOrderItems(validatedItems);

    let requestedUntil = preferenceRequestedUntil(Date.now());
    let hasPreference = false;
    const { error: insertOrderError } = await supabase.from("orders").insert({
      id: checkoutId,
      status: "pending",
      total,
      items: persistedItems,
      payer,
      stock_decremented: false,
      mercadopago_preference_requested_until: requestedUntil,
      updated_at: new Date().toISOString(),
    });
    if (insertOrderError?.code === "23505") {
      const { data: existingOrder, error: existingOrderError } = await supabase
        .from("orders")
        .select("id, status, total, items, payer, mercadopago_preference_requested_until, mercadopago_preference_id")
        .eq("id", checkoutId)
        .single();
      if (
        existingOrderError ||
        !existingOrder ||
        !Number.isFinite(Number(existingOrder.total)) ||
        Math.round(Number(existingOrder.total) * 100) !== Math.round(total * 100) ||
        comparableJson(existingOrder.items) !== comparableJson(persistedItems) ||
        comparableJson(existingOrder.payer) !== comparableJson(payer)
      ) {
        throw new Error("Este intento de checkout ya fue utilizado");
      }
      if (existingOrder.status === "cancelled") {
        return jsonResponse(req, { error: "El intento de pago ya se cerró.", attempt_closed: true }, 409);
      }
      const storedUntil = existingOrder.mercadopago_preference_requested_until;
      if (!["pending", "in_process"].includes(existingOrder.status) || typeof storedUntil !== "string" ||
        !(Date.parse(storedUntil) > Date.now())) {
        throw new Error("Este intento de checkout ya fue utilizado");
      }
      requestedUntil = storedUntil;
      hasPreference = Boolean(existingOrder.mercadopago_preference_id);
    } else if (insertOrderError) {
      console.error("Unable to persist pending storefront order", insertOrderError);
      throw new Error("No se pudo iniciar la orden");
    }

    // Reserva atómica: el último ítem queda para quien llegó primero. Dura 60 min (nunca más que la preferencia).
    const storefrontLocationId = requireEnvironment("ERP_STOREFRONT_LOCATION_ID");
    assertUuid(storefrontLocationId, "Depósito de la tienda");
    const reservationResult = await supabase.schema("erp").rpc("reserve_web_checkout_stock", {
      p_org: organizationId,
      p_order: checkoutId,
      p_location: storefrontLocationId,
      p_items: buildReservationItems(validatedItems),
      p_expires_at: reservationExpiry(Date.now(), requestedUntil),
    });
    if (reservationResult.error) {
      console.error("Stock reservation failed", reservationResult.error);
      throw new Error("No se pudo reservar el stock. Intentá nuevamente o contactá al local.");
    }
    const reservation = parseReservationOutcome(reservationResult.data);
    if (!reservation.reserved) {
      // Cierra el intento sin preferencia ni pago; el cliente recibe un checkout_id nuevo al reintentar.
      const { data: closed, error: closeError } = await supabase.from("orders").update({
        status: "cancelled", updated_at: new Date().toISOString(),
      }).eq("id", checkoutId).eq("status", "pending").is("payment_id", null).is("mercadopago_preference_id", null)
        .select("id").maybeSingle();
      if (closeError) console.error("Could not close checkout without stock", closeError);
      const title = shortageTitle(
        reservation,
        (productsResult.data ?? []) as ProductRecord[],
        (variantsResult.data ?? []) as VariantRecord[],
      );
      return jsonResponse(req, {
        error: stockConflictMessage(title, reservation.available),
        code: "stock_unavailable",
        attempt_closed: !closeError && Boolean(closed),
      }, 409);
    }

    if (!hasPreference) {
      releaseOrderId = checkoutId;
      releaseOrganizationId = organizationId;
    }
    const validOrigin = resolveStorefrontOrigin(req, body.origin);
    const preference = {
      ...preferenceValidity(requestedUntil),
      items: buildMercadoPagoItems(validatedItems),
      back_urls: {
        success: `${validOrigin}/checkout?payment=success`,
        failure: `${validOrigin}/checkout?payment=failure`,
        pending: `${validOrigin}/checkout?payment=pending`,
      },
      payer: {
        name: payer.name,
        email: payer.email,
        phone: { area_code: "", number: payer.phone },
        identification: { type: payer.dni.length > 8 ? "CUIL" : "DNI", number: payer.dni },
      },
      auto_return: validOrigin.includes("localhost") ? undefined : "approved",
      statement_descriptor: "NICTECH",
      external_reference: checkoutId,
      notification_url: resolveNotificationUrl(supabaseUrl),
      metadata: {
        checkout_id: checkoutId,
        items: JSON.stringify(persistedItems),
        payer_dni: payer.dni,
        payer_phone: payer.phone,
        payer_address: payer.address,
      },
    };

    const mpResponse = await fetch("https://api.mercadopago.com/checkout/preferences", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "X-Idempotency-Key": checkoutId,
      },
      body: JSON.stringify(preference),
    });
    if (!mpResponse.ok) {
      console.error("Mercado Pago preference rejected", { status: mpResponse.status });
      if (isDefinitivePreferenceRejection(mpResponse.status)) {
        const { data: cancelled, error: cancelError } = await supabase.from("orders").update({
          status: "cancelled", updated_at: new Date().toISOString(),
        }).eq("id", checkoutId).eq("status", "pending").is("payment_id", null).is("mercadopago_preference_id", null)
          .select("id").maybeSingle();
        if (cancelError) console.error("Could not close rejected checkout", cancelError);
        if (!cancelError && cancelled) {
          // El trigger de public.orders ya libera la reserva; se repite acá para no depender de él.
          const { error: releaseError } = await supabase.schema("erp").rpc("release_web_checkout_reservation", {
            p_org: organizationId, p_order: checkoutId,
          });
          if (releaseError) console.error("Could not release checkout reservation", releaseError);
          return jsonResponse(req, { error: "Mercado Pago no pudo iniciar el pago", attempt_closed: true }, 400);
        }
      }
      throw new Error("Mercado Pago no pudo iniciar el pago");
    }
    // La preferencia ya existe en Mercado Pago y puede cobrarse: desde acá la reserva no se devuelve.
    releaseOrderId = null;
    const mpData = await parseJsonResponse(mpResponse);
    if (typeof mpData.id !== "string" || !mpData.id.trim()) {
      throw new Error("Mercado Pago no devolvió el identificador de la preferencia");
    }
    const preferenceId = mpData.id.trim();
    const expiresAt = confirmedPreferenceExpiry(mpData, requestedUntil);
    const { error: savePreferenceError } = await supabase.from("orders").update({
      mercadopago_preference_id: preferenceId,
      mercadopago_preference_expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    }).eq("id", checkoutId).neq("status", "cancelled").select("id").single();
    if (savePreferenceError) {
      console.error("Could not save Mercado Pago preference", savePreferenceError);
      throw new Error("No se pudo guardar la preferencia de pago");
    }
    if (!expiresAt) throw new Error("No se pudo verificar el vencimiento de la preferencia");
    if (typeof mpData.init_point !== "string") {
      throw new Error("Mercado Pago no devolvió una URL de pago");
    }

    return jsonResponse(req, {
      id: preferenceId,
      init_point: mpData.init_point,
      sandbox_init_point: mpData.sandbox_init_point,
      total,
    }, 200);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error desconocido";
    console.error("create-mercadopago-preference failed", message);
    if (supabaseClient && releaseOrderId && releaseOrganizationId) {
      // Mejor esfuerzo: nunca tapa el error original.
      try {
        const { error: releaseError } = await supabaseClient.schema("erp").rpc("release_web_checkout_reservation", {
          p_org: releaseOrganizationId, p_order: releaseOrderId,
        });
        if (releaseError) console.error("Could not release checkout reservation", releaseError);
      } catch (releaseFailure) {
        console.error("Could not release checkout reservation", releaseFailure);
      }
    }
    return jsonResponse(req, { error: message }, 400);
  }
});
