import { useEffect, useMemo, useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, Camera, ImageOff, Trash2 } from "lucide-react";
import { Field } from "../../components/erp/FormFeedback";
import type { CatalogSheetPayload } from "../../lib/supabase";

export type CatalogMedia = NonNullable<CatalogSheetPayload["media"]>[number] & {
  file?: File;
};
type CatalogVariant = NonNullable<CatalogSheetPayload["variants"]>[number];

interface Props {
  media: CatalogMedia[];
  variants: CatalogVariant[];
  disabled?: boolean;
  hint?: string | null;
  onChange: (updater: (old: CatalogMedia[]) => CatalogMedia[]) => void;
}

const mediaName = (item: CatalogMedia) =>
  item.file?.name ?? item.storage_path.split("/").pop() ?? "foto";

const isDisplayableUrl = (value: string) => /^(https?:|blob:|data:|\/)/.test(value);

/** Dropzone + grilla de miniaturas para las fotos de la ficha. */
export function CatalogSheetPhotos({ media, variants, disabled, hint, onChange }: Props) {
  const [dragging, setDragging] = useState(false);
  const files = useMemo(() => media.map((item) => item.file), [media]);
  const [previews, setPreviews] = useState<Array<string | undefined>>([]);

  useEffect(() => {
    const created: string[] = [];
    const next = files.map((file) => {
      if (!file || typeof URL.createObjectURL !== "function") return undefined;
      const url = URL.createObjectURL(file);
      created.push(url);
      return url;
    });
    setPreviews(next);
    return () => {
      if (typeof URL.revokeObjectURL === "function") {
        created.forEach((url) => URL.revokeObjectURL(url));
      }
    };
  }, [files]);

  const addFiles = (selected: File[]) => {
    if (disabled || !selected.length) return;
    onChange((old) => [
      ...old,
      ...selected.map((file, i) => ({
        file,
        storage_path: "",
        sort_order: old.length + i,
        is_primary: old.length === 0 && i === 0,
      })),
    ]);
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  };

  const move = (index: number, delta: -1 | 1) =>
    onChange((old) => {
      const next = [...old];
      [next[index + delta], next[index]] = [next[index], next[index + delta]];
      return next;
    });

  return (
    <>
      <Field label="Agregar fotos" hint={hint}>
        {(a11y) => (
          <label
            className={`catalog-photos__drop${dragging ? " is-dragging" : ""}${disabled ? " is-disabled" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              if (!disabled) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <Camera size={22} aria-hidden="true" />
            <span>Arrastrá fotos o hacé clic para elegirlas</span>
            <small>JPEG, PNG o WebP</small>
            <input
              {...a11y}
              className="catalog-photos__input"
              type="file"
              accept="image/*"
              multiple
              disabled={disabled}
              onChange={(event) => {
                addFiles(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            />
          </label>
        )}
      </Field>
      {media.length > 0 && (
        <div className="catalog-photos__grid">
          {media.map((item, i) => {
            const name = mediaName(item);
            const src =
              previews[i] ?? (isDisplayableUrl(item.storage_path) ? item.storage_path : undefined);
            const isPrimary = Boolean(item.is_primary && !item.variant_id && !item.variant_code);
            return (
              <div
                key={item.id ?? `${item.file?.name}-${i}`}
                className={`catalog-photo${isPrimary ? " is-primary" : ""}`}
              >
                <div className="catalog-photo__thumb">
                  {src ? <img src={src} alt={name} /> : <ImageOff size={24} aria-hidden="true" />}
                </div>
                <label className="catalog-check">
                  <input
                    type="radio"
                    name="primary-photo"
                    checked={isPrimary}
                    onChange={() =>
                      onChange((old) =>
                        old.map((m, j) => ({
                          ...m,
                          is_primary:
                            j === i ? true : m.variant_id || m.variant_code ? m.is_primary : false,
                          variant_id: j === i ? null : m.variant_id,
                          variant_code: j === i ? undefined : m.variant_code,
                        })),
                      )
                    }
                  />
                  Principal
                </label>
                <Field label="Foto para">
                  {(a11y) => (
                    <select
                      {...a11y}
                      className="erp-form-select"
                      value={
                        item.variant_code ??
                        (item.variant_id
                          ? (variants.find((v) => v.id === item.variant_id)?.code ?? "")
                          : "")
                      }
                      onChange={(event) => {
                        const code = event.target.value;
                        onChange((old) =>
                          old.map((m, j) =>
                            j === i
                              ? {
                                  ...m,
                                  variant_id: null,
                                  variant_code: code || undefined,
                                  is_primary: Boolean(code),
                                }
                              : code &&
                                  (m.variant_code === code ||
                                    m.variant_id === variants.find((v) => v.code === code)?.id)
                                ? { ...m, is_primary: false }
                                : m,
                          ),
                        );
                      }}
                    >
                      <option value="">Producto</option>
                      {variants.map((v) => (
                        <option key={v.code} value={v.code}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <div className="catalog-photo__tools">
                  <button
                    type="button"
                    className="catalog-icon-btn"
                    aria-label={`Subir ${name}`}
                    title="Subir"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="catalog-icon-btn"
                    aria-label={`Bajar ${name}`}
                    title="Bajar"
                    disabled={i === media.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="catalog-icon-btn catalog-icon-btn--danger"
                    aria-label={`Quitar ${name}`}
                    title="Quitar"
                    onClick={() => onChange((old) => old.filter((_, j) => j !== i))}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
