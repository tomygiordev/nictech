import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { WebCatalogWorkspace } from "./WebCatalogWorkspace";
import {
  getWebPublishChecklist,
  listWebPublicationState,
  publishWebProduct,
  setProductWebFeatured,
  unpublishWebProduct,
  updateWebCatalogItem,
  type WebPublicationState,
} from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    listWebPublicationState: vi.fn(),
    getWebPublishChecklist: vi.fn(),
    publishWebProduct: vi.fn(),
    unpublishWebProduct: vi.fn(),
    updateWebCatalogItem: vi.fn(),
    setProductWebFeatured: vi.fn(),
    uploadWebProductImage: vi.fn(),
  };
});

const auth: ErpAuthContextValue = {
  session: {
    access_token: "token",
    refresh_token: "refresh",
    token_type: "bearer",
    expires_in: 3600,
    user: {
      id: "user-1",
      aud: "authenticated",
      created_at: "",
      app_metadata: {},
      user_metadata: {},
    },
  },
  organizationId: "org-1",
  branchIds: ["br-1"],
  permissions: ["catalog.view", "catalog.manage", "web.manage"],
  loading: false,
  error: null,
  hasPermission: (perm) => ["catalog.view", "catalog.manage", "web.manage"].includes(perm),
};

const sampleState: WebPublicationState = {
  defaultStockDisplayMode: "exact",
  settingsUpdatedAt: null,
  locations: [],
  products: [
    {
      id: "prod-1",
      internal_code: "CEL-001",
      internal_name: "Samsung Galaxy A55",
      public_name: "Galaxy A55 5G 256GB",
      public_description: "Garantía oficial Nictech",
      web_image_path: "https://cdn.nictech.com.ar/a55.webp",
      primary_image_url: "https://cdn.nictech.com.ar/a55.webp",
      base_sale_price: 550000,
      web_price_ars: 590000,
      effective_web_price: 590000,
      is_active: true,
      publish_on_web: true,
      allow_online_sale: true,
      web_status: "published",
      is_featured: true,
      web_stock_display_mode: null,
      category_name: "Smartphones",
      brand_name: "Samsung",
      local_stock: 6,
      web_stock: 6,
      variants: [],
    },
    {
      id: "prod-2",
      internal_code: "ACC-009",
      internal_name: "Cargador USB-C 20W",
      public_name: null,
      public_description: null,
      web_image_path: null,
      primary_image_url: null,
      base_sale_price: 22000,
      web_price_ars: null,
      effective_web_price: 22000,
      is_active: true,
      publish_on_web: false,
      allow_online_sale: false,
      web_status: "draft",
      is_featured: false,
      web_stock_display_mode: null,
      category_name: "Accesorios",
      brand_name: "Genérico",
      local_stock: 15,
      web_stock: 15,
      variants: [],
    },
  ],
};

const renderCatalog = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ErpAuthContext.Provider value={auth}>
        <WebCatalogWorkspace />
      </ErpAuthContext.Provider>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listWebPublicationState).mockResolvedValue(sampleState);
  vi.mocked(getWebPublishChecklist).mockResolvedValue({
    product_id: "prod-2",
    ready: true,
    missing: [],
  });
  vi.mocked(publishWebProduct).mockResolvedValue();
  vi.mocked(unpublishWebProduct).mockResolvedValue();
  vi.mocked(updateWebCatalogItem).mockResolvedValue();
  vi.mocked(setProductWebFeatured).mockResolvedValue();
});

