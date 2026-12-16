<#
.SYNOPSIS
  SupplyFlow U2 - "Empresa / contratista": la organizacion (contratista activo, p. ej. GRUPO GEREZ) como opcion propia.

.DESCRIPTION
  Fases (cada una se detiene ante cualquier resultado inesperado):
    Inspect  SOLO LECTURA (predeterminada). Docker, archivos Compose, secretos necesarios (sin mostrarlos), base en
             marcha, estado de U2 (u2-db-tools inspect) y de la cuenta useradmin (useradmin-db-tools verify).
    Apply    Requiere -Confirmar. Si U2 falta: respaldo SQL en <privado>\backups\antes-u2-<fecha>.sql (se comprueba que
             termino completo), aplica U2 UNA sola vez y la verifica. Despues amplia la cuenta useradmin de 46 a 47
             permisos (provision) y la verifica. Lo que ya este hecho no se repite.

  No recrea ni reinicia servicios, no borra volumenes ni datos y no muestra contrasenas. Toda la logica SQL corre en
  las herramientas u2-db-tools y useradmin-db-tools (contenedores sin red). Guia: docs/usuarios/EMPRESA_CONTRATISTA.md

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-U2.ps1
  powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-U2.ps1 -Phase Apply -Confirmar
#>
[CmdletBinding()]
param(
  [ValidateSet('Inspect', 'Apply')][string]$Phase = 'Inspect',
  [string]$Root = $PSScriptRoot,
  [string]$PrivateDir = 'C:\Dev\supply-docker-private',
  [string]$Project = 'supply',
  [switch]$Confirmar
)
# Native tools write progress to stderr; never convert it into terminating errors (PS 5.1).
$ErrorActionPreference = 'Continue'
if (-not $Root) { $Root = (Get-Location).Path }
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = $PrivateDir
$Guide = 'docs/usuarios/EMPRESA_CONTRATISTA.md'
$TotalU2 = 47

$Files = @('docker-compose.yml', 'compose.supply-db.yml', 'compose.supply-dev.yml', 'compose.supply-auth.yml',
  'compose.supply-reqwrite.yml', 'compose.supply-recovery.yml', 'compose.supply-dbadmin.yml')
# Same overlays as the running stack (each one only if its secret exists), plus the U2 tool overlay.
foreach ($o in 'catalogwrite', 'useradmin', 'mgmtwrite', 'quotewrite', 'servicewrite', 'powrite', 'receptionwrite', 'invoicewrite', 'settingswrite', 'portal', 'notifywrite') {
  if (Test-Path -LiteralPath (Join-Path $PrivateDir "secrets\$o-db-password.txt") -PathType Leaf) { $Files += "compose.supply-$o.yml" }
}
$Files += 'compose.supply-u2.yml'
# Plain progress, no ANSI: Compose's TTY progress fails on Windows when PowerShell captures native stdout.
$Compose = @('compose', '--progress', 'plain', '--ansi', 'never', '-p', $Project, '--project-directory', $Root)
foreach ($f in $Files) { $Compose += @('-f', (Join-Path $Root $f)) }

function Say([string]$Status, [string]$Text) { Write-Host ('[{0,-7}] {1}' -f $Status, $Text) }
function Stop-Blocked([string]$Text) {
  Say 'BLOCKED' $Text
  Write-Host 'Detenido. Comparte esta salida (no contiene contrasenas).'
  exit 1
}

# Runs a tool (u2-db-tools / useradmin-db-tools) and returns its JSON report (the last JSON line it prints).
function Invoke-Tool([string]$ToolProfile, [string]$Service, [string]$Action) {
  Say 'RUN' "$Service $Action"
  $lines = & docker @Compose --profile $ToolProfile run --rm $Service $Action
  $code = $LASTEXITCODE
  $last = @($lines | Where-Object { ($_ -is [string]) -and $_.TrimStart().StartsWith('{') }) | Select-Object -Last 1
  $json = $null
  if ($last) {
    Write-Host "          $last"
    try { $json = $last | ConvertFrom-Json } catch { $json = $null }
  }
  if (-not $json) { Stop-Blocked "$Service $Action no devolvio un reporte JSON (codigo $code). Revisa que Docker y la base esten en marcha." }
  return $json
}

