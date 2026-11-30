import { z } from "zod";

export function isValidCuit(value: string): boolean {
  if (!/^(\d{11}|\d{2}-\d{8}-\d)$/.test(value)) return false;
  const digits = value.replace(/-/g, "").split("").map(Number);
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const remainder = digits.slice(0, 10).reduce((sum, digit, index) => sum + digit * weights[index], 0) % 11;
  const check = 11 - remainder;
  return check !== 10 && digits[10] === (check === 11 ? 0 : check);
}
export const supplierSchema = z.object({
  name: z.string().trim().min(2, "Ingresá al menos 2 caracteres.").max(160),
  taxId: z.string().trim().refine((value) => !value || isValidCuit(value), "Ingresá un CUIT válido."),
  taxCondition: z.enum(["", "responsable_inscripto", "monotributista", "exento", "consumidor_final", "no_categorizado"]),
  category: z.string().trim().max(120),
  termsDays: z.coerce.number({ invalid_type_error: "Ingresá una cantidad de días válida." }).int().min(0).max(3650),
  contact: z.string().trim().max(160), phone: z.string().trim().max(80),
  email: z.union([z.literal(""), z.string().trim().email("Ingresá un email válido.")]),
  address: z.string().trim().max(500), notes: z.string().trim().max(4000),
});
export type SupplierValues = z.infer<typeof supplierSchema>;
export const emptySupplier: SupplierValues = { name: "", taxId: "", taxCondition: "", category: "", termsDays: 0,
  contact: "", phone: "", email: "", address: "", notes: "" };
