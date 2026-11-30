import React, { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import {
  CircleDollarSign,
  Edit2,
  Percent,
  RefreshCw,
  RotateCcw,
  Search,
  Tag,
} from "lucide-react";
import { type ErpModuleId } from "@nictech/domain";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { Field } from "../../components/erp/FormFeedback";
import {
  FeedbackAlert,
  KpiCard,
  Modal,
  StatePanel,
  StatusPill,
  WorkspaceHeader,
} from "../../components/erp/WorkspaceUi";
import { WebPublicationLoadMore } from "./WebPublicationLoadMore";
import { useWebPublicationPages } from "./useWebPublicationPages";
import { toUserMessage } from "../../lib/errors";
import { formatCurrency } from "../../lib/formatters";
import {
  applyBulkWebPriceAdjustment,
  isWebSchemaMissing,
  setWebPrice,
  webPublicationQueryKey,
  webSettingsSummaryQueryKey,
  type WebCatalogProduct,
  type WebCatalogVariant,
} from "./api";
import {
  bulkWebPriceSchema,
  calculatePriceDifferencePercent,
  parseOptionalWebPrice,
  webPriceEditSchema,
  type BulkWebPriceFormValues,
  type WebPriceEditFormValues,
} from "./schemas";

export interface WebPricingWorkspaceProps {
  onSelectModule?: (id: ErpModuleId) => void;
}

type PriceFilter = "all" | "custom" | "inherited" | "published";

interface PriceEditTarget {
  productId: string;
  variantId: string | null;
  title: string;
  localPrice: number;
  currentWebPrice: number | null;
}

export const WebPricingWorkspace: React.FC<WebPricingWorkspaceProps> = ({ onSelectModule }) => {
  const { organizationId, hasPermission } = useErpAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission("pricing.manage") || hasPermission("web.manage");

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<PriceFilter>("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editTarget, setEditTarget] = useState<PriceEditTarget | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error" | "info"; message: string } | null>(null);

  const query = useWebPublicationPages(organizationId, search);

  const editForm = useForm<WebPriceEditFormValues>({
    resolver: zodResolver(webPriceEditSchema),
    defaultValues: { webPriceArs: "" },
  });

  const bulkForm = useForm<BulkWebPriceFormValues>({
    resolver: zodResolver(bulkWebPriceSchema),
    defaultValues: { mode: "percent_over_local", percent: "10" },
  });

  const invalidateWebData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: webPublicationQueryKey(organizationId) }),
      queryClient.invalidateQueries({ queryKey: webSettingsSummaryQueryKey(organizationId) }),
    ]);
  };

  const products = useMemo(
    () => (query.data?.products ?? []).filter((item) => item.is_active),
    [query.data],
  );

  const hasCustomPrice = (product: WebCatalogProduct): boolean =>
    product.web_price_ars !== null || product.variants.some((v) => v.web_price_ars !== null);

  const kpis = useMemo(() => {
    const customCount = products.filter(hasCustomPrice).length;
    const inheritedCount = products.length - customCount;
    const publishedCount = products.filter((p) => p.web_status === "published").length;
    const diffs = products
      .map((p) => calculatePriceDifferencePercent(p.base_sale_price, p.web_price_ars))
      .filter((value): value is number => value !== null);
    const avgDiff = diffs.length > 0
      ? Math.round((diffs.reduce((acc, v) => acc + v, 0) / diffs.length) * 10) / 10
      : null;
    return { customCount, inheritedCount, publishedCount, avgDiff };
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      if (filter === "custom" && !hasCustomPrice(product)) return false;
      if (filter === "inherited" && hasCustomPrice(product)) return false;
      if (filter === "published" && product.web_status !== "published") return false;
      return true;
    });
  }, [products, filter]);

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAllFiltered = () => {
    const filteredIds = filteredProducts.map((item) => item.id);
    const allSelected =
      filteredIds.length > 0 && filteredIds.every((id) => selectedIds.includes(id));
    setSelectedIds(allSelected ? [] : filteredIds);
  };

  const openProductEdit = (product: WebCatalogProduct) => {
    setEditTarget({
      productId: product.id,
      variantId: null,
      title: product.public_name || product.internal_name,
      localPrice: product.base_sale_price,
      currentWebPrice: product.web_price_ars,
    });
    editForm.reset({
      webPriceArs: product.web_price_ars !== null ? String(product.web_price_ars) : "",
    });
  };

  const openVariantEdit = (product: WebCatalogProduct, variant: WebCatalogVariant) => {
    const localVariantPrice = variant.final_price_ars ?? product.base_sale_price;
    setEditTarget({
      productId: product.id,
      variantId: variant.id,
      title: `${product.public_name || product.internal_name} · ${variant.name}`,
      localPrice: localVariantPrice,
      currentWebPrice: variant.web_price_ars,
    });
    editForm.reset({
      webPriceArs: variant.web_price_ars !== null ? String(variant.web_price_ars) : "",
    });
  };

  const handleSaveSinglePrice = editForm.handleSubmit(async (values) => {
    if (!editTarget || !canManage) return;
    try {
      const parsedPrice = parseOptionalWebPrice(values.webPriceArs);
      await setWebPrice(editTarget.productId, editTarget.variantId, parsedPrice);
      await invalidateWebData();
      setFeedback({
        type: "success",
        message:
          parsedPrice === null
            ? `${editTarget.title} ahora hereda el precio del local en la tienda online.`
            : `Precio web de ${editTarget.title} actualizado a ${formatCurrency(parsedPrice)}.`,
      });
      setEditTarget(null);
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo guardar el precio web."),
      });
    }
  });

  const handleClearSinglePrice = async (
    productId: string,
    variantId: string | null,
    label: string,
  ) => {
    if (!canManage) return;
    try {
      await setWebPrice(productId, variantId, null);
      await invalidateWebData();
      setFeedback({
        type: "success",
        message: `${label} volvió a usar el precio del local en la web.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo restablecer el precio web."),
      });
    }
  };

  const handleBulkSubmit = bulkForm.handleSubmit(async (values) => {
    if (!canManage) return;
    const targetIds = selectedIds.length > 0
      ? selectedIds
      : products.filter((p) => p.web_status === "published").map((p) => p.id);

    if (targetIds.length === 0) {
      setFeedback({
        type: "info",
        message: "Seleccioná al menos un producto o publicá productos para aplicar el ajuste.",
      });
      return;
    }

    try {
      const percent =
        values.mode === "percent_over_local"
          ? Number(values.percent.replace(",", "."))
          : null;
      const count = await applyBulkWebPriceAdjustment(targetIds, values.mode, percent);
      await invalidateWebData();
      setSelectedIds([]);
      setFeedback({
        type: "success",
        message:
          values.mode === "clear_override"
            ? `${count} productos volvieron a usar el precio del local en la tienda online.`
            : `Ajuste web del ${percent}% aplicado sobre ${count} productos sin alterar el mostrador.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo aplicar el ajuste masivo de precios web."),
      });
    }
  });

  const bulkMode = bulkForm.watch("mode");

  return (
    <div className="flow-dashboard">
      <WorkspaceHeader
        title="Precios web"
        description="Definí precios propios para la tienda online Nictech sin modificar los precios de mostrador (POS)."
        badge={query.isLoading ? undefined : `${kpis.customCount} diferenciados`}
        badgeTone="info"
        actions={
          <div className="web-header-actions">
            {onSelectModule && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => onSelectModule("pricing")}
              >
                <Tag size={15} />
                Promos y dólar
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
            >
              <RefreshCw size={15} className={query.isFetching ? "animate-spin" : ""} />
              Actualizar
            </button>
          </div>
        }
      />

      {feedback && (
        <FeedbackAlert
          type={feedback.type}
          message={feedback.message}
          onClose={() => setFeedback(null)}
        />
      )}

      <div className="kpi-grid">
        <KpiCard
          icon={CircleDollarSign}
          iconVariant="navy"
          label="Con precio web propio"
          value={kpis.customCount}
          sublabel="Separados del local"
        />
        <KpiCard
          icon={Tag}
          iconVariant="green"
          label="Usan precio del local"
          value={kpis.inheritedCount}
          sublabel="Sincronizados al base"
        />
        <KpiCard
          icon={Percent}
          iconVariant="amber"
          label="Diferencia promedio"
          value={kpis.avgDiff === null ? "—" : `${kpis.avgDiff > 0 ? "+" : ""}${kpis.avgDiff}%`}
          sublabel="Respecto al local"
        />
        <KpiCard
          icon={CircleDollarSign}
          iconVariant="steel"
          label="Publicados en tienda"
          value={kpis.publishedCount}
          sublabel="Con precio visible online"
        />
      </div>

      <section className="flow-card" aria-labelledby="web-bulk-pricing-title">
        <div className="flow-card__header">
          <div>
            <h3 id="web-bulk-pricing-title" className="flow-card__title">
              Ajuste rápido de precios web
            </h3>
            <p className="flow-card__subtitle">
              Aplicá un recargo o descuento respecto al precio local sobre los{" "}
              {selectedIds.length > 0
                ? `${selectedIds.length} productos seleccionados`
                : "productos publicados"}
              . El precio del mostrador (POS) no cambia.
            </p>
          </div>
        </div>

        <form onSubmit={(event) => void handleBulkSubmit(event)} className="web-bulk-form">
          <Field label="Acción masiva" error={bulkForm.formState.errors.mode?.message}>
            {(a11y) => (
              <select
                {...a11y}
                className="erp-form-select"
                disabled={!canManage}
                {...bulkForm.register("mode")}
              >
                <option value="percent_over_local">Calcular % sobre precio local</option>
                <option value="clear_override">Volver a heredar precio del local</option>
              </select>
            )}
          </Field>

          {bulkMode === "percent_over_local" && (
            <Field
              label="Porcentaje (%)"
              hint="Ej.: 10 para sumar 10% o -5 para bajar 5%"
              error={bulkForm.formState.errors.percent?.message}
            >
              {(a11y) => (
                <input
                  {...a11y}
                  type="text"
                  inputMode="decimal"
                  className="erp-form-input"
                  disabled={!canManage}
                  {...bulkForm.register("percent")}
                />
              )}
            </Field>
          )}

          <div className="web-bulk-form__submit">
            <button
              type="submit"
              className="btn-primary"
              disabled={!canManage || bulkForm.formState.isSubmitting}
            >
              Aplicar a precios web
            </button>
          </div>
        </form>
      </section>

      <section className="flow-card">
        <div className="flow-card__header web-toolbar-header">
          <div className="web-filter-pills" role="group" aria-label="Filtrar precios web">
            {(
              [
                { id: "all", label: `Todos (${products.length})` },
                { id: "custom", label: `Precio web propio (${kpis.customCount})` },
                { id: "inherited", label: `Igual al local (${kpis.inheritedCount})` },
                { id: "published", label: "Publicados" },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                className={`btn-pill ${filter === pill.id ? "btn-pill--active" : ""}`}
                onClick={() => setFilter(pill.id)}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <div className="flow-search-pill web-search-box">
            <Search size={15} />
            <input
              type="search"
              placeholder="Buscar por nombre o SKU…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Buscar precios web"
            />
          </div>
        </div>

        {query.isLoading ? (
          <StatePanel type="loading" message="Cargando precios web…" />
        ) : (query.isError && !query.isFetchNextPageError) ? (
          <StatePanel
            type="error"
            title="No se pudieron leer los precios web"
            message={
              isWebSchemaMissing(query.error)
                ? "Falta aplicar la migración de publicación web en la base de datos."
                : toUserMessage(query.error, "Reintentá en unos segundos.")
            }
          />
        ) : filteredProducts.length === 0 ? (
          <StatePanel
            type="empty"
            title="Sin productos para mostrar"
            message="No hay productos que coincidan con el filtro seleccionado."
          />
        ) : (
          <div className="flow-table-wrapper">
            <table className="flow-table flow-table--dense">
              <thead>
                <tr>
                  <th style={{ width: 36 }}>
                    <input
                      type="checkbox"
                      aria-label="Seleccionar todos los productos filtrados"
                      checked={
                        filteredProducts.length > 0 &&
                        filteredProducts.every((item) => selectedIds.includes(item.id))
                      }
                      onChange={toggleSelectAllFiltered}
                    />
                  </th>
                  <th>Producto / Variante</th>
                  <th className="num">Precio local (POS)</th>
                  <th className="num">Precio web</th>
                  <th className="num">Diferencia</th>
                  <th className="num">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => {
                  const displayName = product.public_name || product.internal_name;
                  const diff = calculatePriceDifferencePercent(
                    product.base_sale_price,
                    product.web_price_ars,
                  );

                  return (
                    <React.Fragment key={product.id}>
                      <tr>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Seleccionar ${displayName}`}
                            checked={selectedIds.includes(product.id)}
                            onChange={() => toggleSelection(product.id)}
                          />
                        </td>
                        <td>
                          <strong>{displayName}</strong>
                          <span className="web-meta-line">
                            {product.internal_code} ·{" "}
                            {product.web_status === "published" ? "Publicado" : "No publicado"}
                          </span>
                        </td>
                        <td className="num nowrap">{formatCurrency(product.base_sale_price)}</td>
                        <td className="num nowrap">
                          <strong>{formatCurrency(product.effective_web_price)}</strong>
                          {product.web_price_ars === null ? (
                            <span className="web-meta-line">Usa precio local</span>
                          ) : (
                            <span className="web-meta-line">Diferenciado</span>
                          )}
                        </td>
                        <td className="num nowrap">
                          {diff === null ? (
                            <StatusPill variant="slate">Igual</StatusPill>
                          ) : (
                            <StatusPill variant={diff >= 0 ? "sky" : "mint"}>
                              {diff > 0 ? `+${diff}%` : `${diff}%`}
                            </StatusPill>
                          )}
                        </td>
                        <td className="num nowrap">
                          <div className="web-row-actions">
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={!canManage}
                              onClick={() => openProductEdit(product)}
                            >
                              <Edit2 size={14} />
                              Precio web
                            </button>
                            {product.web_price_ars !== null && (
                              <button
                                type="button"
                                className="btn-ghost"
                                disabled={!canManage}
                                onClick={() =>
                                  void handleClearSinglePrice(product.id, null, displayName)
                                }
                              >
                                <RotateCcw size={14} />
                                Usar local
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {product.variants.map((variant) => {
                        const localVarPrice = variant.final_price_ars ?? product.base_sale_price;
                        const effectiveVarWebPrice =
                          variant.web_price_ars ??
                          variant.final_price_ars ??
                          product.web_price_ars ??
                          product.base_sale_price;
                        const varDiff = calculatePriceDifferencePercent(
                          localVarPrice,
                          variant.web_price_ars,
                        );
                        return (
                          <tr key={variant.id} className="web-variant-row">
                            <td />
                            <td>
                              <span className="web-variant-indent">↳ {variant.name}</span>
                              <span className="web-meta-line">{variant.code}</span>
                            </td>
                            <td className="num nowrap">{formatCurrency(localVarPrice)}</td>
                            <td className="num nowrap">
                              <strong>{formatCurrency(effectiveVarWebPrice)}</strong>
                              <span className="web-meta-line">
                                {variant.web_price_ars !== null
                                  ? "Precio web propio"
                                  : "Hereda precio"}
                              </span>
                            </td>
                            <td className="num nowrap">
                              {varDiff === null ? (
                                <StatusPill variant="slate">Hereda</StatusPill>
                              ) : (
                                <StatusPill variant={varDiff >= 0 ? "sky" : "mint"}>
                                  {varDiff > 0 ? `+${varDiff}%` : `${varDiff}%`}
                                </StatusPill>
                              )}
                            </td>
                            <td className="num nowrap">
                              <div className="web-row-actions">
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  disabled={!canManage}
                                  onClick={() => openVariantEdit(product, variant)}
                                >
                                  <Edit2 size={13} />
                                  Editar
                                </button>
                                {variant.web_price_ars !== null && (
                                  <button
                                    type="button"
                                    className="btn-ghost"
                                    disabled={!canManage}
                                    onClick={() =>
                                      void handleClearSinglePrice(
                                        product.id,
                                        variant.id,
                                        `${displayName} · ${variant.name}`,
                                      )
                                    }
                                  >
                                    <RotateCcw size={13} />
                                    Local
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <WebPublicationLoadMore {...query} />
      </section>

      <Modal
        isOpen={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title="Precio web diferenciado"
        subtitle={editTarget?.title}
        icon={CircleDollarSign}
        maxWidth="480px"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setEditTarget(null)}>
              Cancelar
            </button>
            <button
              type="submit"
              form="web-price-single-form"
              className="btn-primary"
              disabled={!canManage || editForm.formState.isSubmitting}
            >
              Guardar precio web
            </button>
          </>
        }
      >
        <form
          id="web-price-single-form"
          onSubmit={(event) => void handleSaveSinglePrice(event)}
          className="web-modal-form"
        >
          {editTarget && (
            <div className="web-price-summary-box">
              <span>Precio actual en mostrador (POS):</span>
              <strong>{formatCurrency(editTarget.localPrice)}</strong>
            </div>
          )}

          <Field
            label="Precio en página web (ARS)"
            hint="Dejalo vacío para que la tienda use automáticamente el precio del local."
            error={editForm.formState.errors.webPriceArs?.message}
          >
            {(a11y) => (
              <input
                {...a11y}
                type="text"
                inputMode="decimal"
                className="erp-form-input"
                placeholder="Ej.: 145000"
                {...editForm.register("webPriceArs")}
              />
            )}
          </Field>
        </form>
      </Modal>
    </div>
  );
};
