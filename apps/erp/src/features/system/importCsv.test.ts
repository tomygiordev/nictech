import { describe, expect, it } from "vitest";
import { parseImportCsv, type ImportMasters } from "./importCsv";

const masters: ImportMasters = {
  categories: [{ id: "cat", name: "Teléfonos", code: "TEL" }],
  brands: [{ id: "brand", name: "Nictech", code: "NIC" }],
  models: [{ id: "model", brand_id: "brand", name: "SMART 1", code: "SMART" }],
  types: [{ id: "type", name: "Celular", sheet_template: "celular", product_type_attributes: [] }],
};

describe("vista previa CSV", () => {
  it("valida por fila y conserva los números de línea con CRLF, saltos y comillas", () => {
    const rows = parseImportCsv('\uFEFFnombre,email,telefono\r\n"Ana, A\r\nB",ana@example.com,123\r\n"B"" B",mal,456', "clientes");
    expect(rows[0].values.nombre).toBe("Ana, A\nB");
    expect(rows[0].errors).toEqual([]);
    expect(rows[1].values.nombre).toBe('B" B');
    expect(rows[1].line).toBe(4);
    expect(rows[1].errors).toContain("email: Correo inválido");
  });

  it("rechaza encabezados faltantes y comillas sin cerrar", () => {
    expect(() => parseImportCsv("email\nAna", "clientes")).toThrow("Faltan columnas");
    expect(() => parseImportCsv('nombre,email,telefono\n"Ana', "clientes")).toThrow("comillas sin cerrar");
  });

  it("resuelve nombres de maestros y valida el modelo contra la marca", () => {
    const input = "nombre,tipo,categoria,marca,precio,costo,modelo\nEquipo,CELULAR,teléfonos,Nictech,100,50,smart 1";
    expect(parseImportCsv(input, "productos", masters)[0].payload).toMatchObject({
      sheet_template: "celular", product_type_id: "type", category_id: "cat", brand_id: "brand", model_id: "model",
    });
    const wrongModel = parseImportCsv(input.replace("smart 1", "otro"), "productos", masters)[0];
    expect(wrongModel.errors).toContain("Modelo: «otro» no está en el catálogo activo.");
    expect(wrongModel.payload).toBeUndefined();
  });

  it("exige costo positivo y modelo cuando el tipo es celular", () => {
    const input = "nombre,tipo,categoria,marca,precio,costo\nEquipo,Celular,Teléfonos,Nictech,100,";
    expect(parseImportCsv(input + "0", "productos", masters)[0].errors).toContain("costo: El costo debe ser mayor a cero");
    expect(parseImportCsv(input + "50", "productos", masters)[0].errors).toContain("Los celulares requieren un modelo de su marca.");
  });
});
