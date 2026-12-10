# Contratista · Alta de empresas contratistas (C1, 3 dic 2026)

Petición del usuario: agregar `createCompany` en `api.js`, quitar el aviso amarillo que impedía «Guardar contratista» sin EDITAR,
agregar la ruta `POST` de `contractors` e implementar `create()` en el controlador con las reglas de `ContractorInput.php`,
generando id, public_id y versión 1, y respondiendo **201**.

**Decisión del usuario sobre dónde guardar («Tabla propia»):** la petición original era insertar en `organizations`, pero esa tabla
es la **raíz de todo el sistema**: cada fila es una organización con sus propios usuarios y datos (68 tablas llevan
`organization_id` y 18 llaves foráneas apuntan a ella), y todas las lecturas se limitan a la organización de la sesión. Una
empresa insertada ahí habría sido una organización vacía, invisible en la matriz e inutilizable. Por eso las empresas
registradas viven en una tabla nueva **`contractor_companies`**, dentro de la organización de la sesión. La empresa de la sesión
sigue siendo su fila de `organizations` y se edita igual que antes (`docs/contratista/DATOS_EMPRESA.md`).

## Qué hace

| Acción | Endpoint | Resultado |
|---|---|---|
| «Guardar contratista» **sin** EDITAR | `POST /api/v1/contractors` (`ContractorWriteController::create`) | **201** `{id, version: 1, legal_name, status: 'active', replayed: false}`; el reintento con la misma `Idempotency-Key` responde 200 sin duplicar |
| EDITAR una empresa registrada + «Guardar contratista» | `PUT /api/v1/contractors/{id}` con `If-Match: "row_version"` | 200 con la versión siguiente; versión vencida → 412 |
| Matriz de contratistas | `GET /api/v1/contractors` | La empresa de la sesión (primera, activa) **y** las registradas (`kind: 'company'`, no activas). `companies_enabled` indica si C1 está aplicada |
| Logotipo / Personal | `GET /contractors/{id}/logo`, `/personnel` | Logotipo privado de la empresa registrada; personal: lista vacía (aún no hay personal propio por empresa) |

- **Reglas:** exactamente las de `ContractorInput.php` (razón social obligatoria hasta 255; RFC, teléfono, correo y domicilio con sus
  formatos; logotipo PNG/JPEG/WebP hasta 400 KB; cualquier otro campo, incluido `status`, → 422). No se agregaron reglas propias
  (el original tampoco bloqueaba duplicados). Las empresas nuevas quedan **activas**.
- **Seguridad:** Master Admin, `X-SF-CSRF`, JSON, `Idempotency-Key`, transacción, bitácora (`audit_events`, módulo `catalogs`,
  `contractor.create` / `contractor.update`). Cuenta **catalogwrite** (la misma que ya editaba la empresa de la sesión).
- **Interfaz:** `src/views/contractors/api.js` → `createCompany` (POST con `X-SF-CSRF` e `Idempotency-Key`); `src/views/Contractors.jsx`
  ya no muestra el aviso amarillo: sin EDITAR registra la empresa, valida con las mismas reglas antes de enviar y, si la respuesta se
  pierde, «Guardar contratista» repite la misma operación con la misma clave. El selector de estatus queda deshabilitado (las nuevas se
  registran activas).
- **Sigue pendiente:** cambiar el estatus, activar otra empresa para documentos y eliminar empresas.
- **Personal de cada empresa (10 dic 2026, migración U1):** se asigna en Usuarios y roles → ficha del usuario («Empresa /
  contratista»); «Personal / contactos» de cada empresa lista a esas personas. Con la migración U2 la organización de la sesión
  (GRUPO GEREZ) también es una opción propia y su «Personal / contactos» lista solo a las personas asignadas a ella:
  `docs/usuarios/EMPRESA_CONTRATISTA.md`.

## Migración C1 (una sola vez, con respaldo y tu autorización)

`migrations/manual/C1_contractor_companies.sql`: **1 tabla nueva** (`contractor_companies`: id, organization_id, public_id, razón
social, RFC, teléfono, correo, domicilio, logotipo, estatus, `row_version`, fechas y usuario), **4 llaves foráneas** (organización,
logotipo, quién creó/editó) y **2 CHECK** (estatus, versión ≥ 1). No modifica tablas ni datos existentes.

Se aplica con la herramienta `docker/supply-c1/c1.py` (overlay `compose.supply-c1.yml`, perfil `c1-tools`, sin red):

- `inspect` — solo lectura: `C1_PENDING` (77 tablas) o `C1_APPLIED` (78).
- `apply` — exige **77 tablas** y que la tabla no exista; verifica el SHA-256 del archivo, ejecuta el DDL y comprueba columnas,
  llaves y CHECK. Si ya está aplicada responde `ALREADY_APPLIED` **sin tocar nada** (no se puede aplicar dos veces).
- `verify` — solo lectura: exige 78 tablas y la estructura exacta.

