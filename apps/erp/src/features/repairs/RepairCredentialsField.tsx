import { useState } from "react";
import { Grid3X3, KeyRound, Lock, ShieldOff } from "lucide-react";
import type { RepairCredential } from "./api";
import { PatternLock } from "./PatternLock";

type Props = {
  value: RepairCredential | null;
  onChange: (value: RepairCredential) => void;
  error?: string;
};

const options = [
  { kind: "pin", label: "PIN", icon: KeyRound },
  { kind: "password", label: "Contraseña", icon: Lock },
  { kind: "pattern", label: "Patrón", icon: Grid3X3 },
  { kind: "none", label: "No tiene", icon: ShieldOff },
] as const;

export function RepairCredentialsField({ value, onChange, error }: Props) {
  const [visible, setVisible] = useState(false);
  const choose = (kind: RepairCredential["kind"]) => {
    if (kind === "pattern") onChange({ kind, sequence: [] });
    else if (kind === "none") onChange({ kind });
    else onChange({ kind, value: "" });
  };

  return (
    <fieldset className="repair-section repair-credentials">
      <legend className="repair-section__title">Contraseña del equipo *</legend>
      <div className="repair-segmented" role="group" aria-label="Tipo de contraseña">
        {options.map(({ kind, label, icon: Icon }) => (
          <button
            type="button"
            key={kind}
            className="repair-segmented__option"
            aria-pressed={value?.kind === kind}
            onClick={() => choose(kind)}
          >
            <Icon size={16} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      {(value?.kind === "pin" || value?.kind === "password") && (
        <div className="repair-credentials__input">
          <label>
            {value.kind === "pin" ? "PIN" : "Contraseña"}
            <input
              className="erp-form-input"
              type={visible ? "text" : "password"}
              inputMode={value.kind === "pin" ? "numeric" : undefined}
              maxLength={value.kind === "pin" ? 16 : 128}
              value={value.value}
              onChange={(event) =>
                onChange({
                  kind: value.kind,
                  value: value.kind === "pin" ? event.target.value.replace(/\D/g, "") : event.target.value,
                })
              }
            />
          </label>
          {value.kind === "password" && (
            <button type="button" className="btn-ghost" onClick={() => setVisible(!visible)}>
              {visible ? "Ocultar" : "Mostrar"} contraseña
            </button>
          )}
        </div>
      )}
      {value?.kind === "pattern" && (
        <PatternLock
          value={value.sequence}
          onChange={(sequence) => onChange({ kind: "pattern", sequence })}
        />
      )}
      {value?.kind === "none" && <p className="repair-muted">El equipo no tiene bloqueo</p>}
      {error && (
        <p className="repair-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
