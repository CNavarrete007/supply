# Usuarios y roles · Alta y actualización de usuarios en MariaDB (9 dic 2026)

## Para qué

Autorización del usuario (9 dic 2026): «Vamos con la clase de "Usuarios y roles" habilitando la autorización con un endpoint de
escritura para credenciales, rol, permisos y fotografía, para que guarde el registro en la BD».

Antes, **Guardar usuario** validaba el formulario y terminaba en «Registro no habilitado… no se guardó». Ahora la tarjeta
**Usuarios** guarda en MariaDB el alta de una persona nueva y la actualización de una registrada: ficha, credencial, rol,
permisos por documento, funciones operativas declaradas y fotografía. Todo pasa por el servidor con sesión de Master Admin,
CSRF, idempotencia, versión y bitácora.

**Guardado directo (10 dic 2026).** Autorización del usuario: «Sigue apareciendo el modulo de "paso final" ese paso es
innecesario, ya que no deja guardar ni dar de alta al usuario». Desde entonces **«Guardar usuario» guarda con un solo clic**:
ya no aparece el panel «Paso final · Confirmar el alta / la actualización» ni se piden el motivo ni la contraseña del
administrador para el alta o la actualización. La bitácora registra un motivo automático («Alta / Actualización desde la ficha
de Usuarios y roles (guardado directo, sin motivo escrito)») con el antes/después de cada campo. El servidor sigue exigiendo la
sesión de Master Admin, CSRF, `Idempotency-Key` e If-Match; si un cliente envía de todos modos la contraseña del administrador,
se verifica igual (`403 REAUTH_FAILED` / `429 TOO_MANY_ATTEMPTS`). Siguen pidiendo motivo y contraseña **BLOQUEAR / ACTIVAR /
ELIMINAR** de la matriz (`docs/usuarios/BLOQUEAR_ACTIVAR_ELIMINAR.md`) y guardar, editar o eliminar roles
(`docs/usuarios/ROLES.md`).

## Qué se habilitó

- **Alta** (`modo nueva captura`): nombre, usuario/correo (único en todo el sistema), puesto, teléfono, rol (catálogo real),
  estatus, «Permitir acceso al sistema», contraseña, funciones operativas, permisos por documento y fotografía.
  Tras guardar, el formulario queda limpio y **bloqueado** hasta pulsar «Limpiar» o elegir un usuario (como el diseño).
- **Actualización** (`modo actualización`, al elegir un usuario o con EDITAR en la matriz): solo se envía y guarda lo que
  cambió. Con **If-Match** (versión del usuario): si otra persona lo cambió antes, responde `412 STALE_VERSION` y no guarda.
- **Contraseña definitiva (11 dic 2026).** Autorizaciones del usuario: «visualizo que solo guarda una contraseña temporal, en
  la cual no se guarda permanentemente ni para iniciar sesión» y, después, «que el usuario entre ya con la contraseña
  definitiva, sin usar una temporalmente». La contraseña que escribe el Master Admin en la ficha es **siempre la definitiva**:
  se guarda con Argon2id como credencial validada (`local_validated`), **sin vencimiento**, y la persona **inicia sesión con
  ella de inmediato**, sin pantalla de «Elige tu nueva contraseña».
  - **Sin restricciones de complejidad (11 dic 2026).** Autorización del usuario: «quítale las restricciones al crear una
    contraseña». Ya no hay mínimo de caracteres, no se exigen letras y números, no se limita la repetición y puede contener el
    usuario o ser igual al correo; aplica igual a la ficha y al cambio de contraseña del inicio de sesión
    (`UserAccessInput::passwordProblem`, espejo en `accessModel.mjs` y `userForm.mjs`). Solo quedan los límites técnicos: no
    vacía cuando se habilita el acceso, **como máximo 128 bytes** y **sin caracteres de control** (invisibles; no se pueden
    escribir en el campo), y al cambiarla, distinta de la actual. Fuera de eso: `422 INVALID_USER` (campo `password`) en la
    ficha o `422 WEAK_PASSWORD` en el cambio. `write-status` informa `password_min: 1`, `password_max_bytes: 128` y
    `password_rules: "none"`.
  - Con contraseñas cortas o simples la cuenta es más fácil de adivinar; siguen activos el límite de intentos del inicio de
    sesión (`429 TOO_MANY_ATTEMPTS`), Argon2id y la publicación solo en `127.0.0.1`. Para los Master Admin conviene usar una
    contraseña larga.
  - La ficha ya no ofrece «Tipo de contraseña». El campo `password_mode` es opcional y solo acepta `"permanent"` (ausente =
    definitiva); `"temporary"` responde `422 INVALID_USER` (campo `password_mode`) con «La contraseña temporal ya no se
    registra…» y no guarda nada.
  - Personas que ya tenían una temporal pendiente (`reset_required`, de antes de este cambio o del endpoint de acceso del
    25 nov): al entrar siguen viendo «Elige tu nueva contraseña» hasta que la cambian, **o** el Master Admin las elige en la
    ficha, escribe una contraseña nueva y guarda: desde ese momento entran con ella. La ficha lo indica junto al campo.
  - La persona puede cambiarla cuando quiera con «¿Cambiar contraseña?» en el inicio de sesión.

  En actualización, la contraseña vacía conserva la actual. Cambiar la contraseña cierra las sesiones abiertas de la persona.
  La bitácora registra el tipo (`credential_mode: "permanent"` en el alta; `permanent_credential` en la actualización), nunca
  la contraseña. Quien registra la definitiva la conoce: entrégala por un canal seguro.
