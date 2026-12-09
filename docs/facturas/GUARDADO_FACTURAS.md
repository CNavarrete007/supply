# Factura · Guardado en MariaDB (8 dic 2026)

Autorizado por el usuario: «en vez de ser modo consulta, guarde ya en la BD. Para eso en el JS de la vista de Factura, retira la
condición que deshabilita los botones de registrar, editar, cancelar, eliminar y abrir archivos privados. En api.js, habilita las
peticiones reales con token CSRF e idempotencia (usando FormData si adjuntas XML/PDF al registrar) y después revisa que existan las
rutas POST, PUT/PATCH, DELETE y GET para descarga de archivos privados bajo api/v1/invoices. En el controlador PHP, verifica que no
exista una validación hardcoded de modo consulta bloqueando el método con HTTP 403 y confirma que inserte dentro de una transacción
en invoices, invoice_purchase_orders y files».

**Hallazgo.** El `InvoiceController` original **no** tenía un 403 fijo de «modo consulta». Solo tenía rutas `GET`, sin ninguna
escritura. El bloqueo estaba en la interfaz: aviso «Modo consulta MariaDB», mensajes «bloqueado» y «VER ARCHIVO» deshabilitado. Por
eso se construyeron las rutas de escritura, su controlador (`InvoiceWriteController`) y una cuenta SQL de mínimo privilegio. No hay
migración.

| Paso en la interfaz | Qué guarda | Endpoint |
|---|---|---|
| **Registro de factura → «Registrar factura»** (tarjeta 1, desde «FACTURAR» en la matriz o eligiendo la requisición) | En **una sola transacción**: la entidad (`business_entities`, `kind='invoice'`, folio **FAC-AÑO-0000**) y la factura (`invoices`, `calculation_version='sf-inv-v1'`). También las OC vigentes de la requisición (`invoice_purchase_orders`, con la principal marcada), el archivo XML/PDF/imagen (`files` + `entity_files`, revisión 1), el evento (`workflow_events`) y la bitácora (`audit_events`). Va en **multipart/form-data**: `payload` (JSON) y `file`. | `POST /api/v1/invoices` |
| **«EDITAR»** en la matriz → tarjeta 1 en modo edición → «Guardar cambios» | Solo los campos cambiados (columnas de `invoices`), con versión optimista (`If-Match: "N"`). Si se reemplaza el archivo, se crea la **revisión N+1** del documento. La anterior queda vinculada y no se borra. | `PUT /api/v1/invoices/{id}` |
| **«CANCELAR»** en la matriz o «Cancelar factura» en la tarjeta 1 | `status_code='cancelled'`, con un motivo de al menos 10 caracteres (evento y bitácora). | `PATCH /api/v1/invoices/{id}/cancel` |
| **«ELIMINAR»** en la matriz | **Eliminación lógica**: `business_entities.archived_at`. No se borra ninguna fila. El número de factura queda libre (`~FAC-…~número`) para volver a registrarlo. Exige escribir el número como confirmación y un motivo. | `DELETE /api/v1/invoices/{id}` |
| **«VER ARCHIVO»** en la matriz, «Ver archivo registrado» o el detalle | El archivo privado se abre en un visor dentro de la aplicación: PDF en marco, imagen, XML como texto. Incluye un botón «Descargar». No se exponen rutas del servidor. | `GET /api/v1/invoices/{id}/file` |
| (al abrir el módulo) | Diagnóstico de la cuenta, sin secretos. Si el guardado no está habilitado en el equipo, aparece un aviso amarillo. | `GET /api/v1/invoices/write-status` |

## Reglas (el servidor es la autoridad)

- **Seguridad**
  - Exige sesión de **Master Admin** (el módulo completo es solo de Master Admin).
  - Exige `X-SF-CSRF`: doble envío cookie/encabezado y mismo origen.
  - Cuerpo de 12 MB como máximo (`413 PAYLOAD_TOO_LARGE`). El registro exige multipart (`415 MULTIPART_REQUIRED`); editar, cancelar y eliminar usan JSON.
