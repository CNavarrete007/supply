# SupplyFlow — Inventario de conexión a MariaDB por módulo

**Fecha:** 23 nov. 2026 (actualizado el 24 nov. con Categorías) · **Base del análisis:** commit `c280023` (código, DDL versionado de 77 tablas y contratos de cuentas SQL) y el respaldo `supplyflow_dev.sql` del 9 nov. 2026 (77 tablas; el archivo compartido el 23 nov. es idéntico byte a byte al del 20 nov.).
**Alcance:** análisis de código y del respaldo. No se ejecutaron migraciones, grants ni escrituras. Los recuentos de datos del respaldo se guardan fuera del repositorio.

## 1. Resumen

| Estado | Módulos |
|---|---|
| **Conectados (lectura con datos reales)** | Inicio y Dashboard, Clientes, Proveedores, Suministros, Contratista, Solicitud / Requisición (6 tarjetas), Gestión del Contratista (4), Cotizaciones y Comparativo (10), Órdenes de Compra (6), Recepción y Entrega (3), Factura (3), Servicios Operativos (Dashboard, Nueva solicitud y Nuevo servicio, Matriz, Reportes), Matriz General, Reportes, Usuarios y roles, Configuración (pestañas 1 a 5, 23 nov 2026), Flujo del Proceso (7 pestañas, 23 nov 2026), campana de Notificaciones (lectura, 23 nov 2026), Portal del Cliente (vista previa interna, 23 nov 2026) |
| **Inicio y Dashboard** | Conectado (23 nov 2026) salvo 3 cifras sin fuente o regla: estatus de pago / «Pagadas» (no hay registro de pagos), ahorro potencial y costo promedio (falta la regla del original) |
| **Pendientes de autorización** | ~~Campana: marcar como leída en MariaDB~~ (habilitado el 17 dic 2026 con los avisos propios, cuenta `notifywrite`; §4.D) |
| **Guardan en MariaDB** | Clientes, Proveedores y Suministros (alta y edición; Clientes y Proveedores también eliminación lógica sin historial, 16-17 dic 2026); Contratista (datos de la empresa, 24 nov 2026); Gestión del Contratista (validación interna y estrategia, 25 nov 2026); Catálogo de categorías (alta, edición, estatus y eliminación de las nunca usadas, 24 nov 2026); Requisición RF1 (alta y edición), Crear desde historial (25 nov 2026), R2 (regularización), R3A (solicitud de modificación) y R3B (revisión independiente y retiro); Factura (registro con XML/PDF privado, edición, cancelación y eliminación lógica de las facturas de SupplyFlow, 8 dic 2026) |
| **Validan pero no guardan** | Todo lo demás: termina con «Datos validados, pero no se guardó…» |

`App.jsx` ya no muestra el aviso genérico «Módulo pendiente de integración» en ningún módulo del menú: Configuración, Flujo del Proceso y el Portal del Cliente tienen su propio aviso «solo lectura».

## 1.1 Auditoría del 23 nov 2026 (código + recorrido en vivo)

- **Recorrido** (`tests/frontend/system_audit_e2e.cjs`, solo lectura):
  - 18 módulos del menú y 87 pantallas (cada tarjeta o pestaña superior).
  - 97 respuestas de la API, todas 200.
  - Sin errores de JavaScript, sin pantallas detenidas en «Cargando» y sin avisos de «pendiente de integración» ni datos de demostración.
  - Las pestañas sin consultas propias reutilizan lo cargado al entrar al módulo.
- **Código activo**:
  - 134 archivos alcanzables desde `main.jsx`.
  - Sin `mock`/`demo`, sin `console.log` y sin guardados simulados.
  - Las listas fijas son opciones de catálogo (estatus, tipos, monedas).
- **Regresión completa**: 24 suites de interfaz, 17 HTTP, 385 pruebas unitarias e INT03-D1, todas en verde.
- **Hallazgos**:
  1. **Guardado de catálogos en la PC del usuario** (atendido el 24 nov; ver `docs/clientes/ALTA_EDICION_CLIENTES.md` § Diagnóstico):
     - El arranque de `CLAUDE.md` y `SupplyFlow-Restore-INT03.ps1` incluye `compose.supply-catalogwrite.yml` cuando existe su secreto.
     - `GET /api/v1/catalogs/write-status` diagnostica la causa.
     - Las cuatro pantallas de catálogo la avisan al abrir la ficha.
     - Antecedente: el arranque documentado en `CLAUDE.md` no incluía `compose.supply-catalogwrite.yml`, y la cuenta `supplyflow_catalogwrite_local` no está en el contrato 77/52. Sin aprovisionarla (requiere autorización), el alta y edición de Clientes, Proveedores, Suministros y (desde el 24 nov) Categorías avisa que no está habilitada y no guarda. Si ya estaba aprovisionada con 29 permisos, basta volver a ejecutar `provision` para agregar los 4 de Categorías (`docs/categorias/ALTA_EDICION_CATEGORIAS.md`).
  2. **Código sin uso, sin efecto en la operación (eliminado el 23 nov, a petición del usuario):**
     - 8 vistas antiguas con datos de demostración (unas 15,800 líneas) y `src/views/clients/clientWriteApi.js`.
     - El estado `quotes` que `App.jsx` guarda en `localStorage` y que ningún módulo usa.
     - El estado de ejemplo que `ContractorManagement.jsx` conserva sin mostrarlo (partidas y 2 validaciones ficticias).
     - Los textos `saveAlert` de Configuración.
  3. **Botón «PORTAL» de la Matriz de clientes.** Abre el módulo Portal del Cliente (el acceso con número y clave).
  4. **Endpoints de detalle no usados por ninguna pantalla** (lecturas adicionales, sin riesgo): `reception/receipts/{id}`, `quotes/supplier-quotes/{id}`, `quotes/rfq-requisitions/{id}` y `requisition-changes/candidates`.
  5. **Permisos.** El servidor solo distingue `master_admin`; los permisos por sección (`role_permissions`, `user_permissions`) se leen pero no se aplican.
  6. **Historial de Git.** Conserva los datos reales que traía `ClientPortal.jsx` (retirados del código el 23 nov).

## 1.2 Mapa de clases conectadas al Backend (24 nov 2026)

Detalle en `docs/bd/MAPA_CLASES_BACKEND.md`, generado con `tests/class_connection_audit.py`.

