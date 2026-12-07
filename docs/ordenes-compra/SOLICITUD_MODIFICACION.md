# Órdenes de Compra · Guardado de la «Solicitud de modificación de Orden de Compra» (7 dic 2026)

Autorizado por el usuario: «Habilita el guardado de la solicitud de modificación en la BD». El alcance es **solo registrar la
solicitud**. Queda **pendiente** para quien autoriza y **no modifica la OC**.

| Paso en la interfaz | Qué guarda | Endpoint |
|---|---|---|
| **Matriz de órdenes** (tarjeta 2) o **Modificaciones / Enmiendas** (tarjeta 4) → **🔐 SOLICITAR MODIFICACIÓN** → **📨 Enviar para aprobación** | Una fila en `purchase_order_modification_requests`, con folio **MOD-AAAA-NNNN** (consecutivo por año de negocio de la organización) y estatus **pendiente**. Guarda tipo, urgencia, referencia, impacto y motivo, más quién solicita y quién autoriza (nombre y correo al momento de solicitar). También registra el evento en el historial de la OC, la notificación a quien autoriza y la bitácora. | `POST /api/v1/purchase-orders/{id}/modification-requests` |
| (al abrir el diálogo) | Diagnóstico de la cuenta, sin secretos. Si el guardado no está habilitado en el equipo, aparece un aviso amarillo. | `GET /api/v1/purchase-orders/write-status` |

Después de enviar, el diálogo se cierra y aparece un aviso verde con el folio, por ejemplo «Solicitud MOD-2026-0001 registrada
para OC-… (Precio, urgencia Alta); la decide …». Además:

- La matriz se recarga: la OC muestra «Ya existe una solicitud pendiente (MOD-…)» y no admite otra solicitud.
- En **Revisión y autorización** (tarjeta 5), la solicitud aparece en «Solicitudes de modificación».
- El «Historial» dice «OC-… solicitud de modificación enviada».
- Quien autoriza la ve en «Pendientes para mí» y recibe una notificación en la campana.

**Sigue bloqueado** (son escrituras comerciales sin validación integral):

- aprobar o rechazar la solicitud;
- **MODIFICAR OC** (generar la Rev. N);
- **EDITAR** y **ELIMINAR OC**;
- emitir y autorizar OC.

Los botones de esas acciones solo validan y avisan.

## Reglas (el servidor es la autoridad)

- Sesión de **Master Admin** y CSRF (`X-SF-CSRF` igual a la cookie `sf_csrf`, con el mismo origen). Además: JSON de 64 KB como máximo, `Idempotency-Key` (uuid) y bloqueo por organización.
- La operación es **atómica**: si falta un permiso o algo falla, no queda nada a medias. Se probó quitando un permiso: 503 y cero filas nuevas.
- **Repetir el mismo envío con la misma clave** devuelve la misma solicitud (200, «repetición») y no la duplica.
  - La pantalla conserva la clave cuando no hubo respuesta (corte de red), `BUSY` o `IDEMPOTENCY_PENDING`.
  - Si se cambia un dato del formulario, se usa una clave nueva. Si el envío anterior sí se guardó, el servidor responde `REQUEST_EXISTS` y tampoco duplica.
- Solo sobre la **revisión vigente** de una OC **autorizada**, es decir con autorización aprobada o en estado emitida, enviada, aceptada, parcialmente recibida o recibida.
  - Una OC cancelada o sustituida → `PO_CLOSED`.
  - Una revisión anterior → `NOT_CURRENT_VERSION`.
  - Una OC aún no autorizada → `PO_NOT_AUTHORIZED` (se usa EDITAR).
- **Una sola solicitud abierta por serie de OC**, sea pendiente o aprobada sin ejecutar → `REQUEST_EXISTS`, con el folio existente.
- **Quien autoriza** debe ser un usuario activo, con acceso habilitado y persona activa (`APPROVER_INVALID`), y **distinto de quien solicita** (`SELF_APPROVAL`; independencia como en R3B).
  - Igual que en el formulario original, la lista muestra a todos los usuarios activos con acceso.
  - Si la persona elegida aún no tiene contraseña local, la solicitud se registra con un aviso: podrá decidirla cuando se le habilite el acceso en Usuarios y roles.