- **Idempotencia**
  - Se exige `Idempotency-Key`. La **misma** operación con la misma clave responde lo mismo (`200`, `replayed`) y no duplica.
  - La misma clave con otro contenido responde `409 IDEMPOTENCY_CONFLICT`.
  - Si la red corta la respuesta, la pantalla conserva la clave y el siguiente clic repite la operación sin duplicarla. El doble clic tampoco duplica.
- **Versión optimista**
  - Editar, cancelar y eliminar exigen `If-Match: "versión"`. Sin él responden `428`. Si otra sesión guardó antes, responden `412 STALE_VERSION`: la pantalla recarga la factura y avisa.
- **Qué se puede registrar**
  - **Mínimo para facturar (9 dic 2026, autorizado por el usuario: «Permite facturar aunque no esté recibida al 100 %»):** la requisición debe tener OC vigente y **al menos una entrega aceptada por el cliente** («Aceptado de conformidad» o «Aceptado con observaciones»): un formato de entrega no cancelado con partidas de la requisición, o la entrega aceptada / aceptación histórica de alguna de sus OC. Ya **no** se exige la recepción al 100 % de cada OC. Sin ninguna entrega aceptada responde `409 REQUISITION_NOT_READY` («no tiene ninguna entrega aceptada por el cliente») con el motivo **por OC**, igual en la pantalla y en el servidor: «OC-2026-0031: sin recepción, entrega sin aceptación del cliente», «OC-2026-0032: recibida al 40 %», «sin autorizar y sin recepción». Recibir sin entregar no basta.
  - **Recepción parcial:** si la requisición es facturable pero no todas sus OC están recibidas al 100 % y aceptadas (etapa 6 incompleta), la factura se registra y queda **marcada**: el evento «Registrada» del historial dice «Recepción parcial: <OC pendientes> (entrega aceptada: <folios>)», el evento y la bitácora guardan `reception` = `{scope: "partial", accepted_deliveries, complete_orders, pending}` (con la recepción completa, `scope: "complete"`), la respuesta trae `reception_scope` y `reception_pending`, y el detalle muestra la insignia «Recepción parcial». Lo pendiente se completa en Recepción y Entrega y puede registrarse otra factura después. «Lista para facturar» conserva su significado (etapa 6 completa): el Control de facturación (tarjeta 3), el Flujo del Proceso y el semáforo de cierre no cambian. El selector marca cada requisición como «lista para facturar», «facturable (recepción parcial)», «recepción pendiente», «aceptación del cliente pendiente» o «facturada» (ordenadas en ese orden); el recuadro de contexto es verde (lista), azul (parcial: explica que se marcará) o ámbar (bloqueada: qué falta por OC).
  - Sin número de factura duplicado en la organización (`DUPLICATE_NUMBER`) ni el mismo UUID del CFDI en dos facturas vigentes (`DUPLICATE_UUID`; el texto libre sí puede repetirse). El mismo archivo no puede usarse en otra factura (`FILE_ALREADY_USED`).
  - **UUID / Folio fiscal** (opcional) es de **captura libre y sin límite** (8-9 dic 2026): se guarda **tal cual** lo que se escribe (cualquier carácter: letras con acento, «ñ», símbolos, emoji, saltos de línea convertidos en espacio), solo sin espacios al inicio o al final. Si todo el texto es un UUID del CFDI, aunque se pegue del PDF con espacios, saltos de línea, guiones tipográficos (–, —), sin guiones o con «UUID:» delante, se guarda como 8-4-4-4-12 en MAYÚSCULAS (al pegar, al salir del campo y al guardar; mientras se teclea no se le da formato, para poder seguir escribiendo una nota después del UUID). Bajo el campo se ve «✓ Formato de UUID del CFDI» o «Texto libre · N caracteres».
  - El «sin límite» depende de la **migración FU1** (sección siguiente), que cambia la columna `invoices.fiscal_uuid` de VARCHAR(64) ASCII a MEDIUMTEXT utf8mb4 (hasta 16 MB; en la práctica el límite es el tamaño de la petición, 12 MB). Mientras no se aplique, la pantalla y el servidor explican el límite anterior de la base (64 caracteres sin acentos) con `422 UUID_COLUMN_LIMIT` y nada se recorta ni se pierde; `write-status` informa `fiscal_uuid.fu1`.
  - En el historial (`workflow_events`) y la bitácora (`audit_events`) un «UUID / Folio fiscal» de más de 64 KB se registra resumido (`bytes`, `sha256` y los primeros 256 caracteres); la factura guarda el texto completo.
  - La fecha de emisión no puede ser futura (`DATE_FUTURE`) y el vencimiento no puede ser anterior a la emisión. Total = subtotal + impuestos; si no se captura el subtotal, el servidor registra total − impuestos.
  - Estatus al registrar o editar: registrada, pendiente de pago o pagada. «Cancelada» solo con «Cancelar factura».
