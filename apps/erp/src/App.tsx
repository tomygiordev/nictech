import React, { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  type ErpArea,
  type ErpModuleDefinition,
  type ErpModuleId,
  type ErpWorkspaceDefinition,
  type ErpWorkspaceId,
  ERP_MODULES,
  ERP_WORKSPACES,
  getErpModuleById,
  getErpWorkspaceByModuleId,
} from "@nictech/domain";
import {
  type LucideIcon,
  LayoutDashboard,
  Receipt,
  ShoppingCart,
  ShoppingBag,
  Boxes,
  Tag,
  Warehouse,
  Truck,
  Wrench,
  Cpu,
  Smartphone,
  CircleDollarSign,
  Users,
  Wallet,
  FileText,
  Settings,
  HelpCircle,
  LogOut,
  Search,
  Plus,
  Bell,
  MessageSquare,
  Menu,
  ChevronLeft,
  Store,
  Layers,
  Link2,
  ShieldCheck,
  Globe,
  PackageCheck,
} from "lucide-react";
import { ErpAccessGate } from "./auth/ErpAccessGate";
import { useErpAuth } from "./auth/ErpAuthContext";
import { Modal, ConfirmDialog } from "./components/erp/WorkspaceUi";
import { ModuleTutorialModal } from "./features/help/ModuleTutorialModal";
import { NicTechBrand } from "./components/brand/NicTechBrand";
import { getInitials } from "./lib/formatters";
import { supabase } from "./lib/supabase";
import { NavigationVisibilityContext, useNavigationSetting, visibleFromSetting } from "./features/system/navigation";
import "./styles.css";

const DashboardOverview = React.lazy(async () => {
  const module = await import("./features/dashboard/DashboardOverview");
  return { default: module.DashboardOverview };
});
const PosWorkspace = React.lazy(async () => {
  const module = await import("./features/pos/PosWorkspace");
  return { default: module.PosWorkspace };
});
const SalesWorkspace = React.lazy(async () => {
  const module = await import("./features/sales/SalesWorkspace");
  return { default: module.SalesWorkspace };
});
const CashWorkspace = React.lazy(async () => {
  const module = await import("./features/cash/CashWorkspace");
  return { default: module.CashWorkspace };
});
const OnlineOrdersWorkspace = React.lazy(async () => {
  const module = await import("./features/onlineorders/OnlineOrdersWorkspace");
  return { default: module.OnlineOrdersWorkspace };
});
const WebCatalogWorkspace = React.lazy(async () => {
  const module = await import("./features/web/WebCatalogWorkspace");
  return { default: module.WebCatalogWorkspace };
});
const WebPricingWorkspace = React.lazy(async () => {
  const module = await import("./features/web/WebPricingWorkspace");
  return { default: module.WebPricingWorkspace };
});
const WebStockWorkspace = React.lazy(async () => {
  const module = await import("./features/web/WebStockWorkspace");
  return { default: module.WebStockWorkspace };
});
const CatalogWorkspace = React.lazy(async () => {
  const module = await import("./features/catalog/CatalogWorkspace");
  return { default: module.CatalogWorkspace };
});
const PricingWorkspace = React.lazy(async () => {
  const module = await import("./features/catalog/PricingWorkspace");
  return { default: module.PricingWorkspace };
});
const StockWorkspace = React.lazy(async () => {
  const module = await import("./features/stock/StockWorkspace");
  return { default: module.StockWorkspace };
});
const PurchasesWorkspace = React.lazy(async () => {
  const module = await import("./features/purchases/PurchasesWorkspace");
  return { default: module.PurchasesWorkspace };
});
const CustomersWorkspace = React.lazy(async () => {
  const module = await import("./features/customers/CustomersWorkspace");
  return { default: module.CustomersWorkspace };
});
const QuotesWorkspace = React.lazy(async () => {
  const module = await import("./features/quotes/QuotesWorkspace");
  return { default: module.QuotesWorkspace };
});
const RepairsWorkspace = React.lazy(async () => {
  const module = await import("./features/repairs/RepairsWorkspace");
  return { default: module.RepairsWorkspace };
});
const PcBuildsWorkspace = React.lazy(async () => {
  const module = await import("./features/pcbuilds/PcBuildsWorkspace");
  return { default: module.PcBuildsWorkspace };
});
const TradeInsWorkspace = React.lazy(async () => {
  const module = await import("./features/tradeins/TradeInsWorkspace");
  return { default: module.TradeInsWorkspace };
});
const AccountsWorkspace = React.lazy(async () => {
  const module = await import("./features/finance/AccountsWorkspace");
  return { default: module.AccountsWorkspace };
});
const AccountingWorkspace = React.lazy(async () => {
  const module = await import("./features/finance/AccountingWorkspace");
  return { default: module.AccountingWorkspace };
});
const ReportsWorkspace = React.lazy(async () => {
  const module = await import("./features/reports/ReportsWorkspace");
  return { default: module.ReportsWorkspace };
});
const DocumentsWorkspace = React.lazy(async () => {
  const module = await import("./features/documents/DocumentsWorkspace");
  return { default: module.DocumentsWorkspace };
});
const WhatsappWorkspace = React.lazy(async () => {
  const module = await import("./features/whatsapp/WhatsappWorkspace");
  return { default: module.WhatsappWorkspace };
});
const IntegrationHealthWorkspace = React.lazy(async () => {
  const module = await import("./features/integrations/IntegrationHealthWorkspace");
  return { default: module.IntegrationHealthWorkspace };
});
const SystemWorkspace = React.lazy(async () => {
  const module = await import("./features/system/SystemWorkspace");
  return { default: module.SystemWorkspace };
});
const AuditWorkspace = React.lazy(async () => {
  const module = await import("./features/audit/AuditWorkspace");
  return { default: module.AuditWorkspace };
});

