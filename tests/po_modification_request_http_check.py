#!/usr/bin/env python3
"""Órdenes de Compra · contrato HTTP de «Solicitud de modificación de Orden de Compra» (cuenta supplyflow_powrite_local, 7 dic 2026):
GET /purchase-orders/write-status y POST /purchase-orders/{id}/modification-requests.
ESCRIBE en la base: úsese SOLO contra la base sintética/desechable (crea solicitudes pendientes sintéticas que no se pueden
eliminar y que bloquean otra solicitud en la misma OC). Exige SF_SYNTHETIC_WRITES=1 y dos OC sintéticas autorizadas y vigentes
sin solicitud abierta cuyo folio empiece con SF_PO_PREFIX (por omisión «OC-QA-W»; en el sandbox se crean con seed_po_modw.sql),
la OC en borrador OC-QA-D001, la cancelada OC-QA-0009 y la serie OC-QA-0003 (Rev. 1 sustituida y Rev. 2 con MOD-QA-0001 pendiente).
Verifica 401/403/CSRF/415/422 por campo, 404, reglas del servidor (versión vigente, cancelada/sustituida, no autorizada,
solicitud abierta, autorizador activo con acceso y distinto de quien solicita), idempotencia (misma clave → misma respuesta;
otra carga → 409), folio MOD-AÑO-0000 consecutivo, etiquetas de los catálogos del original, que la OC NO cambia, y que la
solicitud se lee en la matriz (mod_pending), en el detalle, en «Revisión y autorización» (todas las solicitudes, historial
y tareas/notificación de quien autoriza) y que no existen rutas para aprobar, rechazar ni eliminar solicitudes.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/po_modification_request_http_check.py
"""
import http.cookiejar, json, os, re, sys, urllib.error, urllib.parse, urllib.request, uuid
from datetime import datetime
from zoneinfo import ZoneInfo
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
APPROVER = os.environ.get('SF_APPROVER_USER', 'qa.admin.b@supplyflow.invalid'); PASSWORD = os.environ.get('SF_QA_PASSWORD', '')
NONADMIN = os.environ.get('SF_NONADMIN_USER', ''); PREFIX = os.environ.get('SF_PO_PREFIX', 'OC-QA-W')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
ZERO = '00000000-0000-4000-8000-000000000000'; YEAR = datetime.now(ZoneInfo('America/Mexico_City')).strftime('%Y')

class S:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())); self.csrf = ''
        if email:
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
            self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
    def get(self, p): return json.loads(self.op.open(API + p).read())
    def status(self, p, method='GET'):
        try: return self.op.open(urllib.request.Request(API + p, method=method)).status
        except urllib.error.HTTPError as e: return e.code
    def call(self, method, path, body=None, key='new', csrf=True, ctype='application/json'):
        h = {'Content-Type': ctype}
        if csrf and self.csrf: h['X-SF-CSRF'] = self.csrf
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        try:
            r = self.op.open(urllib.request.Request(API + path, data, h, method=method)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'{}')

err = lambda o: (o.get('error') or {}).get('code'); fld = lambda o: (o.get('error') or {}).get('field')
adm = S(USER)
st = adm.get('/api/v1/purchase-orders/write-status')
check('write-status: cuenta powrite habilitada con 14 permisos (sin secretos)', st.get('code') == 'OK' and st.get('expected_grants') == 14 and st.get('missing_grants') == [] and st.get('enabled') is True, st)
if st.get('code') != 'OK':
    print(json.dumps(st)); print('BLOCKED: la cuenta powrite no está habilitada en esta API'); sys.exit(2)
check('write-status no expone secretos ni usuarios SQL', not re.search(r'password|secret|supplyflow_\w+_local', json.dumps(st), re.I), st)

def find(folio, scope='current'):
    q = urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': folio, 'scope': scope})
    return [x for x in adm.get(f'/api/v1/purchase-orders?{q}')['items'] if x['folio'] == folio]
pool = [x for x in adm.get('/api/v1/purchase-orders?' + urllib.parse.urlencode({'page': 1, 'page_size': 50, 'q': PREFIX, 'scope': 'current'}))['items']
        if x['folio'].startswith(PREFIX) and not x.get('mod_pending') and not x.get('mod_approved') and x.get('state_key') not in ('cancelled', 'superseded')]
