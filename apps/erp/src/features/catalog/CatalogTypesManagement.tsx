import { useEffect, useState } from "react";
import { Package } from "lucide-react";
import { z } from "zod";
import { ConfirmDialog, Modal } from "../../components/erp/WorkspaceUi";
import { supabase } from "../../lib/supabase";
import { toUserMessage } from "../../lib/errors";
import type { Json } from "../../types/supabase";
import type { MasterBrand, MasterCategory, MasterModel } from "./schemas";
import { loadCatalogTypes, type CatalogType, type TypeAttribute } from "./catalogTypesApi";

const BASE_TYPE_CODE_PATTERN = /^SHEET-(CELULAR|ACCESORIO|FUNDA)$/;

const attributeSchema = z
  .object({
    key: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/, "La clave debe usar minúsculas, números o guiones bajos."),
    label: z.string().trim().min(1),
    kind: z.enum(["text", "number", "select", "boolean"]),
    options: z.array(z.string().trim().min(1)),
    required: z.boolean(),
    position: z.number().int(),
    is_active: z.boolean(),
  })
  .superRefine((item, ctx) => {
    if (item.kind === "select" && !item.options.length) {
      ctx.addIssue({ code: "custom", message: "Agregá opciones." });
    }
  });

const typeSchema = z.object({
  name: z.string().trim().min(1, "Ingresá un nombre."),
  template: z.enum(["celular", "accesorio", "funda", "generic"]),
  attributes: z.array(attributeSchema),
});

const masterSchema = z.object({
  name: z.string().trim().min(1, "Ingresá un nombre."),
  brandId: z.string(),
});

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onChanged: (selectedId?: string) => void;
  categories: MasterCategory[];
  brands: MasterBrand[];
  models: MasterModel[];
}

