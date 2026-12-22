#!/usr/bin/env python3
"""Inicio y Dashboard · «Embudo comercial», «Valor económico integral» y «Proveedores con mayor actividad» (22 dic 2026).
SOLO LECTURA; apto para la base real. GET /api/v1/analytics/overview → funnel, financial/service_fee/services.value/invoices y
supplier_activity contra OTRAS lecturas de cada módulo:
- RFQ emitidas ↔ Cotizaciones · RFQ (/quotes/rfqs, sin borradores); ofertas recibidas ↔ /quotes/supplier-quotes;
- cotizaciones al cliente, aprobadas y Service Fee aplicable ↔ /quotes/customer-quotes (con requisición);
- OC proveedor ↔ /purchase-orders (con requisición); facturas ↔ /invoices (no canceladas, con requisición);
- servicios facturados e importes de servicios ↔ Servicios Operativos (/services/matrix) y Flujo del Proceso;
- importes de cotizaciones y OC por moneda ↔ resúmenes de esos módulos;
- ranking: puntaje = RFQ + 2 × ofertas + 3 × adjudicaciones, orden descendente, RFQ y ofertas por proveedor = Cotizaciones;
- periodo sin registros en cero, filtro de cliente ≤ total y 401 sin sesión.
Uso: SF_API=http://127.0.0.1:8080 SF_USER=<correo admin> SF_QA_PASSWORD=<clave> python3 tests/dashboard_funnel_value_http_check.py
"""
import http.cookiejar, json, os, re, sys, urllib.error, urllib.parse, urllib.request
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
money = lambda rows, cur='currency_code', amt='amount': {x[cur]: round(float(x[amt] or 0), 2) for x in rows if float(x[amt] or 0) or True}
DRAFT = ('borrador', 'draft')

