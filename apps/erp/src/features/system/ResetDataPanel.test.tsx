import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResetDataPanel } from "./ResetDataPanel";

const mock = vi.hoisted(() => ({
  hasPermission: vi.fn(),
  createClient: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  getSession: vi.fn(),
  from: vi.fn(),
  issue: vi.fn(),
  reset: vi.fn(),
  publication: vi.fn(),
  resume: vi.fn(),
  pendingOrders: vi.fn(),
  cancelOrder: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: mock.createClient }));
vi.mock("../../lib/supabase", () => ({
  configResult: { ok: true, config: { url: "https://mock.invalid", publishableKey: "mock" } },
  supabase: { auth: { getSession: mock.getSession }, from: mock.from, rpc: (name: string, args: unknown) => {
    if (name === "get_reset_web_publication_paused") return mock.publication();
    if (name === "resume_reset_web_publication") return mock.resume();
    if (name === "list_reset_pending_storefront_orders") return mock.pendingOrders();
    if (name === "cancel_reset_pending_storefront_order") return mock.cancelOrder(args);
    return mock.reset(name, args);
  } },
}));
vi.mock("../../auth/ErpAuthContext", () => ({
  useErpAuth: () => ({
    organizationId: "org",
    session: { user: { id: "owner", email: "owner@example.com" } },
    hasPermission: mock.hasPermission,
  }),
}));
vi.mock("./api", () => ({
  getOrganizationProfile: async () => ({ id: "org", display_name: "Mi Local" }),
}));

const phrase = "BORRAR TODOS LOS DATOS DE Mi Local";
const token = "a".repeat(64);
const signInResponse = { error: null, data: { session: { user: { id: "owner" } }, user: { id: "owner" } } };
const renderPanel = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><ResetDataPanel /></QueryClientProvider>);
  return { invalidate };
};
const fill = async (options: { checked?: boolean; phrase?: string; password?: string } = {}) => {
  const phraseInput = await screen.findByLabelText("Frase exacta");
  if (options.checked !== false) fireEvent.click(screen.getByRole("checkbox", { name: /Entiendo/ }));
  fireEvent.change(phraseInput, { target: { value: options.phrase ?? phrase } });
  fireEvent.change(screen.getByLabelText("Motivo del borrado"), { target: { value: "Migración" } });
  fireEvent.change(screen.getByLabelText("Reingresá tu contraseña"), { target: { value: options.password ?? "clave" } });
  const confirm = screen.getByRole("button", { name: "Confirmar borrado" });
  if (!(confirm as HTMLButtonElement).disabled) fireEvent.click(confirm);
  return confirm as HTMLButtonElement;
};

