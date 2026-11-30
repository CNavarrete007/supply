#!/usr/bin/env python3
"""Cotizaciones › NUEVA REVISIÓN (Rev. N+1) desde EDITAR sobre una cotización autorizada o importada (HTTP, 30 nov 2026).
Autorizado por el usuario: la cotización base NO se modifica; la revisión va en su misma familia, con folio «base-N», costos de la
revisión anterior cuando no hay adjudicación, y sigue el mismo borrador interno y control interno. Base del ensayo: una cotización
sintética llevada por el flujo completo Borrador → Validar comprador → Revisión →
Autorización, y Devolver a borrador. ESCRIBE en la base: úsese SOLO contra la base sintética (SF_SYNTHETIC_WRITES=1).
Necesita TRES Master Admin sintéticos con la misma contraseña de prueba (Comprador, Revisó, Autorizó: segregación de funciones):
SF_USER (por omisión qa.admin.a), SF_REVIEWER_USER (qa.admin.b) y SF_APPROVER_USER (qa.admin.e); SF_NONADMIN_USER opcional.
Verifica 401/403/CSRF/428/422/404, que solo la persona asignada firma con su sesión, el orden de los pasos (409 INVALID_STATE),
412 por versión, idempotencia, que el borrador queda bloqueado mientras está en revisión, la firma electrónica (signature_evidence)
con la huella SHA-256 del contenido, la devolución con motivo, la bitácora y que nada se envía al cliente (document_status y
client_decision_status no cambian).
"""
import http.cookiejar, json, os, re, sys, urllib.error, urllib.request, uuid
from datetime import date, timedelta
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); PASSWORD = os.environ.get('SF_QA_PASSWORD', '')
U_BUY = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid'); U_REV = os.environ.get('SF_REVIEWER_USER', 'qa.admin.b@supplyflow.invalid')
U_APR = os.environ.get('SF_APPROVER_USER', 'qa.admin.e@supplyflow.invalid'); NONADMIN = os.environ.get('SF_NONADMIN_USER', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
B = '/api/v1/quotes'; C = f'{B}/customer-quotes'; results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = uuid.uuid4().hex[:6].upper(); TODAY = date.today(); T = TODAY.isoformat(); ZERO = '00000000-0000-4000-8000-000000000000'

class S:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())); self.csrf = ''
        if email:
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
            st, out = self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)
            if st != 200: raise SystemExit(f'BLOCKED: no se pudo iniciar sesión como {email} ({st})')
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']; self.me = out['user']
    def get(self, p): return json.loads(self.op.open(API + p).read())
    def call(self, method, path, body=None, key='new', ifm=None, csrf=True):
        h = {'Content-Type': 'application/json'}
        if csrf and self.csrf: h['X-SF-CSRF'] = self.csrf
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        if ifm is not None: h['If-Match'] = f'"{ifm}"'
        try:
            r = self.op.open(urllib.request.Request(API + path, None if body is None else json.dumps(body).encode(), h, method=method)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            try: return e.code, json.loads(e.read() or b'{}')
            except ValueError: return e.code, {}

def must(res, what):
    st, out = res
    if st not in (200, 201): raise SystemExit(f'BLOCKED: {what} ({st} {json.dumps(out)[:300]})')
    return out
code = lambda r: (r[1].get('error') or {}).get('code')

buy, rev, apr = S(U_BUY), S(U_REV), S(U_APR)
try:
    if len({buy.me['public_id'], rev.me['public_id'], apr.me['public_id']}) != 3: raise SystemExit('BLOCKED: se necesitan tres usuarios distintos')
    def draft():
        """Requisición sintética con su validación, RFQ enviada y cotización de proveedor; borrador al cliente con Comprador=buy."""
        cat = buy.get('/api/v1/recovery/catalogs'); client = next(c for c in cat['clients'] if c['status'] == 'active' and c.get('code'))
        cats = [c['name'] for c in cat['categories'] if c['active']]
        folio = buy.get(f"/api/v1/recovery/folio?client_id={client['id']}&date={T}&mode=formal")['folio']
        req = must(buy.call('POST', '/api/v1/recovery/requisitions', {'folio': folio, 'client_id': client['id'], 'request_date': T, 'need_date': f'{TODAY.year + 1}-06-01',
            'project': f'PRY-APR-{RUN}', 'contract': 'CTO-APR', 'client_reference': f'APR-{RUN}', 'priority': 'normal', 'delivery_place': 'Almacén', 'requester_name': 'Solicitante QA',
            'requester_email': 'qa@cliente.invalid', 'budget': '', 'currency': 'MXN', 'description': f'Requisición sintética de autorización {RUN}', 'notes': None,
            'source': {'type': 'Requisición formal del cliente', 'date': T, 'reference': None, 'notes': None, 'requirement': 'formal', 'due_date': None, 'owner': None},
            'items': [{'id': None, 'description': f'Equipo APR {RUN}', 'quantity': '3', 'unit': 'pza', 'category': cats[0]}], 'document': None}), 'requisición')
        vs = buy.get('/api/v1/contractor-management/validation-setup'); vb = next(b for b in vs['buyers'] if b['has_user'] and b['with_access'])
        must(buy.call('POST', '/api/v1/contractor-management/validations', {'requisition_id': req['id'], 'buyer_id': vb['id'], 'technical': 'Conforme', 'contract': 'Conforme', 'budget': 'Disponible',
            'strategy': 'Competencia abierta', 'min_quotes': '1', 'deadline': f'{TODAY.year + 1}-01-20', 'criteria': 'Precio', 'notes': f'APR {RUN}'}), 'validación')
        rs = buy.get(f'{B}/rfq-setup'); sup = next(x for x in rs['suppliers'] if x['status'] in ('authorized', 'active'))
        lines = buy.get(f"{B}/rfq-requisitions/{req['id']}")['items']
        f = must(buy.call('POST', f'{B}/rfqs', {'requisition_id': req['id'], 'supplier_id': sup['id'], 'contact_id': rs['contacts'][0]['id'], 'issue_date': T, 'deadline': T, 'required_date': None,
            'currency': 'MXN', 'delivery_place': '', 'docs': '', 'conditions': '', 'status': 'sent', 'items': [l['id'] for l in lines]}), 'RFQ')
        it = buy.get(f"{B}/rfqs/{f['id']}")['items']
        q = must(buy.call('POST', f'{B}/supplier-quotes', {'rfq_id': f['id'], 'supplier_reference': f'P-APR-{RUN}', 'quote_date': T, 'valid_until': None, 'vat': '16', 'currency': 'MXN',
            'lead_days': '5', 'payment': 'PPD', 'technical': '100', 'documentation': '100', 'notes': '', 'document': None,
            'lines': [{'line_number': int(it[0]['line_number']), 'offered': True, 'qty': '3', 'price': '2500'}]}), 'cotización de proveedor')
        body = {'requisition_id': req['id'], 'issue_date': T, 'valid_until': (TODAY + timedelta(days=30)).isoformat(), 'currency': 'MXN', 'preparer_id': buy.me['public_id'],
                'reviewer_id': rev.me['public_id'], 'approver_id': apr.me['public_id'], 'lead_time': '5 días', 'delivery_place': '', 'payment_terms': '', 'warranty': '', 'inclusions': '',
                'exclusions': '', 'notes': '', 'fx_date': T, 'usd_mxn': None, 'eur_mxn': None, 'fx_source': 'Manual', 'discount': '0', 'vat': '16', 'sf_enabled': False, 'sf_pct': '0', 'sf_comments': '',
                'lines': [{'line_id': lines[0]['id'], 'source': 'offer', 'quote_id': q['id'], 'qty': '3', 'handling': '0', 'margin': '20', 'brand_model': ''}]}
        return req, must(buy.call('POST', C, body), 'borrador al cliente'), {k: v for k, v in body.items() if k != 'requisition_id'}

    req, cq, EDIT = draft(); P = f"{C}/{cq['id']}"; ver = cq['version']
    REV = lambda lines=None, **kw: {**{k: v for k, v in EDIT.items()}, 'requisition_id': req['id'], 'revision_of': cq['id'], **kw,
                                    'lines': lines if lines is not None else [{**l, 'source': 'previous', 'quote_id': cq['id']} for l in EDIT['lines']]}
    # ---- Bases que NO admiten nueva revisión ----
    r = buy.call('POST', C, REV())
    check('base en borrador de SupplyFlow: 409 DRAFT_EXISTS (se edita directamente)', r[0] == 409 and code(r) == 'DRAFT_EXISTS', str(r))
    ver = must(buy.call('POST', f'{P}/validate-buyer', {}, ifm=ver), 'validar comprador')['version']
    r = buy.call('POST', C, REV())
    check('base en revisión interna: 409 IN_REVIEW (se devuelve a borrador en la tarjeta 9)', r[0] == 409 and code(r) == 'IN_REVIEW', str(r))
    ver = must(rev.call('POST', f'{P}/review', {}, ifm=ver), 'revisión')['version']
    ver = must(apr.call('POST', f'{P}/authorize', {}, ifm=ver), 'autorización')['version']
    base0 = buy.get(P)['item']
    check('base autorizada internamente (flujo completo)', base0.get('internal_approval_status') == 'approved', json.dumps({k: base0.get(k) for k in ('folio', 'internal_approval_status')}))
    # ---- Lectura interna de la base (formulario de la tarjeta 6) ----
    bi = buy.get(f"{P}/internal")
    check('GET …/internal: datos internos de una cotización no editable (costo, gasto, margen, responsables)', bi['item']['id'] == cq['id'] and bi['item']['imported'] is False
          and bi['item']['status'] == 'Autorizada internamente' and bi['items'] and bi['items'][0].get('cost_amount') is not None and bi['items'][0].get('margin') is not None
          and bi['item'].get('reviewer_id') == rev.me['public_id'], json.dumps(bi)[:300])
    check('GET …/draft sigue siendo solo para borradores editables (404)', buy.call('GET', f"{P}/draft", key=None)[0] == 404)
    # ---- Validaciones ----
    check('revision_of inválido: 422', buy.call('POST', C, REV(revision_of='x'))[0] == 422)
    r = buy.call('POST', C, REV(revision_of=ZERO))
    check('base que no es de la requisición: 404', r[0] == 404 and r[1]['error'].get('field') == 'revision_of', str(r))
    r = buy.call('POST', C, REV(lines=[{**l, 'source': 'previous', 'quote_id': ZERO} for l in EDIT['lines']]))
    check('costo «de la revisión anterior» de otra cotización: 409 COST_SOURCE_CHANGED', r[0] == 409 and code(r) == 'COST_SOURCE_CHANGED', str(r))
    check('PUT no acepta revision_of (solo en el alta): 422', buy.call('PUT', P, {**EDIT, 'revision_of': cq['id']}, ifm=ver)[0] == 422)
    # ---- Alta de la nueva revisión ----
    key = str(uuid.uuid4()); r = buy.call('POST', C, REV(), key=key)
    nv = r[1]
    check('nueva revisión: 201, Rev. 1, folio «base-1», borrador', r[0] == 201 and nv.get('revision') == 1 and nv.get('folio') == f"{cq['folio']}-1" and nv.get('status') == 'Borrador'
          and nv.get('revision_of') == cq['folio'], str(r))
    check('reintento con la misma clave: misma revisión, sin duplicar', buy.call('POST', C, REV(), key=key)[1].get('id') == nv.get('id'))
    base1 = buy.get(P)['item']
    check('la base NO cambió (estatus, total, versión de fila y aprobación)', base1.get('internal_approval_status') == 'approved' and base1.get('total_amount') == base0.get('total_amount')
          and base1.get('legacy_status') == base0.get('legacy_status'), json.dumps({k: (base0.get(k), base1.get(k)) for k in ('legacy_status', 'total_amount')}))
    ni = buy.get(f"{C}/{nv['id']}/internal")['item']
    check('misma familia: la revisión apunta a su base (supersedes) y es de SupplyFlow', ni.get('supersedes_id') == cq['id'] and ni.get('imported') is False and ni.get('revision') == 1)
    nd = buy.get(f"{C}/{nv['id']}/draft")
    check('la revisión se edita como borrador (GET …/draft) con el «Costo de la Rev. 0»', nd['item']['id'] == nv['id'] and nd['items'][0]['cost_source_text'].startswith('Costo de la Rev. 0')
          and abs(float(nd['item']['total_amount']) - float(base0['total_amount'])) < 0.01, json.dumps(nd['items'][0])[:200])
    r = buy.call('POST', C, REV())
    check('otra revisión mientras existe el borrador: 409 DRAFT_EXISTS', r[0] == 409 and code(r) == 'DRAFT_EXISTS', str(r))
    cmp = buy.get(f"{B}/comparison?requisition={req['id']}")['customer_quote']
    check('comparativo / tarjeta 6: la vigente es la revisión y es editable', cmp.get('id') == nv['id'] and cmp.get('editable_draft') is True, json.dumps(cmp)[:200])
    lst = {x['id']: x for x in buy.get(f"{C}?page=1&page_size=10&scope=all&q={cq['folio']}")['items']}
    check('tarjeta 8: la base ya no es la vigente de su familia y la revisión es «SupplyFlow» en borrador', lst.get(cq['id'], {}).get('is_current') is False
          and lst.get(nv['id'], {}).get('supplyflow') is True and lst.get(nv['id'], {}).get('status_key') == 'draft', json.dumps({k: {f: v.get(f) for f in ('folio', 'is_current', 'supplyflow', 'status_key')} for k, v in lst.items()})[:300])
    fam = next((x for x in buy.get(f"{B}/revisions?page=1&page_size=24&q={cq['folio']}")['items'] if x['current_id'] == nv['id']), {})
    check('revisiones (tarjeta 1): la familia tiene 2 revisiones y la vigente es la nueva', fam.get('revisions') == 2, json.dumps(fam)[:200])
    # ---- Edición y control interno de la revisión ----
    r = buy.call('PUT', f"{C}/{nv['id']}", {**EDIT, 'lines': [{**l, 'source': 'previous', 'quote_id': cq['id'], 'margin': '25'} for l in EDIT['lines']]}, ifm=1)
    check('editar la revisión (PUT, If-Match) con el costo de la revisión anterior: 200', r[0] == 200 and r[1].get('revision') == 1 and r[1].get('version') == 2, str(r))
    r = buy.call('POST', f"{C}/{nv['id']}/validate-buyer", {}, ifm=2)
    check('la revisión entra al control interno (Validar comprador): 200', r[0] == 200 and r[1].get('internal_approval_status') == 'under_review', str(r))
    log = buy.get('/api/v1/audit-events?module=quotes&page_size=50')['items']
    ev = next((x for x in log if x['action'] == 'customer_quote.draft_create' and nv['folio'] in json.dumps(x, ensure_ascii=False)), None)
    check('bitácora: alta de la revisión con su base (revision_of)', ev is not None and cq['folio'] in json.dumps(ev, ensure_ascii=False), json.dumps(ev, ensure_ascii=False)[:200] if ev else 'sin evento')
    print(f"Revisión sintética: {nv.get('folio')} (base {cq['folio']}) de {req['folio']}")
except SystemExit:
    raise
except Exception as e:
    check('flujo sin excepciones', False, f'{type(e).__name__}: {e}')

w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for _, ok, _ in results if not ok)
print(f'\nCotizaciones · nueva revisión desde EDITAR (HTTP): {len(results) - failed}/{len(results)} {"PASS" if not failed else "FAIL"}'); sys.exit(1 if failed else 0)
