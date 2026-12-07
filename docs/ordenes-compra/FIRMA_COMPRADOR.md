# Órdenes de Compra · Firmas «Compró», «Preparó» y «Autorizó» del Formato de Orden de Compra

Autorizaciones del usuario para la tarjeta 6 «Formato de Orden de Compra»:

1. **8 dic 2026:** «habilitar el guardado de firmas del (Compró / Comprador) en los números de OC en la tarjeta 6».
2. **Después:** «ahora las firmas Preparó y Autorizó». Decisiones:
   - **Solo evidencia.** Las firmas se guardan como evidencia y la OC no cambia de estatus. «Autorizar OC» sigue bloqueado.
   - **«Preparó»** se acepta en cualquier OC vigente.
   - **«Autorizó»** se acepta solo en una OC cuya autorización **ya está otorgada**.

Reglas comunes a las tres firmas:

- **Master Admin a nombre de la persona asignada.** Un Master Admin dibuja, pega o carga la firma de quien está asignado en la OC
  (comprador, quien preparó o quien autoriza). Después marca la confirmación **de cada firma**: es de esa persona y tiene su
  autorización. Las personas firmantes no necesitan iniciar sesión.
- **Qué queda registrado.** Quién capturó la firma, con qué sesión, a nombre de quién, cuándo y la huella SHA-256 del contenido
  de la OC firmada.
- **No se reemplaza.** Solo se guarda una firma de un rol que la OC aún **no** tiene. Una firma existente se conserva, incluida
  la importada del sistema anterior («buyer», «prepared», «approver»). Cambiarla requeriría una nueva revisión de la OC, que
  sigue bloqueada.

| Paso en la interfaz | Qué guarda | Endpoint |
|---|---|---|
| **Formato de Orden de Compra** (tarjeta 6) → captura en **Compró / Comprador**, **Preparó** y/o **Autorizó** → casilla de confirmación de cada una → **💾 Guardar firmas digitales** | Por cada firma: la imagen PNG en el almacenamiento privado de la API y una fila en `signature_evidence`. La fila guarda el rol (`buyer`, `preparer` o `authorizer`), el firmante (la persona asignada a ese rol en la OC), quién capturó y su sesión, la confirmación (texto y fecha) y las huellas SHA-256 de la imagen, del contenido de la revisión y de la evidencia. También registra el evento en el historial de la OC y la bitácora. | `POST /api/v1/purchase-orders/{id}/signatures/{buyer\|preparer\|authorizer}` |
| (al abrir el formato de una OC con firmas registradas en SupplyFlow) | Lee la imagen privada de cada firma para la vista previa y la impresión, y comprueba que la OC conserva el contenido firmado (`content_matches`). | `GET /api/v1/purchase-orders/{id}/signatures/{buyer\|preparer\|authorizer}` |
| (al abrir la tarjeta 6) | Diagnóstico de la cuenta, sin secretos. Si el guardado no está habilitado, aparece un aviso amarillo. | `GET /api/v1/purchase-orders/write-status` |

**Cómo se comporta la pantalla:**

- **Una casilla por firma.** Aparece una casilla de confirmación por cada firma capturada que se puede registrar. Si una firma
  capturada no se puede registrar, en su lugar aparece un aviso gris con el motivo. Ejemplos: la OC aún no está autorizada (para
  «Autorizó»), ya tiene esa firma o no tiene a esa persona asignada.
- **Sin confirmación no se envía nada.** Si falta la confirmación de alguna firma que se puede registrar, no se envía ninguna.
- **Envío en orden.** Las firmas se envían una por una, en el orden del formato, cada una con su propia `Idempotency-Key`.
- **Si una falla.** El envío se detiene en la primera firma que no se confirma. Las anteriores quedan registradas y el mensaje
  lo indica. Al volver a presionar el botón, la firma pendiente usa la **misma** clave y no se duplica.
- **Las que no se pueden registrar** se usan solo en la vista previa e impresión de la sesión, y el documento lo indica.
- **Al terminar** aparece un aviso verde. Ejemplo: «Firmas «Compró / Comprador» de …, «Preparó» de … y «Autorizó» de …
  registradas en OC-… (fecha), capturadas por … a su nombre. La OC no se modificó y estas firmas ya no se reemplazan.»
