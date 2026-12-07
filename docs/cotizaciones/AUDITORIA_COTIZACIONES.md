# Cotizaciones y Comparativo · auditorías

- **7 dic 2026 · ¿Registra, guarda y almacena en MariaDB?** (abajo).
- 27 nov 2026 · funcionamiento de las 11 tarjetas (más abajo, se conserva).

## Auditoría de guardado en la BD (7 dic 2026)

Pregunta: con la clase conectada a la base, ¿cada botón que dice «guardar» o «registrar» escribe en MariaDB, se puede
volver a leer igual y queda en la bitácora? Se revisó el código de las 11 tarjetas (pantalla → API → tablas → lectura) y
se probó de extremo a extremo en la base **sintética** del sandbox. No se tocó ningún dato real.

### Qué escribe cada tarjeta

Todas las escrituras pasan por la cuenta `supplyflow_quotewrite_local` (125 permisos), salvo «Solicitar modificación»
(tarjeta 1), que usa la de Requisiciones. Todas exigen sesión de **Master Admin**, CSRF, `Idempotency-Key` (un doble
clic o un reintento no duplica) e `If-Match` en las ediciones (si otra persona guardó antes responde 412 y no pisa su
cambio). Cada guardado deja un evento en `workflow_events` y un registro en `audit_events` dentro de la misma transacción.

| Tarjeta | Botón | Ruta | Dónde queda | Resultado |
|---|---|---|---|---|
| 1 · Revisiones | Solicitar modificación | `POST /recovery/requisitions/{id}/changes` | Solicitud de cambio de la requisición (R3A) | ✅ Real (solo la solicitud; la revisa otro administrador) |
| 2 · Solicitud a proveedores | Guardar RFQ | `POST /quotes/rfqs` | `rfqs`, `rfq_items` (+ evento `rfq.recorded`, bitácora `rfq.create`) | ✅ Real |
| 3 · Matriz de RFQ | Marcar enviada | `POST /quotes/rfqs/{id}/mark-sent` | `rfqs.status_code` (+ `rfq.sent`, `rfq.mark_sent`) | ✅ Real · **nuevo:** se muestra la fecha de envío |
| 4 · Cotizaciones recibidas | Guardar / Editar | `POST` / `PUT /quotes/supplier-quotes` | `supplier_quotes`, `supplier_quote_items`, PDF en `files` + `entity_files` | ✅ Real (todos los campos y el PDF se releen) |
| 5 · Comparativo | Guardar adjudicación | — | Nada (lo dice en pantalla) | 🔒 Bloqueado por diseño (Fase 3) |
| 6 · Cotización al cliente | Guardar | `POST` / `PUT /quotes/customer-quotes` | `customer_quotes`, `customer_quote_versions`, `customer_quote_items` | ✅ Real (borrador interno y nueva revisión) |
| 7 · Formato para el cliente | Emitir PDF oficial | `POST …/{id}/issue` | PDF en `files` + `entity_files`; `issued_at`, `locked_at` | ✅ Real (solo cotizaciones de SupplyFlow) |
| 8 · Matriz al cliente | Validar comprador | `POST …/{id}/validate-buyer` | Estatus + `signature_evidence` (SHA-256) | ✅ Real · ELIMINAR 🔒 |
| 9 · Decisión del cliente | Revisar, autorizar, devolver, enviar, decisión | `POST …/review`, `authorize`, `return`, `send`, `decision` | Estatus, `signature_evidence`, `customer_quote_decisions`, evidencia en `files` | ✅ Real (solo cotizaciones de SupplyFlow) |
| 10 · Adjudicación definitiva | Confirmar | — (no hay ruta; la cuenta no tiene permiso sobre `awards` ni `purchase_orders`) | Nada | 🔒 Bloqueado por diseño (Fase 2) |
| 11 · Matriz interna | EDITAR → tarjeta 4 | (la de la tarjeta 4) | — | ✅ Lectura · ELIMINAR 🔒 |

Botones que **no** guardan y lo dicen: «Generar Solicitud y Partidas» y la vista previa de la RFQ (tarjeta 2), el idioma de
la RFQ (tarjeta 3), «Actualizar tipo de cambio» (tarjeta 6: llena el formulario; queda guardado al presionar «Guardar»),
«Descargar PDF» sin emitir (tarjeta 7, con marca BORRADOR cuando corresponde).

Los archivos (PDF del proveedor, PDF oficial y evidencia del cliente) se guardan fuera de la base, en
`writable/supplyflow_quotes/files/{organización}/{sha256}` dentro del volumen Docker `supply_supplyflow_api_writable`.
La base guarda su huella SHA-256 y la descarga la comprueba. **El respaldo SQL no incluye esos archivos**: respalda
también el volumen.

