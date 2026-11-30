import { useEffect, useId, useMemo, useState } from "react";
import type { DbStockRow } from "./StockWorkspace";

interface Props {
  id: string;
  label: string;
  rows: DbStockRow[];
  value: string;
  onChange: (id: string) => void;
}

const normalize = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const describe = (row: DbStockRow) =>
  `${row.products?.internal_name ?? "Artículo"} · ${row.product_variants?.name ?? "Única"} · `
  + `${row.locations?.name ?? "Ubicación"} · ${row.quantity_on_hand} u.`;

export function ProductSearchInput({ id, label, rows, value, onChange }: Props) {
  const listId = useId();
  const selected = rows.find((row) => row.id === value);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const results = useMemo(() => {
    const term = normalize(debounced.trim());
    return rows.filter((row) =>
      normalize(
        [
          row.products?.internal_name,
          row.products?.internal_code,
          row.products?.supplier_code,
          row.products?.secondary_code,
          row.product_variants?.code,
          row.product_variants?.name,
          ...(row.product_identifiers ?? []).map((identifier) => identifier.value),
        ]
          .filter(Boolean)
          .join(" "),
      ).includes(term),
    );
  }, [rows, debounced]);

  const safeActive = results.length > 0 ? Math.min(active, results.length - 1) : 0;

  const choose = (row: DbStockRow) => {
    onChange(row.id);
    setQuery("");
    setDebounced("");
    setOpen(false);
    setActive(0);
  };

  return (
    <div className="erp-form-group">
      <label className="erp-form-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="erp-form-input"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && results[safeActive] ? `${listId}-${safeActive}` : undefined}
        placeholder="Nombre, SKU o código"
        value={open ? query : selected ? describe(selected) : query}
        onFocus={() => {
          setOpen(true);
          setActive(0);
        }}
        onBlur={() => setOpen(false)}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          onChange("");
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            event.nativeEvent.stopPropagation();
            setOpen(false);
            return;
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActive((index) =>
              results.length > 0 ? Math.min(index + 1, results.length - 1) : 0,
            );
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
          }
          if (event.key === "Enter" && open && results[safeActive]) {
            event.preventDefault();
            choose(results[safeActive]);
          }
        }}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          style={{ maxHeight: 220, overflowY: "auto", margin: 0, padding: 0 }}
        >
          {results.map((row, index) => (
            <li
              id={`${listId}-${index}`}
              key={row.id}
              role="option"
              aria-selected={index === safeActive}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(row)}
              style={{
                cursor: "pointer",
                padding: "8px",
                background: index === safeActive ? "var(--bg-hover)" : undefined,
              }}
            >
              {describe(row)}
            </li>
          ))}
          {!results.length && <li>Sin coincidencias.</li>}
        </ul>
      )}
    </div>
  );
}