- **Rol.** Si el rol elegido no es uno de los actuales, sustituye todos los roles del usuario (`user_roles`).
- **Permisos por documento** (6: elaborar / revisar / autorizar cotización; preparar / revisar / autorizar OC) y **funciones
  declaradas** (`function.buyer`, `function.preparer`, `function.authorizer`). Se guardan como **excepciones del usuario frente a
  su rol** en `user_permissions` (allow si se marca y el rol no lo da; deny si se desmarca y el rol sí lo da). Solo se
  insertan o borran las filas que cambian. Las funciones **observadas** en documentos (OC/RFQ) no se quitan desde aquí.
  El catálogo global `permissions` solo admite esos 9 códigos fijos.
- **Fotografía** PNG, JPEG o WebP (verificada por contenido, 16–8000 px), máximo 2 MB. Se guarda en el almacenamiento
  privado de la API (volumen `supplyflow_api_writable`, `supplyflow_users/photos/<org>/<sha256>`) con su huella SHA-256 en
  `files` (`storage_backend='supplyflow_user_photo_v1'`). Se muestra en la **matriz** y, para la persona que inició sesión,
  en la **barra lateral** debajo del logotipo. «Eliminar fotografía» la desvincula (`people.photo_file_id = NULL`); el archivo se
  conserva para el historial. La imagen solo la ve un Master Admin o la propia persona, sin caché (`no-store`) y con
  `Content-Security-Policy: sandbox`.
- **Estatus y acceso.** Activo / Inactivo / Bloqueado y «Permitir acceso al sistema». Inactivo marca a la persona como
  inactiva en `people`. Al cambiar correo, rol, contraseña, quitar el acceso o pasar a un estatus distinto de activo, se
  **cierran sus sesiones abiertas**.
- **Bitácora** (módulo «Usuarios»): `users.create` y `users.update` con el motivo (el automático del guardado directo, o el
  que envíe un cliente) y el antes/después de cada campo cambiado. Nunca contraseñas, hashes ni huellas.

**Protecciones del servidor** (no dependen de la pantalla):

