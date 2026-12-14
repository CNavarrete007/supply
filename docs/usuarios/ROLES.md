# Usuarios y roles · Guardar, editar y eliminar roles (10 dic 2026)

## Para qué

Autorización del usuario: «Habilita guardar, editar y eliminar roles».

Antes, la tarjeta **Roles y permisos** validaba el formulario y terminaba en «no se guardó», y «Eliminar» del catálogo decía «no se
eliminó». Ahora las tres acciones guardan en MariaDB con el mismo control que el alta de usuarios: sesión de Master Admin, CSRF,
**tu contraseña** como confirmación, **motivo** (queda en la bitácora), versión (If-Match) e idempotencia.

## Qué se guarda

| Acción | Qué guarda | Reglas |
|---|---|---|
| **Guardar rol** (nuevo) | Fila en `roles` (código derivado del nombre: «Compras Norte» → `compras_norte`; `is_system=0`, sin `legacy_id`) y su configuración en `role_permissions` | Nombre de 3 a 128 caracteres y único (sin distinguir mayúsculas ni acentos); código único; al menos una sección; «administrar usuarios y roles» exige la sección «Usuarios y roles» |
| **Guardar rol** (editar) | Nombre y descripción (`UPDATE` solo de esas dos columnas) y la configuración (solo se insertan o borran los códigos que cambian) | El **código no cambia**. Un rol del **sistema** conserva su nombre. **Master Admin** conserva edición, administración de usuarios y roles y la sección «Usuarios y roles». Sin cambios → aviso, no se envía |
| **Eliminar** (catálogo) | Borra las filas de `role_permissions` del rol y la fila de `roles` | Solo si **no es del sistema**, **no es importado** (`legacy_id`) y **no tiene usuarios asignados** (lo comprueba el servidor con la fila bloqueada), escribiendo el **nombre exacto**. La bitácora conserva código, nombre, descripción y permisos |

**Configuración del rol sin migración.** Las 19 secciones del diseño y las dos casillas se guardan como permisos del catálogo
global `permissions`, asignados al rol en `role_permissions`:

- `section.<clave>` por cada sección permitida (`section.clientes`, `section.ordenesCompra`, …; mismas claves que la pantalla);
- `role.edit_records` («Puede crear, editar, seleccionar, continuar y eliminar registros»);
- `role.manage_users` («Puede administrar usuarios y roles»).

Esos 21 códigos se registran en `permissions` la primera vez que se usan. Cualquier otro código que ya tenga un rol (por ejemplo,
permisos por documento importados) **se conserva** al editar. Los permisos por documento de cada usuario (`user_permissions`) no
se tocan: siguen calculándose como «rol ∪ permitidos − denegados» sobre sus 9 códigos.

**Se aplica desde el 11 dic 2026** («Ver y guardar en sus secciones»): cada persona ve solo las secciones de su rol y guarda en
ellas si el rol tiene «Puede editar registros»; un rol sin configuración conserva el menú completo (los módulos le responden 403) y Master Admin conserva todo.
Usuarios y roles, las firmas a nombre de otra persona, las revisiones independientes y el control interno de la cotización siguen
siendo de Master Admin (`permissions_enforced: true`; detalle en `docs/usuarios/PERMISOS_POR_ROL.md`). El catálogo muestra el
acceso que aplica el servidor («N secciones», «Edición / Solo consulta / Sin acceso efectivo») y la configuración registrada
(«N registradas» o «Sin configuración registrada»). Al editar un rol con configuración guardada, el formulario la precarga; si aún
no tiene, se precarga con su acceso efectivo (Master Admin: todas; los demás: ninguna).

