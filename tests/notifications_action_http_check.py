#!/usr/bin/env python3
"""Campana en tiempo real (17 dic 2026, «Solo a quien la hizo») · prueba HTTP + SQL del filtro ActionNotice y del pulso.
Al terminar bien una petición (aquí: requisición nueva y su edición, Registro RF1), el servidor guarda una notificación PROPIA
(action.requisition) ligada al documento y responde X-SF-Notification; la repetición (replayed) y las peticiones rechazadas no notifican;
otra persona no la ve; GET /api/v1/notifications/pulse cambia al instante. Formularios (17 dic 2026): categoría (alta y eliminación),
cliente (alta, clave del portal sin exponerla y eliminación sin historial) y cambio de contraseña (la persona se identifica al inicio).
Sin repetición (17 dic 2026): el alta y las ediciones seguidas de un mismo registro son UNA notificación por sesión de captura (pausas
< 10 min), aunque se lea o se guarden otros registros en medio; vencida la sesión (se simula con SQL en la base sintética), la
siguiente edición notifica «actualizado». Un guardado sin cambios (Configuración, saved = false) no notifica.
Solo registrar, actualizar y eliminar (21 dic 2026, «Dejan de notificar»): el tipo es action.<área>.<create|update|delete> con su
etiqueta (Registro / Actualización / Eliminación); la clave del portal y el cambio de contraseña ya NO notifican
(X-SF-Notification-Status: skipped) y las notificaciones antiguas de esas acciones se ocultan sin borrarse.
SOLO sobre la base SINTÉTICA: exige SF_SYNTHETIC_WRITES=1, SF_ROOT_SQL_CMD y usuarios QA (@supplyflow.invalid). Crea una requisición
sintética propia. Opcional: SF_API_NO_NOTIFY = otra API local SIN la cuenta notifywrite (la petición debe responder igual, sin
notificación y con X-SF-Notification-Status: unavailable).
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=<clave> SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD=<cmd> [SF_API_NO_NOTIFY=...]
     python3 tests/notifications_action_http_check.py
"""
import http.cookiejar, json, os, re, subprocess, sys, urllib.error, urllib.request, uuid
from datetime import date

API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
OTHER = os.environ.get('SF_NONADMIN_USER', 'qa.buyer@supplyflow.invalid'); PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
NO_NOTIFY = os.environ.get('SF_API_NO_NOTIFY', '').rstrip('/')
LOCAL = r'^http://(127\.0\.0\.1|localhost)(:\d+)?$'
if (not re.match(LOCAL, API) or (NO_NOTIFY and not re.match(LOCAL, NO_NOTIFY)) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1' or not ROOT_SQL
        or not USER.endswith('@supplyflow.invalid') or not OTHER.endswith('@supplyflow.invalid')):
    print('BLOCKED: solo API local con SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1, SF_ROOT_SQL_CMD y usuarios QA (base sintética).'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = uuid.uuid4().hex[:6]


def sql(text):
    out = subprocess.run(ROOT_SQL, shell=True, input=text, capture_output=True, text=True, timeout=60)
    if out.returncode:
        raise RuntimeError('SF_ROOT_SQL_CMD falló (sin mostrar credenciales).')
    return [l.split('\t') for l in out.stdout.strip().splitlines()[1:] if l.strip()]


class Session:
    def __init__(self, base, email=None):
        self.base = base
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.tok = ''
        if email:
            self.tok = self.get('/api/v1/auth/csrf')[1]['csrf_token']
            self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)
            self.tok = self.get('/api/v1/auth/csrf')[1]['csrf_token']

    def get(self, path):
        try:
            r = self.op.open(self.base + path); return r.status, json.loads(r.read() or b'{}'), dict(r.headers)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'{}'), dict(e.headers)

    def call(self, method, path, body=None, key='new', ifm=None):
        h = {'Content-Type': 'application/json'}
        if self.tok: h['X-SF-CSRF'] = self.tok
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        if ifm is not None: h['If-Match'] = f'"{ifm}"'
        data = None if body is None else json.dumps(body).encode()
        try:
            r = self.op.open(urllib.request.Request(self.base + path, data, h, method=method)); return r.status, json.loads(r.read() or b'{}'), dict(r.headers)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'{}'), dict(e.headers)


