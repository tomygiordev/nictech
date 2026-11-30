import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRepairQuote, type CreateQuoteInput } from "./api";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../../lib/supabase", () => ({ supabase: { rpc } }));

const input: CreateQuoteInput = {
  repairOrderId: "order-1",
  currencyCode: "ARS",
  lines: [{ kind: "free_concept", description: "Diagnóstico", quantity: 1, unit_price: 100 }],
};

beforeEach(() => vi.resetAllMocks());

describe("createRepairQuote", () => {
  it("usa el snapshot resuelto para crear el presupuesto", async () => {
    rpc.mockResolvedValueOnce({ data: "snapshot-1", error: null });
    rpc.mockResolvedValueOnce({ data: "quote-1", error: null });
    await expect(createRepairQuote(input)).resolves.toBe("quote-1");
    expect(rpc).toHaveBeenNthCalledWith(1, "get_quote_exchange_snapshot", {
      target_repair_order_id: "order-1", quote_currency: "ARS",
    });
    expect(rpc).toHaveBeenNthCalledWith(2, "create_repair_quote_version", expect.objectContaining({
      target_exchange_snapshot_id: "snapshot-1", target_repair_order_id: "order-1", quote_currency: "ARS",
    }));
  });

  it("informa cuando no existe cotización FX", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(createRepairQuote(input)).rejects.toThrow("No hay una cotización FX aprobada para ARS");
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("distingue falta de permiso de falta de cotización", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "permission denied" } });
    await expect(createRepairQuote(input)).rejects.toThrow("Necesitás permiso para gestionar presupuestos");
    expect(rpc).toHaveBeenCalledOnce();
  });
});
