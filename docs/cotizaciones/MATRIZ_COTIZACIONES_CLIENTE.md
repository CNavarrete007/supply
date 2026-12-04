# Cotizaciones › Matriz de cotizaciones al cliente (13 nov 2026)

Tarjeta 8 de **Cotizaciones y Comparativo** con el diseño de referencia (sin el selector de idioma, a petición).
Componente `src/views/quotes/CustomerQuoteMatrixCard.jsx`; lógica pura en `src/views/quotes/cqMatrix.mjs`.

## Diseño

1. Encabezado "Matriz de cotizaciones al cliente" + botón **+ Nueva cotización al cliente** (abre la tarjeta 6).
2. Buscador "Buscar por folio, cliente, requisición o estatus..." y selector con los 9 estatus del original:
   Borrador, En revisión interna, Autorizada internamente, Enviada al cliente, Aprobada, Solicitud de modificación,
   Rechazada, Vencida y Sustituida (con conteo del servidor).
3. Aviso ámbar: *Cambio posterior a aprobación: no elimines ni sobrescribas la cotización. Usa MODIFICAR DESDE
   REQUISICIÓN para generar Rev. N con trazabilidad.*
4. **Tarjetas por cliente**: "Todas las cotizaciones · Vista general" (TOD) y una por cliente (iniciales, nombre,
   "Cliente") con Cotizaciones / Aprobadas / Pendientes y "Abrir todas →" / "Abrir cliente →". Insignia
   "N cliente(s) · M cotización(es)".
5. Al abrir una tarjeta se despliega la matriz (título del cliente, leyenda "Mostrando…", botón ✕) con las columnas
   Cotización (folio, insignia de aprobación y Rev.), Rev., Cliente, Requisición, Referencia interna, Emisión,
   Vigencia, Total, Estatus, Comprador (nombre y puesto), Revisó, Autorizó, Decisión del cliente (con fecha), PDF y
   Acciones. Paginación de 25 en el servidor. Si se busca o filtra sin abrir tarjeta, se abre "Todas".

## Datos (solo lectura, `GET /api/v1/quotes/customer-quotes?scope=all` ampliado de forma aditiva)

| Parámetro / campo | Uso |
| --- | --- |
| `status` (`all`, `draft`, `review`, `authorized`, `sent`, `approved`, `rejected`, `change_requested`, `superseded`, `expired`, `other`) | filtro de estatus en el servidor; cualquier otro valor → 422 |
| `client` | tarjeta abierta (UUID público del cliente) |
| `q` | busca en folio, serie, requisición, cliente, estatus importado, referencia interna, referencia del cliente y la **etiqueta** del estatus ("aprobada", "vencida"…) |
| `status_key` | estatus normalizado (`QuoteReadRepository::STATUS_KEY`) |
| `reviewed_by`, `prepared_by_position`, `internal_reference`, `approval_level` | columnas Revisó, puesto del comprador, Referencia interna y "Nivel N · Comprador" (si la evaluación registrada trae nivel; si no, se muestra el estado de la aprobación interna) |
| `is_current`, `current_folio`, `requisition_id`, `change_block`, `can_request_change`, `pending_change` | elegibilidad de MODIFICAR DESDE REQ. |
| `summary.statuses`, `summary.client_cards` | conteos del selector y de las tarjetas (mismo alcance, sin filtros) |

Los campos y el resumen anteriores (`decisions`, `clients`, `money`) no cambian; la tarjeta 9 los sigue usando.

### Estatus normalizado

- Una revisión `superseded`/`cancelled` siempre es **Sustituida**.
- Si existe estatus importado del sistema original (`legacy_status`), manda su etiqueta (Borrador, En revisión interna,
  Autorizada…, Enviada…, Aprobada, Rechazada, Solicitud de modificación/Cambios, Sustituida, Vencida; sin distinguir
  acentos ni mayúsculas). Una etiqueta distinta queda como `other` y se muestra tal cual.
- Sin etiqueta importada deciden los códigos: decisión del cliente (aprobada, rechazada, cambios solicitados); emitida o
  enviada con **vigencia vencida y sin decisión → Vencida** (derivado solo para mostrar; no se guarda nada); emitida →
  Enviada al cliente; aprobación interna aprobada → Autorizada internamente; en revisión → En revisión interna;
  borrador → Borrador.
- Pendientes (tarjetas) = Borrador, En revisión interna, Autorizada internamente, Enviada al cliente y Solicitud de
  modificación.

## Acciones

