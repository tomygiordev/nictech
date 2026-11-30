import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErpAuthContext, type ErpAuthContextValue } from "../../auth/ErpAuthContext";
import { WebSettingsSection } from "./WebSettingsSection";

vi.mock("../web/api", () => ({
  listWebSettingsSummary: vi.fn().mockResolvedValue(null),
  webSettingsSummaryQueryKey: () => ["web-summary"],
}));

function setup(permissions: string[]) {
  const auth = { organizationId: "org", hasPermission: (code: string) => permissions.includes(code) } as ErpAuthContextValue;
  return render(<QueryClientProvider client={new QueryClient()}><ErpAuthContext.Provider value={auth}>
    <WebSettingsSection onSelectModule={vi.fn()} />
  </ErpAuthContext.Provider></QueryClientProvider>);
}

describe("accesos web", () => {
  it("usa web.manage para los tres módulos web y orders.view para pedidos", () => {
    setup(["web.manage"]);
    expect(screen.getByRole("button", { name: "Ir al catálogo web" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Ir a precios web" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Ir a publicación de stock" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Ir a pedidos online" })).toBeDisabled();
  });
  it("no habilita módulos web con permisos internos solamente", () => {
    setup(["catalog.view", "stock.view", "pricing.view", "orders.view"]);
    expect(screen.getByRole("button", { name: "Ir al catálogo web" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ir a precios web" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ir a publicación de stock" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ir a pedidos online" })).toBeEnabled();
  });
});
