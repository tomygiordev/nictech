import { z } from "zod";

export const shopSettingsSchema = z.object({
  display_name: z
    .string()
    .trim()
    .min(1, "Ingresá el nombre comercial del local.")
    .max(120, "Máximo 120 caracteres."),
  legal_name: z
    .string()
    .trim()
    .min(1, "Ingresá la razón social.")
    .max(160, "Máximo 160 caracteres."),
  tax_id: z
    .string()
    .trim()
    .max(40, "Máximo 40 caracteres."),
  default_currency: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/, "Usá un código de moneda de 3 letras, por ejemplo ARS o USD."),
  timezone: z
    .string()
    .trim()
    .min(3, "Indicá la zona horaria.")
    .max(80, "Máximo 80 caracteres."),
});

export type ShopSettingsValues = z.infer<typeof shopSettingsSchema>;
