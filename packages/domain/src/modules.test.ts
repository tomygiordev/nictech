import { describe, expect, it } from "vitest";
import {
  ERP_MODULES,
  ERP_SALIDA_MODULES,
  getVisibleErpModules,
  ERP_WORKSPACES,
  getErpModuleById,
  getErpWorkspaceById,
  getErpWorkspaceByModuleId,
} from "./modules";

describe("ERP Modules & Workspaces Taxonomy", () => {
  it("has exactly 33 canonical modules", () => {
    expect(ERP_MODULES).toHaveLength(33);
  });

  it("has no duplicate module ids", () => {
    const ids = ERP_MODULES.map((m) => m.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  it("has exactly 25 workspaces", () => {
    expect(ERP_WORKSPACES).toHaveLength(25);
  });

  it("has no duplicate workspace ids", () => {
    const ids = ERP_WORKSPACES.map((w) => w.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  it("every workspace has at least one module and no empty moduleIds", () => {
    for (const ws of ERP_WORKSPACES) {
      expect(ws.moduleIds.length).toBeGreaterThan(0);
    }
  });

  it("covers all 33 modules exactly once across all 25 workspaces", () => {
    const allAssignedModules = ERP_WORKSPACES.flatMap((w) => w.moduleIds);
    expect(allAssignedModules).toHaveLength(33);

    const uniqueAssigned = new Set(allAssignedModules);
    expect(uniqueAssigned.size).toBe(33);

    const canonicalIds = ERP_MODULES.map((m) => m.id).sort();
    const assignedIds = [...allAssignedModules].sort();
    expect(assignedIds).toEqual(canonicalIds);
  });

  it("groups Página web modules under the dedicated web area", () => {
    const webModuleIds = ERP_MODULES.filter((m) => m.area === "web").map((m) => m.id);
    expect(webModuleIds).toEqual(["online-orders", "web-catalog", "web-pricing", "web-stock"]);

    const webWorkspaceIds = ERP_WORKSPACES.filter((w) => w.area === "web").map((w) => w.id);
    expect(webWorkspaceIds).toEqual(["online-orders", "web-catalog", "web-pricing", "web-stock"]);
  });

  it("exige web.manage para administrar la publicación, sin habilitarla al cajero", () => {
    for (const id of ["web-catalog", "web-pricing", "web-stock"]) {
      expect(getErpModuleById(id)?.permission).toBe("web.manage");
    }
  });

  it("correctly retrieves modules and workspaces via helpers", () => {
    expect(getErpModuleById("pricing")?.permission).toBe("pricing.view");
    expect(getErpModuleById("stock-counts")?.permission).toBe("stock.view");
    expect(getErpModuleById("non-existent")).toBeUndefined();

    expect(getErpWorkspaceById("catalog")?.label).toBe("Catálogo de productos");
    expect(getErpWorkspaceById("non-existent")).toBeUndefined();

    expect(getErpWorkspaceByModuleId("pricing")?.id).toBe("pricing");
    expect(getErpWorkspaceByModuleId("labels")?.id).toBe("stock");
    expect(getErpWorkspaceByModuleId("stock-counts")?.id).toBe("stock-counts");
    expect(getErpWorkspaceByModuleId("suppliers")?.id).toBe("purchases");
    expect(getErpWorkspaceByModuleId("warranties")?.id).toBe("repairs");
    expect(getErpWorkspaceByModuleId("profitability")?.id).toBe("accounting");
    expect(getErpWorkspaceByModuleId("settings")?.id).toBe("system");
    expect(getErpWorkspaceByModuleId("unknown")).toBeUndefined();
  });

  it("uses proper Spanish accents in module labels", () => {
    const labels = ERP_MODULES.map((m) => m.label);
    expect(labels).toContain("Códigos y etiquetas");
    expect(labels).toContain("Pruebas técnicas");
    expect(labels).toContain("Garantías");
    expect(labels).toContain("Configuración");
    expect(labels).toContain("Auditoría");
    for (const untilded of ["Codigos", "tecnicas", "Garantias", "Configuracion", "Auditoria"]) {
      expect(labels.some((label) => label.includes(untilded))).toBe(false);
    }
  });
});

describe("ERP module visibility", () => {
  it("defaults to the launch profile including commercial modules, pc-builds, users and settings", () => {
    expect(getVisibleErpModules()).toEqual(ERP_SALIDA_MODULES);
    expect(getVisibleErpModules()).toContain("online-orders");
    expect(getVisibleErpModules()).toContain("web-catalog");
    expect(getVisibleErpModules()).toContain("web-pricing");
    expect(getVisibleErpModules()).toContain("web-stock");
    expect(getVisibleErpModules()).toContain("pricing");
    expect(getVisibleErpModules()).toContain("quotes");
    expect(getVisibleErpModules()).toContain("sales");
    expect(getVisibleErpModules()).toContain("reports");
    expect(getVisibleErpModules()).toContain("purchases");
    expect(getVisibleErpModules()).toContain("suppliers");
    expect(getVisibleErpModules()).toContain("pc-builds");
    expect(ERP_SALIDA_MODULES.indexOf("quotes")).toBe(ERP_SALIDA_MODULES.indexOf("repairs") + 1);
    expect(getVisibleErpModules()).toContain("users");
    expect(getVisibleErpModules()).toContain("settings");
    expect(getVisibleErpModules()).not.toContain("accounting");
  });

  it("shows all modules for completo including stock-counts", () => {
    const visible = getVisibleErpModules({ profile: "completo" });
    expect(visible).toEqual(ERP_MODULES.map((m) => m.id));
    expect(visible).toContain("stock-counts");
  });

  it("uses the optional custom selection in canonical order", () => {
    expect(
      getVisibleErpModules({
        profile: "salida",
        visible: ["settings", "pos", "pos", "stock-counts"],
      }),
    ).toEqual(["pos", "stock-counts", "settings"]);
    expect(getVisibleErpModules({ profile: "completo", visible: [] })).toEqual([]);
  });
});
