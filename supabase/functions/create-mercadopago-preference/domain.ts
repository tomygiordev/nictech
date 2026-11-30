export interface CheckoutCartItem {
  id: string;
  variant_id?: string | null;
  quantity: number;
  image_url?: string;
}

export interface AggregatedCartItem {
  product_id: string;
  variant_id: string | null;
  quantity: number;
  image_url?: string;
}

export interface ProductRecord {
  id: string;
  name: string;
  image_url: string | null;
}

export interface VariantRecord {
  id: string;
  product_id: string | null;
  color: string;
  image_url: string | null;
}

export interface ValidatedCheckoutItem {
  product_id: string;
  variant_id: string | null;
  quantity: number;
  unit_price: number;
  title: string;
  image_url: string | null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(value: unknown, fieldName: string): asserts value is string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new Error(`${fieldName} inválido`);
  }
}

export function aggregateCartItems(items: unknown): AggregatedCartItem[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("No se recibieron productos");
  }

  if (items.length > 50) {
    throw new Error("El carrito supera el máximo de productos");
  }

  const aggregated = new Map<string, AggregatedCartItem>();

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== "object") {
      throw new Error("Producto inválido");
    }

    const item = rawItem as Record<string, unknown>;
    assertUuid(item.id, "Producto");

    const variantId = item.variant_id ?? null;
    if (variantId !== null) {
      assertUuid(variantId, "Variante");
    }

    if (
      typeof item.quantity !== "number" ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 999
    ) {
      throw new Error("Cantidad inválida");
    }

    const key = `${item.id}:${variantId ?? "base"}`;
    const previous = aggregated.get(key);
    const quantity = (previous?.quantity ?? 0) + item.quantity;
    if (quantity > 999) {
      throw new Error("Cantidad acumulada inválida");
    }

    aggregated.set(key, {
      product_id: item.id,
      variant_id: variantId,
      quantity,
      image_url: typeof item.image_url === "string" ? item.image_url : previous?.image_url,
    });
  }

  return [...aggregated.values()];
}

export function validateCatalogItems(
  requestedItems: AggregatedCartItem[],
  products: ProductRecord[],
  variants: VariantRecord[],
  prices: ReadonlyMap<string, unknown>,
): ValidatedCheckoutItem[] {
  const productById = new Map(products.map((product) => [product.id, product]));
  const variantById = new Map(variants.map((variant) => [variant.id, variant]));

  return requestedItems.map((item) => {
    const product = productById.get(item.product_id);
    if (!product) {
      throw new Error("Uno de los productos ya no está disponible");
    }

    const variant = item.variant_id ? variantById.get(item.variant_id) : null;
    if (item.variant_id && (!variant || variant.product_id !== product.id)) {
      throw new Error(`La variante seleccionada de ${product.name} ya no está disponible`);
    }

    return {
      product_id: product.id,
      variant_id: variant?.id ?? null,
      quantity: item.quantity,
      unit_price: requireCheckoutPrice(prices.get(checkoutPriceKey(product.id, variant?.id ?? null))),
      title: variant ? `${product.name} - ${variant.color}` : product.name,
      image_url: variant?.image_url ?? product.image_url ?? item.image_url ?? null,
    };
  });
}

export function encodeMercadoPagoItemId(productId: string, variantId: string | null): string {
  return variantId ? `${productId}.${variantId}` : productId;
}

export function checkoutPriceKey(productId: string, variantId: string | null): string {
  return `${productId}:${variantId ?? "base"}`;
}

export function requireCheckoutPrice(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error("No se pudo obtener el precio vigente. Intentá nuevamente o contactá al local.");
  }
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(value * 100 - cents) > 0.000001) {
    throw new Error("El precio del producto tiene más de dos decimales o está fuera de rango. Contactá al local.");
  }
  return cents / 100;
}

export function checkoutTotal(items: ValidatedCheckoutItem[]): number {
  const cents = items.reduce((sum, item) => sum + Math.round(item.unit_price * 100) * item.quantity, 0);
  if (!Number.isSafeInteger(cents)) throw new Error("El total del carrito está fuera de rango");
  return cents / 100;
}

export function buildOrderItems(items: ValidatedCheckoutItem[]) {
  return items.map((item) => ({
    product_id: item.product_id,
    variant_id: item.variant_id,
    inventory_unit_id: null,
    quantity: item.quantity,
    unit_price: item.unit_price,
    title: item.title,
  }));
}

