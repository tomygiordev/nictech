import { afterEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ createClient: vi.fn(), verify: vi.fn() }));
vi.mock("./client", () => ({ createClient: mock.createClient }));
vi.mock("./signature", () => ({ verifyMercadoPagoSignature: mock.verify }));

const org = "10000000-0000-0000-0000-000000000001";
const order = "11111111-1111-4111-8111-111111111111";
const product = "22222222-2222-4222-8222-222222222222";

async function notify(orderStatus: string, paymentStatus: string, paused = false, failingRpc?: string) {
  let handler: ((request: Request) => Promise<Response>) | undefined;
  const env: Record<string, string> = {
    SUPABASE_URL: "http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY: "test-key",
    MERCADOPAGO_ACCESS_TOKEN: "test-token",
    MERCADOPAGO_WEBHOOK_SECRET: "test-secret",
    ERP_ORGANIZATION_ID: org,
    ERP_BRANCH_ID: org,
    ERP_STOREFRONT_LOCATION_ID: org,
    ERP_STORE_EXCHANGE_SNAPSHOT_ID: org,
    ERP_MERCADOPAGO_PAYMENT_METHOD_ID: org,
    ERP_CHECKOUT_PAUSED: String(paused),
  };
  vi.stubGlobal("Deno", {
    env: { get: (key: string) => env[key] },
    serve: (callback: typeof handler) => { handler = callback; },
  });
  const fetchMock = vi.fn().mockResolvedValue(Response.json({
    id: 123, external_reference: order, transaction_amount: 50, currency_id: "ARS", status: paymentStatus,
    metadata: { checkout_id: order }, date_approved: "2026-11-30T12:00:00Z",
  }));
  vi.stubGlobal("fetch", fetchMock);
  mock.verify.mockResolvedValue(true);
  const update = vi.fn(() => query);
  const rpc = vi.fn(async (name: string) => ({
    data: name === "process_mercadopago_payment" ? { requires_manual_reconciliation: true }
      : name === "record_cancelled_storefront_payment",
    error: name === failingRpc ? { message: "falla simulada" } : null,
  }));
  const query = {
    eq: () => query,
    neq: () => query,
    select: () => query,
    update,
    single: async () => ({
      data: {
        id: order, status: orderStatus, total: 50, stock_decremented: false, payer: {},
        items: [{ product_id: product, quantity: 1, unit_price: 50, title: "Producto" }],
      },
      error: null,
    }),
  };
  mock.createClient.mockReturnValue({ from: () => query, schema: () => ({ rpc }) });
  await import("./index");
  if (!handler) throw new Error("No se registró el webhook de prueba");
  const response = await handler(new Request("http://localhost/webhook?type=payment&data.id=123", {
    headers: { "x-request-id": "notification" },
  }));
  return { response, rpc, update, fetchMock };
}

describe("pagos de pedidos cancelados", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("registra el aprobado para conciliación aun con la tienda pausada y no intenta asentar", async () => {
    const { response, rpc, update, fetchMock } = await notify("cancelled", "approved", true);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ requires_manual_reconciliation: true });
    expect(rpc).toHaveBeenCalledWith("record_cancelled_storefront_payment", {
      p_org: org, p_order: order, p_payment: "123", p_total: 50,
    });
    expect(rpc.mock.calls.map(([name]) => name)).not.toContain("process_mercadopago_payment");
    expect(update).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("no reabre un pedido cancelado con una notificación pendiente", async () => {
    const { response, update } = await notify("cancelled", "pending");
    expect(await response.json()).toMatchObject({ status: "cancelled" });
    expect(update).not.toHaveBeenCalled();
  });

  it("no envía confirmación de compra cuando el asiento detecta una cancelación concurrente", async () => {
    const { response, rpc, fetchMock } = await notify("pending", "approved");
    expect(await response.json()).toMatchObject({ requires_manual_reconciliation: true });
    expect(rpc.mock.calls.map(([name]) => name)).toContain("process_mercadopago_payment");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it("libera la reserva solo cuando el pago se cancela (cierra el pedido)", async () => {
    const { response, rpc, update } = await notify("pending", "cancelled");
    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
    expect(rpc).toHaveBeenCalledWith("release_web_checkout_reservation", { p_org: org, p_order: order });
  });

  it("conserva la reserva ante un pago rechazado: la preferencia sigue pagable para reintentar con otra tarjeta", async () => {
    const { response, rpc, update } = await notify("pending", "rejected");
    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "rejected" }));
    expect(rpc.mock.calls.map(([name]) => name)).not.toContain("release_web_checkout_reservation");
  });

  it("no libera la reserva con un pago pendiente ni en el aprobado, que la consume la base al asentar la venta", async () => {
    const pending = await notify("pending", "pending");
    expect(pending.rpc.mock.calls.map(([name]) => name)).not.toContain("release_web_checkout_reservation");
    vi.resetModules();
    const approved = await notify("pending", "approved");
    const names = approved.rpc.mock.calls.map(([name]) => name);
    expect(names).toContain("process_mercadopago_payment");
    expect(names).not.toContain("release_web_checkout_reservation");
  });

  it("reintenta la notificación si no pudo liberar la reserva", async () => {
    const failing = await notify("pending", "cancelled", false, "release_web_checkout_reservation");
    expect(failing.response.status).toBe(500);
  });
});
