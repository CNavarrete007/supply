# Campana · guardado en MariaDB y tiempo real (17 dic 2026)

Autorizado por el usuario: «Habilitar campana», con destinatarios **«Solo a quien lo hizo»**.

> **Estado en la PC del usuario (17 dic 2026):** activada con `SupplyFlow-Activate-Notifications.ps1 -Phase Apply -Confirmar`
> (terminó en `DONE`). No hace falta repetirlo; `Inspect` solo confirma el estado.

> **Solo lo necesario (17 dic 2026, vigente):** la campana notifica **únicamente** lo que el servidor guardó por ti (altas, cambios y
> eliminaciones, `action.*`) y los avisos de flujo dirigidos a ti (p. ej. la solicitud de modificación de OC). Los mensajes de las
> pantallas ya **no** se guardan ni cuentan: aparecen unos segundos en la esquina y desaparecen. Cambiar de pestaña o tarjeta no
> notifica nada. Ver la sección «Solo lo necesario» más abajo; lo que sigue describe cómo nació la campana.
>
> **Guardado solo con el botón (17 dic 2026, vigente):** Clientes, Proveedores y Suministros ya **no** guardan solos; solo al pulsar
> «Guardar cliente / proveedor / suministro» (pedido del usuario: «guarda en automático y no manualmente»).
>
> **Solo registrar, actualizar y eliminar (21 dic 2026, vigente):** la campana notifica **solo** al registrar (dar de alta), actualizar
> (guardar cambios) y eliminar en cada módulo de Control, Catálogos, Operación y Seguimiento; cada notificación dice cuál de las tres fue
> («Registro», «Actualización», «Eliminación») y el módulo. Autorizar, revisar, emitir, enviar, decidir, cancelar, la clave del portal,
> bloquear o activar usuarios y cambiar la contraseña **ya no notifican** (elegido por el usuario: «Dejan de notificar»). Ver la
> sección «Solo registrar, actualizar y eliminar».
>
> **Una por guardado (17 dic 2026, vigente):** cada «Guardar» que cambia algo es **una** notificación al instante («… registrado/a» o
> «… actualizado/a»), también justo después del alta. Un reintento de la misma petición o un guardado sin cambios no notifica. La
> agrupación «Sin repetición al guardar» (una por registro durante 10 minutos) **se quitó**: existía por el guardado automático y, con
> el botón, ocultaba tus guardados. Ver «Una por guardado».

Antes, la campana solo **leía** de MariaDB. Al habilitarla (17 dic 2026) se guardaban también los avisos de las pantallas; eso se
quitó el mismo día con «Solo lo necesario».

| Acción | Qué se guarda | Dónde |
|---|---|---|
| Una petición que guarda algo termina bien (filtro `ActionNotice`) | Una notificación **tuya** `action.<área>.<tipo>` (registro, actualización o eliminación; 21 dic 2026) con título y mensaje del servidor | `notifications` |
| «Marcar leída» en una notificación | `is_read = 1` y `read_at` de esa notificación, solo si es tuya | `notifications` |
| «Marcar todas como leídas» | Lo mismo para todas tus no leídas (también las de flujo, p. ej. la solicitud de modificación de OC) | `notifications` |

**Nunca se notifica a otra persona.** Cada quien ve solo sus notificaciones (como antes).

**Tiempo real.** La campana se actualiza:

- al instante en la pestaña donde se guardó el aviso o terminó la petición (cabecera `X-SF-Notification`);
- en las demás pestañas abiertas del mismo navegador (`BroadcastChannel`);
- al volver a la pestaña;
- cada 3 segundos mientras la pestaña está visible, con un pulso ligero (`GET /api/v1/notifications/pulse`) que solo recarga la
  lista cuando algo cambió. Así llega también a otras ventanas o equipos de la misma persona.

Ver «Campana en tiempo real: tus peticiones» más abajo.

**Lo que no notifica** (desde «Solo lo necesario»): los mensajes de las pantallas (aviso temporal en la esquina) y cambiar de
pestaña o tarjeta (nada). La sección «En esta sesión (no se guardan)» ya no existe.

## Campana en tiempo real: tus peticiones (17 dic 2026)

Autorizado por el usuario: «Habilita la campana en tiempo real, en cuanto el usuario haga una petición, este notifique en tiempo real
y se vaya guardando por fecha». Eligió destinatarios **«Solo a quien la hizo»** y estas áreas: **Requisiciones y cambios, Cotización
al cliente, Órdenes de compra y Recepción, entrega y factura**.

**Qué pasa.** Cuando una petición de esas áreas termina bien en el servidor (2xx), el filtro global `App\Filters\ActionNotice` guarda
en `notifications` una notificación **para quien la hizo** y nadie más.

- Destinatario = remitente = usuario en sesión. El tipo es `action.<área>` (`requisition`, `customer_quote`, `purchase_order`,
  `reception`, `invoice`).
