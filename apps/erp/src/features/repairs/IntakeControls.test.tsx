import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PatternLock } from "./PatternLock";
import { IntakeChecklist, type ChecklistResult } from "./IntakeChecklist";
import { intakeFormSchema } from "./schemas";
import { RepairPhotosField } from "./RepairPhotosField";

describe("controles de ingreso", () => {
  it("arma y borra el patrón sin repetir puntos", async () => {
    function Harness() {
      const [value, setValue] = useState<number[]>([]);
      return <PatternLock value={value} onChange={setValue} />;
    }
    render(<Harness />);
    for (const point of [1, 5, 9, 6, 1])
      fireEvent.pointerDown(screen.getByRole("button", { name: `Punto ${point}` }));
    expect(screen.getByText("Secuencia: 1-5-9-6")).toBeInTheDocument();
    expect(document.querySelectorAll(".repair-pattern__lines line")).toHaveLength(3);
    await userEvent.click(screen.getByRole("button", { name: "Borrar" }));
    expect(screen.getByText("Secuencia: Sin puntos")).toBeInTheDocument();
  });
  it("permite ingresar puntos con teclado y muestra el patrón de solo lectura", async () => {
    function Harness() {
      const [value, setValue] = useState<number[]>([]);
      return <PatternLock value={value} onChange={setValue} />;
    }
    const user = userEvent.setup();
    const { unmount } = render(<Harness />);
    screen.getByRole("button", { name: "Punto 1" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Punto 1" })).toHaveAttribute("aria-pressed", "true");
    unmount();
    render(<PatternLock value={[1, 5, 9, 6]} readOnly />);
    expect(screen.getByRole("button", { name: "Punto 1" })).toBeDisabled();
    expect(document.querySelectorAll(".repair-pattern__lines line")).toHaveLength(3);
  });
  it("acepta fotos soltadas y libera sus URL al desmontar", () => {
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:foto");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    function Harness() {
      const [files, setFiles] = useState<File[]>([]);
      return <RepairPhotosField files={files} onChange={setFiles} />;
    }
    const { unmount } = render(<Harness />);
    const file = new File(["foto"], "frente.png", { type: "image/png" });
    fireEvent.drop(screen.getByText(/Agregá hasta 5 fotos/), { dataTransfer: { files: [file] } });
    expect(screen.getByText("1 de 5")).toBeInTheDocument();
    unmount();
    expect(revoke).toHaveBeenCalledWith("blob:foto");
    create.mockRestore();
    revoke.mockRestore();
  });
  it("valida credenciales y el motivo del checklist", () => {
    const base = {
      branchId: "758df8ed-05e9-48bf-a70a-29053d171a10",
      isNewCustomer: false,
      customerId: "c36c881e-d05e-4a81-9b39-f1f959afaf15",
      newCustomerName: "",
      deviceType: "PC",
      deviceBrand: "Otra",
      model: "PC",
      reportedFault: "No enciende",
      serialNumber: "123",
      checklist: {},
      checklistUnable: false,
      checklistReason: "",
      technicianId: "",
      dueAt: "",
    };
    for (const credential of [
      { kind: "pin", value: "123" },
      { kind: "pin", value: "12ab" },
      { kind: "password", value: "" },
      { kind: "pattern", sequence: [1, 2, 3] },
      { kind: "pattern", sequence: [1, 2, 2, 3] },
    ])
      expect(intakeFormSchema.safeParse({ ...base, credential }).success).toBe(false);
    expect(
      intakeFormSchema.safeParse({ ...base, credential: { kind: "pattern", sequence: [1, 5, 9, 6] } })
        .success,
    ).toBe(true);
    expect(
      intakeFormSchema.safeParse({ ...base, credential: { kind: "none" }, checklistUnable: true }).success,
    ).toBe(false);
  });
  it("marca todos los puntos y permite indicar que no se pudo realizar", async () => {
    function Harness() {
      const [results, setResults] = useState<Record<string, ChecklistResult>>({});
      const [unable, setUnable] = useState(false);
      const [reason, setReason] = useState("");
      return (
        <IntakeChecklist
          template={{
            id: "1",
            template_id: "2",
            template_name: "Ingreso",
            template_code: "in",
            kind: "intake",
            version: 1,
            definition: [
              { key: "a", label: "Pantalla" },
              { key: "b", label: "Batería" },
            ],
          }}
          loading={false}
          error={null}
          results={results}
          onChange={setResults}
          unable={unable}
          onUnable={setUnable}
          reason={reason}
          onReason={setReason}
        />
      );
    }
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Marcar todo bien" }));
    expect(screen.getByText("Revisados 2 de 2")).toBeInTheDocument();
    await user.click(screen.getByLabelText("No se pudo realizar el checklist"));
    expect(screen.getByLabelText("Motivo")).toBeInTheDocument();
  });
});
