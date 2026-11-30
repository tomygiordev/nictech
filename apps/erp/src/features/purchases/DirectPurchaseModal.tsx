import { useEffect, useRef, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ConfirmDialog, Modal } from "../../components/erp/WorkspaceUi";
import { Field, FormError } from "../../components/erp/FormFeedback";
import { formatCurrency } from "../../lib/formatters";
import { supabase } from "../../lib/supabase";
import { toUserMessage } from "../../lib/errors";
import { allocateShipping, purchaseSchema, type PurchaseValues } from "./directPurchaseSchema";
import { normalizePurchaseIdentifier, validatePurchaseIdentifiers } from "./identifiers";

const variantsSchema = z.array(z.object({ id: z.string(), name: z.string(), code: z.string(), barcodes: z.array(z.string()) }));
type CatalogItem = { id: string; internal_name: string; internal_code: string; supplier_code: string | null;
  secondary_code: string | null; barcodes: string[]; direct_cost: number | null; inventory_tracking: string;
  variants: z.infer<typeof variantsSchema> };
type Props = { isOpen: boolean; onClose: () => void; onSuccess: () => void;
  suppliers: Array<{ id: string; name: string }>; branches: Array<{ id: string; name: string }>;
  locations: Array<{ id: string; branch_id: string; name: string; kind: string }> };

