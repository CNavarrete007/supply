# Cotizaciones › Cotización formal al cliente (13 nov 2026 · borrador interno 26 nov 2026)

Tarjeta 6 de **Cotizaciones y Comparativo** con el diseño de referencia ("Documento comercial externo"). Componente
`src/views/quotes/CustomerQuoteCard.jsx`; lógica pura `src/views/quotes/customerQuoteBuilder.mjs`; el formato del cliente
reutiliza `customerQuoteHtml` (ahora con comentarios y modo vista previa).

## Datos reales

| Origen | Uso |
| --- | --- |
| `GET /api/v1/quotes/rfq-setup` | compradores (validación del contratista) y usuarios Comprador / Master Admin para "Comprador" |
| `GET /api/v1/quotes/rfq-requisitions?buyer=&rfq=quoted` | requisiciones validadas del comprador **con cotizaciones de proveedor**; desde el 27 nov cada una trae `customer_quote` (folio, revisión, estatus, `imported`, `editable_draft`; null si no tiene) y `unquoted_items` (partidas vigentes sin adjudicación ni oferta con precio) |
| `GET /api/v1/quotes/comparison?requisition=` | cliente, RFC, proyecto, lugar de entrega, moneda, partidas vigentes con **adjudicación vigente** u ofertas, y la cotización al cliente vigente (`customer_quote`) para proponer la siguiente revisión |
| `GET /api/v1/quotes/customer-quote-setup` (nuevo) | último tipo de cambio registrado en una cotización (`usd_mxn_rate`, `eur_mxn_rate`, fecha, fuente) y políticas de aprobación vigentes (`approval_policy_versions`) |
| `GET /api/v1/quotes/customer-quotes/{id}/draft` (26 nov) | datos internos del **borrador de SupplyFlow** para seguir editándolo (versión, condiciones, tipos de cambio, % de descuento/IVA/Service Fee y, por partida, marca, cantidad, manipulación y margen). Solo borradores registrados en SupplyFlow; cualquier otra cotización → 404 |
| `POST /api/v1/quotes/customer-quotes` · `PUT /api/v1/quotes/customer-quotes/{id}` (26 nov) | **escritura**: alta y edición del borrador interno (ver abajo) |

## Cálculo

- **Costo del producto** por partida: precio unitario de la adjudicación vigente; si no hay, la mejor oferta registrada;
  si no hay oferta, "sin costo" (bloquea la validación). Se muestra el costo original y su moneda.
- **Mejor oferta con monedas distintas** (corregido el 27 nov 2026): si las ofertas de una partida vienen en monedas
  distintas se comparan **convertidas a MXN** con el tipo de cambio de la tarjeta; antes se comparaba el número sin moneda
  (70 USD «ganaba» a 1,200 MXN aunque a 18 equivale a 1,260 MXN). Al cambiar el tipo de cambio o pulsar «Actualizar tipo de
  cambio» se vuelve a elegir la mejor oferta sin borrar margen, manipulación ni marca; una oferta en una moneda sin tipo de
  cambio válido no se compara. El tipo de cambio inicial es 1: captúralo (o actualízalo desde MariaDB) antes de guardar
  cuando haya costos en USD/EUR.
- **Conversión**: los costos se convierten a la moneda del cliente vía MXN con *1 USD = MXN* y *1 EUR = MXN*.
  "Actualizar tipo de cambio" carga el último registrado en MariaDB (con su folio de origen); si no hay, se captura a mano.
- **Precio venta unitario** = (costo convertido × cantidad + entrega/manipulación de la partida) × (1 + % margen) ÷
  cantidad, redondeado a centavos; **subtotal cliente** = unitario × cantidad.
- **Subtotal de pago de terceros** = suma de subtotales; **descuento %** sobre ese subtotal; **IVA %** sobre el subtotal
  con descuento.
- **Service Fee** (opcional): % sobre el subtotal de terceros con descuento (antes de IVA); se le aplica el mismo IVA.
- **Total general** = terceros con IVA + Service Fee con IVA.
- **Nivel de aprobación**: precio unitario máximo y subtotal evaluado (antes de IVA, o total si la política usa
  `total_basis = total`) convertidos a la moneda de la política y comparados con `unit_price_limit` y `document_limit`
  (`>` o `>=`). Dentro de ambos → **Nivel 1 · Solo Comprador**; si se excede alguno → **Requiere autorización interna
  adicional** (indica cuál). Sin política vigente lo dice. *Los nombres de niveles superiores deben confirmarse con el
  Apps Script.*