- **Archivo**
  - PDF, XML, PNG o JPG de **8 MB** como máximo. El tipo se comprueba por el contenido, no por la extensión.
  - Un XML con `DOCTYPE` se rechaza. Si el XML trae `TimbreFiscalDigital` y el campo está vacío, se guarda el UUID del timbre (la pantalla lo llena al elegir el XML); si lo capturado es un UUID distinto al del timbre se rechaza (`UUID_XML_MISMATCH`); si es texto libre, se respeta.
  - Se guarda en el volumen de la API `supply_supplyflow_api_writable` → `writable/supplyflow_invoices/files/{organización}/{sha256}`.
  - Al servirlo: XML como `text/plain`, con `nosniff` y `Content-Security-Policy: sandbox`.
  - Las facturas importadas del sistema anterior no tienen archivo almacenado (`409 FILE_NOT_STORED`): se conservan sus datos.
- **Qué se puede editar, cancelar o eliminar**
  - **Solo** facturas creadas en SupplyFlow (`sf-inv-v1`). Las importadas son de consulta (`409 IMPORTED_READ_ONLY`).
  - Una factura cancelada ya no se edita ni se vuelve a cancelar (`INVOICE_CANCELLED`, `ALREADY_CANCELLED`). Una pagada no se cancela ni se elimina (`INVOICE_PAID`).
  - Con acuse del cliente quedan fijos número, UUID, fecha de emisión, moneda, importes y archivo (`ACKNOWLEDGED_LOCKED`), y la factura no se elimina porque es evidencia (`ACKNOWLEDGED`): para anularla, cancélala.
- **Trazabilidad**
  - Cada operación: transacción con bloqueo, evento (`invoice.recorded|updated|cancelled|deleted`) visible en el historial del detalle, y bitácora (`audit_events`, `invoice.create|update|cancel|delete`).
  - Una factura eliminada deja de contar en la matriz, el Dashboard, Flujo del Proceso, Portal del Cliente, OC, Recepción, Servicios y Contratista.
- **No habilitado (sigue bloqueado)**
  - Editar, cancelar o eliminar facturas importadas.
  - Revertir una cancelación o una eliminación.
  - Registrar pagos o conciliaciones y registrar o modificar acuses del cliente.
  - SupplyFlow **no** valida la factura ante el SAT: solo compara el UUID del XML con el capturado cuando este tiene forma de UUID.

## Cuenta SQL `supplyflow_invoicewrite_local`

Overlay `compose.supply-invoicewrite.yml`, secreto `invoicewrite-db-password.txt`, herramienta `docker/supply-invoicewrite/provision.py`
(`provision` | `verify`, perfil `invoicewrite-tools`, servicio `invoicewrite-db-tools`). Tiene **43 permisos** (23 de tabla + 20 de
columna) y ninguno DELETE:

- `SELECT` (14): `business_entities`, `clients`, `entity_files`, `files`, `idempotency_keys`, `invoice_acknowledgments`,
  `invoice_purchase_orders`, `invoices`, `organizations`, `people`, `purchase_order_requisitions`, `purchase_orders`, `requisitions`, `users`.
