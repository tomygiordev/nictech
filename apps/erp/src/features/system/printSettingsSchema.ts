import { z } from "zod";

export const STICKER_FORMAT_PRESETS = ["50x25mm", "60x30mm", "40x20mm"] as const;

export const printSettingsSchema = z.object({
  receipt: z.enum(["58mm", "80mm", "A4"]),
  sticker: z
    .string()
    .trim()
    .regex(
      /^\d{2,3}x\d{2,3}mm$/,
      "Indicá un tamaño de etiqueta válido, por ejemplo 50x25mm.",
    ),
});

export type PrintSettingsValues = z.infer<typeof printSettingsSchema>;