- **Rutas:** 117/117 con controlador y método existentes.
- **Clases PHP:** 81, ninguna huérfana.
- **Frontend:** 134 archivos JS/JSX alcanzables desde `src/main.jsx`.
- **Permisos SQL:** las tablas que lee y escribe cada clase están concedidas a su cuenta.
- **Verificación en vivo** (sandbox sintético): 113/117 rutas recibieron peticiones reales y 106 las originó la interfaz, sin respuestas 5xx.
- **Sin pantalla:**
  - Las 3 escrituras R3C2/R3C3, bloqueadas por política.
  - 4 consultas que responden 200 (`health`, `candidates`, el CSV de analítica y la lista de borradores v0.7).
- **Retirado:** la vista genérica `CatalogReadOnly`, que ninguna pantalla mostraba.

## 2. Cuentas SQL

| Cuenta SQL (overlay) | Qué puede escribir | La usan |
|---|---|---|
| `supplyflow_api_local` (base) | Nada: `SELECT` sobre el esquema | Todas las consultas de lectura |
| `supplyflow_auth_local` (`compose.supply-auth.yml`) | `auth_sessions`, `audit_events` (+2 columnas de revocación) | Inicio y cierre de sesión |
| `supplyflow_catalogwrite_local` (`compose.supply-catalogwrite.yml`, 35 permisos) | `clients`, `suppliers`, `supplier_offerings`, `categories` (alta, edición y eliminación de las nunca usadas; lee `requisition_items` para verificar el uso), `organizations` (solo los datos de la empresa de la sesión, 24 nov), `business_entities`, `party_contacts`, `party_contact_channels`, `files`, `entity_files`, `audit_events`, `idempotency_keys` | Categorías, Clientes, Proveedores, Suministros, Contratista (datos de la empresa) |
| `supplyflow_mgmtwrite_local` (`compose.supply-mgmtwrite.yml`, 20 permisos de tabla + 13 de columna) | `requisition_reviews` (alta y columnas editables), `sourcing_plans`, `sourcing_lots`, `sourcing_lot_items`, `sourcing_lot_suppliers` (solo alta), `business_entities`, `workflow_events`, `audit_events`, `idempotency_keys`; sin DELETE | Gestión del Contratista (validación y estrategia) |
| `supplyflow_quotewrite_local` (`compose.supply-quotewrite.yml`, 40 permisos de tabla + 85 de columna = 125) | `rfqs`/`rfq_items` (alta; solo el estatus se actualiza), `supplier_quotes` y `supplier_quote_items` (alta y columnas editables), `files`/`entity_files` (PDF privado; `file_role` para el historial), `customer_quotes`/`customer_quote_versions`/`customer_quote_items` (alta del borrador interno y UPDATE solo de sus columnas de datos e importes), eventos, bitácora e idempotencia. Control interno (`signature_evidence`, 5 columnas de aprobación) y entrega al cliente (PDF oficial, envío y decisión: `customer_quote_decisions` y 4 columnas de emisión/envío/decisión, solo cotizaciones de SupplyFlow). Sin `DELETE`; no escribe adjudicaciones ni OC | Cotizaciones › RFQ (tarjetas 2 y 3), Registro de cotización (tarjeta 4), cotización al cliente (tarjeta 6), control interno (8 y 9) y entrega al cliente (7 y 9) |
| `supplyflow_servicewrite_local` (`compose.supply-servicewrite.yml`, 18 permisos de tabla, sin columna ni DELETE; 2 dic 2026) | `requisitions`/`requisition_items`/`requisition_revision_snapshots` (alta de la requisición maestra de servicio, ruta `service`) y `service_orders` (alta del expediente), con `business_entities`, `workflow_events`, `audit_events` e `idempotency_keys`; lee clientes, tipos de servicio, proveedores, OC y monedas. No edita ni elimina servicios. Ver `docs/servicios/GUARDADO_SERVICIOS.md` |
| `supplyflow_powrite_local` (`compose.supply-powrite.yml`, 19 permisos de tabla, sin columna ni DELETE; 7 dic 2026, ampliada el 8 dic) | El alta de la **solicitud de modificación de OC** (`purchase_order_modification_requests`, pendiente) con `business_entities`, `workflow_events` (historial de la OC), `notifications` (a quien autoriza), `audit_events` e `idempotency_keys`; y las **firmas «Compró / Comprador», «Preparó» y «Autorizó»** de la tarjeta 6 como evidencia (`files` + `signature_evidence`, a nombre de la persona asignada en la OC, sin reemplazar una existente; «Autorizó» solo en OC ya autorizada; lee `purchase_order_items` solo para la huella del contenido). Lee OC, usuarios, personas y organización. **Sin INSERT/UPDATE en `purchase_orders`**: no aprueba, no genera Rev. N, no edita ni elimina OC. Ver `docs/ordenes-compra/SOLICITUD_MODIFICACION.md` |
| `supplyflow_receptionwrite_local` (`compose.supply-receptionwrite.yml`, 30 permisos de tabla: 17 SELECT, 12 INSERT, UPDATE solo `idempotency_keys`; sin columna ni DELETE; 8 dic 2026) | Alta de la **recepción por partida** (`goods_receipts` `line_items`, `goods_receipt_items`) y del **formato de entrega firmado y bloqueado** (`deliveries`, `delivery_items`, `delivery_sources`, dos `signature_evidence`), con fotografías y firmas en `files`/`entity_files` (almacenamiento privado `supplyflow_reception_private_v1`), `business_entities`, `workflow_events`, `audit_events` e `idempotency_keys`; lee OC, requisiciones, clientes y usuarios. **Sin INSERT/UPDATE en `purchase_orders` ni `purchase_order_items`** | Recepción y Entrega, tarjetas 1 y 2 (`docs/recepcion/GUARDADO_RECEPCION_ENTREGA.md`) |
| `supplyflow_invoicewrite_local` (`compose.supply-invoicewrite.yml`, 23 permisos de tabla + 20 de columna = 43: 14 SELECT, 8 INSERT, UPDATE de tabla solo `idempotency_keys`; sin DELETE; 8 dic 2026) | Alta de la **factura** (`business_entities` `invoice`, `invoices` `sf-inv-v1`, `invoice_purchase_orders`) con su XML/PDF/imagen en `files`/`entity_files` (almacenamiento privado `supplyflow_invoice_private_v1`), `workflow_events`, `audit_events` e `idempotency_keys`, en una sola transacción. **Edición** (UPDATE solo de 16 columnas de `invoices`; un archivo nuevo crea otra revisión), **cancelación** (`status_code`) y **eliminación lógica** (`business_entities.archived_at`, `row_version`, `updated_at`, `updated_by`) solo de facturas creadas en SupplyFlow; las importadas son de consulta. Lee requisiciones, OC, clientes, acuses y usuarios. No escribe OC, recepciones, entregas ni acuses | Factura, tarjetas 1 y 2 (`docs/facturas/GUARDADO_FACTURAS.md`) |
| `supplyflow_useradmin_local` (`compose.supply-useradmin.yml`, 44 permisos: 25 de tabla y 19 de columna; 18 el 25 nov 2026, 38 el 9 dic 2026, 44 el 10 dic 2026; **46** con la migración U1: +SELECT `contractor_companies`, +UPDATE `people.contractor_company_id`; **47** con U2: +UPDATE `people.contractor_is_organization`) | `users` (INSERT; UPDATE solo por columna: `password_hash`, `credential_state`, `access_enabled`, `updated_at`, `row_version`, `login_email`, `normalized_login_email`, `status_code`), `people` (INSERT; UPDATE por columna: nombre, puesto, correo, teléfono, `active`, `photo_file_id`, `updated_at`), `user_roles`, `user_permissions` (excepciones por usuario), `permissions` (solo los 9 códigos administrados), `files` (fotografía privada `supplyflow_user_photo_v1`), `auth_sessions` (revocar), `roles` (INSERT, DELETE; UPDATE solo `name` y `description`), `role_permissions` (INSERT, DELETE), `audit_events`, `idempotency_keys`. Sin DELETE en `users`, `people`, `files` ni `permissions` | Usuarios y roles: segundo Master Admin y cambio de contraseña (25 nov 2026); alta y actualización de usuarios con credencial temporal, rol, permisos y fotografía (9 dic 2026, `docs/usuarios/ALTA_USUARIOS.md`); bloquear, activar y eliminar **lógicamente** (`status_code='deleted'`, sin historial) desde la matriz (10 dic 2026, mismos 38, `docs/usuarios/BLOQUEAR_ACTIVAR_ELIMINAR.md`); guardar, editar y eliminar roles (10 dic 2026, 44, `docs/usuarios/ROLES.md`); empresa / contratista de cada persona (10 dic 2026, migración U1, 46; la organización como opción propia con U2, 47, `docs/usuarios/EMPRESA_CONTRATISTA.md`) |
| `supplyflow_portal_local` (`compose.supply-portal.yml`, 16 permisos: 10 de tabla + 6 de columna; sin DELETE; 16 dic 2026) | `portal_access_tokens` (alta de la clave; UPDATE solo `revoked_at`, `last_used_at`), `clients` (UPDATE solo `portal_enabled`, `portal_locked`), `auth_sessions` (alta de la sesión del cliente; UPDATE solo `revoked_at`, `revocation_reason`), `audit_events`, `idempotency_keys`; lee `business_entities`. Sin acceso a usuarios, roles, organizaciones, archivos ni tablas comerciales | Clientes (panel «Portal del cliente») y acceso del cliente en `/portal` (`docs/clientes/PORTAL_CLIENTE.md`) |
| `supplyflow_reqwrite_local` (`compose.supply-reqwrite.yml`) | Borradores v0.7: `requisitions`, `requisition_items`, snapshots, `workflow_events`, `document_sequences` | `requisitions/drafts` |
| `supplyflow_recovery_local` (`compose.supply-recovery.yml`, contrato 52) | Requisiciones RF1, R2, R3A/R3B/R3C1 y bitácoras R3C2/R3C3 | Requisición y Control de cambios |