| Regla | Respuesta |
|---|---|
| Solo Master Admin (sesión del servidor) | `401 NOT_AUTHENTICATED` / `403 FORBIDDEN` |
| CSRF, multipart, `Idempotency-Key`, sin parámetros en la URL | `403 CSRF_INVALID`, `415 MULTIPART_REQUIRED`, `422 IDEMPOTENCY_REQUIRED`, `422 INVALID_REQUEST` |
| Contraseña del administrador y motivo: **opcionales** desde el guardado directo (sin motivo, uno automático en la bitácora); si se envía la contraseña se verifica; motivo enviado de 10–500 | `403 REAUTH_FAILED`; 5 fallos → `429 TOO_MANY_ATTEMPTS` 15 min; `422 INVALID_USER (reason)` |
| Datos inválidos (con el campo) | `422 INVALID_USER` (`field`: name, email, position, phone, role, password, reason…) |
| Correo ya usado (cualquier organización) / rol inexistente | `409 EMAIL_TAKEN` / `422 ROLE_UNKNOWN` |
| Acceso sin contraseña cuando no hay credencial / contraseña sin acceso | `422 PASSWORD_REQUIRED` / `422 PASSWORD_NOT_ALLOWED` |
| Nuevo Master Admin con acceso sin confirmar que es **otra persona** | `422 DISTINCT_PERSON_REQUIRED` |
| Sobre la propia cuenta solo nombre, puesto, teléfono y fotografía | `409 SELF_NOT_ALLOWED` |
| Dejar sin ningún Master Admin activo con acceso (defensa adicional: quien guarda ya es uno) | `409 LAST_ADMIN` |
| Versión vencida / sin If-Match / sin cambios | `412 STALE_VERSION` / `428 VERSION_REQUIRED` / `409 NO_CHANGES` |
| Mismo `Idempotency-Key` con otro contenido / en curso | `409 IDEMPOTENCY_CONFLICT` / `409 IDEMPOTENCY_IN_PROGRESS` |
| Fotografía grande / tipo no admitido / ya usada en otro módulo | `413 PHOTO_TOO_LARGE` / `422 INVALID_USER (photo)` / `409 PHOTO_IN_OTHER_MODULE` |
| Cuenta SQL sin los 38 permisos / almacenamiento no escribible | `503 USER_WRITE_UNAVAILABLE` (`USERADMIN_GRANTS_INCOMPLETE`) / `503 USER_PHOTO_STORAGE_UNAVAILABLE` |

Un reintento con la misma `Idempotency-Key` y el mismo contenido devuelve la respuesta original (`replayed: true`) sin
volver a escribir. La contraseña nunca forma parte de la huella guardada en `idempotency_keys` (solo un SHA-256 con la llave).

**Qué NO hace:**
- No elimina usuarios desde la ficha. **Desde el 10 dic 2026** BLOQUEAR, ACTIVAR y ELIMINAR (lógico, sin historial) se guardan
  desde la matriz: `docs/usuarios/BLOQUEAR_ACTIVAR_ELIMINAR.md`.
- No guarda roles desde la ficha. **Desde el 10 dic 2026** la tarjeta «Roles y permisos» guarda, edita y elimina roles
  (`docs/usuarios/ROLES.md`; la cuenta `useradmin` pasa a 44 permisos).
- **Los módulos todavía no evalúan los permisos por documento ni las funciones declaradas** (`permissions_enforced: false`):
  quedan registrados. **Desde el 11 dic 2026 sí se aplica el ROL** (`role_sections_enforced: true`): la persona ve las secciones de
  su rol y guarda en ellas si el rol tiene «Puede editar registros» (`docs/usuarios/PERMISOS_POR_ROL.md`).
- La empresa / contratista se guarda **desde el 10 dic 2026** con la migración U1 (campo `company`; sin U1 el select queda en
  «Sin empresa específica / uso general»): `docs/usuarios/EMPRESA_CONTRATISTA.md`; la cuenta `useradmin` pasa a 46 permisos.
- No sirve las fotografías importadas del Apps Script (solo las guardadas en SupplyFlow).
- No envía correos: la contraseña definitiva se entrega en persona o por un canal seguro.

## Servidor

| Método | Ruta | Detalle |
|---|---|---|
| `GET` | `/api/v1/users/write-status` | `enabled`, `code` (`OK`, `USERADMIN_GRANTS_INCOMPLETE`, `USER_PHOTO_STORAGE_UNAVAILABLE`, …), `expected_grants: 38`, `missing_grants`, límites de contraseña y fotografía, `managed_permissions`, `permissions_enforced: false` |
| `POST` | `/api/v1/users` | Alta. `multipart/form-data`: `payload` (JSON) y `photo` opcional; CSRF (`X-SF-CSRF`) e `Idempotency-Key`. `201` (o `200` si es reintento) |
| `POST` | `/api/v1/users/{id}` | Actualización. Igual, más `If-Match: "<versión>"` |
| `GET` | `/api/v1/users/{id}/photo?v=<versión>` | Fotografía privada (Master Admin o la propia persona); verifica la huella SHA-256 antes de entregarla |

