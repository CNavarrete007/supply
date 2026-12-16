# Recepción y Entrega · Guardado en MariaDB (8 dic 2026)

Autorizado por el usuario: «habilitar la escritura tanto en el frontend (api.js y la vista JS) como en el backend PHP (Routes.php
y el controlador), igual que hiciste en Contratista, para habilitar el guardado de registros e imágenes y agregar el envío POST
(datos + fotografías) en api.js y quitar el bloqueo en la vista». Decisiones confirmadas:

- La recepción se registra **por partida** de la OC (recibido y rechazado por partida). No hay migración.
- **La OC no cambia.** No hay INSERT ni UPDATE en `purchase_orders` ni en `purchase_order_items`. El avance se calcula con las recepciones.

Antes de este cambio, las tarjetas 1 y 2 validaban la captura, pero **no guardaban nada** (aviso «Modo consulta MariaDB»). Ahora:

| Paso en la interfaz | Qué guarda | Endpoint |
|---|---|---|
| **Registro de recepción → «Guardar recepción»** | La **recepción** (`goods_receipts`, folio **REC-AÑO-0000**, `capture_grain='line_items'`). Guarda sus partidas (`goods_receipt_items`: recibido, aceptado = recibido − rechazado, rechazado y nota de calidad), la calidad, la documentación, la evidencia y las observaciones. Guarda también hasta **8 fotografías** (JPG comprimido en el navegador) en el almacenamiento privado. | `POST /api/v1/reception/receipts` |
| **Entrega al cliente → «Guardar y firmar formato»** | El **formato de entrega** (`deliveries`, folio **ENT-AÑO-0000**) **firmado y bloqueado** (`status_code='signed'`, `locked_at`). Incluye sus partidas por requisición (`delivery_items` con solicitado, recibido, entregado antes y saldo), sus fuentes (`delivery_sources`: OC y recepciones), las **dos firmas** (PNG + `signature_evidence` con huella del documento, de la firma y de la evidencia) y sus fotografías. | `POST /api/v1/reception/deliveries` |
| **«Ver»** en el detalle de una recepción o entrega, e imágenes de firma del formato/PDF | Lectura de una imagen guardada desde el almacenamiento privado (no se exponen rutas). | `GET /api/v1/reception/{receipts\|deliveries}/{id}/files/{fileId}` |
| (al abrir el módulo) | Diagnóstico de la cuenta, sin secretos. Si el guardado no está habilitado en el equipo, aparece un aviso amarillo. | `GET /api/v1/reception/write-status` |

## Reglas (el servidor es la autoridad)

- **Seguridad:** sesión de **Master Admin** (el módulo completo es solo de Master Admin) y `X-SF-CSRF` (doble envío cookie/encabezado
  y mismo origen). El cuerpo va en JSON, con 12 MB como máximo (`413 PAYLOAD_TOO_LARGE`). Se exige **`Idempotency-Key`**: si se
  repite la **misma** captura con la misma clave, la respuesta es la misma (`200`, `replayed`) y no se duplica; la misma clave con
  otro contenido responde `409 IDEMPOTENCY_CONFLICT`. Si la red corta la respuesta, la pantalla conserva la clave y el siguiente
  clic repite la operación sin duplicarla.
- **Recepción por partida:**
  - La OC debe ser la versión **vigente**, no cancelada y **autorizada** (`PO_NOT_AUTHORIZED`).
  - La OC no debe tener recepciones históricas por porcentaje sin partidas (`LEGACY_HEADER_RECEIPT`): una recepción por partida duplicaría lo ya recibido.
  - Pendiente por partida = ordenado − (recibido − rechazado) de toda la serie de la OC. No se puede recibir más
    (`409 LINE_EXCEEDS_OUTSTANDING`, marcado en la partida). Si otra sesión registró antes, la pantalla recarga la OC.
  - **Total** debe completar la OC y **Parcial** no puede completarla (`TYPE_MISMATCH`).
  - Con piezas rechazadas, la calidad no puede ser «Conforme». «No conforme» exige rechazo. Con observaciones se piden al menos 10 caracteres de notas.
  - La fecha no puede ser futura.
- **Formato de entrega:**
  - Se entregan requisiciones del mismo cliente, sin exceder el saldo por partida (recibido aceptado − ya entregado, `BALANCE_EXCEEDED`).
  - «Completa» debe entregar todo el saldo (`COMPLETE_MISMATCH`).
  - Quien entrega y quien recibe deben ser personas distintas.
  - Las dos firmas son PNG distintas y cada una con su consentimiento.
  - El servidor calcula la huella canónica del documento (`sf-delivery-v1`) y la registra con cada firma.