Rutas de escritura en `backend/app/Config/Routes.php` (33): login/logout; `auth/password/change`; `users/{id}/access`; `catalogs/clients`, `catalogs/suppliers` y `catalogs/supplier-offerings` (POST/PUT); `catalogs/categories` (POST/PUT/DELETE); `contractors/{id}` (PUT, datos de la empresa); `requisitions/drafts` (POST/PUT); `recovery/requisitions` (POST/PUT), `recovery/requisitions/from-history` (POST) y `regularization` (POST); `recovery/.../changes` (crear, `decision`, `withdraw`, `commercial-reconciliation`, `commercial-executions` y su `review`); `contractor-management/validations` (POST/PUT) y `contractor-management/strategy/{id}` (PUT); `quotes/rfqs` (POST) y `quotes/rfqs/{id}/mark-sent` (POST); `quotes/supplier-quotes` (POST/PUT, registro de la cotización del proveedor).

Desde el 11 dic 2026 el servidor **aplica la configuración de cada rol** (`role_permissions`: `section.<clave>` para ver y `role.edit_records` para guardar; `ModuleAccess`); Master Admin conserva todo y las operaciones de Usuarios y roles, firmas a nombre de otra persona, revisiones independientes y control interno de la cotización siguen siendo suyas. Un rol sin configuración conserva el menú completo (los módulos le responden 403). Los roles del sistema original (Administrador, Compras, Operaciones y Consulta) se configuran con «Editar» en la tarjeta 3. Los permisos por documento de cada usuario (`user_permissions`) se leen pero aún no se aplican (`docs/usuarios/PERMISOS_POR_ROL.md`).

Tablas del DDL que ninguna pantalla consulta todavía: `units`, `contracts`, `projects`, `customer_quote_adjustments`, `delivery_item_allocations`, `outbox_messages`, `email_delivery_logs`, `ai_runs`, `import_batches`, `import_records`, `import_issues`, `legacy_id_map`. `notifications` la leen la campana (23 nov) y Órdenes de Compra (no leídas de OC).

## 3. Inventario módulo por módulo

Leyenda: **Real** guarda en MariaDB · **Bloqueada** valida y no guarda · **Demo** datos fijos en el código · **N/A** no requiere guardar.

