import { useId, useMemo, useState } from "react";
import { X } from "lucide-react";

export interface MultiSelectOption {
  value: string;
  label: string;
}

interface Props {
  id?: string;
  options: MultiSelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

const normalize = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Selector múltiple con búsqueda y chips. Sigue el patrón combobox/listbox de
 * ProductSearchInput: teclado (flechas, Enter, Escape) y opciones filtradas.
 */
export function SearchableMultiSelect({
  id,
  options,
  value,
  onChange,
  placeholder = "Buscar…",
  disabled = false,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
}: Props) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const selectedOptions = useMemo(
    () => value.map((item) => options.find((option) => option.value === item) ?? { value: item, label: item }),
    [options, value],
  );
  const results = useMemo(() => {
    const term = normalize(query.trim());
    return options.filter(
      (option) => !value.includes(option.value) && normalize(option.label).includes(term),
    );
  }, [options, value, query]);
  const safeActive = results.length > 0 ? Math.min(active, results.length - 1) : 0;

  const add = (option: MultiSelectOption) => {
    onChange([...value, option.value]);
    setQuery("");
    setActive(0);
  };
  const remove = (item: string) => onChange(value.filter((current) => current !== item));

  return (
    <div>
      {selectedOptions.length > 0 && (
        <ul
          aria-label="Seleccionados"
          style={{ display: "flex", flexWrap: "wrap", gap: 6, listStyle: "none", margin: "0 0 6px", padding: 0 }}
        >
          {selectedOptions.map((option) => (
            <li
              key={option.value}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 4px 2px 10px",
                borderRadius: 999,
                background: "var(--bg-hover)",
                fontSize: 13,
              }}
            >
              {option.label}
              <button
                type="button"
                className="pag-btn"
                disabled={disabled}
                aria-label={`Quitar ${option.label}`}
                onClick={() => remove(option.value)}
                style={{ padding: 2, minWidth: 0 }}
              >
                <X size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        className="erp-form-input"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        aria-activedescendant={open && results[safeActive] ? `${listId}-${safeActive}` : undefined}
        placeholder={placeholder}
        disabled={disabled}
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            event.nativeEvent.stopPropagation();
            setOpen(false);
            return;
          }
          if (event.key === "Backspace" && query === "" && value.length > 0) {
            remove(value[value.length - 1]);
            return;
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActive((index) => (results.length > 0 ? Math.min(index + 1, results.length - 1) : 0));
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
          }
          if (event.key === "Enter" && open && results[safeActive]) {
            event.preventDefault();
            add(results[safeActive]);
          }
        }}
      />
      {open && !disabled && (
        <ul
          id={listId}
          role="listbox"
          aria-multiselectable="true"
          style={{ maxHeight: 220, overflowY: "auto", margin: 0, padding: 0, listStyle: "none" }}
        >
          {results.map((option, index) => (
            <li
              id={`${listId}-${index}`}
              key={option.value}
              role="option"
              aria-selected={false}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => add(option)}
              style={{
                cursor: "pointer",
                padding: "8px",
                background: index === safeActive ? "var(--bg-hover)" : undefined,
              }}
            >
              {option.label}
            </li>
          ))}
          {!results.length && <li style={{ padding: "8px" }}>Sin coincidencias.</li>}
        </ul>
      )}
    </div>
  );
}
