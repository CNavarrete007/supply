#!/usr/bin/env python3
"""Factura · contrato HTTP de las escrituras (cuenta supplyflow_invoicewrite_local), de extremo a extremo:
  GET    /api/v1/invoices/write-status
  POST   /api/v1/invoices                 registro (multipart/form-data: «payload» JSON + «file» PDF/XML/PNG/JPG ≤ 8 MB)
  PUT    /api/v1/invoices/{id}            edición (JSON + If-Match; «file» base64 opcional = revisión N+1 del documento)
  PATCH  /api/v1/invoices/{id}/cancel     cancelación con motivo (If-Match)
  DELETE /api/v1/invoices/{id}            eliminación LÓGICA con confirmación y motivo (If-Match)
  GET    /api/v1/invoices/{id}/file       archivo privado vigente (verificado por SHA-256)
Prepara su propia requisición con la API real (cuentas receptionwrite e invoicewrite habilitadas): primero RECEPCIÓN PARCIAL
(autorizado 9 dic 2026: basta una entrega aceptada) — solo la OC A recibida y su entrega aceptada → factura marcada «recepción
parcial» (luego se elimina lógicamente) —; después la OC B recibida y el saldo entregado y aceptado → «lista para facturar».
ESCRIBE en la base: úsese SOLO contra la base sintética/desechable. Exige SF_SYNTHETIC_WRITES=1 y una corrida nueva de
seed_reception.sql (OC-QA-R###A/B sin recepciones). Usa además la factura sintética importada FAC-QA-0001 (solo lectura).
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/invoice_write_http_check.py
"""
import atexit, base64, hashlib, http.cookiejar, json, os, re, struct, sys, urllib.error, urllib.parse, urllib.request, uuid, zlib
from datetime import date, timedelta
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
def report():
    if not results: return
    w = max(len(n) for n, _, _ in results)
    for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else str(d)[:600]}")
    failed = sum(1 for _, ok, _ in results if not ok); print(f'\nFactura (escritura): {len(results) - failed}/{len(results)} PASS')
atexit.register(report)

def multipart(fields, files):
    b = '----sfqa' + uuid.uuid4().hex; out = b''
    for k, v in fields.items():
        out += f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n'.encode() + v.encode() + b'\r\n'
    for k, (name, ctype, data) in files.items():
        out += f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + data + b'\r\n'
    return out + f'--{b}--\r\n'.encode(), 'multipart/form-data; boundary=' + b