- `INSERT` (8): `audit_events`, `business_entities`, `entity_files`, `files`, `idempotency_keys`, `invoice_purchase_orders`, `invoices`, `workflow_events`.
- `UPDATE` de tabla (1): solo `idempotency_keys`.
- `UPDATE` por columna (20):
  - `business_entities` (4): `archived_at`, `row_version`, `updated_at`, `updated_by`.
  - `invoices` (16): `currency_code`, `document_file_id`, `document_revision_number`, `due_date`, `fiscal_uuid`,
    `invoice_number`, `issue_date`, `issuer_snapshot`, `normalized_invoice_number`, `notes`, `payment_terms`, `receiver_snapshot`,
    `status_code`, `subtotal_amount`, `tax_amount`, `total_amount`.

No puede tocar OC, requisiciones, recepciones, entregas, acuses, firmas ni archivos ya guardados. Tampoco modifica el esquema (77 o 78
tablas) ni las demás cuentas.

Clases:

- `InvoiceWriteController`: rutas, CSRF, límites y `If-Match`.
- `InvoiceWriteInput`: validación del JSON y del archivo.
- `InvoiceWriteRepository`: transacción, almacenamiento privado y contrato de permisos.
- `InvoiceController::file` e `InvoiceReadRepository`: lectura del archivo, versión, historial y la marca `editable`.

Interfaz:

- `src/views/invoices/api.js`: `send()` con `X-SF-CSRF`, `Idempotency-Key` e `If-Match`; además `createInvoice` (FormData), `updateInvoice`, `cancelInvoice`, `deleteInvoice`, `invoiceFile` e `invoiceWriteStatus`.
- `writeStatus.mjs`: avisos, errores y `keyKeeper`, que conserva la clave para el reintento.
- `invoiceForm.mjs`: `invoicePayload`, `xmlUuid`, `invoiceEditState` y `operationPrint`.
- `invoiceMatrix.mjs`: bloqueos de cancelar y eliminar.
- `InvoiceModule.jsx`.

## Activación en la PC (requiere tu autorización)

Es el mismo procedimiento de las cuentas powrite y receptionwrite. Ejecuta los pasos en **PowerShell**, desde `C:\Dev\supply`, con la
aplicación en marcha:

1. Primero actualiza la rama (`git pull origin claude/sharp-hawking-rmk7kl`) y recarga con **Ctrl+F5**.
2. Hasta activarla, el módulo muestra el aviso «El guardado de Factura no está habilitado en este equipo». Puedes capturar y validar, pero no se guarda nada.

**Paso 1 · Variables, overlays y respaldo.**

```powershell
cd C:\Dev\supply
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
$secret = Join-Path $priv 'secrets\invoicewrite-db-password.txt'
$files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
           'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml')
foreach ($x in 'catalogwrite','useradmin','mgmtwrite','quotewrite','servicewrite','powrite','receptionwrite') { if (Test-Path -LiteralPath (Join-Path $priv "secrets\$x-db-password.txt")) { $files += "compose.supply-$x.yml" } }
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
$backup = Join-Path $priv ("backups\antes-invoicewrite-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-invoicewrite.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-invoicewrite.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-invoicewrite.sql
Get-Item $backup | Select-Object Name, Length
```

El respaldo debe pesar varios MB. Si pesa 0 o hay un error, **detente**.

**Paso 2 · Secreto de la cuenta.** Son 64 caracteres hexadecimales aleatorios y no se muestran. Se copian los permisos de Windows
de otro secreto.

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
$compose += @('-f', (Join-Path $root 'compose.supply-invoicewrite.yml'))
& docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
& docker.exe @compose --profile invoicewrite-tools run --rm invoicewrite-db-tools verify
```

**Paso 4 · Crear la cuenta y sus permisos.** Ambos comandos deben responder `"result": "PASS"`, `"grants": 23` y `"column_grants": 20`.

```powershell
& docker.exe @compose --profile invoicewrite-tools run --rm invoicewrite-db-tools provision
& docker.exe @compose --profile invoicewrite-tools run --rm invoicewrite-db-tools verify
```

**Paso 5 · Recrear solo la API con la cuenta.** Hace falta esta primera vez, porque la API recibe las variables y el secreto nuevos.
`$compose` ya incluye **todos** los overlays de los pasos 1 y 3. Debe quedar `healthy`; espera unos segundos si dice `health: starting`.
El volumen `supply_supplyflow_api_writable` (archivos de facturas, fotografías y firmas) **no** se borra.

```powershell
& docker.exe @compose --profile dev up -d --no-deps --force-recreate api
& docker.exe @compose ps api
```

**Paso 6 · Comprobar.** Con tu sesión de Master Admin abre `http://localhost:8080/api/v1/invoices/write-status`. Debe decir
`"enabled":true`, `"code":"OK"` y `"expected_grants":43`. Recarga Factura con **Ctrl+F5**: el aviso amarillo desaparece y los botones
«Registrar factura», «EDITAR», «CANCELAR», «ELIMINAR» y «VER ARCHIVO» guardan o abren desde MariaDB.

