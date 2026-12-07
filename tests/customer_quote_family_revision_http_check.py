#!/usr/bin/env python3
"""Cotizaciones › «Editar» (tarjetas 8/9) en una requisición con VARIAS familias de cotización al cliente (HTTP, 4 dic 2026).

En los expedientes importados del sistema original una misma requisición puede tener varias cotizaciones con folio propio
(cada una es una «familia» con su revisión vigente). Antes, la nueva revisión solo se aceptaba desde la cotización con la revisión
más alta de TODA la requisición y «Editar» quedaba bloqueado en las demás («Hay una revisión más reciente…»). Regla vigente:
la base debe ser la última versión de SU familia; sigue habiendo un solo borrador de SupplyFlow por requisición.

Comprueba: revisión desde la familia de revisión menor (201, Rev. = la de su familia + 1, folio «base-N», la base NO cambia),
otra revisión mientras existe el borrador (409 DRAFT_EXISTS), una versión que ya no es la vigente de su familia cuando ya no hay
borrador (409 NOT_CURRENT_REVISION, tras pasar la revisión a revisión interna), que la otra familia sí puede revisarse, que el comparativo de la tarjeta 6 entrega primero el borrador de SupplyFlow (editable) aunque otra familia
tenga revisión más alta, y que la otra familia sigue vigente y sin cambios.

Requiere la base SINTÉTICA con requisiciones de dos familias «importadas» (en el sandbox de desarrollo se crean con un SQL local, no versionado). ESCRIBE: úsese
SOLO contra la base sintética (SF_SYNTHETIC_WRITES=1). Usuarios: SF_USER (qa.admin.a), SF_REVIEWER_USER (qa.admin.b) y
SF_APPROVER_USER (qa.admin.e), con la misma contraseña de prueba.
"""
import http.cookiejar, json, os, re, sys, urllib.error, urllib.request, uuid
from datetime import date, timedelta
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); PASSWORD = os.environ.get('SF_QA_PASSWORD', '')
U_BUY = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid'); U_REV = os.environ.get('SF_REVIEWER_USER', 'qa.admin.b@supplyflow.invalid')
U_APR = os.environ.get('SF_APPROVER_USER', 'qa.admin.e@supplyflow.invalid')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
B = '/api/v1/quotes'; C = f'{B}/customer-quotes'; results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
TODAY = date.today(); T = TODAY.isoformat()