function Test-Prereqs {
  Say 'INFO' "SupplyFlow U2 - fase $Phase - proyecto '$Project' - raiz $Root - privado $PrivateDir"
  $os = & docker info --format '{{.OSType}}'
  if ($LASTEXITCODE -ne 0) { Stop-Blocked 'Docker Desktop no esta en ejecucion.' }
  if ($os -ne 'linux') { Stop-Blocked "Docker debe usar contenedores Linux (actual: $os)." }
  $ver = (& docker compose version --short) -replace '^v', ''
  try { if ([version]$ver -lt [version]'2.24.4') { Stop-Blocked "Docker Compose $ver < 2.24.4." } }
  catch { Stop-Blocked "No se pudo leer la version de Docker Compose ($ver)." }
  Say 'OK' "Docker (Linux) y Compose $ver"
  foreach ($f in $Files) { if (-not (Test-Path -LiteralPath (Join-Path $Root $f) -PathType Leaf)) { Stop-Blocked "Falta $f en $Root (haz git pull de la rama)." } }
  foreach ($s in 'mariadb-root.txt', 'useradmin-db-password.txt') {
    if (-not (Test-Path -LiteralPath (Join-Path $PrivateDir "secrets\$s") -PathType Leaf)) {
      if ($s -eq 'useradmin-db-password.txt') { Stop-Blocked 'Falta secrets\useradmin-db-password.txt: la cuenta useradmin (Usuarios y roles) no esta habilitada en este equipo (docs/usuarios/SEGUNDO_MASTER_ADMIN.md).' }
      Stop-Blocked "Falta secrets\$s en $PrivateDir."
    }
  }
  Say 'OK' 'Secretos de la base y de useradmin presentes (no se muestran)'
  $null = & docker @Compose --profile dev config --quiet
  if ($LASTEXITCODE -ne 0) { Stop-Blocked 'La composicion de archivos no es valida (falta un montaje o un secreto).' }
  Say 'OK' ("Composicion valida ({0} archivos, incluye compose.supply-u2.yml)" -f $Files.Count)
  $db = & docker ps --filter "label=com.docker.compose.project=$Project" --filter 'label=com.docker.compose.service=db' --format '{{.State}}'
  if ("$db" -ne 'running') { Stop-Blocked "El contenedor db del proyecto '$Project' no esta en marcha (estado: '$db'). Arranca SupplyFlow y repite." }
  Say 'OK' 'Base de datos en marcha'
}

# State of U2: 'U2_PENDING' or 'U2_APPLIED'; anything else stops.
function Get-U2State {
  $r = Invoke-Tool 'u2-tools' 'u2-db-tools' 'inspect'
  if ($r.result -ne 'PASS') {
    if ($r.error_code -eq 'U1_REQUIRED') { Stop-Blocked "U2 exige U1: aplica antes la migracion U1 (seccion 'Activacion de U1' de $Guide)." }
    Stop-Blocked "u2-db-tools inspect: $($r.error_code). No se aplico nada."
  }
  if ($r.status -notin @('U2_PENDING', 'U2_APPLIED')) { Stop-Blocked "Estado de U2 inesperado: $($r.status)." }
  return [string]$r.status
}

# State of useradmin: 'OK' (47 with U2), 'BASE' (46, U2 not applied yet) or 'INCOMPLETE' (U2 applied, permission missing).
function Get-UserAdminState {
  $r = Invoke-Tool 'useradmin-tools' 'useradmin-db-tools' 'verify'
  if ($r.result -eq 'PASS') {
    if ($r.u2_people_contractor_organization -eq $true -and [int]$r.total -eq $TotalU2) { return 'OK' }
    if ($r.u2_people_contractor_organization -eq $false) { return 'BASE' }
    Stop-Blocked "useradmin verify: total $($r.total) inesperado."
  }
  if ($r.error_code -eq 'PRIVILEGES_INCOMPLETE') { return 'INCOMPLETE' }
  Stop-Blocked "useradmin-db-tools verify: $($r.error_code). No se cambio ningun permiso."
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
  $backup = Join-Path $dir ('antes-u2-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.sql')
  Say 'RUN' "Respaldo previo -> $backup"
  $null = & docker @Compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --hex-blob --default-character-set=utf8mb4 --result-file=/tmp/antes-u2.sql supplyflow_dev'
  if ($LASTEXITCODE -ne 0) { Stop-Blocked 'El respaldo fallo (mariadb-dump). No se aplico nada.' }
  $id = @(& docker @Compose ps -q db) | Select-Object -First 1
  if (-not $id) { Stop-Blocked 'No se encontro el contenedor db para copiar el respaldo. No se aplico nada.' }
  $null = & docker cp "${id}:/tmp/antes-u2.sql" $backup
  $copied = $LASTEXITCODE
  $null = & docker @Compose exec -T db rm -f /tmp/antes-u2.sql
  if ($copied -ne 0 -or -not (Test-Backup $backup)) { Stop-Blocked "El respaldo $backup no se copio completo. No se aplico nada." }
  Say 'OK' ('Respaldo completo: {0} ({1:N1} MB)' -f $backup, ((Get-Item -LiteralPath $backup).Length / 1MB))
  return $backup
}