## Botones

- **💾 Guardar cotización al cliente**: valida todo (comprador, requisición, revisión, fechas, moneda, comprador que
  elabora, tipos de cambio necesarios, costo y % margen de cada partida, porcentajes) y la **registra en MariaDB como
  borrador interno** (ver la sección siguiente). Si la requisición ya tiene su borrador de SupplyFlow, lo **actualiza**.
- **🧹 Limpiar**: en una captura nueva deja la cotización como nueva; con un borrador abierto vuelve a lo guardado en MariaDB.
- **👁️ Vista previa**: formato del cliente marcado *VISTA PREVIA · NO REGISTRADA*, en `iframe` aislado, con impresión;
  muestra descripción, marca/modelo, cantidad, precio unitario de venta, importes, impuestos, Service Fee, total,
  vigencia, condiciones y comentarios (o los predeterminados). **Nunca** costos, entrega/manipulación ni margen.
- **📋 Ver matriz**: tarjeta 8.

Las cotizaciones al cliente **registradas** se consultan en la tarjeta 7 *Formato para el cliente* (la tarjeta 1
"ABRIR REV. VIGENTE" abre ahí la versión vigente).

## Comprador, Revisó y Autorizó (27 nov 2026)

A petición del usuario, el formulario tiene tres responsables obligatorios, mostrados como «NOMBRE · PUESTO»:

| Campo | Quién puede ser | Qué se guarda |
| --- | --- | --- |
| **Comprador** | Usuario activo con rol Comprador o Master Admin | `prepared_by` (elabora la cotización) |
| **Revisó** | Cualquier usuario activo con acceso (en los datos originales los roles son admin/compras/consulta) | Persona **asignada** en `people_snapshots.reviewerAssigned*` |
| **Autorizó** | Cualquier usuario activo con acceso | Persona **asignada** en `people_snapshots.approverAssigned*` |

- **Segregación de funciones:** Comprador, Revisó y Autorizó deben ser **tres personas distintas** (nadie se revisa ni
  se autoriza a sí mismo). La tarjeta lo marca en rojo y el servidor responde `422 SEGREGATION_REQUIRED` con el campo.
- **Asignados, no firmados:** Revisó y Autorizó quedan como responsables asignados. `reviewed_by` / `approved_by` (la firma
  electrónica de que ya revisó o autorizó) **no se llenan**: la revisión y la autorización siguen bloqueadas. En el
  formato (vista previa, tarjeta 7 y VER PDF) aparecen con su nombre y puesto y el estado **«Pendiente»**.
- Errores del servidor: `422 INVALID_CUSTOMER_QUOTE` (campo `reviewer_id`/`approver_id` faltante o inválido),
  `422 REVIEWER_UNAVAILABLE` / `APPROVER_UNAVAILABLE` (no es un usuario activo con acceso).
- La lista sale de `GET /api/v1/quotes/customer-quote-setup` (`people`: id, nombre y puesto). La cuenta `quotewrite` no
  necesitó permisos nuevos (ya leía `users`/`people` y escribe `people_snapshots`).

## Nueva revisión desde EDITAR (30 nov 2026)

Autorizado por el usuario («Nueva revisión editable»): **EDITAR** (tarjeta 8) / **Editar** (tarjeta 9) sobre una cotización
**importada** (cualquier estatus), **autorizada**, **enviada** o **decidida** ya no manda al PDF: abre esta tarjeta con
**todos sus datos en el formulario** como **nueva revisión Rev. N+1**, que se edita y se guarda como borrador interno.

- **La original no se modifica** (estatus, importes, firmas y PDF quedan igual). La revisión va en su **misma familia**
  (`supersedes_version_id` = la original), con folio **«folio-N»** como en el sistema original (`COT-2026-0015` → `COT-2026-0015-1`).
- **Datos que se copian:** moneda, tipos de cambio, descuento, IVA, Service Fee, condiciones (entrega, pago, garantía, alcance,
  exclusiones, notas), Comprador/Revisó/Autorizó y, por partida, cantidad, gasto, margen y marca. Fechas: emisión hoy y
  vigencia +30 días.
- **Costo por partida:** la adjudicación vigente; si no hay, el **costo guardado en la revisión anterior**
  («Costo de la Rev. N», con su moneda original); si la revisión anterior no tenía esa partida, la mejor oferta registrada.
