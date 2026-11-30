import { supabase } from "../../lib/supabase";
import type { Json } from "../../types/supabase";

const client = () => {
  if (!supabase) throw new Error("El ERP no está configurado para conectarse a Supabase.");
  return supabase;
};

export interface SystemBranch {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  is_active: boolean;
}

export interface SystemUser {
  id: string;
  display_name: string;
  employee_code: string | null;
  phone: string | null;
  is_active: boolean;
  branch_name: string | null;
}

export interface SystemSetting {
  key: string;
  branch_id: string | null;
  value: Json;
  updated_at: string;
}

const mensajeError = (accion: string, detalle: string): string => `${accion}: ${detalle}`;

export const listBranches = async (): Promise<SystemBranch[]> => {
  const { data, error } = await client()
    .from("branches")
    .select("id, code, name, phone, is_active")
    .order("name", { ascending: true });
  if (error) throw new Error(mensajeError("No se pudieron leer las sucursales", error.message));
  return (data ?? []).map((b) => ({
    id: b.id,
    code: b.code,
    name: b.name,
    phone: b.phone ?? null,
    is_active: b.is_active,
  }));
};

export type SystemLocationKind =
  | "store"
  | "warehouse"
  | "workshop"
  | "repair_reserve"
  | "web_reserve"
  | "warranty"
  | "transit"
  | "quarantine"
  | "other";

export interface SystemLocation {
  id: string;
  branch_id: string;
  code: string;
  name: string;
  kind: SystemLocationKind;
  allows_sale: boolean;
  contributes_to_web_stock: boolean;
  is_active: boolean;
}

export const listLocations = async (): Promise<SystemLocation[]> => {
  const { data, error } = await client()
    .from("locations")
    .select("id, branch_id, code, name, kind, allows_sale, contributes_to_web_stock, is_active")
    .order("name", { ascending: true });
  if (error) throw new Error(mensajeError("No se pudieron leer las ubicaciones", error.message));
  return data ?? [];
};

export async function saveSetupBranch(
  organizationId: string,
  branchId: string | null,
  input: { code: string; name: string; phone: string },
): Promise<SystemBranch> {
  const values = { ...input, phone: input.phone || null };
  const query = branchId
    ? client().from("branches").update(values).eq("organization_id", organizationId).eq("id", branchId)
    : client().from("branches").insert({ ...values, organization_id: organizationId });
  const { data, error } = await query.select("id, code, name, phone, is_active").single();
  if (error) throw new Error(mensajeError("No se pudo guardar la sucursal", error.message));
  return data;
}

export const listSystemUsers = async (): Promise<SystemUser[]> => {
  const { data: perfiles, error: errorPerfiles } = await client()
    .from("profiles")
    .select("id, display_name, employee_code, phone, is_active")
    .order("display_name", { ascending: true });
  if (errorPerfiles) {
    throw new Error(mensajeError("No se pudieron leer los operadores", errorPerfiles.message));
  }

  const { data: roles, error: errorRoles } = await client()
    .from("profile_roles")
    .select("profile_id, branch_id");
  if (errorRoles) {
    throw new Error(mensajeError("No se pudieron leer las asignaciones de sucursal", errorRoles.message));
  }

  const { data: sucursales, error: errorSucursales } = await client()
    .from("branches")
    .select("id, name");
  if (errorSucursales) {
    throw new Error(mensajeError("No se pudieron leer las sucursales", errorSucursales.message));
  }

  const nombrePorSucursal = new Map<string, string>();
  for (const s of sucursales ?? []) {
    nombrePorSucursal.set(s.id, s.name);
  }

  const sucursalPorPerfil = new Map<string, string>();
  for (const r of roles ?? []) {
    if (r.branch_id && !sucursalPorPerfil.has(r.profile_id)) {
      const nombre = nombrePorSucursal.get(r.branch_id);
      if (nombre) sucursalPorPerfil.set(r.profile_id, nombre);
    }
  }

  return (perfiles ?? []).map((p) => ({
    id: p.id,
    display_name: p.display_name,
    employee_code: p.employee_code ?? null,
    phone: p.phone ?? null,
    is_active: p.is_active,
    branch_name: sucursalPorPerfil.get(p.id) ?? null,
  }));
};

