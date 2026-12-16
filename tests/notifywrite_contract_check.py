#!/usr/bin/env python3
"""Cuenta notifywrite (Campana · avisos propios y marcar como leídas, 17 dic 2026) · el contrato de permisos del diagnóstico de la API
(NotificationWriteRepository::GRANTS y ::COLUMN_GRANTS) debe ser idéntico al que concede docker/supply-notifywrite/provision.py (leído
por AST, sin ejecutarlo); el repositorio no borra nada, solo inserta notificaciones cuyo destinatario y remitente son el usuario en
sesión y solo actualiza is_read/read_at de las notificaciones del propio destinatario. También comprueba el overlay
compose.supply-notifywrite.yml, que los scripts que recrean la API incluyan el overlay y que CLAUDE.md lo documente.
Estático: no se conecta a nada.
Uso: python3 tests/notifywrite_contract_check.py
"""
import ast, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
read = lambda *p: open(os.path.join(ROOT, *p), encoding='utf8').read()
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
prov, cols, consts = {}, {}, {}
for node in ast.parse(read('docker', 'supply-notifywrite', 'provision.py')).body:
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
php = read('backend', 'app', 'Libraries', 'NotificationWriteRepository.php')
g = re.search(r'public const GRANTS = \[(.*?)\n    \];', php, re.S)
c = re.search(r'public const COLUMN_GRANTS = \[(.*?)\n    \];', php, re.S)
check('GRANTS y COLUMN_GRANTS existen en el PHP', g and c)
grants = {(t, p) for p, ts in re.findall(r"'(SELECT|INSERT|UPDATE|DELETE)' => \[([^\]]*)\]", g.group(1)) for t in re.findall(r"'([a-z_]+)'", ts)} if g else set()
gcols = {(t, x) for t, xs in re.findall(r"'([a-z_]+)' => \[([^\]]*)\]", c.group(1)) for x in re.findall(r"'([a-z_]+)'", xs)} if c else set()
check('provision.py concede 5 permisos de tabla y 2 de columna (7)', len(expected) == 5 and len(expected_cols) == 2, f'{len(expected)} / {len(expected_cols)}')
check('GRANTS del PHP = permisos de tabla de provision.py', grants == expected, f'faltan en PHP: {sorted(expected - grants)} · sobran: {sorted(grants - expected)}')
check('COLUMN_GRANTS del PHP = UPDATE por columna de provision.py', gcols == expected_cols, f'faltan: {sorted(expected_cols - gcols)} · sobran: {sorted(gcols - expected_cols)}')
check('cuenta, secreto y tablas esperadas (77 o 78)', consts.get('USER') == 'supplyflow_notifywrite_local' and consts.get('SECRET_FILE') == 'notifywrite-db-password.txt'
      and set(consts.get('TABLES_EXPECTED', ())) == {77, 78}, str(consts))
check('sin DELETE', not prov.get('DELETE'), str(prov.get('DELETE')))
check('SELECT e INSERT solo en notifications e idempotency_keys', prov.get('SELECT') == {'idempotency_keys', 'notifications'} and prov.get('INSERT') == {'idempotency_keys', 'notifications'}, str(prov))
check('UPDATE de tabla completa solo en idempotency_keys', prov.get('UPDATE') == {'idempotency_keys'}, str(prov.get('UPDATE')))
check('UPDATE por columna solo de notifications (is_read, read_at)', cols == {'notifications': {'is_read', 'read_at'}}, str(cols))
code = re.sub(r'/\*.*?\*/|//[^\n]*', '', php, flags=re.S)
updates = set(re.findall(r'UPDATE\s+`?([a-z_]+)`?\s+SET', code))
check('el repositorio solo actualiza idempotency_keys y notifications', updates == {'idempotency_keys', 'notifications'}, str(updates))
set_cols = set()
for body in re.findall(r'UPDATE\s+notifications\s+SET\s+(.*?)\s+WHERE', code, re.S):
    set_cols |= {('notifications', x) for x in re.findall(r'`?([a-z_]+)`?\s*=', body)}
