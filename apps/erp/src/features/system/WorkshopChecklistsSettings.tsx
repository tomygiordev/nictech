import { useQuery } from "@tanstack/react-query";
import { type ErpModuleId } from "@nictech/domain";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { StatePanel } from "../../components/erp/WorkspaceUi";
import { listWorkshopChecklists } from "./api";

interface WorkshopChecklistsSettingsProps {
  onSelectModule?: (id: ErpModuleId) => void;
}

export function WorkshopChecklistsSettings({
  onSelectModule,
}: WorkshopChecklistsSettingsProps) {
  const { organizationId, hasPermission } = useErpAuth();
  const canViewTests = hasPermission("repair_tests.view");
  const query = useQuery({
    queryKey: ["workshop-checklists", organizationId],
    queryFn: listWorkshopChecklists,
    enabled: Boolean(organizationId) && canViewTests,
  });

  const checklists = query.data ?? [];
  const intakeList = checklists.filter((item) => item.kind === "intake");
  const finalList = checklists.filter((item) => item.kind === "final");

  return (
    <section className="flow-card" aria-labelledby="workshop-checklists-title">
      <div className="flow-card__header">
        <div>
          <h2 id="workshop-checklists-title" className="flow-card__title">
            Taller y checklists
          </h2>
          <p className="flow-card__subtitle">
            Plantillas activas de verificación al ingresar equipos y de control de calidad previo a la entrega.
          </p>
        </div>
        {onSelectModule && (
          <div className="system-inline-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => onSelectModule("repair-tests")}
            >
              Ver pruebas técnicas
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => onSelectModule("repairs")}
            >
              Ir a taller
            </button>
          </div>
        )}
      </div>

      {!canViewTests ? (
        <p className="system-muted-meta">
          Necesitás permiso de pruebas técnicas para consultar las plantillas de checklists.
        </p>
      ) : query.isPending ? (
        <StatePanel type="loading" message="Cargando checklists de taller…" />
      ) : query.isError ? (
        <p role="alert" className="system-feedback system-feedback--error">
          No se pudieron leer los checklists de taller.
        </p>
      ) : checklists.length === 0 ? (
        <StatePanel
          type="empty"
          title="Sin plantillas configuradas"
          message="Todavía no hay checklists activos registrados para el taller."
        />
      ) : (
        <div className="system-checklist-groups">
          {[
            { title: "Checklists de ingreso", items: intakeList },
            { title: "Controles de calidad final", items: finalList },
          ].map((group) =>
            group.items.length === 0 ? null : (
              <div key={group.title} className="system-checklist-group">
                <h3 className="system-subheading">{group.title}</h3>
                <div className="system-checklist-cards">
                  {group.items.map((template) => (
                    <details key={template.id} className="system-checklist-card">
                      <summary className="system-checklist-card__summary">
                        <span>
                          <strong>{template.name}</strong>
                          <span className="system-muted-meta">
                            {" "}
                            · v{template.version}
                          </span>
                        </span>
                        <span className="status-pill status-pill--navy">
                          {template.items.length} controles
                        </span>
                      </summary>
                      <ul className="system-checklist-card__items">
                        {template.items.map((item) => (
                          <li key={item.key}>
                            <span>{item.label}</span>
                            {item.required && (
                              <span className="system-muted-meta">Obligatorio</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ))}
                </div>
              </div>
            ),
          )}
        </div>
      )}
    </section>
  );
}