| Módulo | Sección o tarjeta | Lectura de BD | Escritura | Tablas | Qué falta |
|---|---|---|---|---|---|
| Inicio y Dashboard | KPIs de requisiciones, estatus, alertas, importes, clientes, provisionales, Change Requests, segregación de funciones | Sí (`analytics/overview`, `recovery`) | N/A | `requisitions` y documentos del proceso | — |
| Inicio y Dashboard | Servicios, Service-to-Cash (8 etapas), Service Fee, abastecimiento por lotes, proveedores con mayor actividad y evaluados, recompra (rutas y políticas), enmiendas de OC, compradores, segregación de funciones de OC, facturación por moneda | Sí (23 nov 2026): bloques ampliados de `analytics/overview` | N/A | `service_orders`, `customer_quote_versions.service_fee_*`, `sourcing_*`, `rfqs`, `supplier_quotes`, `awards`, `requisition_items.repeat_*`, `clients.repeat_*_policy`, `purchase_orders`, `purchase_order_modification_requests`, `requisition_reviews`, `invoices` | — |
| Inicio y Dashboard | Estatus de pago / «Pagadas»; ahorro potencial y costo promedio | **No** | N/A | — | Pagos: definir su registro (DDL nuevo, requiere autorización). Ahorro y costo promedio: compartir la regla de comparación del sistema original |
| Flujo del Proceso | Mapa, flujo de servicios, detalle por etapa, comercial, rutas especiales, matriz, indicadores | **Sí** (23 nov): procesos por etapa, KPI y cuellos de botella reales | N/A (solo consulta) | Documentos de cada etapa | Ver §4.B; tiempo en etapa pendiente |
| Portal del Cliente | Acceso y seguimiento | **Acceso del cliente en `/portal`** (16 dic) con solo sus datos; desde el módulo se abre en otra pestaña (17 dic) | **Real** (16 dic 2026): clave generada por el sistema desde Clientes; sesión propia del cliente (solo consulta) | `clients`, requisiciones y documentos filtrados por cliente; `portal_access_tokens`, `auth_sessions` | Cuenta `portal` (16); ver §4.E y `docs/clientes/PORTAL_CLIENTE.md` |
| Campana (encabezado) | Notificaciones | **Sí** (23 nov): las del usuario en sesión | **Sí** (17 dic): avisos propios y marcar como leídas (cuenta `notifywrite`, 7 permisos) | `notifications` | Ver §4.D |
| Clientes | Alta y edición; eliminar; importar; clave del portal | Sí | **Real** (eliminar lógico sin historial e importación, 16 dic 2026) | `clients`, contactos, `business_entities.archived_at`; `portal_access_tokens` | Eliminar e importar con `catalogwrite` (35); clave del portal con `portal` (16). Restaurar un eliminado sigue bloqueado |
| Proveedores | Alta, edición y eliminar (lógico, sin historial, 17 dic 2026) | Sí (`DELETE /catalogs/suppliers/{id}`) | **Real** | `suppliers` y contactos; `business_entities.archived_at` | Guardar la importación sigue bloqueado (`docs/proveedores/ELIMINAR_PROVEEDORES.md`) |
| Suministros | Alta y edición | Sí | **Real** | `supplier_offerings` | Eliminar sigue bloqueado |
| Contratista | Datos de la empresa (EDITAR) | Sí (`contractors/{id}`) | **Habilitada (24 nov 2026)** | `organizations`, `files` | Hecho: `PUT` con la cuenta `catalogwrite` (35 permisos). En la PC: aprovisionada con 35 el 25 nov (PASS) y guardado comprobado. Registrar otras empresas, estatus y baja siguen bloqueados; los formatos impresos usan la identidad fija |
| Contratista | Personal | Sí | Lectura por empresa (U1/U2, 10 dic 2026) | `people` (`contractor_company_id`, `contractor_is_organization`), `users`, `user_roles` | Con U1 cada empresa registrada lista a las personas asignadas en Usuarios y roles («Empresa / contratista»); el contratista activo, a las de uso general (con U2, solo a las asignadas a la organización, con `general_use`). Se asigna desde la ficha del usuario (`users[/{id}]`, campo `company`) |
| Requisición | Registro | Sí | **Real** (RF1) | `requisitions`, `requisition_items` | — |
| Requisición | Sin requisición / Regularización | Sí | **Real** (R2) | `requisitions` y evidencias | — |
| Requisición | Matriz | Sí | N/A (SOLICITAR MODIFICACIÓN es R3A real) | — | — |
| Requisición | Catálogo de categorías | Sí (`catalogs/categories`) | **Habilitada (24 nov 2026)** | `categories` | Hecho: `POST`/`PUT`/`DELETE` con la cuenta `catalogwrite` (hoy 35 permisos). En la PC: 35 permisos desde el 25 nov (PASS) |
| Requisición | Crear desde historial | Sí (`requisition-history/catalog`, `recovery/requisitions/from-history`) | **Real (25 nov 2026)** | `requisitions` (`history_based`, `repeat_policy_snapshot`), `requisition_items` (`history_*`, `repeat_*`, `fixed_client_*`) | Hecho con la cuenta `recovery` (sin permisos nuevos). Reglas de ruta por interpretación documentada (sin fuente del Apps Script): `docs/requisicion/CREAR_DESDE_HISTORIAL.md` |
| Requisición | Control de cambios | Sí (`requisition-changes`) | **Real**: R3A, R3B y retiro; R3C2/R3C3 solo consulta | `requisition_change_*` | Escrituras R3C2/R3C3 bloqueadas; la revisión independiente requiere un segundo Master Admin activo (en la PC solo hay 1 con credencial). R3B no aplica cambios a requisiciones editadas en Registro o regularizadas (`SNAPSHOT_NUMBER_OCCUPIED`, conciliación R2/R3 pendiente) |
| Gestión del Contratista | Registro de validación | Sí (`contractor-management/validations`) | **Real (25 nov 2026)** | `requisition_reviews`, `workflow_events` | Hecho con la cuenta `mgmtwrite` (alta con folio SCI y edición de las registradas en SupplyFlow; cualquier Master Admin valida). En la PC falta aprovisionar la cuenta (requiere autorización): `docs/gestion-contratista/GUARDADO_VALIDACION_ESTRATEGIA.md` |
| Gestión del Contratista | Estrategia y lotificación | Sí (`contractor-management/strategy/{id}`) | **Real (25 nov 2026)** | `sourcing_plans`, `sourcing_lots`, `sourcing_lot_items`, `sourcing_lot_suppliers` | Hecho: plan versionado con la cuenta `mgmtwrite`. «Abrir siguiente RFQ» sigue bloqueado (emisión de RFQ) |
| Gestión del Contratista | Matriz y Reglas | Sí | EDITAR real (tarjeta 1); eliminar y fuente de costo bloqueados | `requisition_reviews`, `organization_settings` | Editar reglas depende de Configuración |
| Cotizaciones | Solicitud a proveedores (tarjeta 2) y Marcar enviada (tarjeta 3) | Sí (`quotes/rfqs`) | **Real (26 nov 2026)** | `rfqs`, `rfq_items`, `workflow_events` | Hecho con la cuenta `quotewrite`: RFQ con folio RFQ-AAAA-NNNN en Borrador o Enviada y Borrador → Enviada; sin envío de correos. En la PC falta aprovisionar la cuenta (requiere autorización): `docs/cotizaciones/REGISTRO_COTIZACION_PROVEEDOR.md` |
| Cotizaciones | Registro de cotización (tarjeta 4) y EDITAR desde la matriz interna (tarjeta 11) | Sí (`quotes/supplier-quotes`) | **Real (26 nov 2026)** | `supplier_quotes`, `supplier_quote_items`, `files`, `entity_files`, `workflow_events` | Hecho con la cuenta `quotewrite` (registro interno contra RFQ existente, folio COT, PDF privado; edición de las registradas sin adjudicar). En la PC falta aprovisionar la cuenta (requiere autorización): `docs/cotizaciones/REGISTRO_COTIZACION_PROVEEDOR.md` |
| Cotizaciones | Cotización formal al cliente (tarjeta 6) como **borrador interno** | Sí (`quotes/customer-quotes`) | **Real (26 nov 2026)** | `customer_quotes`, `customer_quote_versions`, `customer_quote_items`, `workflow_events` | Hecho con la cuenta `quotewrite`: folio COT-AAAA-NNNN, Rev. 0, estatus Borrador; importes recalculados por el servidor desde la adjudicación/oferta registrada; un borrador por requisición, edición con If-Match. La revisión y autorización internas (tarjetas 8-9) y la entrega al cliente (tarjetas 7 y 9) tienen sus propias filas. Permisos vigentes de la cuenta: 125 |
| Servicios Operativos | + Nueva solicitud (requisición maestra de servicio) y Nuevo servicio (expediente) | Sí (`services/requisitions`, `services`) | **Real (2 dic 2026)** | `requisitions` (ruta `service`), `requisition_items`, `requisition_revision_snapshots`, `service_orders`, `workflow_events`, `audit_events` | Cuenta `servicewrite`; adjuntos y editar/eliminar desde la Matriz siguen pendientes |
| Contratista | Alta de empresas contratistas («Guardar contratista» sin EDITAR) y su edición | Sí (`POST /contractors`, `PUT /contractors/{id}`) | **Real (3 dic 2026)** | `contractor_companies` (migración C1), `files`, `audit_events` | Cuenta catalogwrite (+3 permisos opcionales); estatus, activar otra empresa, baja y personal siguen pendientes |
| Cotizaciones | Control interno de la cotización al cliente (tarjetas 8 y 9): validar comprador, revisar, autorizar, devolver | Sí (`quotes/customer-quotes/{id}/…`) | **Real (30 nov 2026)** | `customer_quote_versions` (columnas de aprobación interna), `signature_evidence`, `workflow_events` | Firma con la sesión de la persona asignada y huella SHA-256; tres personas distintas. En la PC falta re-aprovisionar a 118 |
| Cotizaciones | Entrega al cliente (Fase 1): PDF oficial (tarjeta 7), registro del envío y decisión del cliente (tarjeta 9) | Sí (POST `quotes/customer-quotes/{id}/issue`, `/send`, `/decision`; GET `/issued-document` y `/decision-evidence`) | **Real (3 dic 2026)** | `customer_quote_versions` (`document_status`, `client_decision_status`, `issued_at`, `locked_at`), `customer_quote_decisions`, `entity_files`, `workflow_events`, `audit_events` | Solo cotizaciones creadas en SupplyFlow y su revisión vigente; Master Admin, CSRF, Idempotency-Key, If-Match. SupplyFlow no envía correos. PDF y evidencias en el volumen `supply_supplyflow_api_writable`. En la PC: re-aprovisionar `quotewrite` a 125 (ver `docs/cotizaciones/ENTREGA_CLIENTE.md`) |
| Cotizaciones | Demás tarjetas (selección preliminar del comparativo, tarjeta 5; adjudicación definitiva, tarjeta 10) | Sí | Bloqueada (**comercial**) | `rfqs`, `rfq_items`, `supplier_quotes*`, `awards`, `approval_policy_versions` | Fase 2 (tarjeta 10, condicionada a la aprobación del cliente) y Fase 3 (tarjeta 5, con migración C2 autorizada) |
| Órdenes de Compra | Emisión, matriz, autorización, enmiendas, revisión, formato | Sí | **Reales con la cuenta powrite: la solicitud de modificación (7 dic 2026) y las firmas «Compró», «Preparó» y «Autorizó» del formato (evidencia; desde el 8 dic 2026)**; lo demás bloqueado (**comercial**) | `purchase_orders*`, `purchase_order_modification_requests`, `signature_evidence` | Endpoints, segregación de funciones, firmas y archivos privados |
| Recepción y Entrega | Recepción, entrega, matriz | Sí | **Reales con la cuenta receptionwrite (8 dic 2026): recepción por partida con fotografías (tarjeta 1) y formato de entrega firmado y bloqueado con fotografías (tarjeta 2)**; la OC no cambia; editar, cancelar o eliminar registros guardados sigue bloqueado | `goods_receipts*`, `deliveries`, `delivery_*`, `signature_evidence`, `entity_files` | Cantidades acumuladas por serie, saldo por partida, evidencias privadas |
| Factura | Registro, edición, cancelación, eliminación y archivo; acuse | Sí (`POST /invoices`, `PUT /invoices/{id}`, `PATCH /invoices/{id}/cancel`, `DELETE /invoices/{id}`, `GET /invoices/{id}/file`) | **Real con la cuenta invoicewrite (8 dic 2026)**: registro con XML/PDF privado, edición con versión, cancelación con motivo y eliminación lógica, solo facturas de SupplyFlow (`sf-inv-v1`); las importadas son de consulta. Acuses, pagos y conciliación siguen sin escritura | `invoices`, `invoice_purchase_orders`, `files`, `entity_files`, `business_entities` (`archived_at`) | Master Admin, CSRF, Idempotency-Key, If-Match; SupplyFlow no valida ante el SAT |
| Servicios Operativos | Dashboard y encabezado «Servicios configurados» | Sí (`services/matrix`, `services/new-request`) | N/A | `service_orders`, `service_types` | — |
| Servicios Operativos | Nueva solicitud y Nuevo servicio | Sí (`services/new-request*`, `recovery/catalogs`, `recovery/folio`) | Bloqueada | `requisitions` (`route_code 'service'`), `requisition_items`, `service_orders`, `files`, `entity_files` | Endpoint de la requisición maestra (cuenta `recovery` + `SELECT service_types`) y del expediente (`INSERT service_orders`, evidencias privadas); capturas de «Datos específicos» de 5 tipos |
| Servicios Operativos | Matriz y Reportes | Sí | Bloqueada | `service_orders` | Edición y borrado dependen del endpoint anterior |
| Matriz General y Reportes | Consolidado | Sí | N/A | — | — |
| Usuarios y roles | Acceso y rol Master Admin (habilitar, restablecer contraseña temporal, retirar) y cambio de contraseña | Sí (`users/{id}/access`, `auth/password/change`) | **Real (25 nov 2026)** | `users` (columnas de credencial y acceso), `user_roles`, `auth_sessions` | Cuenta `useradmin` dedicada; reautenticación, motivo, nunca la propia cuenta, temporal de 72 h y cambio obligatorio: `docs/usuarios/SEGUNDO_MASTER_ADMIN.md`. Desde el 10 dic 2026 el panel de la ficha se retiró: lo mismo se hace con «Guardar usuario» (`users/{id}`); `users/{id}/access` queda en la API sin pantalla |
| Usuarios y roles | Alta/edición de fichas (9 dic 2026), bloquear/activar/eliminar desde la matriz (10 dic 2026), guardar/editar/eliminar roles con su configuración de secciones (10 dic 2026) y empresa / contratista de cada persona (10 dic 2026, migración U1) | Sí (`users[/{id}]`, `users/{id}/status`, `roles[/{code}]`; catálogo `users/companies`) | **Real** | `people` (incl. `contractor_company_id`), `users`, `user_roles`, `user_permissions`, `roles`, `role_permissions`, `files` | Cuenta `useradmin` (44; 46 con U1; 47 con U2). Los permisos por sección del rol **se aplican** (11 dic 2026). Pendiente: aplicar los permisos por documento de cada usuario (`user_permissions`, `permissions_enforced: false`) y restaurar usuarios eliminados |
| Configuración | Pestañas 1 a 5 | **Sí** (23 nov) | **Real** (14 dic 2026): cada «Guardar» guarda su pestaña; la 3 crea versiones nuevas de la política | `organization_settings`, `approval_policy_versions`, `currencies`, `units`, `document_sequences`, `email_delivery_logs`, `files`, `audit_events` | Cuenta `settingswrite` (14); ver §4.C y `docs/configuracion/GUARDADO_CONFIGURACION.md` |
| Configuración | Pestañas 6 y 7 (Respaldo y Reinicio) | No (por diseño) | **No deben conectarse** | — | 6 exporta en JSON la configuración leída y solo verifica archivos (no restaura); 7 solo limpia el almacenamiento local del navegador. Los respaldos de la base se hacen con las herramientas INT03 fuera de la interfaz |

