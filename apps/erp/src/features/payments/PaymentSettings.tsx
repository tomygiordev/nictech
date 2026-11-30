import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Plus, Power, PowerOff } from "lucide-react";
import { z } from "zod";
import "./payments.css";
import { StatusPill } from "../../components/erp/WorkspaceUi";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { useSetupStepGuard } from "../system/useSetupStepGuard";
import { InstallmentPlanSettings } from "./InstallmentPlanSettings";
import { createPaymentMethodSetting, listPaymentMethodSettings, setPaymentMethodActive } from "./paymentMethodSettingsApi";

const kinds = {
  cash: "Efectivo", card: "Tarjeta", bank: "Transferencia", wallet: "Billetera virtual", credit: "Crédito",
};
const schema = z.object({
  name: z.string().trim().min(1, "Ingresá un nombre.").max(80),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{1,24}$/, "Usá hasta 24 letras, números, guiones o guiones bajos."),
  kind: z.enum(["cash", "card", "bank", "wallet", "credit"]),
});
type Values = z.infer<typeof schema>;
const defaults: Values = { name: "", code: "", kind: "cash" };

export function PaymentSettings() {
  const { organizationId, hasPermission } = useErpAuth();
  const canManage = hasPermission("system.manage") || hasPermission("configuration.manage");
  const canRead = canManage || hasPermission("pricing.view");
  const queryClient = useQueryClient();
  const queryKey = ["payment-methods-settings", organizationId] as const;
  const methods = useQuery({ queryKey, queryFn: listPaymentMethodSettings, enabled: Boolean(organizationId && canRead) });
  const [creating, setCreating] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaults });
  const { errors, isSubmitting } = form.formState;
  useSetupStepGuard(creating || isSubmitting || updating);

  const refresh = async () => {
    setRefreshKey((value) => value + 1);
    await queryClient.invalidateQueries({ queryKey });
  };
  const submit = form.handleSubmit(async (values) => {
    if (!canManage || updating) return;
    setError("");
    setNotice("");
    try {
      await createPaymentMethodSetting(values);
      form.reset(defaults);
      setCreating(false);
      setNotice("Medio de pago creado.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo crear el medio de pago.");
    }
  });

  const toggle = async (id: string, active: boolean) => {
    if (!canManage || isSubmitting || updating || methods.data?.some((m) => m.id === id && m.is_online_integration)) return;
    setUpdating(true);
    setError("");
    setNotice("");
    try {
      await setPaymentMethodActive(id, active);
      setNotice(active ? "Medio de pago habilitado." : "Medio de pago deshabilitado.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cambiar el estado del medio de pago.");
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div className="system-section-stack">
      <section className="flow-card pay-section" aria-labelledby="payment-settings-title">
        <div className="pay-section__header">
          <h2 id="payment-settings-title" className="flow-card__title">Medios de pago</h2>
          <p className="flow-card__subtitle">Deshabilitar un medio impide usarlo en cobros nuevos, sin borrar los cobros anteriores.</p>
        </div>
        {!canRead && <p>No tenés permiso para consultar los medios de pago.</p>}
        {canRead && methods.isFetching && <p role="status">Cargando medios de pago…</p>}
        {methods.isError && <p role="alert">No se pudieron cargar los medios de pago.</p>}
        {methods.data?.length === 0 && <p>Todavía no hay medios de pago configurados.</p>}
        {methods.data && methods.data.length > 0 && (
          <div className="flow-table-wrapper">
            <table className="flow-table">
              <thead><tr><th>Medio de pago</th><th>Código</th><th>Estado</th>{canManage && <th>Acción</th>}</tr></thead>
              <tbody>{methods.data.map((method) => (
                <tr key={method.id}>
                  <td>
                    <span className="pay-method-name">
                      {method.name}{method.is_online_integration && <StatusPill variant="mint">Tienda online</StatusPill>}
                    </span>
                  </td>
                  <td>{method.code}</td>
                  <td><span className={`pay-badge ${method.is_active ? "pay-badge--on" : "pay-badge--off"}`}>
                    {method.is_active ? "Habilitado" : "Deshabilitado"}</span></td>
                  {canManage && <td className="pay-method-row__actions"><button type="button" className="btn-secondary"
                    disabled={updating || isSubmitting || method.is_online_integration}
                    aria-label={`${method.is_active ? "Deshabilitar" : "Habilitar"} ${method.name}`}
                    onClick={() => void toggle(method.id, !method.is_active)}>
                    {method.is_active ? <PowerOff size={14} aria-hidden="true" /> : <Power size={14} aria-hidden="true" />}
                    {method.is_active ? "Deshabilitar" : "Habilitar"}
                  </button></td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {canManage && !creating && <div className="pay-footer">
          <button type="button" className="btn-secondary" onClick={() => setCreating(true)}>
            <Plus size={14} aria-hidden="true" />Nuevo medio de pago
          </button>
        </div>}
        {canManage && creating && <form className="pay-form" onSubmit={(event) => void submit(event)} noValidate>
          <div className="system-setup-fields">
            <label htmlFor="payment-method-name">Nombre del medio</label>
            <input id="payment-method-name" className="flow-input" {...form.register("name")} />
            {errors.name && <p role="alert">{errors.name.message}</p>}
            <label htmlFor="payment-method-code">Código del medio</label>
            <input id="payment-method-code" className="flow-input" {...form.register("code")} />
            {errors.code && <p role="alert">{errors.code.message}</p>}
            <label htmlFor="payment-method-kind">Tipo de cobro</label>
            <select id="payment-method-kind" className="flow-input" {...form.register("kind")}>
              {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {errors.kind && <p role="alert">{errors.kind.message}</p>}
          </div>
          <div className="system-inline-actions">
            <button type="submit" className="btn-primary" disabled={isSubmitting || updating}>Guardar medio de pago</button>
            <button type="button" className="btn-secondary" disabled={isSubmitting} onClick={() => {
              form.reset(defaults);
              setCreating(false);
              setError("");
            }}>Cancelar alta</button>
          </div>
        </form>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </section>
      <InstallmentPlanSettings refreshKey={refreshKey} />
    </div>
  );
}
