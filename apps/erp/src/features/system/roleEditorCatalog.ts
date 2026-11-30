import { z } from "zod";
import type { RoleEditorPermission } from "./api";

export const roleEditorSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Ingresá un nombre para el rol.")
    .max(100, "El nombre no puede superar los 100 caracteres."),
  permissions: z
    .array(z.string())
    .min(1, "Seleccioná al menos un permiso para el rol."),
});

export type RoleEditorValues = z.infer<typeof roleEditorSchema>;

export interface RoleTemplateDefinition {
  id: string;
  name: string;
  summary: string;
  permissions: readonly string[];
}

export const ROLE_TEMPLATES: readonly RoleTemplateDefinition[] = [
  {
    id: "cashier",
    name: "Cajero / mostrador",
    summary: "POS, caja, clientes en solo lectura y consulta de stock.",
    permissions: [
      "dashboard.view",
      "sales.create",
      "sales.view",
      "cash.view",
      "cash.open",
      "cash.close",
      "customers.view",
      "stock.view",
      "catalog.view",
      "pricing.view",
      "locations.view",
    ],
  },
  {
    id: "technician",
    name: "Técnico",
    summary: "Reparaciones, pruebas técnicas, presupuestos, garantías y repuestos.",
    permissions: [
      "dashboard.view",
      "repairs.view",
      "repairs.manage",
      "repair_tests.view",
      "repair_tests.manage",
      "warranties.view",
      "warranties.manage",
      "pc_builds.view",
      "pc_builds.manage",
      "quotes.view",
      "quotes.manage",
      "customers.view",
      "stock.view",
      "stock.move",
      "catalog.view",
      "labels.print",
      "locations.view",
    ],
  },
  {
    id: "seller",
    name: "Vendedor",
    summary: "Ventas, presupuestos, pedidos online, clientes y consulta de stock.",
    permissions: [
      "dashboard.view",
      "sales.create",
      "sales.view",
      "orders.view",
      "orders.manage",
      "customers.view",
      "customers.manage",
      "quotes.view",
      "quotes.manage",
      "stock.view",
      "catalog.view",
      "pricing.view",
      "repairs.view",
      "documents.view",
      "messages.view",
      "locations.view",
    ],
  },
  {
    id: "administrator",
    name: "Administrador",
    summary: "Acceso amplio sobre módulos operativos y de gestión (editable).",
    permissions: ["*"],
  },
];

export const PERMISSION_MODULE_LABELS: Readonly<Record<string, string>> = {
  dashboard: "Centro operativo",
  sales: "Ventas y punto de venta",
  cash: "Caja",
  orders: "Pedidos online",
  web: "Página web",
  catalog: "Catálogo de productos",
  stock: "Stock y movimientos",
  stock_counts: "Inventario y conteos",
  labels: "Códigos y etiquetas",
  purchases: "Compras",
  suppliers: "Proveedores",
  customers: "Clientes",
  quotes: "Presupuestos",
  repairs: "Reparaciones",
  repair_tests: "Pruebas técnicas",
  pc_builds: "Armados de PC",
  trade_ins: "Equipos usados",
  warranties: "Garantías",
  pricing: "Precios y monedas",
  costs: "Costos",
  profitability: "Rentabilidad",
  accounts_receivable: "Cuentas corrientes",
  accounting: "Contabilidad",
  reports: "Informes",
  documents: "Documentos y facturas",
  messages: "WhatsApp y mensajes",
  integrations: "Integraciones",
  users: "Usuarios y roles",
  locations: "Sucursales y ubicaciones",
  configuration: "Configuración",
  system: "Sistema",
  audit: "Auditoría",
};