## 4. Cómo conectar lo pendiente para que muestre datos reales

Todo lo de esta sección es **solo lectura**: se resuelve con endpoints aditivos `GET`, Master Admin, `Cache-Control: no-store`, parámetros en lista blanca (422 si no) y la cuenta `supplyflow_api_local`, que ya tiene `SELECT` sobre el esquema. **No requiere grants, migraciones ni cambios de datos.** Cada uno se entrega con pruebas unitarias, HTTP (401/403/422, sin rutas de escritura, sin ids internos) y E2E de interfaz que calcula las cifras esperadas por separado.

### A. Inicio y Dashboard — conectado el 23 nov 2026 (salvo pagos, ahorro y costo promedio)
Extender `GET /api/v1/analytics/overview` (`AnalyticsReadRepository`) con bloques nuevos que respeten los filtros actuales de periodo y cliente:
- **Servicios / Service-to-Cash y panel «Servicios Operativos»**: totales, abiertos, ejecutados, venta, costo y margen desde `service_orders`, con las mismas reglas que el Dashboard de Servicios (`dashboardModel.mjs`).
- **«Service-to-Cash · 8 etapas»**: etapa por servicio derivada de los criterios del Flujo del Proceso (datos mínimos → autorización confirmada → programado → OC vinculada o «no requiere proveedor» → ejecutado → evidencia → listo para facturar → factura). Las reglas se toman de esos criterios; los casos ambiguos se confirman con el Apps Script.
- **Service Fee**: versiones vigentes de `customer_quote_versions` con `service_fee_enabled`, suma de `service_fee_total_amount` por moneda y cuántas están aprobadas por el cliente (`client_decision_status` / `customer_quote_decisions`). `QuoteReadRepository` ya lee esas columnas.
- **Proveedores con mayor actividad**: por proveedor, RFQs (`rfqs.supplier_id`), ofertas (`supplier_quotes`) y adjudicaciones (`awards`).
- **Recompra**: partidas de requisiciones desde historial por `repeat_client_price_mode` y `repeat_sourcing_mode` (precio respetado, por recotizar, precio comercial pendiente).
- **Enmiendas de OC**: versiones posteriores de `purchase_orders` y `purchase_order_modification_requests` (solo conteo; las escrituras siguen bloqueadas).
- **Estatus de pago**: no tiene fuente. Se queda como pendiente hasta definir cómo registrar pagos (requeriría DDL y autorización).

