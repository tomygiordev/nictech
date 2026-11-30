import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, CheckCircle2, Clipboard, ClipboardPlus, Loader2 } from "lucide-react";
import { Field, FormError } from "../../components/erp/FormFeedback";
import { Modal } from "../../components/erp/WorkspaceUi";
import { toUserMessage } from "../../lib/errors";
import { supabase } from "../../lib/supabase";
import {
  intakeRepairOrder,
  getIntakeTemplateForEquipment,
  listAssignableTechnicians,
  saveRepairCredentials,
  recordRepairIntakeChecklist,
  assignRepairOrder,
  setRepairDueDate,
  uploadRepairPhotos,
  type TestTemplateVersion,
} from "./api";
import { RepairCredentialsField } from "./RepairCredentialsField";
import { IntakeChecklist } from "./IntakeChecklist";
import { RepairPhotosField } from "./RepairPhotosField";
import { RepairPaymentModal } from "./RepairPaymentModal";
import { RepairPrintActions } from "./RepairPrintActions";
import { intakeFormSchema, type IntakeFormInput } from "./schemas";

type IntakeCustomer = { id: string; display_name: string; phone: string | null };

type RepairIntakeModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (orderCode: string) => void;
  branches: ReadonlyArray<{ id: string; name: string }>;
  organizationId: string | null;
  hasPermission: (permission: string) => boolean;
};

const deviceTypes = [
  ["Smartphone", "Smartphone"],
  ["Notebook", "Notebook"],
  ["Tablet", "Tablet"],
  ["Consola", "Consola"],
  ["PC", "PC armada"],
  ["Otro", "Otro dispositivo"],
];
const deviceBrands = ["Apple", "Samsung", "Xiaomi", "Motorola", "Lenovo", "ASUS", "HP", "Dell", "Otra"];

const createRepairCustomer = async (input: {
  displayName: string;
  phone: string | null;
  identityDocument: string | null;
}): Promise<string> => {
  const { data, error } = await supabase.rpc("create_customer_with_private_details", {
    new_kind: "person",
    new_display_name: input.displayName,
    new_legal_name: undefined,
    new_email: undefined,
    new_phone: input.phone ?? undefined,
    new_tax_id: undefined,
    new_identity_document: input.identityDocument ?? undefined,
    new_address: {},
    new_internal_notes: undefined,
  });
  if (error) throw error;
  if (!data) throw new Error("No se pudo confirmar el alta del cliente.");
  return data;
};

export function RepairIntakeModal({ isOpen, ...props }: RepairIntakeModalProps) {
  if (!isOpen) return null;
  return <RepairIntakeForm key={props.organizationId} {...props} />;
}