`payload`: `name`, `email`, `position`, `phone`, `role`, `status` (`active|inactive|blocked`), `access` (bool), `password`,
`functions` `{buyer, preparer, authorizer}`, `perms` (los 6 códigos, bool), `remove_photo` (bool), `actor_password`, `reason`,
`distinct_person` (bool). Máximo 16 KB; cualquier otra llave → `422`.

Lo atienden `UserWriteController` (trait `UserAdminGuard`, compartido con `UserAccessController`) → `UserWriteInput`
(validación) y `UserWriteRepository` (una transacción por guardado). `/users` y `/auth/me` agregan `photo`, `version` y
`credential_set` (si hay contraseña guardada, sin exponerla).

**Cuenta SQL `supplyflow_useradmin_local`** (la misma del 25 nov; overlay `compose.supply-useradmin.yml`). Pasa de 18 a
**38 permisos: 21 de tabla y 17 de columna**. Ampliación (+20):

| Privilegio | Tablas o columnas |
|---|---|
| `SELECT` | `files`, `permissions`, `role_permissions`, `user_permissions` |
| `INSERT` | `files`, `people`, `permissions`, `user_permissions`, `users` |
| `DELETE` | `user_permissions` |
| `UPDATE` (columna) | `users`: `login_email`, `normalized_login_email`, `status_code` |
| `UPDATE` (columna) | `people`: `display_name`, `position_title`, `email`, `phone`, `active`, `photo_file_id`, `updated_at` |

Sin `DELETE` en `users`, `people` ni `files`; sin privilegios globales; **sin migraciones** (mismas 77/78 tablas). La gestión de
acceso del 25 nov (`/users/access-status`, `/users/{id}/access`) sigue funcionando con los 18 originales; el alta y la
actualización exigen los 38 y, mientras falten, la pantalla muestra el aviso «guardado de usuarios no habilitado» y no envía nada.
Las demás cuentas (77/52, catalogwrite, mgmtwrite, quotewrite, servicewrite, powrite, receptionwrite, invoicewrite) **no cambian**.

## Activación en la PC (requiere tu autorización: amplía permisos de una cuenta SQL)

En **PowerShell** desde `C:\Dev\supply`, con la aplicación en marcha. No cambia contraseñas: `provision` sobre la cuenta
existente solo **agrega** los 20 permisos que faltan.

**Paso 1 · Código.** `git pull origin claude/sharp-hawking-rmk7kl`. La API monta `backend/app` desde la carpeta del proyecto,
así que **no** hace falta reconstruir ni recrear la API (sus variables no cambian).

