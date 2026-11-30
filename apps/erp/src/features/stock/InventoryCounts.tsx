import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { ConfirmDialog, StatePanel } from "../../components/erp/WorkspaceUi";
import { supabase } from "../../lib/supabase";
import { toUserMessage } from "../../lib/errors";
import { ProductSearchInput } from "./ProductSearchInput";
import type { DbStockCountCatalogItem, DbStockRow } from "./StockWorkspace";

const countSchema = z.object({
  quantity: z
    .string()
    .regex(/^\d+$/, "Ingresá una cantidad entera mayor o igual a cero.")
    .refine((value) => Number.isSafeInteger(Number(value)), "La cantidad supera el límite permitido."),
  unitCost: z.string(),
});

export interface CountLocationOption {
  id: string;
  branch_id: string;
  code: string;
  name: string;
}

interface Props {
  rows: DbStockRow[];
  catalogItems: DbStockCountCatalogItem[];
  locations: CountLocationOption[];
  canAdjust: boolean;
  onRefresh: () => Promise<void>;
  onFeedback: (feedback: { type: "success" | "error"; message: string } | null) => void;
}

const itemKey = (productId: string, variantId: string | null) =>
  `${productId}:${variantId ?? "base"}`;

const createCountOperationKey = () => `stock-count-${crypto.randomUUID()}`;

