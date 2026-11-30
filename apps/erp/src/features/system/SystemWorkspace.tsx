import { useEffect, useState } from "react";
import {
  Building2,
  ClipboardCheck,
  CreditCard,
  Database,
  Globe,
  Printer,
  Shield,
  type LucideIcon,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { type ErpModuleId } from "@nictech/domain";
import { useErpAuth } from "../../auth/ErpAuthContext";
import {
  StatePanel,
  WorkspaceHeader,
  WorkspaceModuleTabs,
} from "../../components/erp/WorkspaceUi";
import { PaymentSettings } from "../payments/PaymentSettings";
import {
  isActiveAssignment,
  listBranches,
  listRolesAndAssignments,
  listSystemUsers,
  roleAssignmentsQueryKey,
  roleDisplayName,
  type SystemBranch,
  type SystemUser,
} from "./api";
import { NavigationSettings } from "./NavigationSettings";
import { PrintSettings } from "./PrintSettings";
import { RoleAssignment } from "./RoleAssignment";
import { RoleEditor } from "./RoleEditor";
import { ShopDataSettings } from "./ShopDataSettings";
import { SetupWizard } from "./SetupWizard";
import { ResetDataPanel } from "./ResetDataPanel";
import { WebSettingsSection } from "./WebSettingsSection";
import { WorkshopChecklistsSettings } from "./WorkshopChecklistsSettings";

export interface SystemWorkspaceProps {
  activeModuleId?: "users" | "locations" | "settings";
  onSelectModule?: (id: ErpModuleId) => void;
}

type SettingsSectionId =
  | "shop"
  | "print"
  | "payments"
  | "workshop"
  | "roles-modules"
  | "web"
  | "data";

interface SettingsSectionDefinition {
  id: SettingsSectionId;
  label: string;
  hint: string;
  icon: LucideIcon;
}

const SETTINGS_SECTIONS: readonly SettingsSectionDefinition[] = [
  { id: "shop", label: "Datos del local", hint: "Comercio, sucursales y app", icon: Building2 },
  { id: "print", label: "Impresión", hint: "Comprobantes y etiquetas", icon: Printer },
  { id: "payments", label: "Métodos de pago y cuotas", hint: "Planes y recargos", icon: CreditCard },
  { id: "workshop", label: "Taller y checklists", hint: "Ingreso y control final", icon: ClipboardCheck },
  { id: "roles-modules", label: "Roles y módulos", hint: "Permisos y menú del ERP", icon: Shield },
  { id: "web", label: "Web", hint: "Tienda online y stock web", icon: Globe },
  { id: "data", label: "Datos", hint: "Asistente, CSV y reinicio", icon: Database },
];

export const SystemWorkspace: React.FC<SystemWorkspaceProps> = ({
  activeModuleId = "users",
  onSelectModule,
}) => {
  const [users, setUsers] = useState<SystemUser[]>([]);
  const [branches, setBranches] = useState<SystemBranch[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("shop");

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        setLoadError(null);
        const [perfiles, sucursales] = await Promise.all([
          listSystemUsers(),
          listBranches(),
        ]);
        setUsers(perfiles);
        setBranches(sucursales);
      } catch (e) {
        setLoadError(
          e instanceof Error ? e.message : "No se pudieron leer los datos del sistema.",
        );
      } finally {
        setLoading(false);
      }
    };
    void fetchData();
  }, []);

  const { session, organizationId } = useErpAuth();
  const profileId = session?.user.id;
  const rolesQuery = useQuery({
    queryKey: roleAssignmentsQueryKey(organizationId, profileId),
    queryFn: listRolesAndAssignments,
    enabled: Boolean(profileId),
  });

  const now = Date.now();
  const assignedRoleIds = new Set(
    rolesQuery.data?.assignments
      .filter(
        (assignment) =>
          assignment.profile_id === profileId && isActiveAssignment(assignment, now),
      )
      .map((assignment) => assignment.role_id),
  );
  const roleNames =
    rolesQuery.data?.roles
      .filter((role) => assignedRoleIds.has(role.id))
      .map(roleDisplayName) ?? [];
  const roleBadge = rolesQuery.isError
    ? "Rol no disponible"
    : profileId && rolesQuery.isPending
      ? undefined
      : [...new Set(roleNames)].join(", ") ||
        (assignedRoleIds.size ? "Rol no disponible" : "Sin rol asignado");

  const renderSettingsPanel = () => {
    switch (settingsSection) {
      case "shop":
        return (
          <ShopDataSettings
            branches={branches}
            loadingBranches={loading}
            branchesError={loadError}
            onSelectModule={onSelectModule}
          />
        );
      case "print":
        return <PrintSettings />;
      case "payments":
        return <PaymentSettings />;
      case "workshop":
        return <WorkshopChecklistsSettings onSelectModule={onSelectModule} />;
      case "roles-modules":
        return (
          <div className="system-section-stack">
            <RoleEditor />
            {!loading && !loadError && <RoleAssignment users={users} />}
            <NavigationSettings />
          </div>
        );
      case "web":
        return <WebSettingsSection onSelectModule={onSelectModule} />;
      case "data":
        return (
          <div className="system-section-stack">
            <SetupWizard key={organizationId} branches={branches} users={users} loading={loading} error={loadError}
              onSelectModule={onSelectModule}
              onBranchSaved={(saved) => setBranches((previous) => [...previous.filter(({ id }) => id !== saved.id), saved]
                .sort((left, right) => left.name.localeCompare(right.name)))} />
            <ResetDataPanel />
          </div>
        );
    }
  };

  return (
    <div className="flow-dashboard">
      <WorkspaceHeader
        title={
          activeModuleId === "locations"
            ? "Sucursales y ubicaciones"
            : activeModuleId === "settings"
              ? "Configuración general"
              : "Usuarios y permisos"
        }
        description={
          activeModuleId === "locations"
            ? "Administración de locales comerciales, depósitos centrales y laboratorios técnicos."
            : activeModuleId === "settings"
              ? "Administrá datos del local, impresión, cuotas, taller, roles personalizados y módulos visibles."
              : "Consultá los operadores, sus sucursales y los roles que tienen asignados."
        }
        badge={roleBadge}
        badgeTone="neutral"
      />

      {onSelectModule && (
        <WorkspaceModuleTabs
          moduleIds={["users", "locations", "settings"]}
          activeModuleId={activeModuleId}
          onSelectModule={onSelectModule}
        />
      )}

      {activeModuleId === "users" && !loading && !loadError && (
        <RoleAssignment users={users} />
      )}
      {activeModuleId === "users" && (
        <div className="flow-card">
          <div className="flow-card__header" style={{ flexWrap: "wrap", gap: "12px" }}>
            <div>
              <h2 className="flow-card__title">Operadores del ERP</h2>
              <p className="flow-card__subtitle">
                Datos de contacto, sucursal asignada y estado de cada operador.
              </p>
            </div>
            {onSelectModule && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setSettingsSection("roles-modules");
                  onSelectModule("settings");
                }}
              >
                Roles personalizados
              </button>
            )}
          </div>

          <StatePanel
            type="info"
            title="Alta de usuarios no disponible en el ERP"
            message="Pedile a quien administra el sistema que dé de alta al operador antes de asignarle un rol."
          />

          {loading ? (
            <StatePanel type="loading" message="Cargando operadores…" />
          ) : loadError ? (
            <StatePanel
              type="error"
              title="No se pudieron leer los operadores"
              message={loadError}
            />
          ) : users.length === 0 ? (
            <StatePanel
              type="empty"
              title="Sin operadores"
              message="Todavía no hay operadores registrados."
            />
          ) : (
            <div className="flow-table-wrapper">
              <table className="flow-table">
                <thead>
                  <tr>
                    <th>Nombre y Apellido</th>
                    <th>Legajo</th>
                    <th>Teléfono</th>
                    <th>Sucursal Asignada</th>
                    <th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td><strong>{u.display_name}</strong></td>
                      <td>
                        <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                          {u.employee_code ?? "—"}
                        </span>
                      </td>
                      <td>
                        <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                          {u.phone ?? "—"}
                        </span>
                      </td>
                      <td>
                        <span style={{ fontSize: "12px", fontWeight: 600 }}>
                          {u.branch_name ?? "Sin sucursal"}
                        </span>
                      </td>
                      <td>
                        <span className={`flow-status-pill ${u.is_active ? "completed" : "neutral"}`}>
                          {u.is_active ? "Activo" : "Inactivo"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeModuleId === "locations" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
            gap: "20px",
          }}
        >
          {loading ? (
            <StatePanel type="loading" message="Cargando sucursales…" />
          ) : loadError ? (
            <StatePanel
              type="error"
              title="No se pudieron leer las sucursales"
              message={loadError}
            />
          ) : branches.length === 0 ? (
            <div
              className="flow-card"
              style={{ padding: "32px", textAlign: "center", color: "var(--text-muted)" }}
            >
              Todavía no hay sucursales registradas.
            </div>
          ) : (
            branches.map((b) => (
              <div key={b.id} className="flow-card">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                  }}
                >
                  <div className="flow-kpi-card__icon-box green">
                    <Building2 size={20} />
                  </div>
                  <span className={`flow-status-pill ${b.is_active ? "completed" : "neutral"}`}>
                    {b.is_active ? "Activa" : "Inactiva"}
                  </span>
                </div>
                <strong style={{ fontSize: "18px" }}>{b.name}</strong>
                <p style={{ fontSize: "12px", color: "var(--text-muted)", margin: "4px 0 16px" }}>
                  Código: {b.code} {b.phone ? `• Tel: ${b.phone}` : ""}
                </p>
                <div
                  style={{
                    padding: "12px",
                    background: "var(--canvas-bg)",
                    borderRadius: "10px",
                    fontSize: "12px",
                    color: "var(--text-muted)",
                  }}
                >
                  Sucursal habilitada para transacciones y control de inventario.
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {activeModuleId === "settings" && (
        <div className="system-settings-layout">
          <nav
            className="flow-card system-settings-nav"
            role="tablist"
            aria-label="Secciones de configuración"
          >
            {SETTINGS_SECTIONS.map((section) => {
              const Icon = section.icon;
              const isSelected = settingsSection === section.id;
              return (
                <button
                  key={section.id}
                  id={`settings-tab-${section.id}`}
                  type="button"
                  role="tab"
                  aria-label={section.label}
                  aria-selected={isSelected}
                  aria-controls={`settings-panel-${section.id}`}
                  className={`system-settings-nav__item ${isSelected ? "is-active" : ""}`}
                  onClick={() => setSettingsSection(section.id)}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span className="system-settings-nav__text">
                    <strong>{section.label}</strong>{" "}
                    <small>{section.hint}</small>
                  </span>
                </button>
              );
            })}
          </nav>

          <div
            id={`settings-panel-${settingsSection}`}
            role="tabpanel"
            aria-labelledby={`settings-tab-${settingsSection}`}
            className="system-settings-content"
          >
            {renderSettingsPanel()}
          </div>
        </div>
      )}
    </div>
  );
};
