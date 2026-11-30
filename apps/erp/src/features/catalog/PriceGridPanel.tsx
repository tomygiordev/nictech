import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Calculator, ChevronLeft, ChevronRight, Eye, Pencil, RefreshCw, Search } from "lucide-react";
import {
  ConfirmDialog,
  FeedbackAlert,
  Modal,
  StatePanel,
} from "../../components/erp/WorkspaceUi";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { toUserMessage } from "../../lib/errors";
import { formatCurrency } from "../../lib/formatters";
import { supabase } from "../../lib/supabase";
import "./priceGrid.css";
import { loadCatalogTypes, type CatalogType } from "./catalogTypesApi";
import {
  MAX_PRICE_CHANGES,
  buildAdjustmentPreview,
  flattenPriceRows,
  priceMetrics,
  roundPrice,
  validatePrice,
  type PriceGridLine,
} from "./priceGrid";
import {
  PRICE_GRID_PAGE_SIZE,
  applyPriceChanges,
  loadAllPriceGridRows,
  loadPriceGridPage,
  type PriceGridFilters,
} from "./priceGridApi";

const bulkAdjustmentSchema = z.object({
  mode: z.enum(["percent", "amount"]),
  value: z.coerce.number({ message: "Ingresá un número." }).finite("Ingresá un número.")
    .refine((value) => value !== 0, "El ajuste no puede ser cero."),
  scope: z.enum(["selection", "filter"]),
}).superRefine((values, context) => {
  if (values.mode === "percent" && (values.value <= -100 || values.value > 1000)) {
    context.addIssue({
      code: "custom",
      path: ["value"],
      message: "El porcentaje debe estar entre -100 (excluido) y 1000.",
    });
  }
});
type BulkAdjustmentInput = z.input<typeof bulkAdjustmentSchema>;
type BulkAdjustmentValues = z.output<typeof bulkAdjustmentSchema>;

const inlinePriceSchema = z.coerce.number({ message: "Ingresá un precio válido." })
  .finite("Ingresá un precio válido.");

interface MasterOption { id: string; name: string }

const pct = (value: number | null) => (value === null ? "—" : `${value.toLocaleString("es-AR", { maximumFractionDigits: 1 })} %`);

/** Color del badge según el rango de rentabilidad (margen o markup, en %). */
function profitTone(value: number | null, thresholds: { low: number; high: number }): string {
  if (value === null) return "neutral";
  if (value < thresholds.low) return "cancelled";
  if (value < thresholds.high) return "pending";
  return "completed";
}

function ProfitBadge({ value, thresholds }: { value: number | null; thresholds: { low: number; high: number } }) {
  return <span className={`flow-status-pill ${profitTone(value, thresholds)}`}>{pct(value)}</span>;
}

const MARGIN_RANGE = { low: 15, high: 30 };
const MARKUP_RANGE = { low: 20, high: 50 };