def requisition_body(op, run):
    cat = op.get('/api/v1/recovery/catalogs')[1]
    client = next(c for c in cat['clients'] if c['status'] == 'active' and c.get('code'))
    cats = [c['name'] for c in cat['categories'] if c['active']]
    folio = op.get(f"/api/v1/recovery/folio?client_id={client['id']}&date={date.today().isoformat()}&mode=formal")[1]['folio']
    return {'folio': folio, 'client_id': client['id'], 'request_date': date.today().isoformat(), 'need_date': f'{date.today().year + 1}-03-01', 'project': f'PRY-CAMPANA-{run}',
            'contract': 'CTO-QA', 'client_reference': f'CAMPANA-{run}', 'priority': 'normal', 'delivery_place': 'Almacén sintético', 'requester_name': 'Solicitante QA',
            'requester_email': 'qa@cliente.invalid', 'budget': '', 'currency': 'MXN', 'description': f'Requisición sintética campana en tiempo real {run}', 'notes': None,
            'source': {'type': 'Requisición formal del cliente', 'date': date.today().isoformat(), 'reference': None, 'notes': None, 'requirement': 'formal', 'due_date': None, 'owner': None},
            'items': [{'id': None, 'description': f'Guantes sintéticos {run}', 'quantity': '10', 'unit': 'par', 'category': cats[0]},
                      {'id': None, 'description': f'Casco sintético {run}', 'quantity': '2', 'unit': 'pza', 'category': cats[-1]}], 'document': None}


hdr = lambda h, name: next((v for k, v in h.items() if k.lower() == name.lower()), None)


def latest_for(sess, nid):
    _, l, _ = sess.get('/api/v1/notifications?page=1&page_size=10')
    return next((x for x in l['items'] if x['id'] == nid), None)

anon = Session(API)
st, body, _ = anon.get('/api/v1/notifications/pulse')
check('pulso sin sesión: 401', st == 401 and body.get('error', {}).get('code') == 'NOT_AUTHENTICATED', st)

a = Session(API, USER); b = Session(API, OTHER)
st, ws, _ = a.get('/api/v1/notifications/write-status')
check('write-status: guardado activo, 16 áreas, 63 peticiones, solo eventos, una por guardado (sin agrupación) y pulso de 3 s', st == 200 and ws.get('enabled')
      and len(ws.get('actions', {}).get('areas', [])) == 16 and ws.get('actions', {}).get('endpoints') == 63 and ws.get('shows') == 'events'
      and ws.get('actions', {}).get('per') == 'save' and 'coalesce' not in ws.get('actions', {}) and ws.get('pulse_seconds') == 3, json.dumps(ws.get('actions'), ensure_ascii=False))
check('write-status: solo registrar, actualizar y eliminar (16 acciones de flujo no notifican)', ws.get('actions', {}).get('kinds') == ['create', 'update', 'delete']
      and ws.get('actions', {}).get('silent') == 16, json.dumps(ws.get('actions'), ensure_ascii=False))
me = sql(f"SELECT id FROM supplyflow_dev.users WHERE normalized_login_email='{USER}';")[0][0]

st, body, _ = a.get('/api/v1/notifications/pulse?x=1')
check('pulso con parámetros: 422', st == 422, st)
st, p0, _ = a.get('/api/v1/notifications/pulse'); _, q0, _ = b.get('/api/v1/notifications/pulse')
check('pulso: total, no leídas y la más reciente', st == 200 and {'total', 'unread'} <= set(p0.get('summary', {})) and 'latest' in p0, json.dumps(p0))

# 1) Requisición nueva → notificación propia ligada al documento, al instante.
body = requisition_body(a, RUN); key = str(uuid.uuid4())
st, req, h = a.call('POST', '/api/v1/recovery/requisitions', body, key=key)
nid = hdr(h, 'X-SF-Notification')
check('requisición nueva: 201 y cabecera X-SF-Notification', st == 201 and nid and hdr(h, 'X-SF-Notification-Status') == 'saved', f'{st} {hdr(h, "X-SF-Notification-Status")}')
_, p1, _ = a.get('/api/v1/notifications/pulse')
check('pulso cambia al instante (+1 total y +1 sin leer)', p1['summary']['total'] == p0['summary']['total'] + 1 and p1['summary']['unread'] == p0['summary']['unread'] + 1
      and p1['latest'] != p0['latest'], json.dumps(p1))
