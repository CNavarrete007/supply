# Cotizaciones · Control interno de la cotización al cliente (30 nov 2026)

Autorizado por el usuario: «Revisión y autorización» (las personas asignadas en «Revisó» y «Autorizó» de la tarjeta 6 registran
su revisión y su autorización), con **tres personas distintas** y marca de **BORRADOR** en el formato. El **envío al cliente,
su decisión, la adjudicación y la OC siguen bloqueados**.

## Flujo

| Paso | Quién | Dónde | Estatus que deja |
|---|---|---|---|
| Borrador | Cualquier Master Admin (tarjeta 6) | Tarjeta 6 | «Borrador» (se edita) |
| **Validar comprador** | El **Comprador** asignado | Tarjeta 8 (VALIDAR COMPRADOR) o 9 | «En revisión interna» (ya no se edita) |
| **Registrar revisión** | Quien está asignado en **Revisó** | Tarjeta 9 | «En revisión interna» · aprobación interna «Revisada» |
| **Autorizar** | Quien está asignado en **Autorizó** | Tarjeta 9 | «Autorizada internamente» |
| **Devolver a borrador** (con motivo) | Comprador, Revisó o Autorizó asignados, mientras está en revisión | Tarjeta 9 | «Borrador» (vuelve a editarse; se borran revisión y autorización) |

- **Editar** (tarjeta 8 o 9) sobre una cotización en revisión interna abre directamente esta devolución para el Comprador, Revisó
  o Autorizó asignados (con la explicación «para editarla primero se devuelve a borrador»); al confirmar se abre en la tarjeta 6
  en edición (4 dic 2026).
- La tarjeta 9 muestra en cada cotización **quién sigue** («Pendiente: revisión de …») y solo le ofrece el botón a esa persona.
  El servidor lo vuelve a comprobar: la firma la hace la **sesión** de la persona asignada.
- **Segregación de funciones:** Comprador, Revisó y Autorizó deben ser tres personas distintas (se valida al guardar el borrador y
  al firmar).
- Una cotización **autorizada** ya no se devuelve ni se modifica: para cambiarla, **EDITAR** (tarjeta 8 o 9) crea una
  **nueva revisión Rev. N+1** con sus datos (también para las importadas), que vuelve a pasar por este control interno
  completo (Validar comprador → Revisó → Autorizó). La autorizada queda intacta con sus firmas. Ver `COTIZACION_CLIENTE.md`
  → «Nueva revisión desde EDITAR».
- La evaluación de la política de aprobación (nivel 1 / requiere autorización adicional) sigue siendo informativa: en SupplyFlow
  siempre se registran las tres firmas. *Si quieres que una cotización «Nivel 1 · Solo Comprador» quede autorizada solo con la
  validación del comprador, es un ajuste aparte.*

## Firma electrónica y trazabilidad

Cada paso (salvo la devolución) inserta una fila en **`signature_evidence`**: rol (`cq_buyer`, `cq_reviewer`, `cq_approver`),
firmante, **su sesión autenticada**, fecha, constancia y la **huella SHA-256 del contenido exacto** de la cotización (importes,
condiciones, responsables y partidas; `canonicalization_version = sf-cq-sign-v1`). La revisión y la autorización comprueban que
la huella es **la misma** que validó el comprador; la autorización la guarda en `approved_content_sha256`. Además:
`workflow_events` (`cq.buyer_validated`, `cq.reviewed`, `cq.authorized`, `cq.returned` con motivo) y `audit_events`
(`customer_quote.validate_buyer|review|authorize|return`).

El **historial** de la tarjeta 9 lista las firmas internas con su huella; el formato (tarjeta 7, VER PDF y PDF descargado)
muestra «Firmado electrónicamente» solo cuando la firma está registrada.

## Marca «BORRADOR · NO VÁLIDA PARA EL CLIENTE»

El formato del cliente (tarjeta 7, VER PDF de las tarjetas 1 y 8, y el PDF descargado) lleva la marca mientras la cotización
**no esté autorizada internamente** (borrador o en revisión, también las importadas en «Borrador» o «En revisión interna»). Las
autorizadas, emitidas, enviadas o sustituidas no la llevan. Solo cambia la presentación.

