#!/usr/bin/env python3
"""Cotizaciones › entrega al cliente (Fase 1, 3 dic 2026) · HTTP: PDF oficial (tarjeta 7), registro del envío y de la decisión del
cliente (tarjeta 9). ESCRIBE en la base: úsese SOLO contra la base sintética (SF_SYNTHETIC_WRITES=1).
Necesita TRES Master Admin sintéticos (Comprador, Revisó, Autorizó) para llegar a «Autorizada internamente»:
SF_USER (qa.admin.a), SF_REVIEWER_USER (qa.admin.b) y SF_APPROVER_USER (qa.admin.e); SF_NONADMIN_USER opcional.
Verifica 401/403/CSRF/428/404/412/422 por campo, el orden (no se emite sin autorización, no se envía sin PDF oficial, no se decide
sin envío), una sola emisión/envío/decisión por revisión, idempotencia, fechas (no futuras, no anteriores a la emisión/envío),
que el PDF y la evidencia se guardan privados y se descargan idénticos (SHA-256), que las importadas y las revisiones sustituidas
no se tocan, los estatus en la matriz (authorized → sent → approved / change_requested / rejected), la bitácora y que no se
adjudica nada (awards sin cambios).
"""
import base64, hashlib, http.cookiejar, json, os, re, sys, urllib.error, urllib.request, uuid
from datetime import date, timedelta
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); PASSWORD = os.environ.get('SF_QA_PASSWORD', '')
U_BUY = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid'); U_REV = os.environ.get('SF_REVIEWER_USER', 'qa.admin.b@supplyflow.invalid')
U_APR = os.environ.get('SF_APPROVER_USER', 'qa.admin.e@supplyflow.invalid'); NONADMIN = os.environ.get('SF_NONADMIN_USER', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
B = '/api/v1/quotes'; C = f'{B}/customer-quotes'; results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = uuid.uuid4().hex[:6].upper(); TODAY = date.today(); T = TODAY.isoformat(); ZERO = '00000000-0000-4000-8000-000000000000'
YESTERDAY = (TODAY - timedelta(days=1)).isoformat(); TOMORROW = (TODAY + timedelta(days=1)).isoformat()
PDF = b'%PDF-1.4\n% SupplyFlow QA ' + RUN.encode() + b'\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'
PNG = b'\x89PNG\r\n\x1a\n' + os.urandom(64)
b64 = lambda b: base64.b64encode(b).decode()

class S:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())); self.csrf = ''
        if email:
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
            st, out = self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)
            if st != 200: raise SystemExit(f'BLOCKED: no se pudo iniciar sesión como {email} ({st})')
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']; self.me = out['user']
    def get(self, p): return json.loads(self.op.open(API + p).read())
    def raw(self, p):
        try:
            r = self.op.open(API + p); return r.status, r.headers.get('Content-Type', ''), r.read()
        except urllib.error.HTTPError as e: return e.code, e.headers.get('Content-Type', ''), e.read()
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
field = lambda r: (r[1].get('error') or {}).get('field')