| Acción | Comportamiento |
| --- | --- |
| VER PDF | visor formal de la tarjeta 1 (`GET /customer-quotes/{id}`, iframe aislado, Imprimir PDF) |
| MODIFICAR DESDE REQ. | revisión vigente elegible → modificación controlada **R3A** real de la requisición (misma API, CSRF, idempotencia y revisión independiente). Revisión sustituida → aviso que remite a la vigente. Histórico importado, no RF1, otro capturista o solicitud pendiente → motivo de bloqueo |
| VALIDAR COMPRADOR | solo en Borrador / En revisión interna. Es la aprobación interna: **escritura comercial bloqueada**; se avisa "No se registró nada" |
| ELIMINAR | cotización emitida, aprobada, sustituida o con historial → no se elimina (regla del aviso ámbar). Borrador sin historial → confirmación escribiendo el folio exacto; al confirmar se informa "No se eliminó: escritura comercial bloqueada". No se pide contraseña porque no se envía nada |
| + Nueva cotización al cliente | abre la tarjeta 6 |

## Pruebas (sandbox sintético)

| Prueba | Resultado |
| --- | --- |
| `node --test tests/frontend/cq_matrix.test.mjs` | 10/10 (todas las unitarias: 129/129) |
| `tests/frontend/quotes_ui_e2e.cjs` (tarjeta 8: tarjetas, filtros, búsqueda, VER PDF, R3A, bloqueos; sin escrituras) | 179/179 |
| `tests/quotes_http_check.py` (filtro de estatus/cliente, facet, tarjetas, elegibilidad, 422) | 112/112 |
| `tests/frontend/quotes_revisions_write_ui_e2e.cjs` (R3A real sintética, `SF_SYNTHETIC_WRITES=1`) | 25/25 |
| `tests/frontend/modules_smoke_e2e.cjs` | 39/39 |
| Mapeo de etiquetas importadas evaluado en MariaDB 11.8.9 (14 casos, sin escribir datos) | correcto |

Para el sandbox se agregaron dos cotizaciones **sintéticas** fuera del repositorio (una en Borrador y otra enviada con
vigencia vencida) sobre requisiciones sintéticas; nunca sobre datos reales.

## VALIDAR COMPRADOR (30 nov 2026)

En un borrador creado en SupplyFlow, **VALIDAR COMPRADOR** abre la firma del Comprador asignado (pasa a «En revisión interna»).
A cualquier otra persona, o en una cotización importada, se le explica quién debe hacerlo o por qué no aplica. Revisión y
autorización se registran en la tarjeta 9. Ver `CONTROL_INTERNO_COTIZACION_CLIENTE.md`.

## EDITAR y enlace con la tarjeta 6 (30 nov 2026)

Reporte del usuario: «al crear una cotización (tarjeta 6) no aparece en la tarjeta 8» y «desde la tarjeta 8 no puedo editarla
en la tarjeta 6».

- **La cotización sí se guarda en la misma tabla que lee esta matriz** (`customer_quote_versions`, `scope=all`). La matriz no
  se despliega hasta elegir una tarjeta de cliente o **Abrir todas**, y ordena por **fecha de emisión** (25 por página): una
  cotización con fecha de emisión anterior puede quedar en la página 2 o siguientes. El buscador por folio la encuentra.
- **«Ver en la tarjeta 8 →»** (mensaje de guardado de la tarjeta 6) y **Ver matriz** en modo edición abren esta matriz con
  «Todas» y el folio ya buscado.
- **EDITAR** (nuevo, en cada fila) y **Editar** de la tarjeta 9 abren la tarjeta 6 **con la cotización cargada**: toman el
  comprador y la requisición del borrador y lo abren en modo edición. Regla (`editTarget`, `cqMatrix.mjs`):

| Cotización | EDITAR |
|---|---|
| Borrador creado en SupplyFlow, vigente, sin validar | Abre la tarjeta 6 en modo edición |
| **Importada** del sistema original (cualquier estatus), **autorizada**, **enviada** o **decidida** (vigente en su familia) | Abre la tarjeta 6 con **todos sus datos** como **nueva revisión Rev. N+1** de su familia que se edita y guarda; la original **no se modifica** (ver `COTIZACION_CLIENTE.md` → «Nueva revisión desde EDITAR») |
| Otra cotización de una requisición que **ya tiene** su borrador de SupplyFlow | La tarjeta 6 avisa que hay un solo borrador por requisición y ofrece **Abrir el borrador …** (4 dic 2026) |
| En revisión interna (validada o revisada) | Si la sesión es Comprador, Revisó o Autorizó asignados: ventana **Devolver a borrador** (motivo y firma) y, al confirmar, se abre en la tarjeta 6 en edición (4 dic 2026). Si no: explica el motivo |
| Revisión sustituida o cancelada | Explica que se edita la vigente de su familia |

Desde el 4 dic 2026 la «vigente» se cuenta **por familia**: una requisición importada con varias cotizaciones de folio propio
ya no bloquea Editar en las de revisión menor (ver `COTIZACION_CLIENTE.md` → «“Editar” (tarjetas 8 y 9) con varias
cotizaciones por requisición…»).

Pruebas: `customer_quote_write_ui_e2e.cjs` 33/33 (guardar → Ver matriz → EDITAR → guardar → «Ver en la tarjeta 8»),
`quotes_ui_e2e.cjs` 236/236, `customer_quote_approval_ui_e2e.cjs` 20/20, unidades (`editTarget`).
