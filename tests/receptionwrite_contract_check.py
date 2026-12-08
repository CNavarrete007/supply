#!/usr/bin/env python3
"""Cuenta receptionwrite (Recepción y Entrega · registro de recepciones por partida, formato de entrega firmado y fotografías) · el contrato de
permisos del diagnóstico de la API (ReceptionWriteRepository::GRANTS y ::COLUMN_GRANTS) debe ser idéntico al que concede
docker/supply-receptionwrite/provision.py (leído por AST, sin ejecutarlo), y el repositorio solo debe escribir con INSERT (sin UPDATE de
registros ni DELETE): la OC, la requisición y los registros ya guardados no cambian.
Estático: no se conecta a nada.
Uso: python3 tests/receptionwrite_contract_check.py
"""
import ast, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
prov, cols = {}, {}
for node in ast.parse(open(os.path.join(ROOT, 'docker', 'supply-receptionwrite', 'provision.py'), encoding='utf8').read()).body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        name = node.targets[0].id
        if name.endswith('_TABLES'):
            prov[name[:-7]] = set() if isinstance(node.value, ast.Call) else set(ast.literal_eval(node.value))
        if name == 'UPDATE_COLUMNS':
            cols = {t: set(c) for t, c in ast.literal_eval(node.value).items()}
expected = {(t, p) for p, ts in prov.items() for t in ts}
expected_cols = {(t, c) for t, cs in cols.items() for c in cs}
php = open(os.path.join(ROOT, 'backend', 'app', 'Libraries', 'ReceptionWriteRepository.php'), encoding='utf8').read()
g = re.search(r'public const GRANTS = \[(.*?)\n    \];', php, re.S)
c = re.search(r'public const COLUMN_GRANTS = \[(.*?)\];', php, re.S)
check('GRANTS y COLUMN_GRANTS existen en el PHP', g and c)
grants = {(t, p) for p, ts in re.findall(r"'(SELECT|INSERT|UPDATE|DELETE)' => \[([^\]]*)\]", g.group(1)) for t in re.findall(r"'([a-z_]+)'", ts)} if g else set()
gcols = {(t, x) for t, xs in re.findall(r"'([a-z_]+)' => \[([^\]]*)\]", c.group(1)) for x in re.findall(r"'([a-z_]+)'", xs)} if c else set()
check('provision.py concede 30 permisos de tabla y ninguno de columna', len(expected) == 30 and not expected_cols, f'{len(expected)} / {len(expected_cols)}')
check('GRANTS del PHP = permisos de tabla de provision.py', grants == expected, f'faltan en PHP: {sorted(expected - grants)} · sobran: {sorted(grants - expected)}')
check('COLUMN_GRANTS del PHP = UPDATE por columna de provision.py (vacío)', gcols == expected_cols == set(), f'{sorted(gcols)} / {sorted(expected_cols)}')
check('sin DELETE ni privilegios fuera de SELECT/INSERT/UPDATE', not prov.get('DELETE') and set(prov) <= {'SELECT', 'INSERT', 'UPDATE', 'DELETE'}, str(prov.get('DELETE')))
check('UPDATE de tabla completa solo en idempotency_keys', prov.get('UPDATE') == {'idempotency_keys'}, str(prov.get('UPDATE')))
check('INSERT solo en recepción (encabezado + partidas), entrega (encabezado, partidas, fuentes, firmas), archivos privados, historial, bitácora e idempotencia',
      prov.get('INSERT') == {'audit_events', 'business_entities', 'deliveries', 'delivery_items', 'delivery_sources', 'entity_files', 'files', 'goods_receipt_items',
                             'goods_receipts', 'idempotency_keys', 'signature_evidence', 'workflow_events'}, str(prov.get('INSERT')))
check('sin INSERT ni UPDATE sobre purchase_orders ni sus partidas (la OC no cambia)',
      not ({'purchase_orders', 'purchase_order_items'} & (prov.get('INSERT', set()) | prov.get('UPDATE', set()))), '')
check('sin INSERT ni UPDATE sobre requisiciones ni clientes (solo lectura para validar saldos)',
      not ({'requisitions', 'requisition_items', 'clients'} & (prov.get('INSERT', set()) | prov.get('UPDATE', set()))), '')
check('recepciones, entregas, firmas y archivos sin UPDATE (un registro guardado no se edita ni se reemplaza)',
      not ({'goods_receipts', 'goods_receipt_items', 'deliveries', 'delivery_items', 'delivery_sources', 'signature_evidence', 'files', 'entity_files'} & prov.get('UPDATE', set())), '')
code = re.sub(r'/\*.*?\*/|//[^\n]*', '', php, flags=re.S)
updates = set(re.findall(r'UPDATE\s+`?([a-z_]+)`?\s+SET', code))
check('el repositorio solo actualiza idempotency_keys (no edita registros)', updates == {'idempotency_keys'}, str(updates))
check('el repositorio no borra nada (sin DELETE)', not re.search(r'\bDELETE\s+FROM\b', code), '')
inserts = set(re.findall(r"insert\('([a-z_]+)'", code)) | set(re.findall(r'INSERT\s+(?:IGNORE\s+)?INTO\s+`?([a-z_]+)', code))
check('cada tabla en la que inserta el repositorio tiene su INSERT concedido', inserts <= prov.get('INSERT', set()), f'sin permiso: {sorted(inserts - prov.get("INSERT", set()))}')
check('cada INSERT concedido se usa (sin permisos de más)', prov.get('INSERT', set()) <= inserts, f'sin uso: {sorted(prov.get("INSERT", set()) - inserts)}')
check('reglas de negocio del servidor presentes (saldo, pendiente por partida, OC autorizada, recepciones históricas por %)',
      all(f"'{x}'" in code for x in ('BALANCE_EXCEEDED', 'LINE_EXCEEDS_OUTSTANDING', 'PO_NOT_AUTHORIZED', 'LEGACY_HEADER_RECEIPT', 'PO_FULLY_RECEIVED', 'COMPLETE_MISMATCH')), '')
w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nContrato receptionwrite: {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
