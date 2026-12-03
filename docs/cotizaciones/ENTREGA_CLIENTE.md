# Cotizaciones › Entrega al cliente (Fase 1, 3 dic 2026)

Habilita en MariaDB, **solo para cotizaciones creadas en SupplyFlow**, los tres pasos que van después de la autorización interna:

| Tarjeta | Acción | Qué guarda |
|---|---|---|
| 7 · Formato para el cliente | **Emitir PDF oficial** | El PDF que ves en pantalla, generado en el navegador, guardado privado con su SHA-256. La revisión queda bloqueada. |
| 9 · Decisión del cliente | **ENVIAR AL CLIENTE** | Registro del envío que hiciste tú (fecha, hora, medio, destinatario). SupplyFlow **no envía correos**. |
| 9 · Decisión del cliente | **REGISTRAR DECISIÓN** | Decisión del cliente (Aprobada, Solicita modificación, Rechazada) con evidencia opcional, ligada al PDF enviado. |

Siguen **bloqueadas**: la selección preliminar (tarjeta 5, Fase 3 con la migración C2), la adjudicación definitiva (tarjeta 10,
Fase 2) y las órdenes de compra. Una decisión «Aprobada» todavía no crea adjudicaciones ni OC.

## Flujo y reglas

```
Borrador → Validación del comprador → Revisión → Autorizada internamente      (tarjetas 6, 8 y 9; ya existía)
        → Emitir PDF oficial (tarjeta 7)  → Registrar envío (tarjeta 9)  → Registrar decisión (tarjeta 9)
```

- **Solo SupplyFlow y revisión vigente.** Se aceptan las versiones creadas en SupplyFlow (`calculation_version = sf-cq-v1`, sin
  `imported_at`/`legacy_id`) que sean la revisión más reciente de su familia. Las importadas del sistema original se consultan y
  descargan como copia, pero no se emiten, envían ni deciden (`IMPORTED_READ_ONLY`): su expediente original se conserva.
  Una revisión sustituida por otra más nueva responde `SUPERSEDED`.
- **En orden y una sola vez.** No se emite sin «Autorizada internamente» (`NOT_AUTHORIZED`); no se registra el envío sin PDF
  oficial (`NOT_ISSUED`, la tarjeta 9 ofrece «Ir a la tarjeta 7»); no se decide sin envío (`NOT_SENT`). Repetir un paso responde
  `ALREADY_ISSUED`, `ALREADY_SENT` o `ALREADY_DECIDED`. Una revisión admite **una** decisión; un cambio posterior se atiende con
  EDITAR (nueva revisión Rev. N+1, que vuelve a pasar por el control interno).
- **El PDF oficial corresponde a lo autorizado.** Al emitir, el servidor recalcula la huella del contenido (`sf-cq-sign-v1`) y
  exige que sea igual a la que firmó quien autorizó (`CONTENT_CHANGED` si no). Guarda los bytes exactos del PDF y su SHA-256;
  después se descarga ese mismo archivo («Descargar PDF oficial», también en el visor «Ver PDF» y en el Historial).
- **Fechas del negocio.** La fecha del envío no puede ser futura ni anterior a la emisión; la de la decisión, ni futura ni anterior
  al envío. Se usa la zona del negocio (`organizations.business_timezone`, por defecto America/Mexico_City). La hora es opcional:
  si no se declara se guarda la fecha a las 00:00 y el historial muestra solo la fecha.
- **Quién hace qué.** Registra el Master Admin con la sesión iniciada (queda su usuario y su sesión). Quien decide es el cliente
  y se guarda como lo declaras (`identity_status = declared_by_internal_user`); no es una firma del cliente.
- **Evidencia opcional** (PDF, PNG o JPG ≤ 8 MB) detectada por su contenido, no por la extensión. Rechazo o solicitud de
  modificación exigen un motivo de al menos 10 caracteres.
