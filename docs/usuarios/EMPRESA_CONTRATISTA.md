# Usuarios y roles · «Empresa / contratista» de cada persona (migraciones U1 y U2, 10 dic 2026)

## Para qué

Petición del usuario: en la ficha de usuario, «Empresa / contratista» solo ofrecía «uso general» porque «el catálogo de
contratistas aún no existe en MariaDB», aunque las empresas ya se registran desde **Contratista** (tabla `contractor_companies`,
migración C1). El usuario autorizó la migración U1 («Autorizo U1»).

Después, con U1 aplicada, el usuario pidió que **GRUPO GEREZ** (la organización de la sesión, es decir, el contratista activo, que
Contratista muestra en su matriz) fuera **una opción propia** y no el texto añadido por defecto a «Sin empresa específica / uso
general». Eso necesita distinguir en la base «sin empresa» de «personal de la organización»: el usuario eligió la **migración U2**
(«Migración U2 (Recomendado)»).

Ahora:

- La ficha (tarjeta **Usuarios**) lista «Sin empresa específica / uso general», **GRUPO GEREZ (contratista activo)** (con U2) y las
  empresas registradas en Contratista, y **guarda** la asignación en MariaDB con motivo, tu contraseña y bitácora (mismo «Guardar
  usuario»). Sin U2, GRUPO GEREZ aparece bloqueada con «requiere U2» y la ayuda lo explica.
- La **matriz de usuarios** muestra la empresa de cada persona en «Puesto / Empresa» (GRUPO GEREZ, una empresa o «Uso general») y
  la búsqueda la encuentra.
- En **Contratista → Personal / contactos**, cada empresa registrada lista a las personas asignadas. El contratista activo lista,
  con U2, a las personas asignadas a GRUPO GEREZ y a su responsable (la nota indica cuántas siguen en «uso general»); sin U2, a las
  de «uso general» y a su responsable.
- En **Gestión del Contratista → Responsable de compras** ya no aparece quien está asignado a otra empresa (sí GRUPO GEREZ y uso
  general); el servidor también lo rechaza (`422 BUYER_UNAVAILABLE`).

## Qué significa cada opción

Con **U1 y U2**:

| Opción | Se guarda como | Efecto |
|---|---|---|
| **Sin empresa específica / uso general** | `contractor_company_id = NULL`, `contractor_is_organization = 0` | La persona no pertenece a ninguna empresa: no aparece en el «Personal / contactos» de ninguna, y **sí** puede ser «Responsable de compras» del contratista activo. Es el valor de todas las personas al aplicar U2. |
| **GRUPO GEREZ (contratista activo)** | `contractor_company_id = NULL`, `contractor_is_organization = 1` | Personal de **la organización de la sesión**: aparece en su «Personal / contactos» (y en sus conteos de la matriz de Contratista) y puede ser «Responsable de compras». La ficha envía el `public_id` de la organización. |
| **Una empresa registrada en Contratista** | `contractor_company_id = contractor_companies.id`, `contractor_is_organization = 0` | Personal de **esa empresa**: aparece en su «Personal / contactos» (con conteos en la matriz de Contratista) y deja de ofrecerse como «Responsable de compras» del contratista activo. |

La regla CHECK `ck_people_contractor_assignment` impide en la base que una persona tenga a la vez la organización y una empresa.

Solo con **U1** (antes de U2) existen las dos opciones de abajo, y «uso general» significa a la vez «sin empresa» y «personal del
contratista activo»:

| Opción | Se guarda como | Efecto |
|---|---|---|
| **Sin empresa específica / uso general** | `people.contractor_company_id = NULL` | Personal del **contratista activo**: aparece en su «Personal / contactos» y puede ser «Responsable de compras». |
| **Una empresa registrada en Contratista** | `people.contractor_company_id = contractor_companies.id` | Como arriba. |

El «contratista activo» sigue siendo siempre la organización de la sesión: asignar una persona a una empresa **no** cambia la
empresa de los documentos, sus permisos ni su rol. Una empresa inactiva no se puede elegir (si la persona ya la tenía, se
conserva). Nada se crea en `organizations` ni en `contractor_companies`: GRUPO GEREZ no se duplica como empresa registrada. El
selector usa el nombre registrado de la organización (`organizations.legal_name`, p. ej. «GRUPO GEREZ»); Contratista la muestra
con su identidad visible («Trámites Aduanales Gerez S.C») y el nombre registrado debajo.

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