Test-Prereqs
$u2 = Get-U2State
if ($u2 -eq 'U2_PENDING') { Say 'INFO' 'U2 pendiente: la organizacion aun no es una opcion propia en Empresa / contratista.' }
else { Say 'OK' 'U2 ya aplicada en la base.' }
$ua = Get-UserAdminState
switch ($ua) {
  'OK' { Say 'OK' "useradmin con $TotalU2 permisos (incluye el de U2)." }
  'BASE' { Say 'INFO' 'useradmin con 46 permisos: se ampliara a 47 despues de aplicar U2.' }
  'INCOMPLETE' { Say 'INFO' "useradmin sin el permiso de U2: falta provision (46 -> $TotalU2)." }
}

if ($Phase -eq 'Inspect') {
  if ($u2 -eq 'U2_APPLIED' -and $ua -eq 'OK') {
    Say 'OK' 'U2 ya esta activa. Recarga la pagina con Ctrl+F5 y elige la organizacion en la ficha de cada persona.'
  } else {
    Say 'NEXT' 'Para activar U2 (respaldo previo incluido) ejecuta:'
    Write-Host '          powershell -ExecutionPolicy Bypass -File .\SupplyFlow-Activate-U2.ps1 -Phase Apply -Confirmar'
  }
  exit 0
}

if (-not $Confirmar) { Stop-Blocked 'La fase Apply cambia la base (U2 y un permiso de useradmin): repite con -Confirmar.' }

if ($u2 -eq 'U2_PENDING') {
  $backup = New-Backup
  $r = Invoke-Tool 'u2-tools' 'u2-db-tools' 'apply'
  if ($r.result -ne 'PASS' -or $r.status -notin @('U2_APPLIED', 'ALREADY_APPLIED')) {
    Stop-Blocked "apply no termino bien ($($r.error_code)). NO lo repitas. El respaldo previo es $backup."
  }
  Say 'OK' 'U2 aplicada (mismas personas, tablas, llaves y permisos; +1 CHECK).'
}
$r = Invoke-Tool 'u2-tools' 'u2-db-tools' 'verify'
if ($r.result -ne 'PASS' -or $r.status -ne 'U2_VERIFIED') { Stop-Blocked "u2-db-tools verify: $($r.error_code)." }
Say 'OK' 'U2 verificada.'

$ua = Get-UserAdminState
if ($ua -ne 'OK') {
  $r = Invoke-Tool 'useradmin-tools' 'useradmin-db-tools' 'provision'
  if ($r.result -ne 'PASS' -or [int]$r.total -ne $TotalU2 -or $r.u2_people_contractor_organization -ne $true) {
    Stop-Blocked "useradmin provision: $($r.error_code)$(if ($r.total) { " total $($r.total)" })."
  }
  if ((Get-UserAdminState) -ne 'OK') { Stop-Blocked "useradmin no quedo con $TotalU2 permisos." }
}
Say 'OK' "useradmin verificada: $TotalU2 permisos (26 de tabla + 21 de columna)."
Say 'DONE' 'U2 activa. No hace falta recrear la API.'
Write-Host '          1. Con tu sesion de Master Admin abre http://localhost:8080/api/v1/users/companies :'
Write-Host '             debe mostrar "organization_option":{"enabled":true,"code":"OK","migration":"U2_APPLIED"}.'
Write-Host '          2. Recarga Usuarios y roles con Ctrl+F5.'
Write-Host '          3. En la ficha de cada persona de la organizacion elige "<organizacion> (contratista activo)" y guarda;'
Write-Host '             hasta entonces todas siguen en "Sin empresa especifica / uso general".'
exit 0
