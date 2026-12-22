#!/usr/bin/env python3
"""Inicio y Dashboard · tarjetas «Procure-to-Pay» y «Service-to-Cash», «Distribución Procure-to-Pay · 15 etapas» y «Estado
Procure-to-Pay» (22 dic 2026). SOLO LECTURA; apto para la base real.
GET /api/v1/analytics/overview → p2p (abiertos, vencidos, decisión del cliente, cerrados, avance ponderado) y services
(activos, autorización pendiente, vencidos, facturados) contra OTRAS lecturas:
- p2p ↔ Flujo del Proceso (GET /analytics/process-flow → p2p: total, abiertos, cerrados, pendientes del cliente, sin etapa);
- vencidos y avance ↔ Matriz de requisiciones (GET /recovery/matrix: etapa, avance y fecha requerida), sin la ruta de servicios
  (con SF_SQLQ se obtiene de la base qué requisiciones son de servicios; sin SF_SQLQ solo se comprueban los límites);
- services ↔ Flujo del Proceso (servicios, autorización pendiente, facturados) y Servicios Operativos (GET /services/matrix:
  estatus y fecha requerida);
- filtros de periodo y cliente, 401 sin sesión y sin ids internos.
Uso: SF_API=http://127.0.0.1:8080 SF_USER=<correo admin> SF_QA_PASSWORD=<clave> [SF_SQLQ=<cmd mariadb>] python3 tests/dashboard_p2p_s2c_http_check.py
"""
import http.cookiejar, json, os, re, shlex, subprocess, sys, unicodedata, urllib.error, urllib.parse, urllib.request
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); SQLQ = os.environ.get('SF_SQLQ', '')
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
def sql(q):
    r = subprocess.run(shlex.split(SQLQ) + ['-N', '-B', '-e', q], capture_output=True, text=True, timeout=60)
    if r.returncode: raise RuntimeError('SF_SQLQ falló (sin mostrar credenciales).')
    return [l.split('\t') for l in r.stdout.splitlines()]
fold = lambda s: ''.join(c for c in unicodedata.normalize('NFD', (s or '').strip().lower()) if unicodedata.category(c) != 'Mn')