if len(pool) < 2:
    print(f'BLOCKED: se requieren 2 OC sintéticas autorizadas «{PREFIX}…» sin solicitud abierta (sandbox: seed_po_modw.sql).'); sys.exit(2)
po, po2 = sorted(pool, key=lambda x: x['folio'])[:2]
users = []
for p in range(1, 50):
    r = adm.get(f'/api/v1/users?page={p}'); users += r['items']
    if len(users) >= r['total'] or not r['items']: break
me = adm.get('/api/v1/auth/me')['user']; by = {u['email']: u for u in users}
apr = by[APPROVER]; inactive = next((u for u in users if u['status'] != 'active'), None); disabled = next((u for u in users if u['status'] == 'active' and not u['access_enabled']), None)
P = lambda x: f"/api/v1/purchase-orders/{x['id']}/modification-requests"
body = lambda **k: {'type': 'price', 'urgency': 'critica', 'approver_id': apr['id'], 'reference': 'Correo del proveedor (prueba HTTP sintética)', 'impact': 'increase',
                    'reason': 'El proveedor actualizó el precio unitario (prueba HTTP sintética)', **k}
before = adm.get(f"/api/v1/purchase-orders/{po['id']}")['item']

# 1 · Sesión, rol, CSRF, formato e idempotencia (nada se guarda)
anon = S()
check('sin sesión: write-status 401', anon.status('/api/v1/purchase-orders/write-status') == 401)
s, o = anon.call('POST', P(po), body()); check('sin sesión: POST 401 NOT_AUTHENTICATED', s == 401 and err(o) == 'NOT_AUTHENTICATED', (s, o))
if NONADMIN:
    na = S(NONADMIN); s, o = na.call('POST', P(po), body())
    check('sin rol Master Admin: POST 403 FORBIDDEN', s == 403 and err(o) == 'FORBIDDEN', (s, o))
    check('sin rol Master Admin: write-status 403', na.status('/api/v1/purchase-orders/write-status') == 403)
s, o = adm.call('POST', P(po), body(), csrf=False); check('sin X-SF-CSRF: 403 CSRF_INVALID', s == 403 and err(o) == 'CSRF_INVALID', (s, o))
s, o = adm.call('POST', P(po), b'type=price', ctype='application/x-www-form-urlencoded'); check('sin JSON: 415 JSON_REQUIRED', s == 415 and err(o) == 'JSON_REQUIRED', (s, o))
s, o = adm.call('POST', P(po), body(), key=None); check('sin Idempotency-Key: 422 IDEMPOTENCY_REQUIRED', s == 422 and err(o) == 'IDEMPOTENCY_REQUIRED', (s, o))
for name, b, field in [('tipo fuera del catálogo', body(type='Cambio de precio'), 'type'), ('urgencia «Urgente» (no es del original)', body(urgency='urgente'), 'urgency'),
                       ('impacto fuera del catálogo', body(impact='review'), 'impact'), ('autorizador vacío', body(approver_id=''), 'approver'),
                       ('motivo corto', body(reason='corto'), 'reason'), ('motivo > 1000', body(reason='x' * 1001), 'reason'),
                       ('referencia > 255', body(reference='r' * 256), 'reference'), ('campo no admitido', body(status='approved'), 'form'),
                       ('motivo con caracteres de control', body(reason='Motivo con control \x07 sintético'), 'reason')]:
    s, o = adm.call('POST', P(po), b); check(f'422 por campo: {name} → {field}', s == 422 and err(o) == 'INVALID_MODIFICATION_REQUEST' and fld(o) == field, (s, o))
s, o = adm.call('POST', P(po), [1, 2]); check('cuerpo que no es objeto: 422', s == 422 and fld(o) == 'form', (s, o))
s, o = adm.call('POST', f'/api/v1/purchase-orders/{ZERO}/modification-requests', body()); check('OC inexistente: 404 PO_NOT_FOUND', s == 404 and err(o) == 'PO_NOT_FOUND', (s, o))
s, o = adm.call('POST', '/api/v1/purchase-orders/no-es-uuid/modification-requests', body()); check('identificador inválido: 404', s == 404 and err(o) == 'PO_NOT_FOUND', (s, o))

