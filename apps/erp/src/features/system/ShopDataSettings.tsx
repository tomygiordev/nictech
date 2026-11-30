import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ErpModuleId } from "@nictech/domain";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { StatePanel } from "../../components/erp/WorkspaceUi";
import {
  getOrganizationProfile,
  updateOrganizationProfile,
  type SystemBranch,
} from "./api";
import { shopSettingsSchema, type ShopSettingsValues } from "./shopSettingsSchema";
import { UpdatesCard } from "./UpdatesCard";
import { useSetupStepGuard } from "./useSetupStepGuard";

interface ShopDataSettingsProps {
  branches: SystemBranch[];
  loadingBranches: boolean;
  branchesError: string | null;
  onSelectModule?: (id: ErpModuleId) => void;
}

export function ShopDataSettings({
  branches,
  loadingBranches,
  branchesError,
  onSelectModule,
}: ShopDataSettingsProps) {
  const { organizationId, hasPermission } = useErpAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission("configuration.manage");
  const [statusMessage, setStatusMessage] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const orgQuery = useQuery({
    queryKey: ["organization-profile", organizationId],
    queryFn: getOrganizationProfile,
    enabled: Boolean(organizationId),
  });

  const form = useForm<ShopSettingsValues>({
    resolver: zodResolver(shopSettingsSchema),
    defaultValues: {
      display_name: "",
      legal_name: "",
      tax_id: "",
      default_currency: "ARS",
      timezone: "America/Argentina/Buenos_Aires",
    },
  });
  const { reset } = form;
  useSetupStepGuard(form.formState.isDirty || form.formState.isSubmitting);

  useEffect(() => {
    if (!orgQuery.data) return;
    reset({
      display_name: orgQuery.data.display_name,
      legal_name: orgQuery.data.legal_name,
      tax_id: orgQuery.data.tax_id ?? "",
      default_currency: orgQuery.data.default_currency,
      timezone: orgQuery.data.timezone,
    });
  }, [orgQuery.data, reset]);

  const submit = form.handleSubmit(async (values) => {
    if (!canManage || !orgQuery.data) return;
    try {
      setStatusMessage(null);
      await updateOrganizationProfile(orgQuery.data.id, {
        display_name: values.display_name,
        legal_name: values.legal_name,
        tax_id: values.tax_id || null,
        default_currency: values.default_currency,
        timezone: values.timezone,
      });
      reset(values);
      await queryClient.invalidateQueries({
        queryKey: ["organization-profile", organizationId],
      });
      setStatusMessage({ tone: "ok", text: "Datos del local guardados." });
    } catch (error) {
      setStatusMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "No se pudieron guardar los datos.",
      });
    }
  });

  return (
    <div className="system-section-stack">
      <section className="flow-card" aria-labelledby="shop-data-title">
        <div className="flow-card__header">
          <div>
            <h2 id="shop-data-title" className="flow-card__title">Datos del local</h2>
            <p className="flow-card__subtitle">
              Información comercial de Nictech usada en comprobantes, presupuestos y encabezados.
            </p>
          </div>
        </div>

        {orgQuery.isPending ? (
          <StatePanel type="loading" message="Cargando datos del local…" />
        ) : orgQuery.isError ? (
          <p role="alert" className="system-feedback system-feedback--error">
            No se pudieron leer los datos del local.
          </p>
        ) : !orgQuery.data ? (
          <p className="system-muted-meta">
            No se encontraron datos de la organización para esta sesión.
          </p>
        ) : (
          <form onSubmit={(event) => void submit(event)} noValidate>
            <div className="erp-form-row">
              <div className="erp-form-group">
                <label htmlFor="shop-display-name" className="erp-form-label">
                  Nombre comercial
                </label>
                <input
                  id="shop-display-name"
                  className="erp-form-input"
                  disabled={!canManage}
                  {...form.register("display_name")}
                />
                {form.formState.errors.display_name && (
                  <p role="alert" className="system-feedback system-feedback--error">
                    {form.formState.errors.display_name.message}
                  </p>
                )}
              </div>

              <div className="erp-form-group">
                <label htmlFor="shop-legal-name" className="erp-form-label">
                  Razón social
                </label>
                <input
                  id="shop-legal-name"
                  className="erp-form-input"
                  disabled={!canManage}
                  {...form.register("legal_name")}
                />
                {form.formState.errors.legal_name && (
                  <p role="alert" className="system-feedback system-feedback--error">
                    {form.formState.errors.legal_name.message}
                  </p>
                )}
              </div>
            </div>

            <div className="erp-form-row">
              <div className="erp-form-group">
                <label htmlFor="shop-tax-id" className="erp-form-label">
                  CUIT / Identificación fiscal
                </label>
                <input
                  id="shop-tax-id"
                  className="erp-form-input"
                  placeholder="Ej: 30-12345678-9"
                  disabled={!canManage}
                  {...form.register("tax_id")}
                />
              </div>

              <div className="erp-form-group">
                <label htmlFor="shop-currency" className="erp-form-label">
                  Moneda principal
                </label>
                <input
                  id="shop-currency"
                  className="erp-form-input"
                  maxLength={3}
                  disabled={!canManage}
                  {...form.register("default_currency")}
                />
                {form.formState.errors.default_currency && (
                  <p role="alert" className="system-feedback system-feedback--error">
                    {form.formState.errors.default_currency.message}
                  </p>
                )}
              </div>

              <div className="erp-form-group">
                <label htmlFor="shop-timezone" className="erp-form-label">
                  Zona horaria
                </label>
                <input
                  id="shop-timezone"
                  className="erp-form-input"
                  disabled={!canManage}
                  {...form.register("timezone")}
                />
                {form.formState.errors.timezone && (
                  <p role="alert" className="system-feedback system-feedback--error">
                    {form.formState.errors.timezone.message}
                  </p>
                )}
              </div>
            </div>

            {!canManage && (
              <p className="system-muted-meta">
                Necesitás permiso de configuración para modificar los datos del local.
              </p>
            )}

            <div className="system-form-footer">
              {statusMessage && (
                <p
                  role={statusMessage.tone === "error" ? "alert" : "status"}
                  className={`system-feedback system-feedback--${statusMessage.tone}`}
                >
                  {statusMessage.text}
                </p>
              )}
              <div className="system-form-footer__actions">
                <button
                  className="btn-primary"
                  type="submit"
                  disabled={!canManage || form.formState.isSubmitting}
                >
                  Guardar datos del local
                </button>
              </div>
            </div>
          </form>
        )}
      </section>

      <section className="flow-card" aria-labelledby="shop-branches-title">
        <div className="flow-card__header">
          <div>
            <h2 id="shop-branches-title" className="flow-card__title">Sucursales registradas</h2>
            <p className="flow-card__subtitle">
              Consultá los puntos físicos activos del local y sus depósitos asociados.
            </p>
          </div>
          {onSelectModule && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => onSelectModule("locations")}
            >
              Ver sucursales
            </button>
          )}
        </div>

        {loadingBranches ? (
          <StatePanel type="loading" message="Cargando sucursales…" />
        ) : branchesError ? (
          <p role="alert" className="system-feedback system-feedback--error">
            {branchesError}
          </p>
        ) : branches.length === 0 ? (
          <p className="system-muted-meta">Todavía no hay sucursales registradas.</p>
        ) : (
          <ul className="system-branch-list">
            {branches.map((branch) => (
              <li key={branch.id} className="system-branch-list__item">
                <div>
                  <strong>{branch.name}</strong>
                  <span className="system-muted-meta">
                    {" "}
                    · Código {branch.code}
                    {branch.phone ? ` · Tel: ${branch.phone}` : ""}
                  </span>
                </div>
                <span className={`flow-status-pill ${branch.is_active ? "completed" : "neutral"}`}>
                  {branch.is_active ? "Activa" : "Inactiva"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <UpdatesCard />
    </div>
  );
}
