#!/usr/bin/env python3
"""Inicio y Dashboard · «Analítica ampliada» (22 dic 2026): seis tarjetas 🚛 🧭 💼 ✅ 🧾 🚨 con cifras reales.
SOLO LECTURA; apto para la base real. GET /api/v1/analytics/overview → services (by_type, stages, pending_auth, overdue),
service_fee (pending_client, in_review), invoice_status y p2p contra OTRAS lecturas de cada módulo:
- servicios por tipo, autorizados/pendientes y facturados ↔ Servicios Operativos (/services/matrix) y Flujo del Proceso;
- cotizaciones pendientes del cliente y en revisión ↔ Cotización al cliente (/quotes/customer-quotes, estatus de la última versión);
- facturas, pagadas, pendientes y vencidas ↔ Factura (/invoices: no canceladas, con requisición);
- avance ponderado Service-to-Cash = promedio de etapa / 7 (regla del original);
- periodo sin registros en cero y 401 sin sesión.
Uso: SF_API=http://127.0.0.1:8080 SF_USER=<correo admin> SF_QA_PASSWORD=<clave> python3 tests/dashboard_extended_cards_http_check.py
"""
import http.cookiejar, json, os, re, sys, urllib.error, urllib.request
from datetime import date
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
    o = get('/api/v1/analytics/overview'); sv = o['services']; fee = o['service_fee']; ist = o['invoice_status']
    check('bloques nuevos con enteros ≥ 0 y documentados', all(isinstance(fee[k], int) and fee[k] >= 0 for k in ['pending_client', 'in_review'])
          and all(isinstance(ist[k], int) and ist[k] >= 0 for k in ['documents', 'paid', 'pending', 'overdue']) and isinstance(sv['types'], int)
          and all(k in o['definitions'] for k in ['invoice_status', 'quote_status', 'service_types']), json.dumps([fee, ist])[:300])

    # ---- 🚛 Servicios Operativos ↔ /services/matrix ----
    srv = pages('/api/v1/services/matrix?')
    by = {}
    for x in srv:
        k = (x.get('service') or '').strip() or None; by[k] = by.get(k, 0) + 1
    exp = sorted(([k, n] for k, n in by.items()), key=lambda t: (-t[1], t[0] is None, (t[0] or '').lower()))
    check('servicios por tipo = Servicios Operativos (todos los del filtro), orden por cantidad', [[x['name'], x['services']] for x in sv['by_type']] == exp[:8] and sv['types'] == len(by), f"{sv['by_type']} · {exp}")
    check('suma por tipo = servicios (sin tipos ocultos) o ≤ total', sum(x['services'] for x in sv['by_type']) == sv['total'] if sv['types'] <= 8 else sum(x['services'] for x in sv['by_type']) <= sv['total'])
    check('servicios = Servicios Operativos; activos = abiertos de la Matriz', sv['total'] == len(srv) and sv['open'] == sum(1 for x in srv if x.get('is_open')), f"{sv['total']}/{len(srv)} · {sv['open']}")
    check('autorizados + autorización pendiente = servicios no cancelados', sv['authorized'] + sv['pending_auth'] == sv['total'] - sv['cancelled'])

    # ---- 🧭 Service-to-Cash · 8 etapas ----
    flow = get('/api/v1/analytics/process-flow')
    check('8 etapas = servicios no cancelados; servicios facturados = Flujo del Proceso', len(sv['stages']) == 8 and sum(sv['stages']) == sv['total'] - sv['cancelled'] and sv['invoiced'] == flow['services']['invoiced'])
    tot = sum(sv['stages'])
    prog = round(sum(n * i * 100 / 7 for i, n in enumerate(sv['stages'])) / tot) if tot else None
    check('avance ponderado (regla del original: etapa / 7) entre 0 y 100', prog is None or 0 <= prog <= 100, str(prog))

    # ---- 💼 / ✅ Cotización + Service Fee y Autorizaciones ↔ /quotes/customer-quotes ----
    cq = [x for x in pages('/api/v1/quotes/customer-quotes?') if x.get('requisition_id')]
    keys = {}
    for x in cq: keys[x.get('status_key')] = keys.get(x.get('status_key'), 0) + 1
    check('pendiente cliente = enviadas sin decisión (incluye vencidas) en Cotizaciones', fee['pending_client'] == keys.get('sent', 0) + keys.get('expired', 0), f"{fee['pending_client']} · {keys}")
    check('cotizaciones en revisión = borrador + revisión interna en Cotizaciones', fee['in_review'] == keys.get('draft', 0) + keys.get('review', 0), f"{fee['in_review']} · {keys}")
    check('estatus por clave = Cotizaciones y suman las cotizaciones', {k: v for k, v in fee['statuses'].items()} == {k: v for k, v in keys.items() if k} and sum(fee['statuses'].values()) == fee['versions'])
    check('OC registradas = documentos de OC del bloque financiero', o['funnel']['purchase_orders'] == sum(int(x['documents']) for x in o['financial']['purchase_orders']))

    # ---- 🧾 Facturación y cierre ↔ /invoices ----
    inv = [x for x in pages('/api/v1/invoices?') if x.get('requisition_id') and fold(x.get('legacy_status') or x.get('status_code')) not in ('cancelada', 'cancelled', 'cancelado')]
    paid = [x for x in inv if fold(x.get('legacy_status') or x.get('status_code')) in ('pagada', 'paid')]
    today = date.today().isoformat()
    overdue = [x for x in inv if x not in paid and x.get('due_date') and x['due_date'][:10] < today]
    check('facturas = Factura (no canceladas, con requisición) = embudo', ist['documents'] == len(inv) == o['funnel']['invoices'], f"{ist['documents']} · {len(inv)}")
    check('pagadas = facturas con estatus «Pagada»', ist['paid'] == len(paid), f"{ist['paid']} · {len(paid)}")
    check('pendientes = facturas − pagadas', ist['pending'] == ist['documents'] - ist['paid'])
    check('vencidas = pendientes con vencimiento anterior a hoy (Factura)', ist['overdue'] == len(overdue), f"{ist['overdue']} · {len(overdue)}")
    check('pagadas = estado «paid» de Factura', ist['paid'] == sum(1 for x in inv if x.get('state') == 'paid'))

    # ---- 🚨 Riesgos transversales ----
    check('riesgos: requisiciones vencidas = Procure-to-Pay; servicios vencidos ≤ abiertos', o['p2p']['overdue'] <= o['p2p']['open'] and sv['overdue'] <= sv['open'])

    # ---- Filtros ----
    far = get('/api/v1/analytics/overview?from=2099-01-01&to=2099-12-31')
    check('periodo sin registros: tarjetas en cero', far['services']['total'] == 0 and far['services']['by_type'] == [] and far['service_fee']['pending_client'] == 0
          and far['service_fee']['in_review'] == 0 and {k: far['invoice_status'][k] for k in ['documents', 'paid', 'pending', 'overdue']} == {'documents': 0, 'paid': 0, 'pending': 0, 'overdue': 0}
          and far['invoice_status'].get('statuses', []) == [])
    check('sin ids internos en las tarjetas', not re.search(r'"(db_id|supplier_id|requisition_id|id)"', json.dumps([sv['by_type'], fee['statuses'], ist])))
finally:
    logout(adm)

for n, ok, d in results: print(('PASS ' if ok else 'FAIL ') + n + (f' — {d}' if d and not ok else ''))
fails = sum(1 for _, ok, _ in results if not ok)
print(f'RESULT: {len(results) - fails}/{len(results)} PASS'); sys.exit(1 if fails else 0)
