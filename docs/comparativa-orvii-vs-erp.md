# Orvii vs ERP NicTech: qué tiene Orvii que el ERP no tiene

Relevamiento del 28/11/2026 de la cuenta de Orvii (orvii.app) logueada como **Nictech** (plan US$40 cada 3 meses, 2 sucursales y 3 usuarios; vence el 26/02/2027). Solo se miró: no se guardó ni se modificó nada. Del lado del ERP se revisó el código (`apps/erp/src/features/*` y las migraciones), no el manual: el manual promete cosas que el código no hace.

## 1. Qué es Orvii

Un SaaS liviano para **talleres de reparación**. Su centro es la *orden de reparación*; todo lo demás (dinero, reportes, clientes) gira alrededor de ella. No tiene catálogo, tienda web, cuentas corrientes ni contabilidad. Las ventas en mostrador, la garantía como tipo de orden, WhatsApp automático, factura electrónica, comisiones y contabilidad aparecen todos como "Próximamente".

Menú: Inicio · Órdenes · Avisos · Clientes · Dinero · Reportes · Configuración · Módulos y funciones.

## 2. Brechas: lo que Orvii tiene y el ERP NO

Ordenadas por impacto para el mostrador del taller.

### Alta prioridad (uso diario del taller)

| # | Función en Orvii | Situación en el ERP |
|---|---|---|
| 1 | **Contraseña / PIN / patrón del equipo** al recibirlo (selector PIN · Patrón · Contraseña · "No tiene"), obligatorio | No existe. El ingreso pide marca, modelo, serie/IMEI, falla, estado estético (texto libre) y accesorios. |
| 2 | **Checklist de entrada estructurado** por tipo de equipo: 29 ítems para celular (pantalla, Face ID, touch, bocinas, carga, proximidad, batería, WiFi/BT, "mensaje de pieza no original", etc.), cada uno con Bien / Falla / No aplica, "Marcar todo bien" y "No se pudo realizar". Sale impreso en el recibo. También hay **checklist de salida** | Solo un campo de texto libre ("Estado estético de ingreso"). Hay un control de calidad (QC) final, pero no un checklist de ingreso. |
| 3 | **Fotos del equipo al ingreso** (hasta 5): abrir cámara, subir archivo o "tomar con el celular" (QR) | No existe en reparaciones. |
| 4 | **Técnico asignado** a cada orden, visible en la lista y en el detalle | La base tiene un RPC de asignación (`active assignee`), pero ninguna pantalla lo usa. |
| 5 | **Fecha prometida de entrega** al ingresar y filtro **"Atrasados"** en Órdenes | No hay fecha prometida ni vista de atrasados. |
| 6 | **Anticipo al ingresar** la orden, en el mismo formulario | El cobro es un modal aparte, después del ingreso. |
| 7 | **Diseñador de recibos**: Recepción / Entrega / Venta, térmica 80 mm / 58 mm / Carta / Media carta, bloques que se activan y reordenan (logo, checklist, garantía, términos, firma, **QR de seguimiento**…), copias, impresión automática al crear y prueba de impresión | Reparaciones usa `window.print()` sobre la pantalla. No hay plantillas ni formato térmico. |
| 8 | **Sticker/etiqueta de la orden** para pegar al equipo | No existe. |
| 9 | **Escanear IMEI o QR de la orden** desde la lista de Órdenes | No existe (el manual también dice que el lector de códigos no funciona en el POS). |
| 10 | **"Compartir con el cliente"**: link de seguimiento desde la orden | El ERP tiene código de seguimiento y `/seguimiento` en la web, pero no un botón para compartirlo. Verificar. |
| 11 | **Bitácora por orden**: historial de cada cambio, quién y cuándo ("7 registros") | Hay auditoría global (`AuditWorkspace`), pero no una línea de tiempo dentro de la reparación. |
| 12 | **Tablero "Cotizaciones por aprobar" / "Aprobadas: listas para reparar"** en Inicio, más el modo de ingreso "Hay que revisarlo primero" o "Ya sé cuánto voy a cobrar" | El ERP tiene presupuesto y aprobación dentro de la reparación, pero no esas colas en el tablero. |
| 13 | **Tiempo en el taller** por orden (ej. "0 h 3 min", "Tiempo final en el taller") | No existe. |

### Prioridad media (dinero y gestión)

