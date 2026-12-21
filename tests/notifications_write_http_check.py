#!/usr/bin/env python3
"""Campana · guardado (17 dic 2026, «Habilitar campana», «Solo a quien lo hizo») · prueba HTTP + SQL de las escrituras:
POST /api/v1/notifications (aviso propio), POST /api/v1/notifications/read (marcar como leídas) y GET .../write-status.
SOLO sobre la base SINTÉTICA: exige SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD (comando que ejecuta SQL de stdin como root en la base
sintética) y usuarios QA (@supplyflow.invalid). Escribe avisos de prueba del usuario QA y los marca como leídos; no toca documentos.
Verifica sesión, CSRF, JSON, Idempotency-Key (reintento sin duplicar; otra carga con la misma clave = 409), validación, que el
destinatario sea siempre quien guarda, aislamiento entre usuarios al marcar como leídas, límite de frecuencia (429) y los permisos
de la cuenta supplyflow_notifywrite_local (5 de tabla + 2 de columna, sin DELETE).
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=<clave> SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD=<cmd> [SF_USER=<correo>] [SF_NONADMIN_USER=<correo>]
     python3 tests/notifications_write_http_check.py
"""
import http.cookiejar, json, os, re, subprocess, sys, urllib.error, urllib.request, uuid

API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
OTHER = os.environ.get('SF_NONADMIN_USER', 'qa.buyer@supplyflow.invalid'); PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
if (not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1' or not ROOT_SQL
        or not USER.endswith('@supplyflow.invalid') or not OTHER.endswith('@supplyflow.invalid')):
    print('BLOCKED: solo API local con SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1, SF_ROOT_SQL_CMD y usuarios QA (base sintética).'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
N = '/api/v1/notifications'


def sql(text):
    out = subprocess.run(ROOT_SQL, shell=True, input=text, capture_output=True, text=True, timeout=60)
    if out.returncode:
        raise RuntimeError('SF_ROOT_SQL_CMD falló (sin mostrar credenciales).')
    return [l.split('\t') for l in out.stdout.strip().splitlines()[1:] if l.strip()]


class Session:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.tok = ''
        if email:
            self.tok = self.csrf()
            self.call('/api/v1/auth/login', 'POST', {'email': email, 'password': PASSWORD})
            self.tok = self.csrf()

    def csrf(self):
        return json.loads(self.op.open(API + '/api/v1/auth/csrf').read())['csrf_token']

    def call(self, path, method='GET', body=None, headers=None, raw=None, csrf=True):
        h = {'Accept': 'application/json'}
        if method != 'GET':
            h['Content-Type'] = 'application/json'
            if csrf and self.tok:
                h['X-SF-CSRF'] = self.tok
        h.update(headers or {})
        data = raw if raw is not None else (None if body is None else json.dumps(body).encode())
        try:
            r = self.op.open(urllib.request.Request(API + path, data, h, method=method))
            return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read() or b'{}')
            except ValueError:
                return e.code, {}

    def notice(self, body, key=None, **kw):
        return self.call(N, 'POST', body, {'Idempotency-Key': key or str(uuid.uuid4())}, **kw)

    def logout(self):
        try:
            self.call('/api/v1/auth/logout', 'POST', {})
        except Exception:
            pass


code = lambda r: (r[1].get('error') or {}).get('code')
anon = Session()
check('sin sesión: write-status, aviso y marcar como leídas → 401',
      [anon.call(N + '/write-status')[0], anon.notice({'title': 'x'})[0], anon.call(N + '/read', 'POST', {'all': True})[0]] == [401, 401, 401])
