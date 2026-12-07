#!/usr/bin/env python3
"""Órdenes de Compra · contrato HTTP de las firmas «Preparó» y «Autorizó» de la tarjeta 6 (cuenta supplyflow_powrite_local):
POST y GET /api/v1/purchase-orders/{id}/signatures/preparer y …/signatures/authorizer.
Son EVIDENCIA: un Master Admin registra, a nombre de la persona asignada en la OC, la imagen de su firma; la OC y su estatus no
cambian. «Autorizó» solo en una OC cuya autorización ya está otorgada (autorizar la OC sigue bloqueado) y nunca cuando la misma
persona preparó y autoriza. Una firma existente del mismo rol (también la importada «prepared»/«approver») no se reemplaza.
ESCRIBE en la base: úsese SOLO contra la base sintética/desechable (registra firmas que no se pueden eliminar ni reemplazar).
Exige SF_SYNTHETIC_WRITES=1 y, en el sandbox:
  - seed_po_modw.sql   → una OC «OC-QA-W…» vigente y autorizada, con preparador y autorizador activos y sin firmas;
  - seed_po_signd.sql  → una OC en borrador «OC-QA-S…» (aún no autorizada) sin firmas;
  - seed_po_signpa.sql → OC-QA-N003 (sin preparador ni autorizador), OC-QA-N004 (ambos inactivos), OC-QA-N005 (la misma persona
                         prepara y autoriza) y OC-QA-L002 (firmas importadas «prepared» y «approver» sin imagen);
  - además la cancelada OC-QA-0009 y la Rev. 1 sustituida de OC-QA-0003.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/po_signature_roles_http_check.py
"""
import base64, hashlib, http.cookiejar, json, os, re, struct, sys, urllib.error, urllib.parse, urllib.request, uuid, zlib
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
ZERO = '00000000-0000-4000-8000-000000000000'
ROLES = {'preparer': ('Preparó', r'prep|revis|review'), 'authorizer': ('Autorizó', r'auth|autori|approv|aprob')}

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
url = lambda b: 'data:image/png;base64,' + base64.b64encode(b).decode()
err = lambda o: (o.get('error') or {}).get('code'); fld = lambda o: (o.get('error') or {}).get('field')
adm = S(USER)
st = adm.get('/api/v1/purchase-orders/write-status')
check('write-status: cuenta powrite habilitada con 19 permisos (sin permisos nuevos)', st.get('code') == 'OK' and st.get('expected_grants') == 19 and st.get('missing_grants') == [] and st.get('enabled') is True, st)
if st.get('code') != 'OK':
    print(json.dumps(st)); print('BLOCKED: la cuenta powrite (19 permisos) no está habilitada en esta API'); sys.exit(2)

def find(folio, scope='all'):
    q = urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': folio, 'scope': scope})
    return [x for x in adm.get(f'/api/v1/purchase-orders?{q}')['items'] if x['folio'] == folio]
