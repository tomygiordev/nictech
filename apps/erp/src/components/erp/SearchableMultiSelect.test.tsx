import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { SearchableMultiSelect } from "./SearchableMultiSelect";

const options = [
  { value: "a", label: "Apple iPhone 13" },
  { value: "b", label: "Samsung Galaxy A15" },
  { value: "c", label: "Motorola Moto G24" },
];

function Harness({ onChange = vi.fn() }: { onChange?: (value: string[]) => void }) {
  const [value, setValue] = useState<string[]>([]);
  return (
    <SearchableMultiSelect
      id="models"
      options={options}
      value={value}
      onChange={(next) => { setValue(next); onChange(next); }}
    />
  );
}

afterEach(cleanup);

describe("SearchableMultiSelect", () => {
  it("filtra por texto sin importar acentos ni mayúsculas", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "GALAXY" } });
    expect(screen.getAllByRole("option").map((item) => item.textContent)).toEqual(["Samsung Galaxy A15"]);
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.getByText("Sin coincidencias.")).toBeInTheDocument();
  });

  it("agrega chips, los quita y no repite opciones elegidas", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.click(screen.getByRole("option", { name: "Apple iPhone 13" }));
    fireEvent.click(screen.getByRole("option", { name: "Motorola Moto G24" }));
    expect(onChange).toHaveBeenLastCalledWith(["a", "c"]);
    expect(screen.queryByRole("option", { name: "Apple iPhone 13" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Quitar Apple iPhone 13" }));
    expect(onChange).toHaveBeenLastCalledWith(["c"]);
    expect(screen.getByRole("option", { name: "Apple iPhone 13" })).toBeInTheDocument();
  });

  it("permite elegir con teclado", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(["b"]);
  });
});
