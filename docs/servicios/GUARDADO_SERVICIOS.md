# Servicios Operativos · Guardado en MariaDB (2 dic 2026)

Autorizado por el usuario: «quiero desbloquear el Endpoint y dejar que guarde en MariaDB… quita el bloqueo preventivo en la
interfaz y activa la llamada fetch con método POST (X-SF-CSRF e Idempotency-Key, igual que en api.js de Contratista)», con alcance
**de punta a punta** y los **adjuntos en una segunda entrega**.

Antes de este cambio **no existía ningún endpoint de escritura** en Servicios (el servidor solo tenía rutas GET) y la interfaz
bloqueaba el guardado a propósito. Ahora el flujo del sistema original guarda dos registros:

| Paso en la interfaz | Qué guarda | Endpoint |
|---|---|---|
| **+ Nueva solicitud → paso 3 → «Crear requisición y continuar»** | La **requisición maestra de servicio**: `requisitions` con ruta **Servicio** (`route_code='service'`), tipo de servicio y **una partida «1 servicio»** (categoría = nombre del tipo), igual que las requisiciones de servicio del original. Aparece en **Solicitud / Requisición → Matriz de requisiciones**. | `POST /api/v1/services/requisitions` |
| **Nuevo servicio → «Guardar servicio»** | El **expediente** en `service_orders`, folio **SRV-AÑO-00000** (consecutivo por año de la fecha de solicitud), vinculado a su requisición maestra. Aparece en **Servicios Operativos → Matriz**, Dashboard y Reportes. | `POST /api/v1/services` |
| (al abrir el paso 3 y «Nuevo servicio») | Diagnóstico de la cuenta, sin secretos: aviso amarillo si el guardado no está habilitado en el equipo. | `GET /api/v1/services/write-status` |

## Reglas (el servidor es la autoridad)

- **Seguridad:** sesión de **Master Admin**, `X-SF-CSRF` (doble envío cookie/encabezado y mismo origen), JSON (máx. 256 KB) e
  **`Idempotency-Key`**: reintentar la **misma** captura con la misma clave devuelve la misma respuesta (`200`, `replayed`) sin
  duplicar; la misma clave con otro contenido responde `409 IDEMPOTENCY_CONFLICT`.
- **Requisición maestra:** cliente **activo** (`422 CLIENT_UNAVAILABLE`; la interfaz ya lo bloquea), folio **único** sin distinguir
  mayúsculas (`409 DUPLICATE_FOLIO`, mismo bloqueo que Registro de requisición), tipo del catálogo `service_types` por código o uno
  de los **9 servicios del original** como tipo de origen (`legacy_service_type`), proyecto, fecha, solicitante y correo
  obligatorios. Prioridad normal y moneda MXN (como las del original). **No es editable en Registro de requisición** (no es RF1:
  editarla ahí la convertiría en suministro); queda protegida por su expediente.
- **Expediente:** requiere su requisición maestra (`404 REQUISITION_NOT_FOUND`; `409 NOT_SERVICE_REQUISITION` si es de suministro)
  y **solo uno por requisición** (`409 SERVICE_EXISTS`: «No se crea una requisición duplicada» del original). Estatus,
  tipo y estatus de autorización de las listas del diseño o ya registrados; moneda activa; cantidad > 0; costo, venta y monto
  ≥ 0 con hasta 6 decimales; **datos específicos** solo con las claves del tipo (Agua, Transporte, Last Mile, Rise X; los demás
  no tienen campos propios). Proveedor y **OC vigente del mismo proveedor** (última versión, no cancelada ni sustituida) solo si
  requiere proveedor externo. La referencia interna se toma de la requisición. Costo y venta quedan sin moneda resuelta
  (`commercial_currency_resolution='unresolved'`), igual que los expedientes del original.
- **Trazabilidad:** transacción, bloqueo por organización (la requisición usa el mismo bloqueo que Registro de requisición para
  asignar folios), instantánea de la requisición (`requisition_revision_snapshots`, origen `supplyflow_service_v1`), evento de flujo
  `service.created` y bitácora (`audit_events`, módulo `services`: `service.requisition.create`, `service.create`).
- **No habilitado (sigue bloqueado):** editar o eliminar servicios desde la Matriz, subir **evidencias** y el **documento de
  autorización** (segunda entrega: la pantalla avisa «Los N archivo(s) adjunto(s) todavía no se suben»), emitir OC.

## Cuenta SQL `supplyflow_servicewrite_local`

Overlay `compose.supply-servicewrite.yml`, secreto `servicewrite-db-password.txt`, herramienta `docker/supply-servicewrite/provision.py`
(`provision` | `verify`). **18 permisos de tabla, ninguno de columna, sin DELETE:**

- `SELECT`: `business_entities`, `clients`, `currencies`, `idempotency_keys`, `purchase_orders`, `requisitions`, `service_orders`, `service_types`, `suppliers`.
- `INSERT`: `audit_events`, `business_entities`, `idempotency_keys`, `requisition_items`, `requisition_revision_snapshots`, `requisitions`, `service_orders`, `workflow_events`.
- `UPDATE`: solo `idempotency_keys` (no actualiza registros de negocio).

No modifica el esquema, los datos existentes ni las demás cuentas (77/52, catalogwrite, useradmin, mgmtwrite y quotewrite siguen igual).

