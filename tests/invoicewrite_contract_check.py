#!/usr/bin/env python3
"""Cuenta invoicewrite (Factura · registro, edición, cancelación y eliminación lógica con su archivo privado) · el contrato de
permisos del diagnóstico de la API (InvoiceWriteRepository::GRANTS y ::COLUMN_GRANTS) debe ser idéntico al que concede
docker/supply-invoicewrite/provision.py (leído por AST, sin ejecutarlo); el repositorio no usa DELETE (la eliminación es lógica:
business_entities.archived_at), solo actualiza las columnas concedidas y no toca OC, requisiciones, recepciones, entregas ni acuses.
Estático: no se conecta a nada.
Uso: python3 tests/invoicewrite_contract_check.py
"""
import ast, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
prov, cols = {}, {}
for node in ast.parse(open(os.path.join(ROOT, 'docker', 'supply-invoicewrite', 'provision.py'), encoding='utf8').read()).body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        name = node.targets[0].id
        if name.endswith('_TABLES'):
            prov[name[:-7]] = set() if isinstance(node.value, ast.Call) else set(ast.literal_eval(node.value))
        if name == 'UPDATE_COLUMNS':
            cols = {t: set(c) for t, c in ast.literal_eval(node.value).items()}
expected = {(t, p) for p, ts in prov.items() for t in ts}
expected_cols = {(t, c) for t, cs in cols.items() for c in cs}
php = open(os.path.join(ROOT, 'backend', 'app', 'Libraries', 'InvoiceWriteRepository.php'), encoding='utf8').read()
g = re.search(r'public const GRANTS = \[(.*?)\n    \];', php, re.S)
c = re.search(r'public const COLUMN_GRANTS = \[(.*?)\n    \];', php, re.S)
check('GRANTS y COLUMN_GRANTS existen en el PHP', g and c)
grants = {(t, p) for p, ts in re.findall(r"'(SELECT|INSERT|UPDATE|DELETE)' => \[([^\]]*)\]", g.group(1)) for t in re.findall(r"'([a-z_]+)'", ts)} if g else set()
gcols = {(t, x) for t, xs in re.findall(r"'([a-z_]+)' => \[([^\]]*)\]", c.group(1)) for x in re.findall(r"'([a-z_]+)'", xs)} if c else set()
check('provision.py concede 23 permisos de tabla y 20 de columna (43)', len(expected) == 23 and len(expected_cols) == 20, f'{len(expected)} / {len(expected_cols)}')
check('GRANTS del PHP = permisos de tabla de provision.py', grants == expected, f'faltan en PHP: {sorted(expected - grants)} · sobran: {sorted(grants - expected)}')
check('COLUMN_GRANTS del PHP = UPDATE por columna de provision.py', gcols == expected_cols, f'faltan: {sorted(expected_cols - gcols)} · sobran: {sorted(gcols - expected_cols)}')
check('sin DELETE ni privilegios fuera de SELECT/INSERT/UPDATE', not prov.get('DELETE') and set(prov) <= {'SELECT', 'INSERT', 'UPDATE', 'DELETE'}, str(prov.get('DELETE')))
check('UPDATE de tabla completa solo en idempotency_keys', prov.get('UPDATE') == {'idempotency_keys'}, str(prov.get('UPDATE')))
check('UPDATE por columna solo en business_entities (versión, auditoría, archived_at) e invoices (datos de la factura)',
      set(cols) == {'business_entities', 'invoices'} and cols['business_entities'] == {'archived_at', 'row_version', 'updated_at', 'updated_by'}
      and not ({'id', 'organization_id', 'requisition_id', 'client_id', 'folio', 'calculation_version', 'reconciliation_status', 'primary_purchase_order_id'} & cols['invoices']), str(cols))
check('INSERT solo en factura, sus OC, archivo privado, entidad, historial, bitácora e idempotencia',
      prov.get('INSERT') == {'audit_events', 'business_entities', 'entity_files', 'files', 'idempotency_keys', 'invoice_purchase_orders', 'invoices', 'workflow_events'}, str(prov.get('INSERT')))
