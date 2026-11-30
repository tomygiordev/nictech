import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useErpAuth } from "../../auth/ErpAuthContext";
import { CatalogTypesManagement } from "../catalog/CatalogTypesManagement";
import { importColumns, importKindSchema, parseImportCsv, setupImportKey } from "./importCsv";
import type { ImportKind, ImportMasters, PreviewRow } from "./importCsv";
import { importSetupRow, listImportMasters } from "./setupImportApi";

type Outcome = { line: number; status: "Importada" | "Ya existía" | "Error"; detail?: string };
const errorText = (cause: unknown, fallback: string) => (
  cause instanceof Error ? cause.message : fallback
);

export function SetupImportStep({ onBusyChange }: { onBusyChange: (busy: boolean) => void }) {
  const { organizationId, hasPermission } = useErpAuth();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<ImportKind>("clientes");
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [masters, setMasters] = useState<ImportMasters>();
  const [managementOpen, setManagementOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const canUseStep = Boolean(organizationId && hasPermission("system.manage"));
  const canImport = canUseStep && hasPermission(kind === "clientes" ? "customers.manage" : "catalog.manage");
  const updateBusy = (value: boolean) => { setBusy(value); onBusyChange(value); };
  const outcomesByLine = new Map(outcomes.map((outcome) => [outcome.line, outcome]));
  const pending = rows.filter(({ errors, line, payload }) => {
    const status = outcomesByLine.get(line)?.status;
    return !errors.length && payload !== undefined && (!status || status === "Error");
  });

  const preview = async (nextFile: File | null, preserveOutcomes = false) => {
    if (!organizationId || !canImport) return;
    setFile(nextFile);
    setRows([]);
    setError("");
    if (!preserveOutcomes) setOutcomes([]);
    if (!nextFile) return;
    if (nextFile.size > 5 * 1024 * 1024) {
      setError("El CSV debe pesar hasta 5 MB. Dividilo en archivos más chicos.");
      return;
    }
    updateBusy(true);
    try {
      const [source, currentMasters] = await Promise.all([
        nextFile.text(),
        kind === "productos" ? listImportMasters(organizationId) : undefined,
      ]);
      setMasters(currentMasters);
      const parsed = parseImportCsv(source, kind, currentMasters);
      if (parsed.length > 5000) throw new Error("Usá archivos de hasta 5000 filas.");
      if (kind === "clientes" && !hasPermission("customers.view_sensitive")) {
        for (const row of parsed) {
          if (row.values.dni) row.errors.push("No tenés permiso para cargar DNI.");
        }
      }
      setRows(parsed);
    } catch (cause) {
      setError(errorText(cause, "No se pudo preparar la vista previa."));
    } finally {
      updateBusy(false);
    }
  };

  const importRows = async () => {
    if (!organizationId || !file || !canImport || !pending.length || busy) return;
    updateBusy(true);
    setError("");
    try {
      for (const row of pending) {
        if (!mounted.current) break;
        if (row.payload === undefined) continue;
        let outcome: Outcome;
        try {
          const key = await setupImportKey(organizationId, file.name, row);
          if (!mounted.current) break;
          const created = await importSetupRow(organizationId, kind, key, row.payload);
          outcome = { line: row.line, status: created ? "Importada" : "Ya existía" };
        } catch (cause) {
          outcome = { line: row.line, status: "Error", detail: errorText(cause, "No se pudo importar esta fila.") };
        }
        if (mounted.current) setOutcomes((previous) => [...previous.filter(({ line }) => line !== row.line), outcome]);
      }
      void queryClient.invalidateQueries();
    } finally {
      if (mounted.current) updateBusy(false);
    }
  };

  return (
    <section className="flow-card">
      <h3 className="flow-card__title">Importar CSV</h3>
      {!canUseStep ? <p>No tenés permiso para importar datos.</p> : (
        <>
          <div className="system-setup-fields">
            <label htmlFor="system-setup-import-kind">Tipo de datos</label>
            <select id="system-setup-import-kind" className="flow-input" value={kind} disabled={busy} onChange={(event) => {
              const selection = importKindSchema.safeParse(event.target.value);
              if (!selection.success) return;
              setKind(selection.data);
              setFile(null);
              setRows([]);
              setOutcomes([]);
              setMasters(undefined);
              setError("");
            }}>
              <option value="clientes">Clientes</option>
              <option value="productos">Productos</option>
            </select>
            <label htmlFor="system-setup-csv-file">Archivo CSV</label>
            <input key={kind} id="system-setup-csv-file" type="file" accept=".csv,text/csv" disabled={busy || !canImport}
              onChange={(event) => void preview(event.target.files?.[0] ?? null)} />
          </div>
          <p>Encabezados: <code>{importColumns[kind].join(",")}</code>.</p>
          {kind === "clientes" ? <p>Solo nombre es obligatorio. El archivo debe estar separado por comas.</p> : (
            <>
              <p>Usá los nombres del catálogo, coma entre columnas y punto en los importes. El modelo es obligatorio para celulares.</p>
              <p>Para tipos con campos obligatorios, cargá sus claves y valores como JSON en atributos.</p>
              {masters && canImport && (
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => setManagementOpen(true)}>
                  Crear o editar maestros del catálogo
                </button>
              )}
            </>
          )}
          {!canImport && <p>No tenés permiso para importar {kind}.</p>}
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">Procesando CSV…</p>}
          {outcomes.length > 0 && (
            <p role="status">
              Importadas: {outcomes.filter(({ status }) => status === "Importada").length} ·{" "}
              Ya existían: {outcomes.filter(({ status }) => status === "Ya existía").length} ·{" "}
              Con error: {outcomes.filter(({ status }) => status === "Error").length}
            </p>
          )}
          {rows.length > 0 && (
            <>
              <div className="flow-table-wrapper">
                <table className="flow-table">
                  <caption>Vista previa</caption>
                  <thead><tr><th>Fila</th><th>Nombre</th><th>Datos del CSV</th><th>Validación</th></tr></thead>
                  <tbody>
                    {rows.map((row) => {
                      const outcome = outcomesByLine.get(row.line);
                      const values = importColumns[kind].filter((field) => field !== "nombre").map((field) => row.values[field])
                        .filter(Boolean).join(" · ");
                      return (
                        <tr key={row.line}>
                          <td>{row.line}</td><td>{row.values.nombre}</td><td>{values || "—"}</td>
                          <td>{outcome?.detail ?? (row.errors.length ? row.errors.join("; ") : outcome?.status ?? "Válida")}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <button type="button" className="btn-primary" disabled={busy || !canImport || !pending.length}
                onClick={() => void importRows()}>
                Importar filas válidas ({pending.length})
              </button>
            </>
          )}
          {masters && managementOpen && (
            <CatalogTypesManagement isOpen categories={masters.categories} brands={masters.brands} models={masters.models}
              onChanged={() => undefined}
              onClose={() => {
                setManagementOpen(false);
                void preview(file, true);
              }} />
          )}
        </>
      )}
    </section>
  );
}
