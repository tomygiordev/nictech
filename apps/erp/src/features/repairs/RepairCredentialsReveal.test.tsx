import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RepairCredentialsReveal } from "./RepairCredentialsReveal";
import { getRepairCredentials } from "./api";

vi.mock("./api", () => ({ getRepairCredentials: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("consulta de credenciales", () => {
  it("no expone el botón sin permiso", () => {
    render(<RepairCredentialsReveal orderId="1" allowed={false} />);
    expect(screen.queryByRole("button", { name: "Ver contraseña" })).not.toBeInTheDocument();
  });
  it("oculta el secreto después de 30 segundos", async () => {
    vi.useFakeTimers();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(getRepairCredentials).mockResolvedValue({ kind: "pin", value: "1234" });
    render(<RepairCredentialsReveal orderId="1" allowed />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Ver contraseña" }));
    });
    expect(screen.getByText("1234")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText("Se oculta en 29 segundos.")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(29000);
    });
    expect(screen.queryByText("1234")).not.toBeInTheDocument();
  });
});