### B. Flujo del Proceso — conectado en lectura el 23 nov 2026
`GET /api/v1/analytics/process-flow` (Master Admin, sin parámetros, sin caché, sin grants nuevos; `ProcessFlowReadRepository`). Reemplaza los 23 contadores fijos, los KPI fijos de las 7 pestañas y la lista fija de cuellos de botella. Reglas:
- **Compra / renta (15 etapas)**: cada requisición en la etapa más avanzada con evidencia documental (`requisition_reviews`, `sourcing_plans`/`sourcing_lots`, `rfqs`, `supplier_quotes`, `awards`, `customer_quote_versions` y sus decisiones, `purchase_orders`, `goods_receipts`, `deliveries`, `invoices`). Debe ser coherente con la política de 8 etapas que el servidor ya calcula (`RequisitionRecoveryRepository::STAGES`).
- **Servicios (8 etapas)**: misma derivación que §4.A.
- Las pestañas «Matriz del proceso» e «Indicadores y cuellos de botella» toman los mismos conteos (tiempo en etapa con `workflow_events`).
- **Implementado así:** las 15 etapas afinan la política de 8 etapas (`RequisitionRecoveryRepository::stage`, la misma de la Matriz de requisiciones): 1 Solicitud; 2–3 Validación (3 si el último plan tiene lotes); 4–5 Solicitud de cotización (5 con ofertas); 6–11 Comparativo y autorización (6 sin cotización al cliente; 7–11 según el estatus de la cotización vigente, `QuoteReadRepository::STATUS_KEY`); 12 OC; 13 Recepción; 14 Entrega y aceptación; 15 Factura. Así las dos vistas siempre cuadran. Los expedientes desde historial o con control de cambios no tienen etapa inferida y se informan aparte.
- Ruta Compra/renta = requisiciones que no son de la ruta de servicios (`route_code` ≠ `service` y sin `service_orders`). Servicios = `service_orders` con las 8 etapas del Dashboard; las requisiciones de servicio sin expediente se informan aparte.
- KPI y documentos por etapa reutilizan las reglas de Cotizaciones (cotización vigente y grupos de estatus), Recepción y Entrega (OC sin recepción, desviaciones, recepciones sin entrega), Factura (listas sin factura) y el Dashboard (RFQ pendientes, recompra, enmiendas). «Ofertas insuficientes» compara las ofertas registradas con el mínimo del plan de abastecimiento, de la validación o del parámetro general `minQuotes`.
- Cuellos de botella: hasta 12 procesos abiertos por ruta, los más antiguos primero, con el motivo según su etapa.
- **Pendiente:** el tiempo en etapa requiere la regla del original sobre `workflow_events` (no se inventa). Pruebas: `tests/frontend/process_flow_model.test.mjs` (5), `tests/frontend/process_flow_ui_e2e.cjs` (26) y `tests/process_flow_http_check.py` (34; cruza cada cifra con `/recovery/matrix`, `/analytics/overview`, `/quotes/*`, `/purchase-orders`, `/reception/*`, `/invoices/requisitions` y `/requisition-changes`).

