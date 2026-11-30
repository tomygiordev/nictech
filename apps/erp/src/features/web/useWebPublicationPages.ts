import { useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { listWebPublicationState, webPublicationQueryKey } from "./api";

export function useWebPublicationPages(organizationId: string | null, search: string) {
  const term = search.trim();
  const query = useInfiniteQuery({
    queryKey: [...webPublicationQueryKey(organizationId), term],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => listWebPublicationState({ offset: pageParam, search: term, signal }),
    getNextPageParam: (page) => page.nextOffset,
    enabled: Boolean(organizationId),
  });
  const data = useMemo(() => {
    const pages = query.data?.pages;
    const first = pages?.[0];
    if (!pages || !first) return undefined;
    return { ...first, products: pages.flatMap((page) => page.products) };
  }, [query.data]);
  return { ...query, data };
}