me, other = Session(USER), Session(OTHER)
try:
    me_id = sql(f"SELECT id FROM users WHERE normalized_login_email='{USER}'")[0][0]
    other_id = sql(f"SELECT id FROM users WHERE normalized_login_email='{OTHER}'")[0][0]
    st, ws = me.call(N + '/write-status')
    check('write-status: habilitado, 7 permisos, destinatario = quien lo hizo y límites', st == 200 and ws.get('enabled') is True and ws.get('code') == 'OK'
          and ws.get('expected_grants') == 7 and ws.get('missing_grants') == [] and ws.get('recipients') == 'self' and ws.get('limits') == {'per_minute': 30, 'per_day': 2000}, json.dumps(ws))
    check('write-status con parámetros → 422', me.call(N + '/write-status?x=1')[0] == 422)

    # Seguridad del transporte y validación (nada se guarda).
    total0 = int(sql(f'SELECT COUNT(*) FROM notifications WHERE recipient_user_id={me_id}')[0][0])
    check('sin CSRF → 403 CSRF_INVALID', code(me.notice({'title': 'Sin CSRF'}, csrf=False)) == 'CSRF_INVALID')
    check('CSRF distinto → 403', me.call(N, 'POST', {'title': 'x'}, {'X-SF-CSRF': 'a' * 64, 'Idempotency-Key': str(uuid.uuid4())})[0] == 403)
    check('marcar como leídas sin CSRF → 403', me.call(N + '/read', 'POST', {'all': True}, csrf=False)[0] == 403)
    check('no JSON → 415', me.call(N, 'POST', None, {'Content-Type': 'text/plain', 'Idempotency-Key': str(uuid.uuid4())}, raw=b'title=x')[0] == 415)
    check('parámetros de consulta → 422', me.call(N + '?x=1', 'POST', {'title': 'x'}, {'Idempotency-Key': str(uuid.uuid4())})[0] == 422)
    check('sin Idempotency-Key → 422 IDEMPOTENCY_REQUIRED', code(me.call(N, 'POST', {'title': 'x'})) == 'IDEMPOTENCY_REQUIRED')
    check('Idempotency-Key inválida → 422', code(me.call(N, 'POST', {'title': 'x'}, {'Idempotency-Key': 'abc'})) == 'IDEMPOTENCY_REQUIRED')
    bad = {'lista': [], 'vacío': {}, 'campo extra': {'title': 'x', 'to': 5}, 'título vacío': {'title': '   '}, 'título 161': {'title': 'x' * 161},
           'título con salto': {'title': 'a\nb'}, 'mensaje 2001': {'title': 'x', 'message': 'm' * 2001}, 'mensaje con control': {'title': 'x', 'message': 'a\x07b'},
           'tipo desconocido': {'title': 'x', 'kind': 'danger'}, 'tipo no texto': {'title': 'x', 'kind': 5}, 'título no texto': {'title': 7}}
    res = {k: me.notice(v) for k, v in bad.items()}
    check('cuerpos inválidos → 422 INVALID_NOTIFICATION con el campo', all(r[0] == 422 and code(r) == 'INVALID_NOTIFICATION' and r[1]['error'].get('field') for r in res.values()),
          json.dumps({k: [r[0], code(r)] for k, r in res.items()}))
    check('campo señalado: title / message / kind / body', res['título 161'][1]['error']['field'] == 'title' and res['mensaje 2001'][1]['error']['field'] == 'message'
          and res['tipo desconocido'][1]['error']['field'] == 'kind' and res['campo extra'][1]['error']['field'] == 'body')
    check('cuerpo > 16 KB → 413', me.notice(None, raw=json.dumps({'title': 'x', 'message': 'm' * 17000}).encode())[0] == 413)
    check('nada se guardó con las solicitudes rechazadas', int(sql(f'SELECT COUNT(*) FROM notifications WHERE recipient_user_id={me_id}')[0][0]) == total0)

    # Alta e idempotencia.
    tag = uuid.uuid4().hex[:8]
    key = str(uuid.uuid4())
    body = {'title': f'  QA campana {tag}  ', 'message': 'Línea 1\nLínea 2 · sintético', 'kind': 'warning'}
    st, a = me.notice(body, key)
    n = a.get('notification') or {}
    check('aviso propio → 201 con tipo session.warning, título recortado y no leído', st == 201 and n.get('type') == 'session.warning' and n.get('title') == f'QA campana {tag}'
          and n.get('message') == 'Línea 1\nLínea 2 · sintético' and n.get('is_read') is False and a.get('replayed') is False and re.fullmatch(r'[0-9a-f-]{36}', n.get('id', '')), json.dumps(a)[:300])
    # Solo eventos (17 dic 2026): los avisos de pantalla (session.*) ya no se muestran ni cuentan en la campana; el resumen es el visible.
    # Solo registrar, actualizar y eliminar (21 dic 2026): las action.<área> anteriores de acciones de flujo tampoco (por el título).
    crud = '(registrad[oa]|cread[oa]|creada desde historial|dado de alta|guardada|actualizad[oa]|eliminad[oa]|regularizada|firmada)( ·| [(]|$)'
    silent = '(envío registrado|decisión del cliente registrada|: acceso actualizado)$'
    visible = sql(f"SELECT COUNT(*),COALESCE(SUM(is_read=0),0) FROM notifications WHERE recipient_user_id={me_id} AND notification_type NOT LIKE 'session.%'"
                  f" AND (notification_type NOT LIKE 'action.%' OR notification_type LIKE 'action.%.%' OR (title REGEXP '{crud}' AND title NOT REGEXP '{silent}'))")[0]
    check('respuesta con el resumen visible de la campana (sin avisos de pantalla)', set(a.get('summary', {})) == {'total', 'unread'}
          and a['summary'] == {'total': int(visible[0]), 'unread': int(visible[1])}, json.dumps(a.get('summary')))
    st2, b = me.notice(body, key)
    check('reintento con la misma clave → 200, replayed y la misma notificación', st2 == 200 and b.get('replayed') is True and b.get('notification', {}).get('id') == n.get('id'), json.dumps(b)[:200])
    check('misma clave con otro contenido → 409 IDEMPOTENCY_CONFLICT', code(me.notice({'title': 'otro'}, key)) == 'IDEMPOTENCY_CONFLICT')
    rows = sql(f"SELECT recipient_user_id,sender_user_id,IFNULL(entity_id,'NULL'),IFNULL(legacy_id,'NULL'),notification_type,is_read,IFNULL(read_at,'NULL') FROM notifications WHERE public_id='{n.get('id')}'")
    check('MariaDB: una sola fila, destinatario = remitente = usuario en sesión, sin documento ni origen importado',
          rows == [[me_id, me_id, 'NULL', 'NULL', 'session.warning', '0', 'NULL']] and int(sql(f"SELECT COUNT(*) FROM notifications WHERE title='QA campana {tag}'")[0][0]) == 1, str(rows))
    idem = sql(f"SELECT state_code,response_status FROM idempotency_keys WHERE actor_user_id={me_id} AND endpoint_code='notifications.create' AND key_sha256=UNHEX(SHA2('{key}',256))")
    check('MariaDB: Idempotency-Key registrada como terminada (201)', idem == [['done', '201']], str(idem))
    st, mine = me.call(N + '?page=1&page_size=5')
    first = (mine.get('items') or [{}])[0]
    st, every = me.call(N + '?page=1&page_size=50')
    check('GET: el aviso de pantalla no aparece en la campana (solo eventos), aunque la fila sigue en MariaDB',
          st == 200 and all(x['id'] != n.get('id') and not str(x.get('type', '')).startswith('session.') for x in every['items']) and first.get('id') != n.get('id'))
    st, theirs = other.call(N + '?page=1&page_size=50')
    check('aislamiento: el otro usuario no la ve', st == 200 and all(x['id'] != n.get('id') for x in theirs['items']))

    # Marcar como leídas.
    st, r = other.call(N + '/read', 'POST', {'ids': [n['id']]})
    check('otro usuario no puede marcar la notificación ajena (0 actualizadas)', st == 200 and r.get('updated') == 0
          and sql(f"SELECT is_read FROM notifications WHERE public_id='{n['id']}'") == [['0']], json.dumps(r))
    bad_read = [{}, {'ids': []}, {'ids': ['x']}, {'ids': [str(uuid.uuid4()) for _ in range(101)]}, {'all': False}, {'all': True, 'ids': [n['id']]}, {'ids': 'abc'}, [n['id']]]
    rr = [me.call(N + '/read', 'POST', x) for x in bad_read]
    check('marcar como leídas con cuerpos inválidos → 422', all(x[0] == 422 for x in rr), str([x[0] for x in rr]))
    st, r = me.call(N + '/read', 'POST', {'ids': [n['id'], n['id'], str(uuid.uuid4())]})
    check('marcar una (repetida y con un id inexistente) → 1 actualizada', st == 200 and r.get('updated') == 1, json.dumps(r))
    st, r2 = me.call(N + '/read', 'POST', {'ids': [n['id']]})
    check('repetir no cambia nada (0 actualizadas)', st == 200 and r2.get('updated') == 0)
    row = sql(f"SELECT is_read,read_at IS NOT NULL,title FROM notifications WHERE public_id='{n['id']}'")
    check('MariaDB: is_read=1 con read_at; el texto no cambia', row == [['1', '1', f'QA campana {tag}']], str(row))
    st, x = me.notice({'title': f'QA campana {tag} B', 'kind': 'success'})
    unread_other = int(sql(f'SELECT COUNT(*) FROM notifications WHERE recipient_user_id={other_id} AND is_read=0')[0][0])
    st, r = me.call(N + '/read', 'POST', {'all': True})
    check('marcar todas → 0 sin leer del usuario en sesión', st == 200 and r.get('summary', {}).get('unread') == 0 and r.get('updated', 0) >= 1, json.dumps(r))
    check('…sin tocar las del otro usuario', int(sql(f'SELECT COUNT(*) FROM notifications WHERE recipient_user_id={other_id} AND is_read=0')[0][0]) == unread_other)
    st, un = me.call(N + '?status=unread&page=1&page_size=1')
    check('GET no leídas = 0', st == 200 and un['total'] == 0 and un['summary']['unread'] == 0)

    # Límite de frecuencia (con el otro usuario QA, para no afectar la prueba de interfaz).
    recent = int(sql(f"SELECT COUNT(*) FROM notifications WHERE recipient_user_id={other_id} AND sender_user_id={other_id} AND notification_type LIKE 'session.%' AND created_at>=UTC_TIMESTAMP(6)-INTERVAL 50 SECOND")[0][0])
    made = [other.notice({'title': f'QA límite {tag} {i}'})[0] for i in range(max(0, 30 - recent))]
    before = int(sql(f'SELECT COUNT(*) FROM notifications WHERE recipient_user_id={other_id}')[0][0])
    over = other.notice({'title': f'QA límite {tag} extra'})
    check('límite: 30 avisos por minuto, el siguiente → 429 TOO_MANY_NOTICES', all(s == 201 for s in made) and over[0] == 429 and code(over) == 'TOO_MANY_NOTICES', f'{made.count(201)} / {over[0]} {code(over)}')
    check('…y el rechazado no se guardó', int(sql(f'SELECT COUNT(*) FROM notifications WHERE recipient_user_id={other_id}')[0][0]) == before)
    other.call(N + '/read', 'POST', {'all': True})

    # Cuenta de base de datos: mínimo privilegio.
    t = sql("SELECT TABLE_NAME,PRIVILEGE_TYPE FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE=\"'supplyflow_notifywrite_local'@'%'\" ORDER BY 1,2")
    c = sql("SELECT TABLE_NAME,COLUMN_NAME,PRIVILEGE_TYPE FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE=\"'supplyflow_notifywrite_local'@'%'\" ORDER BY 1,2")
    check('cuenta notifywrite: 5 permisos de tabla y 2 de columna, sin DELETE',
          t == [['idempotency_keys', 'INSERT'], ['idempotency_keys', 'SELECT'], ['idempotency_keys', 'UPDATE'], ['notifications', 'INSERT'], ['notifications', 'SELECT']]
          and c == [['notifications', 'is_read', 'UPDATE'], ['notifications', 'read_at', 'UPDATE']], f'{t} {c}')
    g = sql("SELECT PRIVILEGE_TYPE FROM information_schema.USER_PRIVILEGES WHERE GRANTEE=\"'supplyflow_notifywrite_local'@'%'\"")
    check('sin privilegios globales ni de esquema', g == [['USAGE']] and not sql("SELECT 1 FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE=\"'supplyflow_notifywrite_local'@'%'\""), str(g))
except Exception as e:  # noqa: BLE001
    check('ejecución sin excepciones', False, f'{type(e).__name__}: {str(e)[:300]}')
finally:
    me.logout(); other.logout()

w = max(len(nm) for nm, _, _ in results)
for nm, ok, dd in results:
    print(f"{'PASS' if ok else 'FAIL'}  {nm.ljust(w)}  {'' if ok else dd}")
failed = sum(1 for _, ok, _ in results if not ok)
print(f'\nCampana · guardado (HTTP): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