- **Imágenes:** JPG para fotografías, de 1.5 MB como máximo cada una y 7 MB en total, hasta 8, de 16 a 4000 px por lado; las firmas son PNG.
  - Se guardan en el volumen de la API `supply_supplyflow_api_writable` → `writable/supplyflow_reception/files/{organización}/{sha256}`, con `files` y `entity_files`.
  - Si la misma imagen ya está registrada en otro módulo, el servidor la rechaza (`FILE_STORAGE_UNKNOWN`).
- **Trazabilidad:** transacción con bloqueo, evento de flujo (`workflow_events`) y bitácora (`audit_events`, módulo `reception`:
  `reception.receipt.create`, `reception.delivery.create`).
- **% de una recepción:** es el acumulado **aceptado** de la OC (recibido − rechazado) hasta esa recepción, sobre las partidas activas.
  Es la misma cifra que devuelve el guardado y significa lo mismo que el «% recibido» histórico. Una recepción «Total» que completa
  la OC aparece al 100 % y sin pendientes en el Semáforo de cierre.
- **No habilitado (sigue bloqueado):** editar, cancelar o eliminar recepciones y entregas guardadas. Tampoco se pueden modificar las
  firmas, cambiar la aceptación de una entrega firmada ni modificar la OC (estatus, cantidades o cierre). Las firmas de entrega son
  firmas manuscritas digitalizadas con huella del servidor; **no** son una constancia NOM-151.

## Cuenta SQL `supplyflow_receptionwrite_local`

Overlay `compose.supply-receptionwrite.yml`, secreto `receptionwrite-db-password.txt`, herramienta
`docker/supply-receptionwrite/provision.py` (`provision` | `verify`, perfil `receptionwrite-tools`). Tiene **30 permisos de tabla**,
ninguno de columna y ninguno DELETE:

- `SELECT` (17): `business_entities`, `clients`, `deliveries`, `delivery_items`, `files`, `goods_receipt_items`, `goods_receipts`,
  `idempotency_keys`, `organizations`, `people`, `purchase_order_items`, `purchase_order_line_sources`, `purchase_order_requisitions`,
  `purchase_orders`, `requisition_items`, `requisitions`, `users`.
- `INSERT` (12): `audit_events`, `business_entities`, `deliveries`, `delivery_items`, `delivery_sources`, `entity_files`, `files`,
  `goods_receipt_items`, `goods_receipts`, `idempotency_keys`, `signature_evidence`, `workflow_events`.
- `UPDATE` (1): solo `idempotency_keys` (no actualiza registros de negocio).

La cuenta no modifica el esquema (77 o 78 tablas), los datos existentes ni las demás cuentas.

Clases: `ReceptionWriteController` (rutas), `ReceptionWriteInput` (validación) y `ReceptionWriteRepository` (escrituras, almacenamiento
privado y contrato de permisos). Interfaz:

- `src/views/reception/api.js`: `write()` con `X-SF-CSRF` e `Idempotency-Key`, `createReceipt`, `createDelivery`, `receptionFile` y `receptionWriteStatus`.
- `writeStatus.mjs`: avisos y errores.
- `receptionForm.mjs`: captura por partida y `receiptPayload`.
- `deliveryForm.mjs`: `deliveryPayload`.
- `photos.js`: compresión a JPG.
- `ReceptionModule.jsx` y `DeliveryFormat.jsx`.

## Activación en la PC (requiere tu autorización)

Es el mismo procedimiento de las cuentas servicewrite y powrite. Ejecuta los pasos en **PowerShell**, desde `C:\Dev\supply`, con la
aplicación en marcha. Primero actualiza la rama (`git pull origin claude/sharp-hawking-rmk7kl`) y recarga con **Ctrl+F5**. Hasta
activarla, el módulo muestra el aviso «El guardado de Recepción y Entrega no está habilitado en este equipo». Puedes capturar y
validar, pero no se guarda nada.

**Paso 1 · Variables, overlays y respaldo.**

```powershell
cd C:\Dev\supply
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
$secret = Join-Path $priv 'secrets\receptionwrite-db-password.txt'
$files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
           'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml')
foreach ($x in 'catalogwrite','useradmin','mgmtwrite','quotewrite','servicewrite','powrite') { if (Test-Path -LiteralPath (Join-Path $priv "secrets\$x-db-password.txt")) { $files += "compose.supply-$x.yml" } }
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
$backup = Join-Path $priv ("backups\antes-receptionwrite-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-receptionwrite.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-receptionwrite.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-receptionwrite.sql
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
$compose += @('-f', (Join-Path $root 'compose.supply-receptionwrite.yml'))
& docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
& docker.exe @compose --profile receptionwrite-tools run --rm receptionwrite-db-tools verify
```

