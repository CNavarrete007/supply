#!/usr/bin/env python3
"""Cuenta quotewrite (Cotizaciones › RFQ, Registro de cotización y borrador de la cotización al cliente) · el contrato de permisos del
diagnóstico de la API (QuoteWriteBase::GRANTS y ::COLUMN_GRANTS, base de RfqWriteRepository, SupplierQuoteWriteRepository y
CustomerQuoteWriteRepository) debe ser idéntico al que concede docker/supply-quotewrite/provision.py
(leído por AST, sin ejecutarlo). Estático: no se conecta a nada.
Uso: python3 tests/quotewrite_contract_check.py
"""
import ast, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
prov, cols = {}, {}
for node in ast.parse(open(os.path.join(ROOT, 'docker', 'supply-quotewrite', 'provision.py'), encoding='utf8').read()).body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        name = node.targets[0].id
        if name.endswith('_TABLES'):
            prov[name[:-7]] = set() if isinstance(node.value, ast.Call) else set(ast.literal_eval(node.value))
        if name == 'UPDATE_COLUMNS':
            cols = {t: set(c) for t, c in ast.literal_eval(node.value).items()}
expected = {(t, p) for p, ts in prov.items() for t in ts}
expected_cols = {(t, c) for t, cs in cols.items() for c in cs}
php = open(os.path.join(ROOT, 'backend', 'app', 'Libraries', 'QuoteWriteBase.php'), encoding='utf8').read()
g = re.search(r'public const GRANTS = \[(.*?)\n    \];', php, re.S); c = re.search(r'public const COLUMN_GRANTS = \[(.*?)\n    \];', php, re.S)
check('GRANTS y COLUMN_GRANTS existen en el PHP', g and c)
grants = {(t, p) for p, ts in re.findall(r"'(SELECT|INSERT|UPDATE|DELETE)' => \[([^\]]*)\]", g.group(1)) for t in re.findall(r"'([a-z_]+)'", ts)} if g else set()
gcols = {(t, x) for t, xs in re.findall(r"'([a-z_]+)' => \[([^\]]*)\]", c.group(1)) for x in re.findall(r"'([a-z_0-9]+)'", xs)} if c else set()
check('provision.py concede 37 permisos de tabla y 81 de columna (118)', len(expected) == 37 and len(expected_cols) == 81, f'{len(expected)} / {len(expected_cols)}')
check('GRANTS del PHP = permisos de tabla de provision.py', grants == expected, f'faltan en PHP: {sorted(expected - grants)} · sobran: {sorted(grants - expected)}')
check('COLUMN_GRANTS del PHP = UPDATE por columna de provision.py', gcols == expected_cols, f'faltan en PHP: {sorted(expected_cols - gcols)} · sobran: {sorted(gcols - expected_cols)}')
check('sin DELETE ni privilegios fuera de SELECT/INSERT/UPDATE', not prov.get('DELETE') and set(prov) <= {'SELECT', 'INSERT', 'UPDATE', 'DELETE'}, str(prov.get('DELETE')))
check('UPDATE de tabla completa solo en idempotency_keys', prov.get('UPDATE') == {'idempotency_keys'}, str(prov.get('UPDATE')))
check('no escribe adjudicaciones, decisiones del cliente ni OC', not any(t in prov.get('INSERT', set()) | prov.get('UPDATE', set()) | set(cols) for t in
      ('awards', 'award_items', 'customer_decisions', 'customer_quote_decisions', 'purchase_orders', 'purchase_order_items')), str(sorted(prov.get('INSERT', set()))))
# Tarjeta 6: borrador interno. Puede insertar la cotización/versión/partidas y editar datos e importes, nunca estatus, emisión, bloqueo ni aprobación.
# Desde el 30 nov: control interno (internal_approval_status, legacy_status, reviewed_by, approved_by, approved_content_sha256)
# sí; emitir/enviar (document_status, issued_at, locked_at, sent_at) y la decisión del cliente (client_decision_status) NUNCA.
FORBIDDEN_CQ = {'document_status', 'client_decision_status', 'issued_at', 'locked_at', 'sent_at', 'folio', 'version_number', 'requisition_id', 'customer_quote_id', 'organization_id', 'series_reference',
                'legacy_client_decision', 'supersedes_version_id', 'change_request_id', 'client_snapshot', 'calculation_version'}
check('cotización al cliente: alta del borrador (customer_quotes, versiones, partidas) sin UPDATE de tabla completa',
      {'customer_quotes', 'customer_quote_versions', 'customer_quote_items'} <= prov.get('INSERT', set()) and not {'customer_quotes', 'customer_quote_versions', 'customer_quote_items'} & prov.get('UPDATE', set())
      and 'customer_quotes' not in cols, str(sorted(prov.get('INSERT', set()))))
check('control interno: UPDATE solo de internal_approval_status, legacy_status, reviewed_by, approved_by y approved_content_sha256',
      {'internal_approval_status', 'legacy_status', 'reviewed_by', 'approved_by', 'approved_content_sha256'} <= cols.get('customer_quote_versions', set()), str(sorted(cols.get('customer_quote_versions', set()))))
check('firma electrónica: signature_evidence solo SELECT/INSERT (nunca UPDATE/DELETE ni por columna)', 'signature_evidence' in prov.get('INSERT', set()) and 'signature_evidence' not in prov.get('UPDATE', set())
      and 'signature_evidence' not in cols and not prov.get('DELETE'), str(sorted(prov.get('INSERT', set()))))
check('cotización al cliente: el UPDATE por columna excluye emisión/envío, decisión del cliente, bloqueo, folio y versión (44 + 14 columnas)',
      len(cols.get('customer_quote_versions', set())) == 44 and len(cols.get('customer_quote_items', set())) == 14
      and not (cols.get('customer_quote_versions', set()) | cols.get('customer_quote_items', set())) & FORBIDDEN_CQ
      and not {'customer_quote_version_id', 'requisition_item_id', 'line_number'} & cols.get('customer_quote_items', set()), str(sorted(cols.get('customer_quote_versions', set()) & FORBIDDEN_CQ)))
check('RFQ: alta (rfqs, rfq_items) y solo el estatus se actualiza; las partidas de la RFQ no se modifican', {'rfqs', 'rfq_items'} <= prov.get('INSERT', set()) and cols.get('rfqs') == {'status_code', 'legacy_status'} and 'rfq_items' not in cols,
      str(cols.get('rfqs')))
check('UPDATE por columna solo en importes/condiciones de la cotización, sus partidas, la versión, el rol del PDF, el estatus de la RFQ y los datos del borrador al cliente',
      set(cols) == {'supplier_quotes', 'supplier_quote_items', 'business_entities', 'entity_files', 'rfqs', 'customer_quote_versions', 'customer_quote_items'}
      and 'status_code' not in cols.get('supplier_quotes', set()) and 'rfq_id' not in cols.get('supplier_quotes', set()) and cols.get('entity_files') == {'file_role'}, str(cols))
w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nContrato quotewrite: {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
