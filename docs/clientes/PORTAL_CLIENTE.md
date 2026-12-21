# Portal del Cliente · clave de acceso y sesión del cliente (16 dic 2026)

## Qué se habilitó

Antes, en la tarjeta 1 de **Clientes** («Registro y actualización»), la sección del portal tenía un selector y un campo de
clave sin efecto: la clave no se generaba, no se guardaba y el cliente no tenía por dónde entrar. El usuario autorizó
habilitarlo con estas decisiones:

- **Clave:** solo la genera el sistema.
- **Vigencia:** sin vencimiento.

Ahora funciona así, de extremo a extremo:

1. **Panel «Portal del cliente»** en la ficha de un cliente registrado. Muestra:
   - estado (habilitado / deshabilitado);
   - si tiene clave vigente y cuándo se generó;
   - último acceso;
   - sesiones abiertas.
2. **Generar y habilitar** (Master Admin):
   - El servidor crea una clave aleatoria de 12 caracteres (`XXXX-XXXX-XXXX`). Usa un alfabeto sin 0/O/1/I/L para que no se
     confundan al dictarla.
   - Solo guarda su huella **Argon2id**.
   - Enciende el portal del cliente.
   - La clave se muestra **una sola vez**, con «Copiar» y «Listo, ocultar». No se guarda en el navegador ni en la respuesta
     idempotente, y nunca vuelve a mostrarse.
3. **Generar nueva clave:**
   - Pide confirmación e indica cuántas sesiones abiertas se cerrarán.
   - Revoca la clave anterior y cierra las sesiones del cliente en el portal.
4. **Deshabilitar portal:**
   - Revoca la clave, cierra las sesiones y apaga el portal.
   - El motivo es opcional y queda en la bitácora.
5. **Acceso del cliente en `http://localhost:8080/portal`:**
   - El cliente escribe su número de cliente y la clave. Se aceptan mayúsculas o minúsculas, con o sin guiones.
   - Ve **solo sus propios datos**, en modo de consulta: requisiciones, cotizaciones y avance.
   - Botón «Cerrar sesión».
   - La vista se adapta a celular y tableta (17 dic 2026): cabecera, métricas, etapas y documentos se acomodan sin desplazamiento
     horizontal.
   - **También desde la pantalla de inicio de sesión del sistema** (`/`, pestaña «Portal del cliente»; 21 dic 2026). Antes esa
     pestaña mostraba un `alert()` antiguo: «El portal de clientes aún no tiene autenticación en esta versión local». Ahora
     «Consultar mi estatus» usa el mismo inicio de sesión real (`POST /api/v1/portal/client/login` con CSRF): con la clave
     correcta, la misma pestaña pasa a `/portal` con la vista del cliente, sin sesión interna del sistema. Un error (clave
     incorrecta, 5 intentos, portal no disponible) se muestra en la pantalla con el mensaje del servidor. La clave se borra del
     campo en cada intento y nunca se guarda en el navegador.
   - **Al «Cerrar sesión», regresa a la pantalla de inicio de sesión del sistema** (21 dic 2026, pedido del usuario): la
     pestaña entra como `/portal?origen=login` (la marca se guarda solo en esa pestaña y la dirección queda `/portal`; también
     vale después de recargar) y, cerrada la sesión del cliente en el servidor, va a `/?acceso=cliente`. Ahí se abre la
     pestaña «Portal del cliente» con el aviso «Cerraste tu sesión del portal» y la dirección queda `/`. La dirección se
     reemplaza, así que «Atrás» no vuelve al portal.
   - **Mientras se va no aparece la tarjeta del portal** (21 dic 2026, pedido del usuario): al cerrar sesión, la pestaña
     muestra solo el fondo oscuro de la pantalla de inicio, sin «Regresando al inicio de sesión…» (el aviso queda solo para
     lectores de pantalla). En `/?acceso=cliente` la comprobación de sesión del sistema tampoco muestra «Comprobando sesión
     segura...». Lo mismo vale para la pestaña abierta desde el módulo interno mientras se cierra.
   - **Al entrar tampoco aparece la tarjeta del portal** (21 dic 2026, pedido del usuario): una pestaña que viene del sistema
     (inicio de sesión o módulo interno), mientras comprueba la sesión del portal —también al recargar—, muestra solo el fondo
     oscuro y después la vista del cliente, sin la tarjeta «Portal de seguimiento del cliente» ni «Comprobando sesión
     segura...». Quien entra directo a `/portal` sí ve la tarjeta mientras se comprueba, porque es su pantalla de acceso.
