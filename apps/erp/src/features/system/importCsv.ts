import { z } from "zod";
import type { CatalogType } from "../catalog/catalogTypesApi";
import type { MasterBrand, MasterCategory, MasterModel } from "../catalog/schemas";
import type { Json } from "../../types/supabase";

const customerSchema = z.object({
  nombre: z.string().min(1, "El nombre es obligatorio"),
  email: z.union([z.literal(""), z.string().email("Correo inválido")]).default(""),
  telefono: z.string().default(""),
  dni: z.string().transform((value) => value.replace(/[.\s-]/g, ""))
    .pipe(z.string().regex(/^(?:\d{7,8})?$/, "El DNI debe tener 7 u 8 dígitos")).default(""),
});
const money = (positive: boolean) => z.string()
  .refine((value) => /^\d+(\.\d{1,4})?$/.test(value) && Number.isFinite(Number(value)), "Ingresá un importe con punto decimal")
  .transform(Number)
  .refine((value) => !positive || value > 0, "El costo debe ser mayor a cero");
const productSchema = z.object({
  nombre: z.string().min(1, "El nombre es obligatorio"),
  tipo: z.string().min(1, "El tipo es obligatorio"),
  marca: z.string().min(1, "La marca es obligatoria"),
  categoria: z.string().min(1, "La categoría es obligatoria"),
  modelo: z.string().default(""),
  atributos: z.string().default(""),
  precio: money(false),
  costo: money(true),
});
const attributesSchema = z.record(z.union([z.string(), z.number(), z.boolean()]));
export const importKindSchema = z.enum(["clientes", "productos"]);
export type ImportKind = z.infer<typeof importKindSchema>;
export type PreviewRow = { line: number; values: Record<string, string>; content: string; errors: string[]; payload?: Json };
export type ImportMasters = { categories: MasterCategory[]; brands: MasterBrand[]; models: MasterModel[]; types: CatalogType[] };

export const importColumns: Record<ImportKind, readonly string[]> = {
  clientes: ["nombre", "email", "telefono", "dni"],
  productos: ["nombre", "tipo", "categoria", "marca", "precio", "costo", "modelo", "atributos"],
};

function readCsvRecords(input: string) {
  const rows: { line: number; cells: string[] }[] = [];
  let row: string[] = [];
  let cell = "";
  let quote: "open" | "closed" | undefined;
  let line = 1;
  let rowStart = 1;
  const text = input.replace(/^\uFEFF/, "");
  const finishCell = () => { row.push(cell); cell = ""; quote = undefined; };
  const finishRow = () => {
    finishCell();
    if (row.some((value) => value.trim()) || row.length > 1) rows.push({ line: rowStart, cells: row });
    row = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      if (quote === "open" && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (quote === "open") quote = "closed";
      else if (!quote && cell === "") quote = "open";
      else throw new Error(`Fila ${line}: comillas inválidas en CSV.`);
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      if (quote === "open") cell += "\n";
      else { finishRow(); rowStart = line + 1; }
      line += 1;
    } else if (quote !== "open" && char === ",") finishCell();
    else if (quote === "closed") throw new Error(`Fila ${line}: hay texto después de las comillas de cierre.`);
    else cell += char;
  }
  if (quote === "open") throw new Error(`Fila ${rowStart}: comillas sin cerrar en CSV.`);
  finishRow();
  return rows;
}

const normalize = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("es");

function findMaster<T extends { name: string }>(items: T[], name: string, label: string, errors: string[]): T | undefined {
  const matches = items.filter((item) => normalize(item.name) === normalize(name));
  if (matches.length === 1) return matches[0];
  errors.push(matches.length ? `${label}: «${name}» coincide con varios registros.` : `${label}: «${name}» no está en el catálogo activo.`);
}

function parseAttributes(raw: string, type: CatalogType, errors: string[]) {
  let value: Record<string, string | number | boolean> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    value = attributesSchema.parse(parsed);
  } catch {
    errors.push("Atributos: usá un objeto JSON con valores de texto, número o booleano.");
    return value;
  }
  const active = type.product_type_attributes.filter((attr) => attr.is_active);
  for (const key of Object.keys(value)) {
    if (!active.some((attr) => attr.key === key)) errors.push(`Atributo desconocido: ${key}.`);
  }
  for (const attr of active) {
    const current = value[attr.key];
    if (current === undefined || current === "") {
      if (attr.required) errors.push(`Falta el atributo ${attr.label}.`);
      continue;
    }
    const expected = attr.kind === "select" || attr.kind === "text" ? "string" : attr.kind;
    if (typeof current !== expected || (attr.kind === "select" && !attr.options.includes(String(current)))) {
      errors.push(`Valor inválido para ${attr.label}.`);
    }
  }
  return value;
}

function productPayload(data: z.infer<typeof productSchema>, masters: ImportMasters, errors: string[]): Json | undefined {
  const type = findMaster(masters.types, data.tipo, "Tipo", errors);
  const brand = findMaster(masters.brands, data.marca, "Marca", errors);
  const category = findMaster(masters.categories, data.categoria, "Categoría", errors);
  if (!type || !brand || !category) return;
  const model = data.modelo ? findMaster(masters.models.filter((item) => item.brand_id === brand.id), data.modelo, "Modelo", errors)
    : undefined;
  if (type.sheet_template === "celular" && !data.modelo) errors.push("Los celulares requieren un modelo de su marca.");
  const attributes = parseAttributes(data.atributos, type, errors);
  return {
    internal_name: data.nombre, product_type_id: type.id, sheet_template: type.sheet_template,
    brand_id: brand.id, category_id: category.id, base_sale_price: data.precio, direct_cost: data.costo,
    ...(model && (type.sheet_template === "celular" ? { model_id: model.id } : { compatible_model_ids: [model.id] })),
    ...(data.atributos || type.sheet_template === "generic" ? { type_attributes: attributes } : {}),
  };
}

export function parseImportCsv(input: string, kind: ImportKind, masters?: ImportMasters): PreviewRow[] {
  const records = readCsvRecords(input);
  const headers = records.shift()?.cells.map(normalize) ?? [];
  if (!headers.length || headers.includes("") || new Set(headers).size !== headers.length) {
    throw new Error("Encabezados CSV inválidos.");
  }
  const required = kind === "clientes" ? ["nombre"] : importColumns.productos.slice(0, 6);
  const missing = required.filter((header) => !headers.includes(header));
  if (missing.length) throw new Error(`Faltan columnas: ${missing.join(", ")}`);
  if (!records.length) throw new Error("El archivo no tiene filas de datos.");
  return records.map(({ line, cells }) => {
    const values = Object.fromEntries(headers.map((header, i) => [header, (cells[i] ?? "").trim()]));
    const errors = cells.length === headers.length ? [] : ["La cantidad de columnas no coincide."];
    let payload: Json | undefined;
    if (kind === "clientes") {
      const result = customerSchema.safeParse(values);
      if (result.success) payload = result.data;
      else errors.push(...result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`));
    } else {
      const result = productSchema.safeParse(values);
      if (!result.success) errors.push(...result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`));
      else if (!masters) errors.push("No se pudieron consultar los maestros del catálogo.");
      else payload = productPayload(result.data, masters, errors);
    }
    return { line, values, content: JSON.stringify([headers, cells]), errors, payload: errors.length ? undefined : payload };
  });
}

export async function setupImportKey(organizationId: string, filename: string, row: PreviewRow): Promise<string> {
  const content = JSON.stringify([organizationId, filename, row.line, row.content]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
