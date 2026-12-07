#!/usr/bin/env python3
"""Órdenes de Compra · contrato HTTP de la firma «Compró / Comprador» de la tarjeta 6 (cuenta supplyflow_powrite_local, 8 dic 2026):
POST y GET /api/v1/purchase-orders/{id}/signatures/buyer.
ESCRIBE en la base: úsese SOLO contra la base sintética/desechable (registra firmas sintéticas que no se pueden eliminar ni
reemplazar). Exige SF_SYNTHETIC_WRITES=1, una OC sintética «OC-QA-W…» vigente, con comprador activo y sin firma de comprador
(sandbox: seed_po_modw.sql) y las OC sintéticas de rechazo de seed_po_sign.sql: OC-QA-N001 (sin comprador), OC-QA-N002 (comprador
inactivo) y OC-QA-L001 (firma de comprador importada); además la cancelada OC-QA-0009 y la Rev. 1 sustituida de OC-QA-0003.
Verifica 401/403/CSRF/415/413/422 por campo, 404, reglas del servidor (revisión vigente, cancelada/sustituida, comprador asignado,
activo y el mismo que mostró la pantalla, una firma existente NO se reemplaza), idempotencia (misma clave → misma respuesta;
otra imagen → 409), que la OC NO cambia, que el detalle marca la firma de SupplyFlow con quién la capturó, que la imagen privada
se lee idéntica (SHA-256) con content_matches=true, el evento en el historial de la OC y que no hay rutas para borrar o reemplazar
ni para roles no admitidos. Las firmas «Preparó» y «Autorizó» se prueban en tests/po_signature_roles_http_check.py.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/po_signature_http_check.py
"""
import base64, hashlib, http.cookiejar, json, os, re, struct, sys, urllib.error, urllib.parse, urllib.request, uuid, zlib
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
OTHER = os.environ.get('SF_APPROVER_USER', 'qa.admin.b@supplyflow.invalid'); PASSWORD = os.environ.get('SF_QA_PASSWORD', '')
NONADMIN = os.environ.get('SF_NONADMIN_USER', ''); PREFIX = os.environ.get('SF_PO_PREFIX', 'OC-QA-W')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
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

