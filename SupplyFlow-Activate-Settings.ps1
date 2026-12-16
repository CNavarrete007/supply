<#
.SYNOPSIS
  SupplyFlow - Configuracion: habilita "Guardar" de las pestanas 1 a 5 en MariaDB (cuenta settingswrite, 14 permisos).

.DESCRIPTION
  Fases (cada una se detiene ante cualquier resultado inesperado):
    Inspect  SOLO LECTURA (predeterminada). Docker, archivos Compose, secretos (sin mostrarlos), base y API en marcha,
             estado de la cuenta settingswrite (settingswrite-db-tools verify) y si la API ya la recibe.
    Apply    Requiere -Confirmar. Respaldo SQL en <privado>\backups\antes-settingswrite-<fecha>.sql (se comprueba que
             termino completo); crea el secreto secrets\settingswrite-db-password.txt si falta (64 hex aleatorios, mismos
             permisos de Windows que api-db-password.txt, nunca se muestra); crea la cuenta y sus 14 permisos (provision) y
             los verifica; recrea SOLO el servicio api con TODOS los overlays (incluye compose.supply-settingswrite.yml) y
             comprueba que quede healthy y que la API siga pidiendo sesion. Lo que ya este hecho no se repite.

  No cambia el esquema (sin migraciones), no toca filas de negocio, no borra volumenes ni contenedores (solo recrea api;
  el volumen supply_supplyflow_api_writable se conserva) y no muestra contrasenas. Toda la logica SQL corre en la
  herramienta settingswrite-db-tools (contenedor sin red). Guia: docs/configuracion/GUARDADO_CONFIGURACION.md

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-Settings.ps1
  powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-Settings.ps1 -Phase Apply -Confirmar
#>
[CmdletBinding()]
param(
  [ValidateSet('Inspect', 'Apply')][string]$Phase = 'Inspect',
  [string]$Root = $PSScriptRoot,
  [string]$PrivateDir = 'C:\Dev\supply-docker-private',
  [string]$Project = 'supply',
  [string]$BaseUrl = 'http://localhost:8080',
  [switch]$Confirmar
)
# Native tools write progress to stderr; never convert it into terminating errors (PS 5.1).
$ErrorActionPreference = 'Continue'
if (-not $Root) { $Root = (Get-Location).Path }
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = $PrivateDir
$Guide = 'docs/configuracion/GUARDADO_CONFIGURACION.md'
$Secret = Join-Path $PrivateDir 'secrets\settingswrite-db-password.txt'
$Grants = 11
$ColumnGrants = 3

$Files = @('docker-compose.yml', 'compose.supply-db.yml', 'compose.supply-dev.yml', 'compose.supply-auth.yml',
  'compose.supply-reqwrite.yml', 'compose.supply-recovery.yml', 'compose.supply-dbadmin.yml')
# Same overlays as the running stack (each one only if its secret exists).
foreach ($o in 'catalogwrite', 'useradmin', 'mgmtwrite', 'quotewrite', 'servicewrite', 'powrite', 'receptionwrite', 'invoicewrite', 'portal', 'notifywrite') {
  if (Test-Path -LiteralPath (Join-Path $PrivateDir "secrets\$o-db-password.txt") -PathType Leaf) { $Files += "compose.supply-$o.yml" }
}
# Plain progress, no ANSI: Compose's TTY progress fails on Windows when PowerShell captures native stdout.
$Base = @('compose', '--progress', 'plain', '--ansi', 'never', '-p', $Project, '--project-directory', $Root)
function Get-Compose([bool]$WithSettings) {
  $c = $Base
  foreach ($f in $Files) { $c += @('-f', (Join-Path $Root $f)) }
  if ($WithSettings) { $c += @('-f', (Join-Path $Root 'compose.supply-settingswrite.yml')) }
  return $c
}

function Say([string]$Status, [string]$Text) { Write-Host ('[{0,-7}] {1}' -f $Status, $Text) }
function Stop-Blocked([string]$Text) {
  Say 'BLOCKED' $Text
  Write-Host 'Detenido. Comparte esta salida (no contiene contrasenas).'
  exit 1
}

function Test-SecretFormat {
  if (-not (Test-Path -LiteralPath $Secret -PathType Leaf)) { return 'MISSING' }
  $v = (Get-Content -LiteralPath $Secret -Raw -ErrorAction SilentlyContinue)
  if ($null -eq $v) { return 'INVALID' }
  if ($v.Trim() -match '^[0-9a-f]{64}$') { return 'OK' }
  return 'INVALID'
}