describe("WebCatalogWorkspace", () => {
  it("carga la página siguiente y reinicia desde cero para una búsqueda en servidor", async () => {
    const listing = vi.mocked(listWebPublicationState);
    listing.mockResolvedValueOnce({ ...sampleState, products: [sampleState.products[0]], nextOffset: 50 })
      .mockResolvedValueOnce({ ...sampleState, products: [sampleState.products[1]] })
      .mockResolvedValueOnce({ ...sampleState, products: [sampleState.products[1]] });

    renderCatalog();
    await screen.findByText("Galaxy A55 5G 256GB");
    fireEvent.click(screen.getByRole("button", { name: "Cargar más" }));
    expect(await screen.findByText("Cargador USB-C 20W")).toBeInTheDocument();
    expect(listing).toHaveBeenNthCalledWith(2, expect.objectContaining({ offset: 50, search: "" }));
    expect(screen.getByText("Galaxy A55 5G 256GB")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Cargador" } });
    await waitFor(() => expect(listing).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, search: "Cargador" })));
    expect(await screen.findByText("Cargador USB-C 20W")).toBeInTheDocument();
    expect(screen.queryByText("Galaxy A55 5G 256GB")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument();
  });

  it("muestra productos publicados, borradores y permite destacar y pausar", async () => {
    renderCatalog();

    expect(await screen.findByText("Galaxy A55 5G 256GB")).toBeInTheDocument();
    expect(screen.getByText("Cargador USB-C 20W")).toBeInTheDocument();
    expect(screen.getByText("Garantía oficial Nictech")).toBeInTheDocument();

    const row2 = screen.getByText("Cargador USB-C 20W").closest("tr") as HTMLElement;
    fireEvent.click(within(row2).getByRole("button", { name: "Destacar" }));

    await waitFor(() => expect(setProductWebFeatured).toHaveBeenCalledWith("prod-2", true));

    const row1 = screen.getByText("Galaxy A55 5G 256GB").closest("tr") as HTMLElement;
    fireEvent.click(within(row1).getByRole("button", { name: "Pausar" }));

    await waitFor(() => expect(unpublishWebProduct).toHaveBeenCalledWith("prod-1"));
  });

  it("distingue un producto de solo consulta publicado anteriormente y permite pausarlo", async () => {
    vi.mocked(listWebPublicationState).mockResolvedValue({
      ...sampleState,
      products: [{ ...sampleState.products[0], is_purchasable: false }],
    });
    renderCatalog();
    expect(await screen.findByText("Solo consulta")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pausar" }));
    await waitFor(() => expect(unpublishWebProduct).toHaveBeenCalledWith("prod-1"));
  });

  it("explica por qué no se publica un producto con IMEI o serie", async () => {
    vi.mocked(getWebPublishChecklist).mockResolvedValueOnce({
      product_id: "prod-2", ready: false, missing: ["online_sale_requires_quantity_inventory"],
    });
    renderCatalog();
    const row = (await screen.findByText("Cargador USB-C 20W")).closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Publicar" }));
    expect(await screen.findByText(/no IMEI o serie/)).toBeInTheDocument();
    expect(publishWebProduct).not.toHaveBeenCalled();
  });

  it("edita foto, descripción y destacado en el modal web y valida requisitos al publicar", async () => {
    vi.mocked(getWebPublishChecklist).mockResolvedValueOnce({
      product_id: "prod-2",
      ready: false,
      missing: ["missing_primary_image"],
    });

    renderCatalog();

    const row2 = (await screen.findByText("Cargador USB-C 20W")).closest("tr") as HTMLElement;
    fireEvent.click(within(row2).getByRole("button", { name: "Publicar" }));

    expect(await screen.findByText(/Faltan requisitos para publicar: Falta la foto principal\./)).toBeInTheDocument();
    expect(publishWebProduct).not.toHaveBeenCalled();

    fireEvent.click(within(row2).getByRole("button", { name: "Editar web" }));
    const dialog = await screen.findByRole("dialog", { name: "Editar publicación web" });
    fireEvent.change(within(dialog).getByLabelText("Nombre en la página web"), {
      target: { value: "Cargador Rápido 20W Nictech" },
    });
    fireEvent.change(within(dialog).getByLabelText("Descripción web"), {
      target: { value: "Carga rápida Power Delivery." },
    });
    fireEvent.change(within(dialog).getByLabelText("Foto principal (URL o subir archivo)"), {
      target: { value: "https://cdn.nictech.com.ar/cargador.webp" },
    });
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar ficha web" }));

    await waitFor(() =>
      expect(updateWebCatalogItem).toHaveBeenCalledWith({
        productId: "prod-2",
        publicName: "Cargador Rápido 20W Nictech",
        publicDescription: "Carga rápida Power Delivery.",
        webImagePath: "https://cdn.nictech.com.ar/cargador.webp",
        isFeatured: true,
      }),
    );

    // Ahora que cumple checklist, publicar llama a publishWebProduct
    fireEvent.click(within(row2).getByRole("button", { name: "Publicar" }));
    await waitFor(() => expect(publishWebProduct).toHaveBeenCalledWith("prod-2"));
  });
});