export const listSystemSettings = async (): Promise<SystemSetting[]> => {
  const { data, error } = await client()
    .from("system_settings")
    .select("key, branch_id, value, updated_at");
  if (error) {
    throw new Error(mensajeError("No se pudieron leer los ajustes del sistema", error.message));
  }
  return (data ?? []).map((s) => ({
    key: s.key,
    branch_id: s.branch_id ?? null,
    value: s.value,
    updated_at: s.updated_at,
  }));
};

const obtenerOrganizacionId = async (): Promise<string> => {
  const { data: sesion, error: errorSesion } = await client().auth.getUser();
  if (errorSesion) {
    throw new Error(mensajeError("No se pudo obtener la sesión activa", errorSesion.message));
  }
  const userId = sesion.user?.id;
  if (!userId) throw new Error("No hay sesión activa para guardar ajustes.");
  const { data, error } = await client()
    .from("profiles")
    .select("organization_id")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    throw new Error(mensajeError("No se pudo leer el perfil del operador", error.message));
  }
  const organizationId = data?.organization_id;
  if (!organizationId) throw new Error("El perfil del operador no tiene organización asignada.");
  return organizationId;
};

export const guardarAjuste = async (
  key: string,
  value: Json,
  branchId: string | null = null,
): Promise<void> => {
  const organizationId = await obtenerOrganizacionId();
  const { error } = await client()
    .from("system_settings")
    .upsert(
      { organization_id: organizationId, branch_id: branchId, key, value },
      { onConflict: "organization_id,branch_scope,key" },
    );
  if (error) throw new Error(mensajeError(`No se pudo guardar el ajuste ${key}`, error.message));
};

export interface SystemRole { id: string; code: string; name: string }
export interface SystemRoleAssignment { profile_id: string; role_id: string; branch_id: string | null; valid_from: string; valid_until: string | null }

export const roleAssignmentsQueryKey = (organizationId: string | null, profileId?: string) =>
  ["role-assignments", organizationId, profileId] as const;

export const isActiveAssignment = (assignment: SystemRoleAssignment, now: number): boolean =>
  Date.parse(assignment.valid_from) <= now &&
  (assignment.valid_until === null || Date.parse(assignment.valid_until) > now);

export const roleDisplayName = ({ name, code }: SystemRole): string => {
  const label = name.trim();
  const suffix = ` (${code})`;
  return label.endsWith(suffix) ? label.slice(0, -suffix.length) : label;
};

export const isAdministrationRole = (role: SystemRole): boolean =>
  role.code === "owner" || role.code === "admin";

export const listRolesAndAssignments = async (): Promise<{ roles: SystemRole[]; assignments: SystemRoleAssignment[] }> => {
  const [roles, assignments] = await Promise.all([
    client().from("roles").select("id, code, name").eq("is_active", true).order("name"),
    client().from("profile_roles").select("profile_id, role_id, branch_id, valid_from, valid_until"),
  ]);
  if (roles.error || assignments.error) throw new Error("No se pudieron leer los roles y sus asignaciones.");
  return { roles: roles.data ?? [], assignments: assignments.data ?? [] };
};

const hasGlobalPermission = async (permission: string): Promise<boolean> => {
  const { data, error } = await client().rpc("has_permission", { permission_code: permission });
  if (error) throw new Error("No se pudieron verificar los permisos para asignar roles.");
  return data === true;
};

interface RoleAssignmentAccess {
  canManage: boolean;
  allowedRoleIds: string[];
}