# Runs settingswrite-db-tools and returns its JSON report (the last JSON line it prints).
function Invoke-Tool([string]$Action) {
  Say 'RUN' "settingswrite-db-tools $Action"
  $c = Get-Compose $true
  $lines = & docker @c --profile settingswrite-tools run --rm settingswrite-db-tools $Action
  $code = $LASTEXITCODE
  $last = @($lines | Where-Object { ($_ -is [string]) -and $_.TrimStart().StartsWith('{') }) | Select-Object -Last 1
  $json = $null
  if ($last) {
    Write-Host "          $last"
    try { $json = $last | ConvertFrom-Json } catch { $json = $null }
  }
  if (-not $json) { Stop-Blocked "settingswrite-db-tools $Action no devolvio un reporte JSON (codigo $code). Revisa que Docker y la base esten en marcha." }
  return $json
}

# 'OK' (14 permisos), 'MISSING' (cuenta sin crear) o 'INCOMPLETE' (faltan permisos); lo demas se detiene.
function Get-AccountState {
  $r = Invoke-Tool 'verify'
  if ($r.result -eq 'PASS') {
    if ([int]$r.grants -eq $Grants -and [int]$r.column_grants -eq $ColumnGrants) { return 'OK' }
    Stop-Blocked "verify: $($r.grants) + $($r.column_grants) permisos inesperados."
  }
  switch ($r.error_code) {
    'SQL_ACCOUNT_MISSING' { return 'MISSING' }
    'PRIVILEGES_INCOMPLETE' { return 'INCOMPLETE' }
    'SQL_CREDENTIAL_MISMATCH' { Stop-Blocked "La cuenta supplyflow_settingswrite_local ya existe con otra contrasena que no coincide con secrets\settingswrite-db-password.txt. No se cambio nada; no se rotan credenciales automaticamente (ver $Guide, 'Problemas')." }
    'WRONG_SCHEMA' { Stop-Blocked 'La base no tiene 77 o 78 tablas: no corresponde al estado INT03 (con o sin C1). No se cambio nada.' }
    default { Stop-Blocked "settingswrite-db-tools verify: $($r.error_code). No se cambio ningun permiso." }
  }
}

