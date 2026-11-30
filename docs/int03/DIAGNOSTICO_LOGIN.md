# Diagnóstico · «Autenticación temporalmente no disponible» (30 nov 2026)

El login (`POST /api/v1/auth/login`) responde **503 AUTH_UNAVAILABLE** cuando la API **no puede completar la consulta en
MariaDB** con la cuenta `supplyflow_auth_local`. Una contraseña equivocada no da este mensaje (da «Credenciales
incorrectas o cuenta sin activar»). Causas posibles, en el orden en que el login las usa:

1. La API se arrancó **sin el overlay `compose.supply-auth.yml`** (no recibe `AUTH_DB_USERNAME` ni el secreto). Ya pasó
   en INT03 (punto 13 de `CLAUDE.md`): se recreó `api` omitiendo overlays.
2. El secreto `secrets\auth-db-password.txt` no está o no tiene 64 caracteres hexadecimales.
3. MariaDB (contenedor `db`) detenido, reiniciando o sin red; o la contraseña de la cuenta ya no coincide con el secreto.
4. Falta un permiso de lectura de la cuenta auth o la carpeta `writable/cache` (límite de intentos) no es escribible.

## Diagnóstico (solo lectura, no cambia nada)

En PowerShell, desde `C:\Dev\supply`, después de `git pull origin claude/sharp-hawking-rmk7kl`:

```powershell
docker ps -a --filter "name=supply-" --format "table {{.Names}}\t{{.Status}}"
foreach ($u in 'health','ready') { try { $r = Invoke-WebRequest -UseBasicParsing "http://localhost:8080/api/v1/$u"; "$u $($r.StatusCode)" } catch { "$u $([int]$_.Exception.Response.StatusCode)" } }
Get-Content -Raw docker\supply-auth\diagnose_auth.php | docker exec -i supply-api-1 php
```

El tercer comando ejecuta `docker/supply-auth/diagnose_auth.php` dentro del contenedor `api`: imprime PASS/FAIL por paso y
códigos de error, **nunca** contraseñas, hashes ni datos de usuarios.

## Qué hacer según el resultado

| Resultado | Causa | Corrección |
|---|---|---|
| `supply-db-1` no dice `healthy` (Exited / Restarting / unhealthy) o `ready` ≠ 200 | MariaDB no está disponible | Arrancar con el bloque completo de overlays de `CLAUDE.md` (`up -d db api frontend web`). **Nunca** `down -v`, `volume rm/prune` ni `docker rm`. Si el `db` no arranca, revisar `docker logs supply-db-1 --tail 50` (espacio en disco, WSL) |
| Paso 1 FAIL «se arrancó SIN el overlay» | `api` recreada sin `compose.supply-auth.yml` | Recrear **solo** `api` con todos los overlays: `& docker.exe @compose --profile dev up -d --no-deps --force-recreate api` (con `$compose` del bloque de `CLAUDE.md`) |
| Paso 2 FAIL | Secreto ausente o inválido en `SUPPLYFLOW_LOCAL_PRIVATE_DIR\secrets` | Verificar que `SUPPLYFLOW_LOCAL_PRIVATE_DIR` apunta a `C:\Dev\supply-docker-private` al arrancar. **No** regenerar el secreto: la cuenta SQL dejaría de coincidir |
| Paso 3 errno 1045 | La contraseña de `supplyflow_auth_local` no coincide con el secreto (o la cuenta no existe) | Requiere reconciliar la cuenta con el contrato vigente 77/52 (`docker/supply-int03/accounts.py`, perfil `int03-tools`) **con autorización y respaldo previos**. No usar `auth_tool.py` sobre 77 tablas |
| Paso 3 errno 2002 / 2005 | La API no alcanza el contenedor `db` | Ver fila 1 |
| Paso 6 errno 1142 | Falta un permiso de lectura de la cuenta auth | `accounts.py verify` (solo lectura) para ver la diferencia; corregir con autorización |
| Paso 7 FAIL | `writable/cache` no escribible | Recrear `api` (el volumen `supplyflow_api_writable` conserva los datos) |
