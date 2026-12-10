# Usuarios y roles · «Empresa / contratista» de cada persona (migración U1, 10 dic 2026)

## Para qué

Petición del usuario: en la ficha de usuario, «Empresa / contratista» solo ofrecía «uso general» porque «el catálogo de
contratistas aún no existe en MariaDB», aunque las empresas ya se registran desde **Contratista** (tabla `contractor_companies`,
migración C1). El usuario autorizó la migración U1 («Autorizo U1»).

Ahora:

- La ficha (tarjeta **Usuarios**) lista «Sin empresa específica / uso general · *contratista activo*» y las empresas registradas
  en Contratista, y **guarda** la asignación en MariaDB con motivo, tu contraseña y bitácora (mismo «Guardar usuario»).
- La **matriz de usuarios** muestra la empresa de cada persona en «Puesto / Empresa» y la búsqueda la encuentra.
- En **Contratista → Personal / contactos**, cada empresa registrada lista a las personas asignadas; el contratista activo lista
  a las de «uso general» (y a su responsable).
- En **Gestión del Contratista → Responsable de compras** ya no aparece quien está asignado a otra empresa; el servidor también
  lo rechaza (`422 BUYER_UNAVAILABLE`).

## Qué significa cada opción

| Opción | Se guarda como | Efecto |
|---|---|---|
| **Sin empresa específica / uso general** | `people.contractor_company_id = NULL` | Personal del **contratista activo** (la organización de la sesión): aparece en su «Personal / contactos» y puede ser «Responsable de compras». Es el valor de todas las personas al aplicar U1. |
| **Una empresa registrada en Contratista** | `people.contractor_company_id = contractor_companies.id` | Personal de **esa empresa**: aparece en su «Personal / contactos» (con conteos en la matriz de Contratista) y deja de ofrecerse como «Responsable de compras» del contratista activo. |

El «contratista activo» sigue siendo siempre la organización de la sesión: asignar una persona a una empresa **no** cambia la
empresa de los documentos, sus permisos ni su rol. Una empresa inactiva no se puede elegir (si la persona ya la tenía, se
conserva). Nada se crea en `organizations`.

## La migración U1

`migrations/manual/U1_people_contractor_company.sql` (una sola sentencia, SHA-256 LF
`8495fc000e300cc60c81344d6406f6f5c9590466a0bf0cc4b537daad23d81f70`):

```sql
ALTER TABLE people
  ADD COLUMN contractor_company_id BIGINT UNSIGNED NULL AFTER photo_file_id,
  ADD KEY fk_people_contractor_company (contractor_company_id, organization_id),
  ADD CONSTRAINT fk_people_contractor_company FOREIGN KEY (contractor_company_id, organization_id)
    REFERENCES contractor_companies (id, organization_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
```

- Exige **C1** (`contractor_companies`) y 78 tablas. Resultado: **78 tablas / 261 llaves / 57 CHECK** (una llave y un índice más).
- La columna admite NULL: todas las personas quedan en «uso general»; ninguna fila cambia de valor.
- La llave compuesta impide asignar una empresa de otra organización; `RESTRICT` impide borrar una empresa con personal.
- La aplica **`docker/supply-u1/u1.py`** (overlay `compose.supply-u1.yml`, perfil `u1-tools`, sin red): `inspect | apply | verify`.
  `apply` comprueba la huella del archivo, que sea una sola sentencia, toma un candado, y después exige: mismas filas de `people`
  (huella de las 11 columnas originales), mismas tablas, CHECK y permisos, exactamente +1 llave y +1 índice y todos los valores
  NULL. Repetirlo responde `ALREADY_APPLIED`.
- `accounts.py`, `restore.sh` y `dump_inspect.py` (INT03) reconocen una base o un respaldo con U1 (78/261/57; U1 sin C1 es error).

### Permisos SQL: `useradmin` 44 → 46

Solo **con U1 aplicada**, `useradmin-db-tools provision` concede 2 permisos más (`docker/supply-useradmin/provision.py`,
`UserWriteRepository::U1_GRANTS`):

| Privilegio | Tabla / columna | Para qué |
|---|---|---|
| `SELECT` | `contractor_companies` | Comprobar que la empresa elegida existe, es de tu organización y está activa (fila bloqueada en modo compartido) |
| `UPDATE` por columna | `people.contractor_company_id` | Asignar la empresa o regresar a «uso general» |

Total: **46 = 26 de tabla + 20 de columna**. Sin U1 el contrato sigue en 44 (`provision` no los concede y `verify` no los exige).
Las demás cuentas no cambian (la cuenta API ya lee todo el esquema; `mgmtwrite` ya lee `people`).

## Servidor

