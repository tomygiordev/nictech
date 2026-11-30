export type StockDisplayMode = "exact" | "availability" | "hidden";

export type StorefrontProductDisplay = {
  product_id: string;
  is_featured: boolean;
  stock_display_mode: StockDisplayMode;
  is_available: boolean;
  display_stock: number | null;
  is_purchasable: boolean;
};

export function normalizeStockDisplayMode(value: unknown): StockDisplayMode {
  if (value === "availability" || value === "hidden" || value === "exact") {
    return value;
  }
  return "availability";
}

export function indexProductDisplay(
  rows: readonly StorefrontProductDisplay[],
): Map<string, StorefrontProductDisplay> {
  const index = new Map<string, StorefrontProductDisplay>();
  for (const row of rows) {
    index.set(row.product_id, normalizeDisplayStock(row));
  }
  return index;
}

export function normalizeDisplayStock<T extends {
  stock_display_mode: StockDisplayMode;
  display_stock: number | null;
}>(row: T): T {
  const mode = normalizeStockDisplayMode(row.stock_display_mode);
  return {
    ...row,
    stock_display_mode: mode,
    display_stock: mode === "exact" ? row.display_stock ?? null : null,
  };
}

export function formatCardStockLabel(stock: number, mode: StockDisplayMode): string | null {
  if (mode === "hidden") {
    return null;
  }
  if (mode === "availability") {
    return stock > 0 ? "Disponible" : "Sin stock";
  }
  return stock > 0 ? `${stock} disp.` : "Sin stock";
}

export interface DetailStockLabelInput {
  stock: number;
  hasVariants: boolean;
  selectedVariantStock?: number | null;
  totalVariantStock?: number;
  anyVariantInStock?: boolean;
  mode: StockDisplayMode;
}

export interface DetailStockLabelResult {
  text: string;
  tone: "available" | "muted" | "out";
}

export function formatDetailStockLabel(
  input: DetailStockLabelInput,
): DetailStockLabelResult | null {
  if (input.mode === "hidden") {
    return null;
  }

  if (input.hasVariants) {
    if (!input.anyVariantInStock) {
      return {
        text: input.mode === "availability" ? "Sin stock" : "Agotado temporalmente",
        tone: "out",
      };
    }

    if (input.selectedVariantStock != null) {
      if (input.selectedVariantStock > 0) {
        return {
          text:
            input.mode === "availability"
              ? "Disponible"
              : `${input.selectedVariantStock} unidades`,
          tone: "available",
        };
      }
      return {
        text: input.mode === "availability" ? "Sin stock" : "Agotado",
        tone: "out",
      };
    }

    return {
      text:
        input.mode === "availability"
          ? "Disponible · Seleccioná un color"
          : `Selecciona un color (${input.totalVariantStock ?? 0} total)`,
      tone: "muted",
    };
  }

  if (input.stock > 0) {
    return {
      text: input.mode === "availability" ? "Disponible" : `${input.stock} unidades`,
      tone: "available",
    };
  }

  return {
    text: input.mode === "availability" ? "Sin stock" : "Agotado",
    tone: "out",
  };
}

export function formatVariantSwatchTitle(
  color: string,
  stock: number,
  mode: StockDisplayMode,
): string {
  if (mode === "hidden") {
    return color;
  }
  if (mode === "availability") {
    return `${color} (${stock > 0 ? "Disponible" : "Sin stock"})`;
  }
  return `${color} (${stock} disponibles)`;
}

export function shouldShowLowStockWarning(maxStock: number | null, mode: StockDisplayMode): boolean {
  return mode === "exact" && maxStock !== null && maxStock <= 3 && maxStock > 0;
}
