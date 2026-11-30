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