### C. Configuración (pestañas 1 a 5) — conectada en lectura el 23 nov 2026
Endpoints de solo lectura (Master Admin, sin caché, 422 ante parámetros desconocidos, sin ids internos; no requieren grants): `GET /api/v1/settings`, `GET /api/v1/settings/email-log` (`q`, `status`, `page`, `page_size` ≤ 50) y `GET /api/v1/settings/logo` (imagen verificada por firma, tamaño y SHA-256; 404 si el archivo no está en el equipo). Lee los grupos de `organization_settings` que ya existen en la base:

| Pestaña | Fuente |
|---|---|
| 1 Identidad y formatos | `legacy_branding` (empresa, nombre y lema), `legacy_localization` (idioma de documentos), `legacy_organization` (contratista activo) y logotipo (`files`) |
| 2 Matriz de parámetros | `legacy_purchasing` (moneda, IVA, prefijos REQ/OC, días de alerta, cotizaciones mínimas), `currencies`, `units`, `legacy_counters`/`document_sequences` |
| 3 Aprobaciones de cotización | `legacy_quote_policy` y `approval_policy_versions` (versión vigente) |
| 4 Condiciones de cotización | `legacy_quote_conditions` (ES/EN) |
| 5 Correos automáticos | `legacy_email` y el historial de envíos `email_delivery_logs` (paginado, sin cuerpos de correo) |

«Guardar» valida y muestra «Datos validados, pero no se guardó…» con los campos cambiados; nada se escribe. Pruebas: `tests/frontend/settings_model.test.mjs`, `tests/frontend/settings_ui_e2e.cjs`, `tests/settings_http_check.py` (con `SF_SQLQ` compara con `organization_settings` y `email_delivery_logs`).

**Escritura habilitada (14 dic 2026, autorización del usuario):** cuenta `settingswrite` (14 permisos: `UPDATE` solo de `organization_settings.settings_json/updated_at/updated_by`, `INSERT` en `organization_settings`, `approval_policy_versions`, `files`, `audit_events` e `idempotency_keys`; sin DELETE). Cada pestaña guarda solo sus claves originales con CSRF, If-Match (versión de la pestaña), Idempotency-Key y bitácora; la pestaña 3 inserta una versión nueva de la política (las anteriores no cambian) y Cotizaciones aplica la vigente más reciente. Activación en la PC: `SupplyFlow-Activate-Settings.ps1`. Guía: `docs/configuracion/GUARDADO_CONFIGURACION.md`. Pestañas 6 y 7: no se conectan.

### D. Campana de notificaciones — conectada en lectura el 23 nov 2026
`GET /api/v1/notifications` (`status` all/unread, `page`, `page_size` ≤ 50; sin caché; cuenta API con SELECT): solo las notificaciones **del usuario en sesión** (`recipient_user_id`), para cualquier usuario interno activo (no requiere Master Admin, porque cada quien ve solo las suyas). Devuelve remitente, documento ligado (tipo, id público y folio) para abrir su módulo y el resumen total / no leídas. La campana (`src/views/notifications/NotificationBell.jsx`) muestra el contador real (no leídas de MariaDB + avisos de la sesión), filtro «No leídas», «Ver más» y, aparte, los avisos de la sesión del navegador (no se guardan); se actualiza al abrirla y cada minuto.
~~Pendiente de autorización: marcar como leída.~~ **Habilitado el 17 dic 2026** («Habilitar campana», «Solo a quien lo hizo»): los avisos de las pantallas se guardan como notificaciones propias y marcar como leídas se guarda, con la cuenta `notifywrite` (7 permisos, sin DELETE; guía `docs/notificaciones/CAMPANA.md`). Pruebas: `tests/frontend/notifications_model.test.mjs` (4), `tests/frontend/notifications_ui_e2e.cjs` (19) y `tests/notifications_http_check.py` (12; aislamiento entre usuarios y, con `SF_SQLQ`, comparación con la tabla).

### E. Portal del Cliente — vista previa interna (23 nov 2026) y acceso del cliente (16 dic 2026)
**Decisiones del 23 nov 2026:** solo vista interna por ahora; en la etapa de OC el cliente ve solo folio, fechas y estatus (sin proveedor ni montos); los datos reales que traía `ClientPortal.jsx` escritos en el código se quitaron (sin reescribir el historial de Git).