- **Vigencia.** Una cotización enviada y sin respuesta cuya vigencia venció aparece como «Vencida» en las tarjetas 8 y 9; se
  puede registrar la decisión (la pantalla avisa y se guarda `valid_until_exceeded`).
- **Estatus visibles.** Emitida: sigue «Autorizada internamente» con PDF oficial. Enviada: «Enviada al cliente». Decidida:
  «Aprobada», «Solicitud de modificación» o «Rechazada».

## Contratos HTTP

Escrituras: Master Admin, `X-SF-CSRF` + Origin, JSON, `Idempotency-Key`, `If-Match: "<versión>"` (la `version` del detalle o
`row_version` de la lista). Bloqueo por organización, transacción, `workflow_events` (en la requisición) y `audit_events`
(módulo `quotes`). Repetir con la misma clave devuelve la respuesta original con `replayed: true`; la misma clave con otro
cuerpo responde `IDEMPOTENCY_CONFLICT`. La interfaz conserva la clave (y el mismo PDF) si se pierde la respuesta.

| Método | Ruta | Cuerpo (todas las llaves exactas) | Respuesta 200 |
|---|---|---|---|
| `POST` | `/api/v1/quotes/customer-quotes/{id}/issue` | `{"document": {"name": "COT-….pdf", "data": "<base64 del PDF ≤ 8 MB>"}}` | `document_status: issued`, `issued_at` (UTC), `pdf_sha256`, `pdf_size`, `version` |
| `POST` | `/api/v1/quotes/customer-quotes/{id}/send` | `{"sent_date": "AAAA-MM-DD", "sent_time": "" \| "HH:MM", "channel": "email" \| "messaging" \| "in_person" \| "other", "recipient": "1-120", "recipient_contact": "≤ 254", "note": "≤ 1000"}` | `status: "Enviada al cliente"`, `client_decision_status: pending`, `sent_at`, `version` |
| `POST` | `/api/v1/quotes/customer-quotes/{id}/decision` | `{"decision": "approved" \| "change_requested" \| "rejected", "date", "time", "channel": "email" \| "portal" \| "phone" \| "meeting" \| "other", "actor": "1-120", "note", "evidence": null \| {"name", "data"}}` | `status`, `client_decision_status`, `evidence`, `valid_until_exceeded`, `version` |
| `GET` | `/api/v1/quotes/customer-quotes/{id}/issued-document` | — | El PDF oficial (`private, no-store`, `nosniff`, CSP sandbox, adjunto) |
| `GET` | `/api/v1/quotes/customer-quotes/{id}/decision-evidence` | — | La evidencia de la decisión (mismas cabeceras) |

Errores: 401 sin sesión; 403 sin Master Admin o CSRF; 404 inexistente; 428 sin `If-Match`; 412 versión vieja; 422 con
`error.field` (`body`, `document`, `sent_date`, `sent_time`, `channel`, `recipient`, `recipient_contact`, `decision`, `date`,
`time`, `actor`, `note`, `evidence`); 409 `NOT_AUTHORIZED`, `NOT_ISSUED`, `NOT_SENT`, `ALREADY_*`, `IMPORTED_READ_ONLY`,
`SUPERSEDED`, `CONTENT_CHANGED`, `DOCUMENT_QUARANTINED`, `IDEMPOTENCY_CONFLICT`; 409 `DOCUMENT_UNAVAILABLE` si el archivo
registrado no está en el equipo o no coincide con su huella.

El detalle `GET /customer-quotes/{id}` agrega `item.version`, `item.supplyflow`, `item.is_current`, `item.issued`
(`at`, `sha256`, `size`, `name`), `item.sent` (`at`, `channel`, `recipient`, `recipient_contact`, `note`, `pdf_sha256`,
`recorded_by`, `recorded_at`) y, en cada decisión, `actor`, `recorded_by`, `recorded_at`, `has_evidence`, `evidence_name`,
`document_sha256`, `time_declared`.