- El título y el mensaje los arma el servidor con el folio real. Ejemplos: «Requisición REQ-… actualizada (versión 3)», «Factura
  FAC-2026-0061 cancelada», «Registraste la recepción REC-… de la OC OC-… (62.5 % recibido).».
- Queda **ligada al documento** (`entity_id`): el botón «Factura FAC-… →» de la campana abre su módulo.
- Responde la cabecera `X-SF-Notification: <id>`. La campana la detecta y se actualiza en ese momento, sin esperar el pulso.

**Cuándo no se guarda.**

- Peticiones rechazadas (4xx/5xx) y repeticiones de una petición ya hecha (`replayed: true`, misma `Idempotency-Key`).
- Consultas (GET). Desde la ampliación «Todos los formularios» (abajo) ya no hay módulos fuera: solo se excluyen las peticiones de
  sesión y de la propia campana.
- Si la cuenta `notifywrite` no está activa o algo falla, **la petición responde igual** y la cabecera
  `X-SF-Notification-Status` dice `unavailable` o `error`. Entonces la pantalla guarda su propio aviso, como antes.

**Sin duplicados.** Si una petición ya generó su notificación, el aviso verde/informativo que la pantalla muestra en los siguientes 8
segundos no se guarda otra vez. Los avisos de error o advertencia sí se guardan siempre.

**Por fecha.** La lista se agrupa por día local, del más reciente al más antiguo:

- «Hoy», «Ayer» y luego la fecha completa, p. ej. «Lunes, 14 de octubre de 2026».
- Las de las últimas 24 horas muestran tiempo relativo («hace 5 min»); las anteriores, la hora.
- El origen dice «Tu petición · Requisiciones y cambios», «Aviso de tu sesión» o «De: <persona>» (flujo).

**Peticiones que notifican (29).** `tests/action_notice_rules_test.php` comprueba contra `Routes.php` que cada ruta de escritura de
estas áreas tenga su regla y que no sobre ninguna.

| Área | Peticiones |
|---|---|
| Requisiciones y cambios (12) | Registrar, crear desde historial, editar y regularizar una requisición; registrar y editar un borrador; registrar una solicitud de cambio, decidirla (R3B), retirarla, registrar la conciliación comercial (R3C2), registrar una constancia de ejecución y revisarla (R3C3) |
| Cotización al cliente (9) | Crear y editar el borrador; validar comprador; revisar; autorizar; devolver a borrador; emitir el PDF oficial; registrar el envío; registrar la decisión del cliente |
| Órdenes de compra (2) | Registrar la solicitud de modificación; registrar la firma «Compró», «Preparó» o «Autorizó» |
| Recepción, entrega y factura (6) | Registrar una recepción; registrar el formato de entrega firmado; registrar, editar, cancelar y eliminar (lógico) una factura |

**Límites y cuenta.**

- Tope de seguridad de 120 notificaciones de peticiones por minuto por persona. Si se rebasa, la petición se guarda igual y solo
  se omite su notificación.
- Usa los mismos **7 permisos** de `supplyflow_notifywrite_local` (INSERT en `notifications`). No hay migraciones ni permisos
  nuevos, y no cambia ningún documento.
- El vínculo y el folio se leen con la cuenta API (solo lectura).

**Diagnóstico.**

- `GET /api/v1/notifications/pulse` → `{"summary": {"total", "unread"}, "latest"}`: una consulta, solo de tus notificaciones.
- `GET /api/v1/notifications/write-status` agrega `actions: {areas: [...], endpoints: 63}` (16 áreas desde la ampliación «Todos los
  formularios») y `pulse_seconds: 3`.

**En la PC.** No requiere activación: la cuenta `notifywrite` ya está activa. Basta `git pull` y Ctrl+F5. La API toma el código PHP
nuevo de la carpeta montada `backend/app`, sin recrearla.

## Todos los formularios (17 dic 2026)

Reporte del usuario: «Ya funciona la campana en tiempo real, solo que al guardar o dar de alta en cada formulario no lo notifica en
la campanita». Se amplió el mismo filtro `ActionNotice` a **todas** las peticiones de escritura de `Routes.php`, con las mismas reglas:
solo a quien la hizo, al terminar bien (2xx, no `replayed`), mismos 7 permisos, sin migraciones ni activación (`git pull` y Ctrl+F5).

**Peticiones que notifican: 63 en 16 áreas** (29 de antes + 34 nuevas). `tests/action_notice_rules_test.php` comprueba que **cada**
ruta de escritura de `Routes.php` tenga su regla, salvo las excluidas, y que no sobre ninguna.