export function CatalogTypesManagement({
  isOpen,
  onClose,
  onChanged,
  categories,
  brands,
  models,
}: Props) {
  const [types, setTypes] = useState<CatalogType[]>([]);
  const [mode, setMode] = useState<"type" | "category" | "brand" | "model">("type");
  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [brandId, setBrandId] = useState("");
  const [template, setTemplate] = useState<CatalogType["sheet_template"]>("generic");
  const [attributes, setAttributes] = useState<TypeAttribute[]>([]);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedType = mode === "type" && id ? types.find((item) => item.id === id) : undefined;
  const isBaseType = Boolean(selectedType?.code && BASE_TYPE_CODE_PATTERN.test(selectedType.code));

  const refresh = async () => {
    setTypes(await loadCatalogTypes());
  };

  useEffect(() => {
    if (isOpen) {
      setNotice("");
      setError("");
      void refresh().catch((e: unknown) =>
        setError(toUserMessage(e, "No se pudieron cargar los tipos.")),
      );
    }
  }, [isOpen]);

  const clear = () => {
    setId(null);
    setName("");
    setBrandId("");
    setTemplate("generic");
    setAttributes([]);
    setOperationKey(crypto.randomUUID());
  };

  const save = async () => {
    const validated =
      mode === "type"
        ? typeSchema.safeParse({ name, template, attributes })
        : masterSchema.safeParse({ name, brandId });
    if (!validated.success) {
      setError(validated.error.issues[0]?.message ?? "Revisá los datos.");
      return;
    }
    if (mode === "model" && !brandId) {
      setError("Elegí una marca.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");

    let savedId: string | undefined;
    try {
      const result =
        mode === "type"
          ? await supabase.rpc("save_catalog_type", {
              p_id: id,
              p_name: name,
              p_template: template,
              p_attributes: attributes as unknown as Json,
              p_operation_key: id ? null : operationKey,
            })
          : await supabase.rpc("save_catalog_master", {
              p_kind: mode,
              p_id: id,
              p_name: name,
              p_brand_id: brandId || null,
              p_operation_key: id ? null : operationKey,
            });
      if (result.error) throw result.error;
      savedId = result.data;
    } catch (e) {
      setError(toUserMessage(e, "No se pudo guardar."));
      setSaving(false);
      return;
    }

    clear();
    onChanged(mode === "type" ? savedId : undefined);
    try {
      await refresh();
      setNotice("Guardado correctamente.");
    } catch (e) {
      setNotice("El registro se guardó, pero no se pudo recargar la lista.");
      setError(toUserMessage(e, "No se pudo recargar la lista."));
    } finally {
      setSaving(false);
    }
  };

  const deactivate = async () => {
    if (!target) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result =
        mode === "type"
          ? await supabase.rpc("deactivate_catalog_type", { p_id: target.id })
          : await supabase.rpc("deactivate_catalog_master", { p_kind: mode, p_id: target.id });
      if (result.error) throw result.error;
      if (!result.data.success) {
        setError(
          `No se puede dar de baja: lo usan ${result.data.active_products} productos activos.`,
        );
        return;
      }
      clear();
      onChanged();
      try {
        await refresh();
        setNotice("Baja registrada correctamente.");
      } catch (e) {
        setNotice("La baja se guardó, pero no se pudo recargar la lista.");
        setError(toUserMessage(e, "No se pudo recargar la lista."));
      }
    } catch (e) {
      setError(toUserMessage(e, "No se pudo dar de baja."));
    } finally {
      setSaving(false);
      setTarget(null);
    }
  };

  const entries =
    mode === "type"
      ? types
      : mode === "category"
        ? categories
        : mode === "brand"
          ? brands
          : models;

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Tipos, categorías y marcas"
        icon={Package}
        maxWidth="760px"
        scrollBody
      >
        <label htmlFor="catalog-master-kind">Recurso</label>
        <select
          id="catalog-master-kind"
          className="erp-form-select"
          value={mode}
          onChange={(event) => {
            setMode(event.target.value as typeof mode);
            clear();
            setError("");
            setNotice("");
          }}
        >
          <option value="type">Tipos</option>
          <option value="category">Categorías</option>
          <option value="brand">Marcas</option>
          <option value="model">Modelos</option>
        </select>

        <ul>
          {entries.map((item) => (
            <li key={item.id}>
              {item.name}{" "}
              <button
                type="button"
                className="pag-btn"
                onClick={() => {
                  setId(item.id);
                  setName(item.name);
                  setError("");
                  setNotice("");
                  if (mode === "type") {
                    const selected = types.find((type) => type.id === item.id);
                    setTemplate(selected?.sheet_template ?? "generic");
                    setAttributes(
                      selected?.product_type_attributes
                        .filter((attr) => attr.is_active)
                        .sort((a, b) => a.position - b.position) ?? [],
                    );
                  }
                  if (mode === "model") {
                    setBrandId(models.find((model) => model.id === item.id)?.brand_id ?? "");
                  }
                }}
              >
                Editar
              </button>{" "}
              <button
                type="button"
                className="pag-btn"
                onClick={() => setTarget({ id: item.id, name: item.name })}
              >
                Dar de baja
              </button>
            </li>
          ))}
        </ul>

        <h3>
          {id ? "Editar" : "Crear"} {mode === "type" ? "tipo" : "recurso"}
        </h3>
        <label htmlFor="catalog-master-name">Nombre</label>
        <input
          id="catalog-master-name"
          className="erp-form-input"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />

        {mode === "model" && (
          <>
            <label htmlFor="catalog-master-brand">Marca</label>
            <select
              id="catalog-master-brand"
              className="erp-form-select"
              value={brandId}
              disabled={Boolean(id)}
              onChange={(event) => setBrandId(event.target.value)}
            >
              <option value="">Elegí una marca</option>
              {brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                </option>
              ))}
            </select>
          </>
        )}

        {mode === "type" && (
          <>
            <label htmlFor="catalog-master-template">Plantilla</label>
            <select
              id="catalog-master-template"
              className="erp-form-select"
              value={template}
              disabled={isBaseType}
              onChange={(event) =>
                setTemplate(event.target.value as CatalogType["sheet_template"])
              }
            >
              <option value="generic">Genérica</option>
              <option value="celular">Celular</option>
              <option value="accesorio">Accesorio</option>
              <option value="funda">Funda</option>
            </select>
            {isBaseType && (
              <small className="erp-form-hint">
                La plantilla de los tipos base del catálogo no se puede modificar.
              </small>
            )}

            {attributes.map((attr, index) => (
              <fieldset key={index}>
                <legend>Atributo {index + 1}</legend>
                <label>
                  Clave{" "}
                  <input
                    className="erp-form-input"
                    value={attr.key}
                    onChange={(event) =>
                      setAttributes((current) =>
                        current.map((item, i) =>
                          i === index ? { ...item, key: event.target.value } : item,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  Etiqueta{" "}
                  <input
                    className="erp-form-input"
                    value={attr.label}
                    onChange={(event) =>
                      setAttributes((current) =>
                        current.map((item, i) =>
                          i === index ? { ...item, label: event.target.value } : item,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  Tipo de atributo{" "}
                  <select
                    className="erp-form-select"
                    value={attr.kind}
                    onChange={(event) =>
                      setAttributes((current) =>
                        current.map((item, i) =>
                          i === index
                            ? { ...item, kind: event.target.value as TypeAttribute["kind"] }
                            : item,
                        ),
                      )
                    }
                  >
                    <option value="text">Texto</option>
                    <option value="number">Número</option>
                    <option value="select">Opciones</option>
                    <option value="boolean">Sí / No</option>
                  </select>
                </label>
                {attr.kind === "select" && (
                  <label>
                    Opciones separadas por coma{" "}
                    <input
                      className="erp-form-input"
                      value={attr.options.join(",")}
                      onChange={(event) =>
                        setAttributes((current) =>
                          current.map((item, i) =>
                            i === index
                              ? { ...item, options: event.target.value.split(",") }
                              : item,
                          ),
                        )
                      }
                    />
                  </label>
                )}
                <label>
                  Orden{" "}
                  <input
                    type="number"
                    className="erp-form-input"
                    value={attr.position}
                    onChange={(event) =>
                      setAttributes((current) =>
                        current.map((item, i) =>
                          i === index ? { ...item, position: Number(event.target.value) } : item,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={attr.required}
                    onChange={(event) =>
                      setAttributes((current) =>
                        current.map((item, i) =>
                          i === index ? { ...item, required: event.target.checked } : item,
                        ),
                      )
                    }
                  />{" "}
                  Obligatorio
                </label>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() =>
                    setAttributes((current) => current.filter((_, i) => i !== index))
                  }
                >
                  Quitar atributo
                </button>
              </fieldset>
            ))}

            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                setAttributes((current) => [
                  ...current,
                  {
                    key: "",
                    label: "",
                    kind: "text",
                    options: [],
                    required: false,
                    position: current.length + 1,
                    is_active: true,
                  },
                ])
              }
            >
              Agregar atributo
            </button>
          </>
        )}

        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="erp-modal-footer">
          <button type="button" className="btn-secondary" onClick={clear}>
            Nuevo
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={saving}
            onClick={() => void save()}
          >
            Guardar
          </button>
        </div>
      </Modal>
      <ConfirmDialog
        isOpen={Boolean(target)}
        title="Dar de baja"
        message={`¿Dar de baja ${target?.name ?? ""}?`}
        onConfirm={() => void deactivate()}
        onCancel={() => setTarget(null)}
        isPending={saving}
      />
    </>
  );
}