check('sin INSERT ni UPDATE sobre OC, requisiciones, recepciones, entregas, acuses ni firmas',
      not ({'purchase_orders', 'purchase_order_items', 'purchase_order_requisitions', 'requisitions', 'requisition_items', 'goods_receipts', 'deliveries',
            'invoice_acknowledgments', 'signature_evidence'} & (prov.get('INSERT', set()) | prov.get('UPDATE', set()) | set(cols))), '')
check('archivos guardados sin UPDATE (una revisión nueva agrega otro archivo; el anterior se conserva)', not ({'files', 'entity_files', 'invoice_purchase_orders'} & (prov.get('UPDATE', set()) | set(cols))), '')
code = re.sub(r'/\*.*?\*/|//[^\n]*', '', php, flags=re.S)
updates = set(re.findall(r'UPDATE\s+`?([a-z_]+)`?\s+SET', code))
check('el repositorio solo actualiza idempotency_keys, business_entities e invoices', updates == {'idempotency_keys', 'business_entities', 'invoices'}, str(updates))
set_cols = set()
for table, body in re.findall(r'UPDATE\s+`?(business_entities|invoices)`?\s+SET\s+(.*?)\s+WHERE', code, re.S):
    set_cols |= {(table, x) for x in re.findall(r'`?([a-z_]+)`?\s*=', body)}
dyn = re.search(r"\$set = \[(.*?)\];", code, re.S)
dyn_cols = {('invoices', x) for x in re.findall(r"'([a-z_]+)' =>", dyn.group(1))} if dyn else set()
dyn_more = {('invoices', x) for x in re.findall(r"\$set \+= \['([a-z_]+)' => [^,]+, '([a-z_]+)'", code) for x in x}
check('cada columna que actualiza el repositorio tiene su UPDATE concedido', (set_cols | dyn_cols | dyn_more) <= expected_cols, f'sin permiso: {sorted((set_cols | dyn_cols | dyn_more) - expected_cols)}')
check('cada UPDATE de columna concedido se usa', expected_cols <= (set_cols | dyn_cols | dyn_more), f'sin uso: {sorted(expected_cols - (set_cols | dyn_cols | dyn_more))}')
check('el repositorio no borra nada (sin DELETE)', not re.search(r'\bDELETE\s+FROM\b', code), '')
inserts = set(re.findall(r"insert\('([a-z_]+)'", code)) | set(re.findall(r'INSERT\s+(?:IGNORE\s+)?INTO\s+`?([a-z_]+)', code))
check('cada tabla en la que inserta el repositorio tiene su INSERT concedido', inserts <= prov.get('INSERT', set()), f'sin permiso: {sorted(inserts - prov.get("INSERT", set()))}')
check('cada INSERT concedido se usa (sin permisos de más)', prov.get('INSERT', set()) <= inserts, f'sin uso: {sorted(prov.get("INSERT", set()) - inserts)}')
check('reglas del servidor presentes (importadas de consulta, versión, acuses, pagada, número/UUID únicos, XML del CFDI)',
      all(f"'{x}'" in code for x in ('IMPORTED_READ_ONLY', 'STALE_VERSION', 'ACKNOWLEDGED_LOCKED', 'ACKNOWLEDGED', 'INVOICE_PAID', 'DUPLICATE_NUMBER', 'DUPLICATE_UUID',
                                     'UUID_XML_MISMATCH', 'FILE_ALREADY_USED', 'INVOICE_CANCELLED')), '')
check('el registro inserta en invoices, invoice_purchase_orders y files dentro de atomic() (una transacción)',
      re.search(r"function create\(.*?atomic\(.*?insert\('invoices'.*?insert\('invoice_purchase_orders'", code, re.S) is not None and "insert('files'" in code
      and 'begin_transaction()' in code and 'rollback()' in code, '')
w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nContrato invoicewrite: {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
