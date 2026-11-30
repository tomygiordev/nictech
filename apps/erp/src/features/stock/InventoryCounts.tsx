import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { Boxes, ClipboardCheck, History, Package, Search, SlidersHorizontal } from "lucide-react";
import {
  ConfirmDialog,
  KpiCard,
  StatePanel,
  WorkspaceHeader,
} from "../../components/erp/WorkspaceUi";
import { formatDateTime } from "../../lib/formatters";
import { supabase } from "../../lib/supabase";
import { toUserMessage } from "../../lib/errors";
import { ProductSearchInput } from "./ProductSearchInput";
import { pickDefaultCountLocation } from "./countLocation";
import type { DbStockCountCatalogItem, DbStockDoc, DbStockRow } from "./StockWorkspace";
import "./InventoryCounts.css";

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
  allows_sale?: boolean;
}

const MAX_TABLE_ROWS = 200;

interface Props {
  rows: DbStockRow[];
  history?: DbStockDoc[];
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
  history = [],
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
  const [tableSearch, setTableSearch] = useState("");
  const [showZero, setShowZero] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [localError, setLocalError] = useState("");
  const [operationKey, setOperationKey] = useState(createCountOperationKey);

  const rotateOperationKey = () => setOperationKey(createCountOperationKey());

  const defaultLocationId = useMemo(
    () => pickDefaultCountLocation(locations, rows)?.id ?? "",
    [locations, rows],
  );
  const activeLocationId =
    locationId && locations.some((loc) => loc.id === locationId)
      ? locationId
      : defaultLocationId;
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