export const PERMISSION_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "dashboard.view": "Consultar indicadores, tareas pendientes y estado diario del local.",
  "sales.view": "Consultar el historial de ventas realizadas y sus comprobantes.",
  "sales.create": "Registrar nuevas ventas y cobros desde el punto de venta.",
  "sales.discount": "Aplicar o autorizar descuentos especiales en ventas.",
  "sales.cancel": "Anular ventas confirmadas y generar sus reversiones.",
  "cash.view": "Consultar estado de cajas, saldos y movimientos del turno.",
  "cash.open": "Abrir un turno de caja con fondo inicial.",
  "cash.close": "Realizar el arqueo y cierre del turno de caja.",
  "cash.adjust": "Registrar diferencias o ajustes manuales en caja.",
  "orders.view": "Consultar pedidos recibidos desde la tienda web.",
  "orders.manage": "Preparar, confirmar, despachar y gestionar devoluciones de pedidos web.",
  "web.manage": "Publicar productos en la tienda, configurar precios web y controlar la visualización de stock.",
  "catalog.view": "Consultar el catálogo de productos, variantes y servicios.",
  "catalog.manage": "Crear, editar y publicar productos, categorías y variantes.",
  "stock.view": "Consultar existencias disponibles por sucursal y depósito.",
  "stock.view_identifiers": "Consultar números de serie e IMEI de unidades en stock.",
  "stock.move": "Registrar ingresos, transferencias y movimientos de stock.",
  "stock.reservations_expire": "Liberar manualmente reservas de stock vencidas.",
  "stock.adjust": "Realizar ajustes manuales de inventario por diferencias.",
  "stock.override_negative": "Autorizar operaciones que dejen existencias en negativo.",
  "stock_counts.view": "Consultar inventarios físicos y conteos realizados.",
  "stock_counts.manage": "Iniciar, registrar y conciliar conteos físicos de inventario.",
  "labels.print": "Imprimir etiquetas de código de barras, QR, series e IMEI.",
  "purchases.view": "Consultar órdenes de compra y recepciones de mercadería.",
  "purchases.manage": "Cargar compras directas, órdenes y recepciones de proveedores.",
  "purchases.approve": "Aprobar órdenes de compra que requieren autorización.",
  "suppliers.view": "Consultar el listado de proveedores y sus condiciones.",
  "suppliers.manage": "Crear y modificar proveedores y registrar pagos a cuenta.",
  "customers.view": "Consultar ficha e historial de clientes en solo lectura.",
  "customers.manage": "Crear y editar fichas de clientes y sus equipos.",
  "customers.view_sensitive": "Ver DNI y datos privados protegidos de clientes.",
  "quotes.view": "Consultar presupuestos comerciales y de reparación.",
  "quotes.manage": "Crear, editar, enviar y registrar respuestas de presupuestos.",
  "repairs.view": "Consultar órdenes de reparación y su trazabilidad.",
  "repairs.manage": "Ingresar equipos, avanzar estados, cargar trabajos y entregar.",
  "repairs.view_identifiers": "Ver números de serie e IMEI de equipos en taller.",
  "repairs.view_credentials": "Revelar claves o patrones de desbloqueo de equipos en taller.",
  "repair_tests.view": "Consultar checklists de ingreso y controles de calidad.",
  "repair_tests.manage": "Registrar controles técnicos y resultados de calidad.",
  "pc_builds.view": "Consultar proyectos de armado de PC y compatibilidad.",
  "pc_builds.manage": "Crear armados de PC, reservar piezas y registrar pruebas.",
  "trade_ins.view": "Consultar equipos usados recibidos en parte de pago.",
  "trade_ins.manage": "Registrar tasaciones, controles y cuarentena de usados.",
  "trade_ins.approve": "Aprobar procedencia, evaluación y liberación de canjes a stock.",
  "warranties.view": "Consultar pólizas de garantía emitidas y reclamos.",
  "warranties.manage": "Registrar y resolver reclamos de garantía.",
  "pricing.view": "Consultar listas de precios, monedas y cotizaciones.",
  "pricing.manage": "Actualizar precios, márgenes, listas y tipos de cambio.",
  "costs.view": "Consultar costos de adquisición y mano de obra.",
  "costs.manage": "Registrar y ajustar costos operativos y trabajos de taller.",
  "profitability.view": "Consultar márgenes y rentabilidad por producto y operación.",
  "accounts_receivable.view": "Consultar saldos, cuotas y vencimientos de clientes.",
  "accounts_receivable.manage": "Registrar cobros, acuerdos y movimientos en cuentas corrientes.",
  "accounting.view": "Consultar libro diario, períodos y conciliaciones contables.",
  "accounting.post": "Publicar asientos contables en el libro diario.",
  "accounting.close_period": "Cerrar períodos contables para impedir modificaciones.",
  "reports.view": "Consultar informes de ventas, stock, caja y taller.",
  "reports.export": "Exportar informes y listados del ERP.",
  "documents.view": "Consultar facturas y comprobantes emitidos.",
  "documents.issue": "Emitir comprobantes y documentos comerciales.",
  "messages.view": "Consultar conversaciones y avisos de WhatsApp.",
  "messages.manage": "Responder mensajes y administrar reglas de comunicación.",
  "integrations.view": "Consultar estado de integraciones y webhooks.",
  "integrations.retry": "Reintentar operaciones fallidas de integraciones.",
  "users.view": "Consultar operadores, roles y permisos vigentes.",
  "users.manage": "Crear roles personalizados y asignar roles a operadores.",
  "users.assign_sensitive": "Asignar permisos o roles con alcance sensible.",
  "locations.view": "Consultar sucursales y depósitos del local.",
  "locations.manage": "Administrar sucursales, depósitos y ubicaciones.",
  "configuration.view": "Consultar los parámetros generales del ERP.",
  "configuration.view_secret": "Consultar parámetros marcados como confidenciales.",
  "configuration.manage": "Modificar datos del local y configuración del sistema.",
  "system.manage": "Administrar visibilidad de módulos y ajustes globales del sistema.",
  "audit.view": "Consultar el registro inmutable de auditoría de operaciones.",
};

export const permissionModuleLabel = (module: string): string => {
  const known = PERMISSION_MODULE_LABELS[module];
  if (known) return known;
  const formatted = module.replace(/_/g, " ").trim();
  return formatted ? formatted.charAt(0).toUpperCase() + formatted.slice(1) : "General";
};

export const permissionDescription = (
  code: string,
  dbDescription: string | null | undefined,
): string => {
  const fromDb = dbDescription?.trim();
  if (fromDb) return fromDb;
  return PERMISSION_DESCRIPTIONS[code] ?? "Habilita esta acción dentro del módulo correspondiente.";
};

export const resolveTemplatePermissions = (
  template: RoleTemplateDefinition,
  available: readonly RoleEditorPermission[],
): string[] => {
  if (template.permissions.includes("*")) {
    return available.map((permission) => permission.code);
  }
  const allowed = new Set(template.permissions);
  return available
    .filter((permission) => allowed.has(permission.code))
    .map((permission) => permission.code);
};