| Área nueva | Peticiones | Ejemplo del título |
|---|---|---|
| Clientes (6) | Alta (también la automática del formulario), edición, eliminar (lógico), guardar importación, generar clave del portal, deshabilitar portal | «Cliente C-0042 registrado» |
| Proveedores (3) | Alta, edición, eliminar (lógico) | «Proveedor P-0107 eliminado» |
| Suministros de proveedores (2) | Alta y edición | «Suministro «Cemento gris» registrado» |
| Categorías (3) | Alta, edición y eliminación | «Categoría cat_… registrada» |
| Contratista (2) | Alta y edición de la empresa | «Empresa contratista … actualizada» |
| Gestión del Contratista (3) | Registrar y editar la validación interna; guardar la estrategia / lotificación | «Estrategia de REQ-… guardada (versión 2)» |
| Servicios Operativos (2) | Requisición maestra de servicio y expediente | «Requisición de servicio … registrada» |
| Cotizaciones · RFQ y proveedor (4) | Registrar RFQ, marcarla como enviada, registrar y editar la cotización del proveedor | «RFQ RFQ-… enviada» |
| Usuarios y roles (7) | Alta y edición de usuario, bloquear/activar/eliminar, acceso Master Admin, alta/edición/eliminación de rol | «Usuario … dado de alta» |
| Configuración (1) | Guardar cualquiera de las pestañas 1 a 5 | «Configuración guardada · Correos automáticos» |
| Tu cuenta (1) | Cambiar tu contraseña | «Cambiaste tu contraseña» |

**Excluidas (6).** Iniciar y cerrar sesión, las dos peticiones de la propia campana (`POST /notifications` y `/notifications/read`) y
el inicio y cierre de sesión del portal del cliente (el cliente no tiene campana).

**Cuidados.**

- **Clientes, proveedores, suministros, categorías, contratistas, usuarios, roles y configuración no se ligan** a su registro
  (`entity_id` vacío). Clientes y Proveedores cuentan las notificaciones como historial; ligarlas impediría «Eliminar» (solo sin
  historial). El nombre o número va en el título y el mensaje, tomado de la respuesta o del formulario.
- **Nunca** se guarda en la campana la clave del portal ni una contraseña: el texto se arma solo con número, nombre y conteos, y las
  pruebas comprueban que la clave generada no está en MariaDB.
- **Cambiar tu contraseña** cierra tus sesiones antes de que el filtro termine; por eso `ActionNotice` también corre **antes** de cada
  petición con regla (identifica a la persona al inicio). La notificación queda guardada y la ves al entrar de nuevo.
- Clientes, Proveedores y Suministros guardaban solos (guardado automático) hasta el 17 dic 2026; desde entonces solo guardan con su
  botón. Cada guardado es una petición; el alta y las ediciones seguidas del mismo registro son una sola notificación.
- Las cotizaciones RFQ/proveedor y Servicios Operativos notifican con el mismo filtro; en el entorno de pruebas no hay sus cuentas de
  escritura (`quotewrite`, `servicewrite`), así que sus textos se probaron con unidades y no de extremo a extremo.

**Arreglo del pulso.** El primer pulso solo memorizaba el estado del servidor. Si algo cambiaba entre la carga de la campana y ese
pulso (p. ej. «Marcar todas como leídas» desde otra sesión), el contador quedaba desfasado hasta el siguiente cambio. Ahora cada pulso
compara también con el resumen que se muestra y recarga si no coincide.

## Solo lo necesario (17 dic 2026)

Reporte del usuario: «notifica por cualquier clickeo en las tarjetas en ciertas clases, no hace su función de manera cuando necesite
notificar algo, notifica por cualquier asunto innecesario que no debería mandar una notificación».

**Causa.** Cada pantalla manda sus mensajes a la campana (`onNotify`):

- En Flujo del Proceso, Contratista y Gestión del Contratista, cada clic en una pestaña o tarjeta mandaba «Visualizando sección…» /
  «Navegando a…». Quedaba en «En esta sesión» y **subía el contador**. Lo mismo hacía «Continuar…» de la matriz de Requisiciones.
- Los demás mensajes se guardaban en MariaDB como `session.*`: «Exportar CSV», «Identidad Visual» (elegir logotipo), «Archivo
  leído», «El navegador bloqueó la ventana», «Factura incompleta», etc. No son eventos, son la respuesta inmediata de la pantalla.

**Ahora la campana notifica solo eventos:**

| Llega a la campana | No llega a la campana |
|---|---|
| Lo que guardaste, diste de alta o eliminaste en MariaDB (63 peticiones, `action.*`) | Cambiar de pestaña o tarjeta (no se muestra nada) |
| Avisos de flujo dirigidos a ti (p. ej. solicitud de modificación de OC) | Mensajes de las pantallas: aparecen unos segundos en la esquina (5 s; 8 s los de advertencia o error) y desaparecen solos, sin guardarse ni contar |

- **Ediciones seguidas cuentan como una** (primera versión, reemplazada por «Sin repetición al guardar»): solo se agrupaban
  ediciones con la notificación más reciente, sin leer y del mismo título; el alta y la primera edición seguían siendo dos.
