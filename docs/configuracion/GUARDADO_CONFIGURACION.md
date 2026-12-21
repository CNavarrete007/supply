# Configuración · guardado en MariaDB (14 dic 2026)

Autorizado por el usuario: «En la clase de "Configuración" ayudame a autorizar en mi pc guardar los datos en MariaDB».

Hasta ahora las pestañas 1 a 5 de **Configuración** leían `organization_settings` y «Guardar» solo validaba. Con este cambio, cada
botón «Guardar» **guarda su pestaña en MariaDB**, con bitácora. Las pestañas 6 (Respaldo e importación) y 7 (Reinicio del sistema)
no cambian: importar solo verifica un archivo y reiniciar solo limpia el navegador.

Para que funcione en tu PC hay que activar **una vez** la cuenta SQL `supplyflow_settingswrite_local`. Ve a
[Activación en la PC](#activación-en-la-pc-requiere-tu-autorización). Mientras no la actives, la pantalla sigue como antes, con el
aviso «Datos de MariaDB (solo lectura)», y no guarda nada.

## Qué guarda cada pestaña

| Pestaña | Botón | Dónde lo guarda (`organization_settings`) | Endpoint |
| --- | --- | --- | --- |
| 1 Identidad y formatos | Guardar identidad e idiomas | `legacy_branding`: `systemName`, `systemSlogan`, `company` · `legacy_localization`: `documentLanguage`, `clientDocumentLanguage`, `supplierDocumentLanguage` · `legacy_organization.contractorLogo` (logotipo) | `POST /api/v1/settings/identity` (multipart: `payload` + `logo` opcional) |
| 2 Matriz de parámetros | Guardar parámetros | `legacy_purchasing`: `currency`, `reqPrefix`, `poPrefix`, `alertDays`, `minQuotes`, `tax` | `POST /api/v1/settings/parameters` (JSON) |
| 3 Aprobaciones de cotización | Guardar límites de aprobación | `legacy_quote_policy`: `customerQuoteApprovalEnabled`, `…Currency`, `…ItemApprovalLimit`, `…TotalApprovalLimit`, `…UpdatedAt`, `…UpdatedBy` y, si cambian, **una versión nueva** en `approval_policy_versions` | `POST /api/v1/settings/approvals` (JSON) |
| 4 Condiciones de cotización | Guardar condiciones de cotización | `legacy_quote_conditions.customerQuoteDefaultConditions` (hasta 8, ES/EN, multilínea) | `POST /api/v1/settings/conditions` (JSON) |
| 5 Correos automáticos | Guardar correos automáticos | `legacy_email`: 9 interruptores, `emailSenderName`, `emailReplyTo`, `emailClientLanguage`, `emailMaxRecipients` y `emailDailyRecipientLimit` (límite diario, clave de SupplyFlow) | `POST /api/v1/settings/email` (JSON) |

`GET /api/v1/settings/write-status` sirve de diagnóstico y no muestra secretos. Responde
`{enabled, code, expected_grants: 14, missing_grants, can_write, sections}`. `GET /api/v1/settings` agrega `versions`, que es la
versión de cada pestaña y se manda en `If-Match`.

Efectos en otros módulos:

- El **prefijo de requisición** se usa en los folios **nuevos** de Solicitud / Requisición. Los folios existentes no cambian.
- **Cotizaciones mínimas** es el valor por omisión de Flujo del Proceso.
- La **política de aprobación** la aplica Cotizaciones en la cotización al cliente (ver abajo).
- Los demás valores se muestran en sus pantallas como antes.
- SupplyFlow **no envía correos**: la pestaña 5 solo registra la configuración.
- **«Consultar cuota disponible»** (pestaña 5, 14 dic 2026, pedido del usuario: «que muestre los destinatarios disponibles del día a
  día en el banner de la esquina»): muestra en un aviso en la **esquina inferior derecha** (se cierra con × o solo a los 10 s) los
  destinatarios disponibles de hoy, como `MailApp.getRemainingDailyQuota()` del original. Lo calcula
  `GET /api/v1/settings/email-quota` (solo lectura, misma sesión y sección que la consulta de Configuración, sin cuentas ni
  permisos nuevos): el **límite diario** menos los destinatarios Para + CC + CCO de los envíos con resultado «enviado» registrados
  **hoy** en `email_delivery_logs`, en la zona horaria de la organización (`organizations.business_timezone`, America/Mexico_City por
  omisión). Responde `date`, `timezone`, `daily_limit`, `limit_source` (`saved`/`default`), `default_limit`, `used_today`,
  `sends_today`, `available` y `service_connected: false`. Como SupplyFlow no envía correos, normalmente verás todo el límite disponible.
- **Límite diario de destinatarios** (pestaña 5, 14 dic 2026, pedido del usuario: «Haz que el límite se guarde en la pestaña 5»): campo
  del bloque «Remitente y comportamiento» que se guarda con «Guardar correos automáticos» en `legacy_email.emailDailyRecipientLimit`
  (entero de 1 a 10,000; `422 INVALID_SETTINGS` con `field: daily_limit` fuera de rango). Mientras no se guarde uno rige el
  **predeterminado 1,500** (cuota diaria de MailApp con Google Workspace; 100 con Gmail personal) y guardar 1,500 sin haber otro no
  es un cambio; ya guardado, cualquier valor cuenta, también volver a 1,500. Si la petición no trae `daily_limit` el valor guardado
  no se toca. `GET /settings` lo devuelve en `email.daily_limit` (null = sin guardar) y `email.daily_limit_default`; el aviso de la
  cuota indica si usa el límite guardado o el predeterminado. Misma cuenta `settingswrite` (14 permisos), sin migraciones.
- La **identidad de la pestaña 1** (nombre, texto inferior, empresa y logotipo) por ahora solo se guarda y se muestra en la propia
  pestaña. La barra lateral y los formatos impresos (OC, entrega, reportes) siguen con la identidad fija de Grupo Gerez; el usuario
  eligió mantener fija la barra lateral (14 dic 2026).

### Identidad predeterminada: Grupo Gerez (pestaña 1, 14 dic 2026)

La configuración importada del sistema original trae la identidad de **Supply Base** (nombre «SUPPLY BASE SERVICES OFFSHORE DE
MEXICO», su texto inferior, «SUPPLY BASE SERVICES DE MEXICO» y su logotipo). A petición del usuario («que por default ya aparezca
la identidad de Grupo Gerez»), **Grupo Gerez es la identidad predeterminada**:

| Campo | Valor predeterminado |
| --- | --- |
| Nombre mostrado en el sistema | `GRUPO GEREZ` |
| Texto inferior / descripción | `Customs & Logistics Worldwide` |
| Nombre de la empresa contratista | `Trámites Aduanales Gerez S.C.` |
| Logotipo principal | El globo de Grupo Gerez: `src/assets/grupo-gerez-logo.png` (sacado de `image_923273.svg`, 512 × 506 px, PNG sin metadatos, 189 KB) |

Cómo funciona:

- Si la identidad en MariaDB **nunca se guardó desde SupplyFlow** (la importada: el grupo `legacy_branding` sin usuario en
  `organization_settings.updated_by`, o sin grupo), la pestaña 1 **abre ya con Grupo Gerez** y su globo, con la nota «Identidad
  predeterminada: Grupo Gerez. En MariaDB sigue la identidad importada del sistema original (…)». Los idiomas siguen siendo los de
  MariaDB.
- Al presionar «Guardar identidad e idiomas» se guarda tal cual (mismo POST multipart con el globo, CSRF, If-Match,
  Idempotency-Key y bitácora `settings.identity.update`, que registra los valores anteriores). Desde ese momento la pestaña muestra
  **lo guardado** y la nota desaparece. El logotipo de Supply Base deja de estar vinculado, pero su archivo no se borra.
- Si la identidad **ya se guardó desde SupplyFlow** (como en la PC del usuario, que guardó Grupo Gerez el 14 dic 2026), la
  pestaña muestra exactamente lo guardado; nada se sobrescribe por sí solo.
- Sin la cuenta `settingswrite` o con un rol de consulta, la pestaña muestra igualmente Grupo Gerez, y «Guardar» explica que no se
  guardó.
- El botón «Usar identidad Grupo Gerez» de la versión anterior **se quitó**: ya no hace falta.

El recuadro del logotipo guardado se descarga ahora sin caché (`fetch` con `cache: 'no-store'`). Antes, al reemplazar el logotipo,
el navegador podía seguir mostrando el anterior porque la dirección `/api/v1/settings/logo` no cambia.

## Reglas (el servidor es la autoridad)

**Quién puede guardar.**

- Se necesita una sesión con la sección **Configuración** y la casilla «Puede editar registros» del rol. Por omisión solo las tiene
  **Administrador** (= Master Admin): Compras, Operaciones y Consulta no tienen la sección.
- Si el rol solo consulta, se responde `403` y la pantalla lo explica.
- No pide contraseña ni motivo, igual que los demás guardados de módulos.

**Protecciones de cada guardado.**

- `X-SF-CSRF`, `Idempotency-Key` (UUID) e `If-Match` con la versión de la pestaña.
- Se guarda una sola pestaña a la vez: candado `supplyflow.settings.<org>` y una transacción.
- Si otra sesión guardó la misma pestaña antes, responde **412 `STALE_VERSION`** y la pantalla ofrece «Recargar pestaña».
- La misma clave con el mismo contenido devuelve la respuesta guardada (`replayed: true`): no se guarda dos veces. Con otro contenido
  responde **409 `IDEMPOTENCY_CONFLICT`**.

**Fidelidad a los datos importados.**

- Cada pestaña solo cambia **sus claves originales** del grupo.
- Las demás claves del grupo, incluidas las que no muestra la pantalla, se conservan.
- Un grupo se reescribe solo si su contenido cambia: «Guardar» sin cambios no toca la fila (`saved: false`).
- Un grupo que no existía se crea con `schema_version` 1.

**Política de aprobación (pestaña 3).** Si cambian la regla (sí/no), la moneda o los límites respecto de la versión vigente, se
**inserta** la versión siguiente en `approval_policy_versions`:

- Ámbito `customer_quote`, vigente desde hoy (UTC) y sin fecha de fin.
- La base del total y el operador se heredan de la versión anterior; por omisión, «subtotal después de descuento y antes de IVA» y `>`.
- Las versiones anteriores **nunca** se modifican.
- Cotizaciones toma la versión vigente **más reciente**. Si esa versión está desactivada («No, requerir siempre 3 firmas»), no hay
  política y se exigen las tres firmas. Esto lo aplican `QuoteReadRepository::customerQuoteSetup` y
  `CustomerQuoteWriteRepository::policy`.
- Las cotizaciones ya emitidas no cambian.

**Logotipo (pestaña 1).**

- Formatos: PNG, JPEG o WebP, de hasta 2 MiB y 4096 × 4096 px. La imagen se verifica por su contenido.
- Se guarda en el almacenamiento privado de catálogos (volumen `supply_supplyflow_api_writable`) y se registra en `files` con su huella SHA-256.
- La misma imagen se reutiliza: no se duplica el archivo.
- «Eliminar logotipo» deja `contractorLogo` en `null` y **conserva** el archivo.
- `GET /api/v1/settings/logo` sirve el archivo guardado.

**Bitácora.** Cada guardado con cambios registra `audit_events`:

- Módulo `settings` y acción `settings.<pestaña>.update`.
- Claves cambiadas (antes → después), grupos escritos y, cuando aplica, la versión de la política y el detalle del logotipo.

### Errores

| Código | HTTP | Significado |
| --- | --- | --- |
| `INVALID_SETTINGS` | 422 | Dato inválido; `field` indica cuál (p. ej. `req_prefix`, `tax_pct`, `item_limit`, `reply_to`, `logo`). |
| `IDEMPOTENCY_REQUIRED` / `IF_MATCH_REQUIRED` | 422 / 428 | Falta la clave de la solicitud o la versión. |
| `STALE_VERSION` | 412 | Otra sesión guardó la pestaña; recárgala. |
| `IDEMPOTENCY_CONFLICT` / `IDEMPOTENCY_PENDING` / `BUSY` | 409 | Clave reutilizada con otro contenido, operación en curso u otro guardado simultáneo. |
| `SETTINGS_FORMAT` | 409 | El grupo guardado en MariaDB no es un objeto JSON; no se modifica. |
| `LOGO_CONFLICT` | 409 | Esa imagen ya está registrada con otro uso. |
| `MULTIPART_REQUIRED` / `JSON_REQUIRED` | 415 | Tipo de contenido incorrecto. |
| `LOGO_TOO_LARGE` / `PAYLOAD_TOO_LARGE` | 413 | El logotipo excede 2 MiB. |
| `SETTINGS_WRITE_NOT_PROVISIONED` / `_ACCOUNT_REJECTED` / `_GRANTS_INCOMPLETE` / `_UNAVAILABLE` | 503 | La cuenta no está activa en el equipo, MariaDB la rechazó, le faltan permisos o hubo un error. No se guarda nada parcial. |

### Sigue sin hacerse

- Importar o restaurar configuración desde un archivo (pestaña 6). Reiniciar MariaDB desde la interfaz (pestaña 7).
- Cambiar los contadores de folios (`legacy_counters`), la razón social de `organizations` o el contratista de los documentos.
- Modificar o borrar versiones anteriores de la política.
- Enviar correos.

## Cuenta SQL `supplyflow_settingswrite_local`

Piezas:

- Overlay: `compose.supply-settingswrite.yml`.
- Secreto: `settingswrite-db-password.txt`.
- Herramienta: `docker/supply-settingswrite/provision.py`, con las acciones `provision` y `verify` (perfil `settingswrite-tools`,
  servicio `settingswrite-db-tools`, contenedor sin red).

Tiene **14 permisos** (11 de tabla + 3 de columna), ninguno DELETE ni global:

- `SELECT` (5): `approval_policy_versions`, `currencies`, `files`, `idempotency_keys`, `organization_settings`.
- `INSERT` (5): `approval_policy_versions`, `audit_events`, `files`, `idempotency_keys`, `organization_settings`.
- `UPDATE` de tabla (1): solo `idempotency_keys`.
- `UPDATE` por columna (3): `organization_settings` (`settings_json`, `updated_at`, `updated_by`).

No puede leer ni tocar `organizations`, usuarios, roles ni documentos comerciales. No puede modificar versiones de la política. No hay
migraciones: el esquema queda igual (77 o 78 tablas).

Clases:

- `SettingsWriteController`: rutas, CSRF, límites, multipart/JSON e `If-Match`.
- `SettingsWriteInput`: validación (mismas reglas que la pantalla) y versión de cada pestaña.
- `SettingsWriteRepository`: transacción, candado, idempotencia, política versionada, logotipo y contrato de permisos.
- `SettingsReadRepository`: agrega `versions` a `GET /api/v1/settings`.

Interfaz:

- `src/views/settings/api.js`: `getWriteStatus`, `saveSettings` y `newKey`.
- `settingsModel.mjs`: `writeMode`, `saveResult`, `savedText` y las cargas útiles.
- `Configuration.jsx`: aviso según el modo; «Guardando…»; mensaje verde «Guardado correctamente: <pestaña>.» (antes del 21 dic 2026, «Guardado en MariaDB…»); «Recargar pestaña» ante 412. Si la
  respuesta se pierde, el reintento conserva la clave.

## Activación en la PC (requiere tu autorización)

Requisitos: la aplicación en marcha, Docker Desktop abierto y la rama actualizada.

```powershell
cd C:\Dev\supply
git pull origin claude/sharp-hawking-rmk7kl
```

### Opción A · Script (recomendada)

`SupplyFlow-Activate-Settings.ps1` hace todo y se detiene ante cualquier resultado inesperado. No muestra contraseñas y no repite lo
que ya esté hecho.

**1. Revisar (solo lectura).**

```powershell
powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-Settings.ps1
```

Comprueba Docker, los archivos, los secretos y la base. Si el secreto ya existe, también el estado de la cuenta y si la API la
recibe. Termina con `[NEXT]` y el comando de la fase Apply.

**2. Activar.**

```powershell
powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-Settings.ps1 -Phase Apply -Confirmar
```

La fase Apply hace lo siguiente:

1. Respalda la base en `C:\Dev\supply-docker-private\backups\antes-settingswrite-<fecha>.sql` y comprueba que el respaldo terminó completo.
2. Si falta el secreto, lo crea: 64 hex aleatorios, con los mismos permisos de Windows que `api-db-password.txt`.
3. Crea la cuenta con sus 14 permisos (`provision`) y la verifica.
4. Recrea **solo** `api` con **todos** los overlays más `compose.supply-settingswrite.yml`. Los volúmenes se conservan.
5. Espera a que la API quede `healthy` y comprueba `health` = 200 y que, sin sesión, `write-status` y `recovery/catalogs` respondan 401.

Si termina con `[DONE]`, sigue con la [comprobación final](#comprobación-final). Si dice `[BLOCKED]`, **no lo repitas**: comparte la
salida (no contiene contraseñas).

### Opción B · Pasos manuales (PowerShell, desde `C:\Dev\supply`)

**Paso 1 · Variables, overlays y respaldo.** El respaldo debe pesar varios MB. Si pesa 0 o hay un error, **detente**.

```powershell
cd C:\Dev\supply
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
$secret = Join-Path $priv 'secrets\settingswrite-db-password.txt'
$files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
           'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml')
foreach ($x in 'catalogwrite','useradmin','mgmtwrite','quotewrite','servicewrite','powrite','receptionwrite','invoicewrite') { if (Test-Path -LiteralPath (Join-Path $priv "secrets\$x-db-password.txt")) { $files += "compose.supply-$x.yml" } }
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
$backup = Join-Path $priv ("backups\antes-settingswrite-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --hex-blob --default-character-set=utf8mb4 --result-file=/tmp/antes-settingswrite.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-settingswrite.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-settingswrite.sql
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
$compose += @('-f', (Join-Path $root 'compose.supply-settingswrite.yml'))
& docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
& docker.exe @compose --profile settingswrite-tools run --rm settingswrite-db-tools verify
```

**Paso 4 · Crear la cuenta y sus permisos.** Ambos comandos deben responder `"result": "PASS"`, `"grants": 11` y `"column_grants": 3`.

```powershell
& docker.exe @compose --profile settingswrite-tools run --rm settingswrite-db-tools provision
& docker.exe @compose --profile settingswrite-tools run --rm settingswrite-db-tools verify
```

**Paso 5 · Recrear solo la API con la cuenta.** `$compose` ya incluye **todos** los overlays de los pasos 1 y 3. Debe quedar
`healthy`; si dice `health: starting`, espera unos segundos. El volumen `supply_supplyflow_api_writable` **no** se borra.

```powershell
& docker.exe @compose --profile dev up -d --no-deps --force-recreate api
& docker.exe @compose ps api
```

### Comprobación final

1. Con tu sesión de Administrador abre `http://localhost:8080/api/v1/settings/write-status`. Debe decir `"enabled":true`,
   `"code":"OK"`, `"expected_grants":14` y `"can_write":true`.
2. Recarga Configuración con **Ctrl+F5**. El aviso verde superior «Datos de MariaDB (solo lectura)» **desaparece** (con el guardado
   habilitado no se muestra ningún aviso arriba de las tarjetas) y «Guardar» guarda cada pestaña con el mensaje «Guardado correctamente: <pestaña>.».

Desde ahora, el arranque normal (`CLAUDE.md`, `SupplyFlow-Restore-INT03.ps1`) agrega `compose.supply-settingswrite.yml`
automáticamente si existe su secreto.

**Primera prueba recomendada.** Las pruebas de escritura se hicieron con datos sintéticos. En tu base cambia algo fácil de revertir:

1. Pestaña 5: cambia «Máximo de destinatarios», presiona «Guardar correos automáticos» y espera «✅ Guardado correctamente: Correos automáticos.». Después
   regresa el valor original y guarda otra vez.
2. **Cuidado con la pestaña 3**: cada cambio de regla, moneda o límites crea una versión nueva de la política que Cotizaciones aplica
   desde ese día. Cámbiala solo cuando sea una decisión real.

**Verificación en tu base (solo lectura):** phpMyAdmin → `supplyflow_dev` → SQL → pega `tests/sql/settings_write_check.sql`.

- Las filas 01-07 deben dar **0**.
- Las dos últimas deben dar **11** permisos de tabla y **3** de columna.

### Problemas

- **`SQL_CREDENTIAL_MISMATCH`**: la cuenta ya existe con otra contraseña. Pasa si el secreto se borró o regeneró. No se rota
  automáticamente: pide ayuda antes de cambiar credenciales.
- **El secreto no tiene 64 hex**: no lo edites a mano. Si la cuenta aún no existe (`SQL_ACCOUNT_MISSING`), puedes borrar el archivo y
  repetir.
- **El aviso sigue en «solo lectura» después de activar**: la API se recreó sin el overlay. Repite el paso 5 (o el script) con todos
  los overlays.

## Pruebas (datos sintéticos)

- `tests/settings_write_http_check.py`: **72/72** (incluye la cuota: envíos sintéticos de hoy y de ayer, enviados y fallidos; solo
  cuentan los destinatarios enviados hoy y los registros se retiran al terminar; y el límite diario: 0, 10,001, 1.5, texto y null
  → 422; sin `daily_limit` no cambia; 1,500 sin guardar no es cambio; 100 se guarda con bitácora y lo usan `GET /settings` y la
  cuota; volver a 1,500 sí se guarda). Siembra con `tests/tools/settings_seed.py`, que se niega a correr si encuentra
  configuración real. Cubre:
  - 401/403/CSRF/422/415/428/412/409/413, idempotencia y concurrencia (200 + 412).
  - Las 5 pestañas, con claves ajenas conservadas y grupos intactos byte a byte.
  - Logotipo: reemplazar, reutilizar y eliminar.
  - Política: v2, v3 desactivada, anteriores intactas, y que Cotizaciones aplica la más reciente.
  - Bitácora.
- `tests/frontend/settings_write_ui_e2e.cjs`: **37/37**. Guarda las 5 pestañas desde los botones y revisa:
  - Límite diario: muestra 1,500 sin guardar, rechaza 0 sin llamar a la API, guarda 100, el aviso de la esquina dice «de 100» y
    «guardado en la pestaña 5», y repetirlo da «Sin cambios por guardar».
  - Sin aviso verde superior con el guardado habilitado (español e inglés).
  - Encabezados del POST, logotipo servido y política v2.
  - Identidad predeterminada: con la identidad importada la pestaña abre con Grupo Gerez y la nota sin llamar a la API; «Guardar»
    la deja en MariaDB con usuario, `/settings/logo` devuelve exactamente el PNG del globo, la pantalla lo muestra y la nota desaparece;
    después, un logotipo nuevo se ve en lugar del globo.
  - Conflicto con «Recargar pestaña», también en una pestaña que otra sesión guardó mientras se trabajaba en otras.
  - Respuesta perdida y reintento con la misma clave.
- `tests/frontend/settings_ui_e2e.cjs` (**54/54** con la identidad importada; incluye el aviso de la cuota en la esquina): modo «no habilitado en este equipo», sin escrituras;
  comprueba Grupo Gerez predeterminado y que «Guardar» lo valida sin guardarlo.
- `tests/settings_http_check.py` (**22/22**): lectura, `versions` y la cuota de hoy (401/403/422, disponibles = límite guardado o 1,500 − usados).
- `tests/settingswrite_contract_check.py` (**24/24**): el contrato PHP es igual al de `provision.py`, y overlay y scripts lo incluyen.
- `tests/frontend/settings_model.test.mjs` (**15**; incluye el texto del aviso de la cuota; incluye los valores de Grupo Gerez, cuándo son predeterminados y que el PNG
  cumple los límites del servidor).