Desde ahora, el arranque normal (`CLAUDE.md`, `SupplyFlow-Restore-INT03.ps1`) agrega `compose.supply-invoicewrite.yml`
automáticamente si existe su secreto.

**Primera prueba recomendada.** Las pruebas de escritura se hicieron con datos sintéticos. En tu base registra **solo** una factura
real que corresponda; si quieres ensayar, elimínala después: la eliminación es lógica y deja la traza.

1. En la Matriz de facturación, presiona **FACTURAR** en una requisición «Lista para facturar».
2. Captura número, fechas e importes. Elige el **XML** timbrado: el UUID se llena solo. Presiona **Registrar factura**. Debe aparecer el folio FAC-AÑO-0000 y el formulario queda bloqueado.
3. En la matriz, presiona **VER ARCHIVO** en la nueva factura (se abre el XML) y **Detalle** (historial «Registrada»).

**Verificación en tu base (solo lectura):** phpMyAdmin → `supplyflow_dev` → SQL → pega `tests/sql/invoice_write_check.sql`.

- Las filas 01-14 deben dar **0**.
- Las filas «00» son informativas: cuántas facturas se han creado, editado, cancelado y eliminado en SupplyFlow.
- Las dos últimas filas deben dar **23** permisos de tabla y **20** de columna.

## Migración FU1 · «UUID / Folio fiscal» sin límite (9 dic 2026, requiere tu autorización)

`migrations/manual/FU1_invoice_fiscal_uuid_text.sql` cambia **solo el tipo de una columna**:

```sql
ALTER TABLE invoices MODIFY COLUMN fiscal_uuid MEDIUMTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NULL;
```

No agrega ni borra tablas, filas, llaves, CHECK ni índices (la columna no tiene índice), y no cambia cuentas ni permisos: los permisos
de columna de `invoicewrite` sobre `fiscal_uuid` se conservan. Los valores actuales se conservan byte a byte (ASCII es un subconjunto
de utf8mb4; `utf8mb4_nopad_bin` mantiene la comparación exacta y sensible a mayúsculas que tenía `ascii_bin`). Se aplica **una sola vez**
con `docker/supply-fu1/fu1.py` (overlay `compose.supply-fu1.yml`, perfil `fu1-tools`, sin red):

- `inspect`: solo lectura. Responde `FU1_PENDING` (columna VARCHAR(64) ASCII) o `FU1_APPLIED`. Acepta 77 o 78 tablas (con o sin C1).
- `apply`: verifica el SHA-256 del archivo (normaliza CRLF de Git en Windows), toma un candado, ejecuta el ALTER y compara antes y después:
  número de facturas y de UUID capturados, huella byte a byte de todos los `fiscal_uuid`, tablas, llaves, CHECK, índices de `invoices`
  y permisos de columna. Si ya está aplicada responde `ALREADY_APPLIED` sin tocar nada.
- `verify`: solo lectura. Exige la columna MEDIUMTEXT utf8mb4 en su posición.

`restore.sh` (INT03) reconoce un respaldo tomado después de FU1 y construye la referencia también con FU1.

**Pasos en la PC (PowerShell, desde `C:\Dev\supply`, con la aplicación en marcha).** Antes: `git pull origin claude/sharp-hawking-rmk7kl`.
El ALTER copia la tabla `invoices` (segundos con cientos de facturas): no registres facturas mientras corre.