def png(w=240, h=80, seed=0):
    """PNG RGBA sintético (trazo diagonal), sin dependencias: lo que produce el lienzo de firma del navegador."""
    raw = b''
    for y in range(h):
        row = bytearray(w * 4)
        for x in range(w):
            if abs((x + seed) * h // w - y) <= 2: row[x * 4:x * 4 + 4] = b'\x10\x20\x40\xff'
        raw += b'\x00' + bytes(row)
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
url = lambda b, mime='png': f'data:image/{mime};base64,' + base64.b64encode(b).decode()
err = lambda o: (o.get('error') or {}).get('code'); fld = lambda o: (o.get('error') or {}).get('field')
adm = S(USER)
st = adm.get('/api/v1/purchase-orders/write-status')
check('write-status: cuenta powrite habilitada con 19 permisos (sin secretos)', st.get('code') == 'OK' and st.get('expected_grants') == 19 and st.get('missing_grants') == [] and st.get('enabled') is True, st)
if st.get('code') != 'OK':
    print(json.dumps(st)); print('BLOCKED: la cuenta powrite (19 permisos) no está habilitada en esta API'); sys.exit(2)

def find(folio, scope='all'):
    q = urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': folio, 'scope': scope})
    return [x for x in adm.get(f'/api/v1/purchase-orders?{q}')['items'] if x['folio'] == folio]
detail = lambda x: adm.get(f"/api/v1/purchase-orders/{x['id']}")
has_buyer_sig = lambda d: any(re.search(r'buy|compr', (s.get('role') or ''), re.I) for s in d.get('signatures', []))
pool = []
for x in sorted(adm.get('/api/v1/purchase-orders?' + urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': PREFIX, 'scope': 'current'}))['items'], key=lambda x: x['folio']):
    if x['folio'].startswith(PREFIX) and x.get('state_key') not in ('cancelled', 'superseded') and x.get('buyer_id'):
        if not has_buyer_sig(detail(x)): pool.append(x); break
named = {f: find(f) for f in ('OC-QA-N001', 'OC-QA-N002', 'OC-QA-L001', 'OC-QA-0009', 'OC-QA-0003')}
if not pool or not all(named[f] for f in ('OC-QA-N001', 'OC-QA-N002', 'OC-QA-L001')):
    print(f'BLOCKED: se requiere una OC sintética «{PREFIX}…» con comprador y sin firma (seed_po_modw.sql) y OC-QA-N001/N002/L001 (seed_po_sign.sql).'); sys.exit(2)
po = pool[0]
P = lambda x: f"/api/v1/purchase-orders/{x['id']}/signatures/buyer"
IMG = png(); body = lambda **k: {'buyer_id': po['buyer_id'], 'image': url(IMG), 'consent': True, **k}
before = detail(po)['item']

# 1 · Sesión, rol, CSRF, formato, tamaño e idempotencia (nada se guarda)
anon = S()
s, o = anon.call('POST', P(po), body()); check('sin sesión: POST 401 NOT_AUTHENTICATED', s == 401 and err(o) == 'NOT_AUTHENTICATED', (s, o))
s, o = anon.jget(P(po)); check('sin sesión: GET de la imagen 401', s == 401 and err(o) == 'NOT_AUTHENTICATED', (s, o))
if NONADMIN:
    na = S(NONADMIN)
    s, o = na.call('POST', P(po), body()); check('sin rol Master Admin: POST 403 FORBIDDEN', s == 403 and err(o) == 'FORBIDDEN', (s, o))
    s, o = na.jget(P(po)); check('sin rol Master Admin: GET de la imagen 403', s == 403 and err(o) == 'FORBIDDEN', (s, o))
s, o = adm.call('POST', P(po), body(), csrf=False); check('sin X-SF-CSRF: 403 CSRF_INVALID', s == 403 and err(o) == 'CSRF_INVALID', (s, o))
s, o = adm.call('POST', P(po), json.dumps(body()).encode(), ctype='text/plain'); check('sin JSON: 415 JSON_REQUIRED', s == 415 and err(o) == 'JSON_REQUIRED', (s, o))
s, o = adm.call('POST', P(po), body(), key=None); check('sin Idempotency-Key: 422 IDEMPOTENCY_REQUIRED', s == 422 and err(o) == 'IDEMPOTENCY_REQUIRED', (s, o))
s, o = adm.call('POST', P(po), json.dumps({'buyer_id': po['buyer_id'], 'image': 'data:image/png;base64,' + 'A' * 3200000, 'consent': True}).encode())
check('cuerpo de más de 3 MB: 413 PAYLOAD_TOO_LARGE', s == 413 and err(o) == 'PAYLOAD_TOO_LARGE', (s, o))
big = b'\x89PNG\r\n\x1a\n' + os.urandom(2150000) + b'IEND\xaeB`\x82'
bad = [('campo no admitido', {**body(), 'role': 'authorizer'}, 'form'), ('sin comprador', body(buyer_id=''), 'buyer'),
       ('sin confirmación', body(consent=False), 'consent'), ('confirmación como texto', body(consent='true'), 'consent'),
       ('sin imagen', body(image=''), 'image'), ('JPEG en lugar de PNG', body(image=url(b'\xff\xd8\xff\xe0' + b'0' * 64, 'jpeg')), 'image'),
       ('base64 inválido', body(image='data:image/png;base64,@@@@'), 'image'), ('bytes que no son PNG', body(image=url(b'GIF89a' + b'0' * 64)), 'image'),
       ('PNG truncado (sin IEND)', body(image=url(IMG[:-12])), 'image'), ('PNG de 8×8 px', body(image=url(png(8, 8))), 'image'),
       ('imagen de más de 2 MB', body(image=url(big)), 'image')]
for name, b, field in bad:
    s, o = adm.call('POST', P(po), b); check(f'422 {name} → campo «{field}»', s == 422 and err(o) == 'INVALID_SIGNATURE' and fld(o) == field, (s, err(o), fld(o)))
s, o = adm.call('POST', f'/api/v1/purchase-orders/{ZERO}/signatures/buyer', body()); check('OC inexistente: 404 PO_NOT_FOUND', s == 404 and err(o) == 'PO_NOT_FOUND', (s, o))
s, o = adm.call('POST', '/api/v1/purchase-orders/no-es-uuid/signatures/buyer', body()); check('identificador inválido: 404 PO_NOT_FOUND', s == 404 and err(o) == 'PO_NOT_FOUND', (s, o))

# 2 · Reglas del servidor
ou = S(OTHER).get('/api/v1/auth/me')['user']; other = ou.get('public_id') or ou.get('id')
s, o = adm.call('POST', P(po), body(buyer_id=other or ZERO)); check('comprador distinto al de la OC: 409 BUYER_CHANGED', s == 409 and err(o) == 'BUYER_CHANGED' and fld(o) == 'buyer', (s, o))
n1 = named['OC-QA-N001'][0]
s, o = adm.call('POST', P(n1), body(buyer_id=po['buyer_id'])); check('OC sin comprador asignado: 409 BUYER_REQUIRED', s == 409 and err(o) == 'BUYER_REQUIRED', (s, o))
n2 = named['OC-QA-N002'][0]
s, o = adm.call('POST', P(n2), body(buyer_id=n2['buyer_id'])); check('comprador inactivo: 409 BUYER_INACTIVE', s == 409 and err(o) == 'BUYER_INACTIVE', (s, o))
l1 = named['OC-QA-L001'][0]; l1_before = detail(l1)['signatures']
s, o = adm.call('POST', P(l1), body(buyer_id=l1['buyer_id'])); check('OC con firma de comprador importada: 409 SIGNATURE_EXISTS (no se reemplaza)', s == 409 and err(o) == 'SIGNATURE_EXISTS', (s, o))
check('la firma importada se conserva igual', detail(l1)['signatures'] == l1_before, detail(l1)['signatures'])
s, o = adm.jget(P(l1)); check('GET de una firma importada (sin imagen de SupplyFlow): 404 SIGNATURE_NOT_FOUND', s == 404 and err(o) == 'SIGNATURE_NOT_FOUND', (s, o))
cancelled = [x for x in named['OC-QA-0009'] if x.get('state_key') == 'cancelled']
if cancelled:
    s, o = adm.call('POST', P(cancelled[0]), body(buyer_id=cancelled[0].get('buyer_id') or po['buyer_id'])); check('OC cancelada: 409 PO_CLOSED', s == 409 and err(o) == 'PO_CLOSED', (s, o))
old = [x for x in named['OC-QA-0003'] if x.get('version_number') == 1]
if old:
    s, o = adm.call('POST', P(old[0]), body(buyer_id=old[0].get('buyer_id') or po['buyer_id'])); check('revisión no vigente: 409 NOT_CURRENT_VERSION', s == 409 and err(o) == 'NOT_CURRENT_VERSION', (s, o))
s, o = adm.jget(P(po)); check('antes de registrar: GET 404 SIGNATURE_NOT_FOUND', s == 404 and err(o) == 'SIGNATURE_NOT_FOUND', (s, o))
check('nada se guardó con los rechazos', not has_buyer_sig(detail(po)), detail(po).get('signatures'))

# 3 · Registro, idempotencia y no reemplazo
key = str(uuid.uuid4())
s, out = adm.call('POST', P(po), body(), key=key)
me = adm.get('/api/v1/auth/me')['user']
check('201: firma «Compró / Comprador» registrada a nombre del comprador', s == 201 and out.get('role') == 'buyer' and out.get('purchase_order_folio') == po['folio']
      and (out.get('signer') or {}).get('id') == po['buyer_id'] and out.get('captured_by') == me['name'] and out.get('replayed') is False, (s, out))
check('huellas: SHA-256 de la imagen y del contenido de la revisión', out.get('signature_sha256') == hashlib.sha256(IMG).hexdigest() and re.fullmatch(r'[0-9a-f]{64}', out.get('document_sha256') or ''), out)
s, rep = adm.call('POST', P(po), body(), key=key); check('misma clave: 200 replayed con la misma respuesta', s == 200 and rep.get('replayed') is True and rep.get('signed_at') == out.get('signed_at'), (s, rep))
s, o = adm.call('POST', P(po), body(image=url(png(seed=7))), key=key); check('misma clave con otra imagen: 409 IDEMPOTENCY_CONFLICT', s == 409 and err(o) == 'IDEMPOTENCY_CONFLICT', (s, o))
s, o = adm.call('POST', P(po), body(image=url(png(seed=9)))); check('segunda firma con otra clave: 409 SIGNATURE_EXISTS (no se reemplaza)', s == 409 and err(o) == 'SIGNATURE_EXISTS', (s, o))

# 4 · La OC no cambia; detalle, imagen privada e historial
d = detail(po)
keep = ['folio', 'version_number', 'total_amount', 'currency', 'state_key', 'approval_status', 'operational_status', 'legacy_status', 'buyer_id', 'buyer_name']
check('la OC no se modificó (folio, versión, monto, estatus, comprador)', all(before.get(k) == d['item'].get(k) for k in keep), {k: (before.get(k), d['item'].get(k)) for k in keep})
sg = [x for x in d.get('signatures', []) if x.get('role') == 'buyer']
check('detalle: una firma «buyer» de SupplyFlow con imagen, firmante, quién capturó e integridad', len(sg) == 1 and sg[0].get('sf_image') is True and sg[0].get('has_image') is True
      and sg[0].get('signer') == before.get('buyer_name') and sg[0].get('captured_by') == me['name'] and sg[0].get('integrity') == 'verified', sg)
s, im = adm.jget(P(po))
raw = base64.b64decode((im.get('image') or ',').split(',', 1)[1] or b'') if s == 200 else b''
check('GET: la imagen privada se lee idéntica (SHA-256) como data URL PNG', s == 200 and im.get('image', '').startswith('data:image/png;base64,') and hashlib.sha256(raw).hexdigest() == out['signature_sha256'], (s, {k: v for k, v in im.items() if k != 'image'}))
check('GET: firmante, quién capturó y content_matches=true', im.get('signer') == before.get('buyer_name') and im.get('captured_by') == me['name'] and im.get('content_matches') is True, {k: v for k, v in im.items() if k != 'image'})
s, o = adm.jget(P(po) + '?x=1'); check('GET con parámetros desconocidos: 422', s == 422 and err(o) == 'INVALID_FILTER', (s, o))
t = adm.get('/api/v1/purchase-orders/tasks')
hist = [h for h in t.get('history', []) if h.get('purchase_order_id') == po['id'] and h.get('action_code') == 'po.signature.buyer.recorded']
check('historial de la OC: evento «po.signature.buyer.recorded» con comprador y capturista', hist and before.get('buyer_name') in (hist[0].get('comment_text') or '') and me['name'] in hist[0]['comment_text'], hist[:1])
check('la lista sigue mostrando la OC con su comprador', find(po['folio'], 'current') and find(po['folio'], 'current')[0].get('buyer_id') == po['buyer_id'])

# 5 · Sin rutas para borrar o reemplazar firmas ni para roles fuera de buyer/preparer/authorizer (Preparó/Autorizó: po_signature_roles_http_check.py)
for method, path in [('DELETE', P(po)), ('PUT', P(po)), ('PATCH', P(po)), ('POST', f"/api/v1/purchase-orders/{po['id']}/signatures/approver"),
                     ('POST', f"/api/v1/purchase-orders/{po['id']}/signatures/reviewer"), ('POST', f"/api/v1/purchase-orders/{po['id']}/signatures")]:
    s, o = adm.call(method, path, body()); check(f'sin ruta {method} …{path.split(po["id"])[1]}', s in (404, 405), (s, o))

w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else str(d)[:400]}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nFirma «Compró / Comprador» de OC (HTTP): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
