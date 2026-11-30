import { z } from "zod";

export const STOCK_DISPLAY_MODES = ["exact", "availability", "hidden"] as const;
export type StockDisplayMode = (typeof STOCK_DISPLAY_MODES)[number];
export type ProductStockModeChoice = "inherit" | StockDisplayMode;

export const stockDisplayModeSchema = z.enum(STOCK_DISPLAY_MODES);
export const productStockModeChoiceSchema = z.enum(["inherit", ...STOCK_DISPLAY_MODES]);

export interface StockDisplayModeMeta {
  value: StockDisplayMode;
  label: string;
  shortLabel: string;
  description: string;
  previewWithStock: string;
  previewOutOfStock: string;
}

export const STOCK_DISPLAY_MODE_OPTIONS: readonly StockDisplayModeMeta[] = [
  {
    value: "exact",
    label: "Stock real del sistema",
    shortLabel: "Stock real",
    description: "Muestra la cantidad exacta disponible en la tienda online Nictech.",
    previewWithStock: "5 disp. / 5 unidades",
    previewOutOfStock: "Sin stock / Agotado",
  },
  {
    value: "availability",
    label: "Solo disponible / sin stock",
    shortLabel: "Disponible / sin stock",
    description: "Informa si el producto se puede comprar sin revelar cuántas unidades quedan.",
    previewWithStock: "Disponible",
    previewOutOfStock: "Sin stock",
  },
  {
    value: "hidden",
    label: "No mostrar stock",
    shortLabel: "No mostrar",
    description: "Oculta las etiquetas de stock en la tienda; el carrito sigue validando existencias.",
    previewWithStock: "Oculto en tarjeta y ficha",
    previewOutOfStock: "Oculto (sin venta si es 0)",
  },
];

export const getStockDisplayModeMeta = (mode: StockDisplayMode): StockDisplayModeMeta =>
  STOCK_DISPLAY_MODE_OPTIONS.find((item) => item.value === mode) ?? STOCK_DISPLAY_MODE_OPTIONS[0];

export const formatStockStorefrontPreview = (stock: number, mode: StockDisplayMode): string => {
  if (mode === "hidden") return "No se muestra";
  if (mode === "availability") return stock > 0 ? "Disponible" : "Sin stock";
  return stock > 0 ? `${stock} disp.` : "Sin stock";
};

export const WEB_STATUS_META = {
  published: { label: "Publicado", tone: "success" as const },
  paused: { label: "Pausado", tone: "warning" as const },
  draft: { label: "Borrador", tone: "neutral" as const },
};

const optionalPriceField = z
  .string()
  .trim()
  .refine((val) => {
    if (val === "") return true;
    const normalized = val.replace(",", ".");
    const num = Number(normalized);
    if (!Number.isFinite(num) || num <= 0) return false;
    return Math.abs(num * 100 - Math.round(num * 100)) < 1e-6;
  }, "Ingresá un precio mayor a 0 con hasta 2 decimales, o dejalo vacío para usar el precio del local.");

export const parseOptionalWebPrice = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const num = Number(trimmed.replace(",", "."));
  return Math.round(num * 100) / 100;
};

export const webCatalogItemSchema = z.object({
  publicName: z
    .string()
    .trim()
    .max(180, "El nombre web no puede superar los 180 caracteres."),
  publicDescription: z
    .string()
    .trim()
    .max(4000, "La descripción web no puede superar los 4000 caracteres."),
  webImagePath: z
    .string()
    .trim()
    .max(1000, "La ruta o URL de imagen es demasiado larga.")
    .refine(
      (val) => val === "" || /^https?:\/\//i.test(val) || !val.startsWith("javascript:"),
      "Ingresá una URL o ruta de imagen válida.",
    ),
  isFeatured: z.boolean(),
});

export type WebCatalogItemFormValues = z.infer<typeof webCatalogItemSchema>;

export const webPriceEditSchema = z.object({
  webPriceArs: optionalPriceField,
});

export type WebPriceEditFormValues = z.infer<typeof webPriceEditSchema>;

export const bulkWebPriceSchema = z
  .object({
    mode: z.enum(["percent_over_local", "clear_override"]),
    percent: z.string().trim(),
  })
  .superRefine((data, ctx) => {
    if (data.mode !== "percent_over_local") return;
    if (data.percent === "") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["percent"],
        message: "Ingresá un porcentaje de ajuste respecto al precio local.",
      });
      return;
    }
    const parsed = Number(data.percent.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= -100 || parsed > 1000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["percent"],
        message: "El porcentaje debe ser mayor a -100% y hasta 1000%.",
      });
    }
  });

export type BulkWebPriceFormValues = z.infer<typeof bulkWebPriceSchema>;

export const globalWebStockSchema = z.object({
  defaultStockDisplayMode: stockDisplayModeSchema,
});

export type GlobalWebStockFormValues = z.infer<typeof globalWebStockSchema>;

export const calculatePriceDifferencePercent = (
  localPrice: number,
  webPrice: number | null,
): number | null => {
  if (webPrice === null || localPrice <= 0) return null;
  return Math.round(((webPrice - localPrice) / localPrice) * 1000) / 10;
};