6. **Pestaña interna «Portal del Cliente»:**
   - Muestra **solo el acceso del cliente**. Los avisos «Dirección para tus clientes» y «Vista previa interna» se quitaron a
     pedido del usuario (17 dic 2026). La dirección `/portal` aparece en Clientes al generar la clave.
   - **Al abrir el módulo no aparece un momento la tarjeta del portal** (21 dic 2026, pedido del usuario): mientras se
     comprueba si hay una sesión del cliente, el módulo deja su espacio vacío («Comprobando sesión segura...» queda solo para
     lectores de pantalla) y después muestra el formulario o «abierto en otra pestaña».
   - **Al ingresar número y clave, el portal se abre en otra pestaña del navegador** (`/portal`) y no dentro del módulo
     (17 dic 2026, pedido del usuario). El módulo muestra «Portal del cliente abierto en otra pestaña» con el cliente, y dos
     botones: **Abrir portal en otra pestaña** y **Cerrar sesión del cliente**.
   - Si el navegador bloquea la pestaña nueva, el módulo lo avisa y el botón la abre.
   - La pestaña que abre el módulo es `/portal?origen=sistema`; al cargar, la marca se guarda solo en esa pestaña
     (`sessionStorage`, sin datos del cliente) y la dirección queda `/portal`.
   - **«Cerrar sesión» en esa pestaña cierra la sesión del cliente en el servidor y la pestaña SE CIERRA** (21 dic 2026,
     pedido del usuario: «al cerrar no me devuelve a la pestaña del sistema, si no abre otra pestaña y se mantiene ahí»). El
     navegador vuelve a la pestaña del sistema que la abrió y el módulo regresa **al instante** al formulario con el aviso
     «Se cerró la sesión del cliente en la pestaña del portal.»: la pestaña del portal avisa a las demás pestañas del mismo
     navegador con `BroadcastChannel` (`sf-portal-session`; solo el tipo de aviso, sin datos del cliente ni de la sesión).
     Vale también para la pestaña abierta con el botón «Abrir portal en otra pestaña». Mientras se cierra solo se ve el fondo
     oscuro.
   - **Respaldo:** si el navegador no deja cerrar la pestaña (p. ej., alguien pegó `/portal?origen=sistema` en una pestaña
     que ya tenía historial), a los 0.4 s va al inicio del sistema (`/`, «Inicio y Dashboard»), como antes. Si el cierre de
     sesión falla (sin conexión), la pestaña no se cierra ni se va y muestra el error.
   - Al volver al módulo también se comprueba si la sesión sigue activa (p. ej., terminó por tiempo). Si ya no lo está,
     regresa al formulario.
   - En la dirección pública `/portal` (el cliente entra directo, sin venir del sistema) la vista del cliente se abre en esa
     misma página y «Cerrar sesión» lo deja en su pantalla de acceso: nunca se le manda al acceso interno del sistema.

Los clientes importados de Excel y los creados en la ficha quedan con el portal **deshabilitado**. La clave se genera solo
desde el panel, nunca en la importación.

## Seguridad

| Control | Implementación |
|---|---|
| Quién genera o deshabilita | Solo Master Admin / Administrador (`ModuleAccess::isMaster`), 401/403. Los demás ven el estado y el aviso «solo Master Admin». |
| Clave | `random_int` sobre un alfabeto de 31 símbolos (≈ 59 bits). Huella `sodium_crypto_pwhash` Argon2id con contexto `sf-portal-v1` y comparación `hash_equals`. Vigencia `9999-12-31` (sin vencimiento). El servidor rechaza una clave escrita: `422 INVALID_PORTAL_REQUEST`, «La clave la genera el sistema». |
| CSRF, idempotencia | `X-SF-CSRF` + `Origin` y `Idempotency-Key` obligatorio. Un reintento devuelve el mismo resultado **sin** la clave (ya se mostró). |
| Concurrencia | Candado por cliente (`GET_LOCK`) y transacción; todo o nada. |
| Sesión del cliente | Cookie `sf_portal` **HttpOnly**, **SameSite=Strict**, ruta `/api/v1/portal/client`, 8 h. Solo permite `portal.read` y `portal.logout`. |
| Intentos fallidos | 5 en 15 min por combinación de número de cliente e IP → `429 TOO_MANY_ATTEMPTS`. El mensaje es genérico (`401 INVALID_CREDENTIALS`): no revela si el número existe. |
| Alcance | Cada consulta del portal se filtra por el cliente de la sesión. Si el cliente se deshabilita, se bloquea, se inactiva o se elimina, la sesión deja de valer (401). |
| Bitácora | `audit_events` módulo `catalogs`: `client.portal.key_issued` (también al regenerar, con claves revocadas y sesiones cerradas) y `client.portal.disabled` (con motivo). Módulo `portal`: `portal.login` y `portal.logout` del cliente, además de su sesión en `auth_sessions`. Ningún registro contiene la clave. |
| Datos | No se borra ninguna fila. Las claves anteriores quedan revocadas (`revoked_at`) como historial. |

