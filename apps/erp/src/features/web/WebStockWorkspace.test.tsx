import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { WebStockWorkspace } from "./WebStockWorkspace";
import {
  listWebPublicationState,
  setLocationWebStockContribution,
  setProductWebStockDisplayMode,
  setWebStockDisplayDefault,
  type WebPublicationState,
} from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    listWebPublicationState: vi.fn(),
    setWebStockDisplayDefault: vi.fn(),
    setProductWebStockDisplayMode: vi.fn(),
    setLocationWebStockContribution: vi.fn(),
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
  permissions: ["stock.view", "stock.adjust", "locations.manage", "web.manage"],
  loading: false,
  error: null,
  hasPermission: (perm) =>
    ["stock.view", "stock.adjust", "locations.manage", "web.manage"].includes(perm),
};

const baseState: WebPublicationState = {
  defaultStockDisplayMode: "exact",
  settingsUpdatedAt: "2026-11-29T10:00:00Z",
  locations: [
    {
      id: "loc-1",
      branch_id: "br-1",
      code: "SALON",
      name: "Salón principal",
      allows_sale: true,
      contributes_to_web_stock: true,
      is_online_integration: false,
      is_active: true,
    },
    {
      id: "loc-2",
      branch_id: "br-1",
      code: "DEP",
      name: "Depósito interno",
      allows_sale: false,
      contributes_to_web_stock: false,
      is_online_integration: false,
      is_active: true,
    },
  ],
  products: [
    {
      id: "prod-1",
      internal_code: "AUR-01",
      internal_name: "Auriculares BT",
      public_name: "Auriculares Bluetooth Pro",
      public_description: null,
      web_image_path: null,
      primary_image_url: null,
      base_sale_price: 35000,
      web_price_ars: null,
      effective_web_price: 35000,
      is_active: true,
      publish_on_web: true,
      allow_online_sale: true,
      web_status: "published",
      is_featured: false,
      web_stock_display_mode: null,
      category_name: "Audio",
      brand_name: "JBL",
      local_stock: 9,
      web_stock: 4,
      variants: [],
    },
    {
      id: "prod-2",
      internal_code: "FUN-02",
      internal_name: "Funda Silicona",
      public_name: null,
      public_description: null,
      web_image_path: null,
      primary_image_url: null,
      base_sale_price: 12000,
      web_price_ars: null,
      effective_web_price: 12000,
      is_active: true,
      publish_on_web: true,
      allow_online_sale: true,
      web_status: "published",
      is_featured: false,
      web_stock_display_mode: "availability",
      category_name: "Fundas",
      brand_name: "Genérico",
      local_stock: 5,
      web_stock: 5,
      variants: [],
    },
    {
      id: "prod-3",
      internal_code: "CAB-03",
      internal_name: "Cable USB-C",
      public_name: null,
      public_description: null,
      web_image_path: null,
      primary_image_url: null,
      base_sale_price: 8000,
      web_price_ars: null,
      effective_web_price: 8000,
      is_active: true,
      publish_on_web: true,
      allow_online_sale: true,
      web_status: "published",
      is_featured: false,
      web_stock_display_mode: "hidden",
      category_name: "Cables",
      brand_name: "Genérico",
      local_stock: 3,
      web_stock: 3,
      variants: [],
    },
  ],
};

const renderStockWorkspace = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ErpAuthContext.Provider value={auth}>
        <WebStockWorkspace />
      </ErpAuthContext.Provider>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listWebPublicationState).mockResolvedValue(baseState);
  vi.mocked(setWebStockDisplayDefault).mockResolvedValue();
  vi.mocked(setProductWebStockDisplayMode).mockResolvedValue();
  vi.mocked(setLocationWebStockContribution).mockResolvedValue();
});