function RepairIntakeForm({
  onClose,
  onCreated,
  branches,
  organizationId,
  hasPermission,
}: Omit<RepairIntakeModalProps, "isOpen">) {
  const [template, setTemplate] = useState<TestTemplateVersion | null>(null);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [technicians, setTechnicians] = useState<Array<{ id: string; display_name: string }>>([]);
  const [technicianError, setTechnicianError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [success, setSuccess] = useState<{
    id: string;
    orderCode: string;
    trackingCode: string;
    branchId: string;
    failures: string[];
  } | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const [customers, setCustomers] = useState<IntakeCustomer[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(Boolean(organizationId));
  const [customersError, setCustomersError] = useState<string | null>(null);
  const createdCustomer = useRef<{ key: string; id: string } | null>(null);
  const onlyBranchId = branches.length === 1 ? branches[0].id : "";
  const canRecordDni = hasPermission("customers.view_sensitive");
  const {
    register,
    watch,
    handleSubmit,
    clearErrors,
    getFieldState,
    resetField,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<IntakeFormInput>({
    resolver: zodResolver(intakeFormSchema),
    defaultValues: {
      branchId: onlyBranchId,
      isNewCustomer: false,
      customerId: "",
      newCustomerName: "",
      newCustomerDni: "",
      newCustomerPhone: "",
      deviceType: "",
      deviceBrand: "",
      model: "",
      serialNumber: "",
      imei: "",
      reportedFault: "",
      intakeCondition: "",
      intakeAccessories: "",
      credential: undefined,
      checklist: {},
      checklistUnable: false,
      checklistReason: "",
      technicianId: "",
      dueAt: "",
    },
  });
  const isNewCustomer = watch("isNewCustomer");
  const deviceType = watch("deviceType");
  useEffect(() => {
    let active = true;
    if (!deviceType) {
      setTemplate(null);
      setTemplateLoading(false);
      return;
    }
    setTemplateLoading(true);
    setTemplateError(null);
    setTemplate(null);
    setValue("checklist", {});
    void getIntakeTemplateForEquipment(deviceType)
      .then((value) => {
        if (active) setTemplate(value);
      })
      .catch((error) => {
        if (active)
          setTemplateError(
            toUserMessage(error, "No se pudo cargar el checklist. Cerrá y volvé a abrir el ingreso."),
          );
      })
      .finally(() => {
        if (active) setTemplateLoading(false);
      });
    return () => {
      active = false;
    };
  }, [deviceType, setValue]);

  useEffect(() => {
    let active = true;
    void listAssignableTechnicians()
      .then((value) => {
        if (active) setTechnicians(value);
      })
      .catch((error) => {
        if (active) setTechnicianError(toUserMessage(error, "No se pudieron cargar los técnicos."));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!getFieldState("branchId").isDirty) resetField("branchId", { defaultValue: onlyBranchId });
  }, [getFieldState, onlyBranchId, resetField]);

  useEffect(() => {
    if (!organizationId) return;
    let active = true;

    const loadCustomers = async () => {
      try {
        const { data, error } = await supabase
          .from("customers")
          .select("id, display_name, phone")
          .eq("organization_id", organizationId)
          .eq("is_active", true)
          .order("display_name", { ascending: true });
        if (error) throw error;
        if (active) setCustomers(data ?? []);
      } catch (error) {
        if (active) {
          setCustomersError(
            toUserMessage(
              error,
              "No se pudieron cargar los clientes. Cerrá y volvé a abrir el ingreso para reintentar.",
            ),
          );
        }
      } finally {
        if (active) setLoadingCustomers(false);
      }
    };

    void loadCustomers();
    return () => {
      active = false;
    };
  }, [organizationId]);

  const submit = handleSubmit(async (values) => {
    if (!organizationId) {
      setError("root.server", {
        message: "La sesión no tiene una organización activa. Volvé a iniciar sesión.",
      });
      return;
    }
    if (!branches.some((branch) => branch.id === values.branchId)) {
      setError("branchId", { message: "Elegí una sucursal disponible." }, { shouldFocus: true });
      return;
    }
    const dni = values.isNewCustomer ? values.newCustomerDni?.replace(/\D/g, "") : undefined;
    if (dni && !canRecordDni) {
      setError("root.server", { message: "Tu rol no permite registrar documentos privados." });
      return;
    }

    if (templateLoading || templateError) {
      setError("root.server", {
        message: "No se pudo confirmar la plantilla del checklist. Reintentá antes de ingresar.",
      });
      return;
    }
    if (
      template &&
      !values.checklistUnable &&
      template.definition.some((item) => !values.checklist[item.key])
    ) {
      setError("root.server", {
        message: "Revisá todos los puntos del checklist o indicá que no se pudo realizar.",
      });
      return;
    }
    let result: Awaited<ReturnType<typeof intakeRepairOrder>>;
    try {
      let customerId = values.customerId;
      if (values.isNewCustomer) {
        const key = JSON.stringify([values.newCustomerName, values.newCustomerPhone ?? "", dni ?? ""]);
        if (createdCustomer.current?.key !== key) {
          createdCustomer.current = {
            key,
            id: await createRepairCustomer({
              displayName: values.newCustomerName,
              phone: values.newCustomerPhone || null,
              identityDocument: dni || null,
            }),
          };
        }
        customerId = createdCustomer.current.id;
      }
      result = await intakeRepairOrder({
        branchId: values.branchId,
        customerId,
        equipmentType: values.deviceType,
        brandName: values.deviceBrand,
        modelName: values.model,
        serialNumber: values.serialNumber || undefined,
        imei: values.imei || undefined,
        accessories: (values.intakeAccessories ?? "")
          .split(",")
          .map((item: string) => item.trim())
          .filter(Boolean),
        // El valor operativo del RPC no describe el estado estético del equipo.
        intakeCondition: values.intakeCondition || undefined,
        intakeNotes: values.checklistUnable
          ? `Checklist de ingreso no realizado: ${values.checklistReason.trim()}`
          : undefined,
        reportedFault: values.reportedFault,
      });
    } catch (error) {
      setError("root.server", {
        message: toUserMessage(error, "No se pudo ingresar la orden. Revisá los datos y reintentá."),
      });
      return;
    }

    const failures: string[] = [];
    const attempt = async (label: string, action: () => Promise<unknown>) => {
      try {
        await action();
      } catch (error) {
        failures.push(
          `${label}: ${toUserMessage(error, "No se pudo guardar. Revisá la orden y reintentá.")}`,
        );
      }
    };
    const credential = values.credential;
    if (credential && credential.kind !== "none") {
      await attempt("Contraseña", () => saveRepairCredentials(result.repair_order_id, credential));
    }
    if (template && !values.checklistUnable) {
      await attempt("Checklist", () =>
        recordRepairIntakeChecklist(
          result.repair_order_id,
          template.id,
          template.definition.map((item) => ({ item_key: item.key, result: values.checklist[item.key] })),
        ),
      );
    }
    if (values.technicianId) {
      await attempt("Técnico", () =>
        assignRepairOrder(result.repair_order_id, values.technicianId, "Asignación al ingreso"),
      );
    }
    if (values.dueAt) {
      await attempt("Fecha prometida", () =>
        setRepairDueDate(
          result.repair_order_id,
          new Date(values.dueAt).toISOString(),
          "Fecha prometida al ingreso",
        ),
      );
    }
    if (photos.length) {
      await attempt("Fotos", async () => {
        const upload = await uploadRepairPhotos(result.repair_order_id, photos);
        if (upload.errors.length)
          throw new Error(upload.errors.map((item) => `${item.file}: ${item.message}`).join("; "));
      });
    }
    setSuccess({
      id: result.repair_order_id,
      orderCode: result.order_code,
      trackingCode: result.public_tracking_code,
      branchId: values.branchId,
      failures,
    });
    onCreated(result.order_code);
  });

  const requestClose = () => {
    if (!isSubmitting) onClose();
  };

  if (success) {
    const copyCode = async (code: string) => {
      try {
        await navigator.clipboard.writeText(code);
        setCopyMessage("Código copiado.");
      } catch {
        setCopyMessage("No se pudo copiar. Seleccioná el código para copiarlo.");
      }
    };

    return (
      <>
        <Modal
          isOpen
          onClose={requestClose}
          title="Orden ingresada"
          maxWidth="720px"
          footer={
            <RepairPrintActions orderId={success.id} primaryReceipt>
              <button type="button" className="btn-secondary" onClick={() => setPaymentOpen(true)}>
                Registrar anticipo
              </button>
              <button type="button" className="btn-ghost" onClick={onClose}>
                Cerrar
              </button>
            </RepairPrintActions>
          }
        >
          <div className="repair-success">
            <CheckCircle2 className="repair-success__icon" size={48} aria-hidden="true" />
            <p className="repair-success__eyebrow">Orden ingresada</p>
            <div className="repair-success__code">
              <div>
                <span>Orden</span>
                <strong>{success.orderCode}</strong>
              </div>
              <button type="button" className="btn-ghost" onClick={() => void copyCode(success.orderCode)}>
                <Clipboard size={16} aria-hidden="true" /> Copiar orden
              </button>
            </div>
            <div className="repair-success__code repair-success__code--tracking">
              <div>
                <span>Código de seguimiento</span>
                <strong>{success.trackingCode}</strong>
              </div>
              <button type="button" className="btn-ghost" onClick={() => void copyCode(success.trackingCode)}>
                <Clipboard size={16} aria-hidden="true" /> Copiar seguimiento
              </button>
            </div>
            <p className="repair-muted" role="status">
              {copyMessage}
            </p>
          </div>
          {success.failures.length > 0 && (
            <div className="repair-warning" role="alert">
              <strong>La orden se creó, pero faltó guardar:</strong>
              <ul>
                {success.failures.map((failure) => (
                  <li key={failure}>{failure}</li>
                ))}
              </ul>
            </div>
          )}
        </Modal>
        <RepairPaymentModal
          isOpen={paymentOpen}
          orderId={success.id}
          branchId={success.branchId}
          onClose={() => setPaymentOpen(false)}
          onRecorded={() => setPaymentOpen(false)}
          defaultReason="Anticipo al ingreso"
        />
      </>
    );
  }

  const setQuickDate = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    date.setHours(19, 0, 0, 0);
    if (days === 0 && date.getTime() <= Date.now()) date.setTime(Date.now() + 2 * 60 * 60 * 1000);
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setValue("dueAt", local, { shouldValidate: true });
  };

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title="Ingreso de Reparación a Taller"
      icon={ClipboardPlus}
      maxWidth="720px"
    >
      <form onSubmit={submit} noValidate>
        <fieldset disabled={isSubmitting} className="repair-intake__fields">
          <section className="repair-section">
            <h3 className="repair-section__title">Cliente</h3>
            <Field label="Sucursal" required error={errors.branchId?.message}>
              {(a11y) => (
                <select {...a11y} {...register("branchId")} className="erp-form-input" required>
                  <option value="">Elegí una sucursal…</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            <button
              type="button"
              className="btn-ghost repair-intake__customer-toggle"
              onClick={() => {
                setValue("isNewCustomer", !isNewCustomer);
                clearErrors(["customerId", "newCustomerName", "newCustomerDni"]);
                clearErrors("root.server");
              }}
            >
              {isNewCustomer ? "Elegir un cliente existente" : "Crear un cliente nuevo"}
            </button>
            {isNewCustomer ? (
              <div className="erp-form-row">
                <Field label="Nombre completo" required error={errors.newCustomerName?.message}>
                  {(a11y) => (
                    <input {...a11y} {...register("newCustomerName")} className="erp-form-input" required />
                  )}
                </Field>
                {canRecordDni && (
                  <Field label="DNI" error={errors.newCustomerDni?.message} hint="Ingresá 7 u 8 dígitos.">
                    {(a11y) => (
                      <input
                        {...a11y}
                        {...register("newCustomerDni")}
                        className="erp-form-input"
                        inputMode="numeric"
                      />
                    )}
                  </Field>
                )}
                <Field label="Teléfono / WhatsApp" error={errors.newCustomerPhone?.message}>
                  {(a11y) => (
                    <input
                      {...a11y}
                      {...register("newCustomerPhone")}
                      className="erp-form-input"
                      type="tel"
                    />
                  )}
                </Field>
              </div>
            ) : (
              <>
                <Field
                  label="Cliente titular"
                  required
                  error={errors.customerId?.message}
                  hint={loadingCustomers ? "Cargando clientes…" : undefined}
                >
                  {(a11y) => (
                    <select {...a11y} {...register("customerId")} className="erp-form-input" required>
                      <option value="">Elegí un cliente…</option>
                      {customers.map((customer) => (
                        <option key={customer.id} value={customer.id}>
                          {customer.display_name}
                          {customer.phone ? ` — ${customer.phone}` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <FormError message={customersError} />
              </>
            )}
          </section>
          <section className="repair-section">
            <h3 className="repair-section__title">Equipo</h3>
            <div className="erp-form-row">
              <Field label="Tipo de equipo" required error={errors.deviceType?.message}>
                {(a11y) => (
                  <select {...a11y} {...register("deviceType")} className="erp-form-input" required>
                    <option value="">Elegí un tipo…</option>
                    {deviceTypes.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Marca" required error={errors.deviceBrand?.message}>
                {(a11y) => (
                  <select {...a11y} {...register("deviceBrand")} className="erp-form-input" required>
                    <option value="">Elegí una marca…</option>
                    {deviceBrands.map((brand) => (
                      <option key={brand} value={brand}>
                        {brand}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Modelo exacto" required error={errors.model?.message}>
                {(a11y) => <input {...a11y} {...register("model")} className="erp-form-input" required />}
              </Field>
            </div>

            <div className="erp-form-row">
              <Field
                label="Número de serie"
                error={errors.serialNumber?.message}
                hint="Podés dejarlo vacío si ingresás el IMEI."
              >
                {(a11y) => <input {...a11y} {...register("serialNumber")} className="erp-form-input" />}
              </Field>
              <Field
                label="IMEI"
                error={errors.imei?.message}
                hint="Podés dejarlo vacío si ingresás el número de serie."
              >
                {(a11y) => (
                  <input
                    {...a11y}
                    {...register("imei", { deps: ["serialNumber"] })}
                    className="erp-form-input"
                    inputMode="numeric"
                  />
                )}
              </Field>
            </div>
            <Field label="Falla declarada por el cliente" required error={errors.reportedFault?.message}>
              {(a11y) => (
                <textarea
                  {...a11y}
                  {...register("reportedFault")}
                  className="erp-form-input"
                  rows={2}
                  required
                />
              )}
            </Field>
            <div className="erp-form-row">
              <Field label="Estado estético de ingreso" error={errors.intakeCondition?.message}>
                {(a11y) => <input {...a11y} {...register("intakeCondition")} className="erp-form-input" />}
              </Field>
              <Field
                label="Accesorios dejados"
                error={errors.intakeAccessories?.message}
                hint="Separá los accesorios con comas."
              >
                {(a11y) => <input {...a11y} {...register("intakeAccessories")} className="erp-form-input" />}
              </Field>
            </div>
          </section>
          <RepairCredentialsField
            value={watch("credential") ?? null}
            onChange={(value) => setValue("credential", value, { shouldValidate: true })}
            error={
              errors.credential
                ? (errors.credential.message ?? "Revisá la contraseña del equipo.")
                : undefined
            }
          />
          <IntakeChecklist
            template={template}
            loading={templateLoading}
            error={templateError}
            results={watch("checklist")}
            onChange={(value) => setValue("checklist", value)}
            unable={watch("checklistUnable")}
            onUnable={(value) => setValue("checklistUnable", value)}
            reason={watch("checklistReason")}
            onReason={(value) => setValue("checklistReason", value, { shouldValidate: true })}
            validation={errors.checklistReason?.message}
          />
          <RepairPhotosField files={photos} onChange={setPhotos} />
          <section className="repair-section">
            <h3 className="repair-section__title">Asignación y entrega</h3>
            <div className="repair-intake__assignment">
              <div>
                <Field label="Técnico asignado" error={errors.technicianId?.message}>
                  {(a11y) => (
                    <select {...a11y} {...register("technicianId")} className="erp-form-input">
                      <option value="">Sin asignar</option>
                      {technicians.map((technician) => (
                        <option key={technician.id} value={technician.id}>
                          {technician.display_name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <FormError message={technicianError} />
              </div>
              <div>
                <Field label="Fecha prometida de entrega" error={errors.dueAt?.message}>
                  {(a11y) => (
                    <input
                      {...a11y}
                      {...register("dueAt")}
                      className="erp-form-input"
                      type="datetime-local"
                    />
                  )}
                </Field>
                <div className="repair-intake__shortcuts">
                  <button type="button" className="btn-ghost" onClick={() => setQuickDate(0)}>
                    {new Date().getHours() >= 19 ? "En 2 horas" : "Hoy 19 h"}
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => setQuickDate(1)}>
                    Mañana
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => setQuickDate(3)}>
                    En 3 días
                  </button>
                </div>
              </div>
            </div>
          </section>

          <FormError message={errors.root?.server?.message ?? null} />
          <div className="erp-modal-footer">
            <button type="button" className="btn-secondary" onClick={requestClose}>
              Cancelar
            </button>
            <button type="submit" className="btn-primary" disabled={isSubmitting}>
              {isSubmitting ? (
                <Loader2 aria-hidden="true" className="animate-spin" size={16} />
              ) : (
                <Check aria-hidden="true" size={16} />
              )}
              {isSubmitting ? "Ingresando la orden…" : "Ingresar al taller"}
            </button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
