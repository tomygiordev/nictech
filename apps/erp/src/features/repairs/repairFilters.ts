import { z } from "zod";
import { labelOf, REPAIR_STATUS_LABELS } from "../../lib/labels";
import type { RepairOrderOverview } from "./api";

export const UNASSIGNED_TECHNICIAN_FILTER = "__unassigned__";

export const repairFiltersSchema = z
  .object({
    technician: z.string(),
    from: z.union([z.literal(""), z.string().date()]),
    to: z.union([z.literal(""), z.string().date()]),
    equipment: z.string(),
    status: z.string(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "La fecha desde debe ser anterior o igual a la fecha hasta.",
    path: ["to"],
  });

export type RepairFilters = z.infer<typeof repairFiltersSchema>;

export const emptyRepairFilters: RepairFilters = {
  technician: "",
  from: "",
  to: "",
  equipment: "",
  status: "",
};

export function effectiveRepairStatusCode(repair: RepairOrderOverview): string {
  return repair.delivery_id ? "delivered" : repair.status_code;
}

export function repairStatusOptionLabel(
  statusCode: string,
  statusName?: string | null,
): string {
  const byCode = labelOf(REPAIR_STATUS_LABELS, statusCode, "");
  if (byCode) return byCode;
  if (statusName) {
    const byName = labelOf(REPAIR_STATUS_LABELS, statusName, "");
    if (byName) return byName;
    return statusName;
  }
  return statusCode;
}

export function countActiveRepairFilters(filters: RepairFilters): number {
  let count = 0;
  if (filters.technician) count += 1;
  if (filters.from || filters.to) count += 1;
  if (filters.equipment) count += 1;
  if (filters.status) count += 1;
  return count;
}

function toLocalIsoDate(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function matchesRepairFilters(
  repair: RepairOrderOverview,
  filters: RepairFilters,
): boolean {
  if (filters.technician) {
    if (filters.technician === UNASSIGNED_TECHNICIAN_FILTER) {
      if (repair.assigned_profile_id) return false;
    } else if (repair.assigned_profile_id !== filters.technician) {
      return false;
    }
  }

  if (filters.from || filters.to) {
    const localDate = toLocalIsoDate(repair.opened_at);
    if (!localDate) return false;
    if (filters.from && localDate < filters.from) return false;
    if (filters.to && localDate > filters.to) return false;
  }

  if (filters.equipment && repair.equipment_type !== filters.equipment) {
    return false;
  }

  if (filters.status && effectiveRepairStatusCode(repair) !== filters.status) {
    return false;
  }

  return true;
}
