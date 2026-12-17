# Clientes · Alta y actualización reales (12 nov 2026)

## Qué se corrigió

La primera tarjeta de **Clientes** ("Registro y actualización") era solo de consulta: no existía ningún endpoint de
escritura de clientes y ninguna cuenta SQL podía escribir en `clients`. Por eso no se podían llenar campos ni elegir el
logotipo. Ahora la ficha es un formulario completo (diseño de las imágenes de referencia):

- **No. de cliente** y **Razón social**: selector "+ Nuevo cliente / captura manual" / "+ Nueva compañía / captura manual"
  o un cliente registrado (carga todos sus datos). Ambos campos siguen editables.
- Nombre comercial, RFC, **Proyecto\***, **Número de contrato\***, Teléfono (varios separados por "/"), contactos y
  correos con "×" y "+ Agregar otro…", Estatus (Activo/Inactivo/Bloqueado), Dirección, Condiciones comerciales,
  Observaciones.
- **Logotipo**: PNG, JPG o WEBP; se redibuja y comprime en el navegador (máx. 512 px, ≤ 400 KB, sin metadatos) y el
  servidor vuelve a validar los bytes (tipo real y dimensiones). Se puede quitar o reemplazar; el anterior queda en el
  historial. Se sirve solo a Master Admin con `nosniff` y CSP restrictiva; nunca se expone la ruta de almacenamiento.
- **Política de precios y recompra** editable con las opciones del diseño:
  - Precio al cliente: Precio sujeto a nueva cotización (`quote_required`), Precio al cliente garantizado (`guaranteed`),
    Mixta / por partida (`mixed`), Contrato / Price List / Rate Card (`contract`), Revisión manual (`manual`).
  - Abastecimiento: Recotizar proveedores siempre (`requote_always`), Validar costo/proveedor histórico
    (`validate_history`), Reutilizar proveedor/costo si está vigente (`reuse_if_valid`).
  - Vigencia del precio histórico (días, 0 = sin vencimiento), referencia de contrato / Price List, vigencia contractual,
    margen mínimo %.
  - Se guardan **códigos** (la columna admite 32 caracteres y "Contrato / Price List / Rate Card" mide 33). Si un cliente
    importado tiene la etiqueta textual, se reconoce; si tiene un valor fuera del catálogo se muestra como
    "Valor histórico" y **no se modifica** salvo que el usuario elija otra opción. *Confirmar con el Apps Script original
    qué valores guardaba.*
- **Guardado solo con el botón y matriz sincronizada** (17 dic 2026; sustituye al guardado automático del 13 nov 2026, a
  petición del usuario: «guarda en automático y no manualmente»): la ficha se guarda **únicamente** al pulsar
  **💾 Guardar cliente**, con No. de cliente, razón social, proyecto y número de contrato completos y todos los campos
  válidos. La primera vez da de alta al cliente (POST) y después lo actualiza (PUT con su versión); varios cambios y un
  clic producen **una** sola escritura. Tras cada guardado se refrescan la **Matriz**, los selectores y los indicadores
  sin recargar la ficha. La matriz muestra "Alta guardada / Cambios guardados" con "Mostrar en la matriz" (filtra y
  resalta la fila "✓ Recién guardado") y "Abrir ficha".
  - Indicador junto al modo de la ficha: "Completa … y pulsa «Guardar cliente»", "Cambios sin guardar · para guardar
    completa: …", "Cambios sin guardar · pulsa «Guardar cliente» para guardarlos en la matriz.", "Guardando…" y
    "✓ Guardado en la matriz · versión N · hora".
  - Cambiar de tarjeta (**Ver matriz**, Portal, Importación) **conserva** lo capturado sin guardarlo; al volver sigue en la
    ficha. **Limpiar**, "Nuevo cliente", cargar otro cliente (selectores, "Editar" o "Abrir ficha"), salir de Clientes por
    el menú o cerrar sesión con cambios sin guardar preguntan «Hay cambios sin guardar en la ficha. Si continúas, se
    descartarán. ¿Continuar sin guardar?» (Cancelar = se queda con lo capturado; nada se guarda por su cuenta). Cerrar o
    recargar la pestaña del navegador también avisa.
  - Si otra persona guardó antes (412) aparece "Recargar ficha"; si la escritura no está habilitada (503) se explica la
    causa. Un número duplicado (409) se marca. En todos los casos nada se reintenta solo: se corrige y se pulsa
    "Guardar cliente" otra vez.
  - Cada guardado incrementa la versión y deja su registro en la bitácora (antes/después). En la campana, el alta y las
    ediciones seguidas del mismo cliente son una sola notificación (`docs/notificaciones/CAMPANA.md`).