export function buildMercadoPagoItems(items: ValidatedCheckoutItem[]) {
  return items.map((item) => ({
    id: encodeMercadoPagoItemId(item.product_id, item.variant_id),
    title: item.title,
    currency_id: "ARS",
    picture_url: item.image_url ?? undefined,
    description: item.title,
    category_id: "others",
    quantity: item.quantity,
    unit_price: item.unit_price,
  }));
}

export function isDefinitivePreferenceRejection(status: number): boolean {
  return [400, 401, 403, 404, 422].includes(status);
}

const PREFERENCE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function preferenceRequestedUntil(now: number): string {
  return new Date(now + PREFERENCE_WINDOW_MS).toISOString();
}

/** La reserva de stock retiene lo justo para pagar; la preferencia (24 h) puede seguir pagable después. */
export const RESERVATION_WINDOW_MS = 60 * 60 * 1000;

export function reservationExpiry(now: number, requestedUntil: string): string {
  const until = Date.parse(requestedUntil);
  const windowEnd = now + RESERVATION_WINDOW_MS;
  return new Date(Number.isFinite(until) ? Math.min(windowEnd, until) : windowEnd).toISOString();
}

export function preferenceValidity(requestedUntil: string) {
  const until = new Date(requestedUntil);
  return {
    expires: true,
    expiration_date_from: new Date(until.getTime() - PREFERENCE_WINDOW_MS).toISOString(),
    expiration_date_to: until.toISOString(),
    date_of_expiration: until.toISOString(),
  };
}

export function confirmedPreferenceExpiry(response: Record<string, unknown>, requestedUntil: string): string | null {
  if (response.expires === false || typeof response.expiration_date_to !== "string") return null;
  const expiry = Date.parse(response.expiration_date_to);
  if (!Number.isFinite(expiry)) return null;
  const offlineExpiry = typeof response.date_of_expiration === "string" ? Date.parse(response.date_of_expiration) : expiry;
  if (!Number.isFinite(offlineExpiry)) return null;
  return new Date(Math.max(Date.parse(requestedUntil), expiry, offlineExpiry)).toISOString();
}

export interface ReservationItem {
  product_id: string;
  variant_id: string | null;
  quantity: number;
}

export interface StockShortage {
  product_id: string;
  variant_id: string | null;
  requested: number;
  available: number;
}

export type ReservationOutcome = { reserved: true } | ({ reserved: false } & StockShortage);

export function buildReservationItems(items: ValidatedCheckoutItem[]): ReservationItem[] {
  return items.map(({ product_id, variant_id, quantity }) => ({ product_id, variant_id, quantity }));
}

/** Lee la línea sin stock que devuelve la base. Devuelve null si no hay faltante o la forma no es la esperada. */
export function parseStockShortage(value: unknown): StockShortage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const variantId = record.variant_id ?? null;
  if (typeof record.product_id !== "string" || (variantId !== null && typeof variantId !== "string")) return null;
  const requested = Number(record.requested);
  const available = Number(record.available);
  if (!Number.isFinite(requested) || !Number.isFinite(available)) return null;
  return { product_id: record.product_id, variant_id: variantId, requested, available };
}

/** Interpreta el resultado de reserve_web_checkout_stock; cualquier otra forma es un error del servidor. */
export function parseReservationOutcome(value: unknown): ReservationOutcome {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("La reserva de stock devolvió una respuesta inválida");
  }
  const record = value as Record<string, unknown>;
  if (record.reserved === true) return { reserved: true };
  const shortage = record.reserved === false ? parseStockShortage(record) : null;
  if (!shortage) throw new Error("La reserva de stock devolvió una respuesta inválida");
  return { reserved: false, ...shortage };
}

export function shortageTitle(
  shortage: StockShortage,
  products: ProductRecord[],
  variants: VariantRecord[],
): string {
  const product = products.find((candidate) => candidate.id === shortage.product_id);
  const variant = shortage.variant_id ? variants.find((candidate) => candidate.id === shortage.variant_id) : undefined;
  if (!product) return "uno de los productos";
  return variant ? `${product.name} - ${variant.color}` : product.name;
}

export function stockConflictMessage(title: string, available: number): string {
  if (available <= 0) return `Otro cliente acaba de comprar la última unidad de ${title}`;
  if (available === 1) return `Solo queda 1 unidad de ${title}. Otro cliente acaba de reservar el resto`;
  return `Solo quedan ${available} unidades de ${title}. Otro cliente acaba de reservar el resto`;
}
