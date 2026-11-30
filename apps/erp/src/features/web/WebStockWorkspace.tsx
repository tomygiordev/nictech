import React, { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import {
  Boxes,
  Eye,
  EyeOff,
  PackageCheck,
  RefreshCw,
  Search,
  Warehouse,
} from "lucide-react";
import { type ErpModuleId } from "@nictech/domain";
import { useErpAuth } from "../../auth/ErpAuthContext";
import {
  FeedbackAlert,
  KpiCard,
  StatePanel,
  StatusPill,
  WorkspaceHeader,
} from "../../components/erp/WorkspaceUi";
import { WebPublicationLoadMore } from "./WebPublicationLoadMore";
import { useWebPublicationPages } from "./useWebPublicationPages";
import { toUserMessage } from "../../lib/errors";
import {
  isWebSchemaMissing,
  setLocationWebStockContribution,
  setProductWebStockDisplayMode,
  setWebStockDisplayDefault,
  webPublicationQueryKey,
  webSettingsSummaryQueryKey,
  type WebCatalogProduct,
  type WebLocationStockConfig,
} from "./api";
import {
  formatStockStorefrontPreview,
  getStockDisplayModeMeta,
  globalWebStockSchema,
  STOCK_DISPLAY_MODE_OPTIONS,
  type GlobalWebStockFormValues,
  type ProductStockModeChoice,
  type StockDisplayMode,
} from "./schemas";

export interface WebStockWorkspaceProps {
  onSelectModule?: (id: ErpModuleId) => void;
}

type StockRuleFilter = "all" | "inherit" | StockDisplayMode;

export const WebStockWorkspace: React.FC<WebStockWorkspaceProps> = ({ onSelectModule }) => {
  const { organizationId, hasPermission } = useErpAuth();
  const queryClient = useQueryClient();

  const canManageStockMode =
    hasPermission("catalog.manage") ||
    hasPermission("stock.adjust") ||
    hasPermission("system.manage") ||
    hasPermission("web.manage");
  const canManageLocations =
    hasPermission("locations.manage") ||
    hasPermission("system.manage") ||
    hasPermission("web.manage");

  const [search, setSearch] = useState("");
  const [ruleFilter, setRuleFilter] = useState<StockRuleFilter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const query = useWebPublicationPages(organizationId, search);

  const form = useForm<GlobalWebStockFormValues>({
    resolver: zodResolver(globalWebStockSchema),
    defaultValues: { defaultStockDisplayMode: "availability" },
  });

  const { reset } = form;
  const savedDefault = query.data?.defaultStockDisplayMode;
  useEffect(() => {
    if (savedDefault) reset({ defaultStockDisplayMode: savedDefault });
  }, [savedDefault, reset]);

  const invalidateWebData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: webPublicationQueryKey(organizationId) }),
      queryClient.invalidateQueries({ queryKey: webSettingsSummaryQueryKey(organizationId) }),
    ]);
  };

  const defaultMode: StockDisplayMode = query.data?.defaultStockDisplayMode ?? "availability";
  const selectedGlobalMode = form.watch("defaultStockDisplayMode");
  const products = useMemo(
    () => (query.data?.products ?? []).filter((item) => item.is_active),
    [query.data],
  );
  const locations = useMemo(() => query.data?.locations ?? [], [query.data]);

  const kpis = useMemo(() => {
    const customRules = products.filter((p) => p.web_stock_display_mode !== null).length;
    const webLocations = locations.filter((loc) => loc.contributes_to_web_stock).length;
    const publishedZeroWebStock = products.filter(
      (p) => p.web_status === "published" && p.web_stock <= 0,
    ).length;
    return { customRules, webLocations, publishedZeroWebStock };
  }, [products, locations]);

  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      if (ruleFilter === "inherit" && product.web_stock_display_mode !== null) return false;
      if (
        ruleFilter !== "all" &&
        ruleFilter !== "inherit" &&
        product.web_stock_display_mode !== ruleFilter
      ) {
        return false;
      }
      return true;
    });
  }, [products, ruleFilter]);

  const handleSaveGlobalMode = form.handleSubmit(async (values) => {
    if (!canManageStockMode) return;
    try {
      await setWebStockDisplayDefault(values.defaultStockDisplayMode);
      await invalidateWebData();
      const meta = getStockDisplayModeMeta(values.defaultStockDisplayMode);
      setFeedback({
        type: "success",
        message: `Modo global de publicación de stock guardado: ${meta.label}.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo guardar la configuración global de stock web."),
      });
    }
  });

  const handleProductModeChange = async (
    product: WebCatalogProduct,
    choice: ProductStockModeChoice,
  ) => {
    if (!canManageStockMode || busyId) return;
    const nextMode = choice === "inherit" ? null : choice;
    try {
      setBusyId(product.id);
      await setProductWebStockDisplayMode(product.id, nextMode);
      await invalidateWebData();
      const label = product.public_name || product.internal_name;
      setFeedback({
        type: "success",
        message:
          nextMode === null
            ? `${label} volvió a heredar el modo global de stock web.`
            : `${label} ahora usa "${getStockDisplayModeMeta(nextMode).shortLabel}" en la web.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo actualizar el modo de stock del producto."),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleLocation = async (location: WebLocationStockConfig) => {
    if (!canManageLocations || busyId || location.is_online_integration) return;
    try {
      setBusyId(location.id);
      await setLocationWebStockContribution(location.id, !location.contributes_to_web_stock);
      await invalidateWebData();
      setFeedback({
        type: "success",
        message: !location.contributes_to_web_stock
          ? `El depósito ${location.name} ahora suma existencias a la página web.`
          : `El depósito ${location.name} dejó de publicar su stock en la página web.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo actualizar el depósito web."),
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flow-dashboard">
      <WorkspaceHeader
        title="Publicación de stock"
        description="Controlá de forma explícita qué stock del sistema se publica en la página web Nictech y cómo lo ven los clientes."
        badge={getStockDisplayModeMeta(defaultMode).shortLabel}
        badgeTone="info"
        actions={
          <div className="web-header-actions">
            {onSelectModule && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => onSelectModule("stock")}
              >
                <Boxes size={15} />
                Ir a stock interno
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
          icon={PackageCheck}
          iconVariant="green"
          label="Modo global vigente"
          value={getStockDisplayModeMeta(defaultMode).shortLabel}
          sublabel="Aplicado por defecto"
        />
        <KpiCard
          icon={Eye}
          iconVariant="navy"
          label="Con regla propia"
          value={kpis.customRules}
          sublabel="Excepciones por producto"
        />
        <KpiCard
          icon={Warehouse}
          iconVariant="steel"
          label="Depósitos en web"
          value={kpis.webLocations}
          sublabel={`de ${locations.length} activos`}
        />
        <KpiCard
          icon={EyeOff}
          iconVariant="amber"
          label="Publicados sin stock web"
          value={kpis.publishedZeroWebStock}
          sublabel="Revisar existencias o depósitos"
        />
      </div>

      <section className="flow-card" aria-labelledby="web-stock-global-title">
        <div className="flow-card__header">
          <div>
            <h3 id="web-stock-global-title" className="flow-card__title">
              Modo global de visualización de stock
            </h3>
            <p className="flow-card__subtitle">
              Se aplica a todos los productos que no tengan una regla individual. El stock real se
              sigue validando en el carrito y al cobrar.
            </p>
          </div>
        </div>

        <form onSubmit={(event) => void handleSaveGlobalMode(event)}>
          <div className="web-mode-grid" role="radiogroup" aria-label="Modo global de stock web">
            {STOCK_DISPLAY_MODE_OPTIONS.map((option) => {
              const isSelected = selectedGlobalMode === option.value;
              return (
                <label
                  key={option.value}
                  className={`web-mode-card ${isSelected ? "is-selected" : ""}`}
                >
                  <div className="web-mode-card__top">
                    <input
                      type="radio"
                      value={option.value}
                      disabled={!canManageStockMode}
                      {...form.register("defaultStockDisplayMode")}
                    />
                    <strong>{option.label}</strong>
                  </div>
                  <p className="web-mode-card__desc">{option.description}</p>
                  <div className="web-mode-card__preview">
                    <span>Con stock:</span> <strong>{option.previewWithStock}</strong>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="system-form-footer" style={{ marginTop: 16 }}>
            {!canManageStockMode && (
              <p className="system-muted-meta">
                Necesitás permiso de catálogo, stock o página web para cambiar esta opción.
              </p>
            )}
            <div className="system-form-footer__actions">
              <button
                type="submit"
                className="btn-primary"
                disabled={!canManageStockMode || form.formState.isSubmitting}
              >
                Guardar modo global
              </button>
            </div>
          </div>
        </form>
      </section>

      <section className="flow-card" aria-labelledby="web-stock-locations-title">
        <div className="flow-card__header">
          <div>
            <h3 id="web-stock-locations-title" className="flow-card__title">
              Depósitos que publican stock en la web
            </h3>
            <p className="flow-card__subtitle">
              El inventario interno permanece separado: solo los depósitos activados aquí suman
              stock disponible para la tienda online.
            </p>
          </div>
        </div>

        {locations.length === 0 ? (
          <StatePanel
            type="empty"
            title="Sin depósitos activos"
            message="Todavía no hay depósitos configurados en la organización."
          />
        ) : (
          <div className="system-switch-grid">
            {locations.map((loc) => {
              const inputId = `web-loc-${loc.id}`;
              return (
                <div key={loc.id} className="system-switch-row">
                  <div className="system-switch-row__info">
                    <div className="system-switch-row__title">
                      <label htmlFor={inputId} className="system-switch-row__label">
                        {loc.name}
                      </label>
                      <StatusPill variant={loc.contributes_to_web_stock ? "mint" : "slate"}>
                        {loc.code}
                      </StatusPill>
                      {loc.is_online_integration && <StatusPill variant="mint">Tienda online</StatusPill>}
                    </div>
                    <span className="system-switch-row__desc">
                      {loc.contributes_to_web_stock
                        ? "Publica su stock disponible en la tienda online"
                        : "Solo uso interno (no se publica en la web)"}
                    </span>
                  </div>
                  <span className="system-switch">
                    <input
                      id={inputId}
                      type="checkbox"
                      role="switch"
                      className="system-switch__input"
                      checked={loc.contributes_to_web_stock}
                      disabled={!canManageLocations || busyId === loc.id || loc.is_online_integration}
                      onChange={() => void handleToggleLocation(loc)}
                    />
                    <span className="system-switch__track" aria-hidden="true" />
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="flow-card" aria-labelledby="web-stock-products-title">
        <div className="flow-card__header web-toolbar-header">
          <div>
            <h3 id="web-stock-products-title" className="flow-card__title">
              Reglas por producto
            </h3>
            <p className="flow-card__subtitle">
              Sobrescribí el modo global en productos puntuales o dejalos heredando la regla general.
            </p>
          </div>
          <div className="flow-search-pill web-search-box">
            <Search size={15} />
            <input
              type="search"
              placeholder="Buscar producto…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Buscar producto en publicación de stock"
            />
          </div>
        </div>

        <div className="web-filter-pills" style={{ marginBottom: 14 }} role="group" aria-label="Filtrar por modo">
          {(
            [
              { id: "all", label: "Todos" },
              { id: "inherit", label: "Usan global" },
              { id: "exact", label: "Stock real" },
              { id: "availability", label: "Disponible / sin stock" },
              { id: "hidden", label: "No mostrar" },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              className={`btn-pill ${ruleFilter === pill.id ? "btn-pill--active" : ""}`}
              onClick={() => setRuleFilter(pill.id)}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {query.isLoading ? (
          <StatePanel type="loading" message="Cargando reglas de stock por producto…" />
        ) : (query.isError && !query.isFetchNextPageError) ? (
          <StatePanel
            type="error"
            title="No se pudieron cargar las reglas de stock"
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
                  <th>Producto</th>
                  <th className="num">Stock local</th>
                  <th className="num">Stock web</th>
                  <th>Modo en página web</th>
                  <th>Vista en tienda</th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => {
                  const displayName = product.public_name || product.internal_name;
                  const currentChoice: ProductStockModeChoice =
                    product.web_stock_display_mode ?? "inherit";
                  const effectiveMode: StockDisplayMode =
                    product.web_stock_display_mode ?? defaultMode;
                  const preview = formatStockStorefrontPreview(product.web_stock, effectiveMode);

                  return (
                    <tr key={product.id}>
                      <td>
                        <strong>{displayName}</strong>
                        <span className="web-meta-line">
                          {product.internal_code} ·{" "}
                          {product.web_status === "published" ? "Publicado" : "No publicado"}
                        </span>
                      </td>
                      <td className="num nowrap">{product.local_stock}</td>
                      <td className="num nowrap">
                        <strong>{product.web_stock}</strong>
                      </td>
                      <td>
                        <select
                          aria-label={`Modo de stock web para ${displayName}`}
                          className="erp-form-select web-mode-select"
                          value={currentChoice}
                          disabled={!canManageStockMode || busyId === product.id}
                          onChange={(event) =>
                            void handleProductModeChange(
                              product,
                              event.target.value as ProductStockModeChoice,
                            )
                          }
                        >
                          <option value="inherit">
                            Usar global ({getStockDisplayModeMeta(defaultMode).shortLabel})
                          </option>
                          <option value="exact">Stock real del sistema</option>
                          <option value="availability">Solo disponible / sin stock</option>
                          <option value="hidden">No mostrar stock</option>
                        </select>
                      </td>
                      <td className="nowrap">
                        <span className="web-preview-chip">{preview}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <WebPublicationLoadMore {...query} />
      </section>
    </div>
  );
};
