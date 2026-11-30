import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InstallmentPlanSettings } from "./InstallmentPlanSettings";
import { listPaymentPlans, savePaymentPlan } from "./installmentPlans";
vi.mock("../../auth/ErpAuthContext", () => ({ useErpAuth: () => ({ hasPermission: () => true }) }));
vi.mock("./installmentPlans", () => ({ listPaymentPlans: vi.fn(), savePaymentPlan: vi.fn() }));
const method = "10000000-0000-4000-8000-000000000001";
const plan = { id: "10000000-0000-4000-8000-000000000002", installment_count: 3,
  surcharge_percent: 10, label: null, is_active: true };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listPaymentPlans).mockResolvedValue([{ id: method, code: "CARD", name: "Crédito", settlement_kind: "card",
    installment_plans: [plan] }]);
  vi.mocked(savePaymentPlan).mockResolvedValue();
});
describe("Planes de cuotas", () => {
  it("agrega, edita y desactiva planes", async () => {
    render(<InstallmentPlanSettings />);
    await screen.findByRole("heading", { name: "Crédito" });
    fireEvent.click(screen.getByRole("button", { name: "Agregar plan para Crédito" }));
    fireEvent.change(screen.getByLabelText("Cantidad de cuotas"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Recargo %"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar plan" }));
    await waitFor(() => expect(savePaymentPlan).toHaveBeenCalledWith(method, 6, 15, true));
    await waitFor(() => expect(screen.queryByLabelText("Cantidad de cuotas")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Editar 3 cuotas" }));
    expect(screen.getByLabelText("Cantidad de cuotas")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Recargo %"), { target: { value: "12.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar plan" }));
    await waitFor(() => expect(savePaymentPlan).toHaveBeenCalledWith(method, 3, 12.5, true));
    await waitFor(() => expect(screen.queryByLabelText("Cantidad de cuotas")).not.toBeInTheDocument());
    const section = within(screen.getByRole("region", { name: "Planes de cuotas" }));
    fireEvent.click(section.getByRole("button", { name: "Desactivar 3 cuotas" }));
    await waitFor(() => expect(savePaymentPlan).toHaveBeenCalledWith(method, 3, 10, false));
  });
});
