import { z } from "zod";
import { normalizePurchaseIdentifier, validatePurchaseIdentifiers } from "./identifiers";

const decimal = (value: string) => value.trim() !== "" && Number.isFinite(Number(value));
export const purchaseSchema = z.object({
  branchId: z.string().uuid("Elegí una sucursal."),
  supplierId: z.string().uuid("Elegí un proveedor."),
  locationId: z.string().uuid("Elegí una ubicación."),
  shipping: z.string().refine((v) => decimal(v) && Number(v) >= 0 && /^\d+(\.\d{1,2})?$/.test(v),
    "Ingresá un importe válido con hasta dos decimales."),
  mode: z.enum(["by_unit", "by_value"]),
  lines: z.array(z.object({
    productId: z.string().uuid(), variantId: z.string(), name: z.string(),
    quantity: z.string().refine((v) => decimal(v) && Number.isSafeInteger(Number(v)) && Number(v) > 0 && Number(v) <= 1000000,
      "Ingresá una cantidad entera mayor que cero."),
    unitPrice: z.string().refine((v) => decimal(v) && Number(v) >= 0 && Number(v) <= 1000000000
      && /^\d+(\.\d{1,4})?$/.test(v), "Ingresá un costo válido con hasta cuatro decimales."),
    hasVariants: z.boolean(),
    tracking: z.enum(["quantity", "serial", "imei"]).optional(),
    identifiers: z.string().optional(),
  }).superRefine((line, ctx) => {
    if (line.hasVariants && !z.string().uuid().safeParse(line.variantId).success) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["variantId"], message: "Elegí una variante." });
    }
    if (line.tracking === "serial" || line.tracking === "imei") {
      const result = validatePurchaseIdentifiers(line.identifiers ?? "", Number(line.quantity), line.tracking);
      if (result.error) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["identifiers"], message: result.error });
    }
  })).min(1, "Agregá al menos un producto."),
}).superRefine((value, ctx) => {
  const seen = new Set<string>();
  let receiptLines = 0;
  value.lines.forEach((line, index) => {
    if (line.tracking !== "serial" && line.tracking !== "imei") { receiptLines++; return; }
    const identifiers = validatePurchaseIdentifiers(line.identifiers ?? "", Number(line.quantity), line.tracking).identifiers;
    receiptLines += identifiers.length;
    for (const identifier of identifiers) {
      const key = normalizePurchaseIdentifier(identifier);
      if (seen.has(key)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lines", index, "identifiers"],
        message: "Hay identificadores duplicados en la compra." });
      seen.add(key);
    }
  });
  if (receiptLines > 250) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lines"],
    message: "La recepción admite como máximo 250 líneas o unidades serializadas." });
});
export type PurchaseValues = z.infer<typeof purchaseSchema>;

export function allocateShipping(lines: Array<{ quantity: number; unitPrice: number }>, shipping: number,
  mode: "by_unit" | "by_value"): number[] {
  if (!Number.isFinite(shipping) || shipping < 0 || shipping > 1000000000 || lines.some((line) =>
    !Number.isFinite(line.quantity) || line.quantity < 0 || line.quantity > 1000000
      || !Number.isFinite(line.unitPrice) || line.unitPrice < 0 || line.unitPrice > 1000000000)) {
    return lines.map(() => 0);
  }
  const cents = BigInt(Math.round(shipping * 100));
  let weights = lines.map((line) => {
    const quantity = BigInt(Math.max(0, Math.trunc(line.quantity)));
    return mode === "by_value" ? quantity * BigInt(Math.max(0, Math.round(line.unitPrice * 10000))) : quantity;
  });
  if (weights.reduce((a, b) => a + b, 0n) <= 0n) weights = lines.map((line) => BigInt(Math.max(0, Math.trunc(line.quantity))));
  const total = weights.reduce((a, b) => a + b, 0n);
  if (total <= 0n) return lines.map(() => 0);
  let last = -1;
  weights.forEach((weight, index) => { if (weight > 0n) last = index; });
  let used = 0n;
  return weights.map((weight, index) => {
    if (weight <= 0n) return 0;
    const rounded = (2n * cents * weight + total) / (2n * total);
    const amount = index === last || rounded > cents - used ? cents - used : rounded;
    used += amount;
    return Number(amount) / 100;
  });
}
