import { Check, Minus, X } from "lucide-react";
import type { TestTemplateVersion } from "./api";

export type ChecklistResult = "pass" | "fail" | "not_applicable";

type Props = {
  template: TestTemplateVersion | null;
  loading: boolean;
  error: string | null;
  results: Record<string, ChecklistResult>;
  onChange: (results: Record<string, ChecklistResult>) => void;
  unable: boolean;
  onUnable: (unable: boolean) => void;
  reason: string;
  onReason: (reason: string) => void;
  validation?: string;
};

const choices = [
  { status: "pass", label: "Bien", icon: Check },
  { status: "fail", label: "Falla", icon: X },
  { status: "not_applicable", label: "No aplica", icon: Minus },
] as const;

export function IntakeChecklist({
  template,
  loading,
  error,
  results,
  onChange,
  unable,
  onUnable,
  reason,
  onReason,
  validation,
}: Props) {
  const items = template?.definition ?? [];
  const reviewed = items.filter((item) => results[item.key]).length;
  const count = (status: ChecklistResult) => items.filter((item) => results[item.key] === status).length;
  const markAll = () => onChange(Object.fromEntries(items.map((item) => [item.key, "pass"] as const)));

  return (
    <fieldset className="repair-section repair-checklist">
      <legend className="repair-section__title">Checklist de ingreso</legend>
      {loading ? (
        <p className="repair-muted">Cargando checklist…</p>
      ) : error ? (
        <p className="repair-error" role="alert">
          {error}
        </p>
      ) : !template ? (
        <p className="repair-muted">No hay una plantilla disponible para este equipo; podés continuar.</p>
      ) : (
        <>
          <div className="repair-checklist__header">
            <div className="repair-checklist__progress">
              <strong>
                Revisados {reviewed} de {items.length}
              </strong>
              <progress value={reviewed} max={items.length || 1} aria-label="Progreso del checklist" />
              <div className="repair-checklist__counts">
                <span className="repair-checklist__count--pass">✓ Bien {count("pass")}</span>
                <span className="repair-checklist__count--fail">✗ Fallas {count("fail")}</span>
                <span>— N/A {count("not_applicable")}</span>
              </div>
            </div>
            <div className="repair-checklist__actions">
              <button type="button" className="btn-ghost" disabled={unable} onClick={markAll}>
                Marcar todo bien
              </button>
              <label className="repair-checklist__toggle">
                <input
                  type="checkbox"
                  checked={unable}
                  onChange={(event) => onUnable(event.target.checked)}
                />
                No se pudo realizar el checklist
              </label>
            </div>
          </div>
          {unable ? (
            <div className="repair-checklist__warning">
              <p>Indicá por qué no se pudo revisar el equipo.</p>
              <label>
                Motivo
                <input
                  className="erp-form-input"
                  value={reason}
                  onChange={(event) => onReason(event.target.value)}
                />
              </label>
            </div>
          ) : (
            <div className="repair-checklist__grid">
              {items.map((item) => (
                <div
                  key={item.key}
                  className={`repair-checklist__item${results[item.key] === "fail" ? " is-failed" : ""}`}
                >
                  <span>{item.label}</span>
                  <div className="repair-checklist__controls" role="group" aria-label={item.label}>
                    {choices.map(({ status, label, icon: Icon }) => (
                      <button
                        key={status}
                        type="button"
                        className={`repair-checklist__choice repair-checklist__choice--${status}`}
                        aria-label={label}
                        title={label}
                        aria-pressed={results[item.key] === status}
                        onClick={() => onChange({ ...results, [item.key]: status })}
                      >
                        <Icon size={15} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {validation && (
        <p className="repair-error" role="alert">
          {validation}
        </p>
      )}
    </fieldset>
  );
}