- **Botones de la ficha** (13 nov 2026): solo **💾 Guardar cliente** (alta o actualización según el cliente cargado),
  **🧹 Limpiar** (vacía el formulario y lo deja en modo alta; no borra nada en MariaDB) y **📋 Ver matriz** (abre la
  tarjeta Matriz). Para editar otro cliente se elige en los selectores o con "Ficha" en la matriz; "Nuevo cliente"
  sigue disponible en la matriz.
- **Portal del cliente y su clave** (16 dic 2026): el selector y el campo de clave sin efecto se reemplazaron por el
  panel **«Portal del cliente»**. Solo Master Admin puede usarlo y requiere la cuenta `portal`. Ofrece:
  - **Generar y habilitar**: clave generada por el sistema, sin vencimiento. Se muestra una sola vez y solo se guarda su
    huella Argon2id.
  - **Generar nueva clave**: revoca la anterior y cierra las sesiones.
  - **Deshabilitar portal**.

  El cliente entra en `/portal` con su número y la clave. Detalle, seguridad y activación: `docs/clientes/PORTAL_CLIENTE.md`.

## Eliminar cliente (16 dic 2026, «Lógica, sin historial»)

Botón **Eliminar** (bote rojo de la columna Acciones, junto a «Editar» y «PORTAL») en cada fila de la Matriz (solo Master Admin, con la cuenta `catalogwrite` ya activa):

- El diálogo carga la versión vigente del cliente y exige **escribir el número de cliente exacto**. El motivo es opcional.
- **Sin historial** → eliminación **lógica**:
  - Se marca `business_entities.archived_at`, sube la versión y se apaga su portal.
  - **No se borra ninguna fila**: ficha, contactos, correos, logotipo, bitácora y claves del portal se conservan.
  - Desaparece del catálogo, la matriz, los selectores, los reportes y el dashboard.
  - Su número queda **reservado**: un alta o una importación con ese número responde «pertenece a un cliente eliminado».
- **Con historial** → `409 CLIENT_HAS_HISTORY` con la lista de lo que lo menciona (requisiciones, cotizaciones, facturas,
  entregas, servicios, firmas, eventos…) y el botón «Abrir ficha». La recomendación es cambiarlo a «Inactivo».
  - El historial se comprueba con la cuenta API en **todas** las llaves foráneas hacia `clients`/`business_entities`, con el
    cliente bloqueado. Así, una tabla nueva del esquema también cuenta.
  - No son historial sus propias referencias: ficha, bitácora, mapa de importación y acceso al portal.
- Controles:
  - `DELETE /api/v1/catalogs/clients/{id}` (JSON `{code, reason}`);
  - CSRF, `Idempotency-Key`, `If-Match` = versión (412 si cambió; el diálogo recarga);
  - `422 CODE_MISMATCH` si el número no coincide;
  - bitácora `client.delete` con el estado anterior.
- **Siguen bloqueados**: restaurar un cliente eliminado y la eliminación física.

## Guardar la importación de Excel (16 dic 2026)

La tarjeta **Importar** ya no es solo una vista previa: **Guardar importación** → confirmar →
`POST /api/v1/catalogs/clients/import`.

**Cómo procesa el servidor:**
- **No confía en la vista previa**: vuelve a clasificar cada fila contra MariaDB.
- Guarda todo en **una sola transacción**, con un candado que evita dos importaciones a la vez (`409 IMPORT_BUSY`).

**Resultado por fila** (mismos nombres en la vista previa y en el resultado):

| Resultado | Qué pasa |
|---|---|
| Nuevo | Se da de alta con el estatus elegido (Activo/Inactivo). |
| Nuevo incompleto | Le falta número, razón social, proyecto o contrato. Se da de alta **Inactivo** y marcado incompleto, con número `PROV-AAAAMMDD-NNNN` o razón social provisional (como el sistema original). |
| Existente | Se omite o, con «Actualizar», se completa solo con las celdas no vacías (no borra contactos ni correos). Si no hay cambios, queda «sin cambios». |
| Repetido en el archivo | Solo se guarda la primera aparición (sin distinguir mayúsculas). |
| Reservado | El número es de un cliente eliminado; no se guarda. |
| Ambiguo | Hay varios clientes con ese número en distinto uso de mayúsculas; se actualiza desde la ficha. |
| Inválido | Un valor que MariaDB no acepta (caracteres del número, RFC, longitud, correo). Solo esa fila no se guarda y se indica el campo. |