Endpoints:
- **Internos (Clientes):**
  - `GET /api/v1/catalogs/clients/{id}/portal`
  - `POST …/portal/key`
  - `POST …/portal/disable`
- **Del cliente:**
  - `POST /api/v1/portal/client/login`
  - `POST …/logout`
  - `GET …/session`
  - `GET …/me`
  - `GET …/logo`
  - `GET …/requisitions/{id}`
  - `GET …/quotes/{id}`

## Cuenta SQL `supplyflow_portal_local` (16 permisos)

Es una cuenta nueva y separada. No toca la API (SELECT), `catalogwrite` ni el contrato 77/52.

| Permiso | Tablas o columnas |
|---|---|
| SELECT (5) | `auth_sessions`, `business_entities`, `clients`, `idempotency_keys`, `portal_access_tokens` |
| INSERT (4) | `audit_events`, `auth_sessions`, `idempotency_keys`, `portal_access_tokens` |
| UPDATE de tabla (1) | `idempotency_keys` |
| UPDATE por columna (6) | `clients.portal_enabled`, `clients.portal_locked`; `portal_access_tokens.revoked_at`, `portal_access_tokens.last_used_at`; `auth_sessions.revoked_at`, `auth_sessions.revocation_reason` |

La cuenta **no tiene DELETE** ni acceso a `users`, `people`, `roles`, `organizations`, `files` ni a tablas comerciales. Lo
que ve el cliente se lee con la cuenta API (solo lectura), igual que la vista previa. No hay migraciones: las tablas ya
existían.

Archivos:
- `docker/supply-portal/provision.py` (`provision | verify`);
- `compose.supply-portal.yml` (overlay aditivo);
- `SupplyFlow-Activate-Portal.ps1`.

Mientras no se active:
- la ficha muestra «El portal del cliente aún no está activado en este equipo»;
- `/portal` responde «no está disponible por el momento»;
- todo lo demás sigue igual.

## Activación en la PC (UNA vez)

Desde `C:\Dev\supply`, con la aplicación en marcha.

**Paso 1 · Revisar (solo lectura; no cambia nada):**

```bash
powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-Portal.ps1
```

**Paso 2 · Activar.** Esto es lo que cambia:

```bash
powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-Portal.ps1 -Phase Apply -Confirmar
```

`Apply -Confirmar`, en orden:
1. Respalda la base: `backups\antes-portal-*.sql` en el directorio privado, con las CHECK.
2. Crea el secreto `secrets\portal-db-password.txt` (64 hex) con la ACL del secreto de la API.
3. Aprovisiona la cuenta (10 permisos de tabla + 6 de columna) y la verifica.
4. Recrea **solo** `api` con todos los overlays existentes más `compose.supply-portal.yml`.
5. Comprueba que `GET /api/v1/portal/client/session` y `GET /api/v1/recovery/catalogs` sin sesión respondan 401.

No repite lo que ya está hecho. Si algo no cuadra, se detiene con `BLOCKED` y explica la causa.

**Pasos manuales equivalentes** (si no se usa el script):
1. Respaldo como en `docs/clientes/ALTA_EDICION_CLIENTES.md` (paso 1).
2. Crear `secrets\portal-db-password.txt` como en el paso 2 de esa guía.
3. Con la lista de overlays del arranque de `CLAUDE.md` más `compose.supply-portal.yml`:

```bash
docker compose -p supply --project-directory C:\Dev\supply <-f de todos los overlays> -f compose.supply-portal.yml --profile portal-tools run --rm portal-db-tools provision
```

```bash
docker compose -p supply --project-directory C:\Dev\supply <-f de todos los overlays> -f compose.supply-portal.yml --profile portal-tools run --rm portal-db-tools verify
```

```bash
docker compose -p supply --project-directory C:\Dev\supply <-f de todos los overlays> -f compose.supply-portal.yml --profile dev up -d --no-deps --force-recreate api
```

Resultado esperado de `provision` y `verify`: `"result": "PASS"`, `"grants": 10`, `"column_grants": 6`.

Desde entonces, el arranque de `CLAUDE.md` y `SupplyFlow-Restore-INT03.ps1 -Phase Start` agregan el overlay solo, porque ya
existe el secreto. También lo hacen `SupplyFlow-Activate-Settings.ps1` y `SupplyFlow-Activate-U2.ps1`.

### Uso

1. Con sesión de Administrador: Clientes → Registro y actualización → elegir un cliente **Activo**.
2. En «Portal del cliente», pulsar **Generar y habilitar**.
3. Copiar la clave y entregarla al cliente por un medio seguro. SupplyFlow no envía correos.
4. El cliente entra en `http://localhost:8080/portal` con su número de cliente y la clave.