Clases: `ServiceWriteController` (rutas), `ServiceWriteInput` (validación) y `ServiceWriteRepository` (escrituras y contrato de
permisos). Interfaz: `src/views/services/api.js` (`write()` con `X-SF-CSRF` e `Idempotency-Key`, `createServiceRequisition`,
`createService`, `serviceWriteStatus`), `writeStatus.mjs` (aviso y errores), `ServiceWriteStatus.jsx`, `NewServiceRequest.jsx`,
`ServiceForm.jsx` y los modelos (`requisitionPayload`, `servicePayload`).

## Activación en la PC (requiere tu autorización)

Mismo procedimiento que usaste para mgmtwrite y quotewrite. En **PowerShell**, desde `C:\Dev\supply`, con la aplicación en marcha.
Primero actualiza la rama (`git pull origin claude/sharp-hawking-rmk7kl`) y recarga con **Ctrl+F5**. Hasta activarla, el paso 3
de «+ Nueva solicitud» y «Nuevo servicio» muestran el aviso «El guardado de Servicios Operativos no está habilitado en este equipo».

**Paso 1 · Variables, overlays y respaldo.**

```powershell
cd C:\Dev\supply
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
$secret = Join-Path $priv 'secrets\servicewrite-db-password.txt'
$files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
           'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml','compose.supply-catalogwrite.yml')
foreach ($x in 'useradmin','mgmtwrite','quotewrite') { if (Test-Path -LiteralPath (Join-Path $priv "secrets\$x-db-password.txt")) { $files += "compose.supply-$x.yml" } }
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
$backup = Join-Path $priv ("backups\antes-servicewrite-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-servicewrite.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-servicewrite.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-servicewrite.sql
Get-Item $backup | Select-Object Name, Length
```

El respaldo debe pesar varios MB. Si es 0 o hay error, **detenerse**.

**Paso 2 · Secreto de la cuenta.** Son 64 caracteres hexadecimales aleatorios y no se muestran. Se copian los permisos de
Windows de otro secreto.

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
`SQL_CREDENTIAL_MISMATCH`, **detenerse**.

```powershell
$compose += @('-f', (Join-Path $root 'compose.supply-servicewrite.yml'))
& docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
& docker.exe @compose --profile servicewrite-tools run --rm servicewrite-db-tools verify
```

**Paso 4 · Crear la cuenta y sus permisos.** Ambos deben responder `"result": "PASS"`, `"grants": 18` y `"column_grants": 0`.

```powershell
& docker.exe @compose --profile servicewrite-tools run --rm servicewrite-db-tools provision
& docker.exe @compose --profile servicewrite-tools run --rm servicewrite-db-tools verify
```

**Paso 5 · Recrear solo la API con la cuenta** (necesario esta primera vez: la API recibe las variables y el secreto nuevos).
Debe quedar `healthy`.

```powershell
& docker.exe @compose --profile dev up -d --no-deps --force-recreate api
& docker.exe @compose ps api
```

**Paso 6 · Comprobar.** Con tu sesión de Master Admin abre `http://localhost:8080/api/v1/services/write-status`. Debe decir
`"code":"OK"` y `"expected_grants":18`. Recarga Servicios Operativos → **+ Nueva solicitud**: en el paso 3 ya no aparece el aviso.

Desde ahora el arranque normal (`CLAUDE.md`, `SupplyFlow-Restore-INT03.ps1`) agrega `compose.supply-servicewrite.yml`
automáticamente si existe su secreto.

**Verificación opcional en tu base (solo lectura):** phpMyAdmin → `supplyflow_dev` → SQL → pegar `tests/sql/services_integrity_check.sql`.
Todas las filas deben dar 0 (las «00» son informativas: cuántas requisiciones y expedientes se han creado en SupplyFlow).

## Pruebas

| Prueba | Tipo | Resultado (sandbox sintético) |
|---|---|---|
| `tests/servicewrite_contract_check.py` | Estático: contrato PHP = `provision.py` (18), solo INSERT de negocio, sin UPDATE de registros ni DELETE | 10/10 |
| `tests/service_write_http_check.py` | HTTP, **escribe** (`SF_SYNTHETIC_WRITES=1`): 401/403/CSRF/415/422 por campo, idempotencia, folio duplicado, cliente inactivo, tipo de origen, partida «1 servicio», no editable en Registro, folio SRV consecutivo, proveedor/OC, un expediente por requisición, Matriz y detalle, sin rutas de editar/eliminar | 34/34 |
| `tests/frontend/service_write_ui_e2e.cjs` | Navegador, **escribe**: aviso sin cuenta, requisición y expediente con la **primera respuesta perdida** (el servidor sí guardó) y reintento con la misma clave sin duplicar, datos en la Matriz | 13/13 |
| `tests/frontend/new_service_request_ui_e2e.cjs` | Navegador, solo lectura: POST abortado → aviso y misma clave al reintentar; 201 simulado abre «Nuevo servicio» | 47/47 |
| `tests/frontend/service_form_ui_e2e.cjs` | Navegador, solo lectura: POST del expediente abortado → reintento con la misma clave; guardado simulado deshabilita Guardar | 48/48 |
| `tests/frontend/service_write_status.test.mjs`, `new_service_request.test.mjs`, `service_form.test.mjs` | Unidades (aviso, errores, cuerpos de los POST) | 16/16 |
| `tests/sql/services_integrity_check.sql` | SQL, solo lectura (19 verificaciones) | 0 anomalías |
