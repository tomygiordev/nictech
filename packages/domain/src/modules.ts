export type ErpArea =
  | "operaciones"
  | "web"
  | "inventario"
  | "taller"
  | "comercial"
  | "finanzas"
  | "integraciones"
  | "sistema";

export interface ErpModuleDefinition {
  id: string;
  area: ErpArea;
  label: string;
  description: string;
  permission: string;
  stage: number;
}

export const ERP_MODULES = [
  { id: "dashboard", area: "operaciones", label: "Centro operativo", description: "Tareas, excepciones y estado diario", permission: "dashboard.view", stage: 10 },
  { id: "pos", area: "operaciones", label: "Punto de venta", description: "Ventas presenciales y pagos", permission: "sales.create", stage: 5 },
  {
    id: "sales",
    area: "operaciones",
    label: "Ventas",
    description: "Historial de ventas, reparaciones y cobros",
    permission: "sales.view",
    stage: 5,
  },
  { id: "cash", area: "operaciones", label: "Caja", description: "Apertura, movimientos, arqueo y cierre", permission: "cash.view", stage: 5 },
  {
    id: "online-orders",
    area: "web",
    label: "Pedidos online",
    description: "Preparación, entrega y devoluciones",
    permission: "orders.view",
    stage: 5,
  },
  {
    id: "web-catalog",
    area: "web",
    label: "Catálogo web",
    description: "Productos publicados, foto, descripción y destacados",
    permission: "web.manage",
    stage: 7,
  },
  {
    id: "web-pricing",
    area: "web",
    label: "Precios web",
    description: "Precios diferenciados para la tienda online",
    permission: "web.manage",
    stage: 7,
  },
  {
    id: "web-stock",
    area: "web",
    label: "Publicación de stock",
    description: "Cómo se muestra el stock en la tienda online",
    permission: "web.manage",
    stage: 7,
  },
  {
    id: "catalog",
    area: "inventario",
    label: "Catálogo de productos",
    description: "Catálogo interno y publicación web",
    permission: "catalog.view",
    stage: 2,
  },
  {
    id: "stock",
    area: "inventario",
    label: "Stock y movimientos",
    description: "Ubicaciones, reservas y movimientos",
    permission: "stock.view",
    stage: 3,
  },
  {
    id: "stock-counts",
    area: "inventario",
    label: "Inventario y conteos",
    description: "Conteo físico",
    permission: "stock.view",
    stage: 3,
  },
  {
    id: "labels", area: "inventario", label: "Códigos y etiquetas", description: "Barras, QR, series e IMEI",
    permission: "labels.print", stage: 3,
  },
  { id: "purchases", area: "comercial", label: "Compras", description: "Órdenes, recepciones y costos", permission: "purchases.view", stage: 4 },
  { id: "suppliers", area: "comercial", label: "Proveedores", description: "Condiciones, deuda e historial", permission: "suppliers.view", stage: 4 },
  { id: "customers", area: "comercial", label: "Clientes", description: "Historial unificado y equipos", permission: "customers.view", stage: 2 },
  { id: "quotes", area: "comercial", label: "Presupuestos", description: "Versiones, aprobación y vigencia", permission: "quotes.view", stage: 6 },
  { id: "repairs", area: "taller", label: "Reparaciones", description: "Ingreso, diagnóstico, trabajo y entrega", permission: "repairs.view", stage: 6 },
  { id: "repair-tests", area: "taller", label: "Pruebas técnicas", description: "Protocolos de ingreso y egreso", permission: "repair_tests.view", stage: 6 },
  { id: "pc-builds", area: "taller", label: "Armados de PC", description: "Compatibilidad, reservas y pruebas", permission: "pc_builds.view", stage: 7 },
  { id: "trade-ins", area: "taller", label: "Equipos usados", description: "Canjes, evaluación y cuarentena", permission: "trade_ins.view", stage: 7 },
  { id: "warranties", area: "taller", label: "Garantías", description: "Ingresos, diagnóstico y resolución", permission: "warranties.view", stage: 6 },
  { id: "pricing", area: "finanzas", label: "Precios y monedas", description: "Cotizaciones, listas y reglas", permission: "pricing.view", stage: 4 },
  { id: "accounts", area: "finanzas", label: "Cuentas corrientes", description: "Saldos, cuotas y vencimientos", permission: "accounts_receivable.view", stage: 9 },
  { id: "accounting", area: "finanzas", label: "Contabilidad", description: "Asientos, períodos y conciliación", permission: "accounting.view", stage: 9 },
  { id: "profitability", area: "finanzas", label: "Rentabilidad", description: "Costos, márgenes y resultados", permission: "profitability.view", stage: 10 },
  { id: "reports", area: "finanzas", label: "Informes", description: "Gestión, exportaciones e inteligencia", permission: "reports.view", stage: 10 },
  { id: "documents", area: "integraciones", label: "Documentos y facturas", description: "Emisión local de facturas; autorización externa futura opcional", permission: "documents.view", stage: 8 },
  { id: "whatsapp", area: "integraciones", label: "WhatsApp", description: "Conversaciones y automatizaciones", permission: "messages.view", stage: 8 },
  { id: "integration-health", area: "integraciones", label: "Integraciones", description: "Intentos, errores y reintentos", permission: "integrations.view", stage: 8 },
  { id: "users", area: "sistema", label: "Usuarios y permisos", description: "Roles, excepciones y alcance", permission: "users.view", stage: 1 },
  { id: "locations", area: "sistema", label: "Sucursales y ubicaciones", description: "Estructura física y operativa", permission: "locations.view", stage: 2 },
  { id: "settings", area: "sistema", label: "Configuración", description: "Reglas, plantillas y parámetros", permission: "configuration.view", stage: 1 },
  { id: "audit", area: "sistema", label: "Auditoría", description: "Actores, cambios y correlación", permission: "audit.view", stage: 1 },
] as const satisfies readonly ErpModuleDefinition[];