## Dónde se guarda

| Dato | Tabla / lugar |
|---|---|
| Emisión | `customer_quote_versions.document_status = issued`, `issued_at`, `locked_at`; `files` + `entity_files` (`file_role = issuedDocument`); evento `cq.issued`; bitácora `customer_quote.issue` |
| Envío | `customer_quote_versions.document_status = sent`, `client_decision_status = pending`, `legacy_status`; evento `cq.sent` con medio, destinatario, fecha declarada y huella del PDF; bitácora `customer_quote.send` |
| Decisión | `customer_quote_decisions` (decisión, fecha local, canal, nota, quién registró, sesión, `document_sha256` del PDF enviado, `provenance = internal_recorded`, evidencia); `client_decision_status`, `legacy_status`; evento `cq.client_decided`; bitácora `customer_quote.decision` |
| Archivos | Volumen Docker `supply_supplyflow_api_writable` → `writable/supplyflow_quotes/files/{organización}/{sha256}` (almacenamiento `supplyflow_quote_private_v1`, igual que los PDF de proveedores) |

Clases: `SupplierQuoteWriteController::customerQuoteClient`, `CustomerQuoteClientInput`, `CustomerQuoteClientRepository`
(sobre `QuoteWriteBase`: `privateFile`, `customerQuoteContentHash`), `QuoteController::issuedDocument`/`decisionEvidence` y
`QuoteReadRepository::customerQuoteFile`. Interfaz: `ClientFormatCard.jsx`, `ClientDecisionCard.jsx`, `cqClient.mjs`, `api.js`.

## Permisos de la cuenta quotewrite: 40 + 85 = 125

Se agregan **7** permisos a `supplyflow_quotewrite_local` (antes 37 + 81 = 118):

- `SELECT` en `customer_quote_decisions` y `workflow_events`; `INSERT` en `customer_quote_decisions` (nunca `UPDATE`/`DELETE`).
- `UPDATE` de 4 columnas de `customer_quote_versions`: `document_status`, `client_decision_status`, `issued_at`, `locked_at`.

Sigue sin `DELETE` y sin escribir `awards`, `award_items` ni órdenes de compra (`tests/quotewrite_contract_check.py` lo verifica).

## Activación en la PC (requiere tu autorización)

> **Importante:** en cuanto actualices el código, la API espera 125 permisos. Hasta aplicar el paso 3, **todas** las tarjetas de
> Cotizaciones que guardan (2, 4, 6, 8 y 9) mostrarán «faltan permisos» (`QUOTE_WRITE_GRANTS_INCOMPLETE`) y no guardarán. No se
> pierde nada; haz los pasos seguidos.

No hay migración ni cambio de tablas: solo 7 permisos nuevos. En **PowerShell**, desde `C:\Dev\supply`, con la aplicación en marcha:

1. **Actualizar el código:** `git pull origin claude/sharp-hawking-rmk7kl`.
2. **Respaldo** (igual que antes): define `$root`, `$priv`, `$files`, `$compose` y genera el respaldo con el **Paso 1** de
   `REGISTRO_COTIZACION_PROVEEDOR.md` → «Activación en la PC»; agrega el overlay de quotewrite como en su **Paso 3**:
   `$compose += @('-f', (Join-Path $root 'compose.supply-quotewrite.yml'))`. El respaldo debe pesar varios MB.
3. **Permisos:** primero `verify` (debe decir `PRIVILEGES_INCOMPLETE`: es lo esperado), luego `provision` y otra vez `verify`.
   Al final: `"result": "PASS"`, `"grants": 40`, `"column_grants": 85`. Si `verify` dice `SQL_CREDENTIAL_MISMATCH`, **detenerse**.

   ```powershell
   & docker.exe @compose --profile quotewrite-tools run --rm quotewrite-db-tools verify
   & docker.exe @compose --profile quotewrite-tools run --rm quotewrite-db-tools provision
   & docker.exe @compose --profile quotewrite-tools run --rm quotewrite-db-tools verify
   ```