_, lst, _ = a.get('/api/v1/notifications?page=1&page_size=5')
n = next((x for x in lst['items'] if x['id'] == nid), None)
check('la notificación es la más reciente de la lista', lst['items'] and lst['items'][0]['id'] == nid)
check('tipo action.requisition.create («Registro»), título con el folio y mensaje', n and n['type'] == 'action.requisition.create' and n.get('kind') == 'create' and n['title'] == f"Requisición {req['folio']} registrada"
      and 'con 2 partidas' in (n['message'] or '') and not n['is_read'], json.dumps(n, ensure_ascii=False))
check('ligada a la requisición (abre su módulo)', n and n['entity'] and n['entity']['kind'] == 'requisition' and n['entity']['id'] == req['id'] and n['entity']['folio'] == req['folio'],
      json.dumps(n and n['entity']))
row = sql(f"SELECT n.recipient_user_id=n.sender_user_id, u.normalized_login_email, n.notification_type FROM supplyflow_dev.notifications n JOIN supplyflow_dev.users u ON u.id=n.recipient_user_id WHERE n.public_id='{nid}';")
check('MariaDB: destinatario = remitente = quien hizo la petición', row and row[0][0] == '1' and row[0][1] == USER and row[0][2] == 'action.requisition.create', row)

# 2) Repetición y rechazo no notifican.
st, rep, h = a.call('POST', '/api/v1/recovery/requisitions', body, key=key)
_, p2, _ = a.get('/api/v1/notifications/pulse')
check('reintento con la misma clave: 200 replayed, sin otra notificación', st == 200 and rep.get('replayed') is True and not hdr(h, 'X-SF-Notification')
      and p2['summary']['total'] == p1['summary']['total'], f"{st} {p2['summary']}")
bad = dict(requisition_body(a, RUN + 'x')); bad['items'] = []
st, err, h = a.call('POST', '/api/v1/recovery/requisitions', bad)
_, p3, _ = a.get('/api/v1/notifications/pulse')
check('petición rechazada (4xx): sin notificación', 400 <= st < 500 and not hdr(h, 'X-SF-Notification') and p3['summary']['total'] == p1['summary']['total'], f'{st} {err.get("error", {}).get("code")}')
st, _, h = a.call('POST', '/api/v1/recovery/requisitions', body, key=None)
check('sin Idempotency-Key (422): sin notificación', st == 422 and not hdr(h, 'X-SF-Notification'), st)

# 3) Una por guardado: la edición inmediata del mismo registro es otra notificación («actualizada», ligada, sin versión).
edit = dict(body); edit['description'] = f'Requisición sintética campana editada {RUN}'
st, upd, h = a.call('PUT', f"/api/v1/recovery/requisitions/{req['id']}", edit, ifm=req['version'])
nid2 = hdr(h, 'X-SF-Notification')
n2 = latest_for(a, nid2) if nid2 else None
_, p2b, _ = a.get('/api/v1/notifications/pulse')
rows = sql(f"SELECT COUNT(*) FROM supplyflow_dev.notifications WHERE recipient_user_id={me} AND title LIKE 'Requisición {req['folio']} %';")[0][0]
check('alta + edición seguida: dos notificaciones (la edición notifica «actualizada», ligada a la requisición)', st == 200 and hdr(h, 'X-SF-Notification-Status') == 'saved'
      and nid2 and nid2 != nid and rows == '2' and p2b['summary']['total'] == p1['summary']['total'] + 1 and p2b['summary']['unread'] == p1['summary']['unread'] + 1
      and n2 and n2['type'] == 'action.requisition.update' and n2.get('kind') == 'update' and n2['title'] == f"Requisición {req['folio']} actualizada" and n2['message'] == f"Guardaste cambios en la requisición {req['folio']}."
      and n2['entity'] and n2['entity']['id'] == req['id'], f"{st} {hdr(h, 'X-SF-Notification-Status')} filas={rows} {p2b['summary']} {json.dumps(n2, ensure_ascii=False)}")

# 4) Solo a quien la hizo.
_, q1, _ = b.get('/api/v1/notifications/pulse'); _, lb, _ = b.get('/api/v1/notifications?page=1&page_size=50')
check('otra persona: su pulso y su lista no cambian', q1['summary'] == q0['summary'] and q1['latest'] == q0['latest'] and all(x['id'] not in (nid, nid2) for x in lb['items']), json.dumps(q1))
cnt = sql(f"SELECT COUNT(*) FROM supplyflow_dev.notifications WHERE public_id IN ('{nid}','{nid2}') AND recipient_user_id<>sender_user_id;")
check('MariaDB: ninguna notificación de petición para otra persona', cnt and cnt[0][0] == '0', cnt)

