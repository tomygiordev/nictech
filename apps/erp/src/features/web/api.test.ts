import { beforeEach, describe, expect, it, vi } from "vitest";
import { listWebPublicationState, WEB_PRODUCTS_PAGE_SIZE, WEB_PRODUCTS_SELECT } from "./api";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  or: vi.fn(),
  range: vi.fn(),
}));

vi.mock("../../lib/supabase", () => ({ supabase: { from: mocks.from } }));

beforeEach(() => {
  vi.resetAllMocks();
  const products = { select: mocks.select, eq: mocks.eq, order: mocks.order, or: mocks.or, range: mocks.range };
  mocks.select.mockReturnValue(products);
  mocks.eq.mockReturnValue(products);
  mocks.order.mockReturnValue(products);
  mocks.or.mockReturnValue(products);
  mocks.from.mockImplementation((table: string) => {
    if (table === "products") return products;
    if (table === "locations") {
      return { select: () => ({ eq: () => ({ order: async () => ({ data: [], error: null }) }) }) };
    }
    return { select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) };
  });
});

describe("consulta del catálogo web", () => {
  it("desambigua las relaciones de categoría y marca", () => {
    expect(WEB_PRODUCTS_SELECT).toContain("product_categories!products_category_organization_fk(name)");
    expect(WEB_PRODUCTS_SELECT).toContain("brands!products_brand_organization_fk(name)");
  });

  it("busca nombre interno, nombre público y SKU antes de pedir un rango estable", async () => {
    mocks.range.mockResolvedValue({
      data: Array.from({ length: WEB_PRODUCTS_PAGE_SIZE + 1 }, (_, index) => ({ id: `prod-${index}` })),
      error: null,
    });
    const page = await listWebPublicationState({ offset: 500, search: ' Cargador, 20W ' });
    expect(mocks.select).toHaveBeenCalledWith(WEB_PRODUCTS_SELECT);
    expect(mocks.or).toHaveBeenCalledWith(
      'internal_name.ilike."%Cargador, 20W%",public_name.ilike."%Cargador, 20W%",internal_code.ilike."%Cargador, 20W%"',
    );
    expect(mocks.order).toHaveBeenLastCalledWith("id", { ascending: true });
    expect(mocks.range).toHaveBeenCalledWith(500, 500 + WEB_PRODUCTS_PAGE_SIZE);
    expect(page.products).toHaveLength(WEB_PRODUCTS_PAGE_SIZE);
    expect(page.nextOffset).toBe(500 + WEB_PRODUCTS_PAGE_SIZE);
  });
});