**Roles del sistema original (11 dic 2026; predeterminados desde el 14 dic 2026):** Administrador, Compras, Operaciones y
Consulta (en la base del usuario ya existen como roles importados `legacy_role_*`) **ya vienen con sus casillas marcadas** según las
capturas del sistema original, sin guardarlas: mientras un rol no tenga configuración registrada usa la predeterminada del código
(«Predeterminada» en su tarjeta); si se edita y se guarda, la registrada la sustituye. **Administrador es el mismo rol que Master
Admin** (acceso total y operaciones exclusivas; casillas de solo lectura; no se elimina) y el catálogo ya no muestra «Master
Admin» aparte. Detalle en `docs/usuarios/PERMISOS_POR_ROL.md`. El panel «Aplicar los 4 roles del diseño original» se quitó a
petición del usuario y no se volvió a crear. Un rol creado en SupplyFlow sin configuración conserva el menú completo, como antes
(los módulos le responden 403).

## Servidor

Lo atienden `RoleWriteController` (trait `UserAdminGuard`) → `RoleWriteInput` + `RoleWriteRepository` con la cuenta
`supplyflow_useradmin_local`. La lectura `GET /api/v1/roles` (cuenta API) añade a cada rol `version`, `configured`, `config`
(`can_edit`, `can_manage_users`, `sections`) e `imported`.

| Método | Ruta | Cuerpo |
|---|---|---|
| `GET` | `/api/v1/roles/write-status` | — (`enabled`, `code`, `expected_grants: 44`, `missing_grants`, `sections`, `managed_permissions`, `permissions_enforced: true` desde el 11 dic 2026) |
| `POST` | `/api/v1/roles` | JSON `{name, description, can_edit, can_manage_users, sections{19 claves booleanas}, reason, actor_password}` |
| `POST` | `/api/v1/roles/{code}` | El mismo, con `If-Match: "<version>"` |
| `DELETE` | `/api/v1/roles/{code}` | JSON `{reason, actor_password, confirm_name}`, con `If-Match` |

Todas exigen `X-SF-CSRF` e `Idempotency-Key` (la misma clave y el mismo contenido devuelven la respuesta original con
`replayed: true`; otro contenido → `409 IDEMPOTENCY_CONFLICT`). `roles` no tiene columna de versión: la versión es una huella
SHA-256 (16 hex) de nombre, descripción y códigos del rol, y la fila se bloquea (`FOR UPDATE`) durante la operación.

| Caso | Respuesta |
|---|---|
| Sin sesión / no Master Admin / sin CSRF | `401` / `403 FORBIDDEN` / `403 CSRF_INVALID` |
| No JSON, parámetros en la URL, sin clave, sin versión | `415 JSON_REQUIRED`, `422 INVALID_REQUEST`, `422 IDEMPOTENCY_REQUIRED`, `428 VERSION_REQUIRED` |
| Datos inválidos | `422 INVALID_ROLE` (`field`: name, description, flags, sections, reason, actor_password, confirm_name, body) |
| Tu contraseña incorrecta (5 fallos / 15 min, compartido con Usuarios) | `403 REAUTH_FAILED` / `429 TOO_MANY_ATTEMPTS` |
| Rol inexistente o ya eliminado | `404 NOT_FOUND` |
| Cambió desde que se abrió | `412 STALE_VERSION` |
| Nombre o código ya usados | `409 ROLE_NAME_TAKEN` / `409 ROLE_CODE_TAKEN` |
| Renombrar un rol del sistema / quitar a Master Admin lo indispensable | `422 SYSTEM_ROLE_NAME` / `422 MASTER_ROLE_REQUIRED` |
| Editar sin cambios | `422 NO_CHANGES` |
| Eliminar un rol del sistema / importado / en uso | `409 SYSTEM_ROLE` / `409 ROLE_IMPORTED` / `409 ROLE_IN_USE` (+ `users`) |
| Nombre distinto al eliminar | `422 NAME_CONFIRMATION_MISMATCH` |
| Cuenta SQL sin los 44 permisos | `503 USERADMIN_GRANTS_INCOMPLETE` (no se escribe) |

Un rol eliminado ya no se puede asignar (`422 ROLE_UNKNOWN` al guardar un usuario) y su código queda libre.