- **Lo ya guardado.** Los avisos de pantalla que se guardaron antes (`session.*`) dejan de mostrarse y de contarse en la campana
  (lista, pulso y resúmenes usan `NotificationReadRepository::VISIBLE`). **No se borra nada:** las filas siguen en MariaDB.
- `POST /api/v1/notifications` (aviso propio) sigue existiendo por compatibilidad, pero la interfaz ya no lo usa y lo que guarde no se
  muestra en la campana.
- Si la petición que acaba de terminar ya llegó a la campana, su mensaje de éxito no se repite en la esquina (8 s).
- `GET /api/v1/notifications/write-status` agrega `shows: "events"` y `actions.coalesce` (ver la sección siguiente).
- Sin migraciones ni permisos nuevos (mismos 7 de `notifywrite`) y sin activación: `git pull` y Ctrl+F5.

## Solo registrar, actualizar y eliminar (21 dic 2026, vigente)

Pedido del usuario: «notifica por cada acción que haga el usuario, la función y lógica que quiero que lleve la campanita es al
registrar/guardar, actualizar y eliminar en cada modulo de cada una de las clases desde control, catálogos, operación y seguimiento».
A la pregunta de qué hacer con las demás acciones eligió **«Dejan de notificar (Recomendado)»**.

**Qué notifica.** Cada petición de escritura de `ActionNoticeRules` tiene un tipo (`ActionNoticeRules::kind()`):

| Tipo | Etiqueta en la campana | Peticiones |
|---|---|---|
| `create` | **Registro** (verde) | 25: requisición nueva y desde historial, borrador, solicitud de cambio, conciliación y constancia R3C, cotización al cliente, solicitud de modificación y firmas de la OC, recepción por partida y entrega firmada, factura, cliente e importación de clientes, proveedor, suministro, categoría, contratista, validación de Gestión, requisición de servicio y servicio, RFQ, cotización del proveedor, usuario y rol |
| `update` | **Actualización** (azul) | 16: requisición, regularización, borrador, cotización al cliente, factura, cliente, proveedor, suministro, categoría, contratista, validación y estrategia de Gestión, cotización del proveedor, usuario, rol y cada pestaña de Configuración |
| `delete` | **Eliminación** (rojo) | 5 + 1: factura, cliente, proveedor, categoría y rol; y ELIMINAR un usuario desde la matriz (`POST /users/{id}/status` con acción `delete`) |

Por módulo: Requisiciones y cambios, Cotización al cliente, Órdenes de compra, Recepción y entrega, Factura, Clientes, Proveedores,
Suministros, Categorías, Contratista, Gestión del Contratista, Servicios Operativos, Cotizaciones · RFQ y proveedor, Usuarios y roles y
Configuración. La notificación conserva su título y mensaje («Cliente … registrado», «Factura … eliminada») y, delante del título, la
etiqueta del tipo; debajo, el origen «Tu petición · <módulo>».

**Qué ya no notifica (16 acciones de flujo, `ActionNoticeRules::silentCodes()`):** decidir y retirar una solicitud de cambio, revisar
una constancia R3C3; validar comprador, revisar, autorizar, devolver, emitir el PDF, registrar el envío y la decisión del cliente de una
cotización; cancelar una factura; generar y deshabilitar la clave del portal; marcar una RFQ como enviada; bloquear y activar usuarios
(y el antiguo `users/{id}/access`); cambiar la propia contraseña. La petición se guarda igual y responde
`X-SF-Notification-Status: skipped`. Tampoco notifican, como antes, el reintento (`replayed`), lo rechazado y lo guardado sin cambios.
Los avisos de flujo dirigidos a la persona (`notification_type = 'workflow'`, p. ej. la solicitud de modificación de OC para quien
debe atenderla) **siguen** apareciendo.

**Tipo en MariaDB.** Las notificaciones nuevas se guardan como `action.<área>.<tipo>` (p. ej. `action.client.create`,
`action.invoice.delete`; máximo 29 caracteres en `notification_type VARCHAR(64)`, sin CHECK). `GET /api/v1/notifications` agrega
`kind` (`create`/`update`/`delete`) a cada notificación de petición.

**Notificaciones guardadas antes (tipo `action.<área>`).** No se borra ni se modifica ninguna fila. La campana las clasifica por el
título (`ActionNoticeRules::LEGACY_CRUD_REGEXP`): «… registrada/o», «… creada/o», «… dado de alta», «… guardada», «… regularizada»,
«… firmada» = Registro o Actualización; «… actualizada/o» = Actualización; «… eliminada/o» = Eliminación. Las de acciones de flujo
(clave del portal, portal deshabilitado, factura cancelada, cambio aprobado o retirado, cotización autorizada/emitida/enviada, envío
o decisión del cliente registrados, usuario bloqueado o activado, acceso actualizado, «Cambiaste tu contraseña») quedan **ocultas**:
no aparecen ni cuentan en el contador (`NotificationReadRepository::visible()`, igual que los `session.*`). En la base sintética se
ocultaron 140 de 591; en la base del usuario el número dependerá de su historial. «Marcar todas como leídas» las marca también
(no se ven; tampoco se borran).

