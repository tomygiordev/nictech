import { useEffect, useRef, useState } from "react";
import type { ErpModuleId } from "@nictech/domain";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { z } from "zod";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { PaymentSettings } from "../payments/PaymentSettings";
import { guardarAjuste, listSystemSettings, type SystemBranch, type SystemUser } from "./api";
import { NavigationSettings } from "./NavigationSettings";
import { RoleAssignment } from "./RoleAssignment";
import { RoleEditor } from "./RoleEditor";
import { SetupBranchStep } from "./SetupBranchStep";
import { SetupImportStep } from "./SetupImportStep";
import { ShopDataSettings } from "./ShopDataSettings";
import { SetupStepGuardContext } from "./useSetupStepGuard";
import "./setupWizard.css";

const progressSchema = z.object({ step: z.number().int().min(0).max(5), completed: z.boolean() });
const steps = ["Datos del local", "Sucursal", "Métodos de pago", "Módulos", "Usuarios y roles", "Importar CSV"];
const progressKey = "setup.progress";

type Props = {
  branches: SystemBranch[];
  users: SystemUser[];
  loading: boolean;
  error: string | null;
  onBranchSaved?: (branch: SystemBranch) => void;
  onSelectModule?: (id: ErpModuleId) => void;
};

export function SetupWizard({ branches, users, loading, error, onBranchSaved, onSelectModule }: Props) {
  const { hasPermission } = useErpAuth();
  const [progress, setProgress] = useState({ step: 0, completed: false });
  const [readState, setReadState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState<{ error: boolean; text: string }>();
  const [saving, setSaving] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const pendingChanges = useRef(new Set<string>());
  const canManage = hasPermission("system.manage");
  useEffect(() => {
    let active = true;
    void listSystemSettings().then((settings) => {
      if (!active) return;
      const saved = settings.find((setting) => setting.key === progressKey && !setting.branch_id);
      if (saved) setProgress(progressSchema.parse(saved.value));
      setReadState("ready");
    }).catch(() => { if (active) setReadState("error"); });
    return () => { active = false; };
  }, [attempt]);

  const advance = async (step: number, completed = progress.completed) => {
    if (saving || importBusy || !canManage) return;
    if (pendingChanges.current.size > 0) {
      setMessage({ error: true, text: "Hay cambios sin guardar. Guardalos o cancelá la edición antes de continuar." });
      return;
    }
    setSaving(true);
    try {
      const next = { step, completed };
      await guardarAjuste(progressKey, next);
      setProgress(next);
      setMessage({ error: false, text: completed && step === 5 ? "Configuración inicial completada." : "Progreso guardado." });
    } catch (cause) {
      setMessage({ error: true, text: cause instanceof Error ? cause.message : "No se pudo guardar el progreso." });
    } finally {
      setSaving(false);
    }
  };


  const canGoTo = (index: number) => canManage && !saving && !importBusy && index !== progress.step
    && (index < progress.step || progress.completed);
  const isLast = progress.step === steps.length - 1;
  return (
    <section className="flow-card setup-wizard" aria-labelledby="system-setup-title">
      <div className="setup-wizard__header">
        <div>
          <h2 id="system-setup-title" className="flow-card__title">Configuración inicial</h2>
          <p className="flow-card__subtitle">Seis pasos para dejar el local listo para operar.</p>
        </div>
        {readState === "ready" && progress.completed && (
          <span className="status-pill status-pill--emerald"><Check size={13} aria-hidden="true" /> Completada</span>
        )}
      </div>
      {readState === "loading" && <p role="status">Cargando progreso…</p>}
      {readState === "error" && (
        <>
          <p role="alert">No se pudo recuperar el progreso.</p>
          <button type="button" className="btn-secondary" onClick={() => {
            setReadState("loading");
            setAttempt((value) => value + 1);
          }}>Reintentar</button>
        </>
      )}
      {readState === "ready" && (
        <SetupStepGuardContext.Provider value={pendingChanges.current}>
          <ol className="setup-stepper" aria-label="Pasos de la configuración inicial">
            {steps.map((name, index) => {
              const state = index === progress.step ? "current" : index < progress.step || progress.completed ? "done" : "todo";
              return (
                <li key={name} className="setup-stepper__item" data-state={state}>
                  <button type="button" className="setup-stepper__button" disabled={!canGoTo(index)}
                    aria-current={state === "current" ? "step" : undefined}
                    aria-label={`Paso ${index + 1}: ${name}${state === "done" ? " (hecho)" : ""}`}
                    onClick={() => void advance(index)}>
                    <span className="setup-stepper__marker" aria-hidden="true">
                      {state === "done" ? <Check size={14} /> : index + 1}
                    </span>
                    <span className="setup-stepper__label" aria-hidden="true">{name}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="setup-wizard__status">
            {`Paso ${progress.step + 1} de 6: ${steps[progress.step]}${progress.completed ? " · Completada" : ""}`}
          </p>
          {!canManage && <p>No tenés permiso para avanzar en el asistente.</p>}
          <div className="setup-wizard__body">
            {progress.step === 0 && <ShopDataSettings branches={branches} loadingBranches={loading}
              branchesError={error} onSelectModule={onSelectModule} />}
            {progress.step === 1 && <SetupBranchStep branches={branches} loading={loading} error={error} onSaved={onBranchSaved} />}
            {progress.step === 2 && <PaymentSettings />}
            {progress.step === 3 && <NavigationSettings />}
            {progress.step === 4 && (
              <>
                <RoleEditor />
                {loading ? <p role="status">Cargando operadores…</p> : error ? <p role="alert">{error}</p> : (
                  <RoleAssignment users={users} />
                )}
              </>
            )}
            {progress.step === 5 && <SetupImportStep onBusyChange={setImportBusy} />}
          </div>
          {(canManage || message) && (
            <div className="setup-wizard__footer">
              {message
                ? <p className="setup-wizard__footer-message" role={message.error ? "alert" : "status"}>{message.text}</p>
                : <span className="setup-wizard__footer-message" />}
              {canManage && (
                <div className="setup-wizard__footer-actions">
                  <button type="button" className="btn-secondary" disabled={saving || importBusy || progress.step === 0}
                    onClick={() => void advance(progress.step - 1)}><ChevronLeft size={16} aria-hidden="true" />Anterior</button>
                  {!(isLast && progress.completed) && (
                    <button type="button" className="btn-primary" disabled={saving || importBusy}
                      onClick={() => void advance(Math.min(5, progress.step + 1), progress.completed || isLast)}>
                      {isLast ? "Finalizar" : "Guardar y continuar"}
                      {isLast ? <Check size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </SetupStepGuardContext.Provider>
      )}
    </section>
  );
}
