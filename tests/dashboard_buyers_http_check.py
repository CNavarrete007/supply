#!/usr/bin/env python3
"""Inicio y Dashboard · Dashboard de compradores, preparación/revisión y autorización (23 dic 2026, imagen del original).
SOLO LECTURA; apto para la base real. GET /api/v1/analytics/overview → buyers.summary y po_roles.summary contra OTRAS lecturas:
- compradores y requisiciones asignadas ↔ Gestión del Contratista (/contractor-management/strategy-setup, última validación);
- sin comprador = total de requisiciones − asignadas;
- detalle por comprador (requisiciones, activas, cerradas y RFQ) ↔ Gestión del Contratista, Matriz de requisiciones (etapa «Factura»)
  y RFQ registradas (/quotes/rfqs);
- OC activas, importe, compradores, Preparó/Revisó y Autorizó ↔ Órdenes de Compra (/purchase-orders, versión vigente, sin
  canceladas ni sustituidas, ligadas a requisición); Segregación de funciones por persona (OC, monto, pendientes de autorización
  y emitidas / autorizadas) ↔ Órdenes de Compra; periodo sin registros en cero, filtro por cliente y 401 sin sesión.
Uso: SF_API=http://127.0.0.1:8080 SF_USER=<correo admin> SF_QA_PASSWORD=<clave> python3 tests/dashboard_buyers_http_check.py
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
from decimal import Decimal

check('sin sesión: 401', status(session(), '/api/v1/analytics/overview') == 401)
adm = session(USER)
try:
    get = lambda p: json.loads(adm.open(API + p).read())
    def pages(path, size=50):
        out, p = [], 1
        while True:
            d = get(f"{path}{'&' if '?' in path else '?'}page={p}&page_size={size}"); out += d['items']
            if len(out) >= d['total'] or p >= 200: return out
            p += 1
    o = get('/api/v1/analytics/overview'); rq = o['buyers'].get('summary') or {}; po = o['po_roles'].get('summary') or {}
    check('datos nuevos: enteros ≥ 0 y documentados', all(isinstance(rq.get(k), int) and rq[k] >= 0 for k in ['buyers', 'assigned', 'requisitions', 'unassigned'])
          and all(isinstance(po.get(k), int) and po[k] >= 0 for k in ['active', 'buyers', 'with_buyer', 'prepared', 'preparers', 'authorized', 'authorizers'])
          and isinstance(po.get('amounts'), list) and 'buyers_summary' in o['definitions'], json.dumps([rq, po])[:300])
    check('bloques existentes intactos (ranking de compradores y funciones de la OC)', isinstance(o['buyers'].get('items'), list) and isinstance(o['buyers'].get('validated'), int)
          and all(isinstance(o['po_roles'].get(k), list) for k in ['buyer', 'preparer', 'authorizer']))

    # ---- Requisiciones / Gestión del Contratista ----
    st = get('/api/v1/contractor-management/strategy-setup')['requisitions']
    named = [(x.get('buyer') or '').strip() for x in st]
    check('compradores de requisiciones = compradores distintos de Gestión del Contratista', rq['buyers'] == len({n for n in named if n}), f"{rq['buyers']} · {sorted({n for n in named if n})}")
    check('requisiciones asignadas = requisiciones validadas con comprador en Gestión del Contratista', rq['assigned'] == sum(1 for n in named if n), f"{rq['assigned']} · {sum(1 for n in named if n)}")
    check('total de requisiciones = resumen del Dashboard', rq['requisitions'] == o['summary']['total'], f"{rq['requisitions']} · {o['summary']['total']}")
    check('sin comprador = total − asignadas (incluye las que aún no se validan)', rq['unassigned'] == rq['requisitions'] - rq['assigned'] and rq['assigned'] <= o['buyers']['validated'])

    # ---- Compradores responsables de requisiciones (detalle por comprador, 23 dic 2026) ----
    det = o['buyers'].get('detail')
    check('detalle: lista por comprador con requisiciones, activas, cerradas y RFQ (enteros ≥ 0) y documentada', isinstance(det, list) and 'buyers_detail' in o['definitions']
          and all(isinstance(x.get(k), int) and x[k] >= 0 for x in det for k in ['requisitions', 'active', 'closed', 'rfqs']), json.dumps(det)[:300])
    named_rows = [x for x in det if x['name']]; none = next((x for x in det if not x['name']), None)
    check('detalle: suma de requisiciones = total; sin comprador = tarjeta «Requisiciones sin comprador»', sum(x['requisitions'] for x in det) == rq['requisitions']
          and (none['requisitions'] if none else 0) == rq['unassigned'] and sum(x['requisitions'] for x in named_rows) == rq['assigned'])
    check('detalle: compradores = tarjeta «Compradores requisiciones» (insignia)', len(named_rows) == rq['buyers'], f"{len(named_rows)} · {rq['buyers']}")
    check('detalle: activas + cerradas = requisiciones en cada comprador', all(x['active'] + x['closed'] == x['requisitions'] for x in det))
    check('detalle: ordenado de mayor a menor carga', [x['requisitions'] for x in det] == sorted((x['requisitions'] for x in det), reverse=True))
    by_buyer = {}
    for x in st:
        n = (x.get('buyer') or '').strip()
        if n: by_buyer.setdefault(n, []).append(x)
    check('detalle: requisiciones y RFQ de cada comprador = Gestión del Contratista', all(x['requisitions'] == len(by_buyer.get(x['name'], [])) and x['rfqs'] == sum(int(y.get('rfq_count') or 0) for y in by_buyer.get(x['name'], [])) for x in named_rows),
          json.dumps([[x['name'], x['requisitions'], x['rfqs'], len(by_buyer.get(x['name'], []))] for x in named_rows])[:300])
    mtx = get('/api/v1/recovery/matrix')['items']; closed_ids = {r['id'] for r in mtx if r.get('stage_index') == 7}
    exp_closed = {n: sum(1 for y in ys if y['id'] in closed_ids) for n, ys in by_buyer.items()}
    check('detalle: cerradas de cada comprador = requisiciones en «Factura» de la Matriz de requisiciones', all(x['closed'] == exp_closed.get(x['name'], 0) for x in named_rows)
          and sum(x['closed'] for x in det) == len(closed_ids), f"{[[x['name'], x['closed']] for x in det]} · {len(closed_ids)}")
    rfq_total = get('/api/v1/quotes/rfqs?page=1&page_size=1')['total']
    check('detalle: RFQ de todos los compradores = RFQ registradas (Cotizaciones)', sum(x['rfqs'] for x in det) == rfq_total, f"{sum(x['rfqs'] for x in det)} · {rfq_total}")

    # ---- Órdenes de Compra: OC vigentes del módulo (última versión, sin canceladas ni sustituidas, ligadas a requisición) ----
    pos = [x for x in pages('/api/v1/purchase-orders?scope=current') if x.get('requisitions') and x['state_key'] not in ('cancelled', 'superseded')]
    check('OC activas = OC vigentes del módulo Órdenes de Compra', po['active'] == len(pos), f"{po['active']} · {len(pos)}")
    exp = {}
    for x in pos: exp[x['currency']] = exp.get(x['currency'], Decimal(0)) + Decimal(str(x['total_amount'] or 0))
    got = {a['currency_code']: Decimal(a['amount']) for a in po['amounts']}
    check('importe de las OC activas por moneda = suma del módulo', got == exp and sum(a['documents'] for a in po['amounts']) == po['active'], f"{got} · {exp}")
    check('compradores de OC = personas distintas en «Comprador»', po['buyers'] == len({x['buyer_id'] for x in pos if x.get('buyer_id')}) and po['with_buyer'] == sum(1 for x in pos if x.get('buyer_id')))
    check('preparadas / revisadas = OC con «Preparó / Revisó» y sus personas', po['prepared'] == sum(1 for x in pos if x.get('preparer_id')) and po['preparers'] == len({x['preparer_id'] for x in pos if x.get('preparer_id')}), f"{po['prepared']}/{po['preparers']}")
    check('autorizadas con responsable = OC con «Autorizó» y sus autorizadores', po['authorized'] == sum(1 for x in pos if x.get('authorizer_id')) and po['authorizers'] == len({x['authorizer_id'] for x in pos if x.get('authorizer_id')}), f"{po['authorized']}/{po['authorizers']}")
    check('tarjetas ≤ OC activas', max(po['with_buyer'], po['prepared'], po['authorized']) <= po['active'])

    # ---- Segregación de funciones · Órdenes de Compra: por persona de cada función sobre las OC activas (23 dic 2026) ----
    AUTH_STATES = ('issued', 'sent', 'accepted', 'partially_received', 'received')
    authorized = lambda x: (x.get('approval_status') or '') in ('approved', 'authorized_legacy') or bool(x.get('authorized_at')) or x['state_key'] in AUTH_STATES
    for k, fld in (('buyer', 'buyer_id'), ('preparer', 'preparer_id'), ('authorizer', 'authorizer_id')):
        grp = {}
        for x in pos:
            g = grp.setdefault(x.get(fld) or None, {'orders': 0, 'pending': 0, 'amounts': {}})
            g['orders'] += 1; g['pending'] += 0 if authorized(x) else 1
            g['amounts'][x['currency']] = g['amounts'].get(x['currency'], Decimal(0)) + Decimal(str(x['total_amount'] or 0))
        lst = o['po_roles'][k]
        got = {x['id']: {'orders': x['orders'], 'pending': x['pending'], 'amounts': {a['currency_code']: Decimal(a['amount']) for a in x['amounts']}} for x in lst}
        check(f'{k}: OC, monto por moneda y pendientes de autorización por persona = Órdenes de Compra (OC activas)', got == grp, f"{got} · {grp}"[:400])
        check(f'{k}: emitidas / autorizadas = OC − pendientes, suma = OC activas y orden de mayor a menor', all(x['authorized'] == x['orders'] - x['pending'] for x in lst)
              and sum(x['orders'] for x in lst) == po['active'] and [x['orders'] for x in lst] == sorted((x['orders'] for x in lst), reverse=True))
    check('personas por función = tarjetas «Compradores de OC», «Preparadas / revisadas» y «Autorizadas con responsable»', len([x for x in o['po_roles']['buyer'] if x['id']]) == po['buyers']
          and sum(x['orders'] for x in o['po_roles']['preparer'] if x['id']) == po['prepared'] and sum(x['orders'] for x in o['po_roles']['authorizer'] if x['id']) == po['authorized'])

    # ---- Periodo sin registros y filtro por cliente ----
    e = get('/api/v1/analytics/overview?from=2099-01-01&to=2099-12-31')
    check('periodo sin registros: detalle vacío', e['buyers']['detail'] == [])
    check('periodo sin registros: seis tarjetas en cero', e['buyers']['summary'] == {'buyers': 0, 'assigned': 0, 'requisitions': 0, 'unassigned': 0}
          and all(e['po_roles']['summary'][k] == 0 for k in ['active', 'buyers', 'prepared', 'preparers', 'authorized', 'authorizers']) and e['po_roles']['summary']['amounts'] == [])
    top = (o.get('top_clients') or [None])[0]
    if top:
        c = get(f"/api/v1/analytics/overview?client={top['id']}")
        check('filtro por cliente: cifras ≤ total', all(c['buyers']['summary'][k] <= rq[k] for k in ['assigned', 'requisitions', 'unassigned'])
              and all(c['po_roles']['summary'][k] <= po[k] for k in ['active', 'prepared', 'authorized']))
finally:
    logout(adm)

for n, ok, d in results: print(('PASS ' if ok else 'FAIL ') + n + (f' — {d}' if d and not ok else ''))
fails = sum(1 for _, ok, _ in results if not ok)
print(f'RESULT: {len(results) - fails}/{len(results)} PASS'); sys.exit(1 if fails else 0)
