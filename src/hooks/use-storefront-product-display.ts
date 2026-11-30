import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchStorefrontProductDisplay } from "@/lib/storefront-display-api";
import type { StorefrontProductDisplay } from "@/lib/web-stock-display";

const DISPLAY_STALE_TIME_MS = 60_000;

export type UseStorefrontProductDisplayResult = {
  index: Map<string, StorefrontProductDisplay> | null;
  isLoading: boolean;
  isFetching: boolean;
};

export function useStorefrontProductDisplay(
  productIds: readonly string[],
): UseStorefrontProductDisplayResult {
  const uniqueSortedIdsKey = Array.from(
    new Set(productIds.filter((id): id is string => typeof id === "string" && id.length > 0)),
  )
    .sort()
    .join("\0");

  const sortedProductIds = useMemo(
    () => (uniqueSortedIdsKey ? uniqueSortedIdsKey.split("\0") : []),
    [uniqueSortedIdsKey],
  );

  const query = useQuery({
    queryKey: ["storefront-product-display", sortedProductIds],
    queryFn: async () => {
      try {
        return await fetchStorefrontProductDisplay(sortedProductIds);
      } catch (error) {
        console.warn("No se pudo consultar la disponibilidad de la tienda.", error);
        return null;
      }
    },
    enabled: sortedProductIds.length > 0,
    staleTime: DISPLAY_STALE_TIME_MS,
    retry: false,
  });

  return {
    index: query.data ?? null,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
  };
}