class S:
    def __init__(self, email):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
        st, out = self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)
        if st != 200: raise SystemExit(f'BLOCKED: no se pudo iniciar sesión como {email} ({st})')
        self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']; self.me = out['user']
    def get(self, p): return json.loads(self.op.open(API + p).read())
    def call(self, method, path, body=None, key='new', extra=None):
        h = {'Content-Type': 'application/json', 'X-SF-CSRF': getattr(self, 'csrf', ''), **(extra or {})}
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        try:
            r = self.op.open(urllib.request.Request(API + path, None if body is None else json.dumps(body).encode(), h, method=method)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            try: return e.code, json.loads(e.read() or b'{}')
            except ValueError: return e.code, {}

code = lambda r: (r[1].get('error') or {}).get('code')
buy, rev, apr = S(U_BUY), S(U_REV), S(U_APR)


def current_rows():
    rows, page = [], 1
    while True:
        l = buy.get(f'{C}?scope=current&group=all&client=all&page={page}&page_size=50'); rows += l['items']
        if len(l['items']) < 50: return rows
        page += 1


def fixture(rows):
    """Requisición con ≥ 2 familias vigentes, sin borrador de SupplyFlow, y una base revisable de revisión menor que otra familia."""
    by = {}
    for r in rows: by.setdefault(r['requisition_id'], []).append(r)
    cands = []
    for rid, fam in by.items():
        if len(fam) < 2 or any(r['supplyflow'] and r['status_key'] == 'draft' for r in fam): continue
        top = max(int(r['revision']) for r in fam)
        low = [r for r in fam if int(r['revision']) < top and r['document_status'] not in ('superseded', 'cancelled') and r['is_current']
               and not (r['supplyflow'] and r['internal_approval_status'] in ('under_review', 'reviewed'))]
        if low: cands.append((0 if low[0]['folio'].startswith('CQ-LEG-') else 1, rid, low[0], [r for r in fam if r['id'] != low[0]['id']]))
    return sorted(cands, key=lambda c: c[0])[0][1:] if cands else None


try:
    rows = current_rows(); fx = fixture(rows)
    if not fx: raise SystemExit('BLOCKED: falta fixture (requisición con dos familias vigentes, creada con un SQL local de la base sintética)')
    rid, base, others = fx; top = max(others, key=lambda r: int(r['revision']))
    check('fixture: requisición con dos familias vigentes y la base es de revisión menor', int(base['revision']) < int(top['revision']),
          f"{base['folio']} Rev. {base['revision']} · {top['folio']} Rev. {top['revision']}")
    bi = buy.get(f"{C}/{base['id']}/internal"); before = bi['item']
    cmp0 = buy.get(f'{B}/comparison?requisition={rid}').get('customer_quote') or {}
    body = {'requisition_id': rid, 'revision_of': base['id'], 'issue_date': T, 'valid_until': (TODAY + timedelta(days=30)).isoformat(), 'currency': before.get('currency') or 'MXN',
            'preparer_id': buy.me['public_id'], 'reviewer_id': rev.me['public_id'], 'approver_id': apr.me['public_id'], 'lead_time': '5 días', 'delivery_place': '', 'payment_terms': '',
            'warranty': '', 'inclusions': '', 'exclusions': '', 'notes': 'Revisión desde «Editar» (familia de revisión menor)', 'fx_date': T, 'usd_mxn': None, 'eur_mxn': None, 'fx_source': 'Manual',
            'discount': '0', 'vat': '16', 'sf_enabled': False, 'sf_pct': '0', 'sf_comments': '',
            'lines': [{'line_id': i['line_id'], 'source': 'previous', 'quote_id': base['id'], 'qty': str(i['quantity']), 'handling': '0', 'margin': '20', 'brand_model': ''}
                      for i in bi['items'] if i.get('line_id') and i.get('cost_amount') is not None]}
    check('la base trae partidas con costo para la revisión', len(body['lines']) > 0, json.dumps(bi['items'])[:200])

    # ---- Nueva revisión desde la familia de revisión MENOR (antes: 409 NOT_CURRENT_REVISION) ----
    key = str(uuid.uuid4()); r = buy.call('POST', C, body, key=key); nv = r[1]
    root = re.sub(r'-R?\d{1,3}$', '', base['folio'])
    check('revisión desde una familia que no es la de revisión más alta: 201', r[0] == 201, str(r)[:300])
    check('Rev. = la de su familia + 1 y folio «base-N»', nv.get('revision') == int(base['revision']) + 1 and str(nv.get('folio', '')).startswith(root + '-'), json.dumps(nv)[:200])
    check('reintento con la misma clave: la misma revisión, sin duplicar', buy.call('POST', C, body, key=key)[1].get('id') == nv.get('id'))
    after = buy.get(f"{C}/{base['id']}/internal")['item']
    check('la base NO cambió (estatus, total y versión de fila)', all(after.get(k) == before.get(k) for k in ('status', 'document_status', 'total_amount', 'version')),
          json.dumps({k: (before.get(k), after.get(k)) for k in ('status', 'total_amount', 'version')}))
    ni = buy.get(f"{C}/{nv['id']}/internal")['item']
    check('misma familia que la base (supersedes) y de SupplyFlow', ni.get('supersedes_id') == base['id'] and ni.get('imported') is False, json.dumps({k: ni.get(k) for k in ('supersedes_id', 'imported')}))
    check('detalle interno: is_current (la nueva es la vigente; la base ya no) para el bloqueo de la tarjeta 6', before.get('is_current') is True and after.get('is_current') is False and ni.get('is_current') is True,
          json.dumps([before.get('is_current'), after.get('is_current'), ni.get('is_current')]))

    # ---- Reglas que se conservan ----
    r = buy.call('POST', C, {**body, 'revision_of': top['id'], 'lines': [{**l, 'quote_id': top['id']} for l in body['lines']]})
    check('otra revisión (otra familia) mientras existe el borrador: 409 DRAFT_EXISTS', r[0] == 409 and code(r) == 'DRAFT_EXISTS', str(r)[:300])
    r = buy.call('POST', C, body)
    check('otra revisión desde la misma base mientras existe el borrador: 409 DRAFT_EXISTS', r[0] == 409 and code(r) == 'DRAFT_EXISTS', str(r)[:300])

    # ---- Tarjeta 6 (comparativo) y tarjetas 8/9 ----
    cmp1 = buy.get(f'{B}/comparison?requisition={rid}').get('customer_quote') or {}
    check('comparativo (tarjeta 6): antes, la de revisión más alta de la requisición', cmp0.get('id') == top['id'], json.dumps(cmp0)[:200])
    check('comparativo (tarjeta 6): ahora entrega el borrador de SupplyFlow, editable, aunque otra familia tenga revisión más alta',
          cmp1.get('id') == nv['id'] and cmp1.get('editable_draft') is True and int(top['revision']) >= int(cmp1.get('revision', 0)), json.dumps(cmp1)[:200])
    rq = next((x for x in buy.get(f'{B}/rfq-requisitions?page=1&page_size=50&q={base["requisition"]}').get('items', []) if x.get('id') == rid), None)
    if rq is not None:
        check('lista de requisiciones (tarjeta 6): el borrador primero', (rq.get('customer_quote') or {}).get('folio') == nv['folio'] and rq['customer_quote'].get('editable_draft') is True, json.dumps(rq.get('customer_quote'))[:200])
    now = {x['id']: x for x in current_rows() if x['requisition_id'] == rid}
    check('tarjetas 8/9: la base ya no es vigente, la revisión sí (borrador) y la otra familia sigue igual',
          base['id'] not in now and now.get(nv['id'], {}).get('status_key') == 'draft' and now.get(top['id'], {}).get('row_version') == top['row_version'],
          json.dumps({k: v.get('folio') for k, v in now.items()}))
    r = buy.call('PUT', f"{C}/{nv['id']}", {k: v for k, v in body.items() if k not in ('requisition_id', 'revision_of')}, key='new')
    check('PUT sin If-Match: 428 (la edición del borrador sigue exigiendo versión)', r[0] == 428, str(r)[:200])

    # ---- Vigencia por familia: sin borrador pendiente (la revisión pasa a revisión interna), la base ya no es la vigente ----
    r = buy.call('POST', f"{C}/{nv['id']}/validate-buyer", {}, extra={'If-Match': '"1"'})
    check('la nueva revisión pasa a revisión interna (validación del comprador)', r[0] == 200, str(r)[:200])
    r = buy.call('POST', C, body)
    check('revisión desde una versión que ya no es la vigente de su familia: 409 NOT_CURRENT_REVISION', r[0] == 409 and code(r) == 'NOT_CURRENT_REVISION', str(r)[:300])
    check('el mensaje nombra la revisión vigente de la familia', nv.get('folio', '#') in json.dumps(r[1], ensure_ascii=False), json.dumps(r[1], ensure_ascii=False)[:250])
    r = buy.call('POST', C, {**body, 'revision_of': top['id'], 'lines': [{**l, 'quote_id': top['id']} for l in body['lines']]})
    check('la otra familia sigue aceptando su nueva revisión (ya no hay borrador): 201 con Rev. de esa familia + 1', r[0] == 201 and r[1].get('revision') == int(top['revision']) + 1
          and str(r[1].get('folio', '')).startswith(re.sub(r'-R?\d{1,3}$', '', top['folio']) + '-'), str(r)[:300])
except SystemExit:
    raise
except Exception as e:  # noqa: BLE001
    check('flujo sin excepciones', False, f'{type(e).__name__}: {e}')

for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n}" + (f'  → {d}' if d and not ok else ''))
failed = sum(1 for r in results if not r[1])
print(f'Cotizaciones · revisión por familia (HTTP): {len(results) - failed}/{len(results)} PASS')
sys.exit(1 if failed else 0)
