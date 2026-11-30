import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), insert: vi.fn() }));
vi.mock('./client', () => ({ createClient: mocks.createClient }));

const productId = '11111111-1111-4111-8111-111111111111';

describe('create-mercadopago-preference', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.clearAllMocks();
  });

  async function setup(allowed: boolean, expectedTotal: number, provider?: Response, cancelled = true) {
    let handler: ((request: Request) => Promise<Response>) | undefined;
    vi.stubGlobal('Deno', {
      env: { get: (key: string) => ({
        MERCADOPAGO_ACCESS_TOKEN: 'local-test',
        SUPABASE_URL: 'http://localhost:54321',
        SUPABASE_SERVICE_ROLE_KEY: 'local-test',
        ERP_ORGANIZATION_ID: '22222222-2222-4222-8222-222222222222',
        ERP_STOREFRONT_LOCATION_ID: '44444444-4444-4444-8444-444444444444',
        ERP_MERCADOPAGO_PAYMENT_METHOD_ID: '55555555-5555-4555-8555-555555555555',
        ERP_BRANCH_ID: '66666666-6666-4666-8666-666666666666',
        ERP_STORE_EXCHANGE_SNAPSHOT_ID: '77777777-7777-4777-8777-777777777777',

      } as Record<string, string>)[key] },
      serve: (callback: typeof handler) => { handler = callback; },
    });
    const query = (data: unknown) => {
      const result = { data, error: null };
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        neq: () => builder,
        is: vi.fn(() => builder),
        single: async () => result,
        maybeSingle: async () => cancelled ? result : { data: null, error: null },
        then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
      };
      return builder;
    };
    const orderUpdate = query({ id: '33333333-3333-4333-8333-333333333333' });
    const update = vi.fn(() => orderUpdate);
    const rpc = vi.fn(async (name: string) => ({
      data: name === 'check_web_payment_preconditions' ? allowed : { final_price_ars: 125 },
      error: null,
    }));
    mocks.insert.mockResolvedValue({ error: null });
    mocks.createClient.mockReturnValue({
      from: (table: string) => {
        if (table === 'orders') return { insert: mocks.insert, update };
        if (table === 'products') return query([{ id: productId, name: 'Producto', image_url: null }]);
        return query([]);
      },
      schema: () => ({
        from: () => query([{ id: productId, inventory_tracking: 'quantity' }]),
        rpc,
      }),
    });
    const fetchMock = vi.fn().mockResolvedValue(provider);
    vi.stubGlobal('fetch', fetchMock);
    await import('./index');
    expect(handler).toBeDefined();
    const response = await handler!(new Request('http://localhost/functions/v1/create-mercadopago-preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        checkout_id: '33333333-3333-4333-8333-333333333333',
        expected_total: expectedTotal,
        items: [{ id: productId, quantity: 1 }],
        payer: { name: 'Prueba', email: 'test@example.test', phone: '123456', dni: '12345678', address: 'Retiro' },
      }),
    }));
    return { response, fetchMock, rpc, update, orderUpdate };
  }

  it('responde 409 antes de insertar la orden si cambia el total', async () => {
    const { response, fetchMock } = await setup(true, 100);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      total: 125,
      items: [{ product_id: productId, variant_id: null, unit_price: 125 }],
    });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('no crea pedido ni preferencia si fallan las precondiciones del depósito o el medio', async () => {
    const { response, fetchMock, rpc } = await setup(false, 125);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'No se puede iniciar el pago. Intentá más tarde o contactá al local.' });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('check_web_payment_preconditions', expect.objectContaining({
      p_location: '44444444-4444-4444-8444-444444444444',
      p_method: '55555555-5555-4555-8555-555555555555',
      p_items: [expect.objectContaining({ product_id: productId, quantity: 1 })],
    }));
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('registra el ID y el vencimiento de la preferencia antes de devolver la URL de pago', async () => {
    const url = 'https://example.test/pago';
    const expiry = new Date(Date.now() + 25 * 60 * 60 * 1000).toISOString();
    const preference = { id: 'pref-123', init_point: url, expires: true, expiration_date_to: expiry };
    const { response, update, fetchMock } = await setup(true, 125, Response.json(preference));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 'pref-123', init_point: url });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      mercadopago_preference_id: 'pref-123', mercadopago_preference_expires_at: expiry,
    }));
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.expires).toBe(true);
    expect(sent.date_of_expiration).toBe(sent.expiration_date_to);
    expect(Date.parse(sent.expiration_date_to) - Date.parse(sent.expiration_date_from)).toBe(24 * 60 * 60 * 1000);
    expect(mocks.insert.mock.invocationCallOrder[0]).toBeLessThan(fetchMock.mock.invocationCallOrder[0]);
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0]);
  });

  it('cancela solamente el intento sin pago ni preferencia frente a un rechazo definitivo', async () => {
    const { response, update, orderUpdate } = await setup(true, 125, new Response('Solicitud incorrecta', { status: 400 }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ attempt_closed: true });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }));
    expect(orderUpdate.is).toHaveBeenCalledWith('payment_id', null);
    expect(orderUpdate.is).toHaveBeenCalledWith('mercadopago_preference_id', null);
  });

  it('no cambia la identidad del intento ante un rechazo incierto o una cancelación sin fila actualizada', async () => {
    const transient = await setup(true, 125, new Response('No disponible', { status: 502 }));
    expect(await transient.response.json()).not.toHaveProperty('attempt_closed');
    expect(transient.update).not.toHaveBeenCalled();
    vi.resetModules();
    const race = await setup(true, 125, new Response('Solicitud incorrecta', { status: 400 }), false);
    expect(await race.response.json()).not.toHaveProperty('attempt_closed');
  });

  it('no entrega una URL si el proveedor no confirma vencimiento', async () => {
    const { response, update } = await setup(true, 125, Response.json({ id: 'pref-sin-vence', init_point: 'https://example.test' }));
    expect(response.status).toBe(400);
    expect(await response.json()).not.toHaveProperty('init_point');
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      mercadopago_preference_id: 'pref-sin-vence', mercadopago_preference_expires_at: null,
    }));
  });
});
