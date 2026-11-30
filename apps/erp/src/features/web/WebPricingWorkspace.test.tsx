import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { WebPricingWorkspace } from "./WebPricingWorkspace";
import {
  applyBulkWebPriceAdjustment,
  listWebPublicationState,
  setWebPrice,
  type WebPublicationState,
} from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    listWebPublicationState: vi.fn(),
    setWebPrice: vi.fn(),
    applyBulkWebPriceAdjustment: vi.fn(),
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
  permissions: ["pricing.view", "pricing.manage", "web.manage"],
  loading: false,
  error: null,
  hasPermission: (perm) => ["pricing.view", "pricing.manage", "web.manage"].includes(perm),
};

const sampleState: WebPublicationState = {
  defaultStockDisplayMode: "exact",
  settingsUpdatedAt: null,
  locations: [],
  products: [
    {
      id: "prod-1",
      internal_code: "CEL-001",
      internal_name: "Moto G54",
      public_name: "Motorola G54 5G",
      public_description: null,
      web_image_path: null,
      primary_image_url: null,
      base_sale_price: 200000,
      web_price_ars: 220000,
      effective_web_price: 220000,
      is_active: true,
      publish_on_web: true,
      allow_online_sale: true,
      web_status: "published",
      is_featured: false,
      web_stock_display_mode: null,
      category_name: "Smartphones",
      brand_name: "Motorola",
      local_stock: 4,
      web_stock: 4,
      variants: [
        {
          id: "var-1",
          code: "CEL-001-NEG",
          name: "Negro 256GB",
          final_price_ars: 230000,
          web_price_ars: null,
          is_active: true,
          local_stock: 2,
          web_stock: 2,
        },
      ],
    },
  ],
};

const renderPricing = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ErpAuthContext.Provider value={auth}>
        <WebPricingWorkspace />
      </ErpAuthContext.Provider>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listWebPublicationState).mockResolvedValue(sampleState);
  vi.mocked(setWebPrice).mockResolvedValue();
  vi.mocked(applyBulkWebPriceAdjustment).mockResolvedValue(1);
});

describe("WebPricingWorkspace", () => {
  it("pide otra página y vuelve al comienzo con un nuevo SKU", async () => {
    const listing = vi.mocked(listWebPublicationState);
    listing.mockResolvedValueOnce({ ...sampleState, nextOffset: 50 })
      .mockResolvedValueOnce({ ...sampleState, products: [] })
      .mockResolvedValueOnce({ ...sampleState, products: [] });

    renderPricing();
    fireEvent.click(await screen.findByRole("button", { name: "Cargar más" }));
    await waitFor(() => expect(listing).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 50, search: "" })));

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ABC-123" } });
    await waitFor(() => expect(listing).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, search: "ABC-123" })));
  });

  it("muestra precio local vs web, permite editar precio de producto y variante y volver al local", async () => {
    renderPricing();

    const prodRow = (await screen.findByText("Motorola G54 5G")).closest("tr") as HTMLElement;
    expect(within(prodRow).getByText("+10%")).toBeInTheDocument();
    expect(screen.getByText("↳ Negro 256GB")).toBeInTheDocument();

    // Editar precio web del producto base
    fireEvent.click(screen.getByRole("button", { name: "Precio web" }));
    const dialog = await screen.findByRole("dialog", { name: "Precio web diferenciado" });
    fireEvent.change(within(dialog).getByLabelText("Precio en página web (ARS)"), {
      target: { value: "245000.50" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar precio web" }));

    await waitFor(() => expect(setWebPrice).toHaveBeenCalledWith("prod-1", null, 245000.5));

    // Editar precio web de variante
    const variantRow = screen.getByText("↳ Negro 256GB").closest("tr") as HTMLElement;
    fireEvent.click(within(variantRow).getByRole("button", { name: "Editar" }));
    const varDialog = await screen.findByRole("dialog", { name: "Precio web diferenciado" });
    fireEvent.change(within(varDialog).getByLabelText("Precio en página web (ARS)"), {
      target: { value: "255000" },
    });
    fireEvent.click(within(varDialog).getByRole("button", { name: "Guardar precio web" }));

    await waitFor(() => expect(setWebPrice).toHaveBeenCalledWith("prod-1", "var-1", 255000));

    // Volver al precio local
    fireEvent.click(screen.getByRole("button", { name: "Usar local" }));
    await waitFor(() => expect(setWebPrice).toHaveBeenCalledWith("prod-1", null, null));
  });

  it("aplica ajuste masivo porcentual sobre el precio local", async () => {
    renderPricing();
    await screen.findByText("Motorola G54 5G");

    fireEvent.change(screen.getByLabelText("Porcentaje (%)"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar a precios web" }));

    await waitFor(() =>
      expect(applyBulkWebPriceAdjustment).toHaveBeenCalledWith(
        ["prod-1"],
        "percent_over_local",
        15,
      ),
    );
  });
});