**Paso 2 · Variables, overlays y respaldo.** Los mismos del arranque de `CLAUDE.md` (incluye `compose.supply-useradmin.yml`
porque su secreto ya existe):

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
$backup = Join-Path $priv ("backups\antes-alta-usuarios-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-alta-usuarios.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-alta-usuarios.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-alta-usuarios.sql
Get-Item $backup | Select-Object Name, Length
```

El respaldo debe pesar varios MB. Si es 0 o hay error, **detenerse**.

**Paso 3 · Comprobar sin cambiar nada.** Debe responder `"error_code": "PRIVILEGES_INCOMPLETE"` (la cuenta tiene los 18
anteriores). Si dice `SQL_ACCOUNT_MISSING`, primero hay que seguir `SEGUNDO_MASTER_ADMIN.md`; si dice
`SQL_CREDENTIAL_MISMATCH` o `UNEXPECTED_*`, **detenerse**.

```powershell
& docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools verify
```

**Paso 4 · Ampliar los permisos (UNA vez).** Ambos deben responder `"result": "PASS"`, `"grants": 21`, `"column_grants": 17`
y `"account_status": "EXISTING_VERIFIED"`. Con el código del 10 dic 2026 en adelante la respuesta es `"grants": 25`,
`"column_grants": 19` (contrato de 44 con el guardado de roles: `docs/usuarios/ROLES.md`).

```powershell
& docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools provision
& docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools verify
```

**Paso 5 · Comprobar.** Con tu sesión de Master Admin abre `http://localhost:8080/api/v1/users/write-status`: debe decir
`"enabled":true`, `"code":"OK"`, `"expected_grants":38` y `"storage_writable":true`. Recarga Usuarios y roles con **Ctrl+F5**:
el aviso desaparece y «Guardar usuario» guarda directamente.

Si `write-status` dice `USER_PHOTO_STORAGE_UNAVAILABLE`, el volumen `supplyflow_api_writable` no admite escritura: avisar
antes de tocar nada (no borrar ni recrear el volumen).

## Uso

1. Usuarios y roles → **Usuarios**. Para una persona nueva deja «— Nueva captura —»; para actualizar, elige a la persona (o
   EDITAR en la matriz).
2. Captura los datos. Con «Permitir acceso al sistema», escribe la contraseña **definitiva** con la que entrará la persona
   (sin requisitos de longitud ni de caracteres, hasta 128). No hay contraseña temporal ni cambio obligatorio.
3. Si el usuario será **Master Admin con acceso**, marca en la ficha «Confirmo que esta persona es distinta de mí» (un nuevo
   Master Admin debe ser otra persona; sin la casilla no se envía nada y el aviso aparece junto a ella).
4. **Guardar usuario.** Guarda directamente en MariaDB (el botón muestra «Guardando…»); no hay panel de confirmación ni se
   pide motivo o contraseña. Debajo del formulario aparece el mensaje verde con el resultado: con una definitiva, «Contraseña
   definitiva registrada: la persona ya puede iniciar sesión con ella»; en una actualización,
   además, la versión y los campos guardados (p. ej. «…: puesto.»). Si algo falta o el servidor no lo acepta, el mensaje dice
   por qué y no se guarda. Entrega la contraseña por un canal seguro. Tras un **alta** el formulario queda limpio y bloqueado: pulsa **Limpiar** para capturar a la siguiente persona.
   Tras una **actualización** la ficha conserva lo guardado y sigue en modo actualización.

## Pruebas (sandbox sintético, 78 tablas)

| Prueba | Tipo | Resultado |
|---|---|---|
| `tests/user_write_http_check.py` | HTTP, **escribe** (`SF_SYNTHETIC_WRITES=1`, usuarios `*.invalid`): 401/403/CSRF/413/415/422/428/404, reautenticación, alta sin y con acceso, foto (PNG y WebP; tamaño, dimensiones, tipo falso; privada con la misma huella), permisos y funciones, rol, correo duplicado, versión, sin cambios, idempotencia (reintento y conflicto), propia cuenta, persona distinta, sesiones cerradas, bloqueo e inactivación, login con temporal → cambio → acceso, bitácora sin secretos | 65/65 (dos corridas) |
| Ampliación 18 → 38 (manual en el sandbox) | Cuenta con solo los 18 permisos: `write-status` = `USERADMIN_GRANTS_INCOMPLETE` y el alta responde 503 sin escribir; `verify` = `PRIVILEGES_INCOMPLETE`; `provision` → PASS 21/17 | PASS |
| Revisión SQL directa (sandbox) | `audit_events`, `idempotency_keys` y `users` sin contraseñas en claro ni la del administrador | 0 secretos |
| `tests/frontend/user_write_ui_e2e.cjs` | Navegador, **escribe**: alta con foto y temporal, panel de confirmación, contraseña incorrecta (403, misma llave al reintentar), formulario bloqueado, foto en matriz, login con temporal → 409, actualización con If-Match, «No hay cambios», foto propia en la barra lateral y su retiro, baja lógica, bitácora | 31/31 (dos corridas) |
| `tests/frontend/users_roles_ui_e2e.cjs` | Navegador, solo lectura (indicadores con funciones observadas **y declaradas**) | 59/59 |
| `tests/user_access_http_check.py` · `tests/frontend/user_access_ui_e2e.cjs` | Gestión de acceso del 25 nov (regresión). Desde el 10 dic 2026 la prueba de pantalla hace el segundo Master Admin con esta ficha (el panel «Acceso y rol Master Admin» se retiró) | 34/34 · 14/14 |
| `tests/users_audit_http_check.py` | Contrato de lectura `/users`, `/roles`, bitácora (sin llaves sensibles) | 24/24 |
| `tests/useradmin_contract_check.py` | Contrato PHP ↔ `provision.py` (18 base + 20 escritura = 38) | 15/15 |
| `tests/class_connection_audit.py` | Mapa de clases: `UserWriteRepository` → cuenta `useradmin` dentro de su contrato | 0 problemas |
| `node --test tests/frontend/*.test.mjs` | Unidades (incluye `user_form.test.mjs` 15) | 499/499 |
| **Guardado directo (10 dic 2026)** · `tests/user_write_http_check.py` | Además de lo anterior: alta (201) y actualización (200) **sin** contraseña del administrador ni motivo, bitácora con los dos motivos automáticos, nuevo Master Admin sin la casilla de persona distinta → `422 DISTINCT_PERSON_REQUIRED`; una contraseña enviada se sigue verificando | 69/69 |
| Guardado directo · `tests/frontend/user_write_ui_e2e.cjs` | Alta con un clic (un solo POST, sin panel, sin `actor_password`/`reason`), «No hay cambios» sin POST, actualización con If-Match y mensaje con los campos guardados, la ficha conserva lo guardado tras actualizar (sin volver un instante a los datos anteriores), bitácora con el motivo automático | 29/29 (tres corridas) |
| Guardado directo · `user_access_ui_e2e.cjs` · `user_company_ui_e2e.cjs` · `users_roles_ui_e2e.cjs` · `user_form.test.mjs` | Casilla «Confirmo que esta persona es distinta de mí» en la ficha para un nuevo Master Admin; empresa / contratista con guardado directo; lectura sin escrituras confirmadas; unidades del formulario | 14/14 · 23/23 · 60/60 · 20/20 |
| Guardado directo · regresión | Roles HTTP 58/58 y UI 18/18, contrato 28/28, matriz HTTP 42/42 y UI 19/19, acceso HTTP 34/34, bitácora 24/24, empresa HTTP 46/46, Contratista HTTP 20/20 y UI 29/29, Gestión HTTP 36/36, alta de empresas 21/21, INT03 16/16, mapa de clases 0 problemas, unidades 512/512, build OK. `contractor_mgmt_ui_e2e.cjs` no corre en este sandbox por falta de una requisición sintética con validación y RFQ (ajeno a este cambio) | PASS |
| **Contraseña definitiva (11 dic 2026)** · `tests/user_write_http_check.py` | Alta con definitiva → `local_validated`, sin vencimiento, y **login 200 de inmediato**; tipo desconocido → `422 (password_mode)`; definitiva sin números o de menos de 12 → `422 WEAK_PASSWORD`; cambio a otra definitiva cierra sesiones (la anterior ya no entra, la nueva sí); cambio a temporal → `reset_required` con vencimiento y login 409; sin el campo, temporal (contrato anterior); bitácora con el tipo y sin contraseñas | 78/78 |
| Contraseña definitiva · `tests/frontend/user_write_ui_e2e.cjs` | «Definitiva» elegida por defecto; aviso local con una débil (sin POST); alta con `password_mode: permanent` y mensaje «ya puede iniciar sesión»; la persona **entra con ella en otro navegador**; cambio a «Temporal» → al entrar pide cambiarla (409) y la definitiva anterior da 401; bitácora sin contraseñas | 34/34 |
| Contraseña definitiva · `users_roles_ui_e2e.cjs` · `user_access_ui_e2e.cjs` · `user_form.test.mjs` | Regla de 12 (definitiva) y de 8 (temporal) en la ficha; el segundo Master Admin con «Temporal» sigue pidiendo «Elige tu nueva contraseña»; unidades de la política y del payload | 62/62 · 14/14 · 22/22 |
| Contraseña definitiva · regresión (con la opción temporal aún disponible) | Roles 58/58 y 18/18, contrato 28/28, matriz 42/42 y 19/19, acceso HTTP 34/34 (la prueba ahora recorre todas las páginas de usuarios), bitácora 24/24, empresa 46/46 y 23/23, Contratista 20/20 y 29/29, Gestión HTTP 36/36, alta de empresas 21/21, INT03 16/16, mapa de clases 0 problemas, unidades 0 fallas, build OK (`contractor_mgmt_ui_e2e.cjs`, igual que antes, sin datos sintéticos) | PASS |
| **Solo definitiva (11 dic 2026)** · `tests/user_write_http_check.py` | `password_mode: "temporary"` → `422 INVALID_USER (password_mode)` con la explicación y sin alta; sin el campo → `local_validated` y login 200; alta con acceso → entra de inmediato y después cambia voluntariamente su contraseña (la anterior da 401); cambio de correo con otra definitiva → entra con el correo nuevo; editar sin contraseña conserva la definitiva; bitácora sin `temporary_credential` ni contraseñas | 79/79 |
| Solo definitiva · `tests/frontend/user_write_ui_e2e.cjs` · `users_roles_ui_e2e.cjs` | Sin «Tipo de contraseña» en la ficha; aviso de la regla de 12 sin enviar; alta con `password_mode: permanent` y login en otro navegador; actualización con otra definitiva → la nueva entra (200) y la anterior no (401); bitácora sin contraseñas | 34/34 · 62/62 |
| Solo definitiva · `tests/frontend/user_access_ui_e2e.cjs` | Segundo Master Admin desde la ficha → `local_validated`; **entra de inmediato** sin «Elige tu nueva contraseña»; cambio voluntario con «¿Cambiar contraseña?» (regla de 12 en el navegador) → entra; ficha vencida → 412; retirar rol y acceso cierra su sesión | 14/14 |
| Solo definitiva · regresión | Roles 58/58 y 18/18, contrato 28/28, matriz 42/42 y 19/19, acceso HTTP 34/34, bitácora 24/24, empresa 46/46 y 23/23, Contratista 20/20 y 29/29, Gestión HTTP 36/36, alta de empresas 21/21, INT03 16/16, mapa de clases 0 problemas, unidades 514/514, build OK (`contractor_mgmt_ui_e2e.cjs`, igual que antes, sin datos sintéticos) | PASS |
| **Sin restricciones (11 dic 2026)** · `tests/user_write_http_check.py` | Alta con una contraseña de **1 carácter** → 201 `local_validated` y login 200; cambio a una de solo letras → entra (la anterior no); igual al correo → entra; la cuenta queda sin acceso al terminar; rechazos solo por > 128 o caracteres de control (`422 INVALID_USER password`) | 81/81 |
| Sin restricciones · `tests/user_access_http_check.py` | Cambio de contraseña: solo se rechazan > 128, caracteres de control, igual a la actual o vacía (`422 WEAK_PASSWORD`); el resto del flujo igual | 34/34 |
| Sin restricciones · `users_roles_ui_e2e.cjs` · `user_write_ui_e2e.cjs` · `user_access_ui_e2e.cjs` · unidades | «corta» sin error en la ficha y el texto «Sin requisitos de longitud ni de caracteres»; alta y cambio a una contraseña de 9 caracteres → entra en otro navegador; cambio voluntario a una de 5 caracteres → entra; «distinta de la actual» en el navegador; unidades de la política (1 carácter, solo letras, igual al correo; > 128 bytes y control rechazados) | 62/62 · 34/34 · 15/15 · 514/514 |

## Limitaciones

- Los permisos por documento y las funciones declaradas **se registran pero no se aplican** en los demás módulos todavía.
- La persona distinta para Master Admin la confirma quien guarda; SupplyFlow no puede comprobarlo (queda en la bitácora).
- Roles: guardar, editar y eliminar se habilitaron el 10 dic 2026 (`docs/usuarios/ROLES.md`), igual que BLOQUEAR / ACTIVAR /
  ELIMINAR de la matriz.
- La fotografía se desvincula, no se borra; no hay recorte ni compresión (se guarda tal cual, ≤ 2 MB).
- Usuarios importados con proveedor externo (`credential_state='external'`) no reciben contraseña local desde aquí
  (`EXTERNAL_IDENTITY`).