- Validación de campos:
  - Tipo (11 opciones), urgencia (Normal, Alta, Crítica) e impacto (8 opciones) usan los catálogos del formulario original. Se guarda la etiqueta en español.
  - Referencia: hasta 255 caracteres en una línea.
  - Motivo: de 10 a 1000 caracteres, sin caracteres de control.
  - Un campo desconocido → 422 con el campo marcado.
- **Sobre OC importadas** solo se **insertan** filas nuevas: la solicitud, su registro de negocio, el evento, la notificación y la bitácora. La fila de la OC, su estatus, partidas y montos **no se tocan**.

## Cuenta SQL `supplyflow_powrite_local`

Para la solicitud usa 14 permisos de tabla y ninguno de columna. **No tiene INSERT ni UPDATE sobre `purchase_orders`**, ni
DELETE en ninguna tabla. El único UPDATE es sobre `idempotency_keys`.

> **Desde el 8 dic 2026 la cuenta tiene 19 permisos.** Se agregaron 5 (SELECT `files`, `purchase_order_items`,
> `signature_evidence`; INSERT `files`, `signature_evidence`) para registrar la firma «Compró / Comprador» de la tarjeta 6; los mismos 19 cubren
> después las firmas «Preparó» y «Autorizó». Ver `docs/ordenes-compra/FIRMA_COMPRADOR.md`. En un equipo nuevo, `provision` otorga directamente los 19.

| Permiso | Tablas |
|---|---|
| SELECT (7) | `business_entities`, `idempotency_keys`, `organizations`, `people`, `purchase_order_modification_requests`, `purchase_orders`, `users` |
| INSERT (6) | `audit_events`, `business_entities`, `idempotency_keys`, `notifications`, `purchase_order_modification_requests`, `workflow_events` |
| UPDATE (1) | `idempotency_keys` |

El contrato está en `PurchaseOrderWriteRepository::GRANTS` y debe coincidir con `docker/supply-powrite/provision.py`; lo
comprueba `tests/powrite_contract_check.py`. Archivos de la cuenta:

- `compose.supply-powrite.yml`: le pasa a la API `POWRITE_DB_USERNAME` y `POWRITE_DB_PASSWORD_FILE`, y define la herramienta `powrite-db-tools` (perfil `powrite-tools`).
- El secreto va en `%SUPPLYFLOW_LOCAL_PRIVATE_DIR%\secrets\powrite-db-password.txt`, **fuera del proyecto**.
- **No** requiere migraciones: la tabla y los catálogos ya existen.

## Activación en la PC (requiere tu autorización)

Es el mismo procedimiento que usaste para servicewrite y quotewrite. Ejecuta los pasos en **PowerShell**, desde `C:\Dev\supply`,
con la aplicación en marcha.

Primero actualiza la rama (`git pull origin claude/sharp-hawking-rmk7kl`) y recarga con **Ctrl+F5**. Mientras no la actives, el
diálogo muestra el aviso «El registro de solicitudes de modificación de OC no está habilitado en este equipo», y al enviar
responde lo mismo sin guardar nada.

**Paso 1 · Variables, overlays y respaldo.**

```powershell
cd C:\Dev\supply
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
$secret = Join-Path $priv 'secrets\powrite-db-password.txt'
$files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
           'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml')
foreach ($x in 'catalogwrite','useradmin','mgmtwrite','quotewrite','servicewrite') { if (Test-Path -LiteralPath (Join-Path $priv "secrets\$x-db-password.txt")) { $files += "compose.supply-$x.yml" } }
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
$backup = Join-Path $priv ("backups\antes-powrite-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-powrite.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-powrite.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-powrite.sql
Get-Item $backup | Select-Object Name, Length
```

El respaldo debe pesar varios MB. Si pesa 0 o hay un error, **detente**.

**Paso 2 · Secreto de la cuenta.** Son 64 caracteres hexadecimales aleatorios y no se muestran. Los permisos de Windows se
copian de otro secreto.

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
`SQL_CREDENTIAL_MISMATCH`, **detente**.

```powershell
$compose += @('-f', (Join-Path $root 'compose.supply-powrite.yml'))
& docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
& docker.exe @compose --profile powrite-tools run --rm powrite-db-tools verify
```

