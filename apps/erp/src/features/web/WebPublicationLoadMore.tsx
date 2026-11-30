interface WebPublicationLoadMoreProps {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => Promise<unknown>;
}

export function WebPublicationLoadMore({
  hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage,
}: WebPublicationLoadMoreProps) {
  if (!hasNextPage) return null;
  return (
    <div>
      {isFetchNextPageError && <p role="alert">No se pudo cargar la página siguiente.</p>}
      <button type="button" className="btn-secondary" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
        {isFetchingNextPage ? "Cargando…" : "Cargar más"}
      </button>
    </div>
  );
}