# 5) Marcar leídas las de la petición (misma cuenta notifywrite). Otra edición después vuelve a notificar.
st, mr, _ = a.call('POST', '/api/v1/notifications/read', {'ids': [nid, nid2]}, key=None)
_, p4, _ = a.get('/api/v1/notifications/pulse')
check('marcar leídas las notificaciones de la petición', st == 200 and mr.get('updated') == 2 and p4['summary']['unread'] == p1['summary']['unread'] - 1, json.dumps(mr.get('summary')))
edit2 = dict(edit); edit2['description'] = f'Requisición sintética campana editada otra vez {RUN}'
st, upd2, h = a.call('PUT', f"/api/v1/recovery/requisitions/{req['id']}", edit2, ifm=upd['version'])
n3 = latest_for(a, hdr(h, 'X-SF-Notification')) if hdr(h, 'X-SF-Notification') else None
_, p5, _ = a.get('/api/v1/notifications/pulse')
check('cada «Guardar» con cambios notifica: otra edición es otra notificación sin leer', st == 200 and hdr(h, 'X-SF-Notification-Status') == 'saved'
      and n3 and n3['id'] not in (nid, nid2) and n3['title'] == f"Requisición {req['folio']} actualizada" and not n3['is_read']
      and p5['summary']['unread'] == p4['summary']['unread'] + 1, f"{st} {hdr(h, 'X-SF-Notification-Status')} {p5['summary']} {json.dumps(n3, ensure_ascii=False)}")

# 6) Sin la cuenta notifywrite la petición responde igual (opcional, otra API local).
if NO_NOTIFY:
    c = Session(NO_NOTIFY, USER)
    _, before, _ = c.get('/api/v1/notifications/pulse')
    st, req3, h = c.call('POST', '/api/v1/recovery/requisitions', requisition_body(c, RUN + 'n'))
    _, after, _ = c.get('/api/v1/notifications/pulse')
    check('sin cuenta notifywrite: la petición se guarda (201) sin notificación', st == 201 and not hdr(h, 'X-SF-Notification') and hdr(h, 'X-SF-Notification-Status') == 'unavailable'
          and after['summary']['total'] == before['summary']['total'], f"{st} {hdr(h, 'X-SF-Notification-Status')}")

# 7) Formularios de los demás módulos («al guardar o dar de alta en cada formulario», 17 dic 2026).

st, cat, h = a.call('POST', '/api/v1/catalogs/categories', {'name': f'Campana sintética {RUN}', 'description': 'Categoría sintética de la campana', 'status': 'active'})
nc = latest_for(a, hdr(h, 'X-SF-Notification'))
check('categoría nueva: notificación «Categoría … registrada» (sin documento ligado)', st == 201 and nc and nc['type'] == 'action.category.create'
      and nc['title'] == f"Categoría {cat['code']} registrada" and nc['entity'] is None, json.dumps(nc, ensure_ascii=False))
if st == 201:
    st, _, h = a.call('DELETE', f"/api/v1/catalogs/categories/{cat['code']}", None, ifm=cat['version'])
    nd = latest_for(a, hdr(h, 'X-SF-Notification'))
    check('categoría eliminada: notificación propia de tipo «Eliminación»', st == 200 and nd and nd['type'] == 'action.category.delete' and nd.get('kind') == 'delete'
          and nd['title'] == f"Categoría {cat['code']} eliminada", json.dumps(nd, ensure_ascii=False))

code = f'QA-CAMP-{RUN}'.upper()
cbody = {'code': code, 'name': f'Cliente Campana Sintético {RUN}', 'brand_name': 'Campana QA', 'tax_id': 'XAXX010101000', 'project': 'PRY-CAMPANA', 'contract_reference': 'CTO-CAMPANA',
         'phone': '', 'contacts': ['Contacto Campana QA'], 'emails': ['campana@qa.invalid'], 'status': 'active', 'address': '', 'terms': '', 'notes': 'Cliente sintético de la campana', 'repeat_policy': {}}
