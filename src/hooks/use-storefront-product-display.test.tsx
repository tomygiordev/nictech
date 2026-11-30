import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useStorefrontProductDisplay } from "./use-storefront-product-display";

const { mockFrom, mockSelect, mockIn } = vi.hoisted(() => {
  const inFn = vi.fn();
  const selectFn = vi.fn(() => ({ in: inFn }));
  const fromFn = vi.fn(() => ({ select: selectFn }));
  return { mockFrom: fromFn, mockSelect: selectFn, mockIn: inFn };
});

vi.mock("@/integrations/supabase/types.extensions", () => ({
  storefrontSupabase: {
    from: mockFrom,
  },
}));

const createWrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useStorefrontProductDisplay", () => {
  it("consulta storefront_product_display con ids únicos ordenados y retorna el índice", async () => {
    mockIn.mockResolvedValueOnce({
      data: [
        { product_id: "p1", is_featured: true, is_available: true, display_stock: null, is_purchasable: true, stock_display_mode: "availability" },
        { product_id: "p2", is_featured: false, is_available: true, display_stock: null, is_purchasable: false, stock_display_mode: "hidden" },
      ],
      error: null,
    });

    const { result } = renderHook(() => useStorefrontProductDisplay(["p2", "p1", "p1"]), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(mockFrom).toHaveBeenCalledWith("storefront_product_display");
    expect(mockSelect).toHaveBeenCalledWith("product_id, is_featured, stock_display_mode, is_available, display_stock, is_purchasable");
    expect(mockIn).toHaveBeenCalledWith("product_id", ["p1", "p2"]);
    expect(result.current.index?.get("p1")).toEqual({
      product_id: "p1",
      is_featured: true,
      is_available: true, display_stock: null, is_purchasable: true, stock_display_mode: "availability",
    });
    expect(result.current.index?.get("p2")?.stock_display_mode).toBe("hidden");
  });

  it("no inventa disponibilidad (retorna null) si la vista todavía no existe", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockIn.mockResolvedValueOnce({
      data: null,
      error: { code: "PGRST205", message: "Could not find the table" },
    });

    const { result } = renderHook(() => useStorefrontProductDisplay(["p1"]), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.index).toBeNull();
    warnSpy.mockRestore();
  });
});