buy, rev, apr = S(U_BUY), S(U_REV), S(U_APR)
try:
    if len({buy.me['public_id'], rev.me['public_id'], apr.me['public_id']}) != 3: raise SystemExit('BLOCKED: se necesitan tres usuarios distintos')
    st = buy.get(f'{B}/write-status')
    check('write-status: OK y 125 permisos (40 de tabla + 85 de columna)', st.get('code') == 'OK' and st.get('expected_grants') == 125, json.dumps(st)[:200])
    cat = buy.get('/api/v1/recovery/catalogs'); CLIENT = next(c for c in cat['clients'] if c['status'] == 'active' and c.get('code'))
    CATS = [c['name'] for c in cat['categories'] if c['active']]

    def draft(tag):
        """Requisición sintética con validación, RFQ enviada y cotización de proveedor; borrador al cliente (Comprador=buy)."""
        folio = buy.get(f"/api/v1/recovery/folio?client_id={CLIENT['id']}&date={T}&mode=formal")['folio']
        req = must(buy.call('POST', '/api/v1/recovery/requisitions', {'folio': folio, 'client_id': CLIENT['id'], 'request_date': T, 'need_date': f'{TODAY.year + 1}-06-01',
            'project': f'PRY-ENT-{RUN}{tag}', 'contract': 'CTO-ENT', 'client_reference': f'ENT-{RUN}{tag}', 'priority': 'normal', 'delivery_place': 'Almacén', 'requester_name': 'Solicitante QA',
            'requester_email': 'qa@cliente.invalid', 'budget': '', 'currency': 'MXN', 'description': f'Requisición sintética de entrega al cliente {RUN}{tag}', 'notes': None,
            'source': {'type': 'Requisición formal del cliente', 'date': T, 'reference': None, 'notes': None, 'requirement': 'formal', 'due_date': None, 'owner': None},
            'items': [{'id': None, 'description': f'Equipo ENT {RUN}{tag}', 'quantity': '2', 'unit': 'pza', 'category': CATS[0]}], 'document': None}), 'requisición')
        vs = buy.get('/api/v1/contractor-management/validation-setup'); vb = next(b for b in vs['buyers'] if b['has_user'] and b['with_access'])
        must(buy.call('POST', '/api/v1/contractor-management/validations', {'requisition_id': req['id'], 'buyer_id': vb['id'], 'technical': 'Conforme', 'contract': 'Conforme', 'budget': 'Disponible',
            'strategy': 'Competencia abierta', 'min_quotes': '1', 'deadline': f'{TODAY.year + 1}-01-20', 'criteria': 'Precio', 'notes': f'ENT {RUN}'}), 'validación')
        rs = buy.get(f'{B}/rfq-setup'); sup = next(x for x in rs['suppliers'] if x['status'] in ('authorized', 'active'))
        lines = buy.get(f"{B}/rfq-requisitions/{req['id']}")['items']
        f = must(buy.call('POST', f'{B}/rfqs', {'requisition_id': req['id'], 'supplier_id': sup['id'], 'contact_id': rs['contacts'][0]['id'], 'issue_date': T, 'deadline': T, 'required_date': None,
            'currency': 'MXN', 'delivery_place': '', 'docs': '', 'conditions': '', 'status': 'sent', 'items': [l['id'] for l in lines]}), 'RFQ')
        it = buy.get(f"{B}/rfqs/{f['id']}")['items']
        q = must(buy.call('POST', f'{B}/supplier-quotes', {'rfq_id': f['id'], 'supplier_reference': f'P-ENT-{RUN}{tag}', 'quote_date': T, 'valid_until': None, 'vat': '16', 'currency': 'MXN',
            'lead_days': '5', 'payment': 'PPD', 'technical': '100', 'documentation': '100', 'notes': '', 'document': None,
            'lines': [{'line_number': int(it[0]['line_number']), 'offered': True, 'qty': '2', 'price': '1800'}]}), 'cotización de proveedor')
        body = {'requisition_id': req['id'], 'issue_date': T, 'valid_until': (TODAY + timedelta(days=30)).isoformat(), 'currency': 'MXN', 'preparer_id': buy.me['public_id'],
                'reviewer_id': rev.me['public_id'], 'approver_id': apr.me['public_id'], 'lead_time': '5 días', 'delivery_place': '', 'payment_terms': '', 'warranty': '', 'inclusions': '',
                'exclusions': '', 'notes': '', 'fx_date': T, 'usd_mxn': None, 'eur_mxn': None, 'fx_source': 'Manual', 'discount': '0', 'vat': '16', 'sf_enabled': False, 'sf_pct': '0', 'sf_comments': '',
                'lines': [{'line_id': lines[0]['id'], 'source': 'offer', 'quote_id': q['id'], 'qty': '2', 'handling': '0', 'margin': '20', 'brand_model': ''}]}
        return req, must(buy.call('POST', C, body), 'borrador al cliente'), body

    def authorized(tag):
        req, cq, body = draft(tag); P = f"{C}/{cq['id']}"; ver = cq['version']
        for s_, step in ((buy, 'validate-buyer'), (rev, 'review'), (apr, 'authorize')):
            must(s_.call('POST', f'{P}/{step}', {}, ifm=ver), step); ver += 1
        return req, cq, body, ver

    row = lambda cq: next((x for x in buy.get(f"{C}?page=1&page_size=10&scope=all&q={cq['folio']}")['items'] if x['id'] == cq['id']), {})
    awards_before = buy.get(f'{B}/awards?status=all&page_size=1').get('total')
    issue_body = lambda data=PDF: {'document': {'name': f'COT-{RUN}.pdf', 'data': b64(data)}}
    send_body = lambda **k: {'sent_date': T, 'sent_time': '10:30', 'channel': 'email', 'recipient': 'Comprador del cliente QA', 'recipient_contact': 'compras@cliente.invalid', 'note': '', **k}
    dec_body = lambda **k: {'decision': 'approved', 'date': T, 'time': '12:15', 'channel': 'email', 'actor': 'Gerente de compras del cliente QA', 'note': '', 'evidence': None, **k}

    # ---- Borrador (sin autorizar): nada de lo nuevo procede ----
    _, dq, _ = draft('D'); DP = f"{C}/{dq['id']}"
    r = buy.call('POST', f'{DP}/issue', issue_body(), ifm=dq['version'])
    check('borrador: emitir PDF oficial → 409 NOT_AUTHORIZED', r[0] == 409 and code(r) == 'NOT_AUTHORIZED', str(r))
    r = buy.call('POST', f'{DP}/send', send_body(), ifm=dq['version'])
    check('borrador: registrar envío → 409 NOT_AUTHORIZED', r[0] == 409 and code(r) == 'NOT_AUTHORIZED', str(r))
    r = buy.call('POST', f'{DP}/decision', dec_body(), ifm=dq['version'])
    check('borrador: registrar decisión → 409 NOT_SENT', r[0] == 409 and code(r) == 'NOT_SENT', str(r))

    # ---- Cotización A: autorizada → PDF oficial → envío → aprobada con evidencia ----
    req, cq, body, ver = authorized('A'); P = f"{C}/{cq['id']}"
    anon = S()
    check('sin sesión: 401', anon.call('POST', f'{P}/issue', issue_body(), ifm=ver, csrf=False)[0] == 401)
    if NONADMIN:
        o = S(NONADMIN); check('sin Master Admin: 403', o.call('POST', f'{P}/issue', issue_body(), ifm=ver)[0] == 403)
    check('sin CSRF: 403', buy.call('POST', f'{P}/issue', issue_body(), ifm=ver, csrf=False)[0] == 403)
    check('sin If-Match: 428', buy.call('POST', f'{P}/issue', issue_body())[0] == 428)
    check('cotización inexistente: 404', buy.call('POST', f'{C}/{ZERO}/issue', issue_body(), ifm=1)[0] == 404)
    for name, b in (('sin documento', {}), ('campo extra', {**issue_body(), 'x': 1}), ('no es PDF (PNG)', issue_body(PNG)),
                    ('base64 inválido', {'document': {'name': 'x.pdf', 'data': '%%%'}}), ('documento sin nombre', {'document': {'data': b64(PDF)}})):
        r = buy.call('POST', f'{P}/issue', b, ifm=ver)
        check(f'emitir {name}: 422', r[0] == 422, str(r)[:200])
    r = buy.call('POST', f'{P}/send', send_body(), ifm=ver)
    check('autorizada sin PDF oficial: registrar envío → 409 NOT_ISSUED', r[0] == 409 and code(r) == 'NOT_ISSUED', str(r))
    check('emitir con versión vieja: 412', buy.call('POST', f'{P}/issue', issue_body(), ifm=ver - 1)[0] == 412)
    k1 = str(uuid.uuid4()); sha = hashlib.sha256(PDF).hexdigest()
    r = buy.call('POST', f'{P}/issue', issue_body(), key=k1, ifm=ver)
    check('emitir PDF oficial: 200, document_status issued, huella SHA-256 del PDF y versión +1', r[0] == 200 and r[1].get('document_status') == 'issued' and r[1].get('pdf_sha256') == sha
          and r[1].get('version') == ver + 1 and r[1].get('issued_at'), str(r))
    ver += 1
    r2 = buy.call('POST', f'{P}/issue', issue_body(), key=k1, ifm=ver - 1)
    check('reintento con la misma Idempotency-Key: misma respuesta (replayed)', r2[0] == 200 and r2[1].get('replayed') is True and r2[1].get('pdf_sha256') == sha, str(r2))
    r = buy.call('POST', f'{P}/issue', issue_body(PDF + b'%x\n'), key=k1, ifm=ver - 1)
    check('misma clave con otro PDF: 409 IDEMPOTENCY_CONFLICT', r[0] == 409 and code(r) == 'IDEMPOTENCY_CONFLICT', str(r))
    r = buy.call('POST', f'{P}/issue', issue_body(), ifm=ver)
    check('emitir dos veces: 409 ALREADY_ISSUED', r[0] == 409 and code(r) == 'ALREADY_ISSUED', str(r))
    s_, ct, data = buy.raw(f'{P}/issued-document')
    check('descarga del PDF oficial: 200 application/pdf, idéntico (misma huella)', s_ == 200 and ct.startswith('application/pdf') and hashlib.sha256(data).hexdigest() == sha, f'{s_} {ct}')
    check('descarga sin sesión: 401', anon.raw(f'{P}/issued-document')[0] == 401)
    d = buy.get(P); it = d['item']
    check('detalle: PDF oficial (huella), SupplyFlow, revisión vigente, versión y aún sin enviar', (it.get('issued') or {}).get('sha256') == sha and it.get('supplyflow') is True and it.get('is_current') is True
          and it.get('version') == ver and it.get('document_status') == 'issued' and it.get('client_decision_status') == 'not_recorded' and it.get('sent') is None, json.dumps(it, ensure_ascii=False)[:300])
    rr = row(cq)
    check('matriz: sigue «Autorizada internamente» (authorized) con issued_at', rr.get('status_key') == 'authorized' and rr.get('issued_at'), json.dumps(rr)[:200])

    for name, b, f in (('fecha futura', send_body(sent_date=TOMORROW), 'sent_date'), ('anterior a la emisión', send_body(sent_date=YESTERDAY), 'sent_date'),
                       ('canal inválido', send_body(channel='fax'), 'channel'), ('sin destinatario', send_body(recipient='  '), 'recipient'),
                       ('hora inválida', send_body(sent_time='25:00'), 'sent_time'), ('campo extra', {**send_body(), 'x': 1}, 'body')):
        r = buy.call('POST', f'{P}/send', b, ifm=ver)
        check(f'envío {name}: 422 ({f})', r[0] == 422 and field(r) == f, str(r)[:200])
    r = buy.call('POST', f'{P}/decision', dec_body(), ifm=ver)
    check('emitida sin envío: registrar decisión → 409 NOT_SENT', r[0] == 409 and code(r) == 'NOT_SENT', str(r))
    r = buy.call('POST', f'{P}/send', send_body(), ifm=ver)
    check('registrar envío: 200 «Enviada al cliente», pending', r[0] == 200 and r[1].get('status') == 'Enviada al cliente' and r[1].get('client_decision_status') == 'pending'
          and r[1].get('sent_at') == f'{T} 10:30', str(r))
    ver += 1
    r = buy.call('POST', f'{P}/send', send_body(), ifm=ver)
    check('registrar envío dos veces: 409 ALREADY_SENT', r[0] == 409 and code(r) == 'ALREADY_SENT', str(r))
    r = buy.call('POST', f'{P}/issue', issue_body(), ifm=ver)
    check('emitir después del envío: 409 ALREADY_ISSUED', r[0] == 409 and code(r) == 'ALREADY_ISSUED', str(r))
    sent = buy.get(P)['item'].get('sent') or {}
    check('detalle: envío (canal, destinatario, contacto, huella del PDF enviado, quién lo registró)', sent.get('channel') == 'email' and sent.get('recipient') == 'Comprador del cliente QA'
          and sent.get('recipient_contact') == 'compras@cliente.invalid' and sent.get('pdf_sha256') == sha and sent.get('recorded_by') == buy.me['name'] and sent.get('at') == f'{T} 10:30', json.dumps(sent, ensure_ascii=False))
    check('matriz: «Enviada al cliente» (sent)', row(cq).get('status_key') == 'sent', row(cq).get('status_key'))

    for name, b, f in (('fecha futura', dec_body(date=TOMORROW), 'date'), ('anterior al envío', dec_body(date=YESTERDAY), 'date'),
                       ('decisión inválida', dec_body(decision='maybe'), 'decision'), ('canal inválido', dec_body(channel='fax'), 'channel'),
                       ('sin quién decide', dec_body(actor=''), 'actor'), ('rechazo sin motivo (≥ 10)', dec_body(decision='rejected', note='corto'), 'note'),
                       ('evidencia GIF', dec_body(evidence={'name': 'x.gif', 'data': b64(b'GIF89a' + os.urandom(20))}), 'evidence'),
                       ('campo extra', {**dec_body(), 'x': 1}, 'body')):
        r = buy.call('POST', f'{P}/decision', b, ifm=ver)
        check(f'decisión {name}: 422 ({f})', r[0] == 422 and field(r) == f, str(r)[:200])
    check('decisión con versión vieja: 412', buy.call('POST', f'{P}/decision', dec_body(), ifm=ver - 1)[0] == 412)
    r = buy.call('POST', f'{P}/decision', dec_body(evidence={'name': 'aceptacion-cliente.png', 'data': b64(PNG)}), ifm=ver)
    check('registrar decisión «Aprobada» con evidencia PNG: 200', r[0] == 200 and r[1].get('client_decision_status') == 'approved' and r[1].get('status') == 'Aprobada' and r[1].get('evidence') is True, str(r))
    ver += 1
    r = buy.call('POST', f'{P}/decision', dec_body(decision='rejected', note='El cliente cambió de opinión.'), ifm=ver)
    check('segunda decisión: 409 ALREADY_DECIDED', r[0] == 409 and code(r) == 'ALREADY_DECIDED', str(r))
    d = buy.get(P); dec = (d.get('decisions') or [{}])[-1]
    check('historial: decisión con quién decide (cliente), quién la registró, canal, evidencia y la huella del PDF enviado', dec.get('decision_code') == 'approved'
          and dec.get('actor') == 'Gerente de compras del cliente QA' and dec.get('recorded_by') == buy.me['name'] and dec.get('decision_channel') == 'email' and dec.get('has_evidence') is True
          and dec.get('document_sha256') == sha and str(dec.get('decision_at', '')).startswith(f'{T} 12:15') and dec.get('provenance') == 'internal_recorded', json.dumps(dec, ensure_ascii=False))
    s_, ct, data = buy.raw(f'{P}/decision-evidence')
    check('descarga de la evidencia: 200 image/png e idéntica', s_ == 200 and ct.startswith('image/png') and data == PNG, f'{s_} {ct}')
    check('matriz: «Aprobada» (approved) y el formato ya no lleva BORRADOR (document_status sent)', row(cq).get('status_key') == 'approved' and d['item'].get('document_status') == 'sent', row(cq).get('status_key'))

    # ---- Cotización B: solicita modificación (sin evidencia; motivo obligatorio) · C: rechazada ----
    for tag, decision, key in (('B', 'change_requested', 'change_requested'), ('C', 'rejected', 'rejected')):
        _, q, _, v = authorized(tag); Q = f"{C}/{q['id']}"
        must(buy.call('POST', f'{Q}/issue', issue_body(PDF + tag.encode()), ifm=v), f'emitir {tag}'); v += 1
        must(buy.call('POST', f'{Q}/send', send_body(sent_time='', channel='in_person'), ifm=v), f'enviar {tag}'); v += 1
        r = buy.call('POST', f'{Q}/decision', dec_body(decision=decision, time='', channel='meeting', note='El cliente pide ajustar la marca y el plazo de entrega.'), ifm=v)
        dd = buy.get(Q).get('decisions') or [{}]
        check(f'«{decision}»: 200, matriz {key}, sin evidencia, hora no declarada (fecha a las 00:00)', r[0] == 200 and row(q).get('status_key') == key and dd[-1].get('has_evidence') is False
              and dd[-1].get('time_declared') is False and str(dd[-1].get('decision_at', '')).startswith(f'{T} 00:00'), f'{r} {json.dumps(dd[-1], ensure_ascii=False)[:200]}')
        if tag == 'B':
            s_, _, _ = buy.raw(f'{Q}/decision-evidence')
            check('sin evidencia: la descarga responde 404', s_ == 404, str(s_))

    # ---- Revisión sustituida: con Rev. N+1 la anterior ya no se emite ----
    _, e, ebody, ev = authorized('E')
    must(buy.call('POST', C, {**ebody, 'revision_of': e['id']}), 'nueva revisión desde la autorizada')
    r = buy.call('POST', f"{C}/{e['id']}/issue", issue_body(), ifm=ev)
    check('revisión sustituida: emitir → 409 SUPERSEDED', r[0] == 409 and code(r) == 'SUPERSEDED', str(r))

    # ---- Importada / no creada en SupplyFlow: se conserva ----
    imp = None
    for pg in range(1, 41):
        lst = buy.get(f'{C}?page={pg}&page_size=50&scope=all')
        imp = next((x for x in lst['items'] if not x.get('supplyflow')), None)
        if imp or not lst['items'] or pg * 50 >= int(lst.get('total') or 0): break
    if imp:
        for op, b in (('issue', issue_body()), ('send', send_body()), ('decision', dec_body())):
            r = buy.call('POST', f"{C}/{imp['id']}/{op}", b, ifm=imp['row_version'])
            check(f'importada ({imp["folio"]}): {op} → 409 IMPORTED_READ_ONLY', r[0] == 409 and code(r) == 'IMPORTED_READ_ONLY', str(r)[:200])
    else:
        check('hay una cotización importada o anterior a SupplyFlow para comprobar que no se toca', False, 'sin datos')

    check('no se adjudicó nada (awards sin cambios: la adjudicación es la Fase 2)', buy.get(f'{B}/awards?status=all&page_size=1').get('total') == awards_before)
    log = buy.get('/api/v1/audit-events?module=quotes&page_size=50')['items']
    acts = {x['action'] for x in log if cq['folio'] in json.dumps(x, ensure_ascii=False)}
    check('bitácora: customer_quote.issue, .send y .decision', {'customer_quote.issue', 'customer_quote.send', 'customer_quote.decision'} <= acts, str(sorted(acts)))
finally:
    pass
w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nCotizaciones · entrega al cliente (HTTP): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