**Compatibilidad:** hasta aplicarla todo sigue funcionando con 77 tablas (el alta responde `409 C1_MIGRATION_REQUIRED` con el
mensaje para el administrador). Los aprovisionadores de todas las cuentas aceptan 77 o 78; `accounts.py` (contrato 77/52) acepta
78/260/57 cuando la tabla existe (`CONTRACT_77_52_VERIFIED_WITH_C1`); `restore.sh` y `dump_inspect.py` reconocen un respaldo con C1
(referencia con C1 y 78/260/57). La cuenta catalogwrite recibe **SELECT, INSERT y UPDATE** sobre la tabla nueva solo cuando existe
(35 → 38 permisos; `OPTIONAL_GRANTS`).

## Activación en la PC (requiere tu autorización)

En **PowerShell**, desde `C:\Dev\supply`, con la aplicación en marcha. Primero `git pull origin claude/sharp-hawking-rmk7kl` y **Ctrl+F5**.

**Paso 1 · Variables, overlays y respaldo.** El respaldo debe pesar varios MB; si es 0 o hay error, **detenerse**.

```powershell
cd C:\Dev\supply
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
$files = @('docker-compose.yml','compose.supply-db.yml','compose.supply-dev.yml','compose.supply-auth.yml',
           'compose.supply-reqwrite.yml','compose.supply-recovery.yml','compose.supply-dbadmin.yml','compose.supply-catalogwrite.yml')
foreach ($x in 'useradmin','mgmtwrite','quotewrite','servicewrite') { if (Test-Path -LiteralPath (Join-Path $priv "secrets\$x-db-password.txt")) { $files += "compose.supply-$x.yml" } }
$files += 'compose.supply-c1.yml'
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($f in $files) { $compose += @('-f', (Join-Path $root $f)) }
& docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
$backup = Join-Path $priv ("backups\antes-c1-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-c1.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-c1.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-c1.sql
Get-Item $backup | Select-Object Name, Length
```

**Paso 2 · Revisar sin cambiar nada.** Debe responder `"status": "C1_PENDING"` y `"tables_before": 77`. Con otro resultado, **detenerse**.

```powershell
& docker.exe @compose --profile c1-tools run --rm c1-db-tools inspect
```

**Paso 3 · Aplicar la migración (una sola vez) y verificarla.** `apply` debe responder `"status": "C1_APPLIED"`, `"tables_after": 78`;
`verify`, `"status": "C1_VERIFIED"`.

```powershell
& docker.exe @compose --profile c1-tools run --rm c1-db-tools apply
& docker.exe @compose --profile c1-tools run --rm c1-db-tools verify
```

> **Si `apply` responde `MIGRATION_FILE_CHANGED`** (visto el 3 dic 2026 en Windows): Git con `core.autocrlf=true` entrega el `.sql`
> con saltos de línea CRLF y la primera versión de la herramienta comparaba el SHA-256 sin normalizarlos. Corregido: ahora se
> normalizan a LF antes de comparar (cualquier otro cambio en el archivo sigue bloqueando). No se aplicó nada: la base quedó en 77.
> Actualiza con `git pull` y repite el paso 3.

**Paso 4 · Dar a catalogwrite los 3 permisos de la tabla nueva.** Ambos deben responder `"result": "PASS"`, `"grants": 38` y
`"optional_tables": ["contractor_companies"]`.

```powershell
& docker.exe @compose --profile catalogwrite-tools run --rm catalogwrite-db-tools provision
& docker.exe @compose --profile catalogwrite-tools run --rm catalogwrite-db-tools verify
```

**Paso 5 · Comprobar.** Con tu sesión de Master Admin abre `http://localhost:8080/api/v1/catalogs/write-status`: `"code":"OK"` y
`"expected_grants":38`. En Contratista captura una empresa nueva (sin EDITAR) y presiona «Guardar contratista»: aparece
«Empresa «…» registrada en MariaDB (versión 1)» y la empresa pasa a la Matriz de contratistas. No hace falta reiniciar la API.

## Pruebas (sandbox sintético)

| Prueba | Resultado |
|---|---|
| `tests/contractor_companies_http_check.py` (escribe): 401/403/CSRF/415/422 por campo, 201 versión 1, reintento sin duplicar, 409 de clave, matriz, edición If-Match (versión 2, 412), logotipo, personal vacío, bitácora, sin baja y **sin filas nuevas en `organizations`** | 22/22 |
| `tests/frontend/contractor_companies_ui_e2e.cjs` (escribe): sin aviso amarillo, validación, respuesta perdida + reintento con la misma clave, matriz, EDITAR → PUT versión 2 | 12/12 |
| `tests/contractors_write_http_check.py` (edición de la empresa de la sesión, sin cambios de comportamiento) | 31/31 |
| Herramienta C1: `inspect` → `C1_PENDING`; `apply` 77 → 78; `verify`; segundo `apply` → `ALREADY_APPLIED` | PASS |
| Con 77 tablas (antes de C1): matriz normal, catalogwrite 35/35, alta → `409 C1_MIGRATION_REQUIRED` sin guardar | PASS |
| `accounts.py verify` con 77 y con 78 (`…_WITH_C1`); provisioners de las 5 cuentas con 78; `restore.sh` de un respaldo con C1 (78/260/57) en una base desechable; `dump_inspect.py` con C1 (78) y con tu respaldo original (77) | PASS |
| Contratos: catalogwrite 6/6 (incluye permisos opcionales), INT03 14/14 | PASS |