class S:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())); self.csrf = ''
        if email:
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
            self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
    def get(self, p): return json.loads(self.op.open(API + p).read())
    def raw(self, p):
        try: r = self.op.open(API + p); return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e: return e.code, dict(e.headers), e.read()
    def jget(self, p):
        try: r = self.op.open(API + p); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
    def call(self, method, path, body=None, key='new', csrf=True, ctype='application/json', match=None):
        h = {'Content-Type': ctype}
        if csrf and self.csrf: h['X-SF-CSRF'] = self.csrf
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        if match is not None: h['If-Match'] = f'"{match}"'
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        try:
            r = self.op.open(urllib.request.Request(API + path, data, h, method=method)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            try: return e.code, json.loads(e.read() or b'{}')
            except ValueError: return e.code, {}
    def create(self, payload, file, key='new', extra=None, csrf=True):
        fields = {'payload': json.dumps(payload)}; fields.update(extra or {})
        body, ct = multipart(fields, {'file': file} if file else {})
        return self.call('POST', '/api/v1/invoices', body, key=key, ctype=ct, csrf=csrf)

def png(w=240, h=80, seed=0):
    raw = b''
    for y in range(h):
        row = bytearray(w * 4)
        for x in range(w):
            if abs((x + seed) * h // w - y) <= 2: row[x * 4:x * 4 + 4] = b'\x10\x20\x40\xff'
        raw += b'\x00' + bytes(row)
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'tEXt', b'Comment\x00' + uuid.uuid4().hex.encode())
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
purl = lambda b: 'data:image/png;base64,' + base64.b64encode(b).decode()
def pdf(tag=None):
    t = tag or uuid.uuid4().hex
    return (f'%PDF-1.4\n% factura sintetica {t}\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
            f'3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').encode()
def cfdi(u, total='1160.00'):
    return (f'<?xml version="1.0" encoding="UTF-8"?>\n<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" '
            f'Version="4.0" Serie="QA" Folio="{uuid.uuid4().hex[:6]}" SubTotal="1000.00" Total="{total}" Moneda="MXN"><cfdi:Complemento>'
            f'<tfd:TimbreFiscalDigital Version="1.1" UUID="{u}" FechaTimbrado="2026-12-01T10:00:00"/></cfdi:Complemento></cfdi:Comprobante>\n').encode()
sha = lambda b: hashlib.sha256(b).hexdigest()
qty = lambda v: ('%.6f' % float(v)).rstrip('0').rstrip('.')
err = lambda o: (o.get('error') or {}).get('code'); fld = lambda o: (o.get('error') or {}).get('field')
today = date.today().isoformat()
U = lambda: str(uuid.uuid4()).upper()
NUM = 'QA-F' + uuid.uuid4().hex[:5].upper()

adm = S(USER)
st = adm.get('/api/v1/invoices/write-status')
check('write-status: cuenta invoicewrite habilitada con 43 permisos y almacenamiento privado', st.get('code') == 'OK' and st.get('expected_grants') == 43 and st.get('missing_grants') == [] and st.get('enabled') is True, st)
if st.get('code') != 'OK':
    print(json.dumps(st)); print('BLOCKED: la cuenta invoicewrite (43 permisos) no está habilitada en esta API'); sys.exit(2)
rst = adm.get('/api/v1/reception/write-status')
if rst.get('code') != 'OK':
    print('BLOCKED: la preparación usa Recepción y Entrega (cuenta receptionwrite) para dejar lista una requisición sintética.'); sys.exit(2)

# ---------- Preparación: requisición sintética recibida al 100 % y aceptada (flujo real OC → Recepción → Entrega) ----------
orders = adm.get('/api/v1/reception/orders?' + urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': 'OC-QA-R'}))['items']
fresh = sorted([o for o in orders if re.fullmatch(r'OC-QA-R\d{3}[AB]', o['folio']) and o['receipt_count'] == 0], key=lambda o: o['folio'], reverse=True)
pa = next((o for o in fresh if o['folio'].endswith('A') and any(x['folio'] == o['folio'][:-1] + 'B' for x in fresh)), None)
pb = next((o for o in fresh if pa and o['folio'] == pa['folio'][:-1] + 'B'), None)
if not pa or not pb:
    print('BLOCKED: se requieren OC-QA-R###A/B sin recepciones (corre seed_reception.sql).'); sys.exit(2)
reqfolio = re.sub(r'^OC-QA-R(\d{3})A$', r'QA-RCV-REQ-\1', pa['folio'])
reqs = adm.get('/api/v1/invoices/requisitions')['items']
req = next((r for r in reqs if r['folio'] == reqfolio), None)
if not req:
    print('BLOCKED: la requisición sintética no aparece en el selector de Factura.'); sys.exit(2)

def payload(**kw):
    b = {'requisition_id': req['id'], 'invoice_number': NUM + '-1', 'fiscal_uuid': '', 'issue_date': today, 'due_date': (date.today() + timedelta(days=30)).isoformat(),
         'currency': 'MXN', 'status': 'registered', 'issuer': 'Contratista Sintético QA', 'receiver': 'Cliente Sintético Uno', 'subtotal': '1000.00', 'taxes': '160.00',
         'total': '1160.00', 'payment_terms': 'Transferencia · crédito 30 días', 'notes': 'Factura sintética de prueba'}
    b.update(kw); return b

# Antes de recibir y entregar: sin ninguna entrega aceptada no puede facturarse (409) y no se guarda nada.
x1 = cfdi(U())
s, o = adm.create(payload(), ('cfdi.pdf', 'application/pdf', pdf()))
check('409 requisición sin ninguna entrega aceptada por el cliente (REQUISITION_NOT_READY)', s == 409 and err(o) == 'REQUISITION_NOT_READY' and fld(o) == 'requisition', (s, o))
msg = lambda o: (o.get('error') or {}).get('message', '') if isinstance(o.get('error'), dict) else str(o.get('message', ''))
m409 = msg(o)
check('409 explica el mínimo (una entrega aceptada), el motivo por OC y qué hacer', 'no tiene ninguna entrega aceptada por el cliente' in m409
      and all(f"{p['folio']}: sin recepción, entrega sin aceptación del cliente" in m409 for p in (pa, pb)) and 'Recepción y Entrega' in m409, m409)
rr = next(r for r in adm.get('/api/v1/invoices/requisitions')['items'] if r['id'] == req['id'])
check('selector: detalle por OC (folio, recepciones, recibida, aceptada, autorizada) y no facturable', sorted(x['folio'] for x in rr.get('orders', [])) == sorted([pa['folio'], pb['folio']])
      and all(x['receipts'] == 0 and x['received'] is False and x['accepted'] is False and x['authorized'] is True for x in rr['orders'])
      and rr.get('ready') is False and rr.get('invoiceable') is False and rr.get('accepted_deliveries') == [], rr)

def receive(po):
    det = adm.get(f"/api/v1/reception/orders/{po['id']}")
    lines = [{'line_number': i['line_number'], 'received': qty(i['quantity']), 'rejected': '0'} for i in det['items']]
    s, o = adm.call('POST', '/api/v1/reception/receipts', {'purchase_order_id': po['id'], 'receipt_date': today, 'type': 'total', 'quality': 'conforme', 'documentation': 'completa',
                                                           'evidence': 'REM-QA-FAC', 'notes': '', 'lines': lines, 'photos': []})
    check(f"preparación: recepción total de {po['folio']} (201)", s == 201 and o.get('complete') is True, (s, o))
clients = adm.get('/api/v1/reception/deliverable?client=all')['clients']
c1 = next(c for c in clients if c['name'] == 'Cliente Sintético Uno')
def deliver(kind, evidence):
    dreq = next((r for r in adm.get(f"/api/v1/reception/deliverable?client={c1['id']}")['requisitions'] if r['folio'] == reqfolio), None)
    dl = [{'requisition_id': dreq['id'], 'item_id': i['id'], 'quantity': qty(i['available'])} for i in dreq['items'] if i['available'] > 0] if dreq else []
    return adm.call('POST', '/api/v1/reception/deliveries', {'client_id': c1['id'], 'type': kind, 'delivery_date': today, 'place': 'Almacén sintético QA', 'acceptance': 'accepted',
        'lines': dl, 'evidence': evidence, 'notes': '', 'delivered_by': {'name': 'QA Entrega Contratista', 'position': 'Almacenista'},
        'received_by': {'name': 'QA Recibe Cliente', 'position': 'Residente de obra', 'company': 'Cliente Sintético Uno'},
        'signatures': {'deliverer': {'image': purl(png(seed=5 if kind == 'complete' else 9)), 'consent': True}, 'receiver': {'image': purl(png(seed=61 if kind == 'complete' else 47)), 'consent': True}}, 'photos': []})

# ---------- Recepción parcial (autorizado 9 dic 2026): basta una entrega aceptada; se factura y queda marcada en el historial ----------
receive(pa)
s, o = adm.create(payload(), ('cfdi.pdf', 'application/pdf', pdf()))
m409 = msg(o)
check('409 con la OC A recibida al 100 % pero sin entrega aceptada (recibir no basta)', s == 409 and err(o) == 'REQUISITION_NOT_READY'
      and f"{pa['folio']}: entrega sin aceptación del cliente" in m409 and f"{pb['folio']}: sin recepción, entrega sin aceptación del cliente" in m409, (s, m409))
s, o = deliver('partial', 'ACUSE-QA-FAC-P')
check('preparación: entrega parcial de lo recibido (OC A) aceptada por el cliente (201)', s == 201 and o.get('acceptance') == 'accepted', (s, o))
dfolio = o.get('folio')
ctx = adm.get(f"/api/v1/invoices/requisitions/{req['id']}")
rd = ctx['readiness']
check('facturable con recepción parcial: no está lista (OC B sin recepción) pero tiene la entrega aceptada', rd['ready'] is False and rd['invoiceable'] is True and rd['accepted_deliveries'] == [dfolio]
      and {x['folio']: (x['received'], x['accepted']) for x in rd['orders']} == {pa['folio']: (True, True), pb['folio']: (False, False)}, rd)
sel = adm.get('/api/v1/invoices/requisitions')['items']
rr = next(r for r in sel if r['id'] == req['id'])
first_blocked = next((i for i, r in enumerate(sel) if not r['invoiceable'] and not r['invoiced']), len(sel))
check('selector: facturable y antes de las requisiciones no facturables', rr['invoiceable'] is True and rr['ready'] is False and sel.index(rr) < first_blocked, [(r['folio'], r['ready'], r['invoiceable']) for r in sel])
total0 = adm.get('/api/v1/invoices?page=1&page_size=1')['total']
kp = str(uuid.uuid4()); PP = pdf()
sp, ip = adm.create(payload(invoice_number=NUM + '-P', total='580.00', subtotal='500.00', taxes='80.00'), ('Factura parcial QA.pdf', 'application/pdf', PP), key=kp)
check('201 factura con recepción parcial: reception_scope=partial y lo pendiente (OC B)', sp == 201 and ip.get('reception_scope') == 'partial'
      and ip.get('reception_pending') == [f"{pb['folio']}: sin recepción, entrega sin aceptación del cliente"] and ip.get('purchase_orders') == sorted([pa['folio'], pb['folio']]), (sp, ip))
s, o = adm.create(payload(invoice_number=NUM + '-P', total='580.00', subtotal='500.00', taxes='80.00'), ('Factura parcial QA.pdf', 'application/pdf', PP), key=kp)
check('reintento de la factura parcial con la misma clave → 200 replayed (marca parcial conservada)', s == 200 and o.get('replayed') is True and o.get('id') == ip.get('id') and o.get('reception_scope') == 'partial', (s, o))
dp = adm.get(f"/api/v1/invoices/{ip['id']}")
hp = (dp.get('history') or [{}])[0]
check('detalle: la factura queda marcada como «recepción parcial»', dp['item'].get('reception_scope') == 'partial', dp['item'])
check('historial: «Recepción parcial» con lo pendiente y la entrega aceptada', hp.get('action') == 'invoice.recorded' and hp.get('reception_scope') == 'partial'
      and f"Recepción parcial: {pb['folio']}: sin recepción, entrega sin aceptación del cliente (entrega aceptada: {dfolio})" in (hp.get('comment') or ''), hp)
check('la factura parcial cuenta en la matriz y la requisición aparece como facturada', adm.get('/api/v1/invoices?page=1&page_size=1')['total'] == total0 + 1
      and any(r['id'] == req['id'] and r['invoiced'] for r in adm.get('/api/v1/invoices/requisitions')['items']))
# La factura parcial sintética se elimina (lógicamente) para seguir con la requisición completa sin facturas vigentes.
s, o = adm.call('DELETE', f"/api/v1/invoices/{ip['id']}", {'confirm_number': NUM + '-P', 'reason': 'Factura parcial sintética de la prueba'}, match=1)
check('la factura parcial sintética se elimina lógicamente (200)', s == 200 and o.get('deleted') is True, (s, o))

# ---------- Resto de la requisición: OC B recibida y su saldo entregado y aceptado → lista para facturar (etapa 6 completa) ----------
receive(pb)
rd = adm.get(f"/api/v1/invoices/requisitions/{req['id']}")['readiness']
check('OC B recibida sin entrega: sigue facturable con recepción parcial (solo falta su aceptación)', rd['ready'] is False and rd['invoiceable'] is True
      and {x['folio']: (x['received'], x['accepted']) for x in rd['orders']} == {pa['folio']: (True, True), pb['folio']: (True, False)}, rd)
s, o = deliver('complete', 'ACUSE-QA-FAC')
check('preparación: entrega del saldo (completa) aceptada por el cliente (201)', s == 201 and o.get('acceptance') == 'accepted', (s, o))
ctx = adm.get(f"/api/v1/invoices/requisitions/{req['id']}")
check('la requisición queda lista para facturar (recibida 100 % y aceptada) y sin facturas vigentes', ctx['readiness']['ready'] is True and ctx['readiness']['invoiceable'] is True
      and ctx['invoices'] == [] and len(ctx['readiness']['accepted_deliveries']) == 2, ctx['readiness'])
before_total = adm.get('/api/v1/invoices?page=1&page_size=1')['total']

# ---------- Frontera común ----------
F = '/api/v1/invoices'
good_pdf = pdf()
s, o = S().create(payload(), ('f.pdf', 'application/pdf', good_pdf))
check('401 sin sesión', s == 401 and err(o) == 'NOT_AUTHENTICATED', (s, o))
if NONADMIN:
    s, o = S(NONADMIN).create(payload(), ('f.pdf', 'application/pdf', good_pdf))
    check('403 usuario sin rol Master Admin', s == 403 and err(o) == 'FORBIDDEN', (s, o))
s, o = adm.create(payload(), ('f.pdf', 'application/pdf', good_pdf), csrf=False)
check('403 sin X-SF-CSRF', s == 403 and err(o) == 'CSRF_INVALID', (s, o))
s, o = adm.call('POST', F, payload())
check('415 registro sin multipart/form-data', s == 415 and err(o) == 'MULTIPART_REQUIRED', (s, o))
s, o = adm.create(payload(), ('f.pdf', 'application/pdf', good_pdf), key=None)
check('422 sin Idempotency-Key', s == 422 and err(o) == 'IDEMPOTENCY_REQUIRED', (s, o))
s, o = adm.create(payload(), ('f.pdf', 'application/pdf', b'%PDF-1.4\n' + b'0' * 12000001))
check('413 cuerpo de más de 12 MB', s == 413 and err(o) == 'PAYLOAD_TOO_LARGE', (s, o))
s, o = adm.create(payload(), ('f.pdf', 'application/pdf', b'%PDF-1.4\n' + b'0' * 8388600))
check('422 archivo de más de 8 MB (campo file)', s in (413, 422) and fld(o) == 'file', (s, o))

# ---------- Validación (422, nada se guarda) ----------
bad = [
    ('sin requisición', payload(requisition_id=''), ('f.pdf', 'application/pdf', pdf()), 'requisition'),
    ('número vacío', payload(invoice_number=''), ('f.pdf', 'application/pdf', pdf()), 'number'),
    ('número con caracteres no permitidos', payload(invoice_number='A#1'), ('f.pdf', 'application/pdf', pdf()), 'number'),
    ('UUID / Folio fiscal que no es texto', payload(fiscal_uuid=123), ('f.pdf', 'application/pdf', pdf()), 'uuid'),
    ('vencimiento anterior a la emisión', payload(due_date=(date.today() - timedelta(days=3)).isoformat()), ('f.pdf', 'application/pdf', pdf()), 'due'),
    ('fecha de emisión futura', payload(issue_date=(date.today() + timedelta(days=3)).isoformat(), due_date=''), ('f.pdf', 'application/pdf', pdf()), 'issue'),
    ('moneda no permitida', payload(currency='GBP'), ('f.pdf', 'application/pdf', pdf()), 'currency'),
    ('registrar como Cancelada', payload(status='cancelled'), ('f.pdf', 'application/pdf', pdf()), 'status'),
    ('total ≠ subtotal + impuestos', payload(total='1170.00'), ('f.pdf', 'application/pdf', pdf()), 'total'),
    ('total en cero', payload(subtotal='', taxes='', total='0'), ('f.pdf', 'application/pdf', pdf()), 'total'),
    ('importe con 3 decimales', payload(subtotal='1000.001'), ('f.pdf', 'application/pdf', pdf()), 'subtotal'),
    ('campo no admitido', payload(folio='FAC-X'), ('f.pdf', 'application/pdf', pdf()), 'payload'),
    ('sin archivo', payload(), None, 'file'),
    ('archivo vacío', payload(), ('f.pdf', 'application/pdf', b''), 'file'),
    ('PNG con extensión .pdf', payload(), ('f.pdf', 'application/pdf', png(seed=3)), 'file'),
    ('texto plano con extensión .xml', payload(), ('f.xml', 'application/xml', b'hola'), 'file'),
    ('ejecutable renombrado a .pdf', payload(), ('f.pdf', 'application/pdf', b'MZ\x90\x00' + os.urandom(64)), 'file'),
    ('XML con DOCTYPE (entidades externas)', payload(), ('f.xml', 'application/xml', b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>'), 'file'),
    ('XML mal formado', payload(), ('f.xml', 'application/xml', b'<cfdi:Comprobante><a></cfdi:Comprobante>'), 'file'),
    ('UUID distinto al del timbre del XML', payload(fiscal_uuid=U()), ('f.xml', 'application/xml', cfdi(U())), 'uuid'),
]
for name, p, f, field in bad:
    s, o = adm.create(p, f)
    check(f'422 {name} (campo {field})', s == 422 and fld(o) == field, (s, o))
s, o = adm.create(payload(), ('f.pdf', 'application/pdf', pdf()), extra={'requisition_id': req['id']})
check('422 campo de formulario extra (solo payload y file)', s == 422 and fld(o) == 'payload', (s, o))
s, o = adm.create(payload(requisition_id=str(uuid.uuid4())), ('f.pdf', 'application/pdf', pdf()))
check('404 requisición inexistente', s == 404 and err(o) == 'REQUISITION_NOT_FOUND' and fld(o) == 'requisition', (s, o))
check('ningún intento inválido guardó facturas', adm.get('/api/v1/invoices?page=1&page_size=1')['total'] == before_total)

# ---------- Registro (una transacción: invoices + invoice_purchase_orders + files + entity_files + historial + bitácora) ----------
U1 = U(); X1 = cfdi(U1); k1 = str(uuid.uuid4())
# Como se copia del PDF del CFDI: espacio inicial, guion tipográfico, salto de línea, minúsculas y espacio duro final → se guarda U1.
M1 = ' ' + U1.lower()[:8] + '\u2013' + U1.lower()[9:19] + '\r\n' + U1.lower()[19:] + '\u00a0'
s, a = adm.create(payload(fiscal_uuid=M1), ('CFDI QA 1.xml', 'text/xml', X1), key=k1)
year = date.today().year
check('201 factura registrada con su XML del CFDI', s == 201 and re.fullmatch(rf'FAC-{year}-\d{{4}}', a.get('folio', '')) and a.get('version') == 1 and a.get('document_revision_number') == 1, (s, a))
check('con la requisición completa: reception_scope=complete y nada pendiente', a.get('reception_scope') == 'complete' and a.get('reception_pending') == [], a)
check('ligada a las dos OC vigentes de la requisición (la primera es la principal)', a.get('purchase_orders') == sorted([pa['folio'], pb['folio']]), a.get('purchase_orders'))
check('archivo privado con huella SHA-256 y tipo detectado por contenido', (a.get('file') or {}).get('sha256') == sha(X1) and a['file'].get('mime') == 'application/xml' and a['file'].get('size_bytes') == len(X1), a.get('file'))
s2, a2 = adm.create(payload(fiscal_uuid=M1), ('CFDI QA 1.xml', 'text/xml', X1), key=k1)
check('reintento con la misma clave → 200 replayed, sin duplicar', s2 == 200 and a2.get('replayed') is True and a2.get('id') == a.get('id'), (s2, a2))
s, o = adm.create(payload(fiscal_uuid=M1, notes='otro contenido'), ('CFDI QA 1.xml', 'text/xml', X1), key=k1)
check('misma clave con otro contenido → 409 IDEMPOTENCY_CONFLICT', s == 409 and err(o) == 'IDEMPOTENCY_CONFLICT', (s, o))
check('una sola factura nueva en la matriz', adm.get('/api/v1/invoices?page=1&page_size=1')['total'] == before_total + 1)
d = adm.get(f"/api/v1/invoices/{a['id']}")
it = d['item']
check('detalle: SupplyFlow (editable), versión 1, UUID en mayúsculas, importes y estatus', it['editable'] is True and it['version'] == 1 and it['fiscal_uuid'] == U1
      and (it['subtotal_amount'], it['tax_amount'], it['total_amount']) == ('1000.000000', '160.000000', '1160.000000') and it['status_code'] == 'registered' and it['state'] == 'pending', it)
check('detalle: archivo descargable con su nombre original', (it.get('file') or {}).get('downloadable') is True and it['file'].get('name') == 'CFDI QA 1.xml', it.get('file'))
check('detalle: OC con principal y su proveedor', [(p['folio'], p['is_primary']) for p in d['purchase_orders']] == [(f, f == sorted([pa['folio'], pb['folio']])[0]) for f in sorted([pa['folio'], pb['folio']])], d['purchase_orders'])
check('historial: evento invoice.recorded con el actor', [h['action'] for h in d.get('history', [])] == ['invoice.recorded'] and d['history'][0]['actor'], d.get('history'))
check('factura con la recepción completa: sin marca de recepción parcial', it.get('reception_scope') == 'complete' and 'Recepción parcial' not in (d['history'][0].get('comment') or ''), (it.get('reception_scope'), d['history'][0]))
ctx = adm.get(f"/api/v1/invoices/requisitions/{req['id']}")
check('la requisición ahora aparece como facturada', any(r['id'] == req['id'] and r['invoiced'] for r in adm.get('/api/v1/invoices/requisitions')['items']) and [v['id'] for v in ctx['invoices']] == [a['id']])

# Unicidad y archivo ya usado
P2 = pdf()
s, o = adm.create(payload(invoice_number=(NUM + '-1').lower().replace('-', ' ')), ('f2.pdf', 'application/pdf', P2))
check('409 número repetido aunque cambie mayúsculas/separadores (DUPLICATE_NUMBER)', s == 409 and err(o) == 'DUPLICATE_NUMBER' and fld(o) == 'number' and a['folio'] in o['error']['message'], (s, o))
s, o = adm.create(payload(invoice_number=NUM + '-2', fiscal_uuid=U1.replace('-', '').lower()), ('f2.pdf', 'application/pdf', P2))
check('409 UUID ya registrado en otra factura, aunque se capture sin guiones y en minúsculas (DUPLICATE_UUID)', s == 409 and err(o) == 'DUPLICATE_UUID' and fld(o) == 'uuid', (s, o))
s, o = adm.create(payload(invoice_number=NUM + '-2', fiscal_uuid=U1), ('mismo.xml', 'application/xml', X1))
check('409 el mismo XML ya está en otra factura (FILE_ALREADY_USED o DUPLICATE_UUID)', s == 409 and err(o) in ('FILE_ALREADY_USED', 'DUPLICATE_UUID'), (s, o))
s, b = adm.create(payload(invoice_number=NUM + '-2', subtotal='', taxes='80.00', total='580.00', status='pending_payment', due_date=''), ('Factura QA 2.pdf', 'application/pdf', P2))
check('201 segunda factura (PDF) sin subtotal: se registra total − impuestos', s == 201 and b.get('subtotal_derived') is True and adm.get(f"/api/v1/invoices/{b['id']}")['item']['subtotal_amount'] == '500.000000', (s, b))
s, o = adm.create(payload(invoice_number=NUM + '-3'), ('copia.pdf', 'application/pdf', P2))
check('409 el mismo PDF ya está en otra factura (FILE_ALREADY_USED)', s == 409 and err(o) == 'FILE_ALREADY_USED' and fld(o) == 'file', (s, o))

# ---------- Descarga del archivo privado ----------
s, h, body = adm.raw(f"/api/v1/invoices/{a['id']}/file")
hl = {k.lower(): v for k, v in h.items()}
check('GET archivo XML: bytes íntegros como texto plano, nosniff, CSP sandbox, sin caché', s == 200 and body == X1 and hl.get('content-type', '').startswith('text/plain')
      and hl.get('x-content-type-options') == 'nosniff' and 'sandbox' in hl.get('content-security-policy', '') and 'no-store' in hl.get('cache-control', ''), (s, hl))
s, h, body = adm.raw(f"/api/v1/invoices/{b['id']}/file")
check('GET archivo PDF: application/pdf, revisión 1', s == 200 and body == P2 and h.get('Content-Type', '').startswith('application/pdf') and h.get('X-SF-Document-Revision') == '1', (s, h))
s, h, body = S().raw(f"/api/v1/invoices/{a['id']}/file")
check('GET archivo sin sesión → 401', s == 401)
s, h, body = adm.raw(f"/api/v1/invoices/{uuid.uuid4()}/file")
check('GET archivo de factura inexistente → 404', s == 404)
seed = next((v for v in adm.get('/api/v1/invoices?' + urllib.parse.urlencode({'q': 'FAC-QA-0001', 'page': 1, 'page_size': 5}))['items'] if v['folio'] == 'FAC-QA-0001'), None)
if seed:
    s, h, body = adm.raw(f"/api/v1/invoices/{seed['id']}/file")
    check('GET archivo de una factura importada sin contenido en SupplyFlow → 409 FILE_NOT_STORED', s == 409 and json.loads(body).get('error', {}).get('code') == 'FILE_NOT_STORED', (s, body[:200]))
    check('factura importada: editable=false', seed['editable'] is False, seed)

# ---------- Edición (If-Match) ----------
E = f"{F}/{a['id']}"
edit = lambda **kw: {k: v for k, v in {**{x: y for x, y in payload(fiscal_uuid=U1).items() if x != 'requisition_id'}, **kw}.items()}
s, o = adm.call('PUT', E, edit(status='paid'))
check('428 edición sin If-Match', s == 428 and err(o) == 'IF_MATCH_REQUIRED', (s, o))
s, o = adm.call('PUT', E, edit(status='paid'), match=7)
check('412 edición con versión vieja (STALE_VERSION)', s == 412 and err(o) == 'STALE_VERSION', (s, o))
s, o = adm.call('PUT', E, b'status=paid', ctype='application/x-www-form-urlencoded', match=1)
check('415 edición sin JSON', s == 415 and err(o) == 'JSON_REQUIRED', (s, o))
s, o = adm.call('PUT', E, edit(), match=1)
check('422 sin cambios (NO_CHANGES)', s == 422 and err(o) == 'NO_CHANGES', (s, o))
s, o = adm.call('PUT', E, edit(status='cancelled'), match=1)
check('422 cancelar desde la edición → usar CANCELAR (campo status)', s == 422 and fld(o) == 'status', (s, o))
s, o = adm.call('PUT', E, edit(invoice_number=NUM + '-2'), match=1)
check('409 editar al número de otra factura (DUPLICATE_NUMBER)', s == 409 and err(o) == 'DUPLICATE_NUMBER', (s, o))
ku = str(uuid.uuid4())
s, e1 = adm.call('PUT', E, edit(status='paid', notes='Pagada por transferencia sintética'), key=ku, match=1)
check('200 edición: estatus Pagada y observaciones → versión 2', s == 200 and e1.get('version') == 2 and sorted(e1.get('changed', [])) == ['notes', 'status'] and e1.get('document_revision_number') == 1, (s, e1))
s, o = adm.call('PUT', E, edit(status='paid', notes='Pagada por transferencia sintética'), key=ku, match=1)
check('reintento de la edición con la misma clave → 200 replayed (no 412)', s == 200 and o.get('replayed') is True and o.get('version') == 2, (s, o))
s, o = adm.call('PUT', E, edit(status='paid', notes='Otra edición concurrente'), match=1)
check('412 segunda edición con la versión anterior (concurrencia optimista)', s == 412 and err(o) == 'STALE_VERSION', (s, o))
X2 = cfdi(U1, total='1160.00')
s, e2 = adm.call('PUT', E, edit(status='paid', notes='Pagada por transferencia sintética', file={'name': 'CFDI QA 1 corregido.xml', 'type': 'application/xml', 'data': base64.b64encode(X2).decode()}), match=2)
check('200 reemplazo del archivo → revisión 2 del documento', s == 200 and e2.get('document_revision_number') == 2 and e2.get('changed') == ['file'] and (e2.get('file') or {}).get('sha256') == sha(X2), (s, e2))
s, h, body = adm.raw(f"{E}/file")
check('la descarga entrega la revisión vigente (2)', s == 200 and body == X2 and h.get('X-SF-Document-Revision') == '2', (s, h))
s, o = adm.call('PUT', E, edit(status='paid', notes='x', file={'name': 'no.xml', 'type': 'application/xml', 'data': base64.b64encode(cfdi(U())).decode()}), match=3)
check('422 archivo nuevo con otro UUID en el timbre (UUID_XML_MISMATCH)', s == 422 and err(o) == 'UUID_XML_MISMATCH', (s, o))
s, o = adm.call('PUT', E, edit(status='paid', notes='x', file={'name': 'f.pdf', 'type': 'application/pdf', 'data': 'no-es-base64*'}), match=3)
check('422 archivo base64 inválido (campo file)', s == 422 and fld(o) == 'file', (s, o))
d = adm.get(f"/api/v1/invoices/{a['id']}")
check('historial: registro + 2 ediciones; versión 3; estado Pagada', [h['action'] for h in d['history']] == ['invoice.recorded', 'invoice.updated', 'invoice.updated'] and d['item']['version'] == 3 and d['item']['state'] == 'paid', [h['action'] for h in d['history']])
if seed:
    s, o = adm.call('PUT', f"{F}/{seed['id']}", edit(invoice_number=seed['invoice_number']), match=seed['version'])
    check('409 editar una factura importada (IMPORTED_READ_ONLY)', s == 409 and err(o) == 'IMPORTED_READ_ONLY', (s, o))

# ---------- Cancelación ----------
s, o = adm.call('PATCH', f'{E}/cancel', {'reason': 'Factura sintética emitida con error'}, match=3)
check('409 cancelar una factura pagada (INVOICE_PAID)', s == 409 and err(o) == 'INVOICE_PAID', (s, o))
s, o = adm.call('PATCH', f"{F}/{b['id']}/cancel", {'reason': 'corto'}, match=1)
check('422 motivo de cancelación de menos de 10 caracteres', s == 422 and fld(o) == 'reason', (s, o))
s, o = adm.call('PATCH', f"{F}/{b['id']}/cancel", {'reason': 'Sustituida por la factura corregida'})
check('428 cancelar sin If-Match', s == 428, (s, o))
kc = str(uuid.uuid4())
s, c1r = adm.call('PATCH', f"{F}/{b['id']}/cancel", {'reason': 'Sustituida por la factura corregida'}, key=kc, match=1)
check('200 cancelada con motivo → versión 2', s == 200 and c1r.get('status') == 'cancelled' and c1r.get('version') == 2, (s, c1r))
s, o = adm.call('PATCH', f"{F}/{b['id']}/cancel", {'reason': 'Sustituida por la factura corregida'}, key=kc, match=1)
check('reintento de la cancelación → 200 replayed', s == 200 and o.get('replayed') is True, (s, o))
s, o = adm.call('PATCH', f"{F}/{b['id']}/cancel", {'reason': 'Sustituida por la factura corregida'}, match=2)
check('409 cancelar dos veces (ALREADY_CANCELLED)', s == 409 and err(o) == 'ALREADY_CANCELLED', (s, o))
s, o = adm.call('PUT', f"{F}/{b['id']}", edit(invoice_number=NUM + '-2', notes='edición tras cancelar'), match=2)
check('409 editar una factura cancelada (INVOICE_CANCELLED)', s == 409 and err(o) == 'INVOICE_CANCELLED', (s, o))
db = adm.get(f"/api/v1/invoices/{b['id']}")
check('detalle de la cancelada: estado cancelled y motivo en el historial', db['item']['state'] == 'cancelled' and db['history'][-1]['action'] == 'invoice.cancelled' and 'Sustituida' in db['history'][-1]['comment'], db['history'])

# ---------- Eliminación lógica ----------
s, o = adm.call('DELETE', f"{F}/{b['id']}", {'confirm_number': 'OTRO-1', 'reason': 'Registrada por error en la prueba'}, match=2)
check('422 número de confirmación distinto (campo confirm)', s == 422 and fld(o) == 'confirm', (s, o))
s, o = adm.call('DELETE', E, {'confirm_number': NUM + '-1', 'reason': 'Registrada por error en la prueba'}, match=3)
check('409 eliminar una factura pagada (INVOICE_PAID)', s == 409 and err(o) == 'INVOICE_PAID', (s, o))
kd = str(uuid.uuid4())
s, dr = adm.call('DELETE', f"{F}/{b['id']}", {'confirm_number': (NUM + '-2').lower(), 'reason': 'Registrada por error en la prueba'}, key=kd, match=2)
check('200 eliminada (lógica) con confirmación y motivo', s == 200 and dr.get('deleted') is True and dr.get('version') == 3, (s, dr))
s, o = adm.call('DELETE', f"{F}/{b['id']}", {'confirm_number': (NUM + '-2').lower(), 'reason': 'Registrada por error en la prueba'}, key=kd, match=2)
check('reintento de la eliminación → 200 replayed', s == 200 and o.get('replayed') is True, (s, o))
s, o = adm.jget(f"/api/v1/invoices/{b['id']}")
check('la eliminada ya no se consulta (404) ni se descarga', s == 404 and adm.raw(f"/api/v1/invoices/{b['id']}/file")[0] == 404, (s, o))
s, o = adm.call('DELETE', f"{F}/{b['id']}", {'confirm_number': NUM + '-2', 'reason': 'Registrada por error en la prueba'}, match=3)
check('eliminar otra vez → 404', s == 404, (s, o))
check('la matriz ya no la cuenta', adm.get('/api/v1/invoices?page=1&page_size=1')['total'] == before_total + 1)
s, c = adm.create(payload(invoice_number=NUM + '-2', subtotal='', taxes='80.00', total='580.00'), ('Factura QA 2.pdf', 'application/pdf', P2))
check('el número y el archivo de la eliminada quedan libres: se registran de nuevo (201, folio nuevo)', s == 201 and c.get('folio') not in (a['folio'], b['folio']), (s, c))

# ---------- «UUID / Folio fiscal» de captura libre y sin límite (8-9 dic 2026) ----------
CAP = st.get('fiscal_uuid') or {}
FU1 = CAP.get('fu1') is True
check('write-status informa la capacidad real de la columna (FU1 aplicada o 64 caracteres ASCII)', (FU1 and CAP.get('ascii') is False and CAP.get('max_chars') is None and CAP.get('max_bytes') == 16777215)
      or (not FU1 and CAP.get('ascii') is True and CAP.get('max_chars') == 64), CAP)
print(f"  · base {'CON' if FU1 else 'SIN'} la migración FU1")
FT = ' Folio en tramite DO11-1234 ab\u00a0'
s, f1 = adm.create(payload(invoice_number=NUM + '-4', fiscal_uuid=FT), ('Factura QA 4.pdf', 'application/pdf', pdf()))
it = adm.get(f"/api/v1/invoices/{f1.get('id')}")['item'] if s == 201 else {}
check('201 texto libre (letra O, guiones, minúsculas): se guarda como se escribió, sin espacios en los extremos', s == 201 and it.get('fiscal_uuid') == 'Folio en tramite DO11-1234 ab', (s, f1, it.get('fiscal_uuid')))
ACC = 'Recepción en trámite · Folio № 7 «ñ» € 😀'
BIG = ('Folio ñ €—✓ 😀 ' * 6000).strip()
if FU1:
    s, g1 = adm.create(payload(invoice_number=NUM + '-12', fiscal_uuid='  ' + ACC + ' '), ('Factura QA 12.pdf', 'application/pdf', pdf()))
    check('FU1 · 201 cualquier carácter (acentos, ñ, №, «», €, emoji): se guarda exactamente', s == 201 and adm.get(f"/api/v1/invoices/{g1.get('id')}")['item']['fiscal_uuid'] == ACC, (s, g1))
    s, g2 = adm.create(payload(invoice_number=NUM + '-13', fiscal_uuid=BIG), ('Factura QA 13.pdf', 'application/pdf', pdf()))
    big = adm.get(f"/api/v1/invoices/{g2.get('id')}") if s == 201 else {}
    check(f'FU1 · 201 texto de {len(BIG):,} caracteres ({len(BIG.encode()):,} bytes): se guarda completo, sin recortarse', s == 201 and (big.get('item') or {}).get('fiscal_uuid') == BIG, (s, str(g2)[:300]))
    check('FU1 · historial del registro con el texto grande resumido (tamaño + huella), sin error', [h['action'] for h in big.get('history', [])] == ['invoice.recorded'], big.get('history'))
    s, o = adm.call('PUT', f"{F}/{g2.get('id')}", {k: v for k, v in payload(invoice_number=NUM + '-13', fiscal_uuid=BIG + ' editado').items() if k != 'requisition_id'}, match=1)
    check('FU1 · 200 edición de un texto grande a otro texto grande (bitácora antes/después resumida)', s == 200 and o.get('changed') == ['fiscal_uuid']
          and adm.get(f"/api/v1/invoices/{g2.get('id')}")['item']['fiscal_uuid'] == BIG + ' editado', (s, o))
else:
    s, o = adm.create(payload(invoice_number=NUM + '-12', fiscal_uuid=ACC), ('Factura QA 12.pdf', 'application/pdf', pdf()))
    check('sin FU1 · 422 UUID_COLUMN_LIMIT con acento: señala el carácter y pide acudir al administrador (sin detalles técnicos)', s == 422 and err(o) == 'UUID_COLUMN_LIMIT' and fld(o) == 'uuid'
          and '«ó»' in o['error']['message'] and 'Contacta al administrador' in o['error']['message'] and not re.search(r'FU1|migraci|docs/|base de datos', o['error']['message']), (s, o))
    s, o = adm.create(payload(invoice_number=NUM + '-12', fiscal_uuid='X' * 65), ('Factura QA 12.pdf', 'application/pdf', pdf()))
    check('sin FU1 · 422 UUID_COLUMN_LIMIT con 65 caracteres: dice el máximo (64), cuántos tiene y que el administrador lo amplía', s == 422 and err(o) == 'UUID_COLUMN_LIMIT'
          and 'máximo 64' in o['error']['message'] and 'tiene 65' in o['error']['message'] and 'más largo de lo que admite el sistema' in o['error']['message']
          and not re.search(r'FU1|migraci|docs/|base de datos', o['error']['message']), (s, o))
s, f2 = adm.create(payload(invoice_number=NUM + '-5', fiscal_uuid='Folio en tramite DO11-1234 ab'), ('Factura QA 5.pdf', 'application/pdf', pdf()))
check('201 el mismo texto libre en otra factura (solo un UUID real del CFDI se considera duplicado)', s == 201, (s, f2))
s, f3 = adm.create(payload(invoice_number=NUM + '-6', fiscal_uuid='1234'), ('Factura QA 6.pdf', 'application/pdf', pdf()))
check('201 «1234» (antes 422 por formato) y «X» × 64 caben', s == 201 and adm.get(f"/api/v1/invoices/{f3.get('id')}")['item']['fiscal_uuid'] == '1234', (s, f3))
s, f4 = adm.create(payload(invoice_number=NUM + '-7', fiscal_uuid='X' * 64), ('Factura QA 7.pdf', 'application/pdf', pdf()))
check('201 texto libre de exactamente 64 caracteres', s == 201 and adm.get(f"/api/v1/invoices/{f4.get('id')}")['item']['fiscal_uuid'] == 'X' * 64, (s, f4))
U3 = U(); X3 = cfdi(U3)
s, f5 = adm.create(payload(invoice_number=NUM + '-8'), ('CFDI QA 8.xml', 'application/xml', X3))
check('201 campo vacío con XML del CFDI: se guarda el UUID del timbre (antes 422 UUID_FROM_XML)', s == 201 and adm.get(f"/api/v1/invoices/{f5.get('id')}")['item']['fiscal_uuid'] == U3, (s, f5))
s, f6 = adm.create(payload(invoice_number=NUM + '-9', fiscal_uuid='Pendiente de timbrar'), ('CFDI QA 9.xml', 'application/xml', cfdi(U())))
check('201 texto libre con XML del CFDI: se respeta lo capturado', s == 201 and adm.get(f"/api/v1/invoices/{f6.get('id')}")['item']['fiscal_uuid'] == 'Pendiente de timbrar', (s, f6))
s, f7 = adm.create(payload(invoice_number=NUM + '-10', fiscal_uuid=U3 + ' sustituye a la anterior'), ('Factura QA 10.pdf', 'application/pdf', pdf()))
check('201 un UUID seguido de una nota se guarda completo, como texto libre (no se recorta a 36)', s == 201 and adm.get(f"/api/v1/invoices/{f7.get('id')}")['item']['fiscal_uuid'] == U3 + ' sustituye a la anterior', (s, f7))
U5 = U()
s, f8 = adm.create(payload(invoice_number=NUM + '-11', fiscal_uuid='Folio fiscal:\n' + U5.lower()), ('Factura QA 11.pdf', 'application/pdf', pdf()))
check('201 «Folio fiscal:» + UUID en minúsculas (copiado del PDF) → solo el UUID, 8-4-4-4-12 en mayúsculas', s == 201 and adm.get(f"/api/v1/invoices/{f8.get('id')}")['item']['fiscal_uuid'] == U5, (s, f8))
fe = lambda **kw: {k: v for k, v in payload(invoice_number=NUM + '-4', **kw).items() if k != 'requisition_id'}
s, o = adm.call('PUT', f"{F}/{f1.get('id')}", fe(fiscal_uuid='otro folio libre'), match=1)
check('200 edición a otro texto libre → versión 2, solo cambia fiscal_uuid', s == 200 and o.get('version') == 2 and o.get('changed') == ['fiscal_uuid']
      and adm.get(f"/api/v1/invoices/{f1.get('id')}")['item']['fiscal_uuid'] == 'otro folio libre', (s, o))
U4 = U()
s, o = adm.call('PUT', f"{F}/{f1.get('id')}", fe(fiscal_uuid=U4.replace('-', '').lower()), match=2)
check('200 edición a un UUID sin guiones y en minúsculas → se guarda 8-4-4-4-12 en mayúsculas', s == 200 and adm.get(f"/api/v1/invoices/{f1.get('id')}")['item']['fiscal_uuid'] == U4, (s, o))
s, o = adm.call('PUT', f"{F}/{f3.get('id')}", {k: v for k, v in payload(invoice_number=NUM + '-6', fiscal_uuid=' ' + U3.lower()).items() if k != 'requisition_id'}, match=1)
check('409 editar a un UUID real ya registrado (DUPLICATE_UUID) aunque se escriba en minúsculas', s == 409 and err(o) == 'DUPLICATE_UUID' and fld(o) == 'uuid', (s, o))