| Método | Ruta | Respuesta |
|---|---|---|
| `GET` | `/api/v1/users/companies` | `{enabled, code, migration, missing_grants, active_contractor{id,name,status}, items[{id,name,tax_identifier,status,people}]}` — `code`: `OK`, `C1_MIGRATION_REQUIRED`, `U1_MIGRATION_REQUIRED` o `USERADMIN_GRANTS_INCOMPLETE`. Solo Master Admin. |
| `GET` | `/api/v1/users` | Cada usuario trae `company` (`null` = uso general, o `{id,name,status}`) y la lista `companies`: `U1_APPLIED`, `U1_PENDING`, `C1_PENDING` o `UNAVAILABLE`. |
| `POST` | `/api/v1/users[/{id}]` | Campo opcional `company` en el JSON `payload`: **ausente o `null` = sin cambio**, `""` = uso general, UUID = empresa registrada. La pantalla solo lo envía cuando cambia. |
| `GET` | `/api/v1/contractors` | `personnel_by_company: true` con U1; conteos de personal por empresa. |
| `GET` | `/api/v1/contractors/{id}/personnel` | Personal de la empresa (o del contratista activo) y `by_company`. |
| `GET` | `/api/v1/contractor-management/validation-setup` | `buyers` sin las personas asignadas a otra empresa; `buyers_by_company`. |

| Caso al guardar | Respuesta |
|---|---|
| Formato inválido | `422 INVALID_USER` (`field: company`) |
| Empresa inexistente o de otra organización / inactiva | `422 COMPANY_UNKNOWN` / `422 COMPANY_INACTIVE` (`field: company`) |
| Base sin U1 | `409 U1_MIGRATION_REQUIRED` (`field: company`); el resto de la ficha se sigue guardando si no se envía `company` |
| `useradmin` sin los 2 permisos U1 | `409 COMPANY_ASSIGNMENT_UNAVAILABLE`; el resto de la ficha se sigue guardando. La respuesta marca la empresa como `{"status":"unreadable"}` (nunca la confunde con «uso general») |
| Tu propia cuenta | `409 SELF_NOT_ALLOWED` (tu empresa la cambia otro Master Admin) |
| Responsable de compras asignado a otra empresa | `422 BUYER_UNAVAILABLE` (`field: buyer_id`) en Gestión del Contratista |

Bitácora: `users.create` registra `company` (`{id, name}` o `null`) y `users.update` el antes/después de `company`, con el motivo.

## Activación en tu PC (autorizada: migración U1 una sola vez + ampliar `useradmin`)

En **PowerShell** desde `C:\Dev\supply`, con la aplicación en marcha. **No** hace falta recrear la API.

