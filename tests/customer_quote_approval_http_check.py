#!/usr/bin/env python3
"""Cotizaciones › control interno de la cotización al cliente (HTTP, 30 nov 2026): Borrador → Validar comprador → Revisión →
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
    ids = {buy.me['public_id'], rev.me['public_id'], apr.me['public_id']}
    if len(ids) != 3: raise SystemExit('BLOCKED: Comprador, Revisó y Autorizó deben ser tres usuarios distintos')
    st = buy.get(f'{B}/write-status')
    check('write-status: OK y 125 permisos', st.get('code') == 'OK' and st.get('expected_grants') == 125, json.dumps(st)[:200])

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
    row = lambda s=buy: next((x for x in s.get(f"{C}?page=1&page_size=10&scope=all&q={cq['folio']}")['items'] if x['id'] == cq['id']), {})
    det = lambda: buy.get(P)
    r0 = row()
    check('lista: el borrador trae Comprador/Revisó/Autorizó asignados, versión y marca SupplyFlow', r0.get('preparer_id') == buy.me['public_id'] and r0.get('reviewer_assigned_id') == rev.me['public_id']
          and r0.get('approver_assigned_id') == apr.me['public_id'] and r0.get('supplyflow') is True and r0.get('row_version') == ver and r0.get('status_key') == 'draft', json.dumps(r0)[:300])

    # ---- Protecciones de la ruta ----
    anon = S()
    check('sin sesión: 401', anon.call('POST', f'{P}/validate-buyer', {}, ifm=ver, csrf=False)[0] == 401)
    if NONADMIN:
        o = S(NONADMIN); check('sin Master Admin: 403', o.call('POST', f'{P}/validate-buyer', {}, ifm=ver)[0] == 403)
    check('sin CSRF: 403', buy.call('POST', f'{P}/validate-buyer', {}, ifm=ver, csrf=False)[0] == 403)
    check('sin If-Match: 428', buy.call('POST', f'{P}/validate-buyer', {})[0] == 428)
    check('con datos en el cuerpo: 422', buy.call('POST', f'{P}/validate-buyer', {'x': 1}, ifm=ver)[0] == 422)
    check('cotización inexistente: 404', buy.call('POST', f'{C}/{ZERO}/validate-buyer', {}, ifm=1)[0] == 404)
    check('borrador: envío y decisión del cliente no proceden (≠ 2xx; ver customer_quote_client_http_check.py)', not 200 <= buy.call('POST', f'{P}/send', {}, ifm=ver)[0] < 300 and not 200 <= buy.call('POST', f'{P}/decision', {}, ifm=ver)[0] < 300)

    # ---- Orden de los pasos y firmante asignado ----
    r = rev.call('POST', f'{P}/review', {}, ifm=ver)
    check('revisar antes de la validación del comprador: 409 INVALID_STATE', r[0] == 409 and code(r) == 'INVALID_STATE', str(r))
    r = rev.call('POST', f'{P}/validate-buyer', {}, ifm=ver)
    check('validar comprador con otra persona: 409 NOT_ASSIGNED_SIGNER', r[0] == 409 and code(r) == 'NOT_ASSIGNED_SIGNER', str(r))
    check('versión vieja: 412', buy.call('POST', f'{P}/validate-buyer', {}, ifm=ver + 5)[0] == 412)
    k1 = str(uuid.uuid4())
    r = buy.call('POST', f'{P}/validate-buyer', {}, key=k1, ifm=ver)
    check('Comprador valida: 200, «En revisión interna», versión +1 y huella SHA-256', r[0] == 200 and r[1].get('status') == 'En revisión interna' and r[1].get('internal_approval_status') == 'under_review'
          and r[1].get('version') == ver + 1 and re.fullmatch(r'[0-9a-f]{64}', r[1].get('content_sha256', '')), str(r))
    h1 = r[1].get('content_sha256'); ver += 1
    r2 = buy.call('POST', f'{P}/validate-buyer', {}, key=k1, ifm=ver - 1)
    check('reintento con la misma Idempotency-Key: misma respuesta sin repetir', r2[0] == 200 and r2[1].get('replayed') is True)
    st, e = buy.call('PUT', P, EDIT, ifm=ver)
    check('en revisión el borrador ya no se edita (409 NOT_A_DRAFT)', st == 409 and (e.get('error') or {}).get('code') == 'NOT_A_DRAFT', f'{st} {e}')
    check('lista: «En revisión interna» (status_key review), sin firma de revisión todavía', row().get('status_key') == 'review' and not row().get('reviewed_by'))
    r = apr.call('POST', f'{P}/authorize', {}, ifm=ver)
    check('autorizar antes de la revisión: 409 INVALID_STATE', r[0] == 409 and code(r) == 'INVALID_STATE', str(r))
    for who, s_ in (('Autorizó', apr), ('el Comprador', buy)):
        r = s_.call('POST', f'{P}/review', {}, ifm=ver)
        check(f'revisar como {who}: 409 NOT_ASSIGNED_SIGNER', r[0] == 409 and code(r) == 'NOT_ASSIGNED_SIGNER', str(r))
    r = rev.call('POST', f'{P}/review', {}, ifm=ver)
    check('Revisó registra su revisión: 200, misma huella que firmó el comprador', r[0] == 200 and r[1].get('internal_approval_status') == 'reviewed' and r[1].get('content_sha256') == h1, str(r))
    ver += 1
    r = rev.call('POST', f'{P}/authorize', {}, ifm=ver)
    check('autorizar como Revisó: 409 NOT_ASSIGNED_SIGNER (segregación)', r[0] == 409 and code(r) == 'NOT_ASSIGNED_SIGNER', str(r))
    r = apr.call('POST', f'{P}/authorize', {}, ifm=ver)
    check('Autorizó autoriza: 200 «Autorizada internamente»', r[0] == 200 and r[1].get('status') == 'Autorizada internamente' and r[1].get('internal_approval_status') == 'approved', str(r))
    ver += 1
    d = det(); it = d['item']; sg = d.get('signatures', [])
    check('firma electrónica: tres firmas (comprador, revisión, autorización) con sus firmantes y la misma huella', [x['role'] for x in sg] == ['cq_buyer', 'cq_reviewer', 'cq_approver']
          and [x['signer'] for x in sg] == [buy.me['name'], rev.me['name'], apr.me['name']] and {x['content_sha256'] for x in sg} == {h1} and all(x['integrity'] == 'verified' for x in sg), json.dumps(sg, ensure_ascii=False)[:400])
    check('formato: Revisó y Autorizó registrados (firmados), autorizada y SIN enviar al cliente', it.get('reviewed_by') == rev.me['name'] and it.get('approved_by') == apr.me['name']
          and it.get('internal_approval_status') == 'approved' and it.get('document_status') == 'draft' and it.get('client_decision_status') == 'not_recorded', json.dumps(it, ensure_ascii=False)[:300])
    rr = row()
    check('matriz: «Autorizada internamente» (authorized) con Revisó y Autorizó', rr.get('status_key') == 'authorized' and rr.get('reviewed_by') == rev.me['name'] and rr.get('approved_by') == apr.me['name'], json.dumps(rr)[:250])
    r = apr.call('POST', f'{P}/return', {'reason': 'Prueba de devolución tardía'}, ifm=ver)
    check('ya autorizada: no se devuelve (409 INVALID_STATE; cambios vía «Solicitar modificación»)', r[0] == 409 and code(r) == 'INVALID_STATE', str(r))
    r = apr.call('POST', f'{P}/authorize', {}, ifm=ver)
    check('autorizar dos veces: 409 INVALID_STATE', r[0] == 409 and code(r) == 'INVALID_STATE', str(r))
    log = buy.get('/api/v1/audit-events?module=quotes&page_size=50')['items']
    acts = [x['action'] for x in log if cq['folio'] in json.dumps(x, ensure_ascii=False)]
    check('bitácora: validate_buyer, review y authorize', {'customer_quote.validate_buyer', 'customer_quote.review', 'customer_quote.authorize'} <= set(acts), str(acts))

    # ---- Devolución a borrador con motivo ----
    req2, cq2, EDIT2 = draft(); P2 = f"{C}/{cq2['id']}"; v2 = cq2['version']
    must(buy.call('POST', f'{P2}/validate-buyer', {}, ifm=v2), 'validación'); v2 += 1
    r = rev.call('POST', f'{P2}/return', {}, ifm=v2)
    check('devolver sin motivo: 422 (campo reason)', r[0] == 422 and (r[1].get('error') or {}).get('field') == 'reason', str(r))
    r = rev.call('POST', f'{P2}/return', {'reason': 'Ajustar el margen de la partida 1'}, ifm=v2)
    check('Revisó devuelve a borrador con motivo: 200 «Borrador»', r[0] == 200 and r[1].get('status') == 'Borrador' and r[1].get('internal_approval_status') == 'not_requested', str(r))
    v2 += 1
    st, e = buy.call('PUT', P2, {**EDIT2, 'lines': [{**EDIT2['lines'][0], 'margin': '25'}]}, ifm=v2)
    check('devuelta: el borrador vuelve a editarse (PUT 200)', st == 200, f'{st} {e}'); v2 += 1
    r = buy.call('POST', f'{P2}/validate-buyer', {}, ifm=v2)
    check('nueva validación: otra huella (el contenido cambió)', r[0] == 200 and r[1].get('content_sha256') not in (None, '') and r[1]['content_sha256'] != h1, str(r)); v2 += 1
    must(rev.call('POST', f'{P2}/review', {}, ifm=v2), 'revisión'); v2 += 1
    r = apr.call('POST', f'{P2}/return', {'reason': 'Falta la garantía'}, ifm=v2)
    check('Autorizó también puede devolver tras la revisión: 200 y se borra la revisión', r[0] == 200 and not buy.get(P2)['item'].get('reviewed_by'), str(r))
    d2 = buy.get(P2)
    check('historial de firmas conservado (2 validaciones, 1 revisión)', [x['role'] for x in d2.get('signatures', [])] == ['cq_buyer', 'cq_buyer', 'cq_reviewer'], json.dumps(d2.get('signatures'))[:300])
    log = buy.get('/api/v1/audit-events?module=quotes&page_size=50')['items']
    ret = [x for x in log if x['action'] == 'customer_quote.return' and cq2['folio'] in json.dumps(x, ensure_ascii=False)]
    check('bitácora: devoluciones con su motivo', len(ret) == 2 and any('Ajustar el margen' in json.dumps(x, ensure_ascii=False) for x in ret), str(len(ret)))
    print(f"Sintéticas: {cq['folio']} (autorizada), {cq2['folio']} (devuelta)")
except SystemExit:
    raise
except Exception as e:
    check('flujo sin excepciones', False, f'{type(e).__name__}: {e}')

w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for _, ok, _ in results if not ok)
print(f'\nCotizaciones · revisión y autorización interna (HTTP): {len(results) - failed}/{len(results)} {"PASS" if not failed else "FAIL"}'); sys.exit(1 if failed else 0)
