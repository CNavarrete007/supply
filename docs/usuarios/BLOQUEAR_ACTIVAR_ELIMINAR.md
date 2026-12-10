# Usuarios y roles · BLOQUEAR, ACTIVAR y ELIMINAR desde la matriz (10 dic 2026)

## Para qué

Autorización del usuario: «Habilita BLOQUEAR, ACTIVAR y ELIMINAR en la matriz de usuarios».

Antes, los tres botones de la **Matriz de usuarios** validaban y terminaban en «no se aplicó» / «no se eliminó». Ahora guardan
en MariaDB con el mismo control que el alta de usuarios: sesión de Master Admin, CSRF, **tu contraseña** como confirmación,
**motivo** (queda en la bitácora), versión (If-Match) e idempotencia.

## Qué hace cada botón

| Botón | Qué guarda | Reglas |
|---|---|---|
| **BLOQUEAR** (usuario activo) | `users.status_code='blocked'` y **cierra sus sesiones abiertas** | No sobre tu propia cuenta ni sobre el último Master Admin activo. Sus documentos e historial no cambian |
| **ACTIVAR** (bloqueado o inactivo) | `status_code='active'`; si la persona estaba inactiva, `people.active=1` | No cambia el acceso ni la contraseña: si no tenía acceso, se habilita en su ficha (tarjeta Usuarios) |
| **ELIMINAR** | Eliminación **lógica**: `status_code='deleted'`, sin acceso, sin contraseña, sin roles ni excepciones de permisos, persona inactiva, sesiones cerradas y **correo liberado** (`normalized_login_email = 'deleted:<id>'`) | Solo **sin historial**, con el **correo exacto** y nunca tu propia cuenta. No se borra ninguna fila de `users`, `people` ni `files`; la bitácora conserva su alta y su eliminación (nombre, correo, rol) |

Un usuario eliminado desaparece de `/users`, de la matriz, de los contadores, de `/users/functions` y del personal de la
organización (Contratista); no se puede editar, activar, darle acceso ni ver su fotografía (`404`). Su correo puede usarse en un
alta nueva.

**Historial (lo decide el servidor).** Al eliminar, la API revisa con la cuenta de solo lectura **todas** las llaves foráneas que
apuntan al usuario o a su persona (las descubre en `information_schema`, así que incluye tablas futuras), más sus accesos
registrados y si es un registro importado. No cuentan como historial su propia ficha, sus roles, sus excepciones de permisos ni los
eventos de la bitácora **que lo describen** (su alta y sus cambios). Sí cuentan: inicios de sesión, acciones suyas en la bitácora
(incluido cambiar su contraseña), órdenes de compra, RFQ, requisiciones, cotizaciones, firmas, notificaciones, etc. Con historial
responde `409 USER_HAS_HISTORY` con el detalle («órdenes de compra: 2; inicios de sesión: 3») y la indicación de usar BLOQUEAR. La
pantalla ya avisa antes de enviar cuando ve documentos o accesos; el servidor revisa además todo lo demás.

## Servidor

`POST /api/v1/users/{id}/status` (lo atiende `UserWriteController::lifecycle` → `UserWriteRepository::lifecycle`, cuenta
`useradmin`; el historial lo consulta `UserActivityReadRepository::history` con la cuenta API de solo lectura).

- Cuerpo JSON: `{action: "block"|"activate"|"delete", reason (10–500), actor_password, confirm_email}`; `confirm_email` solo se
  admite (y se exige) al eliminar. Otra llave → `422`.
- Cabeceras: `X-SF-CSRF`, `Idempotency-Key` (una por usuario: reutilizarla para otra acción es `409 IDEMPOTENCY_CONFLICT`; la misma
  acción repetida devuelve la respuesta original con `replayed: true`) e `If-Match: "<versión de la matriz>"`.