**Paso 4 · Crear la cuenta y sus permisos.** Ambos comandos deben responder `"result": "PASS"`, `"grants": 19` (14 hasta el 7 dic 2026) y `"column_grants": 0`.
`provision` solo crea la cuenta y otorga permisos. No modifica datos (`"source_rows_changed": false`).

```powershell
& docker.exe @compose --profile powrite-tools run --rm powrite-db-tools provision
& docker.exe @compose --profile powrite-tools run --rm powrite-db-tools verify
```

**Paso 5 · Recrear solo la API con la cuenta.** Hace falta esta primera vez, para que la API reciba las variables y el secreto
nuevos. Debe quedar `healthy`.

```powershell
& docker.exe @compose --profile dev up -d --no-deps --force-recreate api
& docker.exe @compose ps api
```

**Paso 6 · Comprobar.**

1. Con tu sesión de Master Admin abre `http://localhost:8080/api/v1/purchase-orders/write-status`. Debe decir `"enabled":true`, `"code":"OK"` y `"expected_grants":19`.
2. Recarga Órdenes de Compra → Matriz de órdenes → 🔐 SOLICITAR MODIFICACIÓN. El aviso amarillo ya no debe aparecer.
3. Después de registrar tu primera solicitud real, ejecuta en phpMyAdmin `tests/sql/po_modification_requests_check.sql`. Es solo lectura y debe dar `anomalias = 0` en las 10 verificaciones.

Si aparece «A la cuenta de escritura de Órdenes de Compra le faltan permisos», vuelve a ejecutar el paso 4: `provision` agrega
solo los permisos que faltan.

A partir de ahora, el bloque de arranque de `CLAUDE.md` agrega `compose.supply-powrite.yml` automáticamente cuando existe el
secreto.

## Pruebas

| Prueba | Tipo | Resultado (sandbox sintético) |
|---|---|---|
| `tests/powrite_contract_check.py` | Estático: el contrato PHP coincide con `provision.py` (19 permisos desde el 8 dic 2026), sin INSERT ni UPDATE en `purchase_orders` y sin DELETE | 13/13 |
| `tests/po_modification_request_http_check.py` | HTTP, **escribe** (`SF_SYNTHETIC_WRITES=1`; OC `OC-QA-W###`), ver detalle abajo | 52/52 |
| `tests/frontend/po_modification_write_ui_e2e.cjs` | Navegador, **escribe**, ver detalle abajo | 22/22 |
| `tests/frontend/purchase_orders_ui_e2e.cjs` | Navegador, solo lectura: el POST de OC-QA-0001 se aborta → aviso «sin respuesta», la clave se conserva al reintentar y no hay otras escrituras (más los POST abortados de la firma de la tarjeta 6) | 131/131 |
| `tests/frontend/po_write.test.mjs`, `po_matrix.test.mjs`, `po_review.test.mjs` | Unidades: aviso de write-status, cuerpo del POST, mensajes de éxito y error, clave idempotente e historial | 9 nuevas; 464/464 en total |
| `tests/sql/po_modification_requests_check.sql` | SQL, solo lectura (10 verificaciones) | 0 anomalías |

La prueba HTTP comprueba:

- write-status;
- 401, 403, CSRF, 415, 422 por campo y 404;
- las reglas sobre OC en borrador, cancelada, sustituida y vigente;
- autorizador propio, inválido, inactivo o sin acceso;
- 201 con folio y etiquetas, repetición, conflicto de clave, `REQUEST_EXISTS` y folio consecutivo;
- que la OC no cambia;
- matriz, detalle, tareas, historial, notificación y campana;
- que no existen rutas para aprobar, rechazar, editar o eliminar.

La prueba de navegador con escritura comprueba:

- que se pierde la respuesta del primer envío (el servidor sí guardó) y el reintento con la misma clave devuelve la repetición sin duplicar;
- el aviso verde;
- que la OC no cambia;
- que la matriz recargada ya no admite otra solicitud;
- el `REQUEST_EXISTS` cuando otra sesión registra antes;
- el historial y la lista de la tarjeta 5;
- la tarea y la notificación de quien autoriza;
- que solo hay POST de solicitudes.
