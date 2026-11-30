import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPcBuildRevision, listPcBuildFormOptions } from "./api";

const mock = vi.hoisted(() => ({
  queries: [] as Array<{ table: string; filters: string[] }>,
  rpc: vi.fn(),
}));

vi.mock("../../lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      const entry = { table, filters: [] as string[] };
      mock.queries.push(entry);
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          entry.filters.push(`${column}=${String(value)}`);
          return chain;
        },
        neq: (column: string, value: unknown) => {
          entry.filters.push(`${column}!=${String(value)}`);
          return chain;
        },
        order: () => Promise.resolve({ data: [], error: null }),
      };
      return chain;
    },
    rpc: (fn: string, params: unknown) => mock.rpc(fn, params),
  },
}));

beforeEach(() => {
  mock.queries = [];
  mock.rpc.mockReset();
});

describe("pcbuilds api", () => {
  it("filtra opciones activas y solo productos con seguimiento de stock", async () => {
    await listPcBuildFormOptions();

    expect(mock.queries).toEqual([
      { table: "branches", filters: ["is_active=true"] },
      { table: "customers", filters: ["is_active=true"] },
      {
        table: "products",
        filters: ["is_active=true", "item_kind=product", "inventory_tracking!=none"],
      },
      { table: "locations", filters: ["is_active=true"] },
    ]);
  });

  it("rechaza crear revisión sin specVersionId ni ruleSetVersionId antes de llamar al RPC", async () => {
    await expect(
      createPcBuildRevision({
        projectId: "44444444-4444-4444-8444-444444444444",
        specVersionId: null,
        ruleSetVersionId: null,
        components: [{ slot_code: "cpu", product_id: "33333333-3333-4333-8333-333333333333", quantity: "1" }],
      }),
    ).rejects.toThrow("La revisión requiere versiones de especificación y reglas de compatibilidad.");
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