describe("WebStockWorkspace", () => {
  it("pide otra página y vuelve al comienzo con un nuevo SKU", async () => {
    const listing = vi.mocked(listWebPublicationState);
    listing.mockResolvedValueOnce({ ...baseState, nextOffset: 50 })
      .mockResolvedValueOnce({ ...baseState, products: [] })
      .mockResolvedValueOnce({ ...baseState, products: [] });

    renderStockWorkspace();
    fireEvent.click(await screen.findByRole("button", { name: "Cargar más" }));
    await waitFor(() => expect(listing).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 50, search: "" })));

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ABC-123" } });
    await waitFor(() => expect(listing).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, search: "ABC-123" })));
  });

  it("muestra vista previa de los 3 modos y guarda cambios en el modo global", async () => {
    renderStockWorkspace();

    const row1 = (await screen.findByText("Auriculares Bluetooth Pro")).closest("tr") as HTMLElement;
    const row2 = screen.getByText("Funda Silicona").closest("tr") as HTMLElement;
    const row3 = screen.getByText("Cable USB-C").closest("tr") as HTMLElement;
    expect(within(row1).getByText("4 disp.")).toBeInTheDocument();
    expect(within(row2).getByText("Disponible")).toBeInTheDocument();
    expect(within(row3).getByText("No se muestra")).toBeInTheDocument();

    // Cambiar global a "Solo disponible / sin stock"
    fireEvent.click(screen.getByRole("radio", { name: /Solo disponible \/ sin stock/i }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar modo global" }));
    await waitFor(() => expect(setWebStockDisplayDefault).toHaveBeenCalledWith("availability"));

    // Cambiar global a "No mostrar stock"
    fireEvent.click(screen.getByRole("radio", { name: /No mostrar stock/i }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar modo global" }));
    await waitFor(() => expect(setWebStockDisplayDefault).toHaveBeenCalledWith("hidden"));

    // Volver a "Stock real del sistema"
    fireEvent.click(screen.getByRole("radio", { name: /Stock real del sistema/i }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar modo global" }));
    await waitFor(() => expect(setWebStockDisplayDefault).toHaveBeenCalledWith("exact"));
  });

  it("permite sobrescribir los 3 modos por producto y activar depósitos web", async () => {
    renderStockWorkspace();

    const select = await screen.findByLabelText("Modo de stock web para Auriculares Bluetooth Pro");
    fireEvent.change(select, { target: { value: "availability" } });
    await waitFor(() =>
      expect(setProductWebStockDisplayMode).toHaveBeenCalledWith("prod-1", "availability"),
    );

    fireEvent.change(select, { target: { value: "hidden" } });
    await waitFor(() =>
      expect(setProductWebStockDisplayMode).toHaveBeenCalledWith("prod-1", "hidden"),
    );

    fireEvent.change(select, { target: { value: "inherit" } });
    await waitFor(() =>
      expect(setProductWebStockDisplayMode).toHaveBeenCalledWith("prod-1", null),
    );

    const depSwitch = screen.getByRole("switch", { name: "Depósito interno" });
    expect(depSwitch).not.toBeChecked();
    fireEvent.click(depSwitch);
    await waitFor(() => expect(setLocationWebStockContribution).toHaveBeenCalledWith("loc-2", true));
  });
});

it("identifica y protege el depósito de la tienda sin bloquear los demás", async () => {
  vi.mocked(listWebPublicationState).mockResolvedValue({
    ...baseState,
    locations: baseState.locations.map((loc) => ({ ...loc, is_online_integration: loc.id === "loc-1" })),
  });
  renderStockWorkspace();
  const locked = await screen.findByRole("switch", { name: "Salón principal" });
  expect(screen.getByText("Tienda online")).toBeInTheDocument();
  expect(locked).toBeChecked();
  expect(locked).toBeDisabled();
  fireEvent.click(locked);
  expect(setLocationWebStockContribution).not.toHaveBeenCalled();
  expect(screen.getByRole("switch", { name: "Depósito interno" })).toBeEnabled();
});