describe("borrado protegido", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.hasPermission.mockImplementation((code: string) => code === "system.reset_data");
    mock.createClient.mockReturnValue({ auth: { signInWithPassword: mock.signIn, signOut: mock.signOut }, rpc: mock.issue });
    mock.signIn.mockResolvedValue(signInResponse);
    mock.signOut.mockResolvedValue({ error: null });
    mock.getSession.mockResolvedValue({ error: null, data: { session: { user: { id: "owner" } } } });
    mock.issue.mockResolvedValue({ error: null, data: token });
    mock.publication.mockResolvedValue({ error: null, data: false });
    mock.pendingOrders.mockResolvedValue({ error: null, data: [] });
    mock.reset.mockImplementation(async () => {
      mock.publication.mockResolvedValue({ error: null, data: true });
      return {
        error: null,
        data: { counts: { sales: 2, customers: 3 }, publication_paused: true, expired_pending_orders: ["preferencia-vencida"] },
      };
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("no se muestra sin permiso", () => {
    mock.hasPermission.mockReturnValue(false);
    renderPanel();
    expect(screen.queryByRole("heading", { name: "Borrar todos los datos operativos" })).not.toBeInTheDocument();
    expect(mock.createClient).not.toHaveBeenCalled();
  });

  it("descarga los cuatro listados con BOM, stock y celdas de texto protegidas, sin borrar", async () => {
    const data: Record<string, Record<string, string | number>[]> = {
      customers: [{ id: "customer", display_name: "=HYPERLINK()" }],
      products: [{ id: "product", internal_name: "Cable", internal_code: "CAB", base_sale_price: 100 }],
      stock_balances: [{ id: "stock", product_id: "product", quantity_on_hand: 12, quantity_reserved: 2 }],
      sales: [{ id: "sale" }],
      repair_orders: [{ id: "repair" }],
    };
    mock.from.mockImplementation((table: string) => {
      const query = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        gt: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockImplementation(async () => ({
          data: query.gt.mock.lastCall?.[1] === "00000000-0000-0000-0000-000000000000" ? data[table] : [], error: null,
        })),
      };
      return query;
    });
    const captureBlob = vi.fn<(blob: Blob) => string>().mockReturnValue("blob:respaldo");
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = captureBlob;
      static revokeObjectURL = vi.fn();
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Descargar respaldo CSV" }));
    expect(await screen.findByText("Se descargó el respaldo CSV.")).toBeInTheDocument();
    const blob = captureBlob.mock.calls[0][0];
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
    expect([...bytes.slice(0, 3)]).toEqual([239, 187, 191]);
    const csv = new TextDecoder().decode(bytes);
    expect(csv).toContain("cliente,customer,,,,'=HYPERLINK()");
    expect(csv).toContain("producto,product,,,CAB,Cable,,,,100,,12,2,");
    expect(csv).toContain("venta,sale,");
    expect(csv).toContain("reparación,repair,");
    expect(mock.reset).not.toHaveBeenCalled();
  });

  it("mantiene el botón rojo deshabilitado hasta completar los cuatro pasos y copia la frase", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderPanel();
    const confirm = await screen.findByRole("button", { name: "Confirmar borrado" });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Entiendo/ }));
    fireEvent.change(screen.getByLabelText("Frase exacta"), { target: { value: phrase } });
    fireEvent.change(screen.getByLabelText("Motivo del borrado"), { target: { value: "Migración" } });
    await waitFor(() => expect(confirm).toBeDisabled());
    fireEvent.change(screen.getByLabelText("Reingresá tu contraseña"), { target: { value: "clave" } });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Copiar frase" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(phrase));
  });

  it("no verifica ni borra sin la casilla marcada", async () => {
    renderPanel();
    const confirm = await fill({ checked: false });
    expect(confirm).toBeDisabled();
    expect(mock.signIn).not.toHaveBeenCalled();
    expect(mock.reset).not.toHaveBeenCalled();
  });

  it("rechaza una frase no exacta, incluso por un espacio", async () => {
    renderPanel();
    const confirm = await fill({ phrase: `${phrase} ` });
    expect(confirm).toBeDisabled();
    expect(mock.signIn).not.toHaveBeenCalled();
    expect(mock.reset).not.toHaveBeenCalled();
  });

  it("no verifica ni borra sin contraseña", async () => {
    renderPanel();
    const confirm = await fill({ password: "" });
    expect(confirm).toBeDisabled();
    expect(mock.signIn).not.toHaveBeenCalled();
    expect(mock.reset).not.toHaveBeenCalled();
  });

  it("una contraseña inválida no altera la sesión ni llama a la RPC", async () => {
    mock.signIn.mockResolvedValueOnce({ error: { message: "Invalid login credentials" }, data: {} });
    renderPanel();
    await fill({ password: "incorrecta" });
    expect(await screen.findByText("No se pudo verificar la contraseña. No se borraron datos.")).toBeInTheDocument();
    expect(mock.signIn).toHaveBeenCalledWith({ email: "owner@example.com", password: "incorrecta" });
    expect(mock.getSession).not.toHaveBeenCalled();
    expect(mock.signOut).not.toHaveBeenCalled();
    expect(mock.issue).not.toHaveBeenCalled();
    expect(mock.reset).not.toHaveBeenCalled();
  });

  it("no borra si cambia la cuenta en la sesión principal mientras se verifica la contraseña", async () => {
    mock.getSession.mockResolvedValueOnce({ error: null, data: { session: { user: { id: "another" } } } });
    renderPanel();
    await fill();
    expect(await screen.findByText("La sesión cambió. Volvé a iniciar el borrado.")).toBeInTheDocument();
    expect(mock.reset).not.toHaveBeenCalled();
  });

  it("no llama al borrado si la sesión efímera no recibe un token válido", async () => {
    mock.issue.mockResolvedValueOnce({ error: null, data: "no-es-un-token" });
    renderPanel();
    await fill();
    expect(await screen.findByText(/No se pudo autorizar el borrado/)).toBeInTheDocument();
    expect(mock.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mock.reset).not.toHaveBeenCalled();
  });

  it("emite con sesión aislada, la cierra antes de borrar con la principal y muestra la pausa", async () => {
    const { invalidate } = renderPanel();
    await fill();
    expect(await screen.findByText("Borrado completado: 5 filas eliminadas.")).toBeInTheDocument();
    expect(mock.createClient).toHaveBeenCalledWith("https://mock.invalid", "mock", expect.objectContaining({
      auth: expect.objectContaining({ persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }),
    }));
    expect(mock.issue).toHaveBeenCalledExactlyOnceWith("issue_data_reset_challenge", {});
    expect(mock.reset).toHaveBeenCalledWith("reset_organization_operational_data", {
      p_confirmation_phrase: phrase, p_operation_reason: "Migración", p_challenge_token: token,
    });
    expect(mock.signIn.mock.invocationCallOrder[0]).toBeLessThan(mock.issue.mock.invocationCallOrder[0]);
    expect(mock.issue.mock.invocationCallOrder[0]).toBeLessThan(mock.signOut.mock.invocationCallOrder[0]);
    expect(mock.signOut.mock.invocationCallOrder[0]).toBeLessThan(mock.reset.mock.invocationCallOrder[0]);
    expect(mock.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(screen.getByText("sales")).toBeInTheDocument();
    expect(screen.getByText("customers")).toBeInTheDocument();
    expect(screen.getByText("Pedidos pendientes vencidos hace más de 72 h que se cancelaron: 1")).toBeInTheDocument();
    expect(screen.getByText("preferencia-vencida")).toBeInTheDocument();
    expect(screen.getByText(/La publicación web está pausada/)).toBeInTheDocument();
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
  });

  it("mantiene la pausa y nombra el depósito de tienda si no hay una unidad comprable", async () => {
    const message = "Cargá stock en el depósito de la tienda online (Depósito Centro) antes de reactivar";
    mock.publication.mockResolvedValue({ error: null, data: true });
    mock.resume.mockResolvedValue({ error: { message } });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Reactivar publicación web" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByText(/La publicación web está pausada/)).toBeInTheDocument();
    expect(screen.queryByText("Publicación web reactivada.")).not.toBeInTheDocument();
  });

  it("lista el pedido sin vencimiento y exige la confirmación de Mercado Pago antes de cancelarlo", async () => {
    mock.pendingOrders.mockResolvedValue({
      error: null, data: [{ id: "pedido-historico", created_at: "2026-11-15T12:00:00Z" }],
    });
    mock.cancelOrder.mockImplementation(async () => {
      mock.pendingOrders.mockResolvedValue({ error: null, data: [] });
      return { error: null };
    });
    renderPanel();
    const start = await screen.findByRole("button", { name: "Cancelar pedido pendiente" });
    expect(screen.getByText("pedido-h")).toHaveAttribute("title", "pedido-historico");
    expect(screen.getByRole("columnheader", { name: "Fecha" })).toBeInTheDocument();
    fireEvent.click(start);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Verificá en Mercado Pago que no se haya pagado: si se paga después, va a conciliación manual",
    );
    expect(mock.cancelOrder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar cancelación" }));
    expect(await screen.findByText("Pedido pendiente cancelado.")).toBeInTheDocument();
    expect(mock.cancelOrder).toHaveBeenCalledExactlyOnceWith({ p_order: "pedido-historico", p_confirmed: true });
    expect(screen.queryByText("pedido-h")).not.toBeInTheDocument();
    expect(mock.reset).not.toHaveBeenCalled();
  });

  it("permite reactivar la publicación pausada en una visita posterior", async () => {
    mock.publication.mockResolvedValue({ error: null, data: true });
    mock.resume.mockImplementation(async () => {
      mock.publication.mockResolvedValue({ error: null, data: false });
      return { error: null };
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Reactivar publicación web" }));
    expect(await screen.findByText("Publicación web reactivada.")).toBeInTheDocument();
    expect(mock.resume).toHaveBeenCalledTimes(1);
  });
});