detail = lambda x: adm.get(f"/api/v1/purchase-orders/{x['id']}")
has = lambda d, role: any(re.search(ROLES[role][1], (s.get('role') or ''), re.I) for s in d.get('signatures', []))
def fresh(prefix):
    """La OC sintética más reciente del prefijo, vigente, con preparador y autorizador asignados y SIN firmas."""
    for x in sorted(adm.get('/api/v1/purchase-orders?' + urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': prefix, 'scope': 'current'}))['items'], key=lambda x: x['folio'], reverse=True):
        if x['folio'].startswith(prefix) and x.get('state_key') not in ('cancelled', 'superseded') and x.get('preparer_id') and x.get('authorizer_id') and not detail(x).get('signatures'):
            return x
    return None
po, draft = fresh('OC-QA-W'), fresh('OC-QA-S')
named = {f: find(f) for f in ('OC-QA-N003', 'OC-QA-N004', 'OC-QA-N005', 'OC-QA-L002', 'OC-QA-0009', 'OC-QA-0003')}
if not po or not draft or not all(named[f] for f in ('OC-QA-N003', 'OC-QA-N004', 'OC-QA-N005', 'OC-QA-L002')):
    print('BLOCKED: se requieren OC-QA-W… y OC-QA-S… sin firmas (seed_po_modw.sql, seed_po_signd.sql) y OC-QA-N003/N004/N005/L002 (seed_po_signpa.sql).'); sys.exit(2)
P = lambda x, role: f"/api/v1/purchase-orders/{x['id']}/signatures/{role}"
IMG = {'preparer': png(seed=11), 'authorizer': png(seed=23)}
body = lambda role, x=None, **k: {f'{role}_id': (x or po)[f'{role}_id'], 'image': url(IMG[role]), 'consent': True, **k}
before = detail(po)['item']
check('la lista expone el preparador y el autorizador asignados (preparer_id / authorizer_id)', re.fullmatch(r'[0-9a-f-]{36}', po.get('preparer_id') or '') and re.fullmatch(r'[0-9a-f-]{36}', po.get('authorizer_id') or '')
      and po['preparer_id'] != po['authorizer_id'] and before.get('preparer_name') and before.get('authorizer_name'), {k: po.get(k) for k in ('preparer_id', 'authorizer_id')})

# 1 · Sesión, rol, CSRF e idempotencia, validación por campo (nada se guarda)
anon = S()
for role in ROLES:
    s, o = anon.call('POST', P(po, role), body(role)); check(f'{role}: sin sesión POST 401', s == 401 and err(o) == 'NOT_AUTHENTICATED', (s, o))
    s, o = anon.jget(P(po, role)); check(f'{role}: sin sesión GET 401', s == 401 and err(o) == 'NOT_AUTHENTICATED', (s, o))
    if NONADMIN:
        na = S(NONADMIN)
        s, o = na.call('POST', P(po, role), body(role)); check(f'{role}: sin rol Master Admin POST 403', s == 403 and err(o) == 'FORBIDDEN', (s, o))
        s, o = na.jget(P(po, role)); check(f'{role}: sin rol Master Admin GET 403', s == 403 and err(o) == 'FORBIDDEN', (s, o))
    s, o = adm.call('POST', P(po, role), body(role), csrf=False); check(f'{role}: sin X-SF-CSRF 403', s == 403 and err(o) == 'CSRF_INVALID', (s, o))
    s, o = adm.call('POST', P(po, role), body(role), key=None); check(f'{role}: sin Idempotency-Key 422', s == 422 and err(o) == 'IDEMPOTENCY_REQUIRED', (s, o))
    other = 'authorizer' if role == 'preparer' else 'preparer'
    bad = [('clave de otro rol (buyer_id)', {'buyer_id': po['buyer_id'], 'image': url(IMG[role]), 'consent': True}, 'form'),
           (f'clave {other}_id', {f'{other}_id': po[f'{other}_id'], 'image': url(IMG[role]), 'consent': True}, 'form'),
           ('sin persona', body(role, **{f'{role}_id': ''}), role), ('sin confirmación', body(role, consent=False), 'consent'),
           ('sin imagen', body(role, image=''), 'image'), ('PNG truncado', body(role, image=url(IMG[role][:-12])), 'image')]
    for name, b, field in bad:
        s, o = adm.call('POST', P(po, role), b); check(f'{role}: 422 {name} → campo «{field}»', s == 422 and err(o) == 'INVALID_SIGNATURE' and fld(o) == field, (s, err(o), fld(o)))
    s, o = adm.call('POST', f'/api/v1/purchase-orders/{ZERO}/signatures/{role}', body(role)); check(f'{role}: OC inexistente 404', s == 404 and err(o) == 'PO_NOT_FOUND', (s, o))

# 2 · Reglas del servidor
for role in ROLES:
    label, C = ROLES[role][0], role.upper()
    other = 'authorizer' if role == 'preparer' else 'preparer'
    s, o = adm.call('POST', P(po, role), body(role, **{f'{role}_id': po[f'{other}_id']})); check(f'{role}: persona distinta a la de la OC → 409 {C}_CHANGED', s == 409 and err(o) == f'{C}_CHANGED' and fld(o) == role, (s, o))
    n3 = named['OC-QA-N003'][0]
    s, o = adm.call('POST', P(n3, role), body(role)); check(f'{role}: OC sin {label} asignado → 409 {C}_REQUIRED', s == 409 and err(o) == f'{C}_REQUIRED', (s, o))
    n4 = named['OC-QA-N004'][0]
    s, o = adm.call('POST', P(n4, role), body(role, n4)); check(f'{role}: persona inactiva → 409 {C}_INACTIVE', s == 409 and err(o) == f'{C}_INACTIVE' and fld(o) == role, (s, o))
    l2 = named['OC-QA-L002'][0]; l2_before = detail(l2)['signatures']
    s, o = adm.call('POST', P(l2, role), body(role, l2)); check(f'{role}: firma importada «{"prepared" if role == "preparer" else "approver"}» → 409 SIGNATURE_EXISTS (no se reemplaza)', s == 409 and err(o) == 'SIGNATURE_EXISTS', (s, o))
    check(f'{role}: las firmas importadas se conservan iguales', detail(l2)['signatures'] == l2_before, detail(l2)['signatures'])
    s, o = adm.jget(P(l2, role)); check(f'{role}: GET de una firma importada (sin imagen de SupplyFlow) → 404', s == 404 and err(o) == 'SIGNATURE_NOT_FOUND', (s, o))
    cancelled = [x for x in named['OC-QA-0009'] if x.get('state_key') == 'cancelled']
    if cancelled:
        s, o = adm.call('POST', P(cancelled[0], role), body(role)); check(f'{role}: OC cancelada → 409 PO_CLOSED', s == 409 and err(o) == 'PO_CLOSED', (s, o))
    old = [x for x in named['OC-QA-0003'] if x.get('version_number') == 1]
    if old:
        s, o = adm.call('POST', P(old[0], role), body(role)); check(f'{role}: revisión no vigente → 409 NOT_CURRENT_VERSION', s == 409 and err(o) == 'NOT_CURRENT_VERSION', (s, o))
    s, o = adm.jget(P(po, role)); check(f'{role}: antes de registrar GET 404 SIGNATURE_NOT_FOUND', s == 404 and err(o) == 'SIGNATURE_NOT_FOUND', (s, o))
n5 = named['OC-QA-N005'][0]
s, o = adm.call('POST', P(n5, 'authorizer'), body('authorizer', n5)); check('authorizer: la misma persona preparó y autoriza → 409 SIGNER_NOT_INDEPENDENT (sin autoaprobación)', s == 409 and err(o) == 'SIGNER_NOT_INDEPENDENT', (s, o))
s, o = adm.call('POST', P(draft, 'authorizer'), body('authorizer', draft)); check('authorizer: OC en borrador aún no autorizada → 409 PO_NOT_AUTHORIZED (autorizar sigue bloqueado)', s == 409 and err(o) == 'PO_NOT_AUTHORIZED', (s, o))
check('nada se guardó con los rechazos', not detail(po).get('signatures') and not detail(draft).get('signatures') and not has(detail(n5), 'authorizer'), detail(po).get('signatures'))

# 3 · Registro, idempotencia y no reemplazo
me = adm.get('/api/v1/auth/me')['user']; out = {}
for role in ROLES:
    key = str(uuid.uuid4())
    s, out[role] = adm.call('POST', P(po, role), body(role), key=key); o = out[role]
    check(f'{role}: 201 firma «{ROLES[role][0]}» registrada a nombre de la persona asignada', s == 201 and o.get('role') == role and o.get('purchase_order_folio') == po['folio']
          and (o.get('signer') or {}).get('id') == po[f'{role}_id'] and o.get('captured_by') == me['name'] and o.get('replayed') is False, (s, o))
    check(f'{role}: huellas SHA-256 de la imagen y del contenido', o.get('signature_sha256') == hashlib.sha256(IMG[role]).hexdigest() and re.fullmatch(r'[0-9a-f]{64}', o.get('document_sha256') or ''), o)
    s, rep = adm.call('POST', P(po, role), body(role), key=key); check(f'{role}: misma clave → 200 replayed con la misma respuesta', s == 200 and rep.get('replayed') is True and rep.get('signed_at') == o.get('signed_at'), (s, rep))
    s, x = adm.call('POST', P(po, role), body(role, image=url(png(seed=3))), key=key); check(f'{role}: misma clave con otra imagen → 409 IDEMPOTENCY_CONFLICT', s == 409 and err(x) == 'IDEMPOTENCY_CONFLICT', (s, x))
    s, x = adm.call('POST', P(po, role), body(role, image=url(png(seed=5)))); check(f'{role}: segunda firma con otra clave → 409 SIGNATURE_EXISTS', s == 409 and err(x) == 'SIGNATURE_EXISTS', (s, x))
check('el mismo documento (contenido) respalda ambas firmas', out['preparer'].get('document_sha256') == out['authorizer'].get('document_sha256'), out)
s, o = adm.call('POST', P(draft, 'preparer'), body('preparer', draft)); check('preparer: OC en borrador (aún no autorizada) acepta «Preparó» → 201', s == 201 and o.get('role') == 'preparer' and o.get('purchase_order_folio') == draft['folio'], (s, o))
s, o = adm.call('POST', P(draft, 'authorizer'), body('authorizer', draft)); check('authorizer: tras «Preparó», la OC en borrador sigue sin aceptar «Autorizó»', s == 409 and err(o) == 'PO_NOT_AUTHORIZED', (s, o))

# 4 · La OC no cambia; detalle, imágenes privadas e historial
d = detail(po)
keep = ['folio', 'version_number', 'total_amount', 'currency', 'state_key', 'approval_status', 'operational_status', 'legacy_status', 'authorized_at', 'buyer_id', 'preparer_name', 'authorizer_name']
check('la OC no se modificó (versión, monto, estatus, autorización, personas)', all(before.get(k) == d['item'].get(k) for k in keep), {k: (before.get(k), d['item'].get(k)) for k in keep})
dd = detail(draft)['item']
check('la OC en borrador sigue en borrador y pendiente (la firma no autoriza)', dd.get('state_key') == 'draft' and dd.get('approval_status') == 'pending', {k: dd.get(k) for k in ('state_key', 'approval_status')})
names = {'preparer': before.get('preparer_name'), 'authorizer': before.get('authorizer_name')}
for role in ROLES:
    sg = [x for x in d.get('signatures', []) if x.get('role') == role]
    check(f'{role}: detalle con una firma de SupplyFlow (imagen, firmante, quién capturó, integridad)', len(sg) == 1 and sg[0].get('sf_image') is True and sg[0].get('signer') == names[role]
          and sg[0].get('captured_by') == me['name'] and sg[0].get('integrity') == 'verified', sg)
    s, im = adm.jget(P(po, role))
    raw = base64.b64decode((im.get('image') or ',').split(',', 1)[1] or b'') if s == 200 else b''
    check(f'{role}: GET devuelve la imagen privada idéntica (SHA-256), firmante y content_matches=true', s == 200 and im.get('role') == role and hashlib.sha256(raw).hexdigest() == out[role]['signature_sha256']
          and im.get('signer') == names[role] and im.get('captured_by') == me['name'] and im.get('content_matches') is True, (s, {k: v for k, v in im.items() if k != 'image'}))
s, o = adm.jget(P(po, 'buyer')); check('la firma «Compró» no se crea con Preparó/Autorizó (GET buyer 404)', s == 404 and err(o) == 'SIGNATURE_NOT_FOUND', (s, o))
s, o = adm.jget(P(po, 'preparer') + '?x=1'); check('GET con parámetros desconocidos → 422', s == 422 and err(o) == 'INVALID_FILTER', (s, o))
hist = [h for h in adm.get('/api/v1/purchase-orders/tasks').get('history', []) if h.get('purchase_order_id') == po['id']]
for role in ROLES:
    ev = [h for h in hist if h.get('action_code') == f'po.signature.{role}.recorded']
    check(f'{role}: historial con «po.signature.{role}.recorded», firmante y capturista', ev and names[role] in (ev[0].get('comment_text') or '') and me['name'] in ev[0]['comment_text'], ev[:1])

# 5 · Sin rutas para borrar o reemplazar
for method in ('DELETE', 'PUT', 'PATCH'):
    for role in ROLES:
        s, o = adm.call(method, P(po, role), body(role)); check(f'sin ruta {method} …/signatures/{role}', s in (404, 405), (s, o))

w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else str(d)[:400]}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nFirmas «Preparó» y «Autorizó» de OC (HTTP): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
