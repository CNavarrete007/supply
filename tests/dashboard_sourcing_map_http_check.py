#!/usr/bin/env python3
"""Inicio y Dashboard · «Mapa del abastecimiento» (22 dic 2026). SOLO LECTURA; apto para la base real.
Comprueba las cifras nuevas de GET /api/v1/analytics/overview → sourcing (controlled_items, rfq_lines, direct_items, active_lots,
lots_without_supplier) contra Gestión del Contratista («Estrategia y lotificación»: GET /contractor-management/strategy-setup y
/strategy/{id}, otro código que lee el último plan de cada requisición), los filtros de cliente y periodo, que las seis cifras de
las tarjetas sigan presentes y, con SF_SQLQ (comando mariadb de solo lectura), una tercera cuenta directa en la base.
Uso: SF_API=http://127.0.0.1:8080 SF_USER=<correo admin> SF_QA_PASSWORD=<clave> [SF_SQLQ=<cmd mariadb>] python3 tests/dashboard_sourcing_map_http_check.py
"""
import http.cookiejar, json, os, re, shlex, subprocess, sys, urllib.error, urllib.parse, urllib.request
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); SQLQ = os.environ.get('SF_SQLQ', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD: print('BLOCKED: solo API local y SF_QA_PASSWORD.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
NO_RFQ = 'Precio histórico auto'
NEW = ['controlled_items', 'rfq_lines', 'direct_items', 'active_lots', 'lots_without_supplier']
CARDS = ['to_batch', 'batched', 'items_with_rfq', 'assigned_suppliers', 'pending_rfqs', 'parallel']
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

def expected(plans):
    """Same rules as the map, computed from the strategy screens: active lines in a lot or saved as «Precio histórico auto»."""
    e = dict.fromkeys(NEW, 0)
    for p in plans:
        lines = {}
        for lot in p['lots']:
            e['active_lots'] += 1
            for it in lot['items']:
                lines[it['id']] = max(lines.get(it['id'], 0), 1 if (it.get('strategy') or '') == NO_RFQ else 0)
            if any((it.get('strategy') or '') != NO_RFQ for it in lot['items']) and not any(s['selected'] for s in lot['suppliers']):
                e['lots_without_supplier'] += 1
        for x in p.get('no_rfq_items') or []: lines[x] = 1
        e['controlled_items'] += len(lines); e['direct_items'] += sum(lines.values())
    e['rfq_lines'] = e['controlled_items'] - e['direct_items']
    return e

check('sin sesión: 401', status(session(), '/api/v1/analytics/overview') == 401)
adm = session(USER)
try:
    get = lambda p: json.loads(adm.open(API + p).read())
    o = get('/api/v1/analytics/overview'); src = o['sourcing']
    check('las seis cifras de las tarjetas siguen presentes', all(isinstance(src.get(k), int) and src[k] >= 0 for k in CARDS), json.dumps(src))
    check('cifras nuevas del mapa: enteros ≥ 0', all(isinstance(src.get(k), int) and src[k] >= 0 for k in NEW), json.dumps(src))
    check('controladas = por RFQ + ruta directa', src['controlled_items'] == src['rfq_lines'] + src['direct_items'])
    check('lotes activos ≥ requisiciones lotificadas; sin proveedor ≤ lotes', src['active_lots'] >= src['batched'] and src['lots_without_supplier'] <= src['active_lots'])
    check('definición del mapa documentada', 'Mapa del abastecimiento' in o['definitions']['sourcing'])

    setup = get('/api/v1/contractor-management/strategy-setup')['requisitions']
    plans, names = [], {}
    for r in setup:
        if r['plan_count'] > 0:
            d = get('/api/v1/contractor-management/strategy/' + urllib.parse.quote(r['id']))
            if d.get('plan'): plans.append(d['plan']); names.setdefault(d['item']['client_name'], []).append(d['plan'])
    exp = expected(plans)
    with_lots = sum(1 for p in plans if p['lots'])
    complete = with_lots == src['batched']  # every requisition with lots in its latest plan is listed in «Estrategia y lotificación»
    if SQLQ:
        total = int(sql('SELECT COUNT(DISTINCT requisition_id) FROM sourcing_plans')[0][0])
        complete = complete and total == len(plans)
    if complete:
        check('mapa = «Estrategia y lotificación» de Gestión del Contratista (todas las requisiciones con plan)', all(src[k] == exp[k] for k in NEW), f'mapa {json.dumps({k: src[k] for k in NEW})} · gestión {json.dumps(exp)}')
    else:
        check('mapa ≥ «Estrategia y lotificación» (hay planes de requisiciones que esa pantalla no lista)', all(src[k] >= exp[k] for k in NEW), f'mapa {json.dumps({k: src[k] for k in NEW})} · gestión {json.dumps(exp)}')
    check('hay datos para comparar (al menos un plan con lotes)', with_lots > 0 or src['active_lots'] == 0, f'{len(plans)} planes')

    # Client filter: each client of a planned requisition, compared with its own requisitions.
    clients = {}
    p = 1
    while True:
        d = get(f'/api/v1/catalogs/clients?page={p}&page_size=50')
        for c in d['items']: clients.setdefault(c.get('legal_name') or c.get('name'), []).append(c['id'])
        if p * 50 >= d['total'] or p >= 40: break
        p += 1
    tested = 0
    for name, ps in list(names.items())[:6]:
        ids = clients.get(name, [])
        if len(ids) != 1: continue
        f = get('/api/v1/analytics/overview?client=' + urllib.parse.quote(ids[0]))['sourcing']; e = expected(ps)
        ok = all(f[k] == e[k] for k in NEW) if complete else all(f[k] >= e[k] for k in NEW)
        check(f'filtro de cliente «{name[:40]}»: mapa = sus requisiciones', ok and all(f[k] <= src[k] for k in NEW), f'{json.dumps({k: f[k] for k in NEW})} · {json.dumps(e)}')
        tested += 1
    check('se probó el filtro de cliente al menos una vez', tested > 0 or not names, str(tested))
    far = get('/api/v1/analytics/overview?from=2099-01-01&to=2099-12-31')['sourcing']
    check('periodo sin requisiciones: el mapa queda en cero', all(far[k] == 0 for k in NEW), json.dumps(far))

    if SQLQ:
        rows = sql("""SELECT COUNT(*),COALESCE(SUM(direct),0) FROM (SELECT item,MAX(direct) AS direct FROM (
          SELECT sli.requisition_item_id AS item,(COALESCE(sli.strategy,'')='Precio histórico auto') AS direct FROM sourcing_lot_items sli
            JOIN sourcing_lots sl ON sl.id=sli.sourcing_lot_id JOIN sourcing_plans sp ON sp.id=sl.sourcing_plan_id
            JOIN requisition_items ri ON ri.id=sli.requisition_item_id AND ri.cancelled_at IS NULL
           WHERE sp.version_number=(SELECT MAX(version_number) FROM sourcing_plans m WHERE m.requisition_id=sp.requisition_id)
          UNION ALL
          SELECT ri.id,1 FROM requisition_items ri JOIN sourcing_plans sp ON sp.requisition_id=ri.requisition_id
            AND sp.version_number=(SELECT MAX(version_number) FROM sourcing_plans m WHERE m.requisition_id=sp.requisition_id)
            JOIN workflow_events we ON we.entity_id=ri.requisition_id AND we.workflow_code='sourcing_strategy' AND we.action_code='strategy.saved'
             AND we.id=(SELECT MAX(id) FROM workflow_events w2 WHERE w2.entity_id=we.entity_id AND w2.workflow_code='sourcing_strategy' AND w2.action_code='strategy.saved')
             AND JSON_VALUE(we.payload_json,'$.plan_version')=sp.version_number
             AND JSON_CONTAINS(JSON_EXTRACT(we.payload_json,'$.no_rfq_items'),JSON_QUOTE(ri.public_id))
           WHERE ri.cancelled_at IS NULL) u GROUP BY item) x""")[0]
        lots = sql("""SELECT COUNT(*) FROM sourcing_lots sl JOIN sourcing_plans sp ON sp.id=sl.sourcing_plan_id
          WHERE sp.version_number=(SELECT MAX(version_number) FROM sourcing_plans m WHERE m.requisition_id=sp.requisition_id)""")[0][0]
        check('base de datos (cuenta directa): controladas, ruta directa y lotes activos', [src['controlled_items'], src['direct_items'], src['active_lots']] == [int(rows[0]), int(rows[1]), int(lots)],
              f"mapa {[src['controlled_items'], src['direct_items'], src['active_lots']]} · base {[rows[0], rows[1], lots]}")
    body = json.dumps(o['sourcing'])
    check('sin ids internos en el bloque', not re.search(r'"(id|db_id|requisition_id)"', body))
finally:
    logout(adm)

for n, ok, d in results: print(('PASS ' if ok else 'FAIL ') + n + (f' — {d}' if d and not ok else ''))
fails = sum(1 for _, ok, _ in results if not ok)
print(f'RESULT: {len(results) - fails}/{len(results)} PASS'); sys.exit(1 if fails else 0)