## La migración U2 (exige U1)

`migrations/manual/U2_people_contractor_organization.sql` (una sola sentencia, SHA-256 LF
`c7ab2a684cbf63e7a53ff8eef5f5c8fdb132b700b370e007b54f327e925821bb`):

```sql
ALTER TABLE people
  ADD COLUMN contractor_is_organization BOOLEAN NOT NULL DEFAULT FALSE AFTER contractor_company_id,
  ADD CONSTRAINT ck_people_contractor_assignment
    CHECK (contractor_is_organization IN (0, 1) AND (contractor_is_organization = 0 OR contractor_company_id IS NULL));
```

- Exige **U1** (y por tanto C1) y 78 tablas. Resultado: **78 tablas / 261 llaves / 58 CHECK** (una regla más; mismas llaves e
  índices).
- Todas las personas quedan con 0 («Sin empresa específica / uso general»): **nadie queda asignado a GRUPO GEREZ hasta que lo
  hagas en la ficha**. Las asignadas a una empresa la conservan.
- La aplica **`docker/supply-u2/u2.py`** (overlay `compose.supply-u2.yml`, perfil `u2-tools`, sin red): `inspect | apply | verify`.
  `apply` comprueba la huella del archivo, que sea una sola sentencia, toma un candado, y después exige: mismas filas de `people`
  (huella de sus 12 columnas previas), mismas tablas, llaves, índices y permisos, exactamente +1 CHECK y todos los valores en 0.
  Repetirlo responde `ALREADY_APPLIED`.
- `accounts.py`, `restore.sh` y `dump_inspect.py` (INT03) reconocen una base o un respaldo con U2 (78/261/58; U2 sin U1 es error).

### Permisos SQL: `useradmin` 46 → 47

Solo **con U2 aplicada**, `useradmin-db-tools provision` concede 1 permiso más (`UserWriteRepository::U2_COLUMN_GRANTS`):

| Privilegio | Columna | Para qué |
|---|---|---|
| `UPDATE` por columna | `people.contractor_is_organization` | Asignar la persona a GRUPO GEREZ o quitarla (cada cambio de empresa escribe ambas columnas) |

Total: **47 = 26 de tabla + 21 de columna**. Sin U2 el contrato sigue en 46 (o 44 sin U1). El nombre de la organización lo lee
la cuenta API: `useradmin` **no** recibe `SELECT` sobre `organizations`.

## Servidor

| Método | Ruta | Respuesta |
|---|---|---|
| `GET` | `/api/v1/users/companies` | `{enabled, code, migration, organization_option{enabled,code,migration}, missing_grants, active_contractor{id,name,status,people}, items[{id,name,tax_identifier,status,people}]}` — `code`: `OK`, `C1_MIGRATION_REQUIRED`, `U1_MIGRATION_REQUIRED` o `USERADMIN_GRANTS_INCOMPLETE`; `organization_option.code`: además `U2_MIGRATION_REQUIRED` (`migration` `U2_APPLIED`/`U2_PENDING`). Solo Master Admin. |
| `GET` | `/api/v1/users` | Cada usuario trae `company` (`null` = uso general, o `{id,name,status,kind}` con `kind` `organization` o `company`) y la lista `companies`: `U1_APPLIED`, `U1_PENDING`, `C1_PENDING` o `UNAVAILABLE`. |
| `POST` | `/api/v1/users[/{id}]` | Campo opcional `company` en el JSON `payload`: **ausente o `null` = sin cambio**, `""` = uso general, `public_id` de la organización = GRUPO GEREZ (U2), UUID de `contractor_companies` = empresa registrada. La pantalla solo lo envía cuando cambia. |
| `GET` | `/api/v1/contractors` | `personnel_by_company: true` con U1 y `personnel_by_organization: true` con U2; conteos de personal por empresa (con U2 la organización solo cuenta a sus asignados). |
| `GET` | `/api/v1/contractors/{id}/personnel` | Personal de la empresa (o del contratista activo), `by_company`, `by_organization` y, con U2 en la organización, `general_use` (cuántas personas siguen en «uso general»). |
| `GET` | `/api/v1/contractor-management/validation-setup` | `buyers` sin las personas asignadas a otra empresa (incluye GRUPO GEREZ y uso general); `buyers_by_company`. |