- **Reglas del servidor:** la base debe ser la **revisión vigente de su familia** (`409 NOT_CURRENT_REVISION` si su familia
  tiene una más reciente; desde el 4 dic 2026 ya no importa que **otra** familia de la misma requisición tenga una revisión
  más alta, ver la sección siguiente); si ya hay un borrador, se edita ese (`409 DRAFT_EXISTS`); una cotización propia en
  revisión interna se devuelve a borrador (`409 IN_REVIEW`; desde el 4 dic 2026 «Editar» lo ofrece directamente). Después
  sigue el mismo flujo: editar, Validar comprador, revisión y autorización.
- **Requisición importada sin validación del contratista**: se abre igual; el
  «Comprador responsable» no es obligatorio en ese caso.
- Servidor: `POST /api/v1/quotes/customer-quotes` acepta `revision_of` (solo en el alta) y la fuente de costo `previous`;
  lectura interna `GET /api/v1/quotes/customer-quotes/{id}/internal` (cualquier versión, solo lectura). Sin permisos SQL nuevos.
- **Si se corta la conexión al abrir** (el navegador decía «Failed to fetch»: la API no respondió, p. ej. mientras se reiniciaba):
  la tarjeta muestra «No se pudo abrir FOLIO: El servidor no respondió… No se modificó nada.» con el botón **Reintentar**, que
  vuelve a abrir la misma cotización sin regresar a la tarjeta 8. Lo mismo para cualquier consulta de Cotizaciones.
- Pruebas: `tests/customer_quote_revision_http_check.py` 21/21; `customer_quote_approval_ui_e2e.cjs` 26/26 (EDITAR sobre una
  autorizada → Rev. 1 → guardar); `quotes_ui_e2e.cjs` 240/240 (EDITAR sobre una enviada sin validación → nueva revisión);
  integridad SQL 42 verificaciones, 0 anomalías (3 nuevas de revisiones).

## «Editar» (tarjetas 8 y 9) con varias cotizaciones por requisición y en revisión interna (4 dic 2026)

Reporte del usuario: en la tarjeta 9, «Decisiones y aprobación por cliente», al dar clic en **Editar** quería que lo enviara a
la tarjeta 6 y le dejara editar y actualizar la información; en varias cotizaciones se quedaba en un aviso.

**Causa.** En los expedientes importados una misma requisición puede tener **varias cotizaciones con folio propio** (cada una
es una *familia* con su revisión vigente). La regla anterior solo
aceptaba la nueva revisión desde la cotización con la revisión **más alta de toda la requisición**: «Editar» en cualquier
otra familia abría la tarjeta 6 con «Hay una revisión más reciente…» y no dejaba guardar (y el «Abriendo…» podía quedarse
girando). Además, una cotización propia **en revisión interna** solo mostraba un aviso para ir a devolverla.

**Regla vigente:**

| Cotización en la que se da clic en Editar | Qué pasa |
|---|---|
| Borrador de SupplyFlow sin validar | Se abre en la tarjeta 6 en edición (`PUT` con `If-Match`). Cada partida conserva la oferta con la que se guardó (7 dic 2026); si ya no existe o hay adjudicación vigente se usa la vigente y la tarjeta avisa qué partidas cambiaron de costo |
| Importada, autorizada, enviada o decidida, vigente **en su familia** | Se abre como **nueva revisión Rev. N+1 de esa familia** (folio «base-N»), aunque otra familia de la requisición tenga una revisión más alta; la original no cambia |
| Otra familia, cuando la requisición **ya tiene** su borrador de SupplyFlow | Aviso «La requisición ya tiene el borrador … solo hay un borrador por requisición» con el botón **Abrir el borrador …**, que lo carga en edición |
| Propia **en revisión interna** (validada o revisada) y la sesión es Comprador, Revisó o Autorizó asignados | Se abre la ventana **Devolver a borrador** con la explicación, motivo obligatorio y firma; al confirmar se abre en la tarjeta 6 en edición. Después vuelve a pasar por Validar comprador, Revisión y Autorización |
| Propia en revisión y la sesión **no** es de las asignadas | Aviso con el motivo (no se puede devolver) |
| Revisión sustituida o cancelada | Aviso: se edita la vigente de su familia |

- **Se conserva:** un solo borrador de SupplyFlow por requisición (`409 DRAFT_EXISTS`), la segregación Comprador/Revisó/Autorizó,
  el motivo y la firma de la devolución, y la original sin cambios.
- El comparativo de la tarjeta 6 (`GET /comparison` y la lista de requisiciones) entrega **primero el borrador de SupplyFlow
  editable** de la requisición; si no hay, la revisión más alta (como antes).