st, cl, h = a.call('POST', '/api/v1/catalogs/clients', cbody)
ncl = latest_for(a, hdr(h, 'X-SF-Notification'))
check('cliente nuevo: «Cliente … registrado» con número y razón social, sin ligarse al registro', st == 201 and ncl and ncl['type'] == 'action.client.create'
      and ncl['title'] == f'Cliente {code} registrado' and ncl['message'] == f"Registraste el cliente {code} · {cbody['name']}." and ncl['entity'] is None,
      json.dumps(ncl, ensure_ascii=False))
if st == 201:
    st, pk, h = a.call('POST', f"/api/v1/catalogs/clients/{cl['id']}/portal/key", {})
    secret = pk.get('key') or ''
    leak = sql(f"SELECT COUNT(*) FROM supplyflow_dev.notifications WHERE title LIKE '%{secret}%' OR message LIKE '%{secret}%';") if secret else [['?']]
    pk_rows = sql(f"SELECT COUNT(*) FROM supplyflow_dev.notifications WHERE recipient_user_id={me} AND title LIKE 'Portal del cliente {code}%';")[0][0]
    check('clave del portal (acción de flujo): 201 sin notificación (skipped) y la clave nunca se guarda', st == 201 and len(secret) >= 12 and not hdr(h, 'X-SF-Notification')
          and hdr(h, 'X-SF-Notification-Status') == 'skipped' and leak[0][0] == '0' and pk_rows == '0', f"{st} {hdr(h, 'X-SF-Notification-Status')} {leak} filas={pk_rows}")
    st, _, h = a.call('POST', f"/api/v1/catalogs/clients/{cl['id']}/portal/disable", {})
    check('deshabilitar el portal (acción de flujo): 200 sin notificación', st == 200 and not hdr(h, 'X-SF-Notification') and hdr(h, 'X-SF-Notification-Status') == 'skipped',
          f"{st} {hdr(h, 'X-SF-Notification-Status')}")
    # Una por guardado (17 dic 2026, «ya guarda solo con el botón, pero ahora no notifica»): cada «Guardar cliente» con cambios es una
    # notificación «actualizado», también justo después del alta o de la clave del portal (que ya no notifica).
    def put_client(notes):
        _, cur0, _ = a.get(f"/api/v1/catalogs/clients/{cl['id']}")
        v0 = (cur0.get('item') or cur0).get('version')
        return a.call('PUT', f"/api/v1/catalogs/clients/{cl['id']}", {**cbody, 'notes': notes}, ifm=v0)
    mine = lambda: sql(f"SELECT COUNT(*) FROM supplyflow_dev.notifications WHERE recipient_user_id={me} AND title LIKE 'Cliente {code} %';")[0][0]
    st1, _, h1 = put_client('Edición 1 de la campana')
    n1 = latest_for(a, hdr(h1, 'X-SF-Notification')) if hdr(h1, 'X-SF-Notification') else None
    check('«Guardar cliente» justo después del alta y de la clave del portal: «Cliente … actualizado» (otra notificación, sin versión)', st1 == 200
          and hdr(h1, 'X-SF-Notification-Status') == 'saved' and n1 and n1['id'] != ncl['id'] and n1['type'] == 'action.client.update' and n1.get('kind') == 'update' and n1['title'] == f'Cliente {code} actualizado'
          and n1['message'] == f"Guardaste cambios en el cliente {code} · {cbody['name']}." and n1['entity'] is None and mine() == '2',
          f"{st1} {hdr(h1, 'X-SF-Notification-Status')} filas={mine()} {json.dumps(n1, ensure_ascii=False)}")
    a.call('POST', '/api/v1/notifications/read', {'ids': [ncl['id'], n1['id'] if n1 else ncl['id']]}, key=None)
    st2, _, h2 = put_client('Edición 2 de la campana')
    st3, _, h3 = put_client('Edición 3 de la campana')
    ids = {hdr(h1, 'X-SF-Notification'), hdr(h2, 'X-SF-Notification'), hdr(h3, 'X-SF-Notification')}
    check('cada «Guardar cliente» con cambios es su propia notificación (aunque la anterior ya esté leída)', st2 == st3 == 200 and len(ids) == 3 and None not in ids
          and hdr(h2, 'X-SF-Notification-Status') == hdr(h3, 'X-SF-Notification-Status') == 'saved' and mine() == '4', f"{st2} {st3} {ids} filas={mine()}")
    _, cur1, _ = a.get(f"/api/v1/catalogs/clients/{cl['id']}")
    rp_key = str(uuid.uuid4())
    v1 = (cur1.get('item') or cur1).get('version')
    st4, _, h4 = a.call('PUT', f"/api/v1/catalogs/clients/{cl['id']}", {**cbody, 'notes': 'Edición 4 con reintento'}, ifm=v1, key=rp_key)
    st5, rp5, h5 = a.call('PUT', f"/api/v1/catalogs/clients/{cl['id']}", {**cbody, 'notes': 'Edición 4 con reintento'}, ifm=v1, key=rp_key)
    check('reintento del mismo guardado (misma Idempotency-Key): no se repite la notificación', st4 == 200 and hdr(h4, 'X-SF-Notification-Status') == 'saved'
          and st5 == 200 and rp5.get('replayed') is True and not hdr(h5, 'X-SF-Notification') and mine() == '5', f"{st4} {st5} {rp5.get('replayed')} filas={mine()}")
    st, cur, _ = a.get(f"/api/v1/catalogs/clients/{cl['id']}")
    ver = (cur.get('item') or cur).get('version')
    st, dl, h = a.call('DELETE', f"/api/v1/catalogs/clients/{cl['id']}", {'code': code}, ifm=ver)
    ndl = latest_for(a, hdr(h, 'X-SF-Notification'))
    check('cliente sin historial se sigue pudiendo eliminar (sus notificaciones no cuentan) y lo notifica como «Eliminación»', st == 200 and dl.get('deleted') is True and ndl
          and ndl['type'] == 'action.client.delete' and ndl.get('kind') == 'delete' and ndl['title'] == f'Cliente {code} eliminado', f"{st} {dl.get('error')} {json.dumps(ndl, ensure_ascii=False)}")

