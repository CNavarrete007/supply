#!/usr/bin/env python3
"""Recepción y Entrega · contrato HTTP de las escrituras (cuenta supplyflow_receptionwrite_local):
  GET  /api/v1/reception/write-status
  POST /api/v1/reception/receipts      tarjeta 1 «Registro de recepción» por partida + fotografías JPG privadas
  POST /api/v1/reception/deliveries    tarjeta 2 «Formato de entrega al cliente» firmado y bloqueado + fotografías
  GET  /api/v1/reception/{receipts|deliveries}/{id}/files/{file}   imagen privada registrada (solo de ese registro)
La OC no cambia (su estatus sigue igual); no se editan, cancelan ni eliminan recepciones o entregas.
ESCRIBE en la base: úsese SOLO contra la base sintética/desechable. Exige SF_SYNTHETIC_WRITES=1 y, en el sandbox, una corrida
nueva de seed_reception.sql (requisición «QA-RCV-REQ-###» del Cliente Sintético Uno con 2 partidas y las OC autorizadas
«OC-QA-R###A/B» sin recepciones), además de los datos QA: OC-QA-0001 (recibida 100 % histórica), OC-QA-0003 (Rev. 1 vigente con
recepción histórica al 50 %; Rev. 0 sustituida), OC-QA-0009 (cancelada) y OC-QA-D001 (borrador sin autorizar).
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/reception_write_http_check.py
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
    failed = sum(1 for _, ok, _ in results if not ok); print(f'\nRecepción y Entrega (escritura): {len(results) - failed}/{len(results)} PASS')
atexit.register(report)
ZERO = '00000000-0000-4000-8000-000000000000'

class S:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())); self.csrf = ''
        if email:
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
            self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
    def get(self, p): return json.loads(self.op.open(API + p).read())
    def jget(self, p):
        try: r = self.op.open(API + p); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
    def call(self, method, path, body=None, key='new', csrf=True, ctype='application/json'):
        h = {'Content-Type': ctype}
        if csrf and self.csrf: h['X-SF-CSRF'] = self.csrf
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        try:
            r = self.op.open(urllib.request.Request(API + path, data, h, method=method)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            try: return e.code, json.loads(e.read() or b'{}')
            except ValueError: return e.code, {}

# JPEG sintético (64×48) y variantes válidas con un segmento de comentario distinto (otra huella, misma imagen).
JPEG = base64.b64decode('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD0uiivLP8AhM/EH/QQ/wDIMf8A8TXbTpSqXsck5qG56nRXln/CZ+IP+gh/5Bj/APiaP+Ez8Qf9BD/yDH/8TWv1WfdEe3iep0V5Z/wmfiD/AKCH/kGP/wCJrX03WPEEqLeX2pLDa9cNHGpb0/h4B/z1zXPiVHDQ56jX6t9l5m1G9aXLBf8AAO1uryK1QliC3ZAeTVJILjUn824LRwHlVB6+n/664XUvFdxLclrMhcMcyuoYv/wEjAH/ANbpXomlTSXOkWc8zbpJYEd2xjJKgk158sLWrpTxHux6R6/9vf5fedSr06V40tZd/wDL/MtV4hXt9eIV7eE+0ebX6BT4YZLiZYYULu5wFFWtO0q41F/3a7Yg2HkPRf8AE/8A1q1Li/tNEhks9PBe4J+eVsHB9/Uj06frWeIx3LP2NBc1Tt0XnJ9PTcujhuaPtKr5Y/i/JBb2FpokMd5qBL3BPyRLg4Pt6kevT9Ky9R1W41F/3jbYg2UjHRf8T/8AXqrNNJcTNNM5d3OSxplGHwPLP21d81Tv0XlFdPXcK2J5o+zpLlj+fmwr2HQ/+QDp/wD16xf+givHq9h0P/kA6f8A9esX/oIrbFfCjOhuy9XlmleHZbjE12kioDkQqhLuB14HI/ma7957jUn8q3DRwHhmI6+v/wCqrtrZxWqAKAW7uRya8KOKrV7ww/ux6y/+R/z+49N0KdK0qur7f5/5HnupDV5UazsdIu4bXplbZ1LevbgH/PXFY/8AYer/APQLvf8AwHf/AAr2GivRwzhhoclOP+bfd+ZyVlKtLmm/+AePf2Hq/wD0C73/AMB3/wAKP7D1f/oF3v8A4Dv/AIV7DRXT9al2MfYLuePf2Hq//QLvf/Ad/wDCvVdHR4tFsY5EZHS2jVlYYIIUZBFXKKxq1nUVmi4U1A//2Q==')
def jpeg(tag=None):
    t = (tag or uuid.uuid4().hex).encode()
    return JPEG[:2] + b'\xff\xfe' + struct.pack('>H', len(t) + 2) + t + JPEG[2:]
def png(w=240, h=80, seed=0):
    """PNG RGBA sintético (trazo diagonal): lo que produce el lienzo de firma del navegador."""
    raw = b''
    for y in range(h):
        row = bytearray(w * 4)
        for x in range(w):
            if abs((x + seed) * h // w - y) <= 2: row[x * 4:x * 4 + 4] = b'\x10\x20\x40\xff'
        raw += b'\x00' + bytes(row)
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'tEXt', b'Comment\x00' + uuid.uuid4().hex.encode())
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
jurl = lambda b: 'data:image/jpeg;base64,' + base64.b64encode(b).decode()
purl = lambda b: 'data:image/png;base64,' + base64.b64encode(b).decode()
sha = lambda b: hashlib.sha256(b).hexdigest()
err = lambda o: (o.get('error') or {}).get('code'); fld = lambda o: (o.get('error') or {}).get('field')

adm = S(USER)
st = adm.get('/api/v1/reception/write-status')
check('write-status: cuenta receptionwrite habilitada con 30 permisos', st.get('code') == 'OK' and st.get('expected_grants') == 30 and st.get('missing_grants') == [] and st.get('enabled') is True, st)
if st.get('code') != 'OK':
    print(json.dumps(st)); print('BLOCKED: la cuenta receptionwrite (30 permisos) no está habilitada en esta API'); sys.exit(2)

orders = adm.get('/api/v1/reception/orders?' + urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': 'OC-QA-R'}))['items']
fresh = sorted([o for o in orders if re.fullmatch(r'OC-QA-R\d{3}[AB]', o['folio']) and o['receipt_count'] == 0], key=lambda o: o['folio'], reverse=True)
pa = next((o for o in fresh if o['folio'].endswith('A') and any(x['folio'] == o['folio'][:-1] + 'B' for x in fresh)), None)
pb = next((o for o in fresh if pa and o['folio'] == pa['folio'][:-1] + 'B'), None)
named = {}
for f in ('OC-QA-0001', 'OC-QA-0003', 'OC-QA-0009', 'OC-QA-D001'):
    named[f] = [x for x in adm.get('/api/v1/purchase-orders?' + urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': f, 'scope': 'all'}))['items'] if x['folio'] == f]
if not pa or not pb or not all(named.values()):
    print('BLOCKED: se requieren OC-QA-R###A/B sin recepciones (corre seed_reception.sql) y OC-QA-0001/0003/0009/D001.'); sys.exit(2)
detA = adm.get(f"/api/v1/reception/orders/{pa['id']}")
check('OC sintética A: vigente, autorizada, 2 partidas (10 y 4) sin recepciones ni históricos', pa['authorized'] is True and pa['header_receipts'] == 0 and [(i['line_number'], i['quantity']) for i in detA['items']] == [(1, 10.0), (2, 4.0)], detA['items'])
d001 = [o for o in adm.get('/api/v1/reception/orders?q=OC-QA-D001')['items'] if o['folio'] == 'OC-QA-D001']
check('listado de OC marca la OC en borrador como no autorizada', d001 and d001[0]['authorized'] is False, d001)
q3 = [o for o in adm.get('/api/v1/reception/orders?q=OC-QA-0003')['items'] if o['folio'] == 'OC-QA-0003']
check('listado marca recepciones históricas por porcentaje (OC-QA-0003)', q3 and q3[0]['header_receipts'] >= 1, q3)

today = date.today().isoformat()
def receipt(po, lines, **kw):
    b = {'purchase_order_id': po['id'], 'receipt_date': today, 'type': 'partial', 'quality': 'conforme', 'documentation': 'completa', 'evidence': 'REM-QA-' + uuid.uuid4().hex[:6], 'notes': '', 'lines': lines, 'photos': []}
    b.update(kw); return b
L = lambda n, r, j=0, note=None: {k: v for k, v in {'line_number': n, 'received': str(r), 'rejected': str(j), 'note': note}.items() if v is not None}
R = '/api/v1/reception/receipts'

# ---------- Frontera común ----------
anon = S()
s, o = anon.call('POST', R, receipt(pa, [L(1, 1)]))
check('401 sin sesión', s == 401 and err(o) == 'NOT_AUTHENTICATED', (s, o))
if NONADMIN:
    s, o = S(NONADMIN).call('POST', R, receipt(pa, [L(1, 1)]))
    check('403 usuario sin rol Master Admin', s == 403 and err(o) == 'FORBIDDEN', (s, o))
s, o = adm.call('POST', R, receipt(pa, [L(1, 1)]), csrf=False)
check('403 sin X-SF-CSRF', s == 403 and err(o) == 'CSRF_INVALID', (s, o))
s, o = adm.call('POST', R, b'purchase_order_id=1', ctype='application/x-www-form-urlencoded')
check('415 cuerpo no JSON', s == 415 and err(o) == 'JSON_REQUIRED', (s, o))
s, o = adm.call('POST', R, receipt(pa, [L(1, 1)]), key=None)
check('422 sin Idempotency-Key', s == 422 and err(o) == 'IDEMPOTENCY_REQUIRED', (s, o))
s, o = adm.call('POST', R, b'{"x":"' + b'a' * 12000001 + b'"}')
check('413 cuerpo de más de 12 MB', s == 413 and err(o) == 'PAYLOAD_TOO_LARGE', (s, o))

# ---------- Validación de la recepción (422, nada se guarda) ----------
bad = [
    ('campo no admitido', receipt(pa, [L(1, 1)], extra=1), 'form'),
    ('sin partidas', receipt(pa, []), 'lines'),
    ('solo partidas en cero', receipt(pa, [L(1, 0)]), 'lines'),
    ('cantidad con 7 decimales', receipt(pa, [L(1, '1.0000001')]), 'line:1'),
    ('rechazado > recibido', receipt(pa, [L(1, 2, 3)], quality='observaciones', notes='Piezas dañadas en tránsito'), 'line:1'),
    ('partida repetida', receipt(pa, [L(1, 1), L(1, 2)]), 'lines'),
    ('rechazos con inspección Conforme', receipt(pa, [L(1, 2, 1)]), 'quality'),
    ('No conforme sin cantidad rechazada', receipt(pa, [L(1, 2)], quality='no_conforme', notes='Material fuera de especificación'), 'lines'),
    ('observaciones sin descripción', receipt(pa, [L(1, 2)], quality='observaciones', notes='corta'), 'notes'),
    ('documentación desconocida', receipt(pa, [L(1, 2)], documentation='parcial'), 'docs'),
    ('fecha inválida', receipt(pa, [L(1, 2)], receipt_date='2026-02-30'), 'date'),
    ('fotografía PNG (se exige JPG)', receipt(pa, [L(1, 2)], photos=[{'name': 'a.png', 'image': purl(png())}]), 'photos'),
    ('fotografía repetida', receipt(pa, [L(1, 2)], photos=[{'name': 'a.jpg', 'image': jurl(jpeg('x'))}, {'name': 'b.jpg', 'image': jurl(jpeg('x'))}]), 'photos'),
    ('más de 8 fotografías', receipt(pa, [L(1, 2)], photos=[{'name': f'{i}.jpg', 'image': jurl(jpeg())} for i in range(9)]), 'photos'),
    ('JPEG corrupto', receipt(pa, [L(1, 2)], photos=[{'name': 'c.jpg', 'image': jurl(b'\xff\xd8\xff' + b'0' * 50)}]), 'photos'),
]
for name, body, field in bad:
    s, o = adm.call('POST', R, body)
    check(f'422 {name}', s == 422 and err(o) == 'INVALID_RECEIPT' and fld(o) == field, (s, o))

# ---------- Reglas de la OC (contra la base) ----------
po0001 = named['OC-QA-0001'][0]; po0003 = sorted(named['OC-QA-0003'], key=lambda x: x['version_number']); po0009 = named['OC-QA-0009'][0]; d1 = named['OC-QA-D001'][0]
for name, body, code, status in [
    ('OC inexistente', receipt({'id': ZERO}, [L(1, 1)]), 'PO_NOT_FOUND', 404),
    ('OC cancelada (OC-QA-0009)', receipt(po0009, [L(1, 1)]), 'PO_CLOSED', 409),
    ('revisión sustituida (OC-QA-0003 Rev. 0)', receipt(po0003[0], [L(1, 1)]), 'NOT_CURRENT_VERSION', 409),
    ('OC sin autorizar (OC-QA-D001)', receipt(d1, [L(1, 1)]), 'PO_NOT_AUTHORIZED', 409),
    ('OC con recepción histórica por % (OC-QA-0003)', receipt(po0003[-1], [L(1, 1)]), 'LEGACY_HEADER_RECEIPT', 409),
    ('OC recibida al 100 % (OC-QA-0001)', receipt(po0001, [L(1, 1)]), 'PO_FULLY_RECEIVED', 409),
    ('fecha futura', receipt(pa, [L(1, 1)], receipt_date=(date.today() + timedelta(days=2)).isoformat()), 'DATE_FUTURE', 422),
    ('partida inexistente en la OC', receipt(pa, [L(9, 1)]), 'LINE_UNKNOWN', 409),
    ('excede lo pendiente', receipt(pa, [L(1, 11)]), 'LINE_EXCEEDS_OUTSTANDING', 409),
    ('Total sin completar la OC', receipt(pa, [L(1, 10)], type='total'), 'TYPE_MISMATCH', 422),
    ('Parcial que completa la OC', receipt(pa, [L(1, 10), L(2, 4)]), 'TYPE_MISMATCH', 422),
]:
    s, o = adm.call('POST', R, body)
    check(f'{status} {name}', s == status and err(o) == code, (s, o))
check('ninguna recepción guardada tras los rechazos', adm.get(f"/api/v1/reception/orders/{pa['id']}")['receipts'] == [], '')

# ---------- Recepción parcial con rechazo y 2 fotografías ----------
ph1, ph2 = jpeg(), jpeg()
key = str(uuid.uuid4())
body1 = receipt(pa, [L(1, 6, 1, 'Una pieza con abolladura'), L(2, 4)], quality='observaciones', documentation='incompleta', notes='Una tubería llegó abollada; se rechaza para reposición.',
                photos=[{'name': 'llegada.jpg', 'image': jurl(ph1)}, {'name': 'detalle.jpg', 'image': jurl(ph2)}])
s, r1 = adm.call('POST', R, body1, key=key)
check('201 recepción parcial por partida', s == 201 and re.fullmatch(r'REC-\d{4}-\d{4}', r1.get('folio', '')) and r1['purchase_order_folio'] == pa['folio'] and r1['replayed'] is False, (s, r1))
check('avance acumulado sobre lo aceptado (9 de 14 = 64.29 %), no completa', r1.get('received_percent') == 64.29 and r1.get('complete') is False, r1)
check('partidas: recibido/aceptado/rechazado y pendiente después', [(x['line_number'], x['received'], x['accepted'], x['rejected'], x['outstanding_after']) for x in r1.get('lines', [])] == [(1, '6', '5', '1', '5'), (2, '4', '4', '0', '0')], r1.get('lines'))
check('2 fotografías guardadas con su huella', [p['sha256'] for p in r1.get('photos', [])] == [sha(ph1), sha(ph2)], r1.get('photos'))
s, again = adm.call('POST', R, body1, key=key)
check('mismo Idempotency-Key + mismo contenido → 200 replayed (misma recepción)', s == 200 and again.get('replayed') is True and again.get('folio') == r1.get('folio'), (s, again))
s, o = adm.call('POST', R, dict(body1, notes='Otro contenido distinto para la misma clave.'), key=key)
check('mismo Idempotency-Key + otro contenido → 409 IDEMPOTENCY_CONFLICT', s == 409 and err(o) == 'IDEMPOTENCY_CONFLICT', (s, o))

det = adm.get(f"/api/v1/reception/orders/{pa['id']}")
check('OC: 1 recepción por partida y avance de la serie 64.29 %', len(det['receipts']) == 1 and det['receipts'][0]['capture_grain'] == 'line_items' and det['item']['received_percent'] == 64.29 and det['item']['reception'] == 'partial', det['item'])
check('OC: recibido y rechazado por partida', [(i['line_number'], i['received'], i['rejected']) for i in det['items']] == [(1, 6.0, 1.0), (2, 4.0, 0.0)], det['items'])
rd = adm.get(f"/api/v1/reception/receipts/{r1['id']}")
check('detalle: calidad, documentación, observaciones con evidencia, pendientes', rd['item']['quality_result'] == 'Con observaciones' and rd['item']['documentation_result'] == 'Incompleta'
      and rd['item']['notes'].startswith('Evidencia / remisión / factura: REM-QA-') and set(rd['item']['pending_reasons']) == {'partial', 'rejected', 'quality', 'documentation'}, rd['item'])
check('detalle: 2 partidas con nota de calidad', [(i['line_number'], i['received'], i['accepted'], i['rejected'], i['quality_note']) for i in rd['items']] == [(1, 6.0, 5.0, 1.0, 'Una pieza con abolladura'), (2, 4.0, 4.0, 0.0, None)], rd['items'])
files = rd.get('files', [])
check('detalle: 2 fotografías receiptPhoto visibles (sin ruta de almacenamiento)', len(files) == 2 and all(f['role'] == 'receiptPhoto' and f['viewable'] is True and f['mime'] == 'image/jpeg' and 'storage_key' not in f for f in files), files)
s, img = adm.jget(f"/api/v1/reception/receipts/{r1['id']}/files/{files[0]['id']}") if files else (0, {})
check('GET imagen: data URL JPG con la misma huella', s == 200 and img.get('image', '').startswith('data:image/jpeg;base64,') and sha(base64.b64decode(img['image'].split(',', 1)[1])) in (sha(ph1), sha(ph2)), (s, {k: v for k, v in img.items() if k != 'image'}))
s, o = adm.jget(f"/api/v1/reception/receipts/{rd['item']['id'] if False else ZERO}/files/{files[0]['id']}") if files else (0, {})
check('GET imagen de otro registro → 404', s == 404, (s, o))
s, o = anon.jget(f"/api/v1/reception/receipts/{r1['id']}/files/{files[0]['id']}") if files else (0, {})
check('GET imagen sin sesión → 401', s == 401, (s, o))
mx = adm.get('/api/v1/reception/matrix?' + urllib.parse.urlencode({'page': 1, 'page_size': 25, 'q': r1['folio'], 'kind': 'receipt', 'client': 'all'}))['items']
check('matriz: la recepción aparece con 2 fotografías y 64.29 %… de esta recepción', len(mx) == 1 and mx[0]['photo_count'] == 2 and mx[0]['folio'] == r1['folio'], mx)
s, o = adm.call('POST', R, receipt(pa, [L(1, 6)]))
check('409 excede lo pendiente tras la primera recepción (pendiente 5)', s == 409 and err(o) == 'LINE_EXCEEDS_OUTSTANDING' and fld(o) == 'line:1', (s, o))

# ---------- Recepción total (repone lo rechazado y completa) ----------
s, r2 = adm.call('POST', R, receipt(pa, [L(1, 5)], type='total', evidence=None))
check('201 recepción total: completa la OC (100 %)', s == 201 and r2.get('complete') is True and r2.get('received_percent') == 100 and r2['folio'] != r1['folio'], (s, r2))
s, o = adm.call('POST', R, receipt(pa, [L(1, 1)]))
check('409 OC recibida al 100 % no admite otra recepción', s == 409 and err(o) == 'PO_FULLY_RECEIVED', (s, o))
det = adm.get(f"/api/v1/reception/orders/{pa['id']}")
check('OC A: recepción completa (100 %) con 2 recepciones', det['item']['reception'] == 'complete' and det['item']['received_percent'] == 100 and len(det['receipts']) == 2, det['item'])
rp = {x['folio']: x for x in det['receipts']}
check('% por recepción = acumulado aceptado de la OC (64.29 % y 100 %); la Total no queda «parcial»',
      rp.get(r1['folio'], {}).get('received_percent') == 64.29 and rp.get(r2['folio'], {}).get('received_percent') == 100 and 'partial' not in rp.get(r2['folio'], {}).get('pending_reasons', ['partial']), det['receipts'])
poA = [x for x in adm.get('/api/v1/purchase-orders?' + urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': pa['folio'], 'scope': 'all'}))['items'] if x['folio'] == pa['folio']]
check('la OC no cambia: sigue emitida / aprobada (sin UPDATE en purchase_orders)', poA and poA[0].get('state_key') == 'issued', poA[0] if poA else None)

# ---------- Formato de entrega al cliente ----------
D = '/api/v1/reception/deliveries'
dl = adm.get('/api/v1/reception/deliverable?client=all')
c1 = next((c for c in dl['clients'] if c['name'] == 'Cliente Sintético Uno'), None)
reqfolio = re.sub(r'^OC-QA-R(\d{3})A$', r'QA-RCV-REQ-\1', pa['folio'])
data = adm.get(f"/api/v1/reception/deliverable?client={c1['id']}") if c1 else {'requisitions': []}
req = next((r for r in data['requisitions'] if r['folio'] == reqfolio), None)
c2 = next((c for c in dl['clients'] if c['name'] == 'Cliente Sintético Dos'), None)
other = next(iter(adm.get(f"/api/v1/reception/deliverable?client={c2['id']}")['requisitions']), None) if c2 else None
if not req or not other:
    print('BLOCKED: no aparece la requisición sintética con saldo o falta una requisición de otro cliente.'); sys.exit(2)
it = {i['line_number']: i for i in req['items']}
check('saldo por entregar: recibido aceptado de la serie (10 y 4), nada entregado', (it[1]['received'], it[1]['available'], it[2]['received'], it[2]['available']) == (10.0, 10.0, 4.0, 4.0), req['items'])
sigA, sigB = png(seed=0), png(seed=37)
def delivery(lines, **kw):
    b = {'client_id': c1['id'], 'type': 'partial', 'delivery_date': today, 'place': 'Almacén sintético QA', 'acceptance': 'partial_open', 'lines': lines,
         'evidence': 'ACUSE-QA-' + uuid.uuid4().hex[:6], 'notes': '', 'delivered_by': {'name': 'QA Entrega Contratista', 'position': 'Almacenista'},
         'received_by': {'name': 'QA Recibe Cliente', 'position': 'Residente de obra', 'company': 'Cliente Sintético Uno', 'email': 'recibe@cliente.invalid'},
         'signatures': {'deliverer': {'image': purl(sigA), 'consent': True}, 'receiver': {'image': purl(sigB), 'consent': True}}, 'photos': []}
    b.update(kw); return b
DL = lambda i, q, r=None: {'requisition_id': (r or req)['id'], 'item_id': i['id'], 'quantity': str(q)}
bad = [
    ('misma persona entrega y recibe', delivery([DL(it[1], 1)], received_by={'name': 'qa entrega contratista', 'position': 'X'}), 'receiver'),
    ('firma faltante', delivery([DL(it[1], 1)], signatures={'deliverer': {'image': purl(sigA), 'consent': True}}), 'sigReceiver'),
    ('firma sin confirmación', delivery([DL(it[1], 1)], signatures={'deliverer': {'image': purl(sigA), 'consent': False}, 'receiver': {'image': purl(sigB), 'consent': True}}), 'sigDeliverer'),
    ('firmas idénticas', delivery([DL(it[1], 1)], signatures={'deliverer': {'image': purl(sigA), 'consent': True}, 'receiver': {'image': purl(sigA), 'consent': True}}), 'sigReceiver'),
    ('firma JPG (se exige PNG)', delivery([DL(it[1], 1)], signatures={'deliverer': {'image': jurl(jpeg()), 'consent': True}, 'receiver': {'image': purl(sigB), 'consent': True}}), 'sigDeliverer'),
    ('completa con «Recibido parcial sin cierre»', delivery([DL(it[1], 10), DL(it[2], 4)], type='complete'), 'acceptance'),
    ('rechazo sin motivo', delivery([DL(it[1], 1)], acceptance='rejected', notes='no'), 'notes'),
    ('correo inválido', delivery([DL(it[1], 1)], received_by={'name': 'QA Recibe', 'position': 'X', 'email': 'sin-arroba'}), 'receiverEmail'),
    ('sin lugar', delivery([DL(it[1], 1)], place=' '), 'place'),
    ('cantidad cero', delivery([DL(it[1], 0)]), 'items'),
    ('partida repetida', delivery([DL(it[1], 1), DL(it[1], 2)]), 'items'),
]
for name, body, field in bad:
    s, o = adm.call('POST', D, body)
    check(f'422 entrega: {name}', s == 422 and err(o) == 'INVALID_DELIVERY' and fld(o) == field, (s, o))
oitem = other['items'][0]
for name, body, code, status in [
    ('cliente inexistente', delivery([DL(it[1], 1)], client_id=ZERO), 'CLIENT_NOT_FOUND', 404),
    ('requisición de otro cliente', delivery([DL(oitem, 1, other)]), 'REQUISITION_INVALID', 409),
    ('partida de otra requisición', delivery([{'requisition_id': req['id'], 'item_id': oitem['id'], 'quantity': '1'}]), 'ITEM_INVALID', 409),
    ('excede el saldo disponible', delivery([DL(it[1], 10.5)]), 'BALANCE_EXCEEDED', 409),
    ('completa sin todos los saldos', delivery([DL(it[1], 10)], type='complete', acceptance='accepted'), 'COMPLETE_MISMATCH', 422),
    ('fecha futura', delivery([DL(it[1], 1)], delivery_date=(date.today() + timedelta(days=3)).isoformat()), 'DATE_FUTURE', 422),
]:
    s, o = adm.call('POST', D, body)
    check(f'{status} entrega: {name}', s == status and err(o) == code, (s, o))

ph3 = jpeg()
key = str(uuid.uuid4())
b1 = delivery([DL(it[1], 3)], photos=[{'name': 'entrega.jpg', 'image': jurl(ph3)}])
s, e1 = adm.call('POST', D, b1, key=key)
check('201 entrega parcial firmada y bloqueada', s == 201 and re.fullmatch(r'ENT-\d{4}-\d{4}', e1.get('folio', '')) and e1.get('locked') is True and e1.get('status') == 'signed' and e1['requisitions'] == [reqfolio], (s, e1))
check('huellas: contenido y ambas firmas', re.fullmatch(r'[0-9a-f]{64}', e1.get('document_sha256', '')) and e1.get('signatures') == {'deliverer': sha(sigA), 'receiver': sha(sigB)}, e1)
check('fuentes: OC A y sus 2 recepciones', e1.get('purchase_orders') == [pa['folio']] and sorted(e1.get('receipts', [])) == sorted([r1['folio'], r2['folio']]), e1)
check('partida entregada con saldo después (7)', e1.get('lines') == [{'requisition': reqfolio, 'line': 1, 'description': it[1]['description'], 'unit': it[1]['unit_label'], 'quantity': '3', 'balance_after': '7'}], e1.get('lines'))
s, again = adm.call('POST', D, b1, key=key)
check('entrega: misma clave + mismo contenido → 200 replayed', s == 200 and again.get('replayed') is True and again.get('folio') == e1.get('folio'), (s, again))
dd = adm.get(f"/api/v1/reception/deliveries/{e1['id']}")
check('detalle de entrega: firmada, bloqueada, lugar, evidencia, responsables', dd['item']['locked'] is True and dd['item']['status'] == 'signed' and dd['item']['acceptance_status'] == 'partial_open'
      and dd['item']['delivered_by'] == 'QA Entrega Contratista' and dd['item']['received_by'] == 'QA Recibe Cliente' and dd['item']['received_by_position'] == 'Residente de obra'
      and dd['item']['document_sha256'] == e1['document_sha256'] and dd['item']['po_folios'] == pa['folio'], dd['item'])
check('detalle de entrega: partida con solicitado/recibido/entregado previo/saldo', [(i['requisition'], i['delivered'], i['requested'], i['received'], i['previously_delivered'], i['balance']) for i in dd['items']] == [(reqfolio, 3.0, 10.0, 10.0, 0.0, 7.0)], dd['items'])
sg = {x['role']: x for x in dd.get('signatures', [])}
check('2 firmas (quien entrega / quien recibe) con imagen privada visible', set(sg) == {'deliverer', 'receiver'} and all(x['has_image'] and x['file_id'] and x['signature_sha256'] for x in sg.values())
      and sg['deliverer']['signature_sha256'] == sha(sigA) and sg['deliverer']['signer'] == 'QA Entrega Contratista', dd.get('signatures'))
s, img = adm.jget(f"/api/v1/reception/deliveries/{e1['id']}/files/{sg['receiver']['file_id']}") if sg.get('receiver') else (0, {})
check('GET firma de quien recibe: PNG con la misma huella', s == 200 and img.get('image', '').startswith('data:image/png;base64,') and sha(base64.b64decode(img['image'].split(',', 1)[1])) == sha(sigB), s)
check('1 fotografía deliveryPhoto visible', [(f['role'], f['viewable']) for f in dd.get('files', [])] == [('deliveryPhoto', True)], dd.get('files'))
rd = adm.get(f"/api/v1/reception/receipts/{r1['id']}")
check('la recepción queda ligada a la entrega (aceptación desde la entrega)', rd['item']['delivery_count'] == 1 and rd['item']['acceptance_source'] == 'delivery' and rd['item']['acceptance'] == 'partial_open', rd['item'])
data = adm.get(f"/api/v1/reception/deliverable?client={c1['id']}")
it = {i['line_number']: i for i in next(r for r in data['requisitions'] if r['folio'] == reqfolio)['items']}
check('saldo actualizado: partida 1 entregado 3 / disponible 7', (it[1]['delivered'], it[1]['available'], it[2]['available']) == (3.0, 7.0, 4.0), it)
s, o = adm.call('POST', D, delivery([DL(it[1], 8)]))
check('409 la segunda entrega no puede exceder el saldo restante', s == 409 and err(o) == 'BALANCE_EXCEEDED', (s, o))
s, e2 = adm.call('POST', D, delivery([DL(it[1], 7), DL(it[2], 4)], type='complete', acceptance='accepted', signatures={'deliverer': {'image': purl(png(seed=11)), 'consent': True}, 'receiver': {'image': purl(png(seed=53)), 'consent': True}}))
check('201 entrega completa aceptada (todos los saldos)', s == 201 and e2.get('type') == 'complete' and e2.get('acceptance') == 'accepted' and [x['balance_after'] for x in e2.get('lines', [])] == ['0', '0'], (s, e2))
data = adm.get(f"/api/v1/reception/deliverable?client={c1['id']}")
it = {i['line_number']: i for i in next(r for r in data['requisitions'] if r['folio'] == reqfolio)['items']}
check('saldo agotado: nada disponible por entregar', it[1]['available'] == 0 and it[2]['available'] == 0, it)
s, o = adm.call('POST', D, delivery([DL(it[1], 1)]))
check('409 sin saldo ya no se registra otra entrega', s == 409 and err(o) == 'BALANCE_EXCEEDED', (s, o))
rd = adm.get(f"/api/v1/reception/receipts/{r2['id']}")
check('aceptación de la recepción = la entrega más reciente (aceptada)', rd['item']['acceptance'] == 'accepted' and rd['item']['delivery_count'] == 2, rd['item'])

failed = sum(1 for _, ok, _ in results if not ok); sys.exit(1 if failed else 0)