**Sin cambios de cuenta ni de base.** Mismos 7 permisos de `notifywrite`, sin migraciones ni activación: `git pull` y Ctrl+F5 (no hace
falta reiniciar la API). `GET /api/v1/notifications/write-status` → `actions.kinds: ["create","update","delete"]` y
`actions.silent: 16`.

## Una por guardado (17 dic 2026, vigente)

Reporte del usuario: «Ya funciona, ya guarda solo con el botón, pero ahora no notifica a la campanita de notificaciones solo, notifica
cuando se generó una clave del portal del cliente».

**Causa.** La agrupación de la sección siguiente (alta y ediciones de un mismo registro = una notificación mientras se vuelva a guardar
antes de 10 minutos) se hizo para el guardado automático. Con el guardado solo por botón, cada clic en «Guardar cliente» caía dentro de
esa ventana y respondía `X-SF-Notification-Status: coalesced`: la campana no cambiaba. La clave del portal sí notificaba porque nunca
se agrupó.

**Ahora.**
- Cada petición de escritura que termina bien y guarda algo es **una notificación propia** (`X-SF-Notification-Status: saved`): el alta
  («Cliente … registrado») y cada «Guardar» posterior («Cliente … actualizado»), aunque sea el mismo registro, en seguida o con la
  anterior ya leída. Llega al instante a la campana y a tus otras pestañas.
- **No notifican:** un reintento de la misma petición (misma Idempotency-Key, `replayed`), una petición rechazada (4xx/5xx) y un
  guardado que no cambió nada (`saved: false`, p. ej. una pestaña de Configuración sin cambios). En Clientes, Proveedores y Suministros
  pulsar «Guardar» sin cambios ni siquiera llega al servidor («Sin cambios pendientes»).
- Se quitaron `ActionNoticeRules::COALESCE`/`sessionKey()` y la marca `notifications.action-session` de `createAction()`. Las marcas que
  quedaron en `idempotency_keys` vencen solas y ya no se leen; no se borra nada.
- `GET /api/v1/notifications/write-status` → `actions.per: "save"` (ya no hay `actions.coalesce`).
- Mismos 7 permisos de `notifywrite`, sin migraciones ni activación: `git pull` y Ctrl+F5.

## Sin repetición al guardar (17 dic 2026) — reemplazado

> Reemplazado el mismo día por «Una por guardado»: la agrupación por registro ya no existe.

Reporte del usuario: «aun sigue notificando el guardado repetitivamente».

**Causa (comprobada en la interfaz con datos sintéticos).** Clientes, Proveedores y Suministros guardaban solos 1.5 s después de cada
cambio (hasta el 17 dic 2026; ahora solo con su botón): el primer guardado **da de alta** el registro y los siguientes lo **actualizan**. La agrupación anterior solo juntaba
actualizaciones con la notificación más reciente y del mismo título, así que:

- capturar un cliente nuevo dejaba **dos** notificaciones («Cliente … registrado» y «Cliente … actualizado»);
- en Suministros, Contratista y Usuarios el título lleva el **nombre**: al escribirlo en varias pausas cada guardado tenía otro
  título y era otra notificación;
- guardar otro registro en medio, leer la notificación o pasar 10 minutos desde la primera volvía a notificar.

**Ahora: una notificación por registro y sesión de captura.**

- El **alta y las ediciones** de un mismo registro comparten una llave: familia + **id del registro** (no el título, que puede
  cambiar mientras escribes). Son 28 códigos en 14 familias (`ActionNoticeRules::COALESCE`): requisición (alta, desde historial y
  edición), borrador, cotización al cliente, factura, cliente, proveedor, suministro, categoría, contratista, validación de Gestión,
  cotización del proveedor, usuario, rol y cada pestaña de Configuración.
- Mientras vuelvas a guardar ese registro antes de **10 minutos desde tu último guardado** (ventana deslizante), no se crea otra
  notificación, **aunque ya la hayas leído** o hayas guardado otros registros en medio. La petición responde la existente con
  `X-SF-Notification-Status: coalesced` y la campana no cambia.
- Tras una pausa de 10 minutos, el siguiente guardado de ese registro es una notificación nueva («… actualizado/a»).
- Eliminar, cancelar, decidir, firmar, regularizar, registrar recepciones/entregas y generar la clave del portal **siempre**
  notifican: son eventos propios. En Aprobaciones de cotización, una versión nueva de la política también es otra notificación.
- **Un guardado que no cambió nada no notifica** (p. ej. una pestaña de Configuración guardada sin cambios, `saved: false`).
- La notificación conserva el texto de su **primer** guardado (la cuenta no puede reescribir notificaciones). Por eso los mensajes de
  edición ya no llevan «(versión N)», que dejaría de estar al día; y en Suministros el título muestra el nombre que tenía al darlo de
  alta.
