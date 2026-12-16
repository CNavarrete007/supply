#!/usr/bin/env python3
"""Cuenta portal (Portal del Cliente: clave de acceso generada por el sistema y sesión del cliente en /portal) · el contrato de permisos
del diagnóstico de la API (ClientPortalAccessRepository::GRANTS y ::COLUMN_GRANTS) debe ser idéntico al que concede
docker/supply-portal/provision.py (leído por AST, sin ejecutarlo); el repositorio no borra nada, solo actualiza las columnas concedidas
(interruptor del portal, revocación/uso de la clave y cierre de sesiones del portal) y nunca guarda la clave en claro. También
comprueba el overlay compose.supply-portal.yml, las rutas, el script de activación y que las herramientas de arranque lo incluyan.
Estático: no se conecta a nada.
Uso: python3 tests/portal_contract_check.py
"""
import ast, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
read = lambda *p: open(os.path.join(ROOT, *p), encoding='utf8').read()
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
prov, cols, consts = {}, {}, {}
for node in ast.parse(read('docker', 'supply-portal', 'provision.py')).body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        name = node.targets[0].id
        if name.endswith('_TABLES') and name != 'TABLES_EXPECTED':
            prov[name[:-7]] = set() if isinstance(node.value, ast.Call) else set(ast.literal_eval(node.value))
        elif name == 'UPDATE_COLUMNS':
            cols = {t: set(c) for t, c in ast.literal_eval(node.value).items()}
        elif name in ('USER', 'SECRET_FILE', 'TABLES_EXPECTED', 'LOCK_NAME'):
            consts[name] = ast.literal_eval(node.value)
expected = {(t, p) for p, ts in prov.items() for t in ts}
expected_cols = {(t, c) for t, cs in cols.items() for c in cs}
php = read('backend', 'app', 'Libraries', 'ClientPortalAccessRepository.php')
g = re.search(r'public const GRANTS = \[(.*?)\n    \];', php, re.S)
c = re.search(r'public const COLUMN_GRANTS = \[(.*?)\n    \];', php, re.S)
check('GRANTS y COLUMN_GRANTS existen en el PHP', g and c)
grants = {(t, p) for p, ts in re.findall(r"'(SELECT|INSERT|UPDATE|DELETE)' => \[([^\]]*)\]", g.group(1)) for t in re.findall(r"'([a-z_]+)'", ts)} if g else set()
gcols = {(t, x) for t, xs in re.findall(r"'([a-z_]+)' => \[([^\]]*)\]", c.group(1)) for x in re.findall(r"'([a-z_]+)'", xs)} if c else set()
check('provision.py concede 10 permisos de tabla y 6 de columna (16)', len(expected) == 10 and len(expected_cols) == 6, f'{len(expected)} / {len(expected_cols)}')
check('GRANTS del PHP = permisos de tabla de provision.py', grants == expected, f'faltan en PHP: {sorted(expected - grants)} · sobran: {sorted(grants - expected)}')
check('COLUMN_GRANTS del PHP = UPDATE por columna de provision.py', gcols == expected_cols, f'faltan: {sorted(expected_cols - gcols)} · sobran: {sorted(gcols - expected_cols)}')
check('cuenta, secreto, candado y tablas esperadas (77 o 78)', consts.get('USER') == 'supplyflow_portal_local' and consts.get('SECRET_FILE') == 'portal-db-password.txt'
      and consts.get('LOCK_NAME') == 'supplyflow_portal_provision_v1' and set(consts.get('TABLES_EXPECTED', ())) == {77, 78}, str(consts))
check('sin DELETE', not prov.get('DELETE'), str(prov.get('DELETE')))
check('UPDATE de tabla completa solo en idempotency_keys', prov.get('UPDATE') == {'idempotency_keys'}, str(prov.get('UPDATE')))
check('UPDATE por columna: interruptor del portal, revocación/uso de la clave y cierre de sesiones del portal',
      cols == {'clients': {'portal_enabled', 'portal_locked'}, 'portal_access_tokens': {'revoked_at', 'last_used_at'}, 'auth_sessions': {'revoked_at', 'revocation_reason'}}, str(cols))
check('INSERT solo en claves, sesiones, bitácora e idempotencia', prov.get('INSERT') == {'audit_events', 'auth_sessions', 'idempotency_keys', 'portal_access_tokens'}, str(prov.get('INSERT')))
check('SELECT solo en lo que lee el portal', prov.get('SELECT') == {'auth_sessions', 'business_entities', 'clients', 'idempotency_keys', 'portal_access_tokens'}, str(prov.get('SELECT')))
check('sin acceso a users, roles, organizations ni tablas comerciales',
      not ({'organizations', 'users', 'people', 'roles', 'role_permissions', 'customer_quotes', 'purchase_orders', 'requisitions', 'invoices', 'deliveries', 'files'}
           & set().union(*prov.values())), '')