### Corregido en esta auditoría

1. **Posible RFQ (o cotización) duplicada al reintentar.** Si el servidor estaba ocupado más de 10 s respondía 409 «Reintenta
   el mismo guardado», pero la pantalla descartaba la clave de idempotencia y el siguiente clic podía registrar otra RFQ.
   Ahora los 409 `BUSY` e `IDEMPOTENCY_PENDING` conservan la clave en las tarjetas 2, 3, 4, 6, 7, 8 y 9.
2. **El borrador reabierto cambiaba de proveedor sin aviso (tarjeta 6).** Al abrir un borrador se volvía a elegir la mejor
   oferta del momento. Ahora cada partida conserva la oferta con la que se guardó; si ya no existe o hay adjudicación
   vigente, se usa la vigente y la tarjeta avisa qué partidas cambiaron de costo (antes → ahora).
3. **Tipo de cambio con más de 6 decimales marcaba error (tarjeta 6).** La pantalla acepta ahora hasta 10, igual que el
   servidor y la columna `DECIMAL(24,10)`.
4. **Bloqueo «hay una revisión más reciente» sin efecto en pantalla (tarjeta 6).** El detalle interno no traía `is_current`;
   ahora sí (el servidor ya lo bloqueaba).
5. **Contacto guardado en la RFQ que nunca se leía.** La RFQ guarda el contacto con las claves del sistema original
   (`contactName`, `contactEmail`, `contactPhone`); la lectura buscaba otras. Ahora las lee (solo importa si el usuario del
   contacto ya no existe).
6. **«Vencidas» de la matriz de RFQ en hora UTC.** Entre las 18:00 y las 24:00 (Ciudad de México) contaba como vencidas las
   que vencen hoy. Ahora usa la fecha del negocio (`organizations.business_timezone`), igual que cada fila.
7. **Fecha de envío de la RFQ siempre «—».** Ahora se lee de la bitácora (`rfq.recorded` como Enviada o `rfq.sent`). Las
   RFQ importadas siguen sin fecha (el sistema original no la guardó).
8. **Comentarios de la cotización del proveedor** se guardaban pero no se veían fuera de la edición: ahora salen en el
   detalle y en la impresión (tarjeta 11).
9. **Firmas internas en hora UTC (tarjeta 9)**: ahora en hora local. **«Rev.» de la tarjeta 7 y de la vista previa**: usa la
   revisión real (en importadas puede diferir de versión − 1).
10. **Asignar a alguien que no puede firmar (tarjeta 6).** Solo un Master Admin firma; la lista marca «sin permiso de
    firma» y avisa al elegirlo (antes la cotización quedaba detenida en ese paso). La regla de quién puede ser asignado no
    cambió.
11. **Textos que prometían más de lo que hace el sistema:** la regla de la tarjeta 1 (la solicitud no genera sola la nueva
    revisión), «Nivel 1 · Solo Comprador» (la evaluación es informativa: siempre se registran las tres firmas), y la
    tarjeta 11 («define cuál será la seleccionada», «ELIMINAR borra»).
12. Servidor: el costo de la revisión anterior se calcula igual que en pantalla aunque falte la moneda original (no hay
    filas así en tu respaldo; era una diferencia latente).

### Pendiente o por decidir (no se cambió)

- **RFQ registrada:** no se puede editar ni cancelar (no hay ruta). Si se registra un borrador con error, hoy queda así.
  Requiere tu autorización para habilitarlo.
- **Bitácora de la edición del borrador (tarjeta 6):** guarda total, moneda y vigencia antes/después, no el detalle por
  partida ni las condiciones.
- **Motivo de «Devolver a borrador»:** queda en la bitácora, pero ninguna pantalla lo muestra todavía.
- **Datos del envío al cliente** (medio, destinatario, nota) viven en el evento `cq.sent`, no en columnas propias.
- **PDF oficial:** el servidor guarda su huella pero no comprueba que el PDF generado en el navegador coincida con los
  importes de la base. **Archivos subidos:** sin antivirus (quedan `scan_status='pending'`).
- Si un guardado con PDF falla después de escribir el archivo, el archivo queda huérfano en el volumen (no afecta datos).
- «Agregar otra empresa» (tarjeta 5) abre la tarjeta 4 sin conservar la requisición.

### Pruebas (base sintética del sandbox)