- **Dónde vive la sesión.** Una fila por persona y registro en `idempotency_keys` (`endpoint_code = notifications.action-session`,
  solo la huella SHA-256 de la llave, el id de la notificación y su vencimiento), en la misma transacción que la notificación. La
  cuenta `notifywrite` ya tenía SELECT, INSERT y UPDATE en esa tabla: **sin migraciones ni permisos nuevos** (siguen 7). No se borra
  nada.
- `GET /api/v1/notifications/write-status` → `actions.coalesce: {codes: 28, minutes: 10, per: "record", sliding: true}`.
- Sin activación en la PC: `git pull` y Ctrl+F5.

## Reglas (el servidor es la autoridad)

- `POST /api/v1/notifications`: JSON `{"title", "message"?, "kind"?}`.
  - Título de 1 a 160 caracteres, sin caracteres de control.
  - Mensaje de hasta 2,000 caracteres; se permiten saltos de línea.
  - `kind`: `info` (predeterminado), `success`, `warning` o `error`.
  - Campos desconocidos → `422 INVALID_NOTIFICATION` con el campo. **No** existe un campo de destinatario: el servidor siempre usa
    al usuario de la sesión.
- Requiere sesión de cualquier usuario interno activo, `X-SF-CSRF` e `Idempotency-Key` (UUID).
  - Un reintento con la misma clave devuelve la misma notificación (`200`, `replayed: true`).
  - La misma clave con otro contenido responde `409 IDEMPOTENCY_CONFLICT`.
- Límite de 30 avisos por minuto y 2,000 por día por persona: `429 TOO_MANY_NOTICES`. El aviso se queda en la sesión.
- `POST /api/v1/notifications/read`: `{"ids": [...]}` (1 a 100 ids públicos) o `{"all": true}`.
  - Solo cambia `is_read`/`read_at` de filas cuyo destinatario eres tú; los ids ajenos se ignoran (0 actualizadas).
  - Repetirlo no cambia nada.
- `GET /api/v1/notifications/write-status`: diagnóstico de solo lectura (`enabled`, `code`, `expected_grants: 7`,
  `missing_grants`, `recipients: "self"`, `limits`).
- Sin bitácora: la propia fila guarda quién (remitente), cuándo (`created_at`) y cuándo se leyó (`read_at`). No cambia documentos ni
  datos comerciales.
- `GET /api/v1/notifications` ya no devuelve `read_only` ni `mark_read_enabled`; el estado del guardado está en `write-status`.

### Errores

| Código | Significado |
|---|---|
| `401 NOT_AUTHENTICATED` | Sin sesión |
| `403 CSRF_INVALID` | Falta o no coincide el token CSRF |
| `415 JSON_REQUIRED` · `413 PAYLOAD_TOO_LARGE` | No es JSON o pesa más de 16 KB |
| `422 IDEMPOTENCY_REQUIRED` · `422 INVALID_NOTIFICATION` · `422 INVALID_REQUEST` | Clave, cuerpo o parámetros inválidos |
| `409 IDEMPOTENCY_CONFLICT` · `409 IDEMPOTENCY_PENDING` | Clave reutilizada con otro contenido / aviso aún guardándose |
| `429 TOO_MANY_NOTICES` | Límite de frecuencia |
| `503 NOTIFY_WRITE_NOT_PROVISIONED` · `NOTIFY_WRITE_ACCOUNT_REJECTED` · `NOTIFY_WRITE_GRANTS_INCOMPLETE` | Falta activar la cuenta en este equipo |

### Sigue sin hacerse

- Notificar a otras personas (se eligió «Solo a quien lo hizo» / «Solo a quien la hizo»). Por ejemplo, avisar al autorizador o al
  comprador; la única notificación a otra persona sigue siendo la de la solicitud de modificación de OC, que ya existía.
- Borrar notificaciones o marcarlas como no leídas.

## Cuenta SQL `supplyflow_notifywrite_local`

**7 permisos**, sin DELETE y sin permisos globales ni de esquema:

| Tipo | Permisos |
|---|---|
| Tabla (5) | SELECT/INSERT `notifications`; SELECT/INSERT/UPDATE `idempotency_keys` |
| Columna (2) | UPDATE `notifications.is_read`, `notifications.read_at` |

No puede cambiar el destinatario, el texto ni el documento de una notificación, ni ninguna otra tabla. No hay migraciones: la tabla
`notifications` ya existía. El contrato está en `docker/supply-notifywrite/provision.py` y en
`NotificationWriteRepository::GRANTS`; `tests/notifywrite_contract_check.py` comprueba que coincidan.

Archivos: overlay `compose.supply-notifywrite.yml`, secreto `secrets\notifywrite-db-password.txt` en el directorio privado,
herramienta `notifywrite-db-tools` (perfil `notifywrite-tools`, contenedor sin red).

