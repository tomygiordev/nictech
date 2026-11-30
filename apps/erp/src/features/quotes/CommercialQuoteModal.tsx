import { useEffect, useRef, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Field, FormError } from "../../components/erp/FormFeedback";
import { ConfirmDialog, Modal } from "../../components/erp/WorkspaceUi";
import { addDaysIsoAR, todayIsoAR } from "../../lib/dates";
import { toUserMessage } from "../../lib/errors";
import { formatCurrency } from "../../lib/formatters";
import { FileText, Plus, Trash2 } from "lucide-react";
import "./commercialQuote.css";
import { createCommercialQuote, getCommercialQuoteOptions, type CommercialOptions, type CommercialQuoteInput } from "./commercialApi";

const numberText = z.string().refine((v) => /^\d+(\.\d{1,4})?$/.test(v) && Number.isFinite(Number(v)),
  "Ingresá un número válido con hasta cuatro decimales.");
const commercialQuoteSchema = z.object({
  branchId: z.string().uuid("Elegí una sucursal."), customerId: z.union([z.literal(""), z.string().uuid()]),
  customerName: z.string().trim().min(1, "Ingresá el nombre del cliente.").max(160),
  customerPhone: z.string().trim().max(40),
  days: z.string().regex(/^\d+$/, "Ingresá los días de vigencia.").refine((v) => Number(v) >= 1 && Number(v) <= 3650,
    "La vigencia debe ser entre 1 y 3650 días."),
  lines: z.array(z.object({ kind: z.enum(["product", "service", "free_concept"]), productId: z.string(),
    description: z.string().trim().min(1, "Ingresá una descripción.").max(500),
    quantity: numberText.refine((v) => Number(v) > 0 && Number(v) <= 1000000, "Ingresá una cantidad válida."),
    price: numberText.refine((v) => Number(v) <= 1000000000, "Ingresá un precio válido.") }))
    .min(1, "Agregá un ítem.").max(250, "El máximo es 250 ítems."),
});
type FormValues = z.infer<typeof commercialQuoteSchema>;
const emptyOptions: CommercialOptions = { branches: [], customers: [], products: [] };
export function CommercialQuoteModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [options, setOptions] = useState(emptyOptions);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const attempt = useRef<{ signature: string; input: CommercialQuoteInput } | null>(null);
  const form = useForm<FormValues>({ resolver: zodResolver(commercialQuoteSchema), defaultValues: {
    branchId: "", customerId: "", customerName: "", customerPhone: "", days: "7", lines: [],
  } });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const lines = form.watch("lines");
  useEffect(() => {
    let active = true;
    void getCommercialQuoteOptions().then((data) => {
      if (!active) return;
      setOptions(data);
    }).catch((e: unknown) => { if (active) setError(toUserMessage(e, "No se pudieron cargar las opciones.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [form]);
  useEffect(() => {
    if (options.branches.length === 1 && !form.getValues("branchId")) {
      form.setValue("branchId", options.branches[0].id, { shouldValidate: true });
    }
  }, [options.branches, form]);
  const submit = form.handleSubmit(async (values) => {
    setError("");
    const signature = JSON.stringify(values);
    if (!attempt.current || attempt.current.signature !== signature) {
      attempt.current = { signature, input: {
        branchId: values.branchId, customerId: values.customerId || null, customerName: values.customerName,
        customerPhone: values.customerPhone || null, validUntil: addDaysIsoAR(todayIsoAR(), Number(values.days)),
        operationKey: `commercial-quote-${crypto.randomUUID()}`,
        lines: values.lines.map((line) => ({ kind: line.kind, product_id: line.productId || null,
          description: line.description, quantity: Number(line.quantity), unit_price: Number(line.price), tax_rate_percent: 0 })),
      } };
    }
    setPending(true);
    try { await createCommercialQuote(attempt.current.input); attempt.current = null; setPending(false); onCreated(); }
    catch (e) { setError(toUserMessage(e, "No se pudo crear el presupuesto.")); }
  });
  const matches = query.trim() ? options.products.filter((p) => `${p.name} ${p.code}`.toLowerCase()
    .includes(query.trim().toLowerCase())).slice(0, 30) : [];
  const total = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.price) || 0), 0);
  const lineErrors = form.formState.errors.lines;
  const formDisabled = loading || pending || form.formState.isSubmitting;
  return <Modal isOpen onClose={() => { if (!pending && !form.formState.isSubmitting) onClose(); }}
    title="Nuevo presupuesto comercial" subtitle="Para productos, servicios o conceptos libres." icon={FileText}
    maxWidth="860px" scrollBody>
    <form onSubmit={submit} noValidate className="commercial-quote">
      <FormError message={error || null} />
      {loading && <p role="status">Cargando clientes y catálogo…</p>}
      {pending && <p role="alert">El resultado puede estar pendiente. Reintentá con los mismos datos para evitar duplicados.</p>}
      <fieldset disabled={formDisabled} className="commercial-quote__fieldset">
        <section className="commercial-quote__section" aria-label="Cliente y vigencia">
          <h3 className="commercial-quote__title">Cliente y vigencia</h3>
          <div className="commercial-quote__grid">
            <Field label="Sucursal" required error={form.formState.errors.branchId?.message}>{(a) =>
              <select {...a} className="erp-form-input" {...form.register("branchId")}><option value="">Elegí una sucursal</option>
                {options.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>
            <Field label="Vigencia en días" required error={form.formState.errors.days?.message}>{(a) =>
              <input {...a} type="number" min="1" max="3650" className="erp-form-input" {...form.register("days")} />}</Field>
            <Field label="Cliente existente">{(a) => <select {...a} className="erp-form-input" {...form.register("customerId", {
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                const customer = options.customers.find((c) => c.id === event.target.value);
                form.setValue("customerName", customer?.name ?? ""); form.setValue("customerPhone", customer?.phone ?? "");
              },
            })}><option value="">Cliente libre</option>{options.customers.map((c) =>
              <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field>
            <Field label="Nombre del cliente" required error={form.formState.errors.customerName?.message}>{(a) =>
              <input {...a} className="erp-form-input" {...form.register("customerName")} />}</Field>
            <Field label="Teléfono" error={form.formState.errors.customerPhone?.message}>{(a) =>
              <input {...a} className="erp-form-input" {...form.register("customerPhone")} />}</Field>
          </div>
        </section>

        <section className="commercial-quote__section" aria-label="Líneas">
          <div className="commercial-quote__head">
            <h3 className="commercial-quote__title">Líneas</h3>
            <button type="button" className="btn-secondary" onClick={() => append({ kind: "free_concept", productId: "",
              description: "", quantity: "1", price: "" })}><Plus size={14} aria-hidden="true" /> Agregar línea libre</button>
          </div>
          <Field label="Buscar en catálogo">{(a) => <input {...a} className="erp-form-input" value={query}
            onChange={(event) => setQuery(event.target.value)} placeholder="Nombre o código" />}</Field>
          {query.trim() && !matches.length && <p className="repair-muted">Sin coincidencias.</p>}
          {matches.length > 0 && <ul className="commercial-quote__results">{matches.map((p) => <li key={p.id}><button type="button"
            className="btn-secondary" onClick={() => { append({ kind: p.kind, productId: p.id, description: p.name,
              quantity: "1", price: String(p.price) }); setQuery(""); }}>Agregar {p.name} ({p.code})</button></li>)}</ul>}
          {fields.length === 0 ? <div className="commercial-quote__empty">
            <FileText size={22} aria-hidden="true" />
            <strong>Todavía no hay líneas</strong>
            <span>Buscá un producto del catálogo o agregá una línea libre para empezar.</span>
          </div> : <div className="commercial-quote__table-wrap"><table className="flow-table commercial-quote__table">
            <thead><tr><th>Concepto</th><th className="num">Cantidad</th><th className="num">Precio</th>
              <th className="num">Subtotal</th><th><span className="sr-only">Quitar</span></th></tr></thead>
            <tbody>{fields.map((field, index) => {
              const rowErrors = lineErrors?.[index];
              const subtotal = (Number(lines[index]?.quantity) || 0) * (Number(lines[index]?.price) || 0);
              return <tr key={field.id}>
                <td><input aria-label={`Descripción ${index + 1}`} aria-invalid={Boolean(rowErrors?.description)}
                  className="erp-form-input" {...form.register(`lines.${index}.description`)} />
                  {rowErrors?.description && <span className="commercial-quote__error">{rowErrors.description.message}</span>}</td>
                <td className="num"><input aria-label={`Cantidad ${index + 1}`} aria-invalid={Boolean(rowErrors?.quantity)}
                  type="number" min="0.0001" step="0.0001" className="erp-form-input"
                  {...form.register(`lines.${index}.quantity`)} />
                  {rowErrors?.quantity && <span className="commercial-quote__error">{rowErrors.quantity.message}</span>}</td>
                <td className="num"><input aria-label={`Precio ${index + 1}`} aria-invalid={Boolean(rowErrors?.price)}
                  type="number" min="0" step="0.0001" className="erp-form-input"
                  {...form.register(`lines.${index}.price`)} />
                  {rowErrors?.price && <span className="commercial-quote__error">{rowErrors.price.message}</span>}</td>
                <td className="num"><span className="amount-val">{formatCurrency(subtotal, "ARS")}</span></td>
                <td className="num"><button type="button" className="btn-ghost" aria-label={`Quitar ítem ${index + 1}`}
                  onClick={() => remove(index)}><Trash2 size={16} aria-hidden="true" /></button></td>
              </tr>;
            })}</tbody></table></div>}
          {(lineErrors?.message || lineErrors?.root?.message) &&
            <p role="alert" className="commercial-quote__error">{lineErrors?.message || lineErrors?.root?.message}</p>}
        </section>

        <div className="commercial-quote__total" aria-label="Total del presupuesto">
          <span>Total{fields.length > 0 ? ` · ${fields.length} ${fields.length === 1 ? "línea" : "líneas"}` : ""}</span>
          <strong>{formatCurrency(total, "ARS")}</strong>
        </div>
      </fieldset>
      {pending && (
        <button
          type="button"
          className="btn-secondary"
          disabled={form.formState.isSubmitting}
          onClick={() => setConfirmDiscard(true)}
        >
          Descartar intento
        </button>
      )}
      <div className="erp-modal-footer"><button type="button" className="btn-secondary" onClick={onClose}
        disabled={pending || form.formState.isSubmitting}>Cancelar</button><button type="submit" className="btn-primary"
        disabled={loading || form.formState.isSubmitting}>{pending ? "Reintentar" : "Crear presupuesto"}</button></div>
    </form>
    <ConfirmDialog
      isOpen={confirmDiscard}
      title="Descartar intento de presupuesto"
      message="El presupuesto podría haberse creado. Revisá el listado antes de descartar. ¿Descartar intento?"
      confirmLabel="Descartar intento"
      cancelLabel="Volver"
      variant="danger"
      onCancel={() => setConfirmDiscard(false)}
      onConfirm={() => {
        setConfirmDiscard(false);
        attempt.current = null;
        setPending(false);
        onClose();
      }}
    />
  </Modal>;
}