| Caso | Respuesta |
|---|---|
| Sin sesión / no Master Admin / sin CSRF | `401` / `403 FORBIDDEN` / `403 CSRF_INVALID` |
| No JSON, parámetros en la URL, sin clave, sin versión | `415 JSON_REQUIRED`, `422 INVALID_REQUEST`, `422 IDEMPOTENCY_REQUIRED`, `428 VERSION_REQUIRED` |
| Acción, motivo o correo inválidos | `422 INVALID_USER` (`field`: action, reason, confirm_email) |
| Tu contraseña incorrecta (5 fallos / 15 min, compartido) | `403 REAUTH_FAILED` / `429 TOO_MANY_ATTEMPTS` |
| Usuario inexistente o eliminado | `404 NOT_FOUND` |
| Cambió desde que se abrió la matriz | `412 STALE_VERSION` |
| Tu propia cuenta | `409 SELF_NOT_ALLOWED` |
| Bloquear a un no activo / activar a un activo | `409 INVALID_TRANSITION` |
| Último Master Admin activo (defensa adicional) | `409 LAST_ADMIN` |
| Correo distinto al eliminar | `422 EMAIL_CONFIRMATION_MISMATCH` |
| Con historial | `409 USER_HAS_HISTORY` (+ `history`: fuente, etiqueta y cantidad) |
| No se pudo revisar el historial | `503 USER_HISTORY_UNAVAILABLE` (no se elimina) |

Bitácora: `users.block`, `users.activate`, `users.delete` con motivo, antes/después del estatus y sesiones cerradas; la
eliminación guarda además nombre, correo, puesto, teléfono, rol y permisos retirados. Nunca contraseñas ni hashes.

**Permisos:** los mismos **38** de la cuenta `useradmin` (`docs/usuarios/ALTA_USUARIOS.md`): no hay permisos nuevos, ni
`DELETE` en `users`/`people`/`files`, ni migraciones (`users.status_code` no tiene restricción CHECK).

## Activación en tu PC

1. `git pull origin claude/sharp-hawking-rmk7kl`.
2. Si todavía no lo hiciste, amplía la cuenta `useradmin` a 38 permisos con los pasos 2 a 5 de `docs/usuarios/ALTA_USUARIOS.md`
   (respaldo, `verify`, `provision`, `verify`). Si `http://localhost:8080/api/v1/users/write-status` ya dice `"enabled":true`, no
   hace falta nada más.
3. Recarga Usuarios y roles con **Ctrl+F5**. No hace falta reconstruir ni recrear la API.

## Pruebas (sandbox sintético, 78 tablas)

| Prueba | Resultado |
|---|---|
| `tests/user_lifecycle_http_check.py` (HTTP, **escribe** usuarios `qa.ul.*.invalid`): guardas 401/403/CSRF/415/422/428/412/404, reautenticación, motivo, correo solo al eliminar, propia cuenta, transiciones, bloqueo cierra sesiones y el bloqueado no entra, activar reactiva a la persona, idempotencia y conflicto, ELIMINAR con historial (inicios de sesión; OC de `qa.buyer`) → 409, correo distinto → 422, eliminación sin historial, desaparece de `/users` y `/users/functions`, no se edita/activa/da acceso/foto, correo reutilizable, bitácora sin contraseñas | 42/42 (dos corridas) |
| `tests/frontend/user_lifecycle_ui_e2e.cjs` (navegador, **escribe**): diálogo con motivo y contraseña, 403 sin perder el diálogo y con la misma clave, bloqueo (sesión cerrada), activación, aviso local de historial, **409 del servidor con la lista del historial**, eliminación (desaparece y baja el contador), bitácora en pantalla | 19/19 (dos corridas) |
| `tests/frontend/users_roles_ui_e2e.cjs` (solo lectura) | 59/59 (tres corridas) |
| Regresión: alta HTTP 65/65 y UI 31/31, acceso 34/34 y 18/18, bitácora 24/24, contrato 15/15, Contratista 19/19, auditor de clases 0 problemas, unidades 501/501 | PASS |

## Limitaciones

- La eliminación es lógica: las filas se conservan (con su correo original en `login_email`) para la auditoría; no hay «restaurar
  eliminado» desde la pantalla.
- Guardar, editar o eliminar **roles** se habilitó el 10 dic 2026 (`docs/usuarios/ROLES.md`, cuenta `useradmin` con 44 permisos).
- Los permisos por documento siguen registrados pero no evaluados por los demás módulos.