Bitácora (módulo `roles`): `roles.create`, `roles.update` (antes/después de nombre y descripción, permisos añadidos y retirados,
usuarios afectados) y `roles.delete` (código, nombre, descripción, permisos retirados), siempre con el motivo y nunca con la
contraseña. La pestaña Bitácora los muestra como «Alta de rol», «Edición de rol» y «Eliminación de rol».

### Permisos SQL: 38 → 44

La cuenta `useradmin` suma **6** permisos (`docker/supply-useradmin/provision.py`, `RoleWriteRepository::ROLE_GRANTS`):

| Privilegio | Tablas / columnas |
|---|---|
| `INSERT` | `roles`, `role_permissions` |
| `DELETE` | `roles`, `role_permissions` |
| `UPDATE` por columna | `roles.name`, `roles.description` (nunca `code`, `is_system`, `legacy_id` ni `organization_id`) |

Total: **44 = 25 de tabla + 19 de columna**. Sin `UPDATE` de tabla, sin `DELETE` en `users`/`people`/`files`/`permissions`, sin
migraciones. El alta de usuarios y BLOQUEAR/ACTIVAR/ELIMINAR siguen funcionando con los 38 mientras no se amplíe la cuenta; solo
el guardado de roles espera los 44 (la tarjeta muestra el aviso y no envía nada).

## Activación en tu PC (requiere tu autorización: amplía permisos de una cuenta SQL)

En **PowerShell** desde `C:\Dev\supply`, con la aplicación en marcha. No cambia contraseñas ni datos: `provision` sobre la
cuenta existente solo **agrega** los 6 permisos que faltan.

1. **Código:** `git pull origin claude/sharp-hawking-rmk7kl`. La API y la herramienta montan el código desde la carpeta del
   proyecto: **no** hace falta reconstruir ni recrear la API.
2. **Variables, overlays y respaldo** (en la **misma ventana** de PowerShell donde harás los pasos 3 y 4: `$compose` solo existe
   en esa ventana; si abres otra, repite este paso). Si `docker` responde `unknown flag: --profile`, es que `$compose` está
   vacío: falta este paso.
   ```powershell
   cd C:\Dev\supply
   $root = 'C:\Dev\supply'
   $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
   $priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
   $files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
              'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml')
   foreach ($o in 'catalogwrite','useradmin','mgmtwrite','quotewrite','servicewrite','powrite','receptionwrite','invoicewrite') {
     if (Test-Path -LiteralPath (Join-Path $priv "secrets\$o-db-password.txt") -PathType Leaf) { $files += "compose.supply-$o.yml" }
   }
   $compose = @('compose','-p','supply','--project-directory',$root)
   foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
   & docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
   $backup = Join-Path $priv ("backups\antes-roles-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
   & docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-roles.sql supplyflow_dev'
   & docker.exe cp supply-db-1:/tmp/antes-roles.sql $backup
   & docker.exe @compose exec -T db rm -f /tmp/antes-roles.sql
   Get-Item $backup | Select-Object Name, Length
   ```
   El respaldo debe pesar varios MB; si es 0 o hay error, **detenerse**.
3. **Comprobar sin cambiar nada:** debe responder `"error_code": "PRIVILEGES_INCOMPLETE"` (la cuenta tiene los 38). Si dice
   `SQL_CREDENTIAL_MISMATCH` o `UNEXPECTED_*`, **detenerse**.
   ```powershell
   & docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools verify
   ```
4. **Ampliar los permisos (UNA vez):** ambos deben responder `"result": "PASS"`, `"grants": 25`, `"column_grants": 19` y
   `"account_status": "EXISTING_VERIFIED"`.
   ```powershell
   & docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools provision
   & docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools verify
   ```
