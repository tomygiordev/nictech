import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import {
  ERP_MODULES,
  getVisibleErpModules,
  type ErpArea,
  type ErpModuleId,
} from "@nictech/domain";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { StatePanel } from "../../components/erp/WorkspaceUi";
import { guardarAjuste } from "./api";
import { useSetupStepGuard } from "./useSetupStepGuard";
import {
  NAVIGATION_SETTING_KEY,
  navigationQueryKey,
  navigationSchema,
  useNavigationSetting,
  visibleFromSetting,
  type NavigationForm,
} from "./navigation";

const AREA_LABELS: Record<ErpArea, string> = {
  operaciones: "Operación y gestión",
  web: "Página web",
  inventario: "Stock y almacén",
  comercial: "Compras y clientes",
  taller: "Servicio técnico",
  finanzas: "Finanzas y contabilidad",
  integraciones: "Integraciones y documentos",
  sistema: "Configuración y sistema",
};

const AREAS = Array.from(new Set(ERP_MODULES.map((module) => module.area)));

export const NavigationSettings = () => {
  const { organizationId, hasPermission } = useErpAuth();
  const query = useNavigationSetting();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const form = useForm<NavigationForm>({
    resolver: zodResolver(navigationSchema),
    defaultValues: { profile: "salida", visible: [...getVisibleErpModules()] },
  });
  const { reset } = form;

  useEffect(() => {
    if (query.data) {
      reset({ profile: query.data.profile, visible: [...visibleFromSetting(query.data)] });
    }
  }, [query.data, reset]);

  const canManage = hasPermission("system.manage");
  const disabled = !canManage || query.isError;
  const visibleSelected = new Set(form.watch("visible") ?? []);

  const applyPreset = (profile: "salida" | "completo") => {
    if (disabled) return;
    form.setValue("profile", profile, { shouldDirty: true });
    form.setValue("visible", [...getVisibleErpModules({ profile })], { shouldDirty: true });
    setMessage(null);
  };

  const toggleArea = (moduleIds: ErpModuleId[], enableAll: boolean) => {
    if (disabled) return;
    const next = new Set(form.getValues("visible") ?? []);
    for (const id of moduleIds) {
      if (id === "settings") {
        next.add(id);
        continue;
      }
      if (enableAll) {
        next.add(id);
      } else {
        next.delete(id);
      }
    }
    next.add("settings");
    form.setValue("visible", Array.from(next), { shouldDirty: true });
    setMessage(null);
  };

  useSetupStepGuard(form.formState.isDirty || form.formState.isSubmitting);

  const submit = form.handleSubmit(async (value) => {
    if (disabled) return;
    try {
      setMessage(null);
      const visible = [...new Set([...(value.visible ?? []), "settings"])];
      await guardarAjuste(NAVIGATION_SETTING_KEY, { profile: value.profile, visible });
      form.reset({ profile: value.profile, visible });
      await queryClient.invalidateQueries({ queryKey: navigationQueryKey(organizationId) });
      setMessage({ tone: "ok", text: "Visibilidad de módulos guardada." });
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "No se pudo guardar la visibilidad.",
      });
    }
  });

  return (
    <section className="flow-card" aria-labelledby="navigation-settings-title">
      <div className="flow-card__header">
        <div>
          <h2 id="navigation-settings-title" className="flow-card__title">Módulos visibles</h2>
          <p className="flow-card__subtitle">
            Activá o desactivá cada módulo según cómo trabaja tu local. Esta selección no modifica permisos ni datos.
          </p>
        </div>
        <div className="system-module-presets" role="group" aria-label="Atajos de módulos">
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled}
            onClick={() => applyPreset("salida")}
          >
            Recomendados
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled}
            onClick={() => applyPreset("completo")}
          >
            Activar todos
          </button>
        </div>
      </div>

      {query.isError && (
        <p role="alert" className="system-feedback system-feedback--error">
          No se pudo leer la visibilidad. Se muestran todos los módulos; reintentá antes de guardar.
        </p>
      )}

      {query.isLoading ? (
        <StatePanel type="loading" message="Cargando módulos…" />
      ) : (
        <form onSubmit={(event) => void submit(event)}>
          <fieldset className="form-fieldset" disabled={disabled}>
            <legend>Personalizar módulos</legend>
            <div className="system-area-groups">
              {AREAS.map((area) => {
                const areaModules = ERP_MODULES.filter((module) => module.area === area);
                const areaIds = areaModules.map((module) => module.id);
                const activeCount = areaIds.filter((id) => visibleSelected.has(id)).length;
                const toggleableIds = areaIds.filter((id) => id !== "settings");
                const allToggleableOn = toggleableIds.every((id) => visibleSelected.has(id));

                return (
                  <fieldset key={area} className="form-fieldset system-area-card">
                    <legend>{AREA_LABELS[area]}</legend>
                    <div className="system-area-card__toolbar">
                      <span className="system-muted-meta">
                        {activeCount} de {areaModules.length} activos
                      </span>
                      {toggleableIds.length > 0 && (
                        <button
                          type="button"
                          className="btn-ghost system-inline-action"
                          disabled={disabled}
                          onClick={() => toggleArea(areaIds, !allToggleableOn)}
                        >
                          {allToggleableOn ? "Ocultar área" : "Activar área"}
                        </button>
                      )}
                    </div>
                    <div className="system-switch-grid">
                      {areaModules.map((module) => {
                        const isLocked = module.id === "settings";
                        const inputId = `nav-module-${module.id}`;
                        const descId = `nav-module-desc-${module.id}`;

                        return (
                          <div key={module.id} className="system-switch-row">
                            <div className="system-switch-row__info">
                              <div className="system-switch-row__title">
                                <label htmlFor={inputId} className="system-switch-row__label">
                                  {module.label}
                                </label>
                                {isLocked && (
                                  <span className="system-required-tag">Obligatorio</span>
                                )}
                              </div>
                              <span id={descId} className="system-switch-row__desc">
                                {module.description}
                              </span>
                            </div>
                            <span className="system-switch">
                              <input
                                id={inputId}
                                type="checkbox"
                                role="switch"
                                className="system-switch__input"
                                value={module.id}
                                aria-describedby={descId}
                                disabled={isLocked || disabled}
                                {...form.register("visible")}
                              />
                              <span className="system-switch__track" aria-hidden="true" />
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              })}
            </div>
          </fieldset>

          {!canManage && (
            <p className="system-muted-meta">
              Necesitás permiso de administración para guardar cambios en la navegación.
            </p>
          )}

          <div className="system-form-footer">
            {message && (
              <p
                role={message.tone === "error" ? "alert" : "status"}
                className={`system-feedback system-feedback--${message.tone}`}
              >
                {message.text}
              </p>
            )}
            <div className="system-form-footer__actions">
              <button
                className="btn-primary"
                type="submit"
                disabled={disabled || form.formState.isSubmitting}
              >
                Guardar módulos
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
};
