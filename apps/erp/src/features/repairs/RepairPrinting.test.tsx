import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import QRCode from "qrcode";
import { recordRepairLabelPrint } from "./api";
import { printRepairReceipt, printRepairSticker } from "./printing";
import { RepairReceiptPrint, type RepairPrintData } from "./RepairReceiptPrint";
import { RepairStickerPrint } from "./RepairStickerPrint";

vi.mock("./api", () => ({ recordRepairLabelPrint: vi.fn() }));
vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn().mockResolvedValue("data:image/png;base64,QR") } }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const data: RepairPrintData = {
  orderId: "id",
  orderCode: "REP-42",
  trackingCode: "ABCD-EFGH",
  openedAt: "2026-11-28T12:00:00Z",
  shopName: "Nictech",
  branchName: "Centro",
  customerName: "Ana",
  equipment: "Notebook Lenovo",
  fault: "No enciende",
  accessories: [],
  condition: "Rayada",
  checklist: "Pantalla: falla",
};

describe("impresión de taller", () => {
  it("incluye QR, código y checklist sin imprimir contraseñas", () => {
    render(<RepairReceiptPrint data={data} qr="data:image/png;base64,QR" />);
    expect(screen.getByText("REP-42")).toBeInTheDocument();
    expect(screen.getByText("Pantalla: falla", { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "QR de seguimiento" })).toHaveAttribute(
      "src",
      "data:image/png;base64,QR",
    );
    expect(document.body).not.toHaveTextContent(/contraseña|patrón/i);
  });

  it("muestra el código y QR en el sticker", () => {
    render(<RepairStickerPrint data={data} qr="data:image/png;base64,QR" />);
    expect(screen.getByText("REP-42")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "QR de orden" })).toBeInTheDocument();
  });

  it("registra la impresión del sticker sin bloquear si falla el registro", async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window);
    vi.spyOn(window, "print").mockImplementation(() => undefined);
    vi.spyOn(window, "focus").mockImplementation(() => undefined);
    vi.stubGlobal("Image", Image);
    Object.defineProperty(HTMLImageElement.prototype, "decode", {
      configurable: true,
      value: () => Promise.resolve(),
    });
    vi.mocked(recordRepairLabelPrint).mockRejectedValue(new Error("sin permiso"));
    expect(await printRepairSticker(data)).toContain("no se pudo registrar");
    expect(recordRepairLabelPrint).toHaveBeenCalledWith("id", "repair_sticker", 1, "50x25mm");
  });

  it("genera el QR de seguimiento con el código público", async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window);
    vi.spyOn(window, "print").mockImplementation(() => undefined);
    vi.spyOn(window, "focus").mockImplementation(() => undefined);
    await printRepairReceipt(data, "58mm");
    expect(QRCode.toDataURL).toHaveBeenCalledWith("https://nictech.com.ar/seguimiento?codigo=ABCD-EFGH", {
      margin: 1,
    });
  });
});
