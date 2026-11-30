import React, { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import {
  Edit2,
  Eye,
  EyeOff,
  Globe,
  Image as ImageIcon,
  RefreshCw,
  Search,
  Star,
  Tag,
  Upload,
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
import { checklistLabels } from "../catalog/sheetSchema";
import {
  getWebPublishChecklist,
  isWebSchemaMissing,
  publishWebProduct,
  resolveWebImagePreviewUrl,
  setProductWebFeatured,
  unpublishWebProduct,
  updateWebCatalogItem,
  uploadWebProductImage,
  webPublicationQueryKey,
  webSettingsSummaryQueryKey,
  type WebCatalogProduct,
} from "./api";
import {
  webCatalogItemSchema,
  type WebCatalogItemFormValues,
} from "./schemas";

export interface WebCatalogWorkspaceProps {
  onSelectModule?: (id: ErpModuleId) => void;
}

type CatalogWebFilter = "all" | "published" | "paused" | "draft" | "featured";

const STATUS_PILL_VARIANT: Record<WebCatalogProduct["web_status"], "mint" | "amber" | "slate"> = {
  published: "mint",
  paused: "amber",
  draft: "slate",
};

const STATUS_LABEL: Record<WebCatalogProduct["web_status"], string> = {
  published: "Publicado",
  paused: "Pausado",
  draft: "Borrador",
};

export const WebCatalogWorkspace: React.FC<WebCatalogWorkspaceProps> = ({ onSelectModule }) => {
  const { organizationId, hasPermission } = useErpAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission("catalog.manage") || hasPermission("web.manage");

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CatalogWebFilter>("all");
  const [feedback, setFeedback] = useState<{ type: "success" | "error" | "warning"; message: string } | null>(null);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [editingProduct, setEditingProduct] = useState<WebCatalogProduct | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);

  const query = useWebPublicationPages(organizationId, search);

  const form = useForm<WebCatalogItemFormValues>({
    resolver: zodResolver(webCatalogItemSchema),
    defaultValues: {
      publicName: "",
      publicDescription: "",
      webImagePath: "",
      isFeatured: false,
    },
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

  const kpis = useMemo(() => {
    const published = products.filter((p) => p.web_status === "published").length;
    const unpublished = products.length - published;
    const featured = products.filter((p) => p.is_featured).length;
    const missingPhoto = products.filter((p) => !p.primary_image_url).length;
    return { published, unpublished, featured, missingPhoto };
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      if (filter === "published" && product.web_status !== "published") return false;
      if (filter === "paused" && product.web_status !== "paused") return false;
      if (filter === "draft" && product.web_status !== "draft") return false;
      if (filter === "featured" && !product.is_featured) return false;
      return true;
    });
  }, [products, filter]);

  const openEditModal = (product: WebCatalogProduct) => {
    setEditingProduct(product);
    form.reset({
      publicName: product.public_name ?? "",
      publicDescription: product.public_description ?? "",
      webImagePath: product.primary_image_url ?? product.web_image_path ?? "",
      isFeatured: product.is_featured,
    });
  };

  const closeEditModal = () => {
    setEditingProduct(null);
    setUploadingImage(false);
  };

  const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !canManage) return;
    try {
      setUploadingImage(true);
      const url = await uploadWebProductImage(file);
      form.setValue("webImagePath", url, { shouldDirty: true, shouldValidate: true });
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo subir la imagen principal."),
      });
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSaveWebItem = form.handleSubmit(async (values) => {
    if (!editingProduct || !canManage) return;
    try {
      await updateWebCatalogItem({
        productId: editingProduct.id,
        publicName: values.publicName,
        publicDescription: values.publicDescription,
        webImagePath: values.webImagePath,
        isFeatured: values.isFeatured,
      });
      await invalidateWebData();
      setFeedback({
        type: "success",
        message: `Publicación web actualizada para ${values.publicName || editingProduct.internal_name}.`,
      });
      closeEditModal();
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo guardar la ficha web."),
      });
    }
  });

  const handleToggleFeatured = async (product: WebCatalogProduct) => {
    if (!canManage || busyProductId) return;
    try {
      setBusyProductId(product.id);
      await setProductWebFeatured(product.id, !product.is_featured);
      await invalidateWebData();
      setFeedback({
        type: "success",
        message: !product.is_featured
          ? `${product.public_name || product.internal_name} quedó destacado en la tienda Nictech.`
          : `${product.public_name || product.internal_name} dejó de figurar como destacado.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo actualizar el estado destacado."),
      });
    } finally {
      setBusyProductId(null);
    }
  };

  const handleTogglePublish = async (product: WebCatalogProduct) => {
    if (!canManage || busyProductId) return;
    try {
      setBusyProductId(product.id);
      if (product.web_status === "published") {
        await unpublishWebProduct(product.id);
        await invalidateWebData();
        setFeedback({
          type: "success",
          message: `${product.public_name || product.internal_name} fue pausado en la tienda online.`,
        });
        return;
      }

      const checklist = await getWebPublishChecklist(product.id);
      if (!checklist.ready) {
        const missingText = checklist.missing
          .map((code) => (checklistLabels[code] ?? code).replace(/\.+$/, ""))
          .join(", ");
        setFeedback({
          type: "warning",
          message: `Faltan requisitos para publicar: ${missingText}.`,
        });
        return;
      }

      await publishWebProduct(product.id);
      await invalidateWebData();
      setFeedback({
        type: "success",
        message: `${product.public_name || product.internal_name} ya está publicado en la tienda online.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: toUserMessage(err, "No se pudo cambiar el estado de publicación web."),
      });
    } finally {
      setBusyProductId(null);
    }
  };

  const watchedImage = form.watch("webImagePath");
  const modalImagePreview = resolveWebImagePreviewUrl(watchedImage);

  return (
    <div className="flow-dashboard">
      <WorkspaceHeader
        title="Catálogo web"
        description="Elegí qué productos aparecen en la tienda online Nictech, con su foto principal, descripción web y destacados."
        badge={query.isLoading ? undefined : `${kpis.published} publicados`}
        badgeTone="info"
        actions={
          <div className="web-header-actions">
            {onSelectModule && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => onSelectModule("catalog")}
              >
                <Tag size={15} />
                Catálogo maestro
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
          icon={Globe}
          iconVariant="green"
          label="Publicados en web"
          value={kpis.published}
          sublabel="Visibles en la tienda Nictech"
        />
        <KpiCard
          icon={EyeOff}
          iconVariant="amber"
          label="Sin publicar / pausados"
          value={kpis.unpublished}
          sublabel="Solo en catálogo interno"
        />
        <KpiCard
          icon={Star}
          iconVariant="navy"
          label="Destacados"
          value={kpis.featured}
          sublabel="Priorizados en la tienda"
        />
        <KpiCard
          icon={ImageIcon}
          iconVariant="rose"
          label="Sin foto principal"
          value={kpis.missingPhoto}
          sublabel="Requieren foto para publicar"
        />
      </div>

      <section className="flow-card">
        <div className="flow-card__header web-toolbar-header">
          <div className="web-filter-pills" role="group" aria-label="Filtrar catálogo web">
            {(
              [
                { id: "all", label: `Todos (${products.length})` },
                { id: "published", label: `Publicados (${kpis.published})` },
                { id: "paused", label: "Pausados" },
                { id: "draft", label: "Borrador" },
                { id: "featured", label: `Destacados (${kpis.featured})` },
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
              aria-label="Buscar en catálogo web"
            />
          </div>
        </div>

        {query.isLoading ? (
          <StatePanel type="loading" message="Cargando productos del catálogo web…" />
        ) : (query.isError && !query.isFetchNextPageError) ? (
          <StatePanel
            type="error"
            title="No se pudo leer el catálogo web"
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
                  <th>Descripción web</th>
                  <th>Precio web</th>
                  <th>Estado</th>
                  <th>Destacado</th>
                  <th className="num">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => {
                  const isBusy = busyProductId === product.id;
                  const displayName = product.public_name || product.internal_name;
                  return (
                    <tr key={product.id}>
                      <td>
                        <div className="web-product-cell">
                          {product.primary_image_url ? (
                            <img
                              src={product.primary_image_url}
                              alt={displayName}
                              className="web-thumb"
                            />
                          ) : (
                            <div className="web-thumb web-thumb--empty" aria-hidden="true">
                              <ImageIcon size={16} />
                            </div>
                          )}
                          <div className="web-product-cell__text">
                            <strong>{displayName}</strong>
                            <span className="web-meta-line">
                              {product.internal_code}
                              {product.brand_name ? ` · ${product.brand_name}` : ""}
                              {product.category_name ? ` · ${product.category_name}` : ""}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="web-desc-snippet">
                          {product.public_description || "Sin descripción web"}
                        </span>
                      </td>
                      <td className="nowrap">
                        <strong>{formatCurrency(product.effective_web_price)}</strong>
                        {product.web_price_ars !== null && (
                          <span className="web-meta-line">Precio web propio</span>
                        )}
                      </td>
                      <td className="nowrap">
                        <StatusPill variant={STATUS_PILL_VARIANT[product.web_status]}>
                          {product.web_status === "published" && product.is_purchasable === false
                            ? "Solo consulta"
                            : STATUS_LABEL[product.web_status]}
                        </StatusPill>
                      </td>
                      <td className="nowrap">
                        <button
                          type="button"
                          className={`btn-pill ${product.is_featured ? "btn-pill--active" : ""}`}
                          disabled={!canManage || isBusy}
                          aria-pressed={product.is_featured}
                          onClick={() => void handleToggleFeatured(product)}
                        >
                          <Star size={13} />
                          {product.is_featured ? "Destacado" : "Destacar"}
                        </button>
                      </td>
                      <td className="num nowrap">
                        <div className="web-row-actions">
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={!canManage || isBusy}
                            onClick={() => openEditModal(product)}
                          >
                            <Edit2 size={14} />
                            Editar web
                          </button>
                          <button
                            type="button"
                            className={
                              product.web_status === "published" ? "btn-secondary" : "btn-primary"
                            }
                            disabled={!canManage || isBusy}
                            onClick={() => void handleTogglePublish(product)}
                          >
                            {product.web_status === "published" ? (
                              <>
                                <EyeOff size={14} />
                                Pausar
                              </>
                            ) : (
                              <>
                                <Eye size={14} />
                                Publicar
                              </>
                            )}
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
        <WebPublicationLoadMore {...query} />
      </section>

      <Modal
        isOpen={Boolean(editingProduct)}
        onClose={closeEditModal}
        title="Editar publicación web"
        subtitle={
          editingProduct
            ? `${editingProduct.internal_name} (${editingProduct.internal_code})`
            : undefined
        }
        icon={Globe}
        maxWidth="600px"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={closeEditModal}>
              Cancelar
            </button>
            <button
              type="submit"
              form="web-catalog-edit-form"
              className="btn-primary"
              disabled={!canManage || form.formState.isSubmitting || uploadingImage}
            >
              Guardar ficha web
            </button>
          </>
        }
      >
        <form
          id="web-catalog-edit-form"
          onSubmit={(event) => void handleSaveWebItem(event)}
          className="web-modal-form"
        >
          <Field
            label="Nombre en la página web"
            hint="Si lo dejás vacío, la tienda usa el nombre interno del catálogo."
            error={form.formState.errors.publicName?.message}
          >
            {(a11y) => (
              <input
                {...a11y}
                type="text"
                className="erp-form-input"
                placeholder={editingProduct?.internal_name}
                {...form.register("publicName")}
              />
            )}
          </Field>

          <Field
            label="Descripción web"
            hint="Visible en la tarjeta y detalle del producto en Nictech."
            error={form.formState.errors.publicDescription?.message}
          >
            {(a11y) => (
              <textarea
                {...a11y}
                rows={4}
                className="erp-form-textarea"
                placeholder="Especificaciones, garantía, accesorios incluidos…"
                {...form.register("publicDescription")}
              />
            )}
          </Field>

          <Field
            label="Foto principal (URL o subir archivo)"
            error={form.formState.errors.webImagePath?.message}
          >
            {(a11y) => (
              <div className="web-photo-field">
                <input
                  {...a11y}
                  type="text"
                  className="erp-form-input"
                  placeholder="https://… o ruta en product_images"
                  {...form.register("webImagePath")}
                />
                <label className="btn-secondary web-upload-btn">
                  <Upload size={14} />
                  {uploadingImage ? "Subiendo…" : "Subir foto"}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingImage || !canManage}
                    onChange={(event) => void handleImageUpload(event)}
                    hidden
                  />
                </label>
              </div>
            )}
          </Field>

          {modalImagePreview && (
            <div className="web-photo-preview">
              <img src={modalImagePreview} alt="Vista previa principal" />
            </div>
          )}

          <label className="filter-check web-featured-check">
            <input type="checkbox" {...form.register("isFeatured")} />
            <span>Destacar este producto en la tienda online Nictech</span>
          </label>
        </form>
      </Modal>
    </div>
  );
};