1. **Código:** `git pull origin claude/sharp-hawking-rmk7kl`.
2. **Variables, overlays y respaldo** (en la **misma ventana** donde harás los pasos 3 a 5; si `docker` responde
   `unknown flag: --profile`, `$compose` está vacío: repite este paso).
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
   $compose += @('-f', (Join-Path $root 'compose.supply-u1.yml'))
   & docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
   $backup = Join-Path $priv ("backups\antes-u1-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
   & docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-u1.sql supplyflow_dev'
   & docker.exe cp supply-db-1:/tmp/antes-u1.sql $backup
   & docker.exe @compose exec -T db rm -f /tmp/antes-u1.sql
   Get-Item $backup | Select-Object Name, Length
   ```
   El respaldo debe pesar varios MB; si es 0 o hay error, **detenerse**.
3. **Inspeccionar sin cambiar nada:** debe responder `"result": "PASS"` y `"status": "U1_PENDING"`. Si dice `C1_REQUIRED`,
   `WRONG_SCHEMA_*` o `PEOPLE_CONTRACTOR_COMPANY_UNEXPECTED`, **detenerse** y avisar.
   ```powershell
   & docker.exe @compose --profile u1-tools run --rm u1-db-tools inspect
   ```
4. **Aplicar U1 (UNA vez) y verificar:** `apply` → `"status": "U1_APPLIED"` (en `before`/`after`: mismas personas y tablas,
   `foreign_keys` +1); `verify` → `"status": "U1_VERIFIED"`. Si `apply` falla, **no repetir**: avisar con la salida. Un fallo
   antes del ALTER no cambia nada; uno en las comprobaciones posteriores puede dejar la columna creada (`inspect` lo indica) y
   el respaldo del paso 2 permite volver al estado anterior.
   ```powershell
   & docker.exe @compose --profile u1-tools run --rm u1-db-tools apply
   & docker.exe @compose --profile u1-tools run --rm u1-db-tools verify
   ```
5. **Ampliar `useradmin` (44 → 46):** el primer `verify` debe responder `PRIVILEGES_INCOMPLETE`; `provision` y el segundo
   `verify`, `"result": "PASS"`, `"grants": 26`, `"column_grants": 20`, `"total": 46`, `"u1_people_contractor_company": true`.
   Si dice `SQL_CREDENTIAL_MISMATCH` o `UNEXPECTED_*`, **detenerse**.
   ```powershell
   & docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools verify
   & docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools provision
   & docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools verify
   ```
6. **Comprobar:** con tu sesión de Master Admin abre `http://localhost:8080/api/v1/users/companies`: `"enabled":true`,
   `"code":"OK"`, `"migration":"U1_APPLIED"` y tus empresas de Contratista en `items`. Recarga con **Ctrl+F5**.

Mientras no apliques U1, todo sigue como antes: la ficha muestra el select bloqueado con la explicación, todas las personas
están en «uso general» y Contratista y Gestión del Contratista no cambian.

Para restaurar un respaldo **anterior** a U1: `restore.sh` lo restaura como 78/260/57; después repite los pasos 3 a 5.

## Uso

1. Usuarios y roles → **Usuarios**. Elige a la persona (o captura una nueva).
2. En «Empresa / contratista» elige la empresa registrada en Contratista, o «Sin empresa específica / uso general».
3. **Guardar usuario** → motivo y tu contraseña → «Confirmar y guardar». El resumen lista «empresa / contratista».
4. La matriz muestra la empresa; Contratista → la empresa → **Personal** lista a la persona; en Gestión del Contratista deja de
   aparecer como «Responsable de compras».

## Pruebas (sandbox sintético: 78 tablas, C1 y U1 aplicadas con `u1.py`)

| Prueba | Resultado |
|---|---|
| `docker/supply-u1/u1.py` en el sandbox: `inspect` U1_PENDING → `apply` U1_APPLIED (people 74 sin cambios, llaves 260 → 261, índices de people 5 → 6, permisos y CHECK iguales) → `verify` U1_VERIFIED → `apply` otra vez ALREADY_APPLIED | PASS |
| `restore.sh` con un respaldo que incluye U1 (contenedor desechable sin red) | PASS 78/261/57 |
| `accounts.py verify` (INT03) sobre la base con U1 | `CONTRACT_77_52_VERIFIED_WITH_C1_WITH_U1` |
| Aprovisionamiento `useradmin`: sin U1 → PASS 44; con U1 → `verify` PRIVILEGES_INCOMPLETE → `provision` 26/20 = 46 → `verify` PASS | PASS |
| `tests/user_company_http_check.py` (HTTP, **escribe** 2 empresas y 1 usuario sintéticos; con `SF_ROOT_SQL_CMD`): catálogo 401/403/422/OK; alta con empresa; idempotencia; formato/inexistente; matriz; personal y conteos en Contratista; Responsable de compras (lista y POST 422); uso general y reasignación; 412; `company` null o ausente = sin cambio; propia cuenta; bitácora; empresa inactiva; sin los 2 permisos (409 y el resto se guarda); usuario eliminado deja de contarse | 34/34 |
| La misma prueba **sin U1** (columna retirada en el sandbox): catálogo `U1_MIGRATION_REQUIRED`, matriz `U1_PENDING`, asignar → `409 U1_MIGRATION_REQUIRED`, Contratista y Gestión sin filtro | 9/9 |
| Sin U1, regresivo: `user_write_http` 65/65, `user_lifecycle_http` 42/42, `user_access_http` 34/34, `contractors_http` 20/20, `contractor_mgmt_http` 27/27, `contractor_companies_http` 21/21, validación de Gestión 19/19 | PASS |
| `tests/frontend/user_company_ui_e2e.cjs` (Chromium): select con empresas, alta con empresa, matriz y búsqueda, Personal de la empresa en Contratista, Responsable de compras, regreso a uso general, propia cuenta bloqueada, móvil 390 px, solo POST `/users` | 19/19 |
| `tests/useradmin_contract_check.py` (U1 de PHP = provision.py; 46 = 26 + 20; solo con la columna) · `tests/int03_accounts_contract_check.py` | 23/23 · 15/15 |
| Unitarias (`companyControl`, carga, cambios, validación, payload, `companyLine`, búsqueda por empresa) y regresivo completo de Usuarios y roles (HTTP 58/65/42/34/24, UI 60/18/31/19/14), Contratista (HTTP 20/21, UI 29), Gestión (HTTP 36), auditoría de clases (0 problemas) y build | PASS |

## Limitaciones

- La empresa de la persona **no** cambia el contratista de los documentos (sigue siendo la organización de la sesión) ni sus
  permisos; solo organiza el personal y excluye a esa persona como «Responsable de compras» del contratista activo.
- No se cambia la empresa desde Contratista: se asigna en la ficha del usuario. Desactivar o eliminar empresas sigue bloqueado.
- Otros selectores de personas (comprador de OC, contacto de RFQ, etc.) todavía no filtran por empresa.
- Una persona sin usuario del sistema (solo ficha en `people`, p. ej. importada) no se puede asignar desde la pantalla, porque
  la ficha trabaja sobre usuarios.
- No se pudieron ejecutar en el sandbox, por datos que no tiene y que no dependen de U1: la parte de «estrategia» de
  `contractor_mgmt_write_http_check.py` (faltan 2 proveedores autorizados) y `contractor_mgmt_ui_e2e.cjs` (falta una requisición
  con validación y RFQ). El texto nuevo de «Responsable de compras» lo comprueba `user_company_ui_e2e.cjs`.
