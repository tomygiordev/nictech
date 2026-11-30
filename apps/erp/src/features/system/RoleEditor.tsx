import { useMemo, useState } from "react";
import { useSetupStepGuard } from "./useSetupStepGuard";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { StatePanel } from "../../components/erp/WorkspaceUi";
import { listRoleEditorData, roleEditorQueryKey, saveCustomRole } from "./api";
import {
  permissionDescription,
  permissionModuleLabel,
  resolveTemplatePermissions,
  ROLE_TEMPLATES,
  roleEditorSchema,
  type RoleEditorValues,
  type RoleTemplateDefinition,
} from "./roleEditorCatalog";

export function RoleEditor() {
  const { hasPermission, organizationId } = useErpAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission("users.manage");
  const query = useQuery({
    queryKey: roleEditorQueryKey(organizationId),
    queryFn: listRoleEditorData,
    enabled: canManage,
  });
  const [roleId, setRoleId] = useState("");
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const form = useForm<RoleEditorValues>({
    resolver: zodResolver(roleEditorSchema),
    defaultValues: { name: "", permissions: [] },
  });
  useSetupStepGuard(activeTemplateId !== null || form.formState.isDirty || form.formState.isSubmitting);

  const permissions = useMemo(
    () => query.data?.permissions.filter(
      ({ code, is_sensitive }) => code !== "system.reset_data" && query.data?.globalPermissions.includes(code) && (query.data?.isOwner || !is_sensitive),
    ) ?? [],
    [query.data?.permissions, query.data?.globalPermissions, query.data?.isOwner],
  );
  const roles = query.data?.roles ?? [];
  const links = query.data?.links ?? [];

  const groupedModules = useMemo(() => {
    const groups = new Map<string, typeof permissions>();
    for (const permission of permissions) {
      const existing = groups.get(permission.module);
      if (existing) {
        existing.push(permission);
      } else {
        groups.set(permission.module, [permission]);
      }
    }
    return Array.from(groups.entries()).sort(([left], [right]) =>
      permissionModuleLabel(left).localeCompare(permissionModuleLabel(right), "es"),
    );
  }, [permissions]);

  if (!canManage) {
    return (
      <section className="flow-card" aria-labelledby="role-editor-title">
        <div className="flow-card__header">
          <div>
            <h2 id="role-editor-title" className="flow-card__title">Roles personalizados</h2>
            <p className="flow-card__subtitle">
              Necesitás permiso de administración de usuarios para crear o editar roles.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const customRoles = roles.filter((role) => !role.is_system);
  const selectedPermissions = form.watch("permissions") ?? [];
  const selectedSet = new Set(selectedPermissions);

  const chooseRole = (id: string) => {
    setRoleId(id);
    setActiveTemplateId(null);
    const role = customRoles.find((item) => item.id === id);
    const linkedPermissionIds = new Set(
      links.filter((link) => link.role_id === id).map((link) => link.permission_id),
    );
    const roleCodes = permissions
      .filter((permission) => linkedPermissionIds.has(permission.id))
      .map((permission) => permission.code);
    form.reset({ name: role?.name ?? "", permissions: roleCodes });
    setStatusMessage(null);
  };

  const applyTemplate = (template: RoleTemplateDefinition) => {
    setRoleId("");
    setActiveTemplateId(template.id);
    const resolved = resolveTemplatePermissions(template, permissions);
    form.reset({ name: template.name, permissions: resolved });
    setStatusMessage({
      tone: "ok",
      text: `Plantilla "${template.name}" aplicada. Podés ajustar los permisos antes de guardar.`,
    });
  };

  const toggleModuleGroup = (moduleCodes: string[], enableAll: boolean) => {
    const next = new Set(form.getValues("permissions") ?? []);
    for (const code of moduleCodes) {
      if (enableAll) {
        next.add(code);
      } else {
        next.delete(code);
      }
    }
    form.setValue("permissions", Array.from(next), { shouldValidate: true, shouldDirty: true });
  };

  const submit = form.handleSubmit(async (values) => {
    try {
      setStatusMessage(null);
      await saveCustomRole(roleId || null, values.name, values.permissions);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: roleEditorQueryKey(organizationId) }),
        queryClient.invalidateQueries({ queryKey: ["role-assignments", organizationId] }),
      ]);
      setRoleId("");
      setActiveTemplateId(null);
      form.reset({ name: "", permissions: [] });
      setStatusMessage({
        tone: "ok",
        text: "Rol guardado. Ya podés asignarlo a un operador.",
      });
    } catch (error) {
      setStatusMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "No se pudo guardar el rol.",
      });
    }
  });

  return (
    <section className="flow-card" aria-labelledby="role-editor-title">
      <div className="flow-card__header">
        <div>
          <h2 id="role-editor-title" className="flow-card__title">Roles personalizados</h2>
          <p className="flow-card__subtitle">
            Creá perfiles a medida por puesto o partí desde una plantilla editable para asignar a cada operador.
          </p>
        </div>
        {!query.isPending && !query.isError && (
          <span className="status-pill status-pill--navy">
            {selectedPermissions.length} {selectedPermissions.length === 1 ? "permiso" : "permisos"}
          </span>
        )}
      </div>

      {query.isPending ? (
        <StatePanel type="loading" message="Cargando permisos…" />
      ) : query.isError ? (
        <p role="alert" className="system-feedback system-feedback--error">
          No se pudieron cargar los permisos.
        </p>
      ) : (
        <>
          <div className="system-role-templates" role="group" aria-label="Plantillas de roles">
            <span className="erp-form-label">Plantillas rápidas (crean un rol editable)</span>
            <div className="system-role-templates__list">
              {ROLE_TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  className={`btn-pill ${activeTemplateId === template.id ? "btn-pill--active" : ""}`}
                  title={template.summary}
                  onClick={() => applyTemplate(template)}
                >
                  {template.name}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={(event) => void submit(event)} noValidate>
            <div className="erp-form-row">
              <div className="erp-form-group">
                <label htmlFor="role-editor-select" className="erp-form-label">
                  Editar rol existente
                </label>
                <select
                  id="role-editor-select"
                  className="erp-form-select"
                  value={roleId}
                  onChange={(event) => chooseRole(event.target.value)}
                >
                  <option value="">Crear rol nuevo</option>
                  {customRoles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="erp-form-group">
                <label htmlFor="role-editor-name" className="erp-form-label">
                  Nombre del rol
                </label>
                <input
                  id="role-editor-name"
                  className="erp-form-input"
                  placeholder="Ej: Cajero turno tarde"
                  maxLength={100}
                  {...form.register("name")}
                />
                {form.formState.errors.name && (
                  <p role="alert" className="system-feedback system-feedback--error">
                    {form.formState.errors.name.message}
                  </p>
                )}
              </div>
            </div>

            {form.formState.errors.permissions && (
              <p role="alert" className="system-feedback system-feedback--error">
                {form.formState.errors.permissions.message}
              </p>
            )}

            <div className="system-permission-groups">
              {groupedModules.map(([moduleKey, items]) => {
                const moduleLabel = permissionModuleLabel(moduleKey);
                const moduleCodes = items.map((item) => item.code);
                const selectedCount = moduleCodes.filter((code) => selectedSet.has(code)).length;
                const allSelected = selectedCount === moduleCodes.length;

                return (
                  <fieldset key={moduleKey} className="form-fieldset system-permission-group">
                    <legend>{moduleLabel}</legend>
                    <div className="system-permission-group__toolbar">
                      <span className="system-muted-meta">
                        {selectedCount} de {moduleCodes.length} activos
                      </span>
                      <button
                        type="button"
                        className="btn-ghost system-inline-action"
                        onClick={() => toggleModuleGroup(moduleCodes, !allSelected)}
                      >
                        {allSelected ? "Desmarcar módulo" : "Marcar módulo"}
                      </button>
                    </div>
                    <div className="system-permission-list">
                      {items.map((permission) => {
                        const desc = permissionDescription(permission.code, permission.description);
                        return (
                          <label key={permission.code} className="system-permission-item">
                            <input
                              type="checkbox"
                              value={permission.code}
                              {...form.register("permissions")}
                            />
                            <span className="system-permission-item__body">
                              <span className="system-permission-item__title">
                                <span>{permission.name}</span>
                                {permission.is_sensitive && (
                                  <span className="system-sensitive-tag">Sensible</span>
                                )}
                              </span>
                              <small className="system-permission-item__desc">{desc}</small>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              })}
            </div>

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
                {roleId && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => chooseRole("")}
                  >
                    Nuevo rol
                  </button>
                )}
                <button
                  className="btn-primary"
                  type="submit"
                  disabled={form.formState.isSubmitting}
                >
                  {roleId ? "Guardar cambios" : "Guardar rol"}
                </button>
              </div>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