**Paso 1 · Overlays y respaldo.** El respaldo debe pesar varios MB; si pesa 0 o hay un error, **detente**.

```powershell
cd C:\Dev\supply
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
$files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
           'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml')
foreach ($x in 'catalogwrite','useradmin','mgmtwrite','quotewrite','servicewrite','powrite','receptionwrite','invoicewrite') { if (Test-Path -LiteralPath (Join-Path $priv "secrets\$x-db-password.txt")) { $files += "compose.supply-$x.yml" } }
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
$backup = Join-Path $priv ("backups\antes-fu1-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-fu1.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-fu1.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-fu1.sql
Get-Item $backup | Select-Object Name, Length
```

**Paso 2 · Revisar sin cambiar nada.** Debe responder `"result": "PASS"` y `"status": "FU1_PENDING"`, con `"tables": 77` o `78`.
Con otro resultado, **detente** y compárteme la salida (no contiene datos ni contraseñas).

```powershell
$compose += @('-f', (Join-Path $root 'compose.supply-fu1.yml'))
& docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
& docker.exe @compose --profile fu1-tools run --rm fu1-db-tools inspect
```

**Paso 3 · Aplicar (una sola vez) y verificar.** `apply` debe responder `"status": "FU1_APPLIED"` y `"source_rows_changed": false`, con
`before` y `after` iguales; `verify`, `"status": "FU1_VERIFIED"`. Si `apply` responde `ALREADY_APPLIED`, ya estaba aplicada: no pasa nada.

```powershell
& docker.exe @compose --profile fu1-tools run --rm fu1-db-tools apply
& docker.exe @compose --profile fu1-tools run --rm fu1-db-tools verify
& docker.exe @compose --profile invoicewrite-tools run --rm invoicewrite-db-tools verify
```

El último comando debe seguir diciendo `"result": "PASS"` con 23 permisos de tabla y 20 de columna.

**Paso 4 · Comprobar.** **No** hace falta recrear la API. Abre `http://localhost:8080/api/v1/invoices/write-status` con tu sesión:
debe decir `"fiscal_uuid":{"fu1":true,...,"max_chars":null}`. Recarga Factura con **Ctrl+F5** (o espera un minuto): bajo el campo
vacío aparece «Captura libre: cualquier carácter, sin límite».

Si algo fallara después del ALTER, el respaldo del paso 1 es el punto de retorno. **No** se restaura a mano sobre la base en uso:
pídeme el procedimiento.

## Pruebas