check('cada columna que actualiza tiene su permiso y cada permiso se usa', set_cols == expected_cols, f'{sorted(set_cols)}')
wheres = re.findall(r'UPDATE\s+notifications\s+SET\s+.*?\s+WHERE\s+(.*?)[\'"]', code, re.S)
check('marcar como leídas filtra SIEMPRE por organización y destinatario', wheres and all('organization_id=?' in w and 'recipient_user_id=?' in w for w in wheres), str(wheres))
check('el repositorio no borra nada (sin DELETE)', not re.search(r'\bDELETE\s+FROM\b', code), '')
inserts = set(re.findall(r'INSERT\s+(?:IGNORE\s+)?INTO\s+`?([a-z_]+)', code))
check('cada INSERT del repositorio está concedido y cada INSERT concedido se usa', inserts == prov.get('INSERT', set()), f'{sorted(inserts)}')
ins = re.search(r"INSERT INTO notifications \((.*?)\) VALUES \((.*?)\)',\s*\[(.*?)\]", code, re.S)
check('el aviso se inserta con destinatario = remitente = usuario en sesión y sin documento ligado', ins and 'recipient_user_id,sender_user_id,entity_id' in ins.group(1)
      and ins.group(3).replace(' ', '').startswith('$org,$public,$actor,$actor,') and ',NULL,' in ins.group(2).replace(' ', ''), ins.group(0)[:200] if ins else '')
check('reglas del servidor presentes (idempotencia, límite, transacción, cuenta)',
      all(f"'{x}'" in code for x in ('IDEMPOTENCY_CONFLICT', 'IDEMPOTENCY_PENDING', 'TOO_MANY_NOTICES', 'NOTIFY_WRITE_NOT_PROVISIONED')) and 'begin_transaction' in code, '')
ctl = read('backend', 'app', 'Controllers', 'NotificationController.php')
check('controlador: sesión, CSRF, JSON, Idempotency-Key y sin destinatario en la entrada',
      all(x in ctl for x in ('guardUser', 'csrfValid', 'JSON_REQUIRED', 'IDEMPOTENCY_REQUIRED', "(int) $this->actor['id']")) and 'recipient' not in read('backend', 'app', 'Libraries', 'NotificationWriteInput.php'), '')
routes = read('backend', 'app', 'Config', 'Routes.php')
check('rutas: write-status (GET), aviso (POST) y marcar como leídas (POST)', "api/v1/notifications/write-status', 'NotificationController::writeStatus'" in routes
      and "$routes->post('api/v1/notifications', 'NotificationController::create')" in routes and "api/v1/notifications/read', 'NotificationController::markRead'" in routes, '')
overlay = read('compose.supply-notifywrite.yml')
check('overlay: usuario, secreto y herramienta de aprovisionamiento sin red', 'NOTIFYWRITE_DB_USERNAME: supplyflow_notifywrite_local' in overlay
      and 'NOTIFYWRITE_DB_PASSWORD_FILE: /run/secrets/notifywrite_db_password' in overlay and 'secrets/notifywrite-db-password.txt' in overlay
      and 'notifywrite-db-tools' in overlay and 'network_mode: none' in overlay, '')
for ps in ('SupplyFlow-Activate-Notifications.ps1', 'SupplyFlow-Activate-Settings.ps1', 'SupplyFlow-Activate-Portal.ps1', 'SupplyFlow-Activate-U2.ps1', 'SupplyFlow-Restore-INT03.ps1'):
    check(f'{ps}: incluye el overlay notifywrite', os.path.exists(os.path.join(ROOT, ps)) and 'notifywrite' in read(ps), '')
act = read('SupplyFlow-Activate-Notifications.ps1')
check('activación: 5 + 2 permisos, respaldo previo, -Confirmar y recrea solo api con todos los overlays',
      '$Grants = 5' in act and '$ColumnGrants = 2' in act and 'New-Backup' in act and '$Confirmar' in act and '--no-deps --force-recreate api' in act
      and all(f"'{o}'" in act for o in ('catalogwrite', 'useradmin', 'mgmtwrite', 'quotewrite', 'servicewrite', 'powrite', 'receptionwrite', 'invoicewrite', 'settingswrite', 'portal')), '')
check('activación: solo ASCII (PowerShell 5.1)', all(ord(ch) < 128 for ch in act), '')
check('CLAUDE.md: arranque con el overlay notifywrite', 'compose.supply-notifywrite.yml' in read('CLAUDE.md'), '')

w = max(len(n) for n, _, _ in results)
for n, ok, dd in results:
    print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else dd}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nnotifywrite (contrato): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