export const listRoleAssignmentAccess = async (
  roles: SystemRole[],
  isOwner: boolean,
): Promise<RoleAssignmentAccess> => {
  if (!await hasGlobalPermission("users.manage")) return { canManage: false, allowedRoleIds: [] };
  if (isOwner) return { canManage: true, allowedRoleIds: roles.map((role) => role.id) };

  // Las políticas de lectura de permisos requieren users.view global.
  if (!await hasGlobalPermission("users.view")) return { canManage: false, allowedRoleIds: [] };
  const candidates = roles.filter((role) => !isAdministrationRole(role));
  if (candidates.length === 0) return { canManage: true, allowedRoleIds: [] };
  const { data, error } = await client()
    .from("role_permissions")
    .select("role_id, permissions!inner(code, is_sensitive)")
    .in("role_id", candidates.map((role) => role.id))
    .eq("is_active", true)
    .eq("permissions.is_active", true);
  if (error) throw new Error("No se pudieron verificar los permisos de los roles.");

  const permissions = data ?? [];
  const sensitiveRoleIds = new Set(permissions.filter((item) => item.permissions.is_sensitive).map((item) => item.role_id));
  const eligible = permissions.filter((item) => !sensitiveRoleIds.has(item.role_id));
  const codes = [...new Set(eligible.map((item) => item.permissions.code))];
  const deniedCodes = new Set(
    (await Promise.all(codes.map(async (code) => await hasGlobalPermission(code) ? null : code)))
      .filter((code) => code !== null),
  );
  const restrictedRoleIds = new Set([
    ...sensitiveRoleIds,
    ...eligible.filter((item) => deniedCodes.has(item.permissions.code)).map((item) => item.role_id),
  ]);
  return { canManage: true, allowedRoleIds: candidates.filter((role) => !restrictedRoleIds.has(role.id)).map((role) => role.id) };
};

export const assignProfileRole = async (profileId: string, roleId: string): Promise<void> => {
  const { error } = await client().rpc("assign_profile_role", { p_profile_id: profileId, p_role_id: roleId });
  if (error) throw new Error(mensajeError("No se pudo asignar el rol", error.message));
};

export interface OrganizationProfile {
  id: string;
  legal_name: string;
  display_name: string;
  tax_id: string | null;
  timezone: string;
  default_currency: string;
}

export interface OrganizationProfileUpdate {
  legal_name: string;
  display_name: string;
  tax_id: string | null;
  timezone: string;
  default_currency: string;
}

export interface WorkshopChecklistItem {
  key: string;
  label: string;
  required: boolean;
}

export interface WorkshopChecklistSummary {
  id: string;
  code: string;
  kind: "intake" | "final";
  name: string;
  version: number;
  items: WorkshopChecklistItem[];
}

export const getOrganizationProfile = async (): Promise<OrganizationProfile | null> => {
  const { data, error } = await client()
    .from("organizations")
    .select("id, legal_name, display_name, tax_id, timezone, default_currency")
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(mensajeError("No se pudieron leer los datos del local", error.message));
  if (!data) return null;
  return {
    id: data.id,
    legal_name: data.legal_name,
    display_name: data.display_name,
    tax_id: data.tax_id ?? null,
    timezone: data.timezone,
    default_currency: data.default_currency,
  };
};

export const updateOrganizationProfile = async (
  organizationId: string,
  payload: OrganizationProfileUpdate,
): Promise<void> => {
  const { error } = await client()
    .from("organizations")
    .update({
      legal_name: payload.legal_name,
      display_name: payload.display_name,
      tax_id: payload.tax_id,
      timezone: payload.timezone,
      default_currency: payload.default_currency,
    })
    .eq("id", organizationId);
  if (error) throw new Error(mensajeError("No se pudieron guardar los datos del local", error.message));
};

const parseChecklistDefinition = (raw: Json): WorkshopChecklistItem[] => {
  if (!Array.isArray(raw)) return [];
  const items: WorkshopChecklistItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const key = typeof entry.key === "string" ? entry.key : "";
    const label = typeof entry.label === "string" ? entry.label : "";
    if (!key || !label) continue;
    items.push({ key, label, required: entry.required !== false });
  }
  return items;
};