| Prueba | Qué demuestra | Resultado |
|---|---|---|
| `tests/quotewrite_contract_check.py` | Cuenta `quotewrite`: 125 permisos exactos, sin permisos sobre `awards` ni `purchase_orders` | 15/15 |
| `tests/rfq_write_http_check.py` | Tarjetas 2-3: alta, reintento sin duplicar, marcar enviada, **fecha de envío** y «Vencidas» | 39/39 |
| `tests/supplier_quote_write_http_check.py` | Tarjeta 4: alta, edición con versión, PDF, una cotización por RFQ | 40/40 |
| `tests/customer_quote_write_http_check.py` | Tarjeta 6: borrador, edición, importes recalculados en el servidor, **quién puede firmar** | 43/43 |
| `tests/customer_quote_revision_http_check.py` · `customer_quote_family_revision_http_check.py` | Nueva revisión desde EDITAR; **`is_current`** en el detalle interno | 21/21 · 18/18 |
| `tests/customer_quote_approval_http_check.py` | Tarjetas 8-9: validar, revisar, autorizar, devolver; segregación de funciones | 35/35 |
| `tests/customer_quote_client_http_check.py` | Tarjetas 7 y 9: PDF oficial, envío, decisión y evidencia | 59/59 |
| `tests/quotes_http_check.py` · `quotes_flow_trace_check.py` | Lecturas de las 11 tarjetas y recorrido de punta a punta | 171/171 · 27/27 |
| Pruebas de pantalla (Playwright) | RFQ 19/19 · cotización del proveedor 23/23 · borrador al cliente 35/35 (con el aviso «sin permiso de firma») · Editar 23/23 · control interno 26/26 · entrega 31/31 · revisiones 25/25 · general 235/235 | Todo PASS |
| `tests/frontend/*.test.mjs` (incluye `quotes_audit_fixes.test.mjs`, nueva) | Reintento con la misma clave, borrador con su oferta, tipo de cambio de 10 decimales, comentarios | 453/453 |
| `tests/sql/quotes_integrity_check.sql` | Folios, importes, bitácora, idempotencia y bloqueos sobre lo guardado | 0 anomalías |
| Archivos en disco | Cada PDF y evidencia registrados existen y su SHA-256 coincide | 116/116 |

En la corrida en serie, tres pruebas de pantalla (Editar, control interno y general) se quedaron esperando un elemento
más de 20-30 s; corridas solas pasan completas. Es la misma lentitud del sandbox vista en auditorías anteriores, no un
defecto de la aplicación.

### Cómo comprobarlo en tu PC (sin riesgo; solo lecturas)

1. Abre `http://localhost:8080/api/v1/quotes/write-status` con tu sesión: debe decir `"code": "OK"` y
   `"missing_grants": []`. Si dice otra cosa, la API arrancó sin el overlay `compose.supply-quotewrite.yml`.
2. En PowerShell, con los mismos `$compose` del arranque:
   `& docker.exe @compose --profile quotewrite-tools run --rm quotewrite-db-tools verify` → `PASS` (40 permisos de tabla
   + 85 de columna).
3. En phpMyAdmin (`http://localhost:8081`) → base `supplyflow_dev` → pestaña **SQL**:
   - pega `tests/sql/quotes_storage_summary.sql` → muestra, por tarjeta, cuántos registros guardó SupplyFlow, sus
     partidas, sus entradas de bitácora y la fecha del último guardado. Las filas de las tarjetas 5 y 10 deben marcar 0.
   - pega `tests/sql/quotes_integrity_check.sql` → todas las filas (salvo las informativas «00 ·») deben marcar 0.
4. Haz una prueba real corta: registra una RFQ en Borrador (tarjeta 2) y vuelve a correr el resumen: la fila de la
   tarjeta 2 sube en 1 y la bitácora también.
5. Respaldo: junto con el SQL, respalda el volumen `supply_supplyflow_api_writable` (ahí están los PDF y evidencias).

## Auditoría de funcionamiento (27 nov 2026)

Revisión de las 11 tarjetas: que funcionen, que guarden y registren lo que deben, y que su lógica siga intacta. Todo se
probó en la base **sintética** del sandbox (nunca sobre datos reales).

## Qué hace cada tarjeta y cómo quedó

