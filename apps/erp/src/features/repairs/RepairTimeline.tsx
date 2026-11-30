import { useEffect, useState } from "react";
import { FormError } from "../../components/erp/FormFeedback";
import { toUserMessage } from "../../lib/errors";
import { formatDateTime, formatCurrency } from "../../lib/formatters";
import { labelOf, REPAIR_STATUS_LABELS } from "../../lib/labels";
import {
  listAssignableTechnicians,
  listRepairAssignmentEvents,
  listRepairDueDateEvents,
  type RepairStateEvent,
  type RepairNote,
  type RepairPaymentRecord,
  type ConsumedPartRecord,
} from "./api";

type EventKind = "state" | "note" | "assignment" | "due" | "payment" | "part";
type Entry = {
  id: string;
  date: string;
  text: string;
  kind: EventKind;
  title?: string;
  actor?: string | null;
};
type Props = {
  orderId: string;
  states: RepairStateEvent[];
  notes: RepairNote[];
  payments: RepairPaymentRecord[];
  parts: ConsumedPartRecord[];
};

function relativeDate(value: string): string {
  const difference = Math.round((new Date(value).getTime() - Date.now()) / 60000);
  const formatter = new Intl.RelativeTimeFormat("es-AR", { numeric: "auto" });
  if (Math.abs(difference) < 60) return formatter.format(difference, "minute");
  const hours = Math.round(difference / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(hours / 24), "day");
}

export function RepairTimeline({ orderId, states, notes, payments, parts }: Props) {
  const [extra, setExtra] = useState<Entry[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.all([
      listRepairAssignmentEvents(orderId),
      listRepairDueDateEvents(orderId),
      listAssignableTechnicians().catch(() => []),
    ])
      .then(([assignments, dates, people]) => {
        if (!active) return;
        const namesById = Object.fromEntries(people.map((person) => [person.id, person.display_name]));
        setNames(namesById);
        setExtra([
          ...assignments.map((event): Entry => {
            const assignee = event.assigned_profile_id
              ? namesById[event.assigned_profile_id] || event.assigned_profile_id
              : "sin asignar";
            return {
              id: `assignment-${event.id}`,
              kind: "assignment",
              date: event.occurred_at,
              text: `Asignación: ${assignee}. ${event.reason}`,
              actor: event.actor_id,
            };
          }),
          ...dates.map(
            (event): Entry => ({
              id: `due-${event.id}`,
              kind: "due",
              date: event.occurred_at,
              text: `Fecha prometida: ${event.due_at ? formatDateTime(event.due_at) : "quitada"}. ${event.reason}`,
              actor: event.actor_id,
            }),
          ),
        ]);
      })
      .catch((cause) => {
        if (active) setError(toUserMessage(cause, "No se pudieron cargar los cambios de taller."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [orderId]);

  const entries: Entry[] = [
    ...extra,
    ...states.map(
      (item): Entry => ({
        id: `state-${item.id}`,
        kind: "state",
        date: item.occurred_at,
        title: labelOf(REPAIR_STATUS_LABELS, item.status_code, item.status_name),
        text: item.public_message,
        actor: item.actor_id,
      }),
    ),
    ...notes.map(
      (item): Entry => ({
        id: `note-${item.id}`,
        kind: "note",
        date: item.created_at,
        text: item.content,
        actor: item.created_by,
      }),
    ),
    ...payments.map(
      (item): Entry => ({
        id: `payment-${item.id}`,
        kind: "payment",
        date: item.occurred_at,
        text: `${formatCurrency(item.amount, item.currency_code)}${item.installment_count > 1 ? ` · ${item.installment_count} cuotas · recargo ${formatCurrency(item.surcharge_amount, item.currency_code)}` : ""}. ${item.reason}`,
      }),
    ),
    ...parts.map(
      (item): Entry => ({
        id: `part-${item.id}`,
        kind: "part",
        date: item.occurred_at,
        text: item.action,
      }),
    ),
  ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

  const labels: Record<EventKind, string> = {
    state: "Estado",
    note: "Nota",
    assignment: "Asignación",
    due: "Fecha",
    payment: "Cobro",
    part: "Repuesto",
  };
  return (
    <section className="flow-card repair-detail-card" aria-label="Historial de la orden">
      <FormError message={error} />
      {loading && <p className="repair-muted">Cargando historial…</p>}
      {!loading && !entries.length && <p className="repair-muted">Sin eventos registrados.</p>}
      <ol className="repair-timeline">
        {entries.map((entry) => (
          <li key={entry.id} className={`repair-timeline__item repair-timeline__item--${entry.kind}`}>
            <div className="repair-timeline__heading">
              <strong>{entry.title || labels[entry.kind]}</strong>
              <time dateTime={entry.date} title={formatDateTime(entry.date)}>
                {relativeDate(entry.date)}
              </time>
            </div>
            {entry.text && <p>{entry.text}</p>}
            {entry.actor && <small>Autor: {names[entry.actor] || entry.actor}</small>}
          </li>
        ))}
      </ol>
    </section>
  );
}