- **Estado.** El estado de cada recuadro cambia a «Firma registrada en SupplyFlow · fecha · capturó …».
- **Impresión.** La vista previa e **Imprimir / PDF** muestran las imágenes con su nota, por ejemplo «Firma «Preparó» de …
  registrada en SupplyFlow el …, capturada por … a su nombre».
- **Historial.** El historial de **Revisión y autorización** dice «OC-… firma del comprador registrada», «firma «Preparó»
  registrada» o «firma «Autorizó» registrada».

**Sigue bloqueado:**

- autorizar, emitir y editar OC (la firma «Autorizó» **no** autoriza la OC);
- reemplazar o borrar una firma;
- MODIFICAR OC, y aprobar o rechazar solicitudes.

## Reglas (el servidor es la autoridad)

**Acceso y formato del envío**

- Sesión de **Master Admin** y CSRF (`X-SF-CSRF` igual a la cookie `sf_csrf`, mismo origen).
- JSON de 3 MB como máximo, `Idempotency-Key` (uuid) y bloqueo por organización. La operación es atómica.
- La ruta solo admite los roles `buyer`, `preparer` y `authorizer`; cualquier otro da 404.
- El cuerpo admite **solo** `{rol}_id` (`buyer_id`, `preparer_id` o `authorizer_id`), `image` y `consent`:
  - `consent` debe ser exactamente `true`.
  - `image` debe ser una data URL **PNG** de 2 MB como máximo, de 16 a 5000 px por lado, con firma PNG inicial y bloque `IEND`.
  - El navegador convierte a PNG todo trazo, imagen pegada o imagen cargada.

**Estado de la OC**

- Se firma la **revisión vigente** de una OC no cancelada ni sustituida (`NOT_CURRENT_VERSION`, `PO_CLOSED`).

**Persona asignada**

- La OC debe tener a la persona asignada a ese rol (`BUYER_REQUIRED`, `PREPARER_REQUIRED`, `AUTHORIZER_REQUIRED`).
- Esa persona debe estar activa (`…_INACTIVE`). No se exige que tenga acceso a SupplyFlow.
- `{rol}_id` debe ser la persona que mostraba la pantalla. Si cambió, el servidor responde `…_CHANGED` y la pantalla recarga.

**Solo «Autorizó»**

- La autorización de la OC ya debe estar otorgada; si no, el servidor responde `PO_NOT_AUTHORIZED`. Cuenta como otorgada
  cualquiera de estas condiciones:
  - `approval_status` es `approved` o `authorized_legacy`;
  - tiene fecha de autorización;
  - está emitida, enviada, aceptada o recibida.
- Si la misma persona preparó y autoriza, el servidor responde `SIGNER_NOT_INDEPENDENT` (sin autoaprobación).

**Una firma por rol**

- Si la OC ya tiene una firma de ese rol, el servidor responde `SIGNATURE_EXISTS` (409) y no escribe nada. También cuenta la
  importada. El rol se reconoce así:
  - comprador: «buy» o «compr»;
  - preparó: «prep», «revis» o «review»;
  - autorizó: «auth», «autori», «approv» o «aprob».

**Idempotencia y alcance**

- **Repetir el mismo envío con la misma clave** devuelve la misma firma (200, «repetición») sin duplicar. Si se cambia la firma o
  su casilla, se usa otra clave.
- La OC, sus partidas, montos y estatus **no se tocan**. Solo se insertan filas en `files`, `signature_evidence`,
  `workflow_events`, `audit_events` e `idempotency_keys`.

**Huella del contenido** (`document_sha256`, versión `sf-po-sign-v1`): SHA-256 del JSON canónico de la revisión firmada. Incluye
folio, versión, revisión, proveedor, fechas, moneda, subtotal, impuestos, total y, por partida, número, descripción, unidad,
cantidad, precio, subtotal y estatus. Las tres firmas de una misma revisión comparten esa huella. El GET responde
`content_matches: false` si la fila de la OC cambiara después.

**Archivo:** volumen Docker `supply_supplyflow_api_writable` → `writable/supplyflow_po/files/{organización}/{sha256}`, con
almacenamiento `supplyflow_po_private_v1` y permisos 0640. No es accesible desde el sitio público. La cuenta de solo lectura de
la API no lee la imagen. **El respaldo SQL no incluye las imágenes**: respalda ese volumen junto con el SQL antes de mover de
equipo, igual que los PDF de Cotizaciones.

## Cuenta SQL `supplyflow_powrite_local` (19 permisos)