| Tarjeta | Función | Escritura | Resultado |
|---|---|---|---|
| 2 · Solicitud a proveedores (RFQ) | Registra la RFQ sin precios (RFQ-AAAA-NNNN, Borrador/Enviada) | ✅ registro | OK |
| 3 · Matriz de RFQ | RFQ por contacto, fechas, respuestas; Borrador → Enviada | ✅ solo «Marcar enviada» | OK |
| 4 · Cotizaciones recibidas | Cotización del proveedor contra una RFQ enviada (COT, Recibida, PDF); edición si no está adjudicada | ✅ registro y edición | OK |
| 11 · Matriz interna de proveedores | Ofertas con costos y puntaje (uso interno) | Consulta | OK |
| 5 · Comparativo | Compara ofertas por partida (moneda mayoritaria) y recomienda | ❌ seleccionar = adjudicar, bloqueado | OK |
| 6 · Cotización al cliente | Precio de venta desde el costo (adjudicación o mejor oferta) + manipulación + margen, IVA, Service Fee | ✅ solo borrador interno | **Corregido**: mejor oferta con monedas distintas |
| 7 · Formato para el cliente | Documento/PDF sin costos | Consulta | OK · marca BORRADOR desde el 30 nov |
| 8 · Matriz de cotizaciones al cliente | Todas las cotizaciones y revisiones | VALIDAR COMPRADOR (30 nov) + R3A | OK |
| 9 · Decisión del cliente | Revisión y autorización interna (30 nov); aceptación / rechazo / cambios del cliente | ✅ control interno · ❌ decisión del cliente | OK |
| 10 · Adjudicación definitiva | Ganador por partida (origen de la OC) | ❌ bloqueado | OK |
| 1 · Revisiones / modificaciones | Familias Rev. 0 → Rev. N; «Solicitar modificación» (R3A) | Solo la solicitud R3A | OK |

## Cómo se comprobó

| Prueba | Qué demuestra | Resultado |
|---|---|---|
| `tests/quotes_flow_trace_check.py` (nueva) | Una requisición sintética recorre las 11 tarjetas por la API: lo que guarda cada una aparece igual en las que la leen (RFQ → enviada → cotizaciones A/B → comparativo → borrador al cliente → formato, matriz, revisiones, decisión, adjudicación), la bitácora registra cada guardado y las escrituras bloqueadas no tienen ruta | 27/27 |
| `tests/sql/quotes_integrity_check.sql` (nueva, **solo lectura**) | 33 verificaciones sobre todo lo registrado por SupplyFlow: folios únicos, una cotización por RFQ, importes de partida = cantidad × precio, subtotal = suma de partidas, total = subtotal + IVA (+ Service Fee), borradores sin estatus de emisión/aprobación, eventos y bitácora presentes, idempotencia completa, ninguna adjudicación creada | 33/33 en 0 anomalías (89 RFQ, 66 cotizaciones de proveedor, 19 borradores sintéticos) |
| Regresión completa (todas las pruebas del sistema, 73 grupos) | Que nada más se rompió | Todo PASS. «Crear desde historial» (UI) falló una vez por una recarga del navegador durante la corrida y pasó 10/10 al repetirla |
| Pruebas de Cotizaciones tras la corrección | Las 11 tarjetas en el navegador y los guardados reales | solo lectura 239/239 · tarjeta 6 (escritura) 28/28 · tarjeta 4 23/23 · tarjeta 2 19/19 · HTTP 166/166, 37/37, 40/40, 36/36 · contrato 11/11 · unidades 426 |

### Verificar tu base (opcional, sin riesgo)

`tests/sql/quotes_integrity_check.sql` solo tiene `SELECT`. En phpMyAdmin (`http://localhost:8081`) → base `supplyflow_dev`
→ pestaña **SQL** → pega el contenido → **Continuar**. Todas las filas, salvo las informativas «00 ·», deben marcar 0.

## Hallazgos

1. **Corregido · mejor oferta con monedas distintas (tarjeta 6).** Elegía la oferta comparando el número sin moneda.
   Ahora compara en MXN con el tipo de cambio de la tarjeta y la recalcula al cambiarlo. El servidor no cambió: acepta la
   oferta registrada que la tarjeta envía y recalcula los importes.
2. **Resuelto el 30 nov · borradores sin marca en la tarjeta 7.** Un borrador (y las importadas en «Borrador») se ve
   y descarga en PDF igual que una cotización final. Recomendado: marca «BORRADOR · NO VÁLIDA PARA EL CLIENTE» mientras no
   esté autorizada (solo presentación).
3. **Observación · tipo de cambio inicial = 1 (tarjeta 6).** Es el valor del diseño. Si hay costos en USD/EUR y no se
   captura ni se actualiza, el precio se calcula a 1 MXN por dólar. La tarjeta no lo bloquea; captúralo o pulsa
   «Actualizar tipo de cambio».
4. **Pruebas que dependían de la «página 1».** Los datos sintéticos crecen con cada corrida; las pruebas ahora buscan por
   folio o usan los campos nuevos de la lista. No era un defecto de la aplicación.