| # | Función en Orvii | Situación en el ERP |
|---|---|---|
| 14 | **Varias cuentas de dinero**: cajas, bancos y billeteras digitales (Mercado Pago) con saldo cada una, **trasladar dinero** entre ellas, "corregir saldo inicial" | El ERP maneja turnos de caja con arqueo ciego (mejor control del efectivo), pero no cuentas bancarias ni billeteras con saldo, ni traslados caja → banco. |
| 15 | **Forma de pago → banco destino** (cada cobro con tarjeta o transferencia cae en el banco elegido) | No existe. |
| 16 | **Cierre del día** con vendido, costo, ganancia, gastos, nota del día, **impresión** y **envío por WhatsApp** | El ERP cierra turnos de caja, pero no tiene un resumen diario de ganancia ni lo envía por WhatsApp. |
| 17 | **Compras de repuestos por orden**: proveedor, costo y **foto de la factura**, descontado de la caja o banco | El ERP descuenta repuestos del stock (`RepairPartModal`), pero no tiene compra puntual con foto de factura. |
| 18 | **Ganancia por orden** (total cobrado − costos), visible solo para quien tiene permiso de ver costos | Verificar: el ERP tiene costo de mano de obra y repuestos, pero no un resumen de ganancia por orden. |
| 19 | **Reportes** por período (7 a 180 días, este mes, personalizado) con pestañas Resumen · Dinero · Equipos · Reparaciones · Crecimiento · **Técnicos** · Cierres; ticket promedio; "dinero en el taller por entregar"; aviso de órdenes sin costo cargado | El ERP tiene contabilidad y exportes, pero no reportes de técnicos, de crecimiento ni de dinero en el taller. |
| 20 | **Importar clientes desde Excel** | No existe. |
| 21 | **Créditos pendientes / "Por cobrar"** en Inicio y Clientes | El ERP tiene cuentas corrientes y financiaciones (más completo); solo falta el aviso en el tablero. |

### Prioridad baja (detalles y configuración)

| # | Función en Orvii | Situación en el ERP |
|---|---|---|
| 22 | **Dólar blue en Inicio** con variación diaria (se actualiza cada 15 min) | El ERP tiene cotizaciones cargadas, pero no la muestra en el tablero. |
| 23 | **Días de garantía por defecto** configurables (editables en cada orden) | El ERP los pide en la entrega (el manual fija 90 días). Falta solo el valor por defecto. |
| 24 | **Cumpleaños del cliente** (para saludos o promociones) | No existe. |
| 25 | **Tipos de equipo editables** ("Agregar tipo de equipo"), con iconos | Lista fija en el código. |
| 26 | **Prefijo y numeración de órdenes por sucursal** (PRI-00001, "seguir desde el número") | Verificar: el ERP usa `order_code`, pero no hay pantalla de configuración. |
| 27 | **Términos de recepción** editables que salen en el recibo | El ERP tiene términos de garantía en la entrega, pero no de recepción. |
| 28 | **Recordatorio de seguimiento** (opción de la orden) | No existe. |
| 29 | **Temas de color** (Orvii, Océano, Carbón, Vino, Atardecer), modo claro/oscuro y **sonido de avisos** | No existe. |
| 30 | **Mini página pública del taller** (orvii.app/nictech): texto, redes, galería de Instagram y **horarios de atención** con horario cortado | NicTech ya tiene una web completa; solo faltan los horarios de atención configurables. Hoy esa página da "no disponible". |
| 31 | **Módulos que se prenden y apagan** (Dinero, Inventario, Sucursales, checklist, compras, dólar blue…) | El ERP tiene navegación configurable y perfiles de módulos; está cubierto. |

## 3. Lo que el ERP tiene y Orvii NO

Sirve para no perder de vista que el ERP ya es mucho más grande:

- POS de mostrador con variantes, promociones y descuento atómico de stock (en Orvii "Venta" está como Próximamente).
- Catálogo con costos en USD, reglas de precio y publicación en la tienda web.
- Pedidos online de Mercado Pago con validación de DNI al retirar.
- Stock con reservas, ubicaciones e ingresos de mercadería; compras a proveedores con cuenta corriente.
- Turnos de caja con **arqueo ciego**.
- Cuentas corrientes de clientes y financiación en cuotas.
- Presupuestos comerciales con vencimiento.
- Armados de PC y equipos usados en parte de pago (trade-ins).
- Contabilidad (plan de cuentas, períodos, asientos).
- Documentos y comprobantes; WhatsApp vía Evolution API.
- Roles (Administrador, Encargado, Vendedor, Técnico) y auditoría inmutable.
- Control de calidad final obligatorio antes de entregar.

## 4. Recomendación

El cliente usa Orvii por la **experiencia del mostrador del taller**, no por la gestión. Para reemplazarlo, alcanza con cerrar la brecha de la orden de reparación, en este orden:

1. **Ingreso de reparación completo**: contraseña o patrón, checklist estructurado por tipo de equipo (plantillas editables), fotos (Supabase Storage), técnico asignado (el RPC ya existe), fecha prometida y anticipo en el mismo formulario.
2. **Impresión**: recibo térmico de 80/58 mm para recepción y entrega con QR de seguimiento, más el sticker de la orden.
3. **Lista de órdenes**: filtros "Atrasados" y "Por cobrar", tiempo en el taller y búsqueda por IMEI o QR.
4. **Bitácora en el detalle** y botón "Compartir con el cliente".
5. **Dinero**: cuentas banco y billetera con traslados, forma de pago → banco, y cierre del día con WhatsApp.
6. Reportes de técnicos y crecimiento, importación de clientes desde Excel y dólar blue en el tablero.
