import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { Modal } from "../../components/erp/WorkspaceUi";
import { ProductSearchInput } from "./ProductSearchInput";
import type { DbStockRow } from "./StockWorkspace";

const rows: DbStockRow[] = [
  {
    id: "balance-1",
    product_id: "product-1",
    variant_id: "variant-1",
    location_id: "location",
    quantity_on_hand: 4,
    quantity_reserved: 0,
    updated_at: "2026-01-01",
    products: {
      internal_code: "SKU-1",
      internal_name: "Funda",
      item_kind: "product",
      supplier_code: "PROV-10",
    },
    product_variants: { name: "Rojo", code: "R" },
    locations: { name: "Depósito", code: "DEP", branch_id: "branch" },
    product_identifiers: [{ kind: "barcode", value: "779123" }],
  },
  {
    id: "balance-2",
    product_id: "product-2",
    variant_id: null,
    location_id: "location",
    quantity_on_hand: 8,
    quantity_reserved: 0,
    updated_at: "2026-01-01",
    products: {
      internal_code: "SKU-2",
      internal_name: "Cargador 20W",
      item_kind: "product",
      supplier_code: "PROV-42",
    },
    product_variants: null,
    locations: { name: "Depósito", code: "DEP", branch_id: "branch" },
    product_identifiers: [{ kind: "barcode", value: "2011111111112" }],
  },
];

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("búsqueda de existencias", () => {
  it("filtra con debounce y elige la fila correcta entre varias con teclado", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(
      <ProductSearchInput id="search" label="Buscar" rows={rows} value="" onChange={onChange} />,
    );
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.change(input, { target: { value: "inexistente" } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    act(() => vi.advanceTimersByTime(250));
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "PROV-42" } });
    act(() => vi.advanceTimersByTime(250));
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("Cargador 20W · Única · Depósito · 8 u.");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("balance-2");
  });

  it("consume Escape mientras la lista está abierta sin cerrar el modal", () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen onClose={onClose} title="Ajuste">
        <ProductSearchInput
          id="modal-search"
          label="Buscar"
          rows={rows}
          value=""
          onChange={vi.fn()}
        />
      </Modal>,
    );
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    expect(input).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