export type ErpModuleId = (typeof ERP_MODULES)[number]["id"];

export type ErpWorkspaceId =
  | "dashboard"
  | "pos"
  | "sales"
  | "cash"
  | "online-orders"
  | "web-catalog"
  | "web-pricing"
  | "web-stock"
  | "catalog"
  | "pricing"
  | "stock"
  | "stock-counts"
  | "purchases"
  | "customers"
  | "quotes"
  | "repairs"
  | "pc-builds"
  | "trade-ins"
  | "accounts"
  | "accounting"
  | "documents"
  | "whatsapp"
  | "integration-health"
  | "system"
  | "audit";

export interface ErpWorkspaceDefinition {
  id: ErpWorkspaceId;
  area: ErpArea;
  label: string;
  description: string;
  moduleIds: readonly ErpModuleId[];
}

export const ERP_WORKSPACES = [
  {
    id: "dashboard",
    area: "operaciones",
    label: "Centro operativo",
    description: "Tareas, excepciones y estado diario",
    moduleIds: ["dashboard"],
  },
  {
    id: "pos",
    area: "operaciones",
    label: "Punto de venta",
    description: "Ventas presenciales y pagos",
    moduleIds: ["pos"],
  },
  {
    id: "sales",
    area: "operaciones",
    label: "Ventas",
    description: "Historial de ventas, reparaciones y cobros",
    moduleIds: ["sales"],
  },
  {
    id: "cash",
    area: "operaciones",
    label: "Caja",
    description: "Apertura, movimientos, arqueo y cierre",
    moduleIds: ["cash"],
  },
  {
    id: "online-orders",
    area: "web",
    label: "Pedidos online",
    description: "Preparación, entrega y devoluciones",
    moduleIds: ["online-orders"],
  },
  {
    id: "web-catalog",
    area: "web",
    label: "Catálogo web",
    description: "Productos publicados en la tienda online, fotos, descripción y destacados",
    moduleIds: ["web-catalog"],
  },
  {
    id: "web-pricing",
    area: "web",
    label: "Precios web",
    description: "Precios web diferenciados del mostrador y ajustes para la tienda online",
    moduleIds: ["web-pricing"],
  },
  {
    id: "web-stock",
    area: "web",
    label: "Publicación de stock",
    description: "Modo global y por producto para mostrar u ocultar el stock en la web",
    moduleIds: ["web-stock"],
  },
  {
    id: "catalog",
    area: "inventario",
    label: "Catálogo de productos",
    description: "Catálogo maestro de artículos y servicios",
    moduleIds: ["catalog"],
  },
  {
    id: "pricing", area: "inventario", label: "Precios", description: "Listas y reglas de precios",
    moduleIds: ["pricing"],
  },
  {
    id: "stock",
    area: "inventario",
    label: "Stock y movimientos",
    description: "Ubicaciones, depósitos y etiquetas",
    moduleIds: ["stock", "labels"],
  },
  {
    id: "stock-counts", area: "inventario", label: "Inventario y conteos", description: "Conteos físicos",
    moduleIds: ["stock-counts"],
  },
  {
    id: "purchases",
    area: "comercial",
    label: "Compras y proveedores",
    description: "Órdenes de compra, recepción de mercadería y proveedores",
    moduleIds: ["purchases", "suppliers"],
  },
  {
    id: "customers",
    area: "comercial",
    label: "Clientes",
    description: "Historial unificado de clientes y equipos vinculados",
    moduleIds: ["customers"],
  },
  {
    id: "quotes",
    area: "comercial",
    label: "Presupuestos",
    description: "Presupuestos comerciales, versiones y vigencia",
    moduleIds: ["quotes"],
  },
  {
    id: "repairs",
    area: "taller",
    label: "Servicio técnico",
    description: "Órdenes de reparación, pruebas técnicas y garantías",
    moduleIds: ["repairs", "repair-tests", "warranties"],
  },
  {
    id: "pc-builds",
    area: "taller",
    label: "Armados de PC",
    description: "Compatibilidad, reservas y pruebas de ensamblado",
    moduleIds: ["pc-builds"],
  },
  {
    id: "trade-ins",
    area: "taller",
    label: "Equipos usados",
    description: "Canjes, evaluación técnica y cuarentena",
    moduleIds: ["trade-ins"],
  },
  {
    id: "accounts",
    area: "finanzas",
    label: "Cuentas corrientes",
    description: "Saldos, cuotas y vencimientos por cliente",
    moduleIds: ["accounts"],
  },
  {
    id: "accounting",
    area: "finanzas",
    label: "Contabilidad y análisis",
    description: "Libro diario, períodos, rentabilidad e informes",
    moduleIds: ["accounting", "profitability", "reports"],
  },
  {
    id: "documents",
    area: "integraciones",
    label: "Documentos y facturas",
    description: "Facturas fiscales y no fiscales emitidas en el ERP; autorización externa futura opcional",
    moduleIds: ["documents"],
  },
  {
    id: "whatsapp",
    area: "integraciones",
    label: "WhatsApp",
    description: "Conversaciones, avisos y automatizaciones",
    moduleIds: ["whatsapp"],
  },
  {
    id: "integration-health",
    area: "integraciones",
    label: "Integraciones",
    description: "Estado de webhooks, intentos y reintentos",
    moduleIds: ["integration-health"],
  },
  {
    id: "system",
    area: "sistema",
    label: "Configuración y accesos",
    description: "Usuarios, sucursales y parámetros generales del sistema",
    moduleIds: ["users", "locations", "settings"],
  },
  {
    id: "audit",
    area: "sistema",
    label: "Auditoría",
    description: "Registro inmutable de actores, cambios y correlación",
    moduleIds: ["audit"],
  },
] as const satisfies readonly ErpWorkspaceDefinition[];