**Límites y controles:**
- Hasta 5,000 filas y 6 MB de contenido.
- `Idempotency-Key`: reintentar no duplica.
- CSRF y solo Master Admin.
- Bitácora `client.import` (lote, archivo, opciones y conteos) más `client.create` / `client.update` por fila.
- Los clientes importados quedan con el portal **deshabilitado**; la clave solo se genera desde la ficha.

No requiere permisos nuevos: usa los 35 de `catalogwrite`.

## Seguridad y trazabilidad (servidor)

| Control | Implementación |
|---|---|
| Sesión y rol | Solo `master_admin` (401/403). |
| CSRF | Cookie `sf_csrf` = cabecera `X-SF-CSRF` + verificación de `Origin`. |
| Idempotencia | `Idempotency-Key` (UUID) obligatorio; reintento con la misma clave devuelve la misma respuesta (`replayed`); otra carga con la misma clave → 409. |
| Concurrencia | `PUT` exige `If-Match: "versión"` (`business_entities.row_version`); versión vieja → 412 y la UI ofrece **Recargar ficha**. |
| Unicidad | Número de cliente único por organización (bloqueo `FOR UPDATE`) → 409 `CODE_TAKEN`. |
| Validación | `ClientInput.php` (lista blanca de campos, longitudes, correos, teléfonos, fechas, márgenes, políticas, logotipo por bytes) → 422 con el campo. |
| Auditoría | `audit_events` módulo `catalogs`, acciones `client.create` (estado completo) y `client.update` (antes/después de cada campo, incluidos contactos, correos, teléfonos y logotipo). |
| Datos importados | Se pueden editar (operación de negocio explícita del usuario); la bitácora conserva los valores anteriores. Contactos retirados se **desactivan** (no se borran); correos/teléfonos se concilian por valor y conservan su vínculo con contactos. |
| Transacción | Todo o nada; un error no deja cambios parciales. |

Endpoints: `POST /api/v1/catalogs/clients`, `PUT /api/v1/catalogs/clients/{id}`, `GET /api/v1/catalogs/clients/{id}/logo`.
El detalle `GET /api/v1/catalogs/clients/{id}` añade `version`, `imported` y `logo` (metadatos).

## Cuenta SQL nueva (mínimo privilegio)

No se tocó ninguna cuenta existente (api = SELECT, auth 10+2, reqwrite 27, recovery 52; contrato INT03 77/52 intacto).
Se agrega **`supplyflow_catalogwrite_local`** (catálogos de clientes, proveedores **y suministros**) con 29 permisos de
tabla, sin privilegios globales ni de esquema:

- SELECT: `clients`, `suppliers`, `supplier_offerings`, `categories`, `business_entities`, `party_contacts`, `party_contact_channels`, `idempotency_keys`, `files`, `entity_files`
- INSERT: `business_entities`, `clients`, `suppliers`, `supplier_offerings`, `party_contacts`, `party_contact_channels`, `audit_events`, `idempotency_keys`, `files`, `entity_files`
- UPDATE: `business_entities`, `clients`, `suppliers`, `supplier_offerings`, `party_contacts`, `party_contact_channels`, `idempotency_keys`, `entity_files`
- DELETE: `party_contact_channels` (correos/teléfonos retirados)

La lógica común de escritura vive en `CatalogWriteBase` / `CatalogWriteController` (backend) y en `src/views/catalog/useCatalogAutosave.js` + `writeApi.js` (frontend); Proveedores la reutiliza (ver `docs/proveedores/ALTA_EDICION_PROVEEDORES.md`).

Archivos: `docker/supply-catalogwrite/provision.py` (provision | verify; no modifica datos ni esquema) y el overlay
opcional `compose.supply-catalogwrite.yml`. **Mientras no se active, el arranque actual no cambia**: la API responde
503 `CATALOG_WRITE_NOT_PROVISIONED` al guardar y la ficha lo indica en ámbar sin perder lo capturado.

## Diagnóstico: «Clientes no guarda» (24 nov 2026)

**Causa más común.** La API se inició sin la cuenta de escritura del catálogo, porque el arranque omitió
`compose.supply-catalogwrite.yml`. Hasta el 24 nov el bloque de arranque de `CLAUDE.md` y `SupplyFlow-Restore-INT03.ps1` no
lo incluían, así que ocurría aunque la cuenta se hubiera configurado antes. Hoy ambos lo incluyen **solo si existe**
`secrets\catalogwrite-db-password.txt`; si no existe, todo arranca igual que antes y la pantalla lo avisa.