**Paso 4 · Crear la cuenta y sus permisos.** Ambos comandos deben responder `"result": "PASS"`, `"grants": 30` y `"column_grants": 0`.

```powershell
& docker.exe @compose --profile receptionwrite-tools run --rm receptionwrite-db-tools provision
& docker.exe @compose --profile receptionwrite-tools run --rm receptionwrite-db-tools verify
```

**Paso 5 · Recrear solo la API con la cuenta.** Hace falta esta primera vez, porque la API recibe las variables y el secreto nuevos.
Debe quedar `healthy`. El volumen `supply_supplyflow_api_writable` (fotografías y firmas) **no** se borra.

```powershell
& docker.exe @compose --profile dev up -d --no-deps --force-recreate api
& docker.exe @compose ps api
```

**Paso 6 · Comprobar.** Con tu sesión de Master Admin abre `http://localhost:8080/api/v1/reception/write-status`. Debe decir
`"enabled":true`, `"code":"OK"` y `"expected_grants":30`. Recarga Recepción y Entrega con **Ctrl+F5**: el aviso amarillo
desaparece y los botones «Guardar recepción» y «Guardar y firmar formato» quedan habilitados (desde el 17 dic 2026 ya no se muestra
el aviso azul superior, a petición del usuario).

Desde ahora, el arranque normal (`CLAUDE.md`, `SupplyFlow-Restore-INT03.ps1`) agrega `compose.supply-receptionwrite.yml`
automáticamente si existe su secreto.

**Primera prueba recomendada.** Usa una OC real **solo** con una recepción física real; las pruebas de escritura se hicieron con datos
sintéticos.

1. Registro de recepción: busca la OC por folio. Si está en gris, revisa el motivo que muestra: «completa», «sin autorizar» o «recepción histórica por %».
2. Elige **Parcial**, captura lo recibido y rechazado por partida, agrega fotografías y presiona **Guardar recepción**.
3. Comprueba la nueva recepción en «Recepciones registradas» y abre una fotografía con «Ver».

**Verificación en tu base (solo lectura):** phpMyAdmin → `supplyflow_dev` → SQL → pega `tests/sql/reception_write_check.sql`.
Todas las filas 01-12 deben dar 0. Las filas «00» son informativas: cuántas recepciones y entregas se han creado en SupplyFlow.

## Pruebas

| Prueba | Tipo | Resultado (sandbox sintético) |
|---|---|---|
| `tests/receptionwrite_contract_check.py` | Estático: el contrato PHP coincide con `provision.py` (30 permisos); solo INSERT de negocio; ningún INSERT ni UPDATE en OC, requisiciones o clientes; sin DELETE | 15/15 |
| `tests/reception_write_http_check.py` | HTTP, **escribe** (`SF_SYNTHETIC_WRITES=1`, siembra `OC-QA-R###A/B`). Cubre 401/403/CSRF/415/413 y la clave de idempotencia; 15 rechazos 422 de recepción y 11 reglas de OC; parcial con rechazo y 2 fotos, repetición y conflicto; imagen privada; Total al 100 %; la OC no cambia; 17 rechazos de entrega; entrega firmada y bloqueada con huellas, fuentes y firmas; saldo; entrega completa | 93/93 |
| `tests/reception_http_check.py` | HTTP, solo lectura: consultas, filtros y rutas sin escritura (PUT y DELETE ≥ 400) | 42/42 |
| `tests/frontend/reception_write_ui_e2e.cjs` | Navegador, **escribe**. Recepción parcial con fotos: la primera respuesta se pierde y el reintento usa **la misma clave**; el doble clic no duplica; el formulario queda bloqueado; la foto se abre desde el almacenamiento privado. Carrera con otra sesión (409 en la partida y recarga), Total al 100 % y OC deshabilitada. Formato firmado con firmas dibujadas, huellas del servidor y formato/PDF con las firmas. Matriz y usuario sin Master Admin | 31/31 |
| `tests/frontend/reception_ui_e2e.cjs` | Navegador, solo lectura (sin POST): matriz, formato/PDF, tarjeta 1 con el diseño del original (selector con todas las OC, % = 100 en Total, fotografías y luego el contexto de la OC; sin «+ Nueva recepción» ni banner verde), captura por partida y sus validaciones, fotos, entrega y semáforo | 102/102 |
| `tests/frontend/reception_form.test.mjs`, `delivery_form.test.mjs`, `reception_write_status.test.mjs` (y el resto de la suite) | Unidades: captura por partida, cuerpos de los POST, avisos y errores | suite completa 478/478 |
| `tests/sql/reception_write_check.sql` | SQL, solo lectura (12 verificaciones) | 0 anomalías |