| Prueba | Tipo | Resultado (sandbox sintético) |
|---|---|---|
| `tests/invoicewrite_contract_check.py` | Estático: el contrato PHP coincide con `provision.py` (23 + 20). Sin DELETE ni UPDATE de tabla de negocio. Ningún INSERT ni UPDATE en OC, requisiciones, recepciones, entregas o acuses | 18/18 |
| `tests/invoice_write_http_check.py` | HTTP, **escribe** (`SF_SYNTHETIC_WRITES=1`, siembra `OC-QA-R###A/B` con recepción total y entrega aceptada). Cubre: 401/403/CSRF/415/413 y la clave de idempotencia; 21 rechazos 422 por campo; 404/409 de la requisición; alta con XML (OC vinculadas, archivo privado, evento y bitácora); repetición y conflicto; número, UUID y archivo duplicados. Archivo: XML como texto y PDF con revisión. Edición: 428/412, concurrencia, revisión 2 del archivo y UUID del XML. UUID pegado del PDF (espacios, salto de línea, guion –) guardado en mayúsculas. UUID / Folio fiscal libre: texto con letra O, acento y espacios, «1234», 64 caracteres, el mismo texto en dos facturas, XML con campo vacío (toma el timbre) y con texto libre, un UUID seguido de una nota (se guarda completo), «Folio fiscal:» + UUID (solo el UUID), edición a texto libre y a UUID, 409 de un UUID real repetido, 422 si no es texto. Sigue lo que informa `write-status.fiscal_uuid`: **con FU1** guarda tal cual acentos, «ñ», «№», «€» y emoji, y un texto de 84 007 caracteres (144 007 bytes; historial resumido) que además se edita; **sin FU1**, 422 `UUID_COLUMN_LIMIT` con mensaje para el acento y para 65 caracteres. 409 de una requisición no lista con el motivo por OC (antes de recibir y tras recibir sin entrega aceptada) y el detalle por OC del selector. **Recepción parcial**: 409 sin entrega aceptada (también con la OC A recibida al 100 % sin entregar); con la OC A recibida y su entrega aceptada → `invoiceable` sin `ready`, ordenada antes de las no facturables, 201 con `reception_scope=partial` y lo pendiente (OC B), reintento con la misma clave conserva la marca, detalle e historial marcados; luego la recepción completa da `scope=complete` sin marca. Importada de solo lectura; cancelación y eliminación lógica con número liberado | 117/117 con FU1 (9 dic 2026, sandbox reconstruido; sin FU1 no se volvió a correr) |
| `tests/invoices_http_check.py` | HTTP, solo lectura: consultas, filtros y archivo | 33/33 |
| `tests/frontend/invoice_write_ui_e2e.cjs` | Navegador, **escribe**. «FACTURAR» llena el UUID desde el XML. Se pierde la primera respuesta y el reintento usa **la misma clave**; el doble clic no duplica; el formulario queda bloqueado; visor del XML. Edición con `If-Match`, carrera con otra sesión (412 y recarga), reemplazo del PDF (revisión 2). UUID / Folio fiscal de texto libre tecleado (con FU1: acento, «ñ», «№») y guardado en MariaDB tal cual (versión 5). Cancelar (bloqueado si está pagada) y eliminar, historial del detalle, PDF en el visor y pantalla de celular. **Recepción parcial**: sin entregas, el selector dice «recepción pendiente», el contexto ámbar lista cada OC y Guardar avisa «no tiene ninguna entrega aceptada por el cliente» sin enviar nada; con la OC A recibida y su entrega aceptada, «facturable (recepción parcial)», contexto azul, guardado 201 con el aviso de la marca y la insignia «Recepción parcial» en el detalle | 58/58 |
| `tests/frontend/invoices_ui_e2e.cjs` | Navegador, solo lectura (sin escrituras): matriz, formulario, validaciones por campo, UUID / Folio fiscal libre (pegado del portapapeles con formato de UUID, texto tecleado sin alertas, sin `maxlength`; con FU1: cualquier carácter y 15 000 caracteres sin recorte; sin FU1 —`SF_SIMULATE_PRE_FU1=1` reescribe `write-status` en el navegador—: avisos de 64 caracteres y acento con la indicación de FU1), requisición sin entrega aceptada (motivo por OC bajo el selector y en el aviso, estado en el selector; «facturable (recepción parcial)» si la base tiene una), importadas de solo lectura (VER ARCHIVO, cancelar y eliminar explican el motivo) | 132/132 en ambas ramas (antes del cambio de recepción parcial; el 9 dic 2026 no se volvió a correr: su juego de facturas importadas FAC-QA-0001..0003 no está versionado y el sandbox se reconstruyó) |
| `docker/supply-fu1/fu1.py` (ensayo en la base sintética, 78 tablas) | `inspect` → `FU1_PENDING`; `apply` → `FU1_APPLIED` con filas, huella byte a byte de los UUID, tablas (78), llaves (260), CHECK (57), índices y permisos de columna idénticos; `verify` → `FU1_VERIFIED`; segundo `apply` → `ALREADY_APPLIED`; `invoicewrite verify` antes y después 23/20. `restore.sh` de un respaldo con FU1 en un MariaDB 11.8.9 desechable: PASS 78/260/57 y el texto largo íntegro | PASS |
| `tests/frontend/invoice_form.test.mjs`, `invoice_matrix.test.mjs`, `invoice_write_status.test.mjs` (y el resto de la suite) | Unidades: payload, UUID del XML, estado de edición, huella de la operación, avisos y errores | suite completa 504/504 |
| `tests/sql/invoice_write_check.sql` | SQL, solo lectura (14 verificaciones + permisos) | 0 anomalías; 23 / 20 |