**Cómo saberlo.** Al abrir la ficha de Clientes, Proveedores, Suministros, Categorías o Contratista aparece un aviso amarillo
cuando el guardado no está habilitado (cada pantalla avisa solo de los permisos de sus propias tablas). Para el detalle (con sesión de Master Admin): `http://localhost:8080/api/v1/catalogs/write-status`.
Es de solo lectura y no muestra secretos.

| `code` | Qué significa | Qué hacer |
|---|---|---|
| `OK` | La cuenta existe y tiene los 35 permisos | Nada |
| `CATALOG_WRITE_NOT_PROVISIONED` | La API se inició sin el overlay o sin su secreto | Crear el secreto y arrancar con el overlay (sección siguiente) |
| `CATALOG_WRITE_ACCOUNT_REJECTED` | MariaDB rechazó la cuenta: no existe o su contraseña no coincide con el secreto | `provision` y `verify` (sección siguiente) |
| `CATALOG_WRITE_GRANTS_INCOMPLETE` | Faltan permisos; `missing_grants` los lista | Volver a ejecutar `provision`: solo agrega los que faltan |
| `CATALOG_WRITE_UNAVAILABLE` | No se pudo conectar (base caída u otro error) | Revisar `docker compose ps -a` y `/api/v1/ready` |

**Al guardar.**
- Con cualquiera de esas causas, la pantalla dice exactamente cuál es y no guarda nada; nada se reintenta solo
  (reintentar no lo resuelve).
- Antes, la cuenta rechazada o los permisos incompletos mostraban «No se pudo guardar… intenta de nuevo».

**Comprobación de solo lectura** (también sirve en la base real):
- **Desde el navegador:** con la sesión de Master Admin iniciada, abrir la dirección de arriba. No hace falta Python ni Node
  en Windows.
- **Prueba automática** (opcional, en un equipo con Python): imprime el `code` del estado.

```bash
SF_API=http://127.0.0.1:8080 SF_USER=<correo admin> SF_QA_PASSWORD=<clave> python3 tests/catalog_write_status_http_check.py
```

## Activación en la PC (requiere autorización explícita)

Crea la cuenta SQL `supplyflow_catalogwrite_local` con sus 35 permisos de tabla y recrea solo el contenedor `api`:
- No toca datos, esquema ni las cuentas del contrato 77/52.
- En PowerShell, desde `C:\Dev\supply`, con la aplicación ya en marcha.
- El aprovisionamiento muestra JSON sin contraseñas.

**Paso 0 · Consultar (solo lectura).** Con sesión de Master Admin, abrir en el navegador
`http://localhost:8080/api/v1/catalogs/write-status`. Hoy debe decir `"code":"CATALOG_WRITE_NOT_PROVISIONED"`.

