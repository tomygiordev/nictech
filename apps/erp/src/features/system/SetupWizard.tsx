import { useEffect, useRef, useState } from "react";
import type { ErpModuleId } from "@nictech/domain";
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

  return (
    <section className="system-section-stack" aria-labelledby="system-setup-title">
      <div className="flow-card">
        <h2 id="system-setup-title" className="flow-card__title">Configuración inicial</h2>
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
          <>
            <p>Paso {progress.step + 1} de 6: {steps[progress.step]}{progress.completed ? " · Completada" : ""}</p>
            {!canManage && <p>No tenés permiso para avanzar en el asistente.</p>}
            {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
          </>
        )}
      </div>
      {readState === "ready" && (
        <SetupStepGuardContext.Provider value={pendingChanges.current}>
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
          {canManage && (
            <div className="flow-card system-inline-actions">
              <button type="button" className="btn-secondary" disabled={saving || importBusy || progress.step === 0}
                onClick={() => void advance(progress.step - 1)}>Anterior</button>
              {!(progress.step === 5 && progress.completed) && (
                <button type="button" className="btn-primary" disabled={saving || importBusy}
                  onClick={() => void advance(Math.min(5, progress.step + 1), progress.completed || progress.step === 5)}>
                  {progress.step === 5 ? "Finalizar" : "Continuar"}
                </button>
              )}
            </div>
          )}
        </SetupStepGuardContext.Provider>
      )}
    </section>
  );
}
