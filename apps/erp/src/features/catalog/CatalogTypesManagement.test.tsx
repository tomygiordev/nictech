import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { CatalogTypesManagement } from "./CatalogTypesManagement";

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  typesData: [
    {
      id: "type-1",
      name: "Repuesto",
      code: "REPUESTO",
      sheet_template: "generic",
      product_type_attributes: [],
    },
  ] as Array<{
    id: string;
    name: string;
    code?: string;
    sheet_template: string;
    product_type_attributes: unknown[];
  }>,
  typesError: null as { message: string } | null,
}));

vi.mock("../../lib/supabase", () => ({
  supabase: {
    rpc: mock.rpc,
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => Promise.resolve({ data: mock.typesData, error: mock.typesError }),
      };
      return chain;
    },
  },
}));

const mount = () =>
  render(
    <CatalogTypesManagement
      isOpen
      onClose={vi.fn()}
      onChanged={vi.fn()}
      categories={[]}
      brands={[]}
      models={[]}
    />,
  );

beforeEach(() => {
  mock.rpc.mockReset();
  mock.typesError = null;
  mock.typesData = [
    {
      id: "type-1",
      name: "Repuesto",
      code: "REPUESTO",
      sheet_template: "generic",
      product_type_attributes: [],
    },
  ];
});

afterEach(cleanup);

describe("administración de tipos", () => {
  it("crea un tipo con atributo configurable y clave de operación", async () => {
    mock.rpc.mockResolvedValue({ data: "type-new", error: null });
    mount();
    await screen.findByText("Repuesto");
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Batería" } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar atributo" }));
    fireEvent.change(screen.getByLabelText("Clave"), { target: { value: "capacidad" } });
    fireEvent.change(screen.getByLabelText("Etiqueta"), { target: { value: "Capacidad" } });
    fireEvent.change(screen.getByLabelText("Tipo de atributo"), { target: { value: "number" } });
    fireEvent.click(screen.getByLabelText("Obligatorio"));
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith(
        "save_catalog_type",
        expect.objectContaining({
          p_name: "Batería",
          p_template: "generic",
          p_operation_key: expect.any(String),
          p_attributes: [
            expect.objectContaining({
              key: "capacidad",
              label: "Capacidad",
              kind: "number",
              required: true,
            }),
          ],
        }),
      ),
    );
  });

  it("reutiliza la misma clave de operación al reintentar un alta fallida", async () => {
    mock.rpc
      .mockResolvedValueOnce({ data: null, error: { message: "Error de red" } })
      .mockResolvedValueOnce({ data: "type-new", error: null });
    mount();
    await screen.findByText("Repuesto");
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Flex" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Error de red");
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledTimes(2));
    const firstKey = mock.rpc.mock.calls[0][1].p_operation_key;
    const secondKey = mock.rpc.mock.calls[1][1].p_operation_key;
    expect(firstKey).toBeTruthy();
    expect(secondKey).toBe(firstKey);
  });

  it("distingue guardado exitoso cuando falla la recarga de la lista", async () => {
    mock.rpc.mockImplementation(async () => {
      mock.typesError = { message: "Error temporal al recargar" };
      return { data: "type-new", error: null };
    });
    mount();
    await screen.findByText("Repuesto");
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Pin" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "El registro se guardó, pero no se pudo recargar la lista.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo recargar la lista.");
    expect(screen.getByLabelText("Nombre")).toHaveValue("");
  });

  it("edita el nombre de un tipo existente y bloquea cambiar la plantilla de tipos base", async () => {
    mock.typesData = [
      {
        id: "type-base",
        name: "Funda",
        code: "SHEET-FUNDA",
        sheet_template: "funda",
        product_type_attributes: [],
      },
    ];
    mock.rpc.mockResolvedValue({ data: "type-base", error: null });
    mount();
    await screen.findByText("Funda");
    fireEvent.click(screen.getByRole("button", { name: "Editar Funda" }));
    expect(screen.getByLabelText("Plantilla")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Fundas" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith(
        "save_catalog_type",
        expect.objectContaining({
          p_id: "type-base",
          p_name: "Fundas",
          p_template: "funda",
          p_operation_key: null,
        }),
      ),
    );
  });

  it("informa y bloquea la baja si existen productos activos", async () => {
    mock.rpc.mockResolvedValue({ data: { success: false, active_products: 3 }, error: null });
    mount();
    await screen.findByText("Repuesto");
    fireEvent.click(screen.getByRole("button", { name: "Dar de baja Repuesto" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("3 productos activos");
    expect(mock.rpc).toHaveBeenCalledWith("deactivate_catalog_type", { p_id: "type-1" });
  });

  it("cambia de recurso con pestañas y muestra el título de alta correspondiente", async () => {
    mount();
    await screen.findByText("Repuesto");
    expect(screen.getByRole("heading", { name: "Crear tipo" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Marcas" }));
    expect(screen.getByRole("tab", { name: "Marcas" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Crear marca" })).toBeInTheDocument();
    expect(screen.getByText("No hay marcas registradas.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Plantilla")).not.toBeInTheDocument();
  });
});