  const stockedRows = useMemo(
    () => countableRows.filter((item) => Number(item.quantity_on_hand) > 0),
    [countableRows],
  );
  const unitsInLocation = stockedRows.reduce((sum, item) => sum + Number(item.quantity_on_hand), 0);
  const tableRows = useMemo(() => {
    const term = tableSearch.trim().toLowerCase();
    return (showZero ? countableRows : stockedRows).filter(
      (item) =>
        !term
        || [item.products?.internal_name, item.products?.internal_code, item.product_variants?.name]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term),
    );
  }, [countableRows, showZero, stockedRows, tableSearch]);
  const countHistory = useMemo(
    () => history.filter((doc) => doc.kind === "physical_count"),
    [history],
  );
  const adjustedLines = countHistory.reduce(
    (sum, doc) => sum + (doc.stock_document_lines?.length ?? 0),
    0,
  );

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

  const resetSelection = () => {
    setSelected("");
    setQuantity("");
    setCost("");
    setLocalError("");
    rotateOperationKey();
  };

  const emptyMessage = (() => {
    if (locations.length === 0) {
      return "No hay ubicaciones activas disponibles para registrar conteos físicos.";
    }
    if (catalogItems.length === 0) {
      return "No hay artículos activos en el catálogo para realizar conteos.";
    }
    if (typeId && countableRows.length === 0) {
      return "No hay artículos activos para el tipo seleccionado.";
    }
    if (tableSearch.trim()) return "Ningún artículo coincide con la búsqueda.";
    return "Esta ubicación no tiene artículos con stock; elegí otra ubicación.";
  })();
  const canRevealZero =
    !showZero && countableRows.length > 0 && !tableSearch.trim() && locations.length > 0;

  return (
    <>
      <WorkspaceHeader
        title="Inventario y conteos"
        description="Contá físicamente una ubicación, compará contra el sistema y ajustá las diferencias con trazabilidad."
        badge={activeLocation?.name ?? "Sin ubicación"}
        badgeTone="neutral"
      />

      <div className="kpi-grid">
        <KpiCard
          icon={Package}
          iconVariant="green"
          label="Artículos en la ubicación"
          value={stockedRows.length}
          sublabel={`De ${countableRows.length} en el catálogo`}
        />
        <KpiCard
          icon={Boxes}
          iconVariant="navy"
          label="Unidades en sistema"
          value={unitsInLocation}
          sublabel={activeLocation?.name ?? "Sin ubicación"}
        />
        <KpiCard
          icon={ClipboardCheck}
          iconVariant="steel"
          label="Conteos recientes"
          value={countHistory.length}
          sublabel="Registrados en los últimos movimientos"
        />
        <KpiCard
          icon={SlidersHorizontal}
          iconVariant="amber"
          label="Diferencias ajustadas"
          value={adjustedLines}
          sublabel="Artículos corregidos en esos conteos"
        />
      </div>

      <section className="flow-card">
        <div className="flow-card__header">
          <div>
            <h2 className="flow-card__title">Nuevo conteo</h2>
            <p className="flow-card__subtitle">
              Elegí la ubicación, seleccioná el artículo e ingresá la cantidad contada.
            </p>
          </div>
        </div>

        <div className="count-toolbar">
          <div className="count-toolbar__field">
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
                resetSelection();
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
          <div className="count-toolbar__field">
            <label className="erp-form-label" htmlFor="count-type">
              Filtrar por tipo
            </label>
            <select
              id="count-type"
              className="erp-form-input"
              value={typeId}
              onChange={(event) => {
                setTypeId(event.target.value);
                resetSelection();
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
          <div className="flow-search-pill">
            <Search size={15} aria-hidden="true" />
            <input
              type="text"
              aria-label="Buscar en la lista"
              placeholder="Buscar en la lista…"
              value={tableSearch}
              onChange={(event) => setTableSearch(event.target.value)}
            />
          </div>
          <label className="filter-check">
            <input
              type="checkbox"
              checked={showZero}
              onChange={(event) => setShowZero(event.target.checked)}
            />
            Incluir artículos sin stock
          </label>
        </div>

        {tableRows.length === 0 ? (
          <StatePanel
            type="empty"
            title="No hay artículos para contar"
            message={emptyMessage}
            action={
              canRevealZero ? (
                <button type="button" className="pag-btn" onClick={() => setShowZero(true)}>
                  Mostrar artículos sin stock
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="count-table-scroll">
              <table className="flow-table flow-table--dense">
                <thead>
                  <tr>
                    <th>Artículo</th>
                    <th>Variante</th>
                    <th className="num">Sistema</th>
                    <th className="num">Contado</th>
                    <th className="num">Diferencia</th>
                  </tr>
                </thead>
                <tbody>
                  {tableRows.slice(0, MAX_TABLE_ROWS).map((item) => {
                    const isSelected = item.id === selected;
                    const showCount = isSelected && !isSerialized && parsed.success;
                    return (
                      <tr
                        key={item.id}
                        className={`count-row${isSelected ? " is-selected" : ""}`}
                        aria-selected={isSelected}
                        onClick={() => {
                          if (isSelected) return;
                          setSelected(item.id);
                          setQuantity("");
                          setCost("");
                          setLocalError("");
                          rotateOperationKey();
                        }}
                      >
                        <td>
                          <strong>{item.products?.internal_name}</strong>
                          <span
                            className="type-badge blue catalog-code inventory-count-code"
                            title={item.products?.internal_code ?? undefined}
                          >
                            {item.products?.internal_code}
                          </span>
                        </td>
                        <td>{item.product_variants?.name ?? "Única"}</td>
                        <td className="num">
                          <strong>{item.quantity_on_hand} u.</strong>
                        </td>
                        <td className="num">{showCount ? `${quantity} u.` : "—"}</td>
                        <td className="num">
                          {showCount && difference !== null ? (
                            <strong
                              className={
                                difference > 0
                                  ? "count-diff--up"
                                  : difference < 0
                                    ? "count-diff--down"
                                    : undefined
                              }
                            >
                              {difference > 0 ? `+${difference}` : difference}
                            </strong>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {tableRows.length > MAX_TABLE_ROWS && (
              <p className="count-table-note">
                Mostrando {MAX_TABLE_ROWS} de {tableRows.length} artículos; usá la búsqueda para acotar.
              </p>
            )}
          </>
        )}

        <div className="count-form">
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

          {isSerialized && (
            <p
              role="alert"
              className="count-form__summary"
              style={{ color: "var(--rose-text, var(--rose-accent))" }}
            >
              Este producto se cuenta por unidad (IMEI/serie).
            </p>
          )}

          {row && !isSerialized && (
            <p className="count-form__summary">
              Stock registrado: {row.quantity_on_hand}
              {difference !== null ? ` · Diferencia: ${difference}` : ""}
            </p>
          )}

          {localError && (
            <p
              role="alert"
              className="count-form__summary"
              style={{ color: "var(--rose-text, var(--rose-accent))" }}
            >
              {localError}
            </p>
          )}

          <div className="count-form__actions">
            <button
              type="button"
              className="btn-primary"
              disabled={!canAdjust || !row || isSerialized || difference === null || difference === 0}
              onClick={() => setConfirming(true)}
            >
              Confirmar ajuste
            </button>
          </div>
        </div>
      </section>

      <section className="flow-card">
        <div className="flow-card__header">
          <div>
            <h2 className="flow-card__title">Historial de conteos</h2>
            <p className="flow-card__subtitle">Conteos físicos registrados recientemente.</p>
          </div>
        </div>
        {countHistory.length === 0 ? (
          <StatePanel
            type="empty"
            title="Todavía no hay conteos registrados"
            message="Cuando apliques un ajuste por conteo físico, va a aparecer acá."
          />
        ) : (
          <div className="flow-table-wrapper">
            <table className="flow-table">
              <thead>
                <tr>
                  <th>Fecha / Hora</th>
                  <th>Motivo</th>
                  <th>Artículos contados</th>
                </tr>
              </thead>
              <tbody>
                {countHistory.map((doc) => (
                  <tr key={doc.id}>
                    <td className="nowrap">
                      <History size={13} aria-hidden="true" /> {formatDateTime(doc.created_at)}
                    </td>
                    <td>
                      <strong>{doc.reason}</strong>
                    </td>
                    <td>
                      {(doc.stock_document_lines ?? []).map((line) => (
                        <span key={line.id} style={{ display: "block", fontSize: "12px" }}>
                          • {line.products?.internal_name ?? "Artículo"}
                          {line.product_variants?.name ? ` (${line.product_variants.name})` : ""}:{" "}
                          <strong>{line.quantity} u.</strong>
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
    </>
  );
}
