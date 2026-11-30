import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { saveSetupBranch, type SystemBranch } from "./api";
import { useSetupStepGuard } from "./useSetupStepGuard";

const schema = z.object({
  code: z.string().trim().min(1, "Ingresá un código.").max(30),
  name: z.string().trim().min(1, "Ingresá un nombre.").max(100),
  phone: z.string().trim().max(40),
});
type Values = z.infer<typeof schema>;

export function SetupBranchStep({ branches, loading, error, onSaved }: {
  branches: SystemBranch[];
  loading: boolean;
  error: string | null;
  onSaved?: (branch: SystemBranch) => void;
}) {
  const { organizationId, hasPermission } = useErpAuth();
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  const canManage = Boolean(organizationId && hasPermission("locations.manage"));
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { code: "", name: "", phone: "" },
  });
  const { errors, isSubmitting } = form.formState;
  useSetupStepGuard(form.formState.isDirty || isSubmitting);
  const submit = form.handleSubmit(async (values) => {
    if (!organizationId || !canManage) return;
    try {
      const saved = await saveSetupBranch(organizationId, selected || null, values);
      form.reset(values);
      onSaved?.(saved);
      setSelected(saved.id);
      setNotice({ error: false, text: "Sucursal guardada." });
    } catch (cause) {
      setNotice({ error: true, text: cause instanceof Error ? cause.message : "No se pudo guardar la sucursal." });
    }
  });
  return (
    <section className="flow-card">
      <h3 className="flow-card__title">Sucursales</h3>
      {loading ? <p role="status">Cargando sucursales…</p> : error ? <p role="alert">{error}</p> : (
        <>
          {branches.length > 0 && (
            <ul>{branches.map((branch) => <li key={branch.id}>{branch.name} · {branch.code}</li>)}</ul>
          )}
          {canManage ? (
            <form onSubmit={(event) => void submit(event)} noValidate>
              <div className="system-setup-fields">
                <label htmlFor="system-setup-branch">Sucursal</label>
                <select id="system-setup-branch" className="flow-input" value={selected} disabled={isSubmitting}
                  onChange={(event) => {
                    const id = event.target.value;
                    const branch = branches.find((item) => item.id === id);
                    setSelected(id);
                    form.reset({ code: branch?.code ?? "", name: branch?.name ?? "", phone: branch?.phone ?? "" });
                    setNotice(undefined);
                  }}>
                  <option value="">Crear sucursal</option>
                  {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                </select>
                <label htmlFor="system-setup-branch-name">Nombre</label>
                <input id="system-setup-branch-name" className="flow-input" {...form.register("name")} />
                {errors.name && <span role="alert">{errors.name.message}</span>}
                <label htmlFor="system-setup-branch-code">Código</label>
                <input id="system-setup-branch-code" className="flow-input" {...form.register("code")} />
                {errors.code && <span role="alert">{errors.code.message}</span>}
                <label htmlFor="system-setup-branch-phone">Teléfono (opcional)</label>
                <input id="system-setup-branch-phone" className="flow-input" type="tel" {...form.register("phone")} />
                {errors.phone && <span role="alert">{errors.phone.message}</span>}
              </div>
              <button type="submit" className="btn-secondary" disabled={isSubmitting}>Guardar sucursal</button>
            </form>
          ) : <p>No tenés permiso para crear o editar sucursales.</p>}
          {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
        </>
      )}
    </section>
  );
}