## Activación en la PC (requiere tu autorización)

Requisitos: la aplicación en marcha, Docker Desktop abierto y la rama actualizada.

```powershell
cd C:\Dev\supply
git pull origin claude/sharp-hawking-rmk7kl
```

Mientras no se active, la campana sigue funcionando como antes: lee de MariaDB y deja los avisos en la sesión. Lo explica al pie.

### Opción A · Script (recomendada)

`SupplyFlow-Activate-Notifications.ps1` hace todo y se detiene ante cualquier resultado inesperado. No muestra contraseñas y no repite
lo que ya esté hecho.

**1. Revisar (solo lectura).**

```powershell
powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-Notifications.ps1
```

**2. Activar.**

```powershell
powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-Notifications.ps1 -Phase Apply -Confirmar
```

La fase Apply:

1. Respalda la base en `C:\Dev\supply-docker-private\backups\antes-notifywrite-<fecha>.sql` y comprueba que terminó completo.
2. Si falta el secreto, lo crea: 64 hex aleatorios, con los mismos permisos de Windows que `api-db-password.txt`.
3. Crea la cuenta con sus 7 permisos (`provision`) y la verifica.
4. Recrea **solo** `api` con **todos** los overlays más `compose.supply-notifywrite.yml`. Los volúmenes se conservan.
5. Espera a que la API quede `healthy` y comprueba `health` = 200 y que, sin sesión, `write-status` y `recovery/catalogs` respondan 401.

Si termina con `[DONE]`, sigue con la comprobación final. Si dice `[BLOCKED]`, **no lo repitas**: comparte la salida (no contiene
contraseñas).

### Opción B · Pasos manuales (PowerShell, desde `C:\Dev\supply`)

**Paso 1 · Variables, overlays y respaldo.** El respaldo debe pesar varios MB. Si pesa 0 o hay un error, **detente**.

```powershell
cd C:\Dev\supply
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
$secret = Join-Path $priv 'secrets\notifywrite-db-password.txt'
$files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
           'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml')
foreach ($x in 'catalogwrite','useradmin','mgmtwrite','quotewrite','servicewrite','powrite','receptionwrite','invoicewrite','settingswrite','portal') { if (Test-Path -LiteralPath (Join-Path $priv "secrets\$x-db-password.txt")) { $files += "compose.supply-$x.yml" } }
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
$backup = Join-Path $priv ("backups\antes-notifywrite-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --hex-blob --default-character-set=utf8mb4 --result-file=/tmp/antes-notifywrite.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-notifywrite.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-notifywrite.sql
Get-Item $backup | Select-Object Name, Length
```

**Paso 2 · Secreto de la cuenta.** Son 64 caracteres hexadecimales aleatorios y no se muestran. Se copian los permisos de Windows de
otro secreto.

```powershell
if (-not (Test-Path -LiteralPath $secret)) {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $_.ToString('x2') }) | Set-Content -LiteralPath $secret -NoNewline -Encoding ascii
}
$ref = Get-Acl -LiteralPath (Join-Path $priv 'secrets\api-db-password.txt')
$acl = Get-Acl -LiteralPath $secret
$acl.SetSecurityDescriptorSddlForm($ref.GetSecurityDescriptorSddlForm('Access'), 'Access')
Set-Acl -LiteralPath $secret -AclObject $acl
```

**Paso 3 · Agregar el overlay y comprobar sin cambiar nada.** Debe responder `"error_code": "SQL_ACCOUNT_MISSING"`. Si dice
`SQL_CREDENTIAL_MISMATCH` o `WRONG_SCHEMA`, **detente**.

```powershell
$compose += @('-f', (Join-Path $root 'compose.supply-notifywrite.yml'))
& docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
& docker.exe @compose --profile notifywrite-tools run --rm notifywrite-db-tools verify
```

**Paso 4 · Crear la cuenta y sus permisos.** Ambos comandos deben responder `"result": "PASS"`, `"grants": 5` y `"column_grants": 2`.

```powershell
& docker.exe @compose --profile notifywrite-tools run --rm notifywrite-db-tools provision
& docker.exe @compose --profile notifywrite-tools run --rm notifywrite-db-tools verify
```

**Paso 5 · Recrear solo la API con la cuenta.** `$compose` ya incluye **todos** los overlays de los pasos 1 y 3. Debe quedar
`healthy`. El volumen `supply_supplyflow_api_writable` **no** se borra.

```powershell
& docker.exe @compose --profile dev up -d --no-deps --force-recreate api
& docker.exe @compose ps api
```

### Comprobación final

1. Con tu sesión abre `http://localhost:8080/api/v1/notifications/write-status`. Debe decir `"enabled":true`, `"code":"OK"` y
   `"expected_grants":7`.
