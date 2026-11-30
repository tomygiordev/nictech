import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { getOrganizationProfile } from "./api";
import {
  cancelResetPendingStorefrontOrder, downloadOperationalBackup, getResetWebPublicationPaused, listResetPendingStorefrontOrders,
  resetOperationalData, resumeResetWebPublication, type ResetDataResult,
} from "./resetDataApi";

const formSchema = (phrase: string) => z.object({
  understood: z.boolean().refine((value) => value, "Marcá la casilla para confirmar."),
  phrase: z.string().refine((value) => value === phrase, "Escribí la frase tal como aparece, incluidos los espacios."),
  reason: z.string().trim().min(1, "Ingresá el motivo del borrado.").max(500, "Usá hasta 500 caracteres."),
  password: z.string().min(1, "Reingresá tu contraseña."),
});
type FormValues = z.infer<ReturnType<typeof formSchema>>;
const initialValues: FormValues = { understood: false, phrase: "", reason: "", password: "" };

export function ResetDataPanel() {
  const { session, organizationId, hasPermission } = useErpAuth();
  if (!hasPermission("system.reset_data") || !session || !organizationId) return null;
  return <OwnerResetDataPanel key={`${organizationId}:${session.user.id}`}
    organizationId={organizationId} userId={session.user.id} email={session.user.email} />;
}