export function PriceGridPanel() {
  const { hasPermission } = useErpAuth();
  const canManage = hasPermission("pricing.manage");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [typeId, setTypeId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [lines, setLines] = useState<PriceGridLine[]>([]);
  const [total, setTotal] = useState(0);
  const [canViewCost, setCanViewCost] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [types, setTypes] = useState<CatalogType[]>([]);
  const [categories, setCategories] = useState<MasterOption[]>([]);
  const [brands, setBrands] = useState<MasterOption[]>([]);
  const [selected, setSelected] = useState<Map<string, PriceGridLine>>(new Map());
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
  const [pendingEdit, setPendingEdit] = useState<{ line: PriceGridLine; newPrice: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{
    adjustment: BulkAdjustmentValues;
    lines: PriceGridLine[];
    truncated: boolean;
  } | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const form = useForm<BulkAdjustmentInput, unknown, BulkAdjustmentValues>({
    resolver: zodResolver(bulkAdjustmentSchema),
    defaultValues: { mode: "percent", value: 10, scope: "selection" },
  });

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    const loadMasters = async () => {
      try {
        const [typeList, categoryResult, brandResult] = await Promise.all([
          loadCatalogTypes(),
          supabase.from("product_categories").select("id, name").eq("is_active", true).order("name"),
          supabase.from("brands").select("id, name").eq("is_active", true).order("name"),
        ]);
        if (!active) return;
        setTypes(typeList ?? []);
        setCategories((categoryResult.data ?? []) as MasterOption[]);
        setBrands((brandResult.data ?? []) as MasterOption[]);
      } catch {
        // Los filtros quedan vacíos; la grilla sigue siendo utilizable.
      }
    };
    void loadMasters();
    return () => { active = false; };
  }, []);

  const filters = useMemo<PriceGridFilters>(
    () => ({ search: debouncedSearch, typeId, categoryId, brandId }),
    [debouncedSearch, typeId, categoryId, brandId],
  );

  useEffect(() => { setPage(0); }, [filters]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const result = await loadPriceGridPage(filters, page);
        if (!active) return;
        setLines(flattenPriceRows(result.rows));
        setTotal(result.total);
        setCanViewCost(result.can_view_cost);
      } catch (err) {
        if (!active) return;
        setLines([]);
        setTotal(0);
        setError(toUserMessage(err, "No se pudieron cargar los precios."));
      } finally {
        if (active) setLoading(false);
      }
    };
    void run();
    return () => { active = false; };
  }, [filters, page, version]);

  const lastPage = Math.max(0, Math.ceil(total / PRICE_GRID_PAGE_SIZE) - 1);
  const allPageSelected = lines.length > 0 && lines.every((line) => selected.has(line.key));

  const toggleLine = useCallback((line: PriceGridLine) => {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(line.key)) next.delete(line.key);
      else next.set(line.key, line);
      return next;
    });
  }, []);

  const togglePage = () => {
    setSelected((current) => {
      const next = new Map(current);
      if (allPageSelected) lines.forEach((line) => next.delete(line.key));
      else lines.forEach((line) => next.set(line.key, line));
      return next;
    });
  };

  const editPriceError = (line: PriceGridLine, text: string) => {
    const parsed = inlinePriceSchema.safeParse(text);
    if (!parsed.success) return parsed.error.issues[0]?.message ?? "Precio inválido.";
    const price = roundPrice(parsed.data);
    return validatePrice(price) ?? (price === line.price ? "El precio no cambió." : null);
  };

  const requestInlineSave = (line: PriceGridLine) => {
    if (!editing) return;
    const problem = editPriceError(line, editing.text);
    if (problem) {
      setFeedback({ type: "error", message: problem });
      return;
    }
    setPendingEdit({ line, newPrice: roundPrice(Number(editing.text)) });
  };

  const confirmInlineSave = async () => {
    if (!pendingEdit) return;
    setSaving(true);
    try {
      await applyPriceChanges(
        [{ line: pendingEdit.line, newPrice: pendingEdit.newPrice }],
        "Edición de precio desde la pantalla de precios",
      );
      setFeedback({ type: "success", message: `Precio de ${pendingEdit.line.label} actualizado.` });
      setPendingEdit(null);
      setEditing(null);
      setVersion((current) => current + 1);
    } catch (err) {
      setFeedback({ type: "error", message: toUserMessage(err, "No se pudo actualizar el precio.") });
      setPendingEdit(null);
    } finally {
      setSaving(false);
    }
  };

  const openPreview = async (values: BulkAdjustmentValues) => {
    setPreviewing(true);
    setFeedback(null);
    try {
      let source: PriceGridLine[];
      let truncated = false;
      if (values.scope === "selection") {
        source = [...selected.values()];
      } else {
        const all = await loadAllPriceGridRows(filters, MAX_PRICE_CHANGES);
        source = flattenPriceRows(all.rows);
        truncated = all.truncated;
      }
      if (source.length === 0) {
        setFeedback({ type: "error", message: "Seleccioná al menos un precio o ajustá los filtros." });
        return;
      }
      if (source.length > MAX_PRICE_CHANGES) {
        truncated = true;
        source = source.slice(0, MAX_PRICE_CHANGES);
      }
      setPreview({ adjustment: values, lines: source, truncated });
    } catch (err) {
      setFeedback({ type: "error", message: toUserMessage(err, "No se pudo preparar la vista previa.") });
    } finally {
      setPreviewing(false);
    }
  };

  const previewData = useMemo(
    () => (preview
      ? buildAdjustmentPreview(preview.lines, { mode: preview.adjustment.mode, value: preview.adjustment.value })
      : null),
    [preview],
  );

  const previewTotals = useMemo(() => {
    const applicable = previewData?.applicable ?? [];
    const delta = applicable.reduce((sum, line) => sum + (line.delta ?? 0), 0);
    const before = applicable.reduce((sum, line) => sum + line.price, 0);
    return { delta: roundPrice(delta), variation: before > 0 ? (delta / before) * 100 : null };
  }, [previewData]);

  const confirmBulk = async () => {
    if (!previewData || previewData.applicable.length === 0) return;
    setSaving(true);
    try {
      const result = await applyPriceChanges(
        previewData.applicable.flatMap((line) => (line.newPrice === null ? [] : [{ line, newPrice: line.newPrice }])),
        "Ajuste masivo de precios desde la pantalla de precios",
      );
      setFeedback({
        type: "success",
        message: `Se actualizaron ${result?.updated ?? previewData.applicable.length} precios.`,
      });
      setPreview(null);
      setSelected(new Map());
      setVersion((current) => current + 1);
    } catch (err) {
      setFeedback({ type: "error", message: toUserMessage(err, "No se pudo aplicar el ajuste masivo.") });
    } finally {
      setSaving(false);
    }
  };

  const colCount = (canManage ? 2 : 0) + 5 + (canViewCost ? 3 : 0);
  const pendingMetrics = pendingEdit ? {
    before: priceMetrics(pendingEdit.line.price, pendingEdit.line.cost),
    after: priceMetrics(pendingEdit.newPrice, pendingEdit.line.cost),
  } : null;

  const scopeLabel = form.watch("scope");
  return (
    <section className="flow-card price-grid" aria-label="Precios por producto">
      <div className="flow-card__header price-grid__header">
        <div>
          <h2 className="flow-card__title">Precios por producto</h2>
          <p className="flow-card__subtitle">
            Precio de venta, costo efectivo y rentabilidad. Las variantes con precio propio aparecen debajo de su producto.
          </p>
        </div>
        <button type="button" className="pag-btn" onClick={() => setVersion((v) => v + 1)} disabled={loading} title="Recargar precios" aria-label="Recargar precios">
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {feedback && <FeedbackAlert type={feedback.type} message={feedback.message} onClose={() => setFeedback(null)} />}

      <div className="price-grid__toolbar">
        <label className="erp-form-group price-grid__search">
          Buscar
          <span className="flow-search-pill">
            <Search size={15} aria-hidden />
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nombre o código" aria-label="Buscar por nombre o código" />
          </span>
        </label>
        <label className="erp-form-group">Tipo
          <select className="erp-form-input" value={typeId} onChange={(event) => setTypeId(event.target.value)}>
            <option value="">Todos</option>
            {types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
          </select>
        </label>
        <label className="erp-form-group">Categoría
          <select className="erp-form-input" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">Todas</option>
            {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="erp-form-group">Marca
          <select className="erp-form-input" value={brandId} onChange={(event) => setBrandId(event.target.value)}>
            <option value="">Todas</option>
            {brands.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </div>

      {canManage && (
        <form
          className="price-grid__adjust"
          onSubmit={form.handleSubmit((values) => openPreview(values))}
          noValidate
          aria-label="Ajuste masivo de precios"
        >
          <div className="price-grid__adjust-head">
            <span className="price-grid__adjust-icon"><Calculator size={18} aria-hidden /></span>
            <div>
              <h3 className="price-grid__adjust-title">Ajuste masivo</h3>
              <p className="price-grid__adjust-sub">
                Subí o bajá precios por porcentaje o monto. Primero ves una vista previa y recién después se aplica.
              </p>
            </div>
          </div>
          <div className="price-grid__adjust-fields">
            <label className="erp-form-group">Tipo de ajuste
              <select className="erp-form-input" {...form.register("mode")}>
                <option value="percent">Por porcentaje (%)</option>
                <option value="amount">Por monto ($)</option>
              </select>
            </label>
            <label className="erp-form-group">Valor (negativo para bajar)
              <input className="erp-form-input" type="number" step="0.01" {...form.register("value")} />
              {form.formState.errors.value && <span role="alert" className="price-grid__error">{form.formState.errors.value.message}</span>}
            </label>
            <label className="erp-form-group">Aplicar a
              <select className="erp-form-input" {...form.register("scope")}>
                <option value="selection">Selección ({selected.size})</option>
                <option value="filter">Todo el filtro ({total} productos)</option>
              </select>
            </label>
            <div className="price-grid__adjust-submit">
              <button className="btn-primary" type="submit" disabled={previewing}>
                <Eye size={15} aria-hidden />{previewing ? "Calculando…" : "Ver vista previa"}
              </button>
            </div>
          </div>
          <p className="price-grid__adjust-hint" data-scope={scopeLabel}>
            {scopeLabel === "selection"
              ? `Se ajustarán los ${selected.size} precios tildados en la tabla.`
              : `Se ajustarán los ${total} productos que coinciden con los filtros (hasta ${MAX_PRICE_CHANGES} por vez).`}
          </p>
        </form>
      )}
      {!canManage && <StatePanel type="empty" title="Modo consulta" message="Tu rol puede consultar los precios, pero no modificarlos." />}

      {loading ? <StatePanel type="loading" title="Cargando precios" message="Consultando el catálogo…" />
        : error ? <StatePanel type="error" title="Error al cargar precios" message={error} />
        : lines.length === 0 ? <StatePanel type="empty" title="Sin productos" message="No hay productos que coincidan con los filtros." />
        : (
          <div className="flow-table-wrapper">
            <table className="flow-table flow-table--dense">
              <thead>
                <tr>
                  {canManage && <th style={{ width: 36 }}><input type="checkbox" aria-label="Seleccionar la página" checked={allPageSelected} onChange={togglePage} /></th>}
                  <th>Producto</th><th>Tipo</th><th>Categoría</th><th>Marca</th>
                  {canViewCost && <th className="num">Costo efectivo</th>}
                  <th className="num">Precio</th>
                  {canViewCost && <th className="num">Markup</th>}
                  {canViewCost && <th className="num">Margen</th>}
                  {canManage && <th className="num" aria-label="Acciones" />}
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const metrics = priceMetrics(line.price, line.cost);
                  const isEditing = editing?.key === line.key;
                  return (
                    <tr key={line.key} className={line.variantId ? "price-grid__variant-row" : undefined}>
                      {canManage && <td><input type="checkbox" aria-label={`Seleccionar ${line.label}`} checked={selected.has(line.key)} onChange={() => toggleLine(line)} /></td>}
                      <td className={line.variantId ? "price-grid__variant-cell" : undefined}>
                        <strong className="price-grid__name">{line.label}</strong>
                        <div className="price-grid__code">{line.code}</div>
                        {line.webPrice !== null && <div className="price-grid__web-note">Tiene precio web propio: {formatCurrency(line.webPrice)} — este cambio no afecta la tienda</div>}
                      </td>
                      <td>{line.typeName ?? "—"}</td><td>{line.categoryName ?? "—"}</td><td>{line.brandName ?? "—"}</td>
                      {canViewCost && <td className="num">{formatCurrency(line.cost)}</td>}
                      <td className="num">
                        {isEditing ? (
                          <input
                            className="erp-form-input price-grid__price-input"
                            type="number"
                            step="0.01"
                            autoFocus
                            aria-label={`Nuevo precio de ${line.label}`}
                            value={editing.text}
                            onChange={(event) => setEditing({ key: line.key, text: event.target.value })}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") { event.preventDefault(); requestInlineSave(line); }
                              if (event.key === "Escape") setEditing(null);
                            }}
                          />
                        ) : <span className="amount-val">{formatCurrency(line.price)}</span>}
                      </td>
                      {canViewCost && <td className="num"><ProfitBadge value={metrics.markup} thresholds={MARKUP_RANGE} /></td>}
                      {canViewCost && <td className="num"><ProfitBadge value={metrics.margin} thresholds={MARGIN_RANGE} /></td>}
                      {canManage && (
                        <td className="num">
                          {isEditing ? (
                            <span className="price-grid__row-actions">
                              <button type="button" className="btn-primary price-grid__mini-btn" onClick={() => requestInlineSave(line)}>Guardar</button>
                              <button type="button" className="btn-secondary price-grid__mini-btn" onClick={() => setEditing(null)}>Cancelar</button>
                            </span>
                          ) : (
                            <button type="button" className="pag-btn" title="Editar precio" aria-label={`Editar precio de ${line.label}`} onClick={() => setEditing({ key: line.key, text: String(line.price) })}><Pencil size={14} /></button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

      {!loading && !error && lines.length > 0 && (
        <div className="price-grid__footer">
          <span>
            {total} productos · página {page + 1} de {lastPage + 1}
            {canManage && selected.size > 0 ? ` · ${selected.size} seleccionados` : ""}
            {!canViewCost ? " · Tu rol no ve costos." : ""}
          </span>
          {total > PRICE_GRID_PAGE_SIZE && (
            <div className="price-grid__pager">
              <button type="button" className="pag-btn" disabled={page === 0 || loading} onClick={() => setPage((p) => Math.max(0, p - 1))} aria-label="Página anterior"><ChevronLeft size={14} /> Anterior</button>
              <button type="button" className="pag-btn" disabled={page >= lastPage || loading} onClick={() => setPage((p) => Math.min(lastPage, p + 1))} aria-label="Página siguiente">Siguiente <ChevronRight size={14} /></button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={pendingEdit !== null}
        title="Confirmar cambio de precio"
        variant="primary"
        confirmLabel="Cambiar precio"
        isPending={saving}
        message={pendingEdit && pendingMetrics
          ? `${pendingEdit.line.label}: ${formatCurrency(pendingEdit.line.price)} → ${formatCurrency(pendingEdit.newPrice)}.${pendingEdit.line.cost !== null ? ` Margen: ${pct(pendingMetrics.before.margin)} → ${pct(pendingMetrics.after.margin)}.` : ""}`
          : ""}
        onConfirm={() => void confirmInlineSave()}
        onCancel={() => setPendingEdit(null)}
      />

      <Modal
        isOpen={preview !== null && previewData !== null}
        onClose={() => setPreview(null)}
        title="Vista previa del ajuste de precios"
        subtitle={preview
          ? `${preview.adjustment.mode === "percent" ? `${preview.adjustment.value} %` : formatCurrency(preview.adjustment.value)} sobre ${preview.lines.length} precios`
          : undefined}
        maxWidth="820px"
        footer={previewData && (
          <>
            <button type="button" className="btn-secondary" onClick={() => setPreview(null)} disabled={saving}>Cancelar</button>
            <button type="button" className="btn-primary" onClick={() => void confirmBulk()} disabled={saving || previewData.applicable.length === 0}>
              {saving ? "Aplicando…" : `Aplicar ${previewData.applicable.length} cambios`}
            </button>
          </>
        )}
      >
        {preview && previewData && (
          <>
            {preview.truncated && <FeedbackAlert type="error" message={`El filtro tiene más de ${MAX_PRICE_CHANGES} precios; solo se incluyen los primeros ${MAX_PRICE_CHANGES}. Acotá el filtro para el resto.`} />}
            {previewData.webPriceCount > 0 && <FeedbackAlert type="error" message={`${previewData.webPriceCount} filas tienen precio web propio: el cambio no afecta el precio de la tienda.`} />}
            {previewData.invalidCount > 0 && <FeedbackAlert type="error" message={`${previewData.invalidCount} precios no se pueden ajustar (quedarían en cero o negativos) y se omiten.`} />}
            <div className="price-preview__totals" aria-label="Totales de la vista previa">
              <div className="price-preview__stat"><span>Precios a cambiar</span><strong>{previewData.applicable.length}</strong></div>
              <div className="price-preview__stat"><span>Sin cambio u omitidos</span><strong>{previewData.lines.length - previewData.applicable.length}</strong></div>
              <div className="price-preview__stat"><span>Variación total</span><strong>{formatCurrency(previewTotals.delta)}</strong></div>
              <div className="price-preview__stat"><span>Variación promedio</span><strong>{pct(previewTotals.variation)}</strong></div>
            </div>
            <div className="flow-table-wrapper" style={{ maxHeight: 360, overflowY: "auto" }}>
              <table className="flow-table">
                <thead><tr><th>Producto</th><th className="num">Precio actual</th><th className="num">Precio nuevo</th><th className="num">Diferencia</th>{canViewCost && <th className="num">Margen</th>}</tr></thead>
                <tbody>
                  {previewData.lines.map((line) => (
                    <tr key={line.key}>
                      <td>{line.label}{line.webPrice !== null && <div style={{ fontSize: 11, opacity: 0.7 }}>Precio web propio: {formatCurrency(line.webPrice)}</div>}</td>
                      <td className="num">{formatCurrency(line.price)}</td>
                      <td className="num">{line.newPrice === null ? <span title={line.invalidReason ?? undefined}>Omitido</span> : formatCurrency(line.newPrice)}</td>
                      <td className="num">{line.delta === null ? "—" : formatCurrency(line.delta)}</td>
                      {canViewCost && <td className="num"><ProfitBadge value={line.oldMargin} thresholds={MARGIN_RANGE} /> → <ProfitBadge value={line.newMargin} thresholds={MARGIN_RANGE} /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Modal>
    </section>
  );
}