Es la misma cuenta de la solicitud de modificación (`SOLICITUD_MODIFICACION.md`). La firma del comprador le agregó **5 permisos
de tabla** (14 → 19). «Preparó» y «Autorizó» usan **los mismos 19**: no agregan permisos ni migraciones.

| Permiso | Tablas para las firmas | Para qué |
|---|---|---|
| SELECT | `files`, `purchase_order_items`, `signature_evidence` | Reutilizar la imagen si ya existe, calcular la huella del contenido y detectar una firma previa del rol |
| INSERT | `files`, `signature_evidence` | Registrar la imagen y la evidencia |

Sigue sin INSERT ni UPDATE sobre `purchase_orders`, sin UPDATE sobre `signature_evidence` y `files`, y sin DELETE en ninguna
tabla. Lo comprueba `tests/powrite_contract_check.py`.

## Activación en la PC

### Si ya activaste la firma del comprador (tu caso): Preparó y Autorizó

No hay migraciones ni permisos nuevos, así que **no** hace falta ejecutar `provision`. Ejecuta los pasos en **PowerShell**, desde
`C:\Dev\supply`, con `$compose` armado con el bloque de arranque de `CLAUDE.md`.

1. **Código.** Ejecuta `git pull` de la rama.
2. **Reiniciar la API.** Es la que toma el código nuevo de `backend/app`. Debe quedar `healthy`.

   ```powershell
   & docker.exe @compose restart api
   & docker.exe @compose ps api
   ```

3. **Comprobar la cuenta.** Con tu sesión de Master Admin abre `http://localhost:8080/api/v1/purchase-orders/write-status`. Debe
   decir `"enabled":true`, `"code":"OK"` y `"expected_grants":19`.
4. **Probar en la pantalla.** Recarga con **Ctrl+F5**. Ve a Órdenes de Compra → Formato de Orden de Compra y elige una OC.
   - Captura «Preparó», marca su confirmación y presiona **💾 Guardar firmas digitales**.
   - «Autorizó» solo se ofrece en una OC ya autorizada. En una OC en borrador o pendiente aparece el aviso «aún no está
     autorizada» y la firma queda solo en la vista previa.
   - En las OC importadas que ya tienen esa firma, la pantalla dice «se conserva y no se reemplaza». Es lo esperado.
5. **Verificar en phpMyAdmin.** Después de las primeras firmas reales, ejecuta `tests/sql/po_signatures_check.sql`. Es solo
   lectura y debe dar `anomalias = 0` en las 10 verificaciones.

### Equipo con la cuenta powrite de 14 permisos (antes de la firma del comprador)

Ejecuta los pasos en **PowerShell**, desde `C:\Dev\supply`.

**Paso 0 · Código y variables.** Primero `git pull` de la rama. Después arma `$root`, `$priv` y `$compose` con el bloque de
arranque de `CLAUDE.md`. Ese bloque ya incluye `compose.supply-powrite.yml` porque existe su secreto.

```powershell
$root = 'C:\Dev\supply'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
```

**Paso 1 · Respaldo previo.**

```powershell
$backup = Join-Path $priv ("backups\antes-firmas-oc-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-firma.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-firma.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-firma.sql
Get-Item $backup | Select-Object Name, Length
```

El respaldo debe pesar varios MB. Si pesa 0 o hay un error, **detente**.

**Paso 2 · Comprobar sin cambiar nada.** Debe responder `"error_code": "PRIVILEGES_INCOMPLETE"`, porque faltan los 5 permisos.
Si dice `SQL_CREDENTIAL_MISMATCH` o `SQL_ACCOUNT_MISSING`, **detente**.

```powershell
& docker.exe @compose --profile powrite-tools run --rm powrite-db-tools verify
```

**Paso 3 · Agregar los permisos.** Ambos comandos deben responder `"result": "PASS"`, `"grants": 19` y `"column_grants": 0`.
`provision` solo otorga los permisos que faltan. No crea otra cuenta ni modifica datos (`"source_rows_changed": false`).

```powershell
& docker.exe @compose --profile powrite-tools run --rm powrite-db-tools provision
& docker.exe @compose --profile powrite-tools run --rm powrite-db-tools verify
```

**Paso 4 · Reiniciar la API** y seguir con los pasos 3 a 5 de la sección anterior.

```powershell
& docker.exe @compose restart api
& docker.exe @compose ps api
```

Si aparece «A la cuenta de escritura de Órdenes de Compra le faltan permisos», vuelve a ejecutar el paso 3.