export function DirectPurchaseModal({ isOpen, onClose, onSuccess, suppliers, branches, locations }: Props) {
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [permissions, setPermissions] = useState<Record<string, boolean> | null>(null);
  const operation = useRef<{ signature: string; key: string; snapshotId?: string } | null>(null);
  const form = useForm<PurchaseValues>({ resolver: zodResolver(purchaseSchema), defaultValues: {
    branchId: branches.length === 1 ? branches[0].id : "", supplierId: "", locationId: "", shipping: "0", mode: "by_unit", lines: [],
  } });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const values = form.watch();
  const branchId = values.branchId;
  const needsAdjustment = (values.lines ?? []).some((line) => line.tracking === "serial" || line.tracking === "imei");
  useEffect(() => {
    if (!isOpen || !branchId) { setPermissions(null); return; }
    let alive = true;
    setPermissions(null);
    const codes = ["purchases.manage", "purchases.approve", "stock.move", "costs.manage", "stock.adjust"];
    void Promise.all(codes.map(async (permission_code) => {
      const result = await supabase.rpc("has_permission", { permission_code, target_branch_id: branchId });
      return [permission_code, !result.error && result.data === true] as const;
    })).then((entries) => { if (alive) setPermissions(Object.fromEntries(entries)); });
    return () => { alive = false; };
  }, [branchId, isOpen]);
  const requiredPermissions = ["purchases.manage", "purchases.approve", "stock.move", "costs.manage"];
  if (needsAdjustment) requiredPermissions.push("stock.adjust");
  const canSubmit = permissions !== null && requiredPermissions.every((code) => permissions[code]);
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    setLoading(true); setError("");
    void (async () => {
      const { data, error: rpcError } = await supabase.rpc("list_purchase_catalog_products", {});
      if (!alive) return;
      if (rpcError) { setError(toUserMessage(rpcError, "No se pudo cargar el catálogo.")); setLoading(false); return; }
      const parsed = (data ?? []).map((item) => ({ ...item, variants: variantsSchema.safeParse(item.variants) }));
      if (parsed.some((item) => !item.variants.success)) {
        setError("No se pudo interpretar el catálogo de compras."); setLoading(false); return;
      }
      setCatalog(parsed.map((item) => ({ ...item, variants: item.variants.success ? item.variants.data : [] })));
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [isOpen]);
  const submit = form.handleSubmit(async (data) => {
    if (!canSubmit) { setError("No tenés todos los permisos para registrar esta compra en la sucursal."); return; }
    const location = locations.find((item) => item.id === data.locationId
      && item.branch_id === data.branchId && item.kind !== "quarantine");
    if (!location) { form.setError("locationId", { message: "Elegí una ubicación de la sucursal." }); return; }
    setError("");
    try {
      const lines = data.lines.map((line) => ({ product_id: line.productId, variant_id: line.variantId || null,
        quantity: Number(line.quantity), unit_price: Number(line.unitPrice),
        ...(line.tracking === "serial" || line.tracking === "imei" ? {
          serials: validatePurchaseIdentifiers(line.identifiers ?? "", Number(line.quantity), line.tracking).identifiers,
        } : {}) }));
      const signature = JSON.stringify({ ...data, lines });
      if (operation.current?.signature !== signature) operation.current = { signature, key: `purchase-${crypto.randomUUID()}` };
      if (!operation.current.snapshotId) {
        const snapshot = await supabase.rpc("get_or_create_exchange_snapshot", { target_quote_currency: "ARS" });
        if (snapshot.error) throw snapshot.error;
        if (!snapshot.data) throw new Error("No se pudo obtener la cotización de la compra.");
        operation.current.snapshotId = snapshot.data;
      }
      setPending(true);
      const result = await supabase.rpc("create_and_receive_purchase", {
        target_branch_id: data.branchId, target_supplier_id: data.supplierId, target_location_id: data.locationId,
        order_currency: "ARS", target_exchange_snapshot_id: operation.current.snapshotId, operation_key: operation.current.key,
        operation_reason: "Registro de compra", lines, shipping_amount_base: Number(data.shipping),
        shipping_allocation_mode: data.mode, shipping_payable_to_supplier: true, create_payable: true,
      });
      if (result.error) throw result.error;
      operation.current = null; setPending(false); form.reset(); onSuccess();
    } catch (e) {
      const code = typeof e === "object" && e !== null && "code" in e ? String(e.code) : "";
      // 22/23/40/42/P0001 y PGRST*: la base rechazó o revirtió la transacción; el formulario vuelve a ser editable.
      const definite = /^(22|23|40|42|P0001|PGRST)/.test(code);
      setPending(!definite && Boolean(operation.current?.snapshotId));
      setError(toUserMessage(e, "No se pudo registrar la compra."));
    }
  });
  const normalized = search.trim().toLocaleLowerCase("es-AR");
  const matches = normalized ? catalog.filter((p) => [p.internal_name, p.internal_code, p.supplier_code, p.secondary_code,
    ...p.barcodes, ...p.variants.flatMap((v) => [v.name, v.code, ...v.barcodes])].join(" ").toLocaleLowerCase("es-AR")
    .includes(normalized)).slice(0, 30) : [];
  const shares = allocateShipping((values.lines ?? []).map((line) => ({ quantity: Number(line.quantity) || 0,
    unitPrice: Number(line.unitPrice) || 0 })), Number(values.shipping) || 0, values.mode);
  const goods = (values.lines ?? []).reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0), 0);
  return <Modal isOpen={isOpen} onClose={() => { if (!form.formState.isSubmitting && !pending) onClose(); }}
    title="Registrar compra" subtitle="La confirmación ingresa la mercadería y actualiza el costo." maxWidth="760px" scrollBody>
    <form onSubmit={submit} noValidate>
      <FormError message={error || null} />
      {branchId && permissions && !canSubmit && (
        <p role="alert">Faltan permisos para registrar esta compra en la sucursal seleccionada.</p>
      )}
      {pending && <p role="alert">El resultado puede estar pendiente. Reintentá sin cambiar los datos para evitar duplicados.</p>}
      <fieldset disabled={pending || form.formState.isSubmitting} style={{ border: 0, margin: 0, padding: 0 }}>
      <Field label="Sucursal" required error={form.formState.errors.branchId?.message}>{(a) => <select {...a}
        className="erp-form-input" {...form.register("branchId", { onChange: () => form.setValue("locationId", "") })}>
        <option value="">Elegí una sucursal</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>}</Field>
      <Field label="Proveedor" required error={form.formState.errors.supplierId?.message}>{(a) => <select {...a}
        className="erp-form-input" {...form.register("supplierId")}><option value="">Elegí un proveedor</option>
        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</Field>
      <Field label="Ubicación de ingreso" required error={form.formState.errors.locationId?.message}>{(a) => <select {...a}
        className="erp-form-input" {...form.register("locationId")}><option value="">Elegí una ubicación</option>
        {locations.filter((l) => l.branch_id === values.branchId && l.kind !== "quarantine").map((l) =>
          <option key={l.id} value={l.id}>{l.name}</option>)}</select>}</Field>
      <Field label="Buscar producto">{(a) => <input {...a} className="erp-form-input" value={search}
        placeholder="Nombre, código de barras, SKU o proveedor" onChange={(e) => setSearch(e.target.value)} />}</Field>
      {loading && <p role="status">Cargando productos…</p>}
      {normalized && !loading && !matches.length && <p>Sin coincidencias.</p>}
      {matches.length > 0 && <ul>{matches.map((p) => <li key={p.id}><button type="button" className="btn-secondary"
        disabled={!(["quantity", "serial", "imei"].includes(p.inventory_tracking))}
        onClick={() => { append({ productId: p.id, name: p.internal_name, variantId: "", hasVariants: p.variants.length > 0,
          tracking: p.inventory_tracking === "serial" || p.inventory_tracking === "imei" ? p.inventory_tracking : "quantity",
          identifiers: "", quantity: "1", unitPrice: p.direct_cost == null ? "" : String(p.direct_cost) }); setSearch(""); }}>
        Agregar {p.internal_name} ({p.internal_code})</button>
        {!(["quantity", "serial", "imei"].includes(p.inventory_tracking)) && <span> Seguimiento no compatible.</span>}</li>)}</ul>}
      {form.formState.errors.lines?.root?.message && <p role="alert">{form.formState.errors.lines.root.message}</p>}
      {fields.map((field, index) => {
        const product = catalog.find((p) => p.id === field.productId);
        const lineError = form.formState.errors.lines?.[index];
        const line = values.lines?.[index];
        const tracking = line?.tracking;
        const identifiers = tracking === "serial" || tracking === "imei"
          ? validatePurchaseIdentifiers(line.identifiers ?? "", Number(line.quantity), tracking) : null;
        const otherIdentifiers = (values.lines ?? []).flatMap((other, otherIndex) => {
          if (otherIndex === index || (other.tracking !== "serial" && other.tracking !== "imei")) return [];
          return validatePurchaseIdentifiers(other.identifiers ?? "", Number(other.quantity), other.tracking).identifiers;
        }).map(normalizePurchaseIdentifier);
        const duplicated = identifiers?.identifiers.some((id) => otherIdentifiers.includes(normalizePurchaseIdentifier(id)));
        const identifierError = duplicated ? "Hay identificadores duplicados en la compra." : identifiers?.error;
        return <fieldset key={field.id}><legend>{field.name}</legend>
          {product?.variants.length ? <Field label={`Variante ${index + 1}`} required error={lineError?.variantId?.message}>{(a) =>
            <select {...a} className="erp-form-input" {...form.register(`lines.${index}.variantId`)}>
              <option value="">Elegí variante</option>
              {product.variants.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.code})</option>)}</select>}</Field> : null}
          <Field label={`Cantidad ${index + 1}`} required error={lineError?.quantity?.message}>{(a) =>
            <input {...a} type="number" min="1" step="1" className="erp-form-input"
              {...form.register(`lines.${index}.quantity`)} />}</Field>
          <Field label={`Costo unitario ${index + 1}`} required error={lineError?.unitPrice?.message}>{(a) =>
            <input {...a} type="number" min="0" step="0.0001" className="erp-form-input"
              {...form.register(`lines.${index}.unitPrice`)} />}</Field>
          {identifiers && <>
            <Field label={`${tracking === "imei" ? "IMEI" : "Series"} ${index + 1}`} required
              error={identifierError || lineError?.identifiers?.message}>{(a) => <textarea {...a} className="erp-form-input"
                placeholder="Uno por línea; pegá una lista o escaneá y presioná Enter" rows={4}
                {...form.register(`lines.${index}.identifiers`)} />}</Field>
            <p aria-live="polite">{identifiers.identifiers.length} de {line?.quantity || 0}</p>
          </>}
          <p>Envío asignado: {formatCurrency(shares[index] ?? 0)}</p>
          <button type="button" className="btn-secondary" onClick={() => remove(index)}>Quitar {field.name}</button>
        </fieldset>;
      })}
      {form.formState.errors.lines?.message && <p role="alert">{form.formState.errors.lines.message}</p>}
      <Field label="Costo de envío" required error={form.formState.errors.shipping?.message}>{(a) =>
        <input {...a} type="number" min="0" step="0.01" className="erp-form-input" {...form.register("shipping")} />}</Field>
      <Field label="Prorrateo">{(a) => <select {...a} className="erp-form-input" {...form.register("mode")}>
        <option value="by_unit">Por unidad</option><option value="by_value">Por valor</option></select>}</Field>
      <p>Mercadería: {formatCurrency(goods)} · Envío: {formatCurrency(Number(values.shipping) || 0)} ·
        Total: {formatCurrency(goods + (Number(values.shipping) || 0))}</p>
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
        disabled={form.formState.isSubmitting || pending}>Cancelar</button><button type="submit" className="btn-primary"
        disabled={form.formState.isSubmitting || loading || !canSubmit}>{pending ? "Reintentar compra" : "Confirmar compra"}</button></div>
    </form>
    <ConfirmDialog
      isOpen={confirmDiscard}
      title="Descartar intento de compra"
      message="La compra podría haberse registrado. Revisá el historial antes de descartar. ¿Descartar el intento?"
      confirmLabel="Descartar intento"
      cancelLabel="Volver"
      variant="danger"
      onCancel={() => setConfirmDiscard(false)}
      onConfirm={() => {
        setConfirmDiscard(false);
        operation.current = null;
        setPending(false);
        onClose();
      }}
    />
  </Modal>;
}
