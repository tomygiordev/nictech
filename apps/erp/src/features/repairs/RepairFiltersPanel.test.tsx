import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RepairFiltersPanel } from "./RepairFiltersPanel";
import {
  emptyRepairFilters,
  matchesRepairFilters,
  UNASSIGNED_TECHNICIAN_FILTER,
} from "./repairFilters";
import type { RepairOrderOverview } from "./api";

const order = {
  id: "rep-1",
  opened_at: "2026-10-01T12:00:00Z",
  assigned_profile_id: "tech-ana",
  assigned_name: "Ana",
  equipment_type: "Celular",
  status_code: "repair",
  status_name: "Reparacion",
  delivery_id: null,
} as RepairOrderOverview;

const deliveredOrder = {
  ...order,
  id: "rep-2",
  assigned_profile_id: null,
  assigned_name: null,
  equipment_type: "Notebook",
  status_code: "ready",
  status_name: "Listo para entregar",
  delivery_id: "deliv-1",
} as RepairOrderOverview;

describe("filtros avanzados de reparaciones", () => {
  it("aplica técnico, fecha de ingreso, tipo de equipo y estado, y limpia el panel", async () => {
    const onApply = vi.fn();
    render(<RepairFiltersPanel repairs={[order, deliveredOrder]} onApply={onApply} />);

    fireEvent.click(screen.getByText("Filtros avanzados"));
    expect(screen.getByRole("option", { name: "En reparación" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Entregado" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Técnico"), { target: { value: "tech-ana" } });
    fireEvent.change(screen.getByLabelText("Ingreso desde"), { target: { value: "2026-10-01" } });
    fireEvent.change(screen.getByLabelText("Ingreso hasta"), { target: { value: "2026-10-02" } });
    fireEvent.change(screen.getByLabelText("Tipo de equipo"), { target: { value: "Celular" } });
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "repair" } });

    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
    const filters = onApply.mock.calls[0][0];
    expect(matchesRepairFilters(order, filters)).toBe(true);
    expect(matchesRepairFilters({ ...order, assigned_profile_id: "tech-other" }, filters)).toBe(false);
    expect(matchesRepairFilters({ ...order, equipment_type: "PC" }, filters)).toBe(false);
    expect(matchesRepairFilters({ ...order, status_code: "ready" }, filters)).toBe(false);
    expect(matchesRepairFilters({ ...order, opened_at: "2026-09-01T12:00:00Z" }, filters)).toBe(false);

    // Entregado se distingue de listo sin entregar
    expect(matchesRepairFilters(deliveredOrder, { ...emptyRepairFilters, status: "delivered" })).toBe(true);
    expect(matchesRepairFilters(deliveredOrder, { ...emptyRepairFilters, status: "ready" })).toBe(false);
    expect(
      matchesRepairFilters(deliveredOrder, {
        ...emptyRepairFilters,
        technician: UNASSIGNED_TECHNICIAN_FILTER,
      }),
    ).toBe(true);

    expect(screen.getByText("4 activos")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Limpiar" }));
    expect(onApply).toHaveBeenLastCalledWith(emptyRepairFilters);
    expect(screen.queryByText("4 activos")).not.toBeInTheDocument();
  });

  it("valida que la fecha desde no sea posterior a la fecha hasta", async () => {
    const onApply = vi.fn();
    render(<RepairFiltersPanel repairs={[order]} onApply={onApply} />);

    fireEvent.click(screen.getByText("Filtros avanzados"));
    fireEvent.change(screen.getByLabelText("Ingreso desde"), { target: { value: "2026-10-10" } });
    fireEvent.change(screen.getByLabelText("Ingreso hasta"), { target: { value: "2026-10-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(
      await screen.findByText("La fecha desde debe ser anterior o igual a la fecha hasta."),
    ).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
  });
});