check('sin sesión: 401', status(session(), '/api/v1/analytics/overview') == 401)
adm = session(USER)
try:
    get = lambda p: json.loads(adm.open(API + p).read())
    def pages(path, size=50):
        out, p = [], 1
        while True:
            d = get(f"{path}{'&' if '?' in path else '?'}page={p}&page_size={size}"); out += d['items']
            if len(out) >= d['total'] or p >= 60: return out
            p += 1
    o = get('/api/v1/analytics/overview'); fn = o['funnel']
    keys = ['rfqs', 'supplier_quotes', 'customer_quotes', 'approved', 'service_fee', 'purchase_orders', 'services_invoiced', 'invoices']
    check('embudo: 8 conteos enteros ≥ 0 y documentado', list(fn.keys()) == keys and all(isinstance(fn[k], int) and fn[k] >= 0 for k in keys) and 'funnel' in o['definitions'], json.dumps(fn))

    # ---- Embudo ↔ módulos ----
    rfqs = pages('/api/v1/quotes/rfqs?')
    sent = [x for x in rfqs if fold(x.get('status')) not in DRAFT]
    check('RFQ emitidas = RFQ de Cotizaciones sin borradores', fn['rfqs'] == len(sent), f"{fn['rfqs']} · {len(sent)} de {len(rfqs)}")
    sq = pages('/api/v1/quotes/supplier-quotes?')
    check('ofertas recibidas = ofertas de proveedores (Cotizaciones)', fn['supplier_quotes'] == len([x for x in sq if x.get('requisition_id')]), f"{fn['supplier_quotes']} · {len(sq)}")
    cq = [x for x in pages('/api/v1/quotes/customer-quotes?') if x.get('requisition_id')]
    approved = [x for x in cq if x.get('status_key') == 'approved' or x.get('client_decision_status') in ('approved', 'approved_legacy') or x.get('legacy_status') == 'Aprobada' or (x.get('last_decision') or '') == 'approved']
    check('cotizaciones al cliente = Cotización al cliente (con requisición)', fn['customer_quotes'] == len(cq), f"{fn['customer_quotes']} · {len(cq)}")
    check('aprobadas = cotizaciones al cliente aprobadas', fn['approved'] == len(approved), f"{fn['approved']} · {len(approved)}")
    check('Service Fee aplicable = cotizaciones al cliente con Service Fee', fn['service_fee'] == sum(1 for x in cq if x.get('service_fee_enabled') in (True, 1, '1')), f"{fn['service_fee']}")
    check('cotizaciones, aprobadas y Service Fee = bloque Service Fee', [fn['customer_quotes'], fn['approved'], fn['service_fee']] == [o['service_fee'][k] for k in ['versions', 'approved', 'with_fee']])
    pos = [x for x in pages('/api/v1/purchase-orders?') if x.get('requisitions')]
    check('OC proveedor = Órdenes de Compra ligadas a requisición', fn['purchase_orders'] == len(pos), f"{fn['purchase_orders']} · {len(pos)}")
    inv = [x for x in pages('/api/v1/invoices?') if x.get('requisition_id') and fold(x.get('legacy_status') or x.get('status_code')) not in ('cancelada', 'cancelled', 'cancelado')]
    check('facturas = Factura (no canceladas, con requisición)', fn['invoices'] == len(inv), f"{fn['invoices']} · {len(inv)}")
    flow = get('/api/v1/analytics/process-flow')
    check('servicios facturados = Servicios Operativos facturados (Flujo del Proceso)', fn['services_invoiced'] == o['services']['invoiced'] == flow['services']['invoiced'], f"{fn['services_invoiced']} · {flow['services']['invoiced']}")

    # ---- Valor económico integral ↔ módulos (por moneda) ----
    fin = o['financial']
    cqm = get('/api/v1/quotes/customer-quotes?page=1&page_size=1')['summary']['money']
    check('cotizaciones por moneda = Cotización al cliente', {x['currency_code']: round(float(x['amount']), 2) for x in fin['customer_quotes']} == {x['currency']: round(float(x['amount']), 2) for x in cqm}, f"{fin['customer_quotes']} · {cqm}")
    pom = {}
    for x in pos: pom[x['currency']] = round(pom.get(x['currency'], 0) + float(x['total_amount'] or 0), 2)
    check('OC por moneda = Órdenes de Compra ligadas a requisición', {x['currency_code']: round(float(x['amount']), 2) for x in fin['purchase_orders']} == pom, f"{fin['purchase_orders']} · {pom}")
    ib = {}
    for x in inv: ib[x['currency']] = round(ib.get(x['currency'], 0) + float(x['total_amount'] or 0), 2)
    check('facturación por moneda = Factura', {x['currency_code']: round(float(x['amount']), 2) for x in o['invoices']} == ib)
    srv = pages('/api/v1/services/matrix?')
    live = [x for x in srv if 'cancel' not in fold(x.get('status'))]
    vm, nocur = {}, 0
    for x in live:
        if not x.get('currency'): nocur += 1; continue
        b = vm.setdefault(x['currency'], [0, 0.0]); b[0] += 1; b[1] += float(x.get('price') or 0)
    got = {x['currency_code']: [x['documents'], round(float(x['amount']), 2)] for x in o['services']['value']}
    check('servicios por moneda = Servicios Operativos no cancelados (precio)', got == {k: [v[0], round(v[1], 2)] for k, v in vm.items()}, f"{got} · {vm}")
    check('servicios sin moneda = Servicios Operativos no cancelados sin moneda', o['services']['value_without_currency'] == nocur, f"{o['services']['value_without_currency']} · {nocur}")
    check('Service Fee por moneda: importes ≥ 0 y solo monedas de las cotizaciones', all(x['fee_amount'] >= 0 for x in o['service_fee']['by_currency']) and {x['currency_code'] for x in o['service_fee']['by_currency']} <= {x['currency_code'] for x in fin['customer_quotes']})

    # ---- Ranking de proveedores ----
    sa = o['supplier_activity']; top = sa['suppliers']
    check('ranking: puntaje = RFQ + 2 × ofertas + 3 × adjudicaciones', all(s['score'] == s['rfqs'] + 2 * s['quotes'] + 3 * s['awards'] for s in top), json.dumps(top)[:300])
    check('ranking: orden por puntaje (empate: adjudicaciones, ofertas, RFQ); máximo 8', len(top) <= 8 and all((a['score'], a['awards'], a['quotes'], a['rfqs']) >= (b['score'], b['awards'], b['quotes'], b['rfqs']) for a, b in zip(top, top[1:])))
    per_rfq, per_sq = {}, {}
    for x in sent: per_rfq[x['supplier_id']] = per_rfq.get(x['supplier_id'], 0) + 1
    for x in sq:
        if x.get('requisition_id'): per_sq[x['supplier_id']] = per_sq.get(x['supplier_id'], 0) + 1
    check('ranking: RFQ y ofertas por proveedor = Cotizaciones', all(s['rfqs'] == per_rfq.get(s['id'], 0) and s['quotes'] == per_sq.get(s['id'], 0) for s in top))
    scores = sorted((per_rfq.get(k, 0) + 2 * per_sq.get(k, 0) for k in set(per_rfq) | set(per_sq) if k), reverse=True)
    check('ranking: el primero tiene el mayor puntaje posible por RFQ y ofertas (cota)', not top or top[0]['score'] >= (scores[0] if scores else 0))
    check('ranking: proveedores con actividad ≥ los del ranking', sa['active_suppliers'] >= len(top))

    # ---- Filtros ----
    far = get('/api/v1/analytics/overview?from=2099-01-01&to=2099-12-31')
    check('periodo sin registros: embudo, importes y ranking vacíos', all(v == 0 for v in far['funnel'].values()) and not far['financial']['customer_quotes'] and not far['financial']['purchase_orders']
          and not far['invoices'] and not far['services']['value'] and not far['supplier_activity']['suppliers'])
    tops = o.get('top_clients') or []
    if tops:
        one = get('/api/v1/analytics/overview?client=' + urllib.parse.quote(tops[0]['id']))
        check('filtro de cliente: embudo ≤ el total', all(one['funnel'][k] <= fn[k] for k in keys))
    check('sin ids internos en el embudo', not re.search(r'"(db_id|supplier_id|requisition_id)"', json.dumps([fn, o['services']['value']])))
finally:
    logout(adm)

for n, ok, d in results: print(('PASS ' if ok else 'FAIL ') + n + (f' — {d}' if d and not ok else ''))
fails = sum(1 for _, ok, _ in results if not ok)
print(f'RESULT: {len(results) - fails}/{len(results)} PASS'); sys.exit(1 if fails else 0)
