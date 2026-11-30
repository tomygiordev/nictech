import type { DbStockRow } from "./StockWorkspace";

export interface CountLocationCandidate {
  id: string;
  name: string;
  allows_sale?: boolean;
}

/** Ubicaciones auxiliares (cuarentena, canjes, garantías, tránsito, reservas) nunca son la ubicación por defecto. */
const AUXILIARY_NAME = /cuarentena|canje|garant[ií]a|tr[aá]nsito|reserva/i;

/**
 * Elige la ubicación principal para contar: primero las que no son auxiliares,
 * luego las que tienen stock, luego las que permiten venta, y por último la de más unidades.
 */
export function pickDefaultCountLocation<T extends CountLocationCandidate>(
  locations: readonly T[],
  rows: readonly DbStockRow[],
): T | null {
  if (locations.length === 0) return null;
  const units = new Map<string, number>();
  for (const row of rows) {
    units.set(row.location_id, (units.get(row.location_id) ?? 0) + Number(row.quantity_on_hand));
  }
  const rank = (location: T): [number, number, number, number] => {
    const onHand = units.get(location.id) ?? 0;
    return [
      AUXILIARY_NAME.test(location.name) ? 1 : 0,
      onHand > 0 ? 0 : 1,
      location.allows_sale ? 0 : 1,
      -onHand,
    ];
  };
  const sorted = [...locations].sort((left, right) => {
    const a = rank(left);
    const b = rank(right);
    for (let index = 0; index < a.length; index += 1) {
      if (a[index] !== b[index]) return a[index] - b[index];
    }
    return left.name.localeCompare(right.name, "es");
  });
  return sorted[0] ?? null;
}