export const getErpModuleById = (id: string): ErpModuleDefinition | undefined => {
  return ERP_MODULES.find((m) => m.id === id);
};

export const getErpWorkspaceById = (id: string): ErpWorkspaceDefinition | undefined => {
  return ERP_WORKSPACES.find((w) => w.id === id);
};

export const getErpWorkspaceByModuleId = (moduleId: string): ErpWorkspaceDefinition | undefined => {
  return ERP_WORKSPACES.find((w) => (w.moduleIds as readonly string[]).includes(moduleId));
};

export type ErpModuleProfile = "salida" | "completo";

export interface ErpModuleVisibility {
  profile: ErpModuleProfile;
  visible?: readonly ErpModuleId[];
}

export const ERP_SALIDA_MODULES: readonly ErpModuleId[] = [
  "dashboard",
  "pos",
  "sales",
  "cash",
  "online-orders",
  "web-catalog",
  "web-pricing",
  "web-stock",
  "catalog",
  "pricing",
  "stock",
  "stock-counts",
  "purchases",
  "suppliers",
  "customers",
  "repairs",
  "quotes",
  "pc-builds",
  "reports",
  "users",
  "locations",
  "settings",
  "audit",
];

/** Controls presentation only; authorization remains the responsibility of permissions. */
export const getVisibleErpModules = (setting?: ErpModuleVisibility): readonly ErpModuleId[] => {
  if (setting?.visible !== undefined) {
    const selected = new Set(setting.visible);
    return ERP_MODULES.map((module) => module.id).filter((id) => selected.has(id));
  }
  return setting?.profile === "completo"
    ? ERP_MODULES.map((module) => module.id)
    : ERP_SALIDA_MODULES;
};
