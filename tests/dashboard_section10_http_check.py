#!/usr/bin/env python3
"""Inicio y Dashboard · Prioridad, Actividad, Conversión documental, Seguimiento de cierres, Pipeline económico y Estatus de
facturación (23 dic 2026, imagen del original; ⚡ 👥 🧾 ✅ 💵 🧮). SOLO LECTURA; apto para la base real.
GET /api/v1/analytics/overview → internal_validations, summary.with_acceptance e invoice_status.statuses contra OTRAS lecturas:
- validaciones internas ↔ Matriz de validaciones de Gestión del Contratista (/contractor-management/validations);
- aceptación ↔ Recepción y Entrega (/reception/matrix: formatos de entrega aceptados y recepciones importadas «Aceptado»);
- facturas por estatus ↔ Factura (/invoices con requisición; registrada, pendiente de pago, pagada, otros y cancelada);
- conversión con los documentos del embudo; periodo sin registros en cero y 401 sin sesión.
Uso: SF_API=http://127.0.0.1:8080 SF_USER=<correo admin> SF_QA_PASSWORD=<clave> python3 tests/dashboard_section10_http_check.py
"""
import http.cookiejar, json, os, re, sys, urllib.error, urllib.request
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD: print('BLOCKED: solo API local y SF_QA_PASSWORD.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
def session(email=None):
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    if email:
        tok = json.loads(op.open(API + '/api/v1/auth/csrf').read())['csrf_token']
        op.open(urllib.request.Request(API + '/api/v1/auth/login', json.dumps({'email': email, 'password': PASSWORD}).encode(), {'Content-Type': 'application/json', 'X-SF-CSRF': tok}))
    return op
def status(op, path):
    try: return op.open(API + path).status
    except urllib.error.HTTPError as e: return e.code
def logout(op):
    try:
        tok = json.loads(op.open(API + '/api/v1/auth/csrf').read())['csrf_token']; op.open(urllib.request.Request(API + '/api/v1/auth/logout', b'{}', {'Content-Type': 'application/json', 'X-SF-CSRF': tok}))
    except Exception: pass
fold = lambda s: (s or '').strip().lower().translate(str.maketrans('áéíóúü', 'aeiouu'))
KNOWN = {'registrada': 'registered', 'registered': 'registered', 'pendiente de pago': 'pending_payment', 'pending_payment': 'pending_payment',
         'pagada': 'paid', 'paid': 'paid', 'cancelada': 'cancelled', 'cancelado': 'cancelled', 'cancelled': 'cancelled'}

check('sin sesión: 401', status(session(), '/api/v1/analytics/overview') == 401)
adm = session(USER)
try:
    get = lambda p: json.loads(adm.open(API + p).read())
    def pages(path, size=50):
        out, p = [], 1
        while True:
            d = get(f"{path}{'&' if '?' in path else '?'}page={p}&page_size={size}"); out += d['items']
            if len(out) >= d['total'] or p >= 80: return out
            p += 1
    o = get('/api/v1/analytics/overview'); sm = o['summary']; ist = o['invoice_status']
    check('datos nuevos: enteros ≥ 0 y documentados', isinstance(o.get('internal_validations'), int) and o['internal_validations'] >= 0
          and isinstance(sm.get('with_acceptance'), int) and sm['with_acceptance'] >= 0 and isinstance(ist.get('statuses'), list)
          and all(k in o['definitions'] for k in ['internal_validations', 'with_acceptance', 'invoice_statuses']), json.dumps([o.get('internal_validations'), sm, ist])[:300])
    check('bloques existentes intactos (resumen, mensual, clientes, embudo)', all(k in o for k in ['summary', 'monthly', 'top_clients', 'financial', 'funnel', 'invoice_status']))

    # ---- 🧾 Conversión documental: validaciones internas ↔ Gestión del Contratista ----
    val = get('/api/v1/contractor-management/validations?page=1&page_size=1')
    check('validaciones internas = Matriz de validaciones de Gestión del Contratista', o['internal_validations'] == val['summary']['validations'], f"{o['internal_validations']} · {val['summary']['validations']}")
    check('conversión: RFQ, ofertas, cotizaciones, OC y facturas del embudo (enteros)', all(isinstance(o['funnel'][k], int) for k in ['rfqs', 'supplier_quotes', 'customer_quotes', 'purchase_orders', 'invoices']))

    # ---- ✅ Seguimiento de cierres: aceptación ↔ Recepción y Entrega ----
    rec = pages('/api/v1/reception/matrix?')
    acc = set()
    for x in rec:
        folios = {f.strip() for f in (x.get('requisitions') or '').split(',') if f.strip()}
        if x['kind'] == 'delivery' and re.match(r'^(accepted|aceptad)', (x.get('acceptance_status') or '').strip(), re.I): acc |= folios
        if x['kind'] == 'receipt' and 'Aceptado' in str(x.get('legacy_acceptance') or ''): acc |= folios
    check('aceptación = requisiciones con entrega aceptada en Recepción y Entrega', sm['with_acceptance'] == len(acc), f"{sm['with_acceptance']} · {len(acc)}")
    check('cierres: recepción, entrega, aceptación y factura ≤ requisiciones', all(0 <= sm[k] <= sm['total'] for k in ['with_receipt', 'with_delivery', 'with_acceptance', 'with_invoice']))

    # ---- 🧮 Estatus de facturación ↔ Factura ----
    inv = [x for x in pages('/api/v1/invoices?') if x.get('requisition_id')]
    exp = {}
    for x in inv:
        raw = fold(x.get('legacy_status') or x.get('status_code')); code = KNOWN.get(raw, 'other')
        key = code if code != 'other' else 'other:' + raw; exp[key] = exp.get(key, 0) + 1
    got = {(s['code'] if s['code'] != 'other' else 'other:' + fold(s['label'])): s['invoices'] for s in ist['statuses']}
    check('facturas por estatus = Factura (con requisición, sin eliminadas, incluidas canceladas)', got == exp, f'{got} · {exp}')
    order = {'registered': 0, 'pending_payment': 1, 'paid': 2, 'other': 3, 'cancelled': 4}
    check('orden: registrada, pendiente de pago, pagada, otros y cancelada al final', [order[s['code']] for s in ist['statuses']] == sorted(order[s['code']] for s in ist['statuses']))
    check('sin canceladas, la suma por estatus = facturas de «Facturación y cierre»; pagadas coinciden', sum(s['invoices'] for s in ist['statuses'] if s['code'] != 'cancelled') == ist['documents']
          and sum(s['invoices'] for s in ist['statuses'] if s['code'] == 'paid') == ist['paid'])

    # ---- 💵 Pipeline económico: cotización, OC y facturación por moneda ----
    check('pipeline: importes por moneda de cotizaciones, OC y facturas', all(isinstance(x.get('amount'), (int, float, str)) for k in ['customer_quotes', 'purchase_orders'] for x in o['financial'][k]) and isinstance(o.get('invoices'), list))

    # ---- Periodo sin registros y filtro por cliente ----
    e = get('/api/v1/analytics/overview?from=2099-01-01&to=2099-12-31')
    check('periodo sin registros: validaciones, aceptación y estatus en cero', e['internal_validations'] == 0 and e['summary']['with_acceptance'] == 0 and e['invoice_status']['statuses'] == [])
    top = (o.get('top_clients') or [None])[0]
    if top:
        c = get(f"/api/v1/analytics/overview?client={top['id']}")
        check('filtro por cliente: validaciones y aceptación ≤ total', c['internal_validations'] <= o['internal_validations'] and c['summary']['with_acceptance'] <= sm['with_acceptance']
              and sum(s['invoices'] for s in c['invoice_status']['statuses']) <= sum(s['invoices'] for s in ist['statuses']))
finally:
    logout(adm)

for n, ok, d in results: print(('PASS ' if ok else 'FAIL ') + n + (f' — {d}' if d and not ok else ''))
fails = sum(1 for _, ok, _ in results if not ok)
print(f'RESULT: {len(results) - fails}/{len(results)} PASS'); sys.exit(1 if fails else 0)