# Configuración guardada SIN cambios (saved = false): nada cambió en MariaDB, no se notifica.
st, cfg, _ = a.get('/api/v1/settings')
if st == 200 and cfg.get('versions', {}).get('conditions'):
    h0 = {'Content-Type': 'application/json', 'X-SF-CSRF': a.tok, 'Idempotency-Key': str(uuid.uuid4()), 'If-Match': f"\"{cfg['versions']['conditions']}\""}
    same = [{'active': c['active'], 'es': c['es'], 'en': c['en']} for c in cfg.get('conditions', [])]
    _, pb, _ = a.get('/api/v1/notifications/pulse')
    try:
        r = a.op.open(urllib.request.Request(API + '/api/v1/settings/conditions', json.dumps({'conditions': same}).encode(), h0, method='POST'))
        st, sv, hs = r.status, json.loads(r.read() or b'{}'), dict(r.headers)
    except urllib.error.HTTPError as e:
        st, sv, hs = e.code, json.loads(e.read() or b'{}'), dict(e.headers)
    _, pa, _ = a.get('/api/v1/notifications/pulse')
    check('Configuración guardada sin cambios (saved = false): sin notificación', st == 200 and sv.get('saved') is False and not hdr(hs, 'X-SF-Notification')
          and pa['summary'] == pb['summary'], f"{st} saved={sv.get('saved')} {hdr(hs, 'X-SF-Notification-Status')}")

# Cambio de contraseña (acción de flujo, 21 dic 2026): cierra la sesión y ya NO notifica (skipped). Se restaura la contraseña.
TMP = f'Campana-{uuid.uuid4().hex[:10]}'
o = Session(API, OTHER)
other_id = sql(f"SELECT id FROM supplyflow_dev.users WHERE normalized_login_email='{OTHER}';")[0][0]
pw_before = sql(f"SELECT COUNT(*) FROM supplyflow_dev.notifications WHERE recipient_user_id={other_id};")[0][0]
st, _, h = o.call('POST', '/api/v1/auth/password/change', {'email': OTHER, 'current_password': PASSWORD, 'new_password': TMP}, key=None)
pid = hdr(h, 'X-SF-Notification')
try:
    check('cambio de contraseña: 200 sin notificación (skipped)', st == 200 and not pid and hdr(h, 'X-SF-Notification-Status') == 'skipped', f"{st} {hdr(h, 'X-SF-Notification-Status')}")