### Problemas

| Aviso / código | Causa | Qué hacer |
|---|---|---|
| `PORTAL_NOT_PROVISIONED` | La API arrancó sin el overlay o sin el secreto | Activar (arriba) o arrancar con `compose.supply-portal.yml` |
| `PORTAL_ACCOUNT_REJECTED` | MariaDB rechazó la cuenta (no existe o la contraseña no coincide) | `provision` y `verify`; si `verify` dice `SQL_CREDENTIAL_MISMATCH`, detenerse y consultar |
| `PORTAL_GRANTS_INCOMPLETE` | Faltan permisos | Volver a ejecutar `provision` (solo agrega los que faltan) |
| «El cliente no está activo» | Cliente Inactivo o Bloqueado | Activarlo en su ficha antes de generar la clave |
| `429 TOO_MANY_ATTEMPTS` en `/portal` | 5 intentos fallidos en 15 min | Esperar 15 min o generar una clave nueva |
| El cliente perdió la clave | No se puede recuperar (solo existe su huella) | **Generar nueva clave** |

## Pruebas (sandbox sintético)

| Prueba | Resultado |
|---|---|
| `tests/portal_contract_check.py` (permisos PHP = `provision.py`, columnas usadas, sin DELETE, Argon2id sin vencimiento, overlay, rutas, script y arranque; estático) | 28/28 |
| `tests/client_portal_access_http_check.py` (generar, regenerar, deshabilitar, idempotencia, Master Admin, login correcto e incorrecto, límite de intentos, alcance por cliente, cookies, cierre de sesiones; **solo base desechable**) | 59/59 |
| `tests/client_portal_http_check.py` (endpoints de la vista previa interna, sin botón desde el 17 dic) | 14/14 |
| `tests/frontend/clients_portal_ui_e2e.cjs` (panel, clave mostrada una vez, `/portal`, regenerar cierra la sesión, deshabilitar, pestaña interna que abre el portal en otra pestaña —también con la pestaña bloqueada—, eliminación e importación, móvil, «Cerrar sesión» que cierra la pestaña del portal —también la abierta con el enlace— y regresa el módulo al formulario sin evento «focus», respaldo al inicio del sistema si el navegador no deja cerrarla) | 85/85 |
| `tests/frontend/login_client_portal_ui_e2e.cjs` (pantalla de inicio `/`, pestaña «Portal del cliente»: sin `alert()`, clave incorrecta → 401 con el mensaje en pantalla y la clave borrada, clave correcta → `/portal` en la misma pestaña sin sesión interna, recarga, «Cerrar sesión» regresa a la pantalla de inicio con la pestaña del cliente y el aviso —sin dibujar la tarjeta del portal ni textos de carga en el camino, al entrar, al recargar ni al salir, comprobado con un observador en cada documento—, entrada directa a `/portal` que se queda en su acceso, inglés, celular; **solo base desechable**) | 35/35 |
| `tests/frontend/portal_ui_e2e.cjs` (módulo sin avisos, acceso fallido, acceso correcto que abre la pestaña del cliente y vista del cliente comparada con el servidor: métricas, etapas, documentos, fotografías, firma, inglés, celular; al abrir el módulo no aparece la tarjeta mientras se comprueba la sesión —observador—; «Cerrar sesión» cierra la pestaña y el módulo vuelve al formulario al instante; **solo base desechable**) | 34/34 |

## Corrección incluida: límite de intentos del acceso interno

Al construir el límite de intentos del portal se encontró un error en `AuthController`. La comprobación previa de cada
inicio de sesión **reiniciaba el contador**, así que el bloqueo por intentos fallidos del acceso interno nunca se
activaba. Ahora `attempt($email, null)` solo consulta y el bloqueo funciona. No cambia nada para quien escribe bien su
contraseña.

## Limitaciones (siguen bloqueadas)

- **El portal es solo de consulta.** El cliente no puede firmar, aceptar ni rechazar cotizaciones ni entregas desde el
  portal.
- Las fotografías de recepción se muestran como conteo, no como imagen.
- No hay recuperación de clave ni cambio de clave por el cliente. Solo **Generar nueva clave** desde la ficha.
- Un cliente **eliminado** queda con el portal apagado. Sus claves no se marcan revocadas, porque la cuenta del catálogo no
  tiene ese permiso, pero el acceso y cualquier sesión fallan porque el cliente está archivado y deshabilitado. Si se
  quisiera revocarlas explícitamente, sería un cambio de permisos aparte.
- Sin correos: SupplyFlow no envía la clave. La entrega es responsabilidad del Administrador.
- Entorno local de desarrollo; no es una aprobación productiva.
