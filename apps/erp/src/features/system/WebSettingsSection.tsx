import React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CircleDollarSign,
  Globe,
  PackageCheck,
  ShoppingBag,
  type LucideIcon,
} from "lucide-react";
import { type ErpModuleId } from "@nictech/domain";
import { useErpAuth } from "../../auth/ErpAuthContext";
import {
  listWebSettingsSummary,
  webSettingsSummaryQueryKey,
} from "../web/api";
import { getStockDisplayModeMeta } from "../web/schemas";

export interface WebSettingsSectionProps {
  onSelectModule?: (id: ErpModuleId) => void;
}

interface WebShortcut {
  moduleId: ErpModuleId;
  permission: string;
  title: string;
  description: string;
  actionLabel: string;
  icon: LucideIcon;
}

const WEB_SHORTCUTS: readonly WebShortcut[] = [
  {
    moduleId: "online-orders",
    permission: "orders.view",
    title: "Pedidos online",
    description: "Seguí pagos de la tienda, preparación, despacho y devoluciones.",
    actionLabel: "Ir a pedidos online",
    icon: ShoppingBag,
  },
  {
    moduleId: "web-catalog",
    permission: "web.manage",
    title: "Catálogo web",
    description: "Definí qué productos se publican en Nictech, su foto, descripción y destacados.",
    actionLabel: "Ir al catálogo web",
    icon: Globe,
  },
  {
    moduleId: "web-pricing",
    permission: "web.manage",
    title: "Precios web",
    description: "Configurá precios propios para la tienda online sin modificar el mostrador.",
    actionLabel: "Ir a precios web",
    icon: CircleDollarSign,
  },
  {
    moduleId: "web-stock",
    permission: "web.manage",
    title: "Publicación de stock",
    description: "Elegí depósitos publicados y el modo de stock (real, disponible/sin stock u oculto).",
    actionLabel: "Ir a publicación de stock",
    icon: PackageCheck,
  },
];

export const WebSettingsSection: React.FC<WebSettingsSectionProps> = ({ onSelectModule }) => {
  const { organizationId, hasPermission } = useErpAuth();
  const canReadSummary =
    hasPermission("catalog.view") ||
    hasPermission("pricing.view") ||
    hasPermission("stock.view") ||
    hasPermission("web.manage");

  const summaryQuery = useQuery({
    queryKey: webSettingsSummaryQueryKey(organizationId),
    queryFn: listWebSettingsSummary,
    enabled: Boolean(organizationId) && canReadSummary,
    retry: false,
  });

  const summary = summaryQuery.data;
  const stockModeLabel = summary
    ? getStockDisplayModeMeta(summary.defaultStockDisplayMode).shortLabel
    : "Tienda activa";

  return (
    <section className="flow-card" aria-labelledby="settings-web-title">
      <div className="flow-card__header">
        <div>
          <h2 id="settings-web-title" className="flow-card__title">Página web</h2>
          <p className="flow-card__subtitle">
            Administrá pedidos online, catálogo publicado, precios diferenciados y publicación de
            stock de la tienda Nictech.
          </p>
        </div>
        <span className="status-pill status-pill--mint">{stockModeLabel}</span>
      </div>

      {summary && (
        <p className="system-muted-meta">
          {summary.publishedCount} de {summary.totalActiveCount} productos publicados ·{" "}
          {summary.featuredCount} destacados · {summary.customPriceCount} con precio web propio ·{" "}
          {summary.webLocationsCount} depósitos publicando stock.
        </p>
      )}

      <div className="web-access-grid">
        {WEB_SHORTCUTS.map((shortcut) => {
          const Icon = shortcut.icon;
          const allowed = hasPermission(shortcut.permission);
          return (
            <div key={shortcut.moduleId} className="web-access-card">
              <div className="web-access-card__head">
                <Icon size={17} aria-hidden="true" />
                <span>{shortcut.title}</span>
              </div>
              <p className="web-access-card__desc">{shortcut.description}</p>
              <div className="web-access-card__footer">
                {onSelectModule ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={!allowed}
                    onClick={() => onSelectModule(shortcut.moduleId)}
                  >
                    {shortcut.actionLabel}
                  </button>
                ) : (
                  <span className="system-muted-meta">Disponible en el menú Página web</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