4. **Comprobar:** con tu sesión de Master Admin abre `http://localhost:8080/api/v1/quotes/write-status` → `"code":"OK"` y
   `"expected_grants":125`. No hace falta recrear la API (la cuenta y su secreto no cambian).
5. **Recargar** con **Ctrl+F5**. El aviso amarillo de Cotizaciones ya menciona el PDF oficial, el envío y la decisión.
6. **Integridad (opcional):** en phpMyAdmin ejecuta `tests/sql/quotes_integrity_check.sql`; las filas 50-59 son las de la
   entrega al cliente y todas las de anomalías deben ser 0.

**Respaldos:** el respaldo SQL no incluye los PDF ni las evidencias; están en el volumen `supply_supplyflow_api_writable`
(junto con los PDF de proveedores). Para conservarlos, respáldalo con su herramienta habitual antes de mover de equipo.

## Pruebas (base sintética; escriben)

| Prueba | Resultado |
|---|---|
| `tests/customer_quote_client_http_check.py` (tres sesiones; 401/403/CSRF/428/404/412/422 por campo, orden, idempotencia, fechas, descargas idénticas, importada y sustituida intactas, sin adjudicaciones) | 59/59 |
| `tests/frontend/customer_quote_client_ui_e2e.cjs` (tarjeta 9 → «Ir a la tarjeta 7», emisión con respuesta **perdida** y reintento con la misma clave, descarga idéntica, envío con validación de fecha, decisión con evidencia, archivo falso rechazado, otra persona emite primero, importada intacta) | 31/31 |
| `tests/frontend/cq_client.test.mjs` (etapas, bloqueos, validación del envío, cuerpos exactos, base64/SHA-256/tipo por contenido, mensajes) | 7/7 |
| `tests/quotewrite_contract_check.py` (PHP = `provision.py`, 40 + 85, sin adjudicación ni OC) | 15/15 |
| Regresión: `quotes_http_check` 169/169, `customer_quote_approval_http_check` 35/35, `customer_quote_write_http_check` 42/42, `customer_quote_revision_http_check` 21/21, `rfq_write_http_check` 36/36, `supplier_quote_write_http_check` 40/40, `quotes_flow_trace_check` 27/27; UI `quotes_ui_e2e` 235/235, `customer_quote_approval_ui_e2e` 26/26, `customer_quote_write_ui_e2e` 33/33, `rfq_write_ui_e2e` 19/19, `supplier_quote_write_ui_e2e` 23/23; unitarias 447/447 | PASS |
| `tests/sql/quotes_integrity_check.sql` (sandbox) | todas las anomalías en 0 |

No ejecutes las pruebas de escritura contra tu base real: crean requisiciones y cotizaciones sintéticas que no se eliminan.

## Limitaciones conocidas

- El servidor **no interpreta el contenido del PDF**: comprueba que los datos de la cotización siguen siendo los autorizados y
  guarda exactamente el archivo que generó el navegador con su huella. Si el navegador no puede generar el PDF, no se emite
  (la «Descargar PDF» de consulta sí tiene el respaldo de impresión).
- SupplyFlow **no envía correos** ni confirma la recepción: el envío es un registro declarado por quien lo hizo.
- La decisión es la declaración interna de lo que respondió el cliente, con evidencia opcional; no es una firma del cliente.
- Las cotizaciones importadas conservan su leyenda original; su emisión/envío/decisión no se registran en SupplyFlow.
- No se eliminan ni corrigen registros de entrega: un error se atiende con EDITAR (nueva revisión) y queda la trazabilidad.
- La adjudicación definitiva (tarjeta 10) y la selección preliminar (tarjeta 5) llegan en las Fases 2 y 3.
