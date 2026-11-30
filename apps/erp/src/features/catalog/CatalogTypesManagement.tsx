import { useEffect, useState } from "react";
import { Package, Pencil, Plus, Trash2 } from "lucide-react";
import { z } from "zod";
import { ConfirmDialog, Modal } from "../../components/erp/WorkspaceUi";
import { supabase } from "../../lib/supabase";
import { toUserMessage } from "../../lib/errors";
import type { Json } from "../../types/supabase";
import type { MasterBrand, MasterCategory, MasterModel } from "./schemas";
import "./catalogSheet.css";
import "./catalogTypes.css";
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

  const labels = {
    type: { plural: "Tipos", singular: "tipo", empty: "No hay tipos registrados." },
    category: { plural: "Categorías", singular: "categoría", empty: "No hay categorías registradas." },
    brand: { plural: "Marcas", singular: "marca", empty: "No hay marcas registradas." },
    model: { plural: "Modelos", singular: "modelo", empty: "No hay modelos registrados." },
  } as const;
  const current = labels[mode];

  const startEdit = (item: { id: string; name: string }) => {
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
  };

  const updateAttribute = (index: number, patch: Partial<TypeAttribute>) =>
    setAttributes((list) => list.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Tipos, categorías y marcas"
        subtitle="Administrá los recursos que se usan en la ficha de producto."
        icon={Package}
        maxWidth="980px"
        scrollBody
        footer={
          <>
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
          </>
        }
      >
        <div className="catalog-types">
          <div className="catalog-types__tabs" role="tablist" aria-label="Recurso">
            {(Object.keys(labels) as Array<keyof typeof labels>).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={mode === key}
                className={`catalog-types__tab${mode === key ? " is-active" : ""}`}
                onClick={() => {
                  setMode(key);
                  clear();
                  setError("");
                  setNotice("");
                }}
              >
                {labels[key].plural}
              </button>
            ))}
          </div>

          {notice && <p role="status" className="catalog-types__notice">{notice}</p>}
          {error && <p role="alert" className="catalog-types__error">{error}</p>}

          <div className="catalog-types__layout">
            <section className="catalog-card" aria-label={`Lista de ${current.plural.toLowerCase()}`}>
              <div className="catalog-card__header">
                <h4 className="catalog-card__title">{current.plural}</h4>
                <span className="catalog-badge">{entries.length}</span>
              </div>
              {entries.length === 0 ? (
                <p className="catalog-card__hint">{current.empty}</p>
              ) : (
                <div className="catalog-types__table-wrap">
                  <table className="catalog-types__table">
                    <thead>
                      <tr>
                        <th scope="col">Nombre</th>
                        {mode === "model" && <th scope="col">Marca</th>}
                        {mode === "type" && <th scope="col">Atributos</th>}
                        <th scope="col">Estado</th>
                        <th scope="col" className="catalog-types__actions-col">Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entries.map((item) => {
                        const type = mode === "type" ? types.find((t) => t.id === item.id) : undefined;
                        const attributeCount =
                          type?.product_type_attributes.filter((attr) => attr.is_active).length ?? 0;
                        const brandName =
                          brands.find((brand) => brand.id === models.find((m) => m.id === item.id)?.brand_id)?.name ?? "—";
                        return (
                          <tr key={item.id} className={item.id === id ? "is-selected" : undefined}>
                            <td className="catalog-types__name">{item.name}</td>
                            {mode === "model" && <td>{brandName}</td>}
                            {mode === "type" && <td>{attributeCount}</td>}
                            <td>
                              <span className="catalog-badge catalog-badge--ok">Activo</span>
                            </td>
                            <td className="catalog-types__actions-col">
                              <div className="catalog-types__actions">
                                <button
                                  type="button"
                                  className="catalog-icon-btn"
                                  aria-label={`Editar ${item.name}`}
                                  title="Editar"
                                  onClick={() => startEdit(item)}
                                >
                                  <Pencil size={16} aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  className="catalog-icon-btn catalog-icon-btn--danger"
                                  aria-label={`Dar de baja ${item.name}`}
                                  title="Dar de baja"
                                  onClick={() => setTarget({ id: item.id, name: item.name })}
                                >
                                  <Trash2 size={16} aria-hidden="true" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="catalog-card" aria-label="Formulario">
              <div className="catalog-card__header">
                <h4 className="catalog-card__title">
                  {id ? "Editar" : "Crear"} {current.singular}
                </h4>
              </div>
              <div className="catalog-types__fields">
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
                  </>
                )}
              </div>

              {mode === "type" && (
                <div className="catalog-sub">
                  <h5 className="catalog-sub__title">Atributos del tipo</h5>
                  {attributes.length === 0 && (
                    <p className="catalog-card__hint">Este tipo todavía no tiene atributos.</p>
                  )}
                  {attributes.map((attr, index) => (
                    <div
                      className="catalog-types__attr"
                      key={index}
                      role="group"
                      aria-label={`Atributo ${index + 1}`}
                    >
                      <label className="catalog-types__field">
                        <span>Clave</span>
                        <input
                          className="erp-form-input"
                          value={attr.key}
                          onChange={(event) => updateAttribute(index, { key: event.target.value })}
                        />
                      </label>
                      <label className="catalog-types__field">
                        <span>Etiqueta</span>
                        <input
                          className="erp-form-input"
                          value={attr.label}
                          onChange={(event) => updateAttribute(index, { label: event.target.value })}
                        />
                      </label>
                      <label className="catalog-types__field">
                        <span>Tipo de atributo</span>
                        <select
                          className="erp-form-select"
                          value={attr.kind}
                          onChange={(event) =>
                            updateAttribute(index, { kind: event.target.value as TypeAttribute["kind"] })
                          }
                        >
                          <option value="text">Texto</option>
                          <option value="number">Número</option>
                          <option value="select">Opciones</option>
                          <option value="boolean">Sí / No</option>
                        </select>
                      </label>
                      {attr.kind === "select" && (
                        <label className="catalog-types__field catalog-types__field--wide">
                          <span>Opciones separadas por coma</span>
                          <input
                            className="erp-form-input"
                            value={attr.options.join(",")}
                            onChange={(event) =>
                              updateAttribute(index, { options: event.target.value.split(",") })
                            }
                          />
                        </label>
                      )}
                      <label className="catalog-types__field">
                        <span>Orden</span>
                        <input
                          type="number"
                          className="erp-form-input"
                          value={attr.position}
                          onChange={(event) =>
                            updateAttribute(index, { position: Number(event.target.value) })
                          }
                        />
                      </label>
                      <label className="catalog-check">
                        <input
                          type="checkbox"
                          checked={attr.required}
                          onChange={(event) => updateAttribute(index, { required: event.target.checked })}
                        />
                        Obligatorio
                      </label>
                      <button
                        type="button"
                        className="catalog-icon-btn catalog-icon-btn--danger"
                        aria-label={`Quitar atributo ${index + 1}`}
                        title="Quitar atributo"
                        onClick={() => setAttributes((list) => list.filter((_, i) => i !== index))}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                  <div className="catalog-actions">
                    <button
                      type="button"
                      className="btn-secondary catalog-btn--sm"
                      onClick={() =>
                        setAttributes((list) => [
                          ...list,
                          {
                            key: "",
                            label: "",
                            kind: "text",
                            options: [],
                            required: false,
                            position: list.length + 1,
                            is_active: true,
                          },
                        ])
                      }
                    >
                      <Plus size={14} aria-hidden="true" />
                      Agregar atributo
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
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