check('sin sesión: 401', status(session(), '/api/v1/analytics/overview') == 401)
adm = session(USER)
try:
    get = lambda p: json.loads(adm.open(API + p).read())
    o = get('/api/v1/analytics/overview'); p = o['p2p']; sv = o['services']
    keys = ['total', 'open', 'overdue', 'pending_client', 'closed', 'unmapped', 'stage_count']
    check('p2p: enteros ≥ 0 y avance 0-100 o vacío', all(isinstance(p.get(k), int) and p[k] >= 0 for k in keys) and (p['progress'] is None or 0 <= p['progress'] <= 100), json.dumps(p))
    check('p2p: abiertos = total − cerrados; vencidos y decisión del cliente ≤ abiertos', p['open'] == p['total'] - p['closed'] and p['overdue'] <= p['open'] and p['pending_client'] <= p['open'])
    check('p2p: fecha de hoy de la organización (AAAA-MM-DD)', re.match(r'^\d{4}-\d{2}-\d{2}$', p.get('today') or ''))

    f = get('/api/v1/analytics/process-flow'); fp = f['p2p']
    check('p2p = pestaña Procure-to-Pay del Flujo del Proceso (total, abiertos, cerrados, pendientes del cliente, sin etapa, etapas)',
          [p['total'], p['open'], p['closed'], p['pending_client'], p['unmapped'], p['stage_count']] == [fp['total'], fp['open'], fp['closed'], fp['pending_client'], fp['unmapped'], len(fp['stage_names'])],
          f"dashboard {[p[k] for k in ['total', 'open', 'closed', 'pending_client', 'unmapped', 'stage_count']]} · flujo {[fp['total'], fp['open'], fp['closed'], fp['pending_client'], fp['unmapped'], len(fp['stage_names'])]}")
    check('p2p: cerrados = etapa «Factura y cierre» del flujo; decisión del cliente = etapa «Envío al cliente»', p['closed'] == fp['stages'][14] and p['pending_client'] == fp['stages'][9])
    # ---- «Distribución Procure-to-Pay · 15 etapas» y «Estado Procure-to-Pay» (22 dic 2026) ----
    check('distribución: 15 etapas con los mismos nombres y conteos que el Flujo del Proceso', len(p['stages']) == 15 and p['stages'] == fp['stages'] and p['stage_names'] == fp['stage_names'],
          f"{p['stages']} · {fp['stages']}")
    check('distribución: suma de las 15 etapas = total − sin etapa', sum(p['stages']) == p['total'] - p['unmapped'])
    check('estado: en tiempo + vencidos + factura/cierre + sin etapa = total', p['on_time'] + p['overdue'] + p['closed'] + p['unmapped'] == p['total'])
    check('estado: vencidos ≤ procesos en las etapas 1 a 13 (antes de la entrega)', p['overdue'] <= sum(p['stages'][:13]))

    rows = get('/api/v1/recovery/matrix')['items']
    if SQLQ:
        service = {r[0] for r in sql("SELECT r.folio FROM requisitions r WHERE r.route_code='service' OR EXISTS (SELECT 1 FROM service_orders so WHERE so.organization_id=r.organization_id AND so.requisition_id=r.id)")}
        scope = [r for r in rows if r['folio'] not in service]
        known = [r for r in scope if r['stage_index'] is not None]
        overdue = sum(1 for r in known if r['stage_index'] < 6 and r.get('need_date') and str(r['need_date'])[:10] < p['today'])
        prog = round(sum(r['progress'] for r in known) / len(known)) if known else None
        check('p2p: total = requisiciones de la Matriz sin la ruta de servicios', p['total'] == len(scope), f"{p['total']} · {len(scope)}")
        check('p2p: vencidos = Matriz (etapa antes de «Entrega y aceptación» y fecha requerida anterior a hoy)', p['overdue'] == overdue, f"{p['overdue']} · {overdue}")
        check('p2p: avance ponderado = promedio del avance de la Matriz', p['progress'] == prog, f"{p['progress']} · {prog}")
    else:
        check('p2p: vencidos ≤ requisiciones de la Matriz con fecha vencida (sin SF_SQLQ)', p['overdue'] <= sum(1 for r in rows if r['stage_index'] is not None and r['stage_index'] < 6 and r.get('need_date') and str(r['need_date'])[:10] < p['today']))

    # ---- Service-to-Cash ----
    fs = f['services']
    check('services: total, autorización pendiente y facturados = Flujo del Proceso', [sv['total'], sv['pending_auth'], sv['invoiced']] == [fs['total'], fs['pending_auth'], fs['invoiced']],
          f"{[sv['total'], sv['pending_auth'], sv['invoiced']]} · {[fs['total'], fs['pending_auth'], fs['invoiced']]}")
    items, pg = [], 1
    while True:
        d = get(f'/api/v1/services/matrix?page={pg}&page_size=50'); items += d['items']
        if len(items) >= d['total'] or pg >= 50: break
        pg += 1
    def is_open(x):
        st = fold(x.get('status')); return 'cancel' not in st and st not in ('completado', 'facturado')
    act = [x for x in items if is_open(x)]
    ov = sum(1 for x in act if x.get('required_date') and str(x['required_date'])[:10] < p['today'])
    check('services: total = Servicios Operativos', sv['total'] == len(items), f"{sv['total']} · {len(items)}")
    check('services: activos = Servicios Operativos sin completar, facturar ni cancelar', sv['open'] == len(act), f"{sv['open']} · {len(act)}")
    check('services: vencidos = activos con fecha requerida anterior a hoy', sv['overdue'] == ov, f"{sv['overdue']} · {ov}")
    check('services: autorización pendiente + autorizados + cancelados = total', sv['pending_auth'] + sv['authorized'] + sv['cancelled'] == sv['total'])

    # ---- Filtros ----
    far = get('/api/v1/analytics/overview?from=2099-01-01&to=2099-12-31')
    check('periodo sin registros: ambas tarjetas en cero y sin avance', all(far['p2p'][k] == 0 for k in ['total', 'open', 'overdue', 'on_time', 'pending_client', 'closed']) and far['p2p']['progress'] is None and sum(far['p2p']['stages']) == 0
          and all(far['services'][k] == 0 for k in ['total', 'open', 'overdue', 'pending_auth', 'invoiced']))
    tops = o.get('top_clients') or []
    if tops:
        one = get('/api/v1/analytics/overview?client=' + urllib.parse.quote(tops[0]['id']))
        check('filtro de cliente: p2p y servicios ≤ el total', all(one['p2p'][k] <= p[k] for k in ['total', 'open', 'overdue', 'on_time', 'closed']) and one['services']['total'] <= sv['total']
              and all(a <= b for a, b in zip(one['p2p']['stages'], p['stages'])))
    check('sin ids internos en los bloques', not re.search(r'"(id|db_id|requisition_id)"', json.dumps([p, {k: v for k, v in sv.items() if k != 'money'}])))
finally:
    logout(adm)

for n, ok, d in results: print(('PASS ' if ok else 'FAIL ') + n + (f' — {d}' if d and not ok else ''))
fails = sum(1 for _, ok, _ in results if not ok)
print(f'RESULT: {len(results) - fails}/{len(results)} PASS'); sys.exit(1 if fails else 0)
