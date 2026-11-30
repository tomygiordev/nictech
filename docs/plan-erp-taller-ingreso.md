# Plan: taller del ERP al nivel de Orvii (ingreso, impresión y lista)

Rama: `feat/erp-taller-ingreso`. Fuente: [comparativa-orvii-vs-erp.md](comparativa-orvii-vs-erp.md).

## Lo que ya existe en la base (no se rehace)

- `erp.repair_credentials` y `rotate_repair_credentials` / `get_repair_credentials`: credenciales cifradas (pgp aes256), con permiso `repairs.view_credentials` y auditoría de cada lectura.
- `erp.repair_test_templates` de tipo `intake` y `record_repair_test_run`, con resultados pass / fail / not_applicable.
- `erp.repair_media_upload_tokens`, `erp.repair_private_media` y `public.register_repair_private_media`: fotos con tokens y rutas canónicas.
- `erp.repair_assignment_events` y `assign_repair_order`: técnico asignado.
- `erp.repair_label_events` y `record_repair_label_event`: registro de impresión de etiquetas.
- `record_repair_payment`: cobros, que sirven para el anticipo.

## Etapa 1: base de datos y capa de API (Codex)

Una migración nueva, sin tocar las anteriores:

1. **Fecha prometida**: tabla append-only `erp.repair_due_date_events` y RPC `erp.set_repair_due_date(order, due_at, reason, operation_key)`, con el mismo patrón de comando idempotente.
2. **Vista `repair_orders_overview`**: se agregan al final `assigned_profile_id`, `assigned_name`, `due_at` y `has_credentials`.
3. **Llave de credenciales**: provisionar una llave activa para cada organización que no la tenga.
4. **Plantillas de checklist de ingreso por tipo de equipo** (`intake_smartphone`, `intake_notebook`, `intake_tablet`, `intake_consola`, `intake_pc` y `standard_intake` como respaldo). La de Smartphone toma los ítems de Orvii.
5. **Bucket privado de Storage** para las fotos, con políticas según `repairs.manage` y `repairs.view`.
6. Permisos: confirmar que los roles con `repairs.manage` puedan usar estas funciones.

En `apps/erp/src/features/repairs/api.ts` y `types/supabase.ts`: funciones tipadas para todo lo anterior y para listar técnicos.

## Etapa 2: interfaz (Codex)

- **Ingreso** (`RepairIntakeModal`): contraseña / PIN / patrón (grilla de 3×3) / "no tiene"; checklist por tipo de equipo con Bien / Falla / No aplica, "marcar todo bien" y "no se pudo realizar"; hasta 5 fotos; técnico; fecha prometida; y al terminar, anticipo opcional e impresión del recibo.
- **Impresión**: recibo de recepción en 80 mm, 58 mm o A4 con QR a `/seguimiento?codigo=XXXX-XXXX`, y sticker con el código de la orden. La impresora se elige en el ERP y queda guardada.
- **Lista y detalle**: columnas Técnico y "En taller"; filtros Atrasados y Por cobrar; búsqueda que acepta lo que tipea un lector de códigos; cambiar técnico y fecha; ver la contraseña (con permiso y auditado); fotos; checklist de ingreso; historial de cambios.
- **Tienda**: `/seguimiento` lee `?codigo=`.

## Etapa 3: auditoría (Claude)

Diff completo, seguridad de la SQL, `typecheck`, `vitest`, `lint`, `build` y revisión visual. Lo que falle vuelve a Codex.