- La ayuda de «Revisión» dice «Siguiente revisión de la familia de FOLIO (Rev. N)» (antes nombraba la otra familia). Al abrir
  desde Editar la tarjeta 6 se muestra desde su inicio (el aviso queda a la vista).
- Servidor: `CustomerQuoteWriteRepository::revisionBase()` (vigencia por familia) y el orden de `QuoteReadRepository`.
  **Sin cambios de base de datos ni de permisos** (siguen los 125 de `quotewrite`).
- Pruebas (base sintética): `tests/customer_quote_family_revision_http_check.py` 18/18 (revisión desde la familia menor,
  idempotencia, base intacta, `DRAFT_EXISTS`, `NOT_CURRENT_REVISION` por familia, la otra familia sí se revisa, comparativo, `428`);
  `tests/frontend/customer_quote_edit_ui_e2e.cjs` 23/23 (los tres casos de Editar en la tarjeta 9 con `POST 201`, `return 200`
  y `PUT 200`); unidades de `cqRevisionGate`. Comprobado además en solo lectura (escrituras abortadas) sobre una copia local de
  expedientes importados: las importadas vigentes abren como «Nueva revisión Rev. N…» con Guardar disponible.

## Abrir desde las tarjetas 8 y 9 y volver a la matriz (30 nov 2026)

- **EDITAR** (tarjeta 8) y **Editar** (tarjeta 9) abren esta tarjeta con el comprador y la requisición del borrador: el
  borrador se carga solo en modo edición (aunque la requisición no esté en la primera página del selector). Si la cotización
  no es un borrador editable, las tarjetas 8/9 explican por qué y qué hacer (ver `MATRIZ_COTIZACIONES_CLIENTE.md`).
- Al guardar, el mensaje ofrece **«Ver en la tarjeta 8 →»**; en modo edición, **Ver matriz** también abre la matriz con el
  folio ya buscado.

## Selector de requisiciones: qué se puede guardar (27 nov 2026)

Antes de elegir, cada requisición del selector indica qué pasará al guardar:

| Marca en el selector | Significado |
| --- | --- |
| `REQ - Cliente` | Se puede guardar un borrador nuevo |
| `· borrador COT-… (editar)` | Ya tiene su borrador de SupplyFlow: se abre para editarlo |
| `· N partida(s) sin costo` | Seleccionable para revisarla, pero no se guarda hasta registrar la cotización del proveedor (tarjeta 4) de esas partidas |
| `· ya tiene COT-… (importada, solo consulta)` / `(estatus, solo consulta)` | Ya tiene cotización al cliente: se puede abrir para ver el cálculo y la vista previa, pero muestra el aviso de bloqueo y **Guardar queda deshabilitado** (no se crea otra). Al principio aparecía deshabilitada en el selector; el 27 nov se volvió a habilitar a petición del usuario |

Debajo, un resumen: «N requisición(es) con cotizaciones de proveedor: X se pueden guardar; Y con partidas sin costo; Z ya
tienen cotización al cliente (se abren solo para consulta)». Motivo: con datos importados, la mayoría de las requisiciones con cotización de proveedor
ya tienen su cotización al cliente, y el selector no lo mostraba hasta elegirlas.

## Guardado como borrador interno (26 nov 2026)

Autorizado por el usuario: «Habilita el guardado de la tarjeta 6 como borrador interno». Se guarda **solo** el borrador;
enviar a revisión, autorizar, emitir/enviar al cliente y registrar su decisión **siguen bloqueados**.

**Qué se registra** (cuenta `supplyflow_quotewrite_local`; CSRF, `Idempotency-Key`, `GET_LOCK`, transacción, bitácora):

- `customer_quotes` + `customer_quote_versions` (Rev. 0, `version_number` 1) + `customer_quote_items` (una por partida
  vigente). Folio **COT-AAAA-NNNN** con serie propia sobre `customer_quote_versions` (ignora sufijos `-N`); coincide en
  formato con los folios de cotizaciones de proveedor, como en los datos originales. Serie `sf:<folio>`.
- Estatus fijos: `document_status=draft`, `internal_approval_status=not_requested`, `client_decision_status=not_recorded`,
  `legacy_status=Borrador`, `financial_breakdown_provenance=calculated`, `calculation_version=sf-cq-v1`. El selector de
  estatus de la tarjeta queda fijo en *Borrador*.