export const listWorkshopChecklists = async (): Promise<WorkshopChecklistSummary[]> => {
  const [templatesRes, versionsRes] = await Promise.all([
    client()
      .from("repair_test_templates")
      .select("id, code, kind, name")
      .eq("is_active", true)
      .order("kind", { ascending: true })
      .order("name", { ascending: true }),
    client()
      .from("repair_test_template_versions")
      .select("template_id, version, definition")
      .order("version", { ascending: false }),
  ]);
  if (templatesRes.error || versionsRes.error) {
    throw new Error("No se pudieron leer los checklists de taller.");
  }

  const latestByTemplate = new Map<string, { version: number; definition: Json }>();
  for (const row of versionsRes.data ?? []) {
    if (!latestByTemplate.has(row.template_id)) {
      latestByTemplate.set(row.template_id, { version: row.version, definition: row.definition });
    }
  }

  return (templatesRes.data ?? []).map((template) => {
    const latest = latestByTemplate.get(template.id);
    return {
      id: template.id,
      code: template.code,
      kind: template.kind,
      name: template.name,
      version: latest?.version ?? 1,
      items: latest ? parseChecklistDefinition(latest.definition) : [],
    };
  });
};

export interface EditableRole {
  id: string;
  code?: string;
  name: string;
  is_system: boolean;
}

export interface RoleEditorPermission {
  id: string;
  code: string;
  module: string;
  name: string;
  description: string | null;
  is_sensitive?: boolean;
}

export interface RoleEditorLink {
  role_id: string;
  permission_id: string;
}

export interface RoleEditorData {
  roles: EditableRole[];
  permissions: RoleEditorPermission[];
  links: RoleEditorLink[];
  isOwner?: boolean;
  globalPermissions: string[];
}

export const roleEditorQueryKey = (organizationId: string | null) =>
  ["role-editor", organizationId] as const;

export const listRoleEditorData = async (): Promise<RoleEditorData> => {
  const { data: { session } } = await client().auth.getSession();
  const [roles, permissions, links, assignments] = await Promise.all([
    client().from("roles").select("id, code, name, is_system").eq("is_active", true).order("name"),
    client()
      .from("permissions")
      .select("id, code, module, name, description, is_sensitive")
      .eq("is_active", true)
      .order("module")
      .order("name"),
    client().from("role_permissions").select("role_id, permission_id").eq("is_active", true),
    session?.user.id
      ? client().from("profile_roles").select("role_id, valid_from, valid_until").eq("profile_id", session.user.id)
        .is("branch_id", null)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (roles.error || permissions.error || links.error || assignments.error) {
    throw new Error("No se pudieron cargar los permisos.");
  }
  const checks = await Promise.all((permissions.data ?? []).map(async ({ code }) => {
    const result = await client().rpc("has_permission", { permission_code: code });
    if (result.error) throw new Error("No se pudieron comprobar los permisos globales.");
    return result.data ? code : null;
  }));
  return {
    roles: roles.data ?? [],
    permissions: permissions.data ?? [],
    links: links.data ?? [],
    globalPermissions: checks.filter((code): code is string => code !== null),
    isOwner: (assignments.data ?? []).some((assignment) => {
      const now = Date.now();
      return Date.parse(assignment.valid_from) <= now
        && (!assignment.valid_until || Date.parse(assignment.valid_until) > now)
        && roles.data?.some((role) => role.id === assignment.role_id && role.code === "owner" && role.is_system);
    }),
  };
};

export const saveCustomRole = async (
  id: string | null,
  name: string,
  permissions: string[],
): Promise<string> => {
  const { data, error } = await client().rpc("save_custom_role", {
    p_role_id: id,
    p_name: name,
    p_permissions: permissions,
  });
  if (error) throw new Error(mensajeError("No se pudo guardar el rol", error.message));
  return data;
};