const AREA_LABELS: Record<ErpArea, string> = {
  operaciones: "Operación & Gestión",
  web: "Página web",
  inventario: "Stock & Almacén",
  comercial: "Compras & Clientes",
  taller: "Servicio Técnico",
  finanzas: "Finanzas & Contabilidad",
  integraciones: "Integraciones & Documentos",
  sistema: "Configuración & Sistema",
};

const AREA_ICONS: Record<ErpArea, LucideIcon> = {
  operaciones: LayoutDashboard,
  web: Globe,
  inventario: Boxes,
  comercial: ShoppingCart,
  taller: Wrench,
  finanzas: CircleDollarSign,
  integraciones: Link2,
  sistema: Settings,
};

const WORKSPACE_CUSTOM_ICONS: Record<ErpWorkspaceId, LucideIcon> = {
  dashboard: LayoutDashboard,
  pos: Store,
  sales: Receipt,
  cash: CircleDollarSign,
  "online-orders": ShoppingBag,
  "web-catalog": Globe,
  "web-pricing": CircleDollarSign,
  "web-stock": PackageCheck,
  catalog: Tag,
  pricing: CircleDollarSign,
  stock: Warehouse,
  "stock-counts": Boxes,
  purchases: Truck,
  customers: Users,
  quotes: Receipt,
  repairs: Wrench,
  "pc-builds": Cpu,
  "trade-ins": Smartphone,
  accounts: Wallet,
  accounting: Layers,
  documents: FileText,
  whatsapp: MessageSquare,
  "integration-health": Link2,
  system: Settings,
  audit: ShieldCheck,
};

const groupedWorkspaces = ERP_WORKSPACES.reduce<Record<ErpArea, ErpWorkspaceDefinition[]>>(
  (acc, ws) => {
    if (!acc[ws.area]) {
      acc[ws.area] = [];
    }
    acc[ws.area].push(ws);
    return acc;
  },
  {} as Record<ErpArea, ErpWorkspaceDefinition[]>,
);

