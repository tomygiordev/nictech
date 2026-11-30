import { useEffect, useState } from "react";
import { FormError } from "../../components/erp/FormFeedback";
import { toUserMessage } from "../../lib/errors";
import { formatDateTime } from "../../lib/formatters";
import {
  assignRepairOrder,
  getRepairTestTemplateVersion,
  listAssignableTechnicians,
  listRepairTestRuns,
  setRepairDueDate,
  type RepairOrderOverview,
  type TestRunRecord,
  type TestTemplateVersion,
} from "./api";
import { RepairCredentialsReveal } from "./RepairCredentialsReveal";
import { RepairPhotoGallery } from "./RepairPhotoGallery";
import "./repairDetail.css";

export function RepairAssignmentCard({
  order,
  canManage,
  onChanged,
}: {
  order: RepairOrderOverview;
  canManage: boolean;
  onChanged: () => void;
}) {
  const [technicians, setTechnicians] = useState<Array<{ id: string; display_name: string }>>([]);
  const [profile, setProfile] = useState(order.assigned_profile_id ?? "");
  const [due, setDue] = useState("");
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState<"assignment" | "due" | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setProfile(order.assigned_profile_id ?? "");
    void listAssignableTechnicians()
      .then((people) => {
        if (!active) return;
        setTechnicians(people);
        setError(null);
      })
      .catch((cause) => {
        if (active) setError(toUserMessage(cause, "No se pudo cargar el detalle del taller."));
      });
    return () => {
      active = false;
    };
  }, [order.id, order.assigned_profile_id]);

  const save = async (remove = false) => {
    if (!reason.trim()) {
      setError("Ingresá el motivo del cambio.");
      return;
    }
    if (editing === "due" && !remove && (!due || new Date(due).getTime() <= Date.now())) {
      setError("Elegí una fecha futura.");
      return;
    }
    setLoading(true);
    try {
      if (editing === "assignment") await assignRepairOrder(order.id, profile || null, reason.trim());
      else await setRepairDueDate(order.id, remove ? null : new Date(due).toISOString(), reason.trim());
      setEditing(null);
      setReason("");
      setError(null);
      onChanged();
    } catch (cause) {
      setError(toUserMessage(cause, "No se pudo guardar el cambio."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="repair-side-card" aria-label="Datos del taller">
      <h3 className="repair-side-card__title">Datos del taller</h3>
      <div className="repair-workshop__facts">
        <div>
          <span className="repair-label">Técnico</span>
          <strong>{order.assigned_name || "Sin asignar"}</strong>
          {canManage && (
            <button type="button" className="btn-ghost" onClick={() => setEditing("assignment")}>
              Cambiar técnico
            </button>
          )}
        </div>
        <div>
          <span className="repair-label">Fecha prometida</span>
          <strong>{order.due_at ? formatDateTime(order.due_at) : "Sin fecha"}</strong>
          {canManage && (
            <button type="button" className="btn-ghost" onClick={() => setEditing("due")}>
              Cambiar o quitar fecha
            </button>
          )}
        </div>
      </div>
      {editing && (
        <div className="repair-workshop__edit">
          {editing === "assignment" ? (
            <label>
              Técnico
              <select
                className="erp-form-input"
                value={profile}
                onChange={(event) => setProfile(event.target.value)}
              >
                <option value="">Sin asignar</option>
                {technicians.map((person) => (
                  <option value={person.id} key={person.id}>
                    {person.display_name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Fecha prometida
              <input
                className="erp-form-input"
                type="datetime-local"
                value={due}
                onChange={(event) => setDue(event.target.value)}
              />
            </label>
          )}
          <label>
            Motivo
            <input
              className="erp-form-input"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className="repair-workshop__actions">
            <button type="button" className="btn-primary" disabled={loading} onClick={() => void save()}>
              Guardar
            </button>
            {editing === "due" && (
              <button
                type="button"
                className="btn-secondary"
                disabled={loading}
                onClick={() => void save(true)}
              >
                Quitar fecha
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
      <FormError message={error} />
    </section>
  );
}

export function RepairIntakeDetails({
  order,
  canManage,
  canViewCredentials,
  closed,
}: {
  order: RepairOrderOverview;
  canManage: boolean;
  canViewCredentials: boolean;
  closed: boolean;
}) {
  const [run, setRun] = useState<TestRunRecord | null>(null);
  const [template, setTemplate] = useState<TestTemplateVersion | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void listRepairTestRuns(order.id)
      .then(async (runs) => {
        const lastRun = runs.find((item) => item.kind === "intake") ?? null;
        const savedTemplate = lastRun
          ? await getRepairTestTemplateVersion(lastRun.template_version_id)
          : null;
        if (!active) return;
        setRun(lastRun);
        setTemplate(savedTemplate);
        setLoadError(null);
      })
      .catch((cause) => {
        if (!active) return;
        setRun(null);
        setTemplate(null);
        setLoadError(toUserMessage(cause, "No se pudo cargar el detalle del taller."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [order.id, order.equipment_type]);

  return (
    <>
      <section className="repair-block" aria-label="Checklist de ingreso">
        <h3 className="repair-block__title">Checklist de ingreso</h3>
        {loading ? (
          <p className="repair-muted">Cargando checklist…</p>
        ) : run ? (
          <ul className="repair-workshop__checklist">
            {run.results.map((item) => (
              <li key={item.item_key}>
                <span className={`repair-workshop__result repair-workshop__result--${item.result}`}>
                  {item.result === "pass" ? "✓ Bien" : item.result === "fail" ? "✗ Falla" : "— No aplica"}
                </span>
                {template?.definition.find((entry) => entry.key === item.item_key)?.label ?? item.item_key}
              </li>
            ))}
          </ul>
        ) : (
          <p className="repair-muted">
            {order.intake_notes?.startsWith("Checklist de ingreso no realizado:")
              ? order.intake_notes
              : "Sin checklist registrado."}
          </p>
        )}
        <FormError message={loadError} />
      </section>
      {order.has_credentials && <RepairCredentialsReveal orderId={order.id} allowed={canViewCredentials} />}
      <RepairPhotoGallery orderId={order.id} canEdit={canManage} closed={closed} />
    </>
  );
}