**Hecho el 23 nov (vista previa interna; sin botón desde el 17 dic 2026, a pedido del usuario; los endpoints se conservan):** `GET /api/v1/portal/preview/clients`, `…/clients/{id}`, `…/clients/{id}/requisitions/{id}` y `…/clients/{id}/quotes/{id}` (Master Admin; `ClientPortalReadRepository`, todas las consultas acotadas al cliente). Muestra las requisiciones del cliente con las 8 etapas de la política del servidor (iguales a la Matriz de requisiciones), métricas, la solicitud con sus partidas, las cotizaciones **ya enviadas** al cliente (borradores, revisión interna y autorizadas → 404) con precios de venta y sin costos ni márgenes, OC (folio, fechas, estatus), recepciones, entregas, facturas y número de fotografías. El formulario de acceso ya no imprime la clave en consola y avisa que el acceso no está habilitado. Pruebas: `tests/frontend/portal_model.test.mjs` (4), `tests/frontend/portal_ui_e2e.cjs` (27) y `tests/client_portal_http_check.py` (17; aislamiento entre clientes).

**Acceso del cliente habilitado (16 dic 2026, autorización del usuario: clave «Solo generada por el sistema», «Sin vencimiento»):**
- Clave en `portal_access_tokens`: solo huella Argon2id, `expires_at` 9999-12-31, revocación al regenerar o deshabilitar. Habilitada con `clients.portal_enabled` / `portal_locked` desde el panel de la ficha de Clientes (Master Admin).
- Sesión propia del cliente (`auth_sessions` `client_id`, cookie `sf_portal` HttpOnly SameSite=Strict, 8 h), límite de 5 intentos en 15 min y bitácora (`client.portal.key_issued`, `client.portal.disabled`, `portal.login`, `portal.logout`).
- `ClientPortalController` toma el cliente **de la sesión**, nunca de la URL, y reutiliza `ClientPortalReadRepository` (cuenta API, SELECT): sin costos internos, márgenes ni datos de otros clientes.
- Cuenta `supplyflow_portal_local` (`compose.supply-portal.yml`, 16 permisos: 10 de tabla + 6 de columna; sin DELETE). Activación: `SupplyFlow-Activate-Portal.ps1`. Guía: `docs/clientes/PORTAL_CLIENTE.md`.
- Sigue bloqueado: cualquier escritura del cliente en el portal (firma de enterado, aceptar o rechazar).

## 5. Requisitos de toda escritura nueva

Mismo patrón que R2 y R3:
- Sesión y rol verificados en el servidor.
- Encabezado `X-SF-CSRF`.
- `Idempotency-Key` (tabla `idempotency_keys`).
- Concurrencia optimista con `If-Match` sobre `business_entities.row_version` (o `users.row_version`).
- Motivo obligatorio cuando aplique.
- `audit_events` en la misma transacción.
- Una cuenta SQL con los grants mínimos por módulo, en su propio overlay.
- Pruebas con datos sintéticos en el sandbox: unitarias, HTTP (401, 403, 409, 412, 422, idempotencia) y E2E de interfaz.

**Requieren autorización explícita del usuario antes de ejecutarse:**
- Cualquier `GRANT` nuevo o cuenta SQL.
- Cualquier escritura comercial: Cotizaciones, OC, Recepción, Factura, y escrituras R3C2/R3C3.
- Cualquier migración o DDL (p. ej. registro de pagos).

## 6. Orden recomendado

| Fase | Trabajo | Grants nuevos | Riesgo |
|---|---|---|---|
| **0 · Solo lectura** (sin grants) | 1. ~~Inicio y Dashboard~~ (hecho el 23 nov). 2. ~~Configuración pestañas 1 a 5~~ (hecho el 23 nov, §4.C). 3. ~~Flujo del Proceso~~ (hecho el 23 nov, §4.B). 4. ~~Campana: lectura~~ (hecho el 23 nov, §4.D) | No | Bajo |
| **1 · Operativo, no comercial** | 5. ~~Categorías~~ (hecho el 24 nov). 6. Crear desde historial. 7. Servicios: requisición maestra y expediente. 8. Gestión del Contratista: validación, estrategia y lotes. 9. ~~Configuración: escritura versionada~~ (hecho el 14 dic). 10. Usuarios y roles, con permisos por sección en el servidor. 11. ~~Notificaciones: marcar como leídas~~ (hecho el 17 dic, con los avisos propios) | Sí, por módulo | Medio; Usuarios es alto |
| **2 · Comercial** (bloqueado hasta autorizar) | 12. Cotizaciones. 13. OC. 14. Recepción y Entrega. 15. Factura (y registro de pagos si se define). 16. Escrituras R3C2/R3C3 | Sí | Alto |
| **3 · Seguridad externa** | 17. ~~Portal del Cliente: acceso externo con tokens propios~~ (hecho el 16 dic, solo consulta; la firma del cliente sigue bloqueada) | Sí | Alto |

Ya completado de la fase 0: Dashboard de Servicios (23 nov.), Control de cambios R3A/R3B (23 nov.), Inicio y Dashboard (23 nov.), Configuración en lectura (23 nov.), Flujo del Proceso (23 nov.) y la campana en lectura (23 nov.). **La fase 0 está completa.**

## 7. Código sin uso

Eliminado el 23 nov 2026:
- Las 8 vistas antiguas con datos de demostración (`Clients.jsx`, `Suppliers.jsx`, `SupplierSupply.jsx`, `Requisition.jsx`, `Quotes.jsx`, `PurchaseOrders.jsx`, `ReceptionDelivery.jsx` e `Invoice.jsx`) y `clients/clientWriteApi.js`.
- El estado `quotes` que `App.jsx` guardaba en `localStorage` (`grupo_gerez_quotes`).
- El estado de ejemplo oculto de `ContractorManagement.jsx`.
- Los textos `saveAlert` de Configuración.

Quedan en el historial de Git.

Sin uso en la interfaz desde el 17 dic 2026 (se conservan): la **vista previa interna** del Portal del Cliente (modo `preview` de
`ClientPortal.jsx`, `previewClients/previewClient/previewRequisition/previewQuote` de `src/views/portal/api.js` y los GET de solo lectura
`/api/v1/portal/preview/...` de `ClientPortalPreviewController`). El usuario pidió quitar su botón del módulo; se pueden retirar o
volver a mostrar si lo pide.