2. Recarga SupplyFlow con **Ctrl+F5**. Al pie de la campana dice «Solo se notifica al registrar, actualizar o eliminar en cada módulo…» (sin la cuenta diría «El guardado
   de la campana no está disponible en este equipo…»; textos sin detalles técnicos desde el 21 dic 2026).
3. Prueba sin datos de negocio: **Reportes → Generar reporte → Exportar CSV**. El contador de la campana sube 1 al instante y el
   aviso aparece como «Aviso de tu sesión». Recarga la página: sigue ahí. Presiona «Marcar leída» y recarga: sigue leída.

Desde ahora el arranque normal (`CLAUDE.md`, `SupplyFlow-Restore-INT03.ps1`) agrega `compose.supply-notifywrite.yml` si existe su
secreto. Los scripts de activación de Configuración, Portal y U2 también lo incluyen al recrear la API.

**Verificación en tu base (solo lectura):** phpMyAdmin → `supplyflow_dev` → SQL → pega `tests/sql/notifications_write_check.sql`.
Las filas 01 a 06 deben dar 0.

### Problemas

- **`SQL_CREDENTIAL_MISMATCH`**: la cuenta ya existe con otra contraseña. Pasa si el secreto se borró o regeneró. No se rota
  automáticamente: pide ayuda antes de cambiar credenciales.
- **El secreto no tiene 64 hex**: no lo edites a mano. Si la cuenta aún no existe (`SQL_ACCOUNT_MISSING`), puedes borrar el archivo y
  repetir.
- **La campana sigue diciendo que el guardado no está habilitado**: la API se recreó sin el overlay. Repite el paso 5 (o el script)
  con todos los overlays.

## Pruebas (datos sintéticos)

| Prueba | Resultado |
|---|---|
| `tests/notifications_write_http_check.py` (escribe; usuarios QA; el aviso de pantalla ya no aparece en la campana; el resumen es el visible) | 34/34 |
| `tests/frontend/notifications_write_ui_e2e.cjs` (escribe; Exportar CSV = aviso temporal sin guardar ni contar, navegar no notifica, categoría al instante y en otra pestaña con la etiqueta «Registro», marcar leída/todas, sin cuenta) | 26/26 |
| `tests/notifywrite_contract_check.py` (estático) | 27/27 |
| `tests/notifications_http_check.py` (solo lectura, apto para la base real; con `SF_OTHER_USER` y `SF_SQLQ` compara el resumen con las visibles en MariaDB) | 12/12 |
| `tests/frontend/notifications_ui_e2e.cjs` (solo lectura; abrir una no leída solo intenta marcarla; cambiar de pestaña no notifica; etiqueta Registro/Actualización/Eliminación y ninguna acción de flujo; dos comprobaciones dependen de los datos) | 20/20 |
| `tests/frontend/notifications_model.test.mjs` (unidades; incluye origen, sin duplicados, agrupación por fecha y tipo create/update/delete, también de las anteriores) | 10/10 |
| `tests/action_notice_rules_test.php` (las 63 reglas contra `Routes.php`, excluidas, textos sin claves ni contraseñas, 16 áreas; sin agrupación por registro, altas y ediciones sin versión interna en el texto, sin cambios no notifica; 25 registro / 16 actualización / 5 eliminación + ELIMINAR usuario, 16 de flujo sin notificar, títulos anteriores) | 46/46 |
| `tests/notifications_action_http_check.py` (escribe; petición → notificación propia `action.<área>.<tipo>`, repetición, 4xx, aislamiento, categoría, cliente, eliminar sigue funcionando; la clave del portal, deshabilitar el portal y el cambio de contraseña ya no notifican (`skipped`) ni guardan secretos; alta + edición = dos, cada «Guardar cliente» es la suya aunque la anterior esté leída, el reintento con la misma clave no repite; Configuración sin cambios no notifica; anteriores de flujo ocultas sin borrarse; sin cuenta con `SF_API_NO_NOTIFY`) | 34/34 |
| `tests/frontend/notifications_realtime_ui_e2e.cjs` (escribe; dos ventanas, «marcar todas» desde fuera, EDITAR → Guardar requisición = «… actualizada» con etiqueta «Actualización» al instante en ambas sesiones, «Hoy», categoría «Registro»/«Eliminación», Clientes → Guardar cliente y 3 clics más = 3 «Cliente … actualizado», cada una ≤ 2.5 s, eliminarlo) | 31/31 |
| `tests/sql/notifications_write_check.sql` (solo lectura) | 01-06 en 0 |

Las demás pruebas de interfaz que bloquean toda escritura (Reportes, Clientes, Proveedores, Usuarios, Configuración, etc.) registran
`tests/frontend/_bell_stub.cjs`: responden a los POST de la campana con un 503 `NOTIFY_WRITE_NOT_PROVISIONED` simulado, así no escriben
nada y no cuentan como escritura inesperada (desde «Solo lo necesario» la interfaz solo escribe al marcar como leídas).