## Pruebas

| Prueba | Tipo | Resultado (sandbox sintético) |
|---|---|---|
| `tests/powrite_contract_check.py` | Estático. Comprueba: PHP = `provision.py` (19 permisos); sin UPDATE en `signature_evidence`/`files`; partidas solo lectura; sin DELETE; solo los roles buyer/preparer/authorizer; «Autorizó» exige OC autorizada y preparador ≠ autorizador | 15/15 |
| `tests/po_signature_http_check.py` | HTTP, **escribe** (`SF_SYNTHETIC_WRITES=1`). «Compró / Comprador». Cubre: 401/403/CSRF/415/413, 11 rechazos 422 por campo, 404, reglas del servidor, 201, repetición, conflicto de clave, «no se reemplaza», OC sin cambios, imagen idéntica por SHA-256 e historial. También que no hay rutas para borrar o reemplazar ni para otros roles | 50/50 |
| `tests/po_signature_roles_http_check.py` | HTTP, **escribe**. «Preparó» y «Autorizó». Cubre: sesión, rol, CSRF e idempotencia; 422 por campo (incluida la clave de otro rol); persona faltante, inactiva o cambiada; firmas importadas «prepared»/«approver»; cancelada y revisión anterior; misma persona prepara y autoriza; OC en borrador (acepta «Preparó» y rechaza «Autorizó»); 201, repetición y «no se reemplaza»; OC sin cambios; imágenes por SHA-256 e historial | 78/78 |
| `tests/frontend/po_signature_write_ui_e2e.cjs` | Navegador, **escribe**. Recorre: las tres firmas con su confirmación; corte de red después de guardar la primera (la misma clave da «repetición» y sigue con las demás); estados e impresión con notas; «no se reemplaza»; otra sesión firma primero (`SIGNATURE_EXISTS`); OC en borrador (solo «Preparó»); OC con firmas importadas | 38/38 |
| `tests/frontend/purchase_orders_ui_e2e.cjs` | Navegador, solo lectura. Cubre: confirmación por firma; «Autorizó» sin autorizador asignado queda con aviso; el POST abortado da «sin respuesta» y el reintento usa la misma clave | 132/132 |
| `tests/po_modification_request_http_check.py`, `tests/frontend/po_modification_write_ui_e2e.cjs` | La solicitud de modificación sigue igual con la cuenta de 19 permisos | 52/52 · 22/22 |
| `tests/frontend/po_format.test.mjs`, `po_write.test.mjs`, `po_review.test.mjs` | Unidades. Cubre: roles importados, regla de OC autorizada, bloqueos, confirmación y cuerpo por rol, plan de guardado, mensajes, errores, impresión con firmas registradas e historial | 472/472 en total |
| `tests/sql/po_signatures_check.sql` | SQL, solo lectura (10 verificaciones; incluye una firma por rol y OC, «Autorizó» solo en OC autorizada y sin autoaprobación) | 0 anomalías |

**OC sintéticas del sandbox:**

- `seed_po_sign.sql`: OC-QA-N001 sin comprador, OC-QA-N002 con comprador inactivo y OC-QA-L001 con firma de comprador
  «importada».
- `seed_po_signpa.sql`: OC-QA-N003 sin preparador ni autorizador, OC-QA-N004 con ambos inactivos, OC-QA-N005 con la misma
  persona que prepara y autoriza, y OC-QA-L002 con firmas «prepared»/«approver» importadas.
- `seed_po_modw.sql`: OC autorizadas para firmar.
- `seed_po_signd.sql`: una OC en borrador por corrida.

## Limitaciones conocidas

- **Firmas importadas.** Su imagen no se muestra en la vista previa. Solo aparece su estado «Firma registrada en SupplyFlow ·
  fecha».
- **PDF de la Matriz de órdenes.** El botón **PDF** (archivo generado) sigue imprimiendo los recuadros «[ Firma ]» vacíos. Las
  firmas registradas aparecen en **Imprimir / PDF** de la tarjeta 6.
- **Sin autenticación del firmante.** SupplyFlow no autentica a la persona firmante, y la evidencia lo dice: la sesión del
  firmante queda vacía, y la captura y la confirmación son del Master Admin que la registró.
- **«Autorizó» es evidencia.** No autoriza la OC. Para una OC en borrador o pendiente, la autorización real sigue bloqueada, y
  por eso «Autorizó» no se puede registrar ahí todavía.