export const App = () => {
  const { session, organizationId, branchIds, permissions, hasPermission } = useErpAuth();
  const navigation = useNavigationSetting();
  const visibleModules = useMemo(() => navigation.data && !navigation.isError ? visibleFromSetting(navigation.data) : ERP_MODULES.map((module) => module.id), [navigation.data, navigation.isError]);
  const [activeModuleId, setActiveModuleId] = useState<ErpModuleId>("dashboard");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [navOpen, setNavOpen] = useState<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchInputId = useId();
  const searchShortcutLabel = useMemo(() => {
    if (typeof navigator === "undefined") return "Ctrl+K";
    const platform = `${navigator.platform} ${navigator.userAgent}`;
    return /Mac|iPhone|iPad|iPod/i.test(platform) ? "⌘ K" : "Ctrl+K";
  }, []);

  // Modals & Dialogs
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  // Global Keyboard Shortcuts (F2 / Ctrl+K / Cmd+K / Esc)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // F2 or Cmd/Ctrl + K => Focus Search
      if (e.key === "F2" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === "Escape") {
        if (searchQuery) {
          setSearchQuery("");
          searchInputRef.current?.blur();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [searchQuery]);

  const activeModule = useMemo(() => {
    return getErpModuleById(activeModuleId) ?? ERP_MODULES[0];
  }, [activeModuleId]);

  const activeWorkspace = useMemo(() => {
    return getErpWorkspaceByModuleId(activeModuleId) ?? ERP_WORKSPACES[0];
  }, [activeModuleId]);

  const operatorName = session?.user.user_metadata?.full_name || "Operador Nictech";
  const userInitials = useMemo(() => getInitials(operatorName, "NT"), [operatorName]);
  const branchScopeLabel = branchIds.length === 0
    ? "Sin sucursal asignada"
    : branchIds.length === 1
      ? "1 sucursal asignada"
      : `${branchIds.length} sucursales asignadas`;

  const filteredGroups = useMemo(() => {
    const searchable = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
    const query = searchable(searchQuery.trim());
    const result: Partial<Record<ErpArea, ErpWorkspaceDefinition[]>> = {};

    for (const [area, workspaces] of Object.entries(groupedWorkspaces)) {
      const visibleInArea = workspaces.flatMap((ws) => {
        const moduleIds = ws.moduleIds.filter((id) => {
          const mod = getErpModuleById(id);
          return visibleModules.includes(id) && mod && hasPermission(mod.permission);
        });
        if (moduleIds.length === 0) return [];
        const label = moduleIds.length === 1 && ws.moduleIds.some((id) => !visibleModules.includes(id))
          ? getErpModuleById(moduleIds[0])?.label ?? ws.label
          : ws.label;
        const matchWorkspace = searchable(label).includes(query);
        const matchModule = moduleIds.some((id) => {
          const mod = getErpModuleById(id);
          return mod && (searchable(mod.label).includes(query) || searchable(mod.description).includes(query));
        });
        if (query && !matchWorkspace && !matchModule) return [];
        return [{ ...ws, label, moduleIds }];
      });

      if (visibleInArea.length > 0) {
        result[area as ErpArea] = visibleInArea;
      }
    }
    return result;
  }, [searchQuery, hasPermission, visibleModules]);

  const canOpenModule = (id: ErpModuleId) => {
    const module = getErpModuleById(id);
    return module !== undefined && visibleModules.includes(id) && hasPermission(module.permission);
  };

  const selectModule = (id: ErpModuleId) => {
    if (!canOpenModule(id)) return;
    setActiveModuleId(id);
    setNavOpen(false);
  };

  const selectWorkspace = (ws: ErpWorkspaceDefinition) => {
    if (ws.moduleIds.includes(activeModuleId) && canOpenModule(activeModuleId)) {
      setNavOpen(false);
      return;
    }
    const firstAuthorized = ws.moduleIds.find(canOpenModule);
    if (firstAuthorized) selectModule(firstAuthorized);
  };

  const handleLogout = async () => {
    if (isSigningOut) return;
    flushSync(() => setIsSigningOut(true));
    try {
      await supabase?.auth.signOut();
    } catch (e) {
      console.error("Error signing out:", e);
    }
    setIsLogoutConfirmOpen(false);
    window.location.reload();
  };

  if (!session) {
    return (
      <div className="erp-auth-screen">
        <div className="erp-auth-screen__brand">
          <NicTechBrand />
        </div>
        <ErpAccessGate>{null}</ErpAccessGate>
      </div>
    );
  }

  return (
    <NavigationVisibilityContext.Provider value={visibleModules}>
    <div className="erp-shell">
      <a className="skip-link" href="#erp-main-content">
        Saltar al contenido principal
      </a>
      {navigation.isError && <div role="status">No se pudo leer el perfil de módulos; se muestran todos los módulos permitidos.</div>}
      {/* Mobile Backdrop */}
      {navOpen && (
        <button
          type="button"
          className="nav-backdrop"
          aria-label="Cerrar navegación"
          onClick={() => setNavOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        id="erp-navigation"
        className={`side-nav ${navOpen ? "side-nav--open" : ""}`}
        aria-label="Navegación del ERP"
      >
        <div className="brand-lockup">
          <NicTechBrand />
          <button
            type="button"
            className="sidebar-collapse-btn"
            aria-label="Colapsar menú"
            onClick={() => setNavOpen(false)}
          >
            <ChevronLeft size={16} />
          </button>
        </div>

        <nav className="module-nav">
          {Object.entries(filteredGroups).map(([area, workspaces]) => {
            const typedArea = area as ErpArea;
            const AreaIcon = AREA_ICONS[typedArea] ?? Settings;

            return (
              <div key={area} className="nav-group">
                <div className="nav-group__label">{AREA_LABELS[typedArea]}</div>
                {workspaces?.map((ws) => {
                  const isActive = ws.id === activeWorkspace.id;
                  const IconComponent = WORKSPACE_CUSTOM_ICONS[ws.id] ?? AreaIcon;

                  return (
                    <button
                      key={ws.id}
                      type="button"
                      className={`nav-item ${isActive ? "nav-item--active" : ""}`}
                      onClick={() => selectWorkspace(ws)}
                      aria-current={isActive ? "page" : undefined}
                    >
                      <IconComponent size={17} />
                      <span>{ws.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="nav-footer-menu">
          <button type="button" className="nav-footer-btn" onClick={() => setIsHelpOpen(true)}>
            <HelpCircle size={17} />
            <span>Ayuda & Atajos</span>
          </button>
          <button type="button" className="nav-footer-btn" onClick={() => setIsLogoutConfirmOpen(true)}>
            <LogOut size={17} />
            <span>Cerrar Sesión</span>
          </button>
        </div>
      </aside>

      {/* Main Workspace Area */}
      <div className="workspace-container">
        {/* Topbar Header */}
        <header className="flow-topbar">
          <div className="flow-topbar__left">
            <h1>{activeModuleId === "dashboard" ? "Centro Operativo" : activeModule.label}</h1>
            <p>
              {activeModuleId === "dashboard"
                ? "Resumen de operaciones basado en los datos disponibles del ERP"
                : activeModule.description}
            </p>
          </div>

          <div className="flow-topbar__right">
            {/* Search Pill */}
            <div className="flow-search-pill">
              <Search size={15} />
              <input
                id={searchInputId}
                ref={searchInputRef}
                type="text"
                placeholder="Buscar en ERP..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label={`Buscar módulos y funciones (F2 o ${searchShortcutLabel})`}
              />
              <kbd title={`Presioná F2 o ${searchShortcutLabel} para buscar`}>{searchShortcutLabel}</kbd>
            </div>

            {/* Primary action stays named on desktop so it is not mistaken for a generic add action. */}
            {canOpenModule("pos") && <button
              type="button"
              className="header-primary-action"
              aria-label="Nueva Venta POS"
              onClick={() => selectModule("pos")}
              title="Nueva Venta POS"
            >
              <Plus size={18} />
              <span>Nueva venta</span>
            </button>}

            {/* Notifications Button */}
            <button
              type="button"
              className="header-action-btn"
              aria-label="Notificaciones"
              onClick={() => setIsNotificationsOpen(true)}
              title="Notificaciones y Alertas"
            >
              <Bell size={18} />
            </button>

            {/* WhatsApp / Messaging Button */}
            {canOpenModule("whatsapp") && <button
              type="button"
              className="header-action-btn topbar-hide-mobile"
              aria-label="Mensajes"
              onClick={() => selectModule("whatsapp")}
              title="WhatsApp & Mensajes"
            >
              <MessageSquare size={18} />
            </button>}

            {/* User Profile Avatar */}
            <button
              type="button"
              className="topbar-avatar-btn"
              aria-label="Perfil de usuario"
              onClick={() => setIsProfileOpen(true)}
              title="Ficha del Operador"
            >
              <span>{userInitials}</span>
            </button>

            {/* Mobile Nav Toggle */}
            <button
              type="button"
              className="header-action-btn mobile-nav-toggle"
              aria-label="Abrir menú de navegación"
              aria-controls="erp-navigation"
              aria-expanded={navOpen}
              onClick={() => setNavOpen(true)}
            >
              <Menu size={18} />
            </button>
          </div>
        </header>

        {/* Notification Modal */}
        <Modal
          isOpen={isNotificationsOpen}
          onClose={() => setIsNotificationsOpen(false)}
          title="Estado de operaciones"
          subtitle="Consultá el estado actualizado en cada módulo"
          icon={Bell}
          maxWidth="480px"
        >
          <div
            role="status"
            style={{ padding: "18px", background: "var(--canvas-bg)", borderRadius: "10px", border: "1px solid var(--border-light)" }}
          >
            <strong style={{ fontSize: "13px", display: "block", marginBottom: "4px" }}>
              Las alertas todavía no se reúnen en una bandeja única
            </strong>
            <p style={{ margin: 0, fontSize: "12px", color: "var(--text-muted)" }}>
              Abrí el módulo correspondiente para revisar las operaciones y su estado actual.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "14px" }}>
              <button type="button" className="btn-secondary" onClick={() => { setIsNotificationsOpen(false); selectModule("stock"); }}>Stock</button>
              <button type="button" className="btn-secondary" onClick={() => { setIsNotificationsOpen(false); selectModule("repairs"); }}>Servicio técnico</button>
              <button type="button" className="btn-secondary" onClick={() => { setIsNotificationsOpen(false); selectModule("cash"); }}>Caja</button>
            </div>
          </div>
        </Modal>

        {/* Profile Modal */}
        <Modal
          isOpen={isProfileOpen}
          onClose={() => setIsProfileOpen(false)}
          title="Ficha del Operador"
          subtitle="Información de la sesión y permisos del usuario"
          icon={Users}
          maxWidth="460px"
        >
          <div style={{ display: "flex", alignItems: "center", gap: "14px", marginBottom: "16px" }}>
            <div style={{ width: "52px", height: "52px", borderRadius: "14px", background: "var(--brand-primary)", color: "#ffffff", display: "grid", placeItems: "center", fontSize: "18px", fontWeight: 850 }}>
              {userInitials}
            </div>
            <div>
              <strong style={{ fontSize: "16px", display: "block" }}>{operatorName}</strong>
              <span style={{ fontSize: "12px", color: "var(--emerald-success)", fontWeight: 700 }}>● Sesión activa</span>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", padding: "12px", background: "var(--canvas-bg)", borderRadius: "10px", marginBottom: "16px" }}>
            <div>
              <span className="stat-label">Cuenta</span>
              <strong style={{ fontSize: "13px", display: "block", overflowWrap: "anywhere" }}>
                {session?.user.email || "Sin correo informado"}
              </strong>
            </div>
            <div>
              <span className="stat-label">Ámbito</span>
              <strong style={{ fontSize: "13px", display: "block" }}>{branchScopeLabel}</strong>
            </div>
            <div>
              <span className="stat-label">Caja Asignada</span>
              <strong style={{ fontSize: "13px", display: "block" }}>No incluida en la sesión</strong>
            </div>
            <div>
              <span className="stat-label">Permisos</span>
              <strong style={{ fontSize: "13px", display: "block", color: "var(--brand-primary)" }}>
                {permissions.length} habilitados
              </strong>
            </div>
          </div>

          <p style={{ margin: "-6px 0 16px", fontSize: "11px", color: "var(--text-muted)", overflowWrap: "anywhere" }}>
            Organización: {organizationId || "sin organización asignada"}
          </p>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid var(--border-line)", paddingTop: "14px" }}>
            <button
              type="button"
              className="pag-btn"
              style={{ color: "var(--rose-accent)", borderColor: "var(--rose-border)", display: "inline-flex", alignItems: "center", gap: "6px" }}
              onClick={() => {
                setIsProfileOpen(false);
                setIsLogoutConfirmOpen(true);
              }}
            >
              <LogOut size={14} /> Cerrar Sesión
            </button>
            <button type="button" className="btn-primary" onClick={() => setIsProfileOpen(false)}>Aceptar</button>
          </div>
        </Modal>

        {/* Help & Interactive Module Tutorials Modal */}
        <ModuleTutorialModal
          isOpen={isHelpOpen}
          onClose={() => setIsHelpOpen(false)}
          currentWorkspaceId={activeWorkspace.id}
          onNavigateToWorkspace={(id) => {
            const ws = ERP_WORKSPACES.find((w) => w.id === id);
            if (ws) selectWorkspace(ws);
          }}
        />

        {/* Logout Confirmation Dialog */}
        <ConfirmDialog
          isOpen={isLogoutConfirmOpen}
          title="Cerrar Sesión del ERP"
          message="¿Estás seguro de que deseás cerrar la sesión del operador en esta terminal?"
          confirmLabel="Cerrar Sesión"
          cancelLabel="Permanecer en el sistema"
          variant="danger"
          onConfirm={handleLogout}
          onCancel={() => setIsLogoutConfirmOpen(false)}
          isPending={isSigningOut}
        />

        {/* Module Content */}
        <main id="erp-main-content" className="workspace-content" tabIndex={-1}>
          {!isSigningOut && (
            <ModuleContent
              moduleId={activeModuleId}
              onSelectModule={selectModule}
              canRegisterPurchase={canOpenModule("purchases") && hasPermission("purchases.manage")}
            />
          )}
        </main>
      </div>
    </div>
    </NavigationVisibilityContext.Provider>
  );
};

const ModuleContent: React.FC<{
  moduleId: ErpModuleId;
  onSelectModule: (id: ErpModuleId) => void;
  canRegisterPurchase: boolean;
}> = ({ moduleId, onSelectModule, canRegisterPurchase }) => {
  const [quoteRepairId, setQuoteRepairId] = useState<string | null>(null);
  const [openDirectPurchase, setOpenDirectPurchase] = useState(false);
  const [openRepairIntake, setOpenRepairIntake] = useState(false);
  const [openProductCreate, setOpenProductCreate] = useState(false);
  const handleProductCreateHandled = useCallback(() => setOpenProductCreate(false), []);
  const activeModule = getErpModuleById(moduleId) ?? ERP_MODULES[0];

  const renderModuleBody = () => {
    switch (moduleId) {
      case "dashboard":
        return <DashboardOverview
          onSelectModule={onSelectModule}
          onNewRepair={() => { setOpenRepairIntake(true); onSelectModule("repairs"); }}
          onNewProduct={() => { setOpenProductCreate(true); onSelectModule("catalog"); }}
        />;
      case "pos":
        return <PosWorkspace />;
      case "sales":
        return <SalesWorkspace />;
      case "cash":
        return <CashWorkspace />;
      case "online-orders":
        return <OnlineOrdersWorkspace />;
      case "web-catalog":
        return <WebCatalogWorkspace onSelectModule={onSelectModule} />;
      case "web-pricing":
        return <WebPricingWorkspace onSelectModule={onSelectModule} />;
      case "web-stock":
        return <WebStockWorkspace onSelectModule={onSelectModule} />;
      case "catalog":
        return (
          <CatalogWorkspace
            activeModuleId={moduleId}
            onSelectModule={onSelectModule}
            initialCreateOpen={openProductCreate}
            onCreateHandled={handleProductCreateHandled}
            onRegisterPurchase={
              canRegisterPurchase
                ? () => {
                    setOpenDirectPurchase(true);
                    onSelectModule("purchases");
                  }
                : undefined
            }
          />
        );
      case "pricing":
        return <PricingWorkspace onSelectModule={onSelectModule} />;
      case "stock":
      case "labels":
        return <StockWorkspace activeModuleId={moduleId} onSelectModule={onSelectModule} />;
      case "stock-counts":
        return <StockWorkspace activeModuleId="stock-counts" onSelectModule={onSelectModule} />;
      case "purchases":
      case "suppliers":
        return <PurchasesWorkspace activeModuleId={moduleId} onSelectModule={onSelectModule}
          initialDirectPurchase={openDirectPurchase} onDirectPurchaseHandled={() => setOpenDirectPurchase(false)} />;
      case "customers":
        return <CustomersWorkspace />;
      case "quotes":
        return <QuotesWorkspace initialRepairId={quoteRepairId} onInitialRepairHandled={() => setQuoteRepairId(null)} />;
      case "repairs":
      case "repair-tests":
      case "warranties":
        return <RepairsWorkspace
          activeModuleId={moduleId}
          onSelectModule={onSelectModule}
          onCreateQuote={(repairId) => { setQuoteRepairId(repairId); onSelectModule("quotes"); }}
          initialIntakeOpen={openRepairIntake}
          onIntakeHandled={() => setOpenRepairIntake(false)}
        />;
      case "pc-builds":
        return <PcBuildsWorkspace />;
      case "trade-ins":
        return <TradeInsWorkspace />;
      case "accounts":
        return <AccountsWorkspace />;
      case "accounting":
      case "profitability":
        return <AccountingWorkspace activeModuleId={moduleId} onSelectModule={onSelectModule} />;
      case "reports":
        return <ReportsWorkspace activeModuleId={moduleId} onSelectModule={onSelectModule} />;
      case "documents":
        return <DocumentsWorkspace />;
      case "whatsapp":
        return <WhatsappWorkspace onSelectModule={onSelectModule} />;
      case "integration-health":
        return <IntegrationHealthWorkspace />;
      case "users":
      case "locations":
      case "settings":
        return <SystemWorkspace activeModuleId={moduleId} onSelectModule={onSelectModule} />;
      case "audit":
        return <AuditWorkspace />;
      default: {
        const _exhaustive: never = moduleId;
        return <ModuleEmptyState module={activeModule} />;
      }
    }
  };

  return (
    <ErpAccessGate permission={activeModule.permission}>
      <Suspense
        fallback={
          <div className="workspace-loading" role="status" aria-live="polite">
            Cargando módulo…
          </div>
        }
      >
        {renderModuleBody()}
      </Suspense>
    </ErpAccessGate>
  );
};

const ModuleEmptyState: React.FC<{ module?: ErpModuleDefinition }> = ({ module }) => {
  if (!module) return null;

  return (
    <div className="module-state-card">
      <div className="module-state-icon">
        <Boxes size={26} />
      </div>
      <h2>{module.label}</h2>
      <p>{module.description}</p>
      <div className="module-state-details">
        <span className="module-state-badge">Etapa {module.stage}</span>
        {module.permission && (
          <span className="module-state-badge">Permiso: {module.permission}</span>
        )}
      </div>
    </div>
  );
};

export default App;
