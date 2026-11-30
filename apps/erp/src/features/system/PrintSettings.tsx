import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  getReceiptFormat,
  getStickerFormat,
  receiptFormatKey,
  stickerFormatKey,
} from "../repairs/printing";
import {
  printSettingsSchema,
  STICKER_FORMAT_PRESETS,
  type PrintSettingsValues,
} from "./printSettingsSchema";

export function PrintSettings() {
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const form = useForm<PrintSettingsValues>({
    resolver: zodResolver(printSettingsSchema),
    defaultValues: {
      receipt: getReceiptFormat(),
      sticker: getStickerFormat(),
    },
  });

  const currentSticker = form.watch("sticker");

  const submit = form.handleSubmit((values) => {
    localStorage.setItem(receiptFormatKey, values.receipt);
    localStorage.setItem(stickerFormatKey, values.sticker);
    setStatusMessage("Preferencias de impresión guardadas en este equipo.");
  });

  return (
    <section className="flow-card" aria-labelledby="print-settings-title">
      <div className="flow-card__header">
        <div>
          <h2 id="print-settings-title" className="flow-card__title">Impresión</h2>
          <p className="flow-card__subtitle">
            Definí el papel de comprobantes de taller y las medidas de etiquetas QR para este puesto.
          </p>
        </div>
      </div>

      <form onSubmit={(event) => void submit(event)} noValidate>
        <div className="erp-form-row">
          <div className="erp-form-group">
            <label htmlFor="print-receipt-format" className="erp-form-label">
              Comprobante de taller
            </label>
            <select
              id="print-receipt-format"
              className="erp-form-select"
              {...form.register("receipt")}
            >
              <option value="58mm">Ticket térmico 58mm</option>
              <option value="80mm">Ticket térmico 80mm</option>
              <option value="A4">Hoja A4</option>
            </select>
          </div>

          <div className="erp-form-group">
            <label htmlFor="print-sticker-format" className="erp-form-label">
              Etiqueta QR
            </label>
            <input
              id="print-sticker-format"
              className="erp-form-input"
              placeholder="50x25mm"
              {...form.register("sticker")}
            />
            {form.formState.errors.sticker && (
              <p role="alert" className="system-feedback system-feedback--error">
                {form.formState.errors.sticker.message}
              </p>
            )}
          </div>
        </div>

        <div className="system-preset-row" role="group" aria-label="Medidas habituales de etiqueta">
          <span className="system-muted-meta">Medidas habituales:</span>
          {STICKER_FORMAT_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`btn-pill ${currentSticker === preset ? "btn-pill--active" : ""}`}
              onClick={() => {
                form.setValue("sticker", preset, { shouldValidate: true, shouldDirty: true });
                setStatusMessage(null);
              }}
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="system-form-footer">
          {statusMessage && (
            <p role="status" className="system-feedback system-feedback--ok">
              {statusMessage}
            </p>
          )}
          <div className="system-form-footer__actions">
            <button className="btn-primary" type="submit">
              Guardar impresión
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
