# Cotizaciones › Decisión del cliente / Control de aprobación (17 nov 2026)

Tarjeta 9 de **Cotizaciones y Comparativo** con el diseño de referencia. Componente
`src/views/quotes/ClientDecisionCard.jsx`; lógica pura en `src/views/quotes/cqDecision.mjs` (reutiliza el estatus
normalizado de la tarjeta 8, `cqMatrix.mjs`).

## Diseño

1. "Control de aprobación del cliente" + insignia **Trazabilidad comercial**.
2. Cinco indicadores (revisión vigente de cada cotización): **Preparación interna** (Borrador / revisión),
   **Pendientes del cliente** (Enviadas sin respuesta), **Aprobadas** (Habilitan la compra), **Modificación**
   (Requieren nueva revisión) y **Rechazadas** (No autorizadas).
3. **Decisiones y aprobación por cliente**: tarjeta "Todos los clientes" (N clientes, Vista general) y una por cliente
   (iniciales, nombre, contacto principal) con Pendientes / Sin respuesta / Modificar y "N requisición(es)". Insignia
   "N cliente(s) · M pendiente(s)".
4. Al elegir una tarjeta: barra "N cotización(es) por atender" con **← Volver a tarjetas** y la lista de cotizaciones
   (folio · Rev., cliente · referencia · total, estatus). Por omisión muestra las **por atender**; se agregaron filtros
   rápidos Sin respuesta, Modificación, Aprobadas, Rechazadas y Todas para conservar la consulta del historial.

## Datos (solo lectura, `GET /api/v1/quotes/customer-quotes?scope=current` ampliado de forma aditiva)

| Parámetro / campo | Uso |
| --- | --- |
| `group` (`all`, `attention`, `prep`, `client`, `approved`, `change`, `rejected`) | etapa en el servidor; otro valor → 422 |
| `client` | tarjeta elegida |
| `summary.statuses` | indicadores (agrupados en el navegador con los mismos grupos del servidor) |
| `summary.client_cards[].attention / no_response / change / requisitions / contact` | conteos de cada tarjeta y contacto principal (`party_contacts`) |
| `GET /customer-quotes/{id}` | **Historial**: decisiones (canal, responsable, nota) y revisiones de la serie |

Grupos: preparación = Borrador, En revisión interna, Autorizada internamente; pendientes del cliente = Enviada al cliente
y **Vencida sin respuesta** (fue enviada y el cliente no ha decidido); modificación = Solicitud de modificación; por
atender = preparación + pendientes del cliente + modificación. El resumen anterior (`decisions`, `clients`, `money`) no
cambia.

## Acciones

| Acción | Comportamiento |
| --- | --- |
| Editar | abre la tarjeta 6 para editar y actualizar (4 dic 2026): borrador de SupplyFlow → edición; importada, autorizada, enviada o decidida → **nueva revisión Rev. N+1** de su familia (la original no cambia); en revisión interna → **Devolver a borrador** (motivo y firma) y se abre en edición; si la requisición ya tiene su borrador → «Abrir el borrador …». Regla completa en `COTIZACION_CLIENTE.md` → «“Editar” (tarjetas 8 y 9)…» |
| Ver PDF | visor formal (iframe aislado, Imprimir PDF) |
| ENVIAR AL CLIENTE | solo en Autorizada internamente. Sin PDF oficial: explica que primero se emite en la tarjeta 7 (botón «Ir a la tarjeta 7»). Con PDF oficial: **registra el envío** que hizo el usuario (fecha, hora, medio, destinatario, nota) y la cotización pasa a «Enviada al cliente». SupplyFlow no envía correos (3 dic 2026, `ENTREGA_CLIENTE.md`) |
| REGISTRAR DECISIÓN | en Enviada / Vencida: formulario con decisión (aprobada, solicita modificación, rechazada), fecha (no futura ni anterior a la emisión), hora, canal, quién decide por el cliente (se propone el contacto principal), comentario (obligatorio ≥ 10 caracteres al rechazar o pedir cambios) y evidencia PDF/PNG/JPG ≤ 8 MB (se guarda privada, detectada por su contenido). La fecha no puede ser anterior al envío. Avisa si se aprueba con la vigencia vencida. Al confirmar **se registra** en `customer_quote_decisions`, ligada al PDF enviado (3 dic 2026). Las importadas explican que no se modifican |
| MODIFICAR DESDE REQ. | en Solicitud de modificación: modificación controlada **R3A** real o motivo del bloqueo |
| Historial | decisiones y revisiones de la cotización |

## Pruebas (sandbox sintético)

| Prueba | Resultado |
| --- | --- |
| `node --test tests/frontend/cq_decision.test.mjs` | 7/7 (todas las unitarias: 136/136) |
| `tests/frontend/quotes_ui_e2e.cjs` (tarjeta 9 completa; sin escrituras) | 199/199 |
| `tests/quotes_http_check.py` (grupos, tarjetas, 422) | 132/132 |
| `tests/frontend/quotes_revisions_write_ui_e2e.cjs` (`SF_SYNTHETIC_WRITES=1`) | 25/25 |
| `tests/frontend/modules_smoke_e2e.cjs` | 39/39 |

En el sandbox se agregaron cotizaciones **sintéticas** fuera del repositorio (Autorizada internamente, Enviada,
Solicitud de modificación y Rechazada) sobre requisiciones sintéticas; nunca sobre datos reales.

## Control interno en la tarjeta 9 (30 nov 2026)

Cada cotización de SupplyFlow en preparación interna muestra **quién sigue** («Pendiente: validación del comprador / revisión de
… / autorización de …») y, solo a esa persona, los botones **Validar comprador**, **Registrar revisión**, **Autorizar** y
**Devolver a borrador** (con motivo). Cada firma se confirma en un cuadro con la constancia y la huella SHA-256. El **Historial**
agrega las firmas internas. Ver `CONTROL_INTERNO_COTIZACION_CLIENTE.md`. Desde el 3 dic 2026 «Enviar al cliente» y «Registrar
decisión» guardan en MariaDB para las cotizaciones de SupplyFlow y el Historial muestra el PDF oficial, el envío, quién registró
cada paso y la evidencia: ver `ENTREGA_CLIENTE.md`.