# 'YES' si el contenedor api en marcha ya recibe la cuenta (solo se leen nombres de variables, no valores secretos).
function Get-ApiState {
  $id = @(& docker ps --filter "label=com.docker.compose.project=$Project" --filter 'label=com.docker.compose.service=api' --format '{{.ID}}') | Select-Object -First 1
  if (-not $id) { return 'NOT_RUNNING' }
  $env_ = @(& docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' $id)
  $has = @($env_ | Where-Object { $_ -like 'SETTINGSWRITE_DB_USERNAME=*' -or $_ -like 'SETTINGSWRITE_DB_PASSWORD_FILE=*' }).Count -eq 2
  if ($has) { return 'YES' }
  return 'NO'
}

function Get-Status([string]$Path) {
  try {
    $r = Invoke-WebRequest -Uri ($BaseUrl + $Path) -UseBasicParsing -TimeoutSec 15
    return [int]$r.StatusCode
  } catch {
    if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
    return 0
  }
}

function Test-Prereqs {
  Say 'INFO' "SupplyFlow Configuracion - fase $Phase - proyecto '$Project' - raiz $Root - privado $PrivateDir"
  $os = & docker info --format '{{.OSType}}'
  if ($LASTEXITCODE -ne 0) { Stop-Blocked 'Docker Desktop no esta en ejecucion.' }
  if ($os -ne 'linux') { Stop-Blocked "Docker debe usar contenedores Linux (actual: $os)." }
  $ver = (& docker compose version --short) -replace '^v', ''
  try { if ([version]$ver -lt [version]'2.24.4') { Stop-Blocked "Docker Compose $ver < 2.24.4." } }
  catch { Stop-Blocked "No se pudo leer la version de Docker Compose ($ver)." }
  Say 'OK' "Docker (Linux) y Compose $ver"
  foreach ($f in $Files + 'compose.supply-settingswrite.yml' + 'docker/supply-settingswrite/provision.py') {
    if (-not (Test-Path -LiteralPath (Join-Path $Root $f) -PathType Leaf)) { Stop-Blocked "Falta $f en $Root (haz git pull de la rama)." }
  }
  foreach ($s in 'mariadb-root.txt', 'api-db-password.txt') {
    if (-not (Test-Path -LiteralPath (Join-Path $PrivateDir "secrets\$s") -PathType Leaf)) { Stop-Blocked "Falta secrets\$s en $PrivateDir." }
  }
  Say 'OK' 'Secretos de la base presentes (no se muestran)'
  $c = Get-Compose $false
  $null = & docker @c --profile dev config --quiet
  if ($LASTEXITCODE -ne 0) { Stop-Blocked 'La composicion actual no es valida (falta un montaje o un secreto).' }
  Say 'OK' ("Composicion actual valida ({0} archivos)" -f $Files.Count)
  $db = & docker ps --filter "label=com.docker.compose.project=$Project" --filter 'label=com.docker.compose.service=db' --format '{{.State}}'
  if ("$db" -ne 'running') { Stop-Blocked "El contenedor db del proyecto '$Project' no esta en marcha (estado: '$db'). Arranca SupplyFlow y repite." }
  Say 'OK' 'Base de datos en marcha'
}

function Test-Backup([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
  $item = Get-Item -LiteralPath $Path
  if ($item.Length -le 0) { return $false }
  $fs = [IO.File]::OpenRead($Path)
  try {
    $n = [int][Math]::Min(512, $fs.Length)
    $null = $fs.Seek(-$n, [IO.SeekOrigin]::End)
    $buf = New-Object byte[] $n
    $null = $fs.Read($buf, 0, $n)
    $tail = [Text.Encoding]::ASCII.GetString($buf)
  } finally { $fs.Close() }
  return $tail.Contains('Dump completed')
}

function New-Backup {
  $dir = Join-Path $PrivateDir 'backups'
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) { $null = New-Item -ItemType Directory -Path $dir }
  $backup = Join-Path $dir ('antes-settingswrite-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.sql')
  Say 'RUN' "Respaldo previo -> $backup"
  $c = Get-Compose $false
  $null = & docker @c exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --hex-blob --default-character-set=utf8mb4 --result-file=/tmp/antes-settingswrite.sql supplyflow_dev'
  if ($LASTEXITCODE -ne 0) { Stop-Blocked 'El respaldo fallo (mariadb-dump). No se cambio nada.' }
  $id = @(& docker @c ps -q db) | Select-Object -First 1
  if (-not $id) { Stop-Blocked 'No se encontro el contenedor db para copiar el respaldo. No se cambio nada.' }
  $null = & docker cp "${id}:/tmp/antes-settingswrite.sql" $backup
  $copied = $LASTEXITCODE
  $null = & docker @c exec -T db rm -f /tmp/antes-settingswrite.sql
  if ($copied -ne 0 -or -not (Test-Backup $backup)) { Stop-Blocked "El respaldo $backup no se copio completo. No se cambio nada." }
  Say 'OK' ('Respaldo completo: {0} ({1:N1} MB)' -f $backup, ((Get-Item -LiteralPath $backup).Length / 1MB))
  return $backup
}

function New-Secret {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $value = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  Set-Content -LiteralPath $Secret -Value $value -NoNewline -Encoding ascii
  $value = $null
  $ref = Get-Acl -LiteralPath (Join-Path $PrivateDir 'secrets\api-db-password.txt')
  $acl = Get-Acl -LiteralPath $Secret
  $acl.SetSecurityDescriptorSddlForm($ref.GetSecurityDescriptorSddlForm('Access'), 'Access')
  Set-Acl -LiteralPath $Secret -AclObject $acl
  if ((Test-SecretFormat) -ne 'OK') { Stop-Blocked 'No se pudo crear el secreto de settingswrite.' }
  Say 'OK' 'Secreto settingswrite-db-password.txt creado (64 hex; permisos copiados de api-db-password.txt; no se muestra).'
}

function Wait-ApiHealthy {
  $c = Get-Compose $true
  $id = @(& docker @c ps -q api) | Select-Object -First 1
  if (-not $id) { Stop-Blocked 'No se encontro el contenedor api despues de recrearlo.' }
  for ($i = 0; $i -lt 60; $i++) {
    $h = & docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $id
    if ("$h" -eq 'healthy') { Say 'OK' 'api healthy'; return }
    if ("$h" -eq 'unhealthy' -or "$h" -eq 'exited') { Stop-Blocked "La API quedo '$h'. Revisa: docker compose -p $Project logs api --tail 80" }
    Start-Sleep -Seconds 3
  }
  Stop-Blocked 'La API no quedo healthy en 3 minutos.'
}

Test-Prereqs
$secretState = Test-SecretFormat
if ($secretState -eq 'INVALID') { Stop-Blocked "secrets\settingswrite-db-password.txt existe pero no son 64 caracteres hexadecimales. No se cambio nada (ver $Guide, 'Problemas')." }
$account = 'NO_SECRET'
if ($secretState -eq 'OK') {
  Say 'OK' 'Secreto settingswrite presente (no se muestra)'
  $c = Get-Compose $true
  $null = & docker @c --profile dev config --quiet
  if ($LASTEXITCODE -ne 0) { Stop-Blocked 'La composicion con compose.supply-settingswrite.yml no es valida.' }
  $account = Get-AccountState
} else { Say 'INFO' 'Secreto settingswrite pendiente: el guardado de Configuracion no esta habilitado en este equipo.' }
switch ($account) {
  'OK' { Say 'OK' "Cuenta supplyflow_settingswrite_local con 14 permisos ($Grants de tabla + $ColumnGrants de columna)." }
  'MISSING' { Say 'INFO' 'Cuenta supplyflow_settingswrite_local pendiente de crear.' }
  'INCOMPLETE' { Say 'INFO' 'Cuenta supplyflow_settingswrite_local con permisos incompletos: falta provision.' }
}
$api = Get-ApiState
switch ($api) {
  'YES' { Say 'OK' 'La API en marcha ya recibe la cuenta settingswrite.' }
  'NO' { Say 'INFO' 'La API en marcha aun no recibe la cuenta settingswrite (hay que recrear solo api con el overlay).' }
  'NOT_RUNNING' { Say 'INFO' 'El contenedor api no esta en marcha.' }
}

if ($Phase -eq 'Inspect') {
  if ($account -eq 'OK' -and $api -eq 'YES') {
    Say 'OK' 'El guardado de Configuracion ya esta habilitado. Recarga Configuracion con Ctrl+F5.'
  } else {
    Say 'NEXT' 'Para habilitar el guardado (respaldo previo incluido) ejecuta:'
    Write-Host '          powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-Settings.ps1 -Phase Apply -Confirmar'
  }
  exit 0
}

if (-not $Confirmar) { Stop-Blocked 'La fase Apply crea una cuenta SQL y recrea la API: repite con -Confirmar.' }

if ($account -ne 'OK') {
  $backup = New-Backup
  if ($secretState -ne 'OK') { New-Secret; $c = Get-Compose $true; $null = & docker @c --profile dev config --quiet; if ($LASTEXITCODE -ne 0) { Stop-Blocked 'La composicion con compose.supply-settingswrite.yml no es valida.' }; $account = Get-AccountState }
  if ($account -ne 'OK') {
    $r = Invoke-Tool 'provision'
    if ($r.result -ne 'PASS' -or [int]$r.grants -ne $Grants -or [int]$r.column_grants -ne $ColumnGrants) {
      Stop-Blocked "provision: $($r.error_code). No lo repitas sin revisar; el respaldo previo es $backup."
    }
    if ((Get-AccountState) -ne 'OK') { Stop-Blocked 'La cuenta settingswrite no quedo con sus 14 permisos.' }
  }
  Say 'OK' 'Cuenta settingswrite verificada: 14 permisos (sin DELETE).'
}

if ((Get-ApiState) -ne 'YES') {
  Say 'RUN' 'Recreando SOLO el servicio api con todos los overlays (+ compose.supply-settingswrite.yml); los volumenes se conservan.'
  $c = Get-Compose $true
  & docker @c --profile dev up -d --no-deps --force-recreate api
  if ($LASTEXITCODE -ne 0) { Stop-Blocked 'docker compose up api fallo.' }
  Wait-ApiHealthy
  if ((Get-ApiState) -ne 'YES') { Stop-Blocked 'La API recreada no recibe la cuenta settingswrite.' }
}
$health = Get-Status '/api/v1/health'
$anon = Get-Status '/api/v1/settings/write-status'
$cat = Get-Status '/api/v1/recovery/catalogs'
if ($health -ne 200) { Stop-Blocked "GET /api/v1/health respondio $health (se esperaba 200)." }
if ($anon -ne 401 -or $cat -ne 401) { Stop-Blocked "Sin sesion, write-status respondio $anon y recovery/catalogs $cat (se esperaba 401 en ambos)." }
Say 'OK' 'health 200; sin sesion write-status y recovery/catalogs responden 401.'
Say 'DONE' 'Guardado de Configuracion habilitado.'
Write-Host "          1. Con tu sesion de Administrador abre $BaseUrl/api/v1/settings/write-status :"
Write-Host '             debe decir "enabled":true, "code":"OK", "expected_grants":14 y "can_write":true.'
Write-Host '          2. Recarga Configuracion con Ctrl+F5: el aviso verde dice "Datos de MariaDB" y "Guardar" guarda cada pestana.'
Write-Host "          3. Desde ahora el arranque normal agrega compose.supply-settingswrite.yml porque existe su secreto ($Guide)."
exit 0