finally:
    if st == 200:
        Session.__init__(o, API)
        o.tok = o.get('/api/v1/auth/csrf')[1]['csrf_token']
        o.call('POST', '/api/v1/auth/login', {'email': OTHER, 'password': TMP}, key=None)
        o.tok = o.get('/api/v1/auth/csrf')[1]['csrf_token']
        back = o.call('POST', '/api/v1/auth/password/change', {'email': OTHER, 'current_password': TMP, 'new_password': PASSWORD}, key=None)[0]
        check('contraseña de prueba restaurada', back == 200, back)
pw_after = sql(f"SELECT COUNT(*) FROM supplyflow_dev.notifications WHERE recipient_user_id={other_id};")[0][0]
leak = sql(f"SELECT COUNT(*) FROM supplyflow_dev.notifications WHERE title LIKE '%{TMP}%' OR message LIKE '%{TMP}%';")[0][0]
check('MariaDB: el cambio de contraseña (y su restauración) no agregan notificaciones ni guardan la contraseña', pw_after == pw_before and leak == '0', f"{pw_before} → {pw_after} fuga={leak}")

# 8) Notificaciones guardadas ANTES de esta regla (tipo action.<área> sin acción): se ocultan las de acciones de flujo y se muestran las de
#    registrar/actualizar/eliminar con su etiqueta, por el título. Nada se borra (se simula con SQL en la base sintética y se limpia).
org = sql(f"SELECT organization_id FROM supplyflow_dev.users WHERE id={me};")[0][0]
legacy = [('Requisición RQ-LEG-{r} registrada', 'action.requisition', 'create'), ('Cliente QA-LEG-{r} actualizado', 'action.client', 'update'),
          ('Factura F-LEG-{r} eliminada', 'action.invoice', 'delete'), ('Portal del cliente QA-LEG-{r}: clave generada', 'action.client', None),
          ('Factura F-LEG-{r} cancelada', 'action.invoice', None), ('Cambiaste tu contraseña', 'action.account', None)]
pids = [str(uuid.uuid4()) for _ in legacy]
values = ','.join(f"({org},'{pid}',{me},{me},'{t}','{title.format(r=RUN)}','Notificación sintética anterior',UTC_TIMESTAMP(6),0)" for pid, (title, t, _) in zip(pids, legacy))
_, pl0, _ = a.get('/api/v1/notifications/pulse')
sql(f"INSERT INTO supplyflow_dev.notifications (organization_id,public_id,recipient_user_id,sender_user_id,notification_type,title,message,created_at,is_read) VALUES {values};")
try:
    _, ll, _ = a.get('/api/v1/notifications?page=1&page_size=50')
    shown = {x['id']: x for x in ll['items']}
    _, pl1, _ = a.get('/api/v1/notifications/pulse')
    ok_shown = all(pid in shown and shown[pid].get('kind') == k for pid, (_, _, k) in zip(pids, legacy) if k)
    ok_hidden = all(pid not in shown for pid, (_, _, k) in zip(pids, legacy) if not k)
    check('anteriores: registrar/actualizar/eliminar visibles con su etiqueta; clave del portal, cancelación y contraseña ocultas', ok_shown and ok_hidden
          and pl1['summary']['total'] == pl0['summary']['total'] + 3 and pl1['summary']['unread'] == pl0['summary']['unread'] + 3,
          f"{pl0['summary']} → {pl1['summary']} {[(shown.get(p) or {}).get('kind', '—') for p in pids]}")
    st, mr, _ = a.call('POST', '/api/v1/notifications/read', {'all': True}, key=None)
    kept = sql("SELECT COUNT(*) FROM supplyflow_dev.notifications WHERE public_id IN (" + ','.join(f"'{p}'" for p in pids) + ");")[0][0]
    _, pl2, _ = a.get('/api/v1/notifications/pulse')
    check('«Marcar todas como leídas» deja 0 sin leer y no borra ninguna (ni las ocultas)', st == 200 and pl2['summary']['unread'] == 0 and kept == '6',
          f"{st} {pl2['summary']} filas={kept}")
finally:
    sql("DELETE FROM supplyflow_dev.notifications WHERE public_id IN (" + ','.join(f"'{p}'" for p in pids) + ");")

print()
for name, ok, detail in results:
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + ('' if ok or detail == '' else f'  → {detail}'))
passed = sum(1 for _, ok, _ in results if ok)
print(f'\nCampana en tiempo real (HTTP): {passed}/{len(results)} PASS')
sys.exit(0 if passed == len(results) else 1)