## Servidor

| Método | Ruta | Detalle |
|---|---|---|
| `POST` | `/api/v1/quotes/customer-quotes/{id}/validate-buyer` | Cuerpo `{}`, `If-Match` = versión |
| `POST` | `/api/v1/quotes/customer-quotes/{id}/review` | Cuerpo `{}`, `If-Match` |
| `POST` | `/api/v1/quotes/customer-quotes/{id}/authorize` | Cuerpo `{}`, `If-Match` |
| `POST` | `/api/v1/quotes/customer-quotes/{id}/return` | Cuerpo `{"reason": "…"}` (5 a 1000), `If-Match` |

Master Admin, CSRF, `Idempotency-Key`. Errores: 428 sin If-Match, 412 versión vieja, 422 cuerpo o motivo inválido,
409 `NOT_ASSIGNED_SIGNER` (no eres la persona asignada), `INVALID_STATE` (orden de los pasos), `CONTENT_CHANGED`,
`ASSIGNEES_REQUIRED`, `IMPORTED_READ_ONLY`. Clase `CustomerQuoteApprovalRepository` (sobre `QuoteWriteBase`), cuenta
`quotewrite`. Lecturas: la lista de cotizaciones al cliente agrega `row_version`, `supplyflow`, `preparer_id`,
`reviewer_assigned(_id)`, `approver_assigned(_id)`; el detalle agrega `signatures`.

**Permisos:** la cuenta `quotewrite` pasó a **37 de tabla + 81 de columna = 118** (desde el 3 dic 2026 son **40 + 85 = 125** por la
entrega al cliente, ver `ENTREGA_CLIENTE.md`): `SELECT`/`INSERT` en `signature_evidence`
(nunca `UPDATE`/`DELETE`) y `UPDATE` de `internal_approval_status`, `legacy_status`, `reviewed_by`, `approved_by`,
`approved_content_sha256`. El control interno no escribe `document_status`, `client_decision_status`, `issued_at` ni `locked_at`;
esas columnas solo las usa la entrega al cliente (PDF oficial, envío y decisión) desde el 3 dic 2026.

## En tu PC

1. **Permisos:** vuelve a ejecutar `provision` de la cuenta `quotewrite` (agrega solo los 7 que faltan): pasos en
   `REGISTRO_COTIZACION_PROVEEDOR.md` → «Activación en la PC». `verify` debe responder `"grants": 37` y `"column_grants": 81`;
   `write-status`, `"expected_grants": 118`. (Con la entrega al cliente del 3 dic 2026: 40, 85 y 125; ver `ENTREGA_CLIENTE.md`.)
2. **Quién firma:** el Comprador, Revisó y Autorizó deben **iniciar sesión** en SupplyFlow y entrar al módulo, que hoy exige
   **Master Admin**. Si asignas a alguien sin ese acceso (p. ej. un analista contable), un Master Admin debe dárselo en
   «Usuarios y roles» (credencial temporal). Con tres personas distintas se necesitan al menos tres usuarios con acceso.

## Pruebas (base sintética)

| Prueba | Resultado |
|---|---|
| `tests/customer_quote_approval_http_check.py` (tres sesiones distintas; escribe) | 35/35 |
| `tests/frontend/customer_quote_approval_ui_e2e.cjs` (tres navegadores: tarjetas 7, 8 y 9; escribe; EDITAR → nueva revisión con conexión cortada y Reintentar) | 26/26 |
| `tests/frontend/cq_approval.test.mjs` (lógica, marca y firmas) | 5/5 |
| `tests/sql/quotes_integrity_check.sql` (incluye 5 verificaciones de firmas) | 39 verificaciones, 0 anomalías |
| `tests/quotewrite_contract_check.py` | 13/13 |

En el sandbox se agregó un tercer Master Admin sintético (`qa.admin.e@supplyflow.invalid`) para las tres firmas.