5. **Comprobar:** con tu sesión de Master Admin abre `http://localhost:8080/api/v1/roles/write-status`: `"enabled":true`,
   `"code":"OK"`, `"expected_grants":44`. Recarga Usuarios y roles con **Ctrl+F5**.

Si todavía no habías ampliado la cuenta a 38 (alta de usuarios), este mismo `provision` concede los 26 que falten de una vez
(antes de 38: ver también los pasos de `ALTA_USUARIOS.md`).

## Uso

1. Usuarios y roles → **Roles y permisos**. Para uno nuevo, «+ Nuevo rol»; para cambiar uno, «EDITAR» en su tarjeta.
2. Escribe el nombre (se muestra el código que se asignará), la descripción, las casillas y las secciones; **Guardar rol**.
3. Se abre «Confirmar el alta / la actualización del rol»: escribe el **motivo** y **tu contraseña** → «Confirmar y guardar rol».
   Tras un alta el formulario queda limpio y bloqueado; tras una edición sigue en modo edición con lo guardado.
4. Para eliminar: «ELIMINAR» en la tarjeta. Si el rol es del sistema, importado o tiene usuarios, el diálogo lo explica y no
   ofrece el botón (reasigna primero a esos usuarios desde la tarjeta Usuarios). Si procede, escribe el nombre exacto, el motivo
   y tu contraseña → «Sí, eliminar».

## Pruebas (sandbox sintético, 78 tablas)

| Prueba | Resultado |
|---|---|
| `tests/role_write_http_check.py` (HTTP, **escribe** roles `qa_roles_*`): write-status 44; GET con versión/configuración; 401/403/CSRF/415/422/428/404; reautenticación; validación; alta con código derivado (acentos y ñ); idempotencia y conflicto; nombre/código duplicados; edición (412, sin cambios, renombre, código fijo); Master Admin (nombre fijo y lo indispensable); eliminar en uso (409) → sin usuarios (200), nombre exacto, sistema; eliminado: 404, no asignable, código libre; bitácora sin contraseñas | 58/58 |
| Comprobación directa en el sandbox: rol con `legacy_id` → `409 ROLE_IMPORTED`; un código ajeno (`customer_quote.prepare`) en `role_permissions` se conserva al editar | PASS |
| `tests/frontend/role_write_ui_e2e.cjs` (navegador, **escribe**): confirmación antes de enviar, 403 sin perder el panel y con la misma clave, alta (201) con formulario bloqueado y «4 registradas», edición precargada desde MariaDB con If-Match, 412 por un cambio en otra sesión, 409 del servidor al eliminar un rol asignado después de abrir la pantalla, eliminación (200), bitácora en pantalla, solo escrituras de roles | 18/18 |
| `tests/useradmin_contract_check.py` (PHP ↔ `provision.py`: 18 + 20 + 6 = 44; roles solo nombre/descripción por columna; 19 secciones iguales a la pantalla) | 20/20 |
| `tests/frontend/role_form.test.mjs` y demás unidades | 507/507 |
| Regresión: usuarios HTTP 65/65, matriz HTTP 42/42, acceso HTTP 34/34, bitácora HTTP 24/24, Contratista HTTP 20/20; UI solo lectura 60/60, alta 31/31, matriz 19/19, acceso 18/18; mapa de conexión sin problemas; `vite build` | PASS |

## Limitaciones

- Desde el 11 dic 2026 la configuración de los roles **se aplica** en todos los módulos (`docs/usuarios/PERMISOS_POR_ROL.md`);
  «administrar usuarios y roles» se registra, pero esas operaciones siguen siendo de Administrador / Master Admin.
- Eliminar un rol es definitivo en `roles`/`role_permissions` (no hay columna de archivo ni se autorizó migración); queda la
  bitácora. Los roles del sistema, importados o con usuarios no se eliminan.
- El código de un rol no se cambia (se deriva del nombre solo al crearlo).
- Un rol no lleva permisos por documento (Cotización / OC): esos se asignan por usuario en la tarjeta Usuarios, como en el diseño.