| Caso al guardar | Respuesta |
|---|---|
| Formato inválido | `422 INVALID_USER` (`field: company`) |
| Empresa inexistente o de otra organización / inactiva | `422 COMPANY_UNKNOWN` / `422 COMPANY_INACTIVE` (`field: company`) |
| Base sin U1 | `409 U1_MIGRATION_REQUIRED` (`field: company`); el resto de la ficha se sigue guardando si no se envía `company` |
| Elegir GRUPO GEREZ en una base sin U2 | `409 U2_MIGRATION_REQUIRED` (`field: company`), sin cambios |
| `useradmin` sin los 2 permisos U1 o, con U2, sin el suyo | `409 COMPANY_ASSIGNMENT_UNAVAILABLE`; el resto de la ficha se sigue guardando. Sin los de U1 la respuesta marca la empresa como `{"status":"unreadable"}` (nunca la confunde con «uso general») |
| Tu propia cuenta | `409 SELF_NOT_ALLOWED` (tu empresa la cambia otro Master Admin) |
| Responsable de compras asignado a otra empresa | `422 BUYER_UNAVAILABLE` (`field: buyer_id`) en Gestión del Contratista |

Bitácora: `users.create` registra `company` (`{id, name, kind}` o `null`) y `users.update` el antes/después de `company`, con
el motivo.

## Activación de U2 en tu PC (autorizada: migración U2 una sola vez + ampliar `useradmin`; requiere U1 ya aplicada)

Si en la ficha la organización aparece como «GRUPO GEREZ (contratista activo · requiere U2)» y la ayuda dice «falta aplicar una
sola vez la migración U2 en este equipo», la base de **ese** equipo todavía no tiene U2: el código ya está actualizado (ese aviso
solo existe en el código nuevo) y falta este procedimiento. **No** hace falta recrear la API.

### Opción recomendada: script `SupplyFlow-Activate-U2.ps1`

Hace los pasos 2 a 5 de abajo con las mismas herramientas y se detiene ante cualquier resultado inesperado. En **PowerShell**
desde `C:\Dev\supply`, con SupplyFlow en marcha, después de `git pull origin claude/sharp-hawking-rmk7kl`:

```powershell
cd C:\Dev\supply
powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-U2.ps1
```

Esa fase (`Inspect`, predeterminada) **solo lee**: comprueba Docker, los archivos Compose, que existan los secretos de la base y de
`useradmin` (sin mostrarlos) y que `db` esté en marcha; ejecuta `u2-db-tools inspect` y `useradmin-db-tools verify` e indica qué
falta. Para activar:

```powershell
powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-U2.ps1 -Phase Apply -Confirmar
```

| Paso de `Apply` | Se detiene (`[BLOCKED]`, código de salida 1) si… |
|---|---|
| Repite las comprobaciones de `Inspect` | falta `-Confirmar`, Docker o `db` no están en marcha, falta un archivo o secreto, `U1_REQUIRED` u otro estado de U2 |
| Si U2 falta: respaldo `<privado>\backups\antes-u2-AAAAMMDD-HHMMSS.sql` (`mariadb-dump --single-transaction --hex-blob`, se comprueba que termina en «Dump completed») | el respaldo falla o queda incompleto — **no se aplica nada** |
| `u2-db-tools apply` (una vez) y `verify` | `apply` no da `U2_APPLIED`: indica **no repetirlo** y el respaldo para volver |
| `useradmin-db-tools verify` → `provision` → `verify` | el resultado no es `PASS` con 47 (`SQL_CREDENTIAL_MISMATCH`, `UNEXPECTED_*`, …) |

Lo ya hecho no se repite: con U2 aplicada no se respalda ni se aplica otra vez, y con 47 permisos no se ejecuta `provision`. Al
terminar (`[DONE]`) haz los pasos 6 y 7 de abajo. Si algo se detiene, comparte la salida (no contiene contraseñas).

### Pasos manuales (equivalentes)

