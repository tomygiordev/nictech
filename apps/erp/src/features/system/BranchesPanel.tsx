import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Globe, MapPin, Pencil, ShoppingBag } from "lucide-react";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { KpiCard, Modal, StatePanel } from "../../components/erp/WorkspaceUi";
import {
  listLocations,
  type SystemBranch,
  type SystemLocation,
  type SystemLocationKind,
} from "./api";
import { SetupBranchStep } from "./SetupBranchStep";
import "./BranchesPanel.css";

const LOCATION_KIND_LABELS: Record<SystemLocationKind, string> = {
  store: "Local de venta",
  warehouse: "Depósito",
  workshop: "Taller",
  repair_reserve: "Reserva de reparaciones",
  web_reserve: "Reserva web",
  warranty: "Garantías",
  transit: "Tránsito",
  quarantine: "Cuarentena",
  other: "Otra",
};

export interface BranchesPanelProps {
  branches: SystemBranch[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onBranchSaved: (branch: SystemBranch) => void;
}

export function BranchesPanel({ branches, loading, error, onRetry, onBranchSaved }: BranchesPanelProps) {
  const { hasPermission } = useErpAuth();
  const canManage = hasPermission("locations.manage");
  const [locations, setLocations] = useState<SystemLocation[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(true);
  const [locationsError, setLocationsError] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);

  const loadLocations = useCallback(async () => {
    setLocationsLoading(true);
    setLocationsError(null);
    try {
      setLocations(await listLocations());
    } catch (cause) {
      setLocationsError(
        cause instanceof Error ? cause.message : "No se pudieron leer las ubicaciones.",
      );
    } finally {
      setLocationsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLocations();
  }, [loadLocations]);

  const byBranch = useMemo(() => {
    const grouped = new Map<string, SystemLocation[]>();
    for (const location of locations) {
      grouped.set(location.branch_id, [...(grouped.get(location.branch_id) ?? []), location]);
    }
    return grouped;
  }, [locations]);

  const activeLocations = locations.filter((location) => location.is_active);
  const webLocations = activeLocations.filter((location) => location.contributes_to_web_stock);
  const saleLocations = activeLocations.filter((location) => location.allows_sale);
  const activeBranches = branches.filter((branch) => branch.is_active);

  if (loading) return <StatePanel type="loading" message="Cargando sucursales…" />;
  if (error) {
    return (
      <StatePanel
        type="error"
        title="No se pudieron leer las sucursales"
        message={error}
        action={
          <button type="button" className="pag-btn" onClick={onRetry}>
            Reintentar
          </button>
        }
      />
    );
  }

  return (
    <div className="branches-stack">
      <div className="kpi-grid">
        <KpiCard
          icon={Building2}
          iconVariant="green"
          label="Sucursales"
          value={branches.length}
          sublabel={`${activeBranches.length} activas`}
        />
        <KpiCard
          icon={MapPin}
          iconVariant="navy"
          label="Ubicaciones"
          value={locationsLoading ? "…" : activeLocations.length}
          sublabel="Depósitos y locales activos"
        />
        <KpiCard
          icon={Globe}
          iconVariant="steel"
          label="Publican stock web"
          value={locationsLoading ? "…" : webLocations.length}
          sublabel="Ubicaciones que suman a la tienda online"
        />
        <KpiCard
          icon={ShoppingBag}
          iconVariant="amber"
          label="Permiten venta"
          value={locationsLoading ? "…" : saleLocations.length}
          sublabel="Ubicaciones habilitadas para vender"
        />
      </div>

      <div className="flow-card">
        <div className="flow-card__header">
          <div>
            <h2 className="flow-card__title">Sucursales y depósitos</h2>
            <p className="flow-card__subtitle">
              Cada sucursal con sus ubicaciones, el tipo de cada una y si publican stock en la web.
            </p>
          </div>
          {canManage && (
            <button type="button" className="btn-secondary" onClick={() => setManageOpen(true)}>
              <Pencil size={14} aria-hidden="true" /> Crear o editar sucursal
            </button>
          )}
        </div>
        {locationsError && (
          <StatePanel
            type="error"
            title="No se pudieron leer las ubicaciones"
            message={locationsError}
            action={
              <button type="button" className="pag-btn" onClick={() => void loadLocations()}>
                Reintentar
              </button>
            }
          />
        )}
        {branches.length === 0 && (
          <StatePanel
            type="empty"
            title="Todavía no hay sucursales registradas"
            message="Creá la primera sucursal para poder asignarle depósitos y ubicaciones."
          />
        )}
      </div>

      {branches.map((branch) => {
        const branchLocations = byBranch.get(branch.id) ?? [];
        return (
          <section key={branch.id} className="flow-card" aria-label={`Sucursal ${branch.name}`}>
            <div className="flow-card__header">
              <div className="branch-card__identity">
                <div className="flow-kpi-card__icon-box green">
                  <Building2 size={20} aria-hidden="true" />
                </div>
                <div>
                  <h3 className="branch-card__name">{branch.name}</h3>
                  <p className="branch-card__meta">
                    Código: {branch.code}
                    {branch.phone ? ` • Tel: ${branch.phone}` : ""}
                  </p>
                </div>
              </div>
              <div className="branch-card__badges">
                <span className="module-state-badge">
                  {branchLocations.length} {branchLocations.length === 1 ? "ubicación" : "ubicaciones"}
                </span>
                <span className={`flow-status-pill ${branch.is_active ? "completed" : "neutral"}`}>
                  {branch.is_active ? "Activa" : "Inactiva"}
                </span>
              </div>
            </div>

            {locationsLoading ? (
              <StatePanel type="loading" message="Cargando ubicaciones…" />
            ) : branchLocations.length === 0 ? (
              <StatePanel
                type="empty"
                title="Sin ubicaciones"
                message="Esta sucursal todavía no tiene depósitos ni ubicaciones cargadas."
              />
            ) : (
              <div className="flow-table-wrapper">
                <table className="flow-table flow-table--dense">
                  <thead>
                    <tr>
                      <th>Ubicación</th>
                      <th>Código</th>
                      <th>Tipo</th>
                      <th>Venta</th>
                      <th>Stock web</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branchLocations.map((location) => (
                      <tr key={location.id}>
                        <td>
                          <strong>{location.name}</strong>
                        </td>
                        <td>
                          <span className="type-badge blue" style={{ fontFamily: "monospace", fontSize: "11px" }}>
                            {location.code}
                          </span>
                        </td>
                        <td>{LOCATION_KIND_LABELS[location.kind] ?? "Otra"}</td>
                        <td className={location.allows_sale ? "branch-yes" : "branch-no"}>
                          {location.allows_sale ? "Sí" : "No"}
                        </td>
                        <td className={location.contributes_to_web_stock ? "branch-yes" : "branch-no"}>
                          {location.contributes_to_web_stock ? "Publica" : "No publica"}
                        </td>
                        <td>
                          <span className={`flow-status-pill ${location.is_active ? "completed" : "neutral"}`}>
                            {location.is_active ? "Activa" : "Inactiva"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}

      <Modal
        isOpen={manageOpen}
        onClose={() => setManageOpen(false)}
        title="Crear o editar sucursal"
        subtitle="Elegí una sucursal existente para editarla o creá una nueva."
        icon={Building2}
        maxWidth="560px"
      >
        <SetupBranchStep
          branches={branches}
          loading={false}
          error={null}
          onSaved={onBranchSaved}
        />
      </Modal>
    </div>
  );
}