**Paso 1 · Variables y respaldo.** Usa `mariadb-dump` dentro del contenedor:
- La contraseña de root no se muestra.
- El respaldo incluye las 55 CHECK, que la exportación de phpMyAdmin omite.
- Queda en `backups\` del directorio privado.

```powershell
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
$secret = Join-Path $priv 'secrets\catalogwrite-db-password.txt'
$files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
           'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml')
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$backup = Join-Path $priv "backups\antes-catalogwrite-$stamp.sql"
New-Item -ItemType Directory -Force -Path (Join-Path $priv 'backups') | Out-Null
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-catalogwrite.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-catalogwrite.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-catalogwrite.sql
Get-Item $backup | Select-Object Name, Length
```

El archivo debe pesar varios MB y terminar con `-- Dump completed on …`. Si el tamaño es 0 o hay un error, **detenerse**.

**Paso 2 · Secreto de la cuenta** (64 caracteres hexadecimales aleatorios; no se muestra). Copia los permisos de Windows
(ACL) de otro secreto existente.

```powershell
if (-not (Test-Path -LiteralPath $secret)) {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $_.ToString('x2') }) | Set-Content -LiteralPath $secret -NoNewline -Encoding ascii
}
# Copia solo los permisos de acceso (no el propietario) del secreto de la API:
$ref = Get-Acl -LiteralPath (Join-Path $priv 'secrets\api-db-password.txt')
$acl = Get-Acl -LiteralPath $secret
$acl.SetSecurityDescriptorSddlForm($ref.GetSecurityDescriptorSddlForm('Access'), 'Access')
Set-Acl -LiteralPath $secret -AclObject $acl
```

**Paso 3 · Agregar el overlay y comprobar sin cambiar nada.** `verify` es de solo lectura. La primera vez construye la
imagen de la herramienta y necesita internet para instalar PyMySQL.

```powershell
$compose += @('-f', (Join-Path $root 'compose.supply-catalogwrite.yml'))
& docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
& docker.exe @compose --profile catalogwrite-tools run --rm catalogwrite-db-tools verify
```

| `error_code` de `verify` | Qué significa | Qué hacer |
|---|---|---|
| `SQL_ACCOUNT_MISSING` | La cuenta todavía no existe (caso normal) | Continuar |
| `SQL_CREDENTIAL_MISMATCH` | La cuenta ya existía con otra contraseña | **Detenerse** y consultar; no recrearla |
| `"result": "PASS"` | Ya estaba aprovisionada | Pasar directo al paso 5 |
| `PRIVILEGES_INCOMPLETE` | Le faltan permisos agregados después (4 de Categorías, 23 nov; 2 de Contratista, 24 nov) | El paso 4 los agrega |

**Paso 4 · Crear la cuenta y sus permisos** (este es el cambio).

```powershell
& docker.exe @compose --profile catalogwrite-tools run --rm catalogwrite-db-tools provision
& docker.exe @compose --profile catalogwrite-tools run --rm catalogwrite-db-tools verify
```

Resultado esperado:
- `provision` → `"result": "PASS"`, `"grants": 35`, `"account_status": "CREATED"` (o `EXISTING_VERIFIED`).
- `verify` → `"result": "PASS"`, `"grants": 35`.

(Hasta el 24 nov el contrato era de 33; los 2 nuevos son `SELECT` y `UPDATE` sobre `organizations` para los datos de la
empresa en Contratista: `docs/contratista/DATOS_EMPRESA.md`.)

**Paso 5 · Recrear solo la API con la cuenta.**

```powershell
& docker.exe @compose --profile dev up -d --no-deps --force-recreate api
& docker.exe @compose ps api
```

**Paso 6 · Comprobar.**
- `http://localhost:8080/api/v1/catalogs/write-status` → `"code":"OK"`, `"missing_grants":[]`.
- Recargar la página (Ctrl+F5): el aviso amarillo desaparece.
- Al capturar un cliente real y pulsar «Guardar cliente» aparece «✓ Guardado en la matriz · versión 1». No hace falta crear registros de prueba en la base real.
- El alta queda en Usuarios y roles → Bitácora (módulo `catalogs`).
- Desde entonces, el arranque de `CLAUDE.md` y `SupplyFlow-Restore-INT03.ps1 -Phase Start` incluye el overlay automáticamente, porque ya existe el secreto. En otro comando de arranque hay que agregar `compose.supply-catalogwrite.yml` a mano.

**Reversión**: quitar el overlay de la lista y recrear solo `api` (el guardado vuelve a 503). Eliminar la cuenta SQL solo
con autorización.

## Pruebas

| Prueba | Resultado (sandbox sintético) |
|---|---|
| `tests/frontend/clients_form.test.mjs` (lógica del formulario y firma de los cambios sin guardar) | 6/6 |
| `tests/frontend/unsaved_guard.test.mjs` (confirmación «¿Continuar sin guardar?» al salir de la sección) | 3/3 |
| `tests/frontend/clients_model.test.mjs` (incluye las reglas del servidor para la importación) | 8/8 |
| `tests/clients_write_http_check.py` (contrato de escritura; **solo base desechable**, `SF_SYNTHETIC_WRITES=1`) | 44/44 |
| `tests/frontend/clients_write_ui_e2e.cjs` (nada se guarda sin pulsar «Guardar cliente», alta y edición con el botón, matriz sincronizada, conflicto sin reintento, Limpiar/salir piden confirmar y Ver matriz conserva lo capturado, duplicado; **solo base desechable**) | 48/48 |
| `tests/frontend/clients_ui_e2e.cjs` (consulta y botones de la columna Acciones, sin escrituras) | 32/32 |
| `tests/clients_delete_import_http_check.py` (eliminación lógica con y sin historial, número reservado, If-Match, importación con todos los resultados, idempotencia, candado; **solo base desechable**) | 54/54 |
| `tests/frontend/clients_portal_ui_e2e.cjs` (panel del portal, `/portal`, eliminar, guardar importación, móvil; **solo base desechable**) | 80/80 |
| `tests/client_portal_access_http_check.py` (clave del portal y sesión del cliente; **solo base desechable**) | 59/59 |