En **PowerShell** desde `C:\Dev\supply`, con la aplicación en marcha.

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
   $compose += @('-f', (Join-Path $root 'compose.supply-u2.yml'))
   & docker.exe @compose --profile dev config --quiet; if ($LASTEXITCODE) { throw 'Compose inválido' }
   $backup = Join-Path $priv ("backups\antes-u2-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
   & docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-u2.sql supplyflow_dev'
   & docker.exe cp supply-db-1:/tmp/antes-u2.sql $backup
   & docker.exe @compose exec -T db rm -f /tmp/antes-u2.sql
   Get-Item $backup | Select-Object Name, Length
   ```
   El respaldo debe pesar varios MB; si es 0 o hay error, **detenerse**.
3. **Inspeccionar sin cambiar nada:** debe responder `"result": "PASS"` y `"status": "U2_PENDING"`. Si dice `U1_REQUIRED`,
   aplica antes U1 (sección siguiente); si dice `WRONG_SCHEMA_*` o `PEOPLE_CONTRACTOR_ORGANIZATION_UNEXPECTED`, **detenerse** y avisar.
   ```powershell
   & docker.exe @compose --profile u2-tools run --rm u2-db-tools inspect
   ```
4. **Aplicar U2 (UNA vez) y verificar:** `apply` → `"status": "U2_APPLIED"` (en `before`/`after`: mismas personas, tablas y
   llaves; `checks` +1); `verify` → `"status": "U2_VERIFIED"`. Si `apply` falla, **no repetir**: avisar con la salida. El
   respaldo del paso 2 permite volver al estado anterior.
   ```powershell
   & docker.exe @compose --profile u2-tools run --rm u2-db-tools apply
   & docker.exe @compose --profile u2-tools run --rm u2-db-tools verify
   ```
5. **Ampliar `useradmin` (46 → 47):** el primer `verify` debe responder `PRIVILEGES_INCOMPLETE`; `provision` y el segundo
   `verify`, `"result": "PASS"`, `"grants": 26`, `"column_grants": 21`, `"total": 47`, `"u2_people_contractor_organization": true`.
   Si dice `SQL_CREDENTIAL_MISMATCH` o `UNEXPECTED_*`, **detenerse**.
   ```powershell
   & docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools verify
   & docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools provision
   & docker.exe @compose --profile useradmin-tools run --rm useradmin-db-tools verify
   ```
6. **Comprobar:** con tu sesión de Master Admin abre `http://localhost:8080/api/v1/users/companies`: `"code":"OK"` y
   `"organization_option":{"enabled":true,"code":"OK","migration":"U2_APPLIED"}`. Recarga con **Ctrl+F5**.
7. **Asignar al personal de GRUPO GEREZ:** tras U2 todas las personas están en «uso general», así que el «Personal / contactos» de
   GRUPO GEREZ solo muestra a su responsable hasta que, en Usuarios y roles → Usuarios, elijas «GRUPO GEREZ (contratista activo)»
   en la ficha de cada persona y guardes.

Para restaurar un respaldo **anterior** a U2: `restore.sh` lo restaura como 78/261/57; después repite los pasos 3 a 5.

## Activación de U1 en tu PC (autorizada: migración U1 una sola vez + ampliar `useradmin`)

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
2. En «Empresa / contratista» elige **GRUPO GEREZ (contratista activo)**, una empresa registrada en Contratista o «Sin empresa
   específica / uso general».
3. **Guardar usuario** → motivo y tu contraseña → «Confirmar y guardar». El resumen lista «empresa / contratista».
4. La matriz muestra la empresa; Contratista → la empresa (o GRUPO GEREZ) → **Personal** lista a la persona. Asignada a otra
   empresa, deja de aparecer como «Responsable de compras» en Gestión del Contratista; con GRUPO GEREZ o uso general sí aparece.

## Pruebas de U2 (sandbox sintético: 78 tablas, C1, U1 y U2 aplicadas con las herramientas)

| Prueba | Resultado |
|---|---|
| `docker/supply-u2/u2.py`: `inspect` U2_PENDING → `apply` U2_APPLIED (people sin cambios, CHECK 57 → 58, llaves 261, índices y permisos iguales) → `verify` U2_VERIFIED → `apply` otra vez ALREADY_APPLIED; retirada en el sandbox y aplicada de nuevo | PASS |
| `SupplyFlow-Activate-U2.ps1` en PowerShell 7 con `docker` simulado sobre la base sintética (sin U2, `useradmin` 46): `Inspect` informa U2 pendiente y 46; `Apply` sin `-Confirmar`, con respaldo fallido o con la base detenida se detiene sin cambios; `apply` fallido se detiene tras el respaldo sin tocar `useradmin`; `Apply` real → respaldo completo (2.5 MB, «Dump completed»), U2_APPLIED, U2_VERIFIED, `useradmin` 46 → 47; `Apply` repetido no respalda ni aplica otra vez. Después: HTTP 46/46, UI 23/23, Gestión 36/36, Contratista UI 29/29 | PASS |
| `accounts.py verify` (INT03) con U2 | `CONTRACT_77_52_VERIFIED_WITH_C1_WITH_U1_WITH_U2` |
| Aprovisionamiento `useradmin`: con U2 → `verify` PRIVILEGES_INCOMPLETE → `provision` 26/21 = 47 → `verify` PASS; sin U2 → PASS 46 | PASS |
| `tests/user_company_http_check.py` **con U2**: además de lo de U1, `organization_option` OK; asignar GRUPO GEREZ (kind `organization`), matriz y catálogo +1; Personal de la organización la lista y el de la empresa no; Responsable de compras la acepta; misma organización sin cambio; la regla CHECK rechaza organización + empresa por SQL directo; sin el permiso U2 → `USERADMIN_GRANTS_INCOMPLETE` y 409; de la organización a una empresa; alta directa con la organización y eliminación lógica; uso general fuera del Personal de la organización (`general_use`) | 46/46 |
| La misma prueba **sin U2**: `organization_option` `U2_MIGRATION_REQUIRED`; elegir la organización → `409 U2_MIGRATION_REQUIRED` sin cambios; todo lo de U1 | 36/36 |
| `tests/frontend/user_company_ui_e2e.cjs` con U2: opciones «Sin empresa específica / uso general» (sin sufijo), «GRUPO GEREZ (contratista activo)» y empresas; elegir la organización desde la ficha (payload con su id), matriz, Personal de la organización en Contratista con la nota de uso general, Responsable de compras | 23/23 |
| La misma prueba sin U2: la organización aparece deshabilitada «requiere U2» y la ayuda lo explica | 19/19 |
| Regresivo con U2: roles 58/58, contrato 26/26 (28/28 con las comprobaciones de `SupplyFlow-Activate-U2.ps1`), alta/edición 65/65, bloquear/activar/eliminar 42/42, acceso 34/34, bitácora 24/24, Contratista HTTP 20/20 y 21/21, Gestión HTTP 36/36, INT03 16/16, auditoría de clases 0 problemas, UI 60/18/31/19/14, Contratista UI 29/29, unitarias 512/0 y build | PASS |

## Pruebas de U1 (sandbox sintético: 78 tablas, C1 y U1 aplicadas con `u1.py`)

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

- Tras aplicar U2 **nadie** queda asignado a GRUPO GEREZ: su «Personal / contactos» muestra solo a su responsable hasta que
  asignes a cada persona en la ficha. La nota del diálogo indica cuántas siguen en «uso general».
- Una persona sin usuario del sistema (solo ficha en `people`) no se puede asignar a GRUPO GEREZ desde la pantalla; con U2 deja de
  aparecer en el Personal de GRUPO GEREZ (se cuenta en «uso general»), salvo que sea su responsable.
- La empresa de la persona **no** cambia el contratista de los documentos (sigue siendo la organización de la sesión) ni sus
  permisos; solo organiza el personal y excluye a esa persona como «Responsable de compras» del contratista activo.
- No se cambia la empresa desde Contratista: se asigna en la ficha del usuario. Desactivar o eliminar empresas sigue bloqueado.
- Otros selectores de personas (comprador de OC, contacto de RFQ, etc.) todavía no filtran por empresa.
- Una persona sin usuario del sistema (solo ficha en `people`, p. ej. importada) no se puede asignar desde la pantalla, porque
  la ficha trabaja sobre usuarios.
- No se pudieron ejecutar en el sandbox, por datos que no tiene y que no dependen de U1: la parte de «estrategia» de
  `contractor_mgmt_write_http_check.py` (faltan 2 proveedores autorizados) y `contractor_mgmt_ui_e2e.cjs` (falta una requisición
  con validación y RFQ). El texto nuevo de «Responsable de compras» lo comprueba `user_company_ui_e2e.cjs`.