function OwnerResetDataPanel({ organizationId, userId, email }: { organizationId: string; userId: string; email?: string }) {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<ResetDataResult | null>(null);
  const [error, setError] = useState("");
  const [backupStatus, setBackupStatus] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [publicationMessage, setPublicationMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [orderToCancel, setOrderToCancel] = useState<string | null>(null);
  const pendingOrdersKey = ["reset-pending-storefront-orders", organizationId] as const;
  const pendingOrders = useQuery({ queryKey: pendingOrdersKey, queryFn: listResetPendingStorefrontOrders, retry: false });
  const cancelOrder = useMutation({
    mutationFn: cancelResetPendingStorefrontOrder,
    onSuccess: (_result, orderId) => {
      queryClient.setQueryData<typeof pendingOrders.data>(pendingOrdersKey, (orders) => orders?.filter((o) => o.id !== orderId));
      setOrderToCancel(null);
      void queryClient.invalidateQueries({ queryKey: pendingOrdersKey });
    },
  });
  const publicationKey = ["reset-web-publication-paused", organizationId] as const;
  const publication = useQuery({ queryKey: publicationKey, queryFn: getResetWebPublicationPaused, retry: false });
  const org = useQuery({
    queryKey: ["organization-profile", organizationId],
    queryFn: getOrganizationProfile,
  });
  const phrase = org.data?.id === organizationId ? `BORRAR TODOS LOS DATOS DE ${org.data.display_name}` : "";
  const form = useForm<FormValues>({ defaultValues: initialValues, resolver: zodResolver(formSchema(phrase)) });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    if (!phrase || !email || downloading || resuming || cancelOrder.isPending) return;
    setError("");
    setResult(null);
    form.resetField("password");
    try {
      const response = await resetOperationalData({ id: userId, email }, values.password, values.phrase, values.reason);
      setResult(response);
      queryClient.setQueryData(publicationKey, response.publication_paused);
      setPublicationMessage(null);
      form.reset(initialValues);
      void queryClient.invalidateQueries();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo confirmar el resultado del borrado. Revisá la auditoría.");
    }
  });
  const exportBackup = async () => {
    setDownloading(true);
    setBackupStatus("");
    try {
      await downloadOperationalBackup(organizationId);
      setBackupStatus("Se descargó el respaldo CSV.");
    } catch (cause) {
      setBackupStatus(cause instanceof Error ? `No se pudo exportar: ${cause.message}` : "No se pudo exportar el respaldo.");
    } finally {
      setDownloading(false);
    }
  };
  const resume = async () => {
    setResuming(true);
    setPublicationMessage(null);
    try {
      await resumeResetWebPublication();
      queryClient.setQueryData(publicationKey, false);
      setPublicationMessage({ text: "Publicación web reactivada." });
      void queryClient.invalidateQueries();
    } catch (cause) {
      setPublicationMessage({
        text: cause instanceof Error ? cause.message : "No se pudo reactivar la publicación.",
        error: true,
      });
    } finally {
      setResuming(false);
    }
  };
  return (
    <section className="flow-card system-reset-panel" aria-labelledby="system-reset-heading">
      <h2 id="system-reset-heading" className="flow-card__title">Borrar todos los datos operativos</h2>
      <p>
        <strong>Esta acción no se puede deshacer.</strong> Cerrá las cajas, resolvé los pagos pendientes, bloqueá la escritura legacy
        y pausá el cobro y la sincronización inversa antes de empezar.
      </p>
      <ul>
        <li>
          Se borran ventas, pagos, caja, stock, reparaciones, presupuestos, compras, proveedores, clientes, productos y pedidos del ERP.
        </li>
        <li>Se conservan la organización, sucursales, usuarios, roles, auditoría, configuración y catálogos maestros
          (tipos, categorías, marcas, modelos y atributos).</li>
        <li>No borra datos de la tienda pública, archivos adjuntos en Storage ni registros de servicios externos.</li>
        <li>La publicación de los productos de esta organización queda pausada hasta que la vuelvas a activar.</li>
      </ul>
      <div>
        <button type="button" className="btn-secondary" disabled={downloading || isSubmitting}
          onClick={() => void exportBackup()}>{downloading ? "Preparando CSV…" : "Descargar respaldo CSV"}</button>
        <p>Exporta los clientes, productos con stock, ventas y reparaciones visibles para tu sesión. No es una copia restaurable.</p>
        {backupStatus && <p role="status">{backupStatus}</p>}
      </div>
      {pendingOrders.isError && <p role="alert">No se pudieron consultar los pedidos pendientes.</p>}
      {pendingOrders.data && pendingOrders.data.length > 0 && (
        <div>
          <h3>Pedidos pendientes sin vencimiento registrado</h3>
          <p>Bloquean el borrado hasta que los resuelvas. Cancelarlos acá no desactiva el enlace en Mercado Pago.</p>
          <ul>
            {pendingOrders.data.map(({ id }) => (
              <li key={id}>
                <code>{id}</code>{" "}
                <button type="button" className="btn-secondary" disabled={isSubmitting || cancelOrder.isPending}
                  onClick={() => { cancelOrder.reset(); setOrderToCancel(id); }}>
                  Cancelar pedido pendiente
                </button>
                {orderToCancel === id && (
                  <div>
                    <p role="alert">Verificá en Mercado Pago que no se haya pagado: si se paga después, va a conciliación manual.</p>
                    <div className="system-inline-actions">
                      <button type="button" className="btn-danger" disabled={isSubmitting || cancelOrder.isPending}
                        onClick={() => cancelOrder.mutate(id)}>Confirmar cancelación</button>
                      <button type="button" className="btn-secondary" disabled={cancelOrder.isPending}
                        onClick={() => setOrderToCancel(null)}>Volver</button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {cancelOrder.isSuccess && <p role="status">Pedido pendiente cancelado.</p>}
      {cancelOrder.isError && <p role="alert">{cancelOrder.error.message}</p>}
      {publication.data && (
        <div>
          <p>La publicación web está pausada. Recargá y publicá el catálogo del ERP antes de reabrir la tienda.</p>
          <button type="button" className="btn-secondary" disabled={resuming || isSubmitting || downloading}
            onClick={() => void resume()}>Reactivar publicación web</button>
        </div>
      )}
      {publicationMessage && <p role={publicationMessage.error ? "alert" : "status"}>{publicationMessage.text}</p>}
      {publication.isError && <p role="alert">No se pudo consultar la pausa de publicación web.</p>}
      {!email && <p role="alert">Tu sesión no tiene un correo con el que podamos verificar la contraseña.</p>}
      {!phrase && <p role="status">{org.isPending ? "Cargando el nombre de la organización…" : "No se pudo leer la organización."}</p>}
      {phrase && email && (
        <form onSubmit={(event) => void submit(event)} noValidate autoComplete="off">
          <fieldset disabled={isSubmitting || downloading || resuming || cancelOrder.isPending} className="system-reset-confirmations">
            <legend>Confirmaciones de borrado</legend>
            <label>
              <input type="checkbox" {...form.register("understood")} aria-invalid={Boolean(errors.understood)} />{" "}
              Entiendo qué datos se borrarán.
            </label>
            {errors.understood && <span role="alert">{errors.understood.message}</span>}
            <label htmlFor="system-reset-phrase">Frase exacta</label>
            <code>{phrase}</code>
            <input id="system-reset-phrase" className="flow-input" type="text" {...form.register("phrase")}
              spellCheck={false} autoCapitalize="off" aria-invalid={Boolean(errors.phrase)} />
            {errors.phrase && <span role="alert">{errors.phrase.message}</span>}
            <label htmlFor="system-reset-reason">Motivo del borrado</label>
            <input id="system-reset-reason" className="flow-input" type="text" {...form.register("reason")}
              maxLength={500} aria-invalid={Boolean(errors.reason)} />
            {errors.reason && <span role="alert">{errors.reason.message}</span>}
            <label htmlFor="system-reset-password">Reingresá tu contraseña</label>
            <input id="system-reset-password" className="flow-input" type="password" {...form.register("password")}
              autoComplete="current-password" aria-invalid={Boolean(errors.password)} />
            {errors.password && <span role="alert">{errors.password.message}</span>}
            <button className="btn-danger" type="submit">
              {isSubmitting ? "Verificando y borrando…" : "Confirmar borrado"}
            </button>
          </fieldset>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {result && (
        <div>
          <p role="status">Borrado completado: {Object.values(result.counts).reduce((sum, count) => sum + count, 0)} filas eliminadas.</p>
          {result.expired_pending_orders.length > 0 && (
            <details>
              <summary>Pedidos pendientes vencidos hace más de 72 h que se cancelaron: {result.expired_pending_orders.length}</summary>
              <ul>{result.expired_pending_orders.map((id) => <li key={id}>{id}</li>)}</ul>
            </details>
          )}
          <details>
            <summary>Ver conteos por tabla</summary>
            <div className="flow-table-wrapper">
              <table className="flow-table">
                <thead><tr><th scope="col">Tabla</th><th scope="col">Filas borradas</th></tr></thead>
                <tbody>{Object.entries(result.counts).map(([table, count]) => <tr key={table}><td>{table}</td><td>{count}</td></tr>)}</tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </section>
  );
}
