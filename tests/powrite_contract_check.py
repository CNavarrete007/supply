#!/usr/bin/env python3
"""Cuenta powrite (Órdenes de Compra · solicitud de modificación y firma «Compró / Comprador») · el contrato de permisos del diagnóstico de la API
(PurchaseOrderWriteRepository::GRANTS y ::COLUMN_GRANTS) debe ser idéntico al que concede docker/supply-powrite/provision.py
(leído por AST, sin ejecutarlo), y el repositorio solo debe escribir con INSERT (sin UPDATE de registros ni DELETE).
Estático: no se conecta a nada.
Uso: python3 tests/powrite_contract_check.py
"""
import ast, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
prov, cols = {}, {}
for node in ast.parse(open(os.path.join(ROOT, 'docker', 'supply-powrite', 'provision.py'), encoding='utf8').read()).body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        name = node.targets[0].id
        if name.endswith('_TABLES'):
            prov[name[:-7]] = set() if isinstance(node.value, ast.Call) else set(ast.literal_eval(node.value))
        if name == 'UPDATE_COLUMNS':
            cols = {t: set(c) for t, c in ast.literal_eval(node.value).items()}
expected = {(t, p) for p, ts in prov.items() for t in ts}
expected_cols = {(t, c) for t, cs in cols.items() for c in cs}
php = open(os.path.join(ROOT, 'backend', 'app', 'Libraries', 'PurchaseOrderWriteRepository.php'), encoding='utf8').read()
g = re.search(r'public const GRANTS = \[(.*?)\n    \];', php, re.S)
c = re.search(r'public const COLUMN_GRANTS = \[(.*?)\];', php, re.S)
check('GRANTS y COLUMN_GRANTS existen en el PHP', g and c)
grants = {(t, p) for p, ts in re.findall(r"'(SELECT|INSERT|UPDATE|DELETE)' => \[([^\]]*)\]", g.group(1)) for t in re.findall(r"'([a-z_]+)'", ts)} if g else set()
gcols = {(t, x) for t, xs in re.findall(r"'([a-z_]+)' => \[([^\]]*)\]", c.group(1)) for x in re.findall(r"'([a-z_]+)'", xs)} if c else set()
check('provision.py concede 19 permisos de tabla y ninguno de columna', len(expected) == 19 and not expected_cols, f'{len(expected)} / {len(expected_cols)}')
check('GRANTS del PHP = permisos de tabla de provision.py', grants == expected, f'faltan en PHP: {sorted(expected - grants)} · sobran: {sorted(grants - expected)}')
check('COLUMN_GRANTS del PHP = UPDATE por columna de provision.py (vacío)', gcols == expected_cols == set(), f'{sorted(gcols)} / {sorted(expected_cols)}')
check('sin DELETE ni privilegios fuera de SELECT/INSERT/UPDATE', not prov.get('DELETE') and set(prov) <= {'SELECT', 'INSERT', 'UPDATE', 'DELETE'}, str(prov.get('DELETE')))
check('UPDATE de tabla completa solo en idempotency_keys', prov.get('UPDATE') == {'idempotency_keys'}, str(prov.get('UPDATE')))
check('INSERT solo en la solicitud, su entidad, las firmas del formato (archivo + evidencia), el historial, la notificación, la bitácora y la idempotencia',
      prov.get('INSERT') == {'audit_events', 'business_entities', 'files', 'idempotency_keys', 'notifications', 'purchase_order_modification_requests', 'signature_evidence',
                             'workflow_events'}, str(prov.get('INSERT')))
check('partidas de la OC solo en lectura (para la huella del contenido firmado)', 'purchase_order_items' in prov.get('SELECT', set())
      and 'purchase_order_items' not in prov.get('INSERT', set()) | prov.get('UPDATE', set()), '')
check('signature_evidence y files sin UPDATE (una firma existente no se reemplaza)', not ({'signature_evidence', 'files'} & prov.get('UPDATE', set())), '')
check('sin INSERT ni UPDATE sobre purchase_orders (la OC no se modifica)', 'purchase_orders' not in prov.get('INSERT', set()) | prov.get('UPDATE', set()), '')
code = re.sub(r'/\*.*?\*/|//[^\n]*', '', php, flags=re.S)
updates = set(re.findall(r'UPDATE\s+`?([a-z_]+)`?\s+SET', code))
check('el repositorio solo actualiza idempotency_keys (no edita registros)', updates == {'idempotency_keys'}, str(updates))
check('el repositorio no borra nada (sin DELETE)', not re.search(r'\bDELETE\s+FROM\b', code), '')
inserts = set(re.findall(r"insert\('([a-z_]+)'", code)) | set(re.findall(r'INSERT\s+(?:IGNORE\s+)?INTO\s+`?([a-z_]+)', code))
check('cada tabla en la que inserta el repositorio tiene su INSERT concedido', inserts <= prov.get('INSERT', set()), f'sin permiso: {sorted(inserts - prov.get("INSERT", set()))}')
roles = re.search(r'SIGN_ROLES = \[(.*?)\n    \];', php, re.S)
check('firmas del formato: solo buyer, preparer y authorizer (mismo contrato de 19 permisos)', roles and re.findall(r"^\s+'([a-z]+)' => \[", roles.group(1), re.M) == ['buyer', 'preparer', 'authorizer'], roles.group(1)[:200] if roles else '')
check('«Autorizó» exige OC ya autorizada y preparador ≠ autorizador (sin autoaprobación)', "'PO_NOT_AUTHORIZED'" in code and "'SIGNER_NOT_INDEPENDENT'" in code and 'poAuthorized(' in code, '')
w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nContrato powrite: {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
