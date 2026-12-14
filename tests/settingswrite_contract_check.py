#!/usr/bin/env python3
"""Cuenta settingswrite (Configuración · guardar las pestañas 1 a 5) · el contrato de permisos del diagnóstico de la API
(SettingsWriteRepository::GRANTS y ::COLUMN_GRANTS) debe ser idéntico al que concede docker/supply-settingswrite/provision.py (leído
por AST, sin ejecutarlo); el repositorio no borra nada, solo actualiza las columnas concedidas de organization_settings, nunca
modifica una versión anterior de la política de aprobación (solo inserta la siguiente) y no toca ninguna otra tabla de negocio.
También comprueba que el overlay compose.supply-settingswrite.yml monte el secreto correcto y que las herramientas de arranque
(SupplyFlow-Activate-Settings.ps1, SupplyFlow-Activate-U2.ps1, SupplyFlow-Restore-INT03.ps1) incluyan el overlay.
Estático: no se conecta a nada.
Uso: python3 tests/settingswrite_contract_check.py
"""
import ast, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
read = lambda *p: open(os.path.join(ROOT, *p), encoding='utf8').read()
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
prov, cols, consts = {}, {}, {}
for node in ast.parse(read('docker', 'supply-settingswrite', 'provision.py')).body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        name = node.targets[0].id
        if name.endswith('_TABLES') and name != 'TABLES_EXPECTED':
            prov[name[:-7]] = set() if isinstance(node.value, ast.Call) else set(ast.literal_eval(node.value))
        elif name == 'UPDATE_COLUMNS':
            cols = {t: set(c) for t, c in ast.literal_eval(node.value).items()}
        elif name in ('USER', 'SECRET_FILE', 'TABLES_EXPECTED'):
            consts[name] = ast.literal_eval(node.value)
expected = {(t, p) for p, ts in prov.items() for t in ts}
expected_cols = {(t, c) for t, cs in cols.items() for c in cs}
php = read('backend', 'app', 'Libraries', 'SettingsWriteRepository.php')
g = re.search(r'public const GRANTS = \[(.*?)\n    \];', php, re.S)
c = re.search(r'public const COLUMN_GRANTS = \[(.*?)\n    \];', php, re.S)
check('GRANTS y COLUMN_GRANTS existen en el PHP', g and c)
grants = {(t, p) for p, ts in re.findall(r"'(SELECT|INSERT|UPDATE|DELETE)' => \[([^\]]*)\]", g.group(1)) for t in re.findall(r"'([a-z_]+)'", ts)} if g else set()
gcols = {(t, x) for t, xs in re.findall(r"'([a-z_]+)' => \[([^\]]*)\]", c.group(1)) for x in re.findall(r"'([a-z_]+)'", xs)} if c else set()
check('provision.py concede 11 permisos de tabla y 3 de columna (14)', len(expected) == 11 and len(expected_cols) == 3, f'{len(expected)} / {len(expected_cols)}')
check('GRANTS del PHP = permisos de tabla de provision.py', grants == expected, f'faltan en PHP: {sorted(expected - grants)} · sobran: {sorted(grants - expected)}')
check('COLUMN_GRANTS del PHP = UPDATE por columna de provision.py', gcols == expected_cols, f'faltan: {sorted(expected_cols - gcols)} · sobran: {sorted(gcols - expected_cols)}')
check('cuenta, secreto y tablas esperadas (77 o 78)', consts.get('USER') == 'supplyflow_settingswrite_local' and consts.get('SECRET_FILE') == 'settingswrite-db-password.txt'
      and set(consts.get('TABLES_EXPECTED', ())) == {77, 78}, str(consts))
check('sin DELETE ni privilegios fuera de SELECT/INSERT/UPDATE', not prov.get('DELETE') and set(prov) <= {'SELECT', 'INSERT', 'UPDATE', 'DELETE'}, str(prov.get('DELETE')))
check('UPDATE de tabla completa solo en idempotency_keys', prov.get('UPDATE') == {'idempotency_keys'}, str(prov.get('UPDATE')))
check('UPDATE por columna solo en organization_settings (settings_json, updated_at, updated_by)',
      cols == {'organization_settings': {'settings_json', 'updated_at', 'updated_by'}}, str(cols))
check('INSERT solo en grupos de configuración, versión de política, logotipo, bitácora e idempotencia',
      prov.get('INSERT') == {'approval_policy_versions', 'audit_events', 'files', 'idempotency_keys', 'organization_settings'}, str(prov.get('INSERT')))
