import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { useSetupStepGuard } from "../system/useSetupStepGuard";
import { listPaymentPlans, savePaymentPlan, type InstallmentPlan, type PaymentMethodPlans } from "./installmentPlans";

const formSchema = z.object({ count: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(60)),
  surcharge: z.string().regex(/^\d+(\.\d{1,4})?$/).transform(Number).pipe(z.number().min(0).max(500)) });

export function InstallmentPlanSettings({ refreshKey = 0 }: { refreshKey?: number } = {}) {
  const { hasPermission } = useErpAuth();
  const canManage = hasPermission("system.manage") || hasPermission("configuration.manage") || hasPermission("pricing.manage");
  const [methods, setMethods] = useState<PaymentMethodPlans[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ method: string; count: number | null; active: boolean } | null>(null);
  const [count, setCount] = useState("");
  const [surcharge, setSurcharge] = useState("0");
  const [busy, setBusy] = useState(false);
  useSetupStepGuard(editing !== null || busy);
  const refresh = useCallback(async () => {
    setLoading(true);
    try { setMethods(await listPaymentPlans()); setError(""); }
    catch { setError("No se pudieron cargar los planes de cuotas."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh, refreshKey]);
  const edit = (method: string, plan?: InstallmentPlan) => {
    setEditing({ method, count: plan?.installment_count ?? null, active: plan?.is_active ?? true });
    setCount(plan ? String(plan.installment_count) : ""); setSurcharge(String(plan?.surcharge_percent ?? 0)); setError("");
  };
  const save = async (method: string, planCount: number, percent: number, active: boolean) => {
    setBusy(true); setError("");
    try { await savePaymentPlan(method, planCount, percent, active); setEditing(null); await refresh(); }
    catch { setError("No se pudo guardar el plan de cuotas."); }
    finally { setBusy(false); }
  };
  return <section className="flow-card" aria-labelledby="installment-settings-title">
    <h2 id="installment-settings-title">Planes de cuotas</h2>
    {loading && <p role="status">Cargando medios de pago…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !methods.length && <p>No hay medios de pago activos.</p>}
    {methods.map((method) => <div key={method.id}>
      <h3>{method.name}</h3>
      {method.installment_plans.length === 0 ? <p>Sin planes configurados.</p> : <ul>
        {method.installment_plans.map((plan) => <li key={plan.id}>
          {plan.installment_count} {plan.installment_count === 1 ? "cuota" : "cuotas"} · {plan.surcharge_percent}%
          {!plan.is_active && " · Inactivo"}{" "}
          {canManage && <><button type="button" className="btn-secondary" disabled={busy}
            onClick={() => edit(method.id, plan)}>Editar {plan.installment_count} cuotas</button>{" "}
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => void save(
              method.id, plan.installment_count, plan.surcharge_percent, !plan.is_active,
            )}>{plan.is_active ? "Desactivar" : "Activar"} {plan.installment_count} cuotas</button></>}
        </li>)}
      </ul>}
      {canManage && <button type="button" className="btn-secondary" disabled={busy}
        onClick={() => edit(method.id)}>Agregar plan para {method.name}</button>}
      {editing?.method === method.id && <form onSubmit={(event) => {
        event.preventDefault();
        const parsed = formSchema.safeParse({ count, surcharge });
        if (!parsed.success) { setError("Ingresá entre 1 y 60 cuotas y un recargo entre 0 y 500%."); return; }
        if (editing.count === null && method.installment_plans.some((plan) => plan.installment_count === parsed.data.count)) {
          setError("Ya existe un plan con esa cantidad de cuotas. Editalo o activalo."); return;
        }
        void save(method.id, parsed.data.count, parsed.data.surcharge, editing.active);
      }}>
        <label>Cantidad de cuotas <input type="number" min="1" max="60" step="1" value={count}
          disabled={busy || editing.count !== null} onChange={(event) => setCount(event.target.value)} /></label>{" "}
        <label>Recargo % <input type="number" min="0" max="500" step="0.0001" value={surcharge}
          disabled={busy} onChange={(event) => setSurcharge(event.target.value)} /></label>{" "}
        <button className="btn-primary" type="submit" disabled={busy}>Guardar plan</button>{" "}
        <button className="btn-secondary" type="button" disabled={busy} onClick={() => setEditing(null)}>Cancelar</button>
      </form>}
    </div>)}
  </section>;
}