# 2 · Reglas del servidor (nada se guarda)
d001 = find('OC-QA-D001'); c009 = find('OC-QA-0009'); s3 = sorted(find('OC-QA-0003', 'all'), key=lambda x: x['version_number'])
if d001:
    s, o = adm.call('POST', P(d001[0]), body()); check('OC en borrador: 409 PO_NOT_AUTHORIZED («usa EDITAR»)', s == 409 and err(o) == 'PO_NOT_AUTHORIZED' and 'EDITAR' in o['error']['message'], (s, o))
if c009:
    s, o = adm.call('POST', P(c009[0]), body()); check('OC cancelada: 409 PO_CLOSED', s == 409 and err(o) == 'PO_CLOSED', (s, o))
if len(s3) == 2:
    s, o = adm.call('POST', P(s3[0]), body()); check('Rev. sustituida: 409 NOT_CURRENT_VERSION', s == 409 and err(o) == 'NOT_CURRENT_VERSION', (s, o))
    s, o = adm.call('POST', P(s3[1]), body()); check('solicitud pendiente en la serie: 409 REQUEST_EXISTS (MOD-QA-0001)', s == 409 and err(o) == 'REQUEST_EXISTS' and 'MOD-QA-0001' in o['error']['message'], (s, o))
check('datos de reglas presentes (borrador, cancelada y serie con 2 revisiones)', d001 and c009 and len(s3) == 2, (len(d001), len(c009), len(s3)))
s, o = adm.call('POST', P(po), body(approver_id=me['public_id'])); check('autoaprobación: 422 SELF_APPROVAL', s == 422 and err(o) == 'SELF_APPROVAL' and fld(o) == 'approver', (s, o))
s, o = adm.call('POST', P(po), body(approver_id=ZERO)); check('autorizador inexistente: 422 APPROVER_INVALID', s == 422 and err(o) == 'APPROVER_INVALID', (s, o))
if inactive:
    s, o = adm.call('POST', P(po), body(approver_id=inactive['id'])); check('autorizador inactivo: 422 APPROVER_INVALID', s == 422 and err(o) == 'APPROVER_INVALID', (s, o))
if disabled:
    s, o = adm.call('POST', P(po), body(approver_id=disabled['id'])); check('autorizador con acceso deshabilitado: 422 APPROVER_INVALID', s == 422 and err(o) == 'APPROVER_INVALID', (s, o))
check('la OC sigue sin solicitud tras los rechazos', not find(po['folio'])[0].get('mod_pending'))

# 3 · Guardado real, idempotencia y folio
key = str(uuid.uuid4()); s, out = adm.call('POST', P(po), body(), key=key)
check('201: solicitud pendiente guardada', s == 201 and out.get('status') == 'pending' and out.get('replayed') is False, (s, out))
check(f'folio MOD-{YEAR}-0000 (año de negocio)', re.fullmatch(rf'MOD-{YEAR}-\d{{4}}', out.get('folio', '')), out.get('folio'))
check('etiquetas del original guardadas: Precio · Crítica · Aumento de monto', (out.get('change_type'), out.get('urgency'), out.get('impact')) == ('Precio', 'Crítica', 'Aumento de monto'), out)
check('autorizador y OC en la respuesta', out.get('approver', {}).get('id') == apr['id'] and out.get('purchase_order_folio') == po['folio'] and out.get('approver_can_sign_in') is True, out)
s, again = adm.call('POST', P(po), body(), key=key); check('misma clave y contenido: 200 replayed con el mismo folio', s == 200 and again.get('replayed') is True and again.get('folio') == out.get('folio'), (s, again))
s, o = adm.call('POST', P(po), body(reason='Otro motivo distinto con la misma clave (sintético)'), key=key); check('misma clave, otro contenido: 409 IDEMPOTENCY_CONFLICT', s == 409 and err(o) == 'IDEMPOTENCY_CONFLICT', (s, o))
s, o = adm.call('POST', P(po), body()); check('otra solicitud sobre la misma OC: 409 REQUEST_EXISTS con el folio nuevo', s == 409 and err(o) == 'REQUEST_EXISTS' and out.get('folio', '?') in o['error']['message'], (s, o))
s, out2 = adm.call('POST', P(po2), body(type='date', urgency='normal', impact='schedule', reference=''))
n1 = int(out.get('folio', 'X-0-0').rsplit('-', 1)[1]); n2 = int((out2.get('folio') or 'X-0-0').rsplit('-', 1)[1])
check('segunda OC: folio consecutivo, referencia vacía permitida', s == 201 and n2 == n1 + 1 and out2.get('change_type') == 'Fecha de entrega' and out2.get('impact') == 'Cambio de plazo', (s, out2))