code = re.sub(r'/\*.*?\*/|//[^\n]*', '', php, flags=re.S)
updates = set(re.findall(r'UPDATE\s+`?([a-z_]+)`?\s+SET', code))
check('el repositorio solo actualiza idempotency_keys, clients, portal_access_tokens y auth_sessions', updates == {'idempotency_keys', 'clients', 'portal_access_tokens', 'auth_sessions'}, str(updates))
set_cols = set()
for table, body in re.findall(r'UPDATE\s+(clients|portal_access_tokens|auth_sessions)\s+SET\s+(.*?)\s+WHERE', code, re.S):
    set_cols |= {(table, x) for x in re.findall(r'`?([a-z_]+)`?\s*=', body)}
check('cada columna que actualiza tiene su permiso y cada permiso se usa', set_cols == expected_cols, f'{sorted(set_cols)}')
check('el repositorio no borra nada (sin DELETE)', not re.search(r'\bDELETE\s+FROM\b', code), '')
inserts = set(re.findall(r'INSERT\s+(?:IGNORE\s+)?INTO\s+`?([a-z_]+)', code))
check('cada INSERT del repositorio está concedido y cada INSERT concedido se usa', inserts == prov.get('INSERT', set()), f'{sorted(inserts)}')
check('clave: generada por el sistema (random_int), huella Argon2id (sodium), sin vencimiento y comparación en tiempo constante',
      'random_int(' in code and 'sodium_crypto_pwhash(' in code and 'SODIUM_CRYPTO_PWHASH_ALG_ARGON2ID13' in code and "'9999-12-31 23:59:59.000000'" in code and 'hash_equals(' in code, '')
check('la clave no se guarda en la respuesta idempotente (se agrega solo a la respuesta en curso)', re.search(r"\$this->finish\([^;]*\$response\)", code) and "'key' =>" in code, '')
ctl = read('backend', 'app', 'Controllers', 'ClientPortalAccessController.php')
check('controlador interno: Master Admin, CSRF, JSON, Idempotency-Key y clave no escrita', all(x in ctl for x in ('ModuleAccess::isMaster', 'csrfValid', 'JSON_REQUIRED', 'IDEMPOTENCY_KEY_REQUIRED', 'La clave la genera el sistema')), '')
pub = read('backend', 'app', 'Controllers', 'ClientPortalController.php')
check('controlador público: cookie HttpOnly SameSite=Strict, CSRF, límite de intentos y mensaje genérico',
      all(x in pub for x in ("'httponly' => true", "'samesite' => 'Strict'", 'csrfValid', 'TOO_MANY_ATTEMPTS', 'INVALID_CREDENTIALS')), '')
auth = read('backend', 'app', 'Controllers', 'AuthController.php')
check('acceso interno: la comprobación previa del límite de intentos no reinicia el contador', 'function attempt(string $email, ?bool $failed)' in auth and 'attempt($email, null)' in auth, '')
routes = read('backend', 'app', 'Config', 'Routes.php')
check('rutas: estado/clave/deshabilitar (Clientes) y acceso del cliente', all(x in routes for x in (
    "api/v1/catalogs/clients/(:segment)/portal'", "api/v1/catalogs/clients/(:segment)/portal/key'", "api/v1/catalogs/clients/(:segment)/portal/disable'",
    "api/v1/portal/client/login'", "api/v1/portal/client/logout'", "api/v1/portal/client/session'", "api/v1/portal/client/me'")), '')
overlay = read('compose.supply-portal.yml')
check('overlay: usuario, secreto y herramienta sin red', 'PORTAL_DB_USERNAME: supplyflow_portal_local' in overlay and 'PORTAL_DB_PASSWORD_FILE: /run/secrets/portal_db_password' in overlay
      and 'secrets/portal-db-password.txt' in overlay and 'portal-db-tools' in overlay and 'network_mode: none' in overlay, '')
act = read('SupplyFlow-Activate-Portal.ps1')
check('SupplyFlow-Activate-Portal.ps1: Inspect/Apply -Confirmar, respaldo, 10+6 permisos y recrea solo api',
      all(x in act for x in ("ValidateSet('Inspect', 'Apply')", '[switch]$Confirmar', 'New-Backup', '$Grants = 10', '$ColumnGrants = 6', '--no-deps --force-recreate api', "'settingswrite'")), '')
for ps in ('SupplyFlow-Activate-Settings.ps1', 'SupplyFlow-Activate-U2.ps1', 'SupplyFlow-Restore-INT03.ps1'):
    check(f'{ps}: incluye el overlay del portal', "'portal'" in read(ps) or 'compose.supply-portal.yml' in read(ps), '')
check('CLAUDE.md: arranque con el overlay del portal', 'compose.supply-portal.yml' in read('CLAUDE.md'), '')
check('guía docs/clientes/PORTAL_CLIENTE.md', os.path.exists(os.path.join(ROOT, 'docs', 'clientes', 'PORTAL_CLIENTE.md')), '')

w = max(len(n) for n, _, _ in results)
for n, ok, dd in results:
    print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else dd}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nportal (contrato): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