check('SELECT solo en lo que lee el guardado', prov.get('SELECT') == {'approval_policy_versions', 'currencies', 'files', 'idempotency_keys', 'organization_settings'}, str(prov.get('SELECT')))
check('versiones de la política sin UPDATE (las anteriores no cambian)', 'approval_policy_versions' not in (prov.get('UPDATE', set()) | set(cols)))
check('sin acceso a organizations, users, roles ni tablas comerciales',
      not ({'organizations', 'users', 'people', 'roles', 'role_permissions', 'customer_quotes', 'customer_quote_versions', 'purchase_orders', 'requisitions', 'invoices'}
           & set().union(*prov.values())), '')
code = re.sub(r'/\*.*?\*/|//[^\n]*', '', php, flags=re.S)
updates = set(re.findall(r'UPDATE\s+`?([a-z_]+)`?\s+SET', code))
check('el repositorio solo actualiza idempotency_keys y organization_settings', updates == {'idempotency_keys', 'organization_settings'}, str(updates))
set_cols = set()
for body in re.findall(r'UPDATE\s+organization_settings\s+SET\s+(.*?)\s+WHERE', code, re.S):
    set_cols |= {('organization_settings', x) for x in re.findall(r'`?([a-z_]+)`?\s*=', body)}
check('cada columna que actualiza tiene su permiso y cada permiso se usa', set_cols == expected_cols, f'{sorted(set_cols)}')
check('el repositorio no borra nada (sin DELETE)', not re.search(r'\bDELETE\s+FROM\b', code), '')
inserts = set(re.findall(r'INSERT\s+(?:IGNORE\s+)?INTO\s+`?([a-z_]+)', code))
check('cada INSERT del repositorio está concedido y cada INSERT concedido se usa', inserts == prov.get('INSERT', set()), f'{sorted(inserts)}')
check('reglas del servidor presentes (versión, idempotencia, formato, logotipo, cuenta)',
      all(f"'{x}'" in code for x in ('IDEMPOTENCY_CONFLICT', 'IDEMPOTENCY_PENDING', 'BUSY', 'SETTINGS_FORMAT', 'LOGO_CONFLICT', 'LOGO_REQUIRED', 'SETTINGS_WRITE_NOT_PROVISIONED'))
      and 'SettingsStale(' in code and 'GET_LOCK' in code and 'begin_transaction' in code, '')
ctl = read('backend', 'app', 'Controllers', 'SettingsWriteController.php')
check('controlador: sesión con edición, CSRF, If-Match, Idempotency-Key y tipos de contenido',
      all(x in ctl for x in ('ModuleAccess::canWrite', 'csrfValid', 'IF_MATCH_REQUIRED', 'IDEMPOTENCY_REQUIRED', 'MULTIPART_REQUIRED', 'JSON_REQUIRED', 'LOGO_TOO_LARGE')), '')
routes = read('backend', 'app', 'Config', 'Routes.php')
check('rutas: write-status (GET) y las 5 pestañas (POST)', "api/v1/settings/write-status', 'SettingsWriteController::writeStatus'" in routes
      and "api/v1/settings/(identity|parameters|approvals|conditions|email)', 'SettingsWriteController::save/$1'" in routes, '')
overlay = read('compose.supply-settingswrite.yml')
check('overlay: usuario, secreto y herramienta de aprovisionamiento', 'SETTINGSWRITE_DB_USERNAME: supplyflow_settingswrite_local' in overlay
      and 'SETTINGSWRITE_DB_PASSWORD_FILE: /run/secrets/settingswrite_db_password' in overlay and 'secrets/settingswrite-db-password.txt' in overlay
      and 'settingswrite-db-tools' in overlay and 'network_mode: none' in overlay, '')
for ps in ('SupplyFlow-Activate-Settings.ps1', 'SupplyFlow-Activate-U2.ps1', 'SupplyFlow-Restore-INT03.ps1'):
    check(f'{ps}: incluye el overlay settingswrite', os.path.exists(os.path.join(ROOT, ps)) and 'settingswrite' in read(ps), '')
check('CLAUDE.md: arranque con el overlay settingswrite', 'compose.supply-settingswrite.yml' in read('CLAUDE.md'), '')

w = max(len(n) for n, _, _ in results)
for n, ok, dd in results:
    print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else dd}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nsettingswrite (contrato): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