# 4 · La OC no cambia y la solicitud se lee en las vistas existentes
after = adm.get(f"/api/v1/purchase-orders/{po['id']}")
keep = ['folio', 'version_number', 'total_amount', 'currency', 'state_key', 'approval_status', 'operational_status', 'legacy_status']
check('la OC no se modificó (folio, versión, monto, estatus)', all(before.get(k) == after['item'].get(k) for k in keep), {k: (before.get(k), after['item'].get(k)) for k in keep})
check('matriz: mod_pending muestra el folio', find(po['folio'])[0].get('mod_pending') == out['folio'])
mr = next((m for m in after.get('modification_requests', []) if m.get('folio') == out['folio']), None)
check('detalle de la OC: solicitud con tipo, urgencia, motivo y estatus', mr and mr.get('change_type') == 'Precio' and mr.get('urgency') == 'Crítica' and mr.get('status') == 'pending' and 'precio unitario' in (mr.get('reason') or ''), mr)
t = adm.get('/api/v1/purchase-orders/tasks')
am = next((m for m in t.get('all_modification_requests', []) if m.get('folio') == out['folio']), None)
check('Revisión y autorización: todas las solicitudes (solicita, autoriza, referencia, impacto)', am and am.get('approver') == apr['name'] and am.get('requested_by') == me['name']
      and am.get('reference_text') == 'Correo del proveedor (prueba HTTP sintética)' and am.get('impact_text') == 'Aumento de monto' and am.get('requested_by_me') in (1, True, '1'), am)
hist = [h for h in t.get('history', []) if h.get('purchase_order_id') == po['id'] and h.get('action_code') == 'po.modification.requested']
check('historial de la OC: evento «po.modification.requested» con folio, tipo y autorizador', hist and out['folio'] in (hist[0].get('comment_text') or '') and apr['name'] in hist[0]['comment_text'], hist[:1])
ap = S(APPROVER); ta = ap.get('/api/v1/purchase-orders/tasks')
check('quien autoriza: la solicitud aparece en sus tareas', any(m.get('folio') == out['folio'] for m in ta.get('modification_requests', [])), [m.get('folio') for m in ta.get('modification_requests', [])][:5])
check('quien autoriza: notificación sin leer de la OC', int(ta.get('notifications_unread') or 0) >= 1, ta.get('notifications_unread'))
nt = ap.get('/api/v1/notifications?page=1')
check('campana de quien autoriza: «Solicitud de modificación …»', any(out['folio'] in (n.get('title') or '') and po['folio'] in (n.get('title') or '') for n in nt.get('items', [])), [n.get('title') for n in nt.get('items', [])][:3])

# 5 · Sin rutas de decisión, edición ni borrado (bloqueadas)
for method, path in [('POST', P(po) + '/' + out['id'] + '/approve'), ('POST', P(po) + '/' + out['id'] + '/reject'), ('DELETE', P(po) + '/' + out['id']),
                     ('PUT', P(po) + '/' + out['id']), ('DELETE', f"/api/v1/purchase-orders/{po['id']}")]:
    s, o = adm.call(method, path, {}); check(f'sin ruta {method} {path.split("/api/v1")[1][:60]}…', s in (404, 405), (s, o))

w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else str(d)[:400]}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nSolicitud de modificación de OC (HTTP): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