- **El navegador no envía precios ni totales**: solo cantidad, manipulación, % margen, marca/modelo y el origen del costo
  (`source` award|offer + `quote_id`) de cada partida. El servidor toma el costo de la **adjudicación vigente** o de la
  **oferta registrada** elegida, convierte con los tipos de cambio y recalcula precio unitario, subtotales, descuento,
  IVA, Service Fee y total con la misma fórmula y redondeo de la tarjeta (`CustomerQuoteInput::r2`).
- La evaluación de aprobación (política vigente) se guarda como **instantánea informativa**; no solicita ni concede
  aprobación.
- `workflow_events` (`cq.draft_saved` / `cq.draft_updated`) y `audit_events` (`customer_quote.draft_create` /
  `customer_quote.draft_update`, módulo `quotes`).

**Reglas**

- **Un borrador por requisición.** Si la requisición ya tiene una cotización al cliente que **no** es un borrador de
  SupplyFlow (importada, enviada, aprobada…), la tarjeta muestra el bloqueo y deshabilita Guardar; el servidor responde
  `409 CUSTOMER_QUOTE_EXISTS`. **Desde el 30 nov 2026** la nueva revisión se crea con **EDITAR** en las tarjetas 8 o 9:
  abre esta tarjeta con los datos de la cotización vigente como **Rev. N+1** (`revision_of`), sin modificar la original
  (ver «Nueva revisión desde EDITAR»). «Solicitar modificación» (R3A) sigue siendo el camino para cambiar la
  **requisición** (partidas, cantidades).
- **Cotizaciones importadas, también las que siguen en «Borrador»:** no se editan en sitio (el expediente importado no
  se toca); EDITAR crea su **nueva revisión de SupplyFlow** con todos sus datos (antes, 27 nov 2026, solo se
  consultaban).
- Si ya tiene su borrador de SupplyFlow, la tarjeta lo **abre en modo edición** (banner *Editando el borrador … versión N*)
  y `PUT` lo actualiza con `If-Match` = versión; un alta duplicada responde `409 DRAFT_EXISTS`.
- Edición: solo borradores de SupplyFlow sin enviar (`IMPORTED_READ_ONLY`, `NOT_A_DRAFT` en otro caso). Sin `If-Match`
  → `428`; versión vieja → `412` (la tarjeta avisa y **recarga la versión vigente**; no se pierde el expediente).
- Validación del servidor por campo (`422 INVALID_CUSTOMER_QUOTE` con `field`, incluido `line:<id>` que la tarjeta marca
  en la partida); `PREPARER_UNAVAILABLE`, `EXCHANGE_RATE_REQUIRED` (campo del tipo de cambio), `LINES_CHANGED` y
  `COST_SOURCE_CHANGED` (la adjudicación/oferta cambió: volver a seleccionar la requisición).
- Fallo de red o 5xx: la tarjeta dice «No se confirmó el guardado» y el reintento reutiliza la **misma**
  `Idempotency-Key` (no duplica).
- La cuenta solo tiene `UPDATE` por columna sobre datos e importes del borrador: **nunca** sobre estatus, emisión,
  bloqueo, aprobación, folio ni versión (ver `tests/quotewrite_contract_check.py`).

**Tarjeta 8**: el borrador aparece en la matriz con estatus *Borrador*, su nivel de aprobación informativo y la decisión
del cliente *Sin registrar*. Las acciones de enviar, validar, autorizar o eliminar siguen bloqueadas.

**Activación en la PC**: la misma cuenta `quotewrite`, ahora con **35 permisos de tabla + 76 de columna = 111**. Quien ya
la había aprovisionado debe ejecutar `provision` de nuevo (agrega solo lo que falta) — pasos en
`docs/cotizaciones/REGISTRO_COTIZACION_PROVEEDOR.md` → «Activación en la PC».

## Datos de prueba del sandbox

Solo en la base desechable se agregaron una política sintética (`customer_quote`, MXN, 15,000 / 35,000.02, `>`) y un
tipo de cambio sintético en `CQ-QA-0001-R1` para ejercitar el nivel de aprobación y la conversión.

## Pruebas

| Prueba | Resultado |
| --- | --- |
| `node --test tests/frontend/customer_quote_builder.test.mjs` | 16/16 |
| `tests/frontend/quotes_ui_e2e.cjs` (aborta toda escritura; el POST del borrador se corta y no se da por guardado) | 239/239 |
| `tests/customer_quote_write_http_check.py` (escribe en la base sintética) | 45/45 |
| `tests/frontend/customer_quote_write_ui_e2e.cjs` (escribe en la base sintética) | 33/33 |
| `tests/quotewrite_contract_check.py` | 11/11 |
| `tests/quotes_http_check.py` | 91/91 |