export function InventoryCounts({
  rows,
  catalogItems,
  locations,
  canAdjust,
  onRefresh,
  onFeedback,
}: Props) {
  const [typeId, setTypeId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [selected, setSelected] = useState("");
  const [quantity, setQuantity] = useState("");
  const [cost, setCost] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [localError, setLocalError] = useState("");
  const [operationKey, setOperationKey] = useState(createCountOperationKey);

  const rotateOperationKey = () => setOperationKey(createCountOperationKey());

  const activeLocationId =
    locationId && locations.some((loc) => loc.id === locationId)
      ? locationId
      : (locations[0]?.id ?? "");
  const activeLocation = locations.find((loc) => loc.id === activeLocationId) ?? null;
  const previousLocationRef = useRef(activeLocationId);

  useEffect(() => {
    if (previousLocationRef.current !== activeLocationId) {
      previousLocationRef.current = activeLocationId;
      setOperationKey(createCountOperationKey());
    }
  }, [activeLocationId]);

  const types = useMemo(
    () =>
      Array.from(
        new Map(
          catalogItems
            .filter((item) => item.product_type_id && item.product_type_name)
            .map((item) => [item.product_type_id, item.product_type_name] as const),
        ).entries(),
      ),
    [catalogItems],
  );

  const countableRows = useMemo<DbStockRow[]>(() => {
    if (!activeLocation) return [];
    const balanceByKey = new Map<string, DbStockRow>();
    for (const balance of rows) {
      if (balance.location_id === activeLocation.id) {
        balanceByKey.set(itemKey(balance.product_id, balance.variant_id), balance);
      }
    }
    return catalogItems
      .filter((item) => !typeId || item.product_type_id === typeId)
      .map((item) => {
        const key = itemKey(item.product_id, item.variant_id);
        const existing = balanceByKey.get(key);
        return {
          id: key,
          product_id: item.product_id,
          variant_id: item.variant_id,
          location_id: activeLocation.id,
          quantity_on_hand: existing ? Number(existing.quantity_on_hand) : 0,
          quantity_reserved: existing ? Number(existing.quantity_reserved) : 0,
          updated_at: existing?.updated_at ?? "",
          products: {
            internal_code: item.internal_code,
            internal_name: item.internal_name,
            item_kind: "product",
            inventory_tracking: item.inventory_tracking,
            supplier_code: item.supplier_code,
            secondary_code: item.secondary_code,
            product_type_id: item.product_type_id,
            product_types: item.product_type_name ? { name: item.product_type_name } : null,
          },
          product_variants: item.variant_id
            ? { name: item.variant_name ?? "", code: item.variant_code ?? "" }
            : null,
          locations: {
            name: activeLocation.name,
            code: activeLocation.code,
            branch_id: activeLocation.branch_id,
          },
          product_identifiers: item.barcodes.map((value) => ({ kind: "barcode", value })),
        };
      });
  }, [activeLocation, catalogItems, rows, typeId]);

  const row = countableRows.find((item) => item.id === selected);
  const tracking = row?.products?.inventory_tracking;
  const isSerialized = tracking === "serial" || tracking === "imei";
  const parsed = countSchema.safeParse({ quantity, unitCost: cost });
  const difference =
    row && !isSerialized && parsed.success
      ? Number(parsed.data.quantity) - Number(row.quantity_on_hand)
      : null;

  const confirm = async () => {
    if (!row || isSerialized || difference === null || difference === 0 || pending || !canAdjust) {
      return;
    }
    if (difference > 0 && (!Number.isFinite(Number(cost)) || Number(cost) <= 0)) {
      setLocalError("Ingresá un costo unitario mayor a cero para el ingreso.");
      setConfirming(false);
      return;
    }
    const branch = row.locations?.branch_id;
    if (!branch) {
      setLocalError("La ubicación no tiene sucursal.");
      setConfirming(false);
      return;
    }
    setPending(true);
    setLocalError("");
    try {
      const result = await supabase.rpc("post_physical_count", {
        p_product_id: row.product_id,
        p_variant_id: row.variant_id,
        p_location_id: row.location_id,
        p_expected: Number(row.quantity_on_hand),
        p_counted: Number(quantity),
        p_unit_cost: difference > 0 ? Number(cost) : 0,
        p_operation_key: operationKey,
      });
      if (result.error) throw result.error;
      const productName = row.products?.internal_name ?? "Producto";
      const variantLabel = row.product_variants?.name ? ` (${row.product_variants.name})` : "";
      onFeedback({
        type: "success",
        message: `Conteo aplicado para ${productName}${variantLabel}: ${row.quantity_on_hand} → ${quantity}.`,
      });
      setSelected("");
      setQuantity("");
      setCost("");
      rotateOperationKey();
      await onRefresh();
    } catch (error) {
      const text = toUserMessage(error, "No se pudo registrar el conteo.");
      setLocalError(text);
      onFeedback({ type: "error", message: text });
    } finally {
      setPending(false);
      setConfirming(false);
    }
  };

  return (
    <section className="flow-card">
      <h2>Inventario y conteos</h2>
      <div className="erp-form-row">
        <div className="erp-form-group">
          <label className="erp-form-label" htmlFor="count-location">
            Ubicación a contar
          </label>
          <select
            id="count-location"
            className="erp-form-input"
            value={activeLocationId}
            disabled={locations.length === 0}
            onChange={(event) => {
              setLocationId(event.target.value);
              setSelected("");
              setQuantity("");
              setCost("");
              setLocalError("");
              rotateOperationKey();
            }}
          >
            {locations.length === 0 && <option value="">Sin ubicaciones activas</option>}
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name}
              </option>
            ))}
          </select>
        </div>
        <div className="erp-form-group">
          <label className="erp-form-label" htmlFor="count-type">
            Filtrar por tipo
          </label>
          <select
            id="count-type"
            className="erp-form-input"
            value={typeId}
            onChange={(event) => {
              setTypeId(event.target.value);
              setSelected("");
              setQuantity("");
              setCost("");
              setLocalError("");
              rotateOperationKey();
            }}
          >
            <option value="">Todos los tipos</option>
            {types.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {countableRows.length === 0 ? (
        <StatePanel
          type="empty"
          title="No hay artículos para contar"
          message={
            locations.length === 0
              ? "No hay ubicaciones activas disponibles para registrar conteos físicos."
              : typeId
                ? "No hay artículos activos para el tipo seleccionado."
                : "No hay artículos activos en el catálogo para realizar conteos."
          }
        />
      ) : (
        <ul>
          {countableRows.map((item) => (
            <li key={item.id}>
              {item.products?.internal_name} · {item.product_variants?.name ?? "Única"} ·{" "}
              {item.locations?.name}: {item.quantity_on_hand} u.
            </li>
          ))}
        </ul>
      )}

      <ProductSearchInput
        id="count-product"
        label="Producto a contar"
        rows={countableRows}
        value={selected}
        onChange={(id) => {
          setSelected(id);
          setQuantity("");
          setCost("");
          setLocalError("");
          rotateOperationKey();
        }}
      />

      {isSerialized && (
        <p role="alert" style={{ color: "var(--rose-text, var(--rose-accent))" }}>
          Este producto se cuenta por unidad (IMEI/serie).
        </p>
      )}

      <div className="erp-form-group">
        <label className="erp-form-label" htmlFor="count-quantity">
          Cantidad contada
        </label>
        <input
          id="count-quantity"
          className="erp-form-input"
          inputMode="numeric"
          value={quantity}
          disabled={!row || isSerialized}
          onChange={(event) => {
            setQuantity(event.target.value);
            rotateOperationKey();
          }}
        />
      </div>

      {row && !isSerialized && (
        <p>
          Stock registrado: {row.quantity_on_hand}
          {difference !== null ? ` · Diferencia: ${difference}` : ""}
        </p>
      )}

      {!isSerialized && difference !== null && difference > 0 && (
        <div className="erp-form-group">
          <label className="erp-form-label" htmlFor="count-cost">
            Costo unitario del ingreso
          </label>
          <input
            id="count-cost"
            className="erp-form-input"
            inputMode="decimal"
            value={cost}
            onChange={(event) => {
              setCost(event.target.value);
              rotateOperationKey();
            }}
          />
        </div>
      )}

      {localError && <p role="alert">{localError}</p>}

      <button
        type="button"
        className="btn-primary"
        disabled={!canAdjust || !row || isSerialized || difference === null || difference === 0}
        onClick={() => setConfirming(true)}
      >
        Confirmar ajuste
      </button>

      <ConfirmDialog
        isOpen={confirming}
        title="Confirmar conteo"
        variant="warning"
        confirmLabel="Aplicar ajuste"
        message={
          `${row?.products?.internal_name ?? "Producto"}: `
          + `${row?.quantity_on_hand ?? 0} → ${quantity} (diferencia ${difference}).`
        }
        onCancel={() => setConfirming(false)}
        onConfirm={() => void confirm()}
        isPending={pending}
      />
    </section>
  );
}
