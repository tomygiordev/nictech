import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { SlidersHorizontal } from "lucide-react";
import type { RepairOrderOverview } from "./api";
import {
  countActiveRepairFilters,
  effectiveRepairStatusCode,
  emptyRepairFilters,
  repairFiltersSchema,
  repairStatusOptionLabel,
  UNASSIGNED_TECHNICIAN_FILTER,
  type RepairFilters,
} from "./repairFilters";

interface RepairFiltersPanelProps {
  repairs: RepairOrderOverview[];
  onApply: (value: RepairFilters) => void;
}

export function RepairFiltersPanel({ repairs, onApply }: RepairFiltersPanelProps) {
  const [applied, setApplied] = useState<RepairFilters>(emptyRepairFilters);
  const form = useForm<RepairFilters>({
    resolver: zodResolver(repairFiltersSchema),
    defaultValues: emptyRepairFilters,
  });

  const technicians = useMemo(() => {
    const map = new Map<string, string>();
    for (const repair of repairs) {
      if (!repair.assigned_profile_id) continue;
      map.set(repair.assigned_profile_id, repair.assigned_name || "Técnico sin nombre");
    }
    return Array.from(map.entries()).sort(([, left], [, right]) =>
      left.localeCompare(right, "es"),
    );
  }, [repairs]);

  const equipmentTypes = useMemo(() => {
    const set = new Set<string>();
    for (const repair of repairs) {
      if (repair.equipment_type) set.add(repair.equipment_type);
    }
    return Array.from(set).sort((left, right) => left.localeCompare(right, "es"));
  }, [repairs]);

  const statuses = useMemo(() => {
    const map = new Map<string, string>();
    for (const repair of repairs) {
      const code = effectiveRepairStatusCode(repair);
      if (!map.has(code)) {
        map.set(code, repairStatusOptionLabel(code, repair.status_name));
      }
    }
    return Array.from(map.entries());
  }, [repairs]);

  const activeCount = countActiveRepairFilters(applied);
  const dateRangeError = form.formState.errors.to?.message;

  const submit = form.handleSubmit((values) => {
    setApplied(values);
    onApply(values);
  });

  const clear = () => {
    form.reset(emptyRepairFilters);
    setApplied(emptyRepairFilters);
    onApply(emptyRepairFilters);
  };

  return (
    <details className="repair-filters">
      <summary className="repair-filters__summary">
        <SlidersHorizontal size={15} aria-hidden="true" />
        <span>Filtros avanzados</span>
        {activeCount > 0 && (
          <span className="status-pill status-pill--navy">
            {activeCount} {activeCount === 1 ? "activo" : "activos"}
          </span>
        )}
      </summary>

      <form
        className="repair-filters__form"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <div className="repair-filters__grid">
          <div className="erp-form-group">
            <label htmlFor="repair-filter-technician" className="erp-form-label">
              Técnico
            </label>
            <select
              id="repair-filter-technician"
              className="erp-form-select"
              {...form.register("technician")}
            >
              <option value="">Todos</option>
              <option value={UNASSIGNED_TECHNICIAN_FILTER}>Sin asignar</option>
              {technicians.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="erp-form-group">
            <label htmlFor="repair-filter-from" className="erp-form-label">
              Ingreso desde
            </label>
            <input
              id="repair-filter-from"
              type="date"
              className="erp-form-input"
              {...form.register("from")}
            />
          </div>

          <div className="erp-form-group">
            <label htmlFor="repair-filter-to" className="erp-form-label">
              Ingreso hasta
            </label>
            <input
              id="repair-filter-to"
              type="date"
              className="erp-form-input"
              {...form.register("to")}
            />
          </div>

          <div className="erp-form-group">
            <label htmlFor="repair-filter-equipment" className="erp-form-label">
              Tipo de equipo
            </label>
            <select
              id="repair-filter-equipment"
              className="erp-form-select"
              {...form.register("equipment")}
            >
              <option value="">Todos</option>
              {equipmentTypes.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>

          <div className="erp-form-group">
            <label htmlFor="repair-filter-status" className="erp-form-label">
              Estado
            </label>
            <select
              id="repair-filter-status"
              className="erp-form-select"
              {...form.register("status")}
            >
              <option value="">Todos</option>
              {statuses.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="repair-filters__actions">
          {dateRangeError && (
            <p role="alert" className="repair-filters__error">
              {dateRangeError}
            </p>
          )}
          <div className="repair-filters__buttons">
            <button className="btn-secondary" type="button" onClick={clear}>
              Limpiar
            </button>
            <button className="btn-primary" type="submit">
              Aplicar
            </button>
          </div>
        </div>
      </form>
    </details>
  );
}
