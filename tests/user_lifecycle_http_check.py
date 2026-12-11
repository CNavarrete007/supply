#!/usr/bin/env python3
"""Usuarios y roles · BLOQUEAR / ACTIVAR / ELIMINAR desde la matriz (POST /api/v1/users/{id}/status, 9 dic 2026).
ESCRIBE usuarios: úsese SOLO contra la base sintética (exige SF_SYNTHETIC_WRITES=1). Crea usuarios qa.ul.<corrida>.*@supplyflow.invalid
con el alta (POST /api/v1/users); al terminar, los que tienen historial quedan bloqueados y los demás eliminados (lógicamente).
Verifica: 401/403/CSRF/415/422/428/412/404; reautenticación; motivo; correo de confirmación solo al eliminar; transiciones
(bloquear solo activos, activar solo no activos); la propia cuenta; cierre de sesiones al bloquear; el bloqueado no entra y al
activarlo sí; activar a un inactivo reactiva a la persona; idempotencia; ELIMINAR solo sin historial (inicios de sesión, documentos
—p. ej. la OC sintética de qa.buyer—, bitácora como actor…), con el correo exacto; el eliminado desaparece de /users y
/users/functions, no se edita, no se activa, no muestra fotografía y su correo queda libre; la bitácora registra users.block,
users.activate y users.delete con motivo y sin secretos.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/user_lifecycle_http_check.py
"""
import http.cookiejar, io, json, os, re, sys, time, traceback, urllib.error, urllib.request, uuid
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = time.strftime('%m%d%H%M%S')
REASON = 'Prueba sintética de bloqueo, activación y eliminación de usuarios.'
TEMP, FINAL = f'Inicial-{RUN}-Qx7', f'Definitiva-{RUN}-Zk9'  # la inicial es definitiva (11 dic 2026); la persona la cambia voluntariamente

class S:
    def __init__(self, email=None, password=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.login_status = None; self.login_body = {}
        if email: self.login_status, self.login_body = self.call('POST', '/api/v1/auth/login', {'email': email, 'password': password or PASSWORD}, key=None)
    def get(self, p):
        try: r = self.op.open(API + p); s, b = r.status, r.read()
        except urllib.error.HTTPError as e: s, b = e.code, e.read()
        try: return s, json.loads(b or b'{}')
        except ValueError: return s, {}
    def call(self, method, path, body=None, key='new', ifm=None, csrf=True, ctype='application/json'):
        h = {'Content-Type': ctype}
        if csrf: h['X-SF-CSRF'] = json.loads(self.op.open(API + '/api/v1/auth/csrf').read())['csrf_token']
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        if ifm is not None: h['If-Match'] = f'"{ifm}"'
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        try: r = self.op.open(urllib.request.Request(API + path, data, h, method=method)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
    def life(self, uid, ver, action, key='new', **kw):
        body = {'action': action, 'reason': REASON, 'actor_password': PASSWORD}; body.update(kw)
        body = {k: v for k, v in body.items() if v is not None}
        return self.call('POST', f'/api/v1/users/{uid}/status', body, key=key, ifm=ver)
    def create(self, **kw):
        p = {'name': 'Persona Sintética UL', 'email': f'qa.ul.{RUN}.x@supplyflow.invalid', 'position': 'Analista sintético', 'phone': '+52 833 000 0000', 'role': 'buyer',
             'status': 'active', 'access': False, 'password': '', 'functions': {'buyer': False, 'preparer': False, 'authorizer': False},
             'perms': {k: False for k in ('customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare', 'purchase_order.review', 'purchase_order.authorize')},
             'remove_photo': False, 'actor_password': PASSWORD, 'reason': 'Alta de personal sintético para pruebas de la matriz.', 'distinct_person': False}
        p.update(kw)
        bnd = 'sfqa' + uuid.uuid4().hex
        body = f'--{bnd}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n{json.dumps(p)}\r\n--{bnd}--\r\n'.encode()
        return self.call('POST', '/api/v1/users', body, ctype=f'multipart/form-data; boundary={bnd}')

adm = S(USER)
def users():
    out, page = {}, 1
    while True:
        s, r = adm.get(f'/api/v1/users?page={page}')
        for u in r.get('items', []): out[u['email'].lower()] = u
        if len(out) >= r.get('total', 0) or not r.get('items'): return out, r.get('total', 0)
        page += 1
def user(email): return users()[0].get(email.lower())
err = lambda r: (r.get('error') or {}).get('code'); fld = lambda r: (r.get('error') or {}).get('field')
try:
    check('sesión del administrador sintético', adm.login_status == 200, f'{adm.login_status} {adm.login_body}')
    me = adm.get('/api/v1/auth/me')[1].get('user', {})
    # --- usuarios sintéticos de la corrida
    E1, E2, E3 = (f'qa.ul.{RUN}.{n}@supplyflow.invalid' for n in ('acceso', 'sinhistorial', 'inactivo'))
    s1, u1 = adm.create(name='UL Con Acceso', email=E1, access=True, password=TEMP)
    s2, u2 = adm.create(name='UL Sin Historial', email=E2)
    s3, u3 = adm.create(name='UL Inactivo', email=E3, status='inactive')
    check('altas sintéticas (201)', (s1, s2, s3) == (201, 201, 201), f'{s1} {s2} {s3} {u1} {u2} {u3}')
    pc = S().call('POST', '/api/v1/auth/password/change', {'email': E1, 'current_password': TEMP, 'new_password': FINAL}, key=None)
    t1 = S(E1, FINAL)
    check('el usuario con acceso cambia su contraseña inicial e inicia sesión', pc[0] == 200 and t1.login_status == 200 and t1.get('/api/v1/auth/me')[0] == 200, f'{pc} {t1.login_status}')
    u1 = user(E1)

    # --- guardas
    anon = S()
    check('sin sesión: 401', anon.call('POST', f'/api/v1/users/{u1["id"]}/status', {'action': 'block', 'reason': REASON, 'actor_password': PASSWORD}, ifm=u1['version'], csrf=False)[0] == 401)
    if NONADMIN:
        o = S(NONADMIN)
        check('sin Master Admin: 403', o.life(u1['id'], u1['version'], 'block')[0] == 403)
    else:
        check('sin Master Admin: 403 (usa el propio usuario sintético como no administrador)', t1.life(u1['id'], u1['version'], 'block')[0] == 403)
    check('sin CSRF: 403 CSRF_INVALID', err(adm.call('POST', f'/api/v1/users/{u1["id"]}/status', {'action': 'block', 'reason': REASON, 'actor_password': PASSWORD}, ifm=u1['version'], csrf=False)[1]) == 'CSRF_INVALID')
    check('multipart en lugar de JSON: 415', adm.call('POST', f'/api/v1/users/{u1["id"]}/status', b'--x--', ifm=u1['version'], ctype='multipart/form-data; boundary=x')[0] == 415)
    check('sin If-Match: 428 VERSION_REQUIRED', err(adm.call('POST', f'/api/v1/users/{u1["id"]}/status', {'action': 'block', 'reason': REASON, 'actor_password': PASSWORD})[1]) == 'VERSION_REQUIRED')
    check('sin Idempotency-Key: 422', err(adm.call('POST', f'/api/v1/users/{u1["id"]}/status', {'action': 'block', 'reason': REASON, 'actor_password': PASSWORD}, key=None, ifm=u1['version'])[1]) == 'IDEMPOTENCY_REQUIRED')
    check('parámetros en la URL: 422', adm.call('POST', f'/api/v1/users/{u1["id"]}/status?x=1', {'action': 'block', 'reason': REASON, 'actor_password': PASSWORD}, ifm=u1['version'])[0] == 422)
    check('id no UUID o inexistente: 404', adm.life('abc', 1, 'block')[0] == 404 and adm.life(str(uuid.uuid4()), 1, 'block')[0] == 404)
    s, r = adm.life(u1['id'], u1['version'], 'archivar'); check('acción no válida: 422 (action)', s == 422 and fld(r) == 'action', json.dumps(r))
    s, r = adm.life(u1['id'], u1['version'], 'block', reason='corto'); check('motivo corto: 422 (reason)', s == 422 and fld(r) == 'reason', json.dumps(r))
    s, r = adm.life(u1['id'], u1['version'], 'block', confirm_email=E1); check('correo de confirmación fuera de ELIMINAR: 422', s == 422 and fld(r) == 'confirm_email', json.dumps(r))
    s, r = adm.call('POST', f'/api/v1/users/{u1["id"]}/status', {'action': 'block', 'reason': REASON, 'actor_password': PASSWORD, 'extra': 1}, ifm=u1['version'])
    check('llave no admitida: 422', s == 422, json.dumps(r))
    s, r = adm.life(u1['id'], u1['version'], 'block', actor_password='incorrecta-QA')
    check('contraseña del administrador incorrecta: 403 REAUTH_FAILED', s == 403 and err(r) == 'REAUTH_FAILED' and user(E1)['status'] == 'active', json.dumps(r))
    s, r = adm.life(u1['id'], u1['version'] - 1 if u1['version'] > 1 else 99, 'block'); check('versión vencida: 412 STALE_VERSION', s == 412 and err(r) == 'STALE_VERSION', json.dumps(r))
    s, r = adm.life(me['public_id'], me['version'], 'block'); s2_, r2_ = adm.life(me['public_id'], me['version'], 'delete', confirm_email=USER)
    check('la propia cuenta no se bloquea ni se elimina: 409 SELF_NOT_ALLOWED', (s, err(r), s2_, err(r2_)) == (409, 'SELF_NOT_ALLOWED', 409, 'SELF_NOT_ALLOWED'), f'{r} {r2_}')

    # --- BLOQUEAR / ACTIVAR
    s, r = adm.life(u1['id'], u1['version'], 'activate'); check('activar a un usuario activo: 409 INVALID_TRANSITION', s == 409 and err(r) == 'INVALID_TRANSITION', json.dumps(r))
    key = str(uuid.uuid4())
    s, r = adm.life(u1['id'], u1['version'], 'block', key=key)
    check('BLOQUEAR: 200, estatus blocked, sesiones cerradas, versión +1', s == 200 and r.get('status') == 'blocked' and r.get('action') == 'block' and r.get('sessions_revoked', 0) >= 1
          and r.get('version') == u1['version'] + 1 and r.get('access_enabled') is True, json.dumps(r))
    check('la sesión abierta del bloqueado queda cerrada (401)', t1.get('/api/v1/auth/me')[0] == 401)
    check('el bloqueado no inicia sesión', S(E1, FINAL).login_status != 200)
    s, rr = adm.life(u1['id'], u1['version'], 'block', key=key); check('reintento con la misma clave: 200 replayed sin repetir', s == 200 and rr.get('replayed') is True and user(E1)['version'] == u1['version'] + 1, json.dumps(rr))
    s, rr = adm.life(u1['id'], u1['version'], 'activate', key=key); check('misma clave con otro contenido: 409 IDEMPOTENCY_CONFLICT', s == 409 and err(rr) == 'IDEMPOTENCY_CONFLICT', json.dumps(rr))
    s, rr = adm.life(u1['id'], r['version'], 'block'); check('bloquear a un bloqueado: 409 INVALID_TRANSITION', s == 409 and err(rr) == 'INVALID_TRANSITION', json.dumps(rr))
    s, r = adm.life(u1['id'], r['version'], 'activate')
    check('ACTIVAR: 200, estatus active y vuelve a iniciar sesión', s == 200 and r.get('status') == 'active' and S(E1, FINAL).login_status == 200, json.dumps(r))
    u3 = user(E3)
    s, r = adm.life(u3['id'], u3['version'], 'activate')
    check('ACTIVAR a un inactivo reactiva también a la persona', s == 200 and r.get('status') == 'active' and r.get('person_active') is True and u3['status'] == 'inactive', json.dumps(r))

    # --- ELIMINAR
    u1 = user(E1)
    s, r = adm.life(u1['id'], u1['version'], 'delete', confirm_email=E1)
    labels = ' '.join(i.get('label', '') for i in (r.get('error') or {}).get('history', []))
    check('ELIMINAR con historial (inicios de sesión): 409 USER_HAS_HISTORY con el detalle, sin cambios', s == 409 and err(r) == 'USER_HAS_HISTORY' and 'inicios de sesión' in labels
          and 'BLOQUEAR' in (r.get('error') or {}).get('message', '') and user(E1)['version'] == u1['version'], json.dumps(r))
    b = user('qa.buyer@supplyflow.invalid')
    if b:
        s, r = adm.life(b['id'], b['version'], 'delete', confirm_email=b['email'])
        srcs = [i.get('source') for i in (r.get('error') or {}).get('history', [])]
        check('ELIMINAR a quien figura en documentos (OC sintética de qa.buyer): 409 con «órdenes de compra»', s == 409 and err(r) == 'USER_HAS_HISTORY'
              and any(str(x).startswith('purchase_orders.') for x in srcs), json.dumps(r))
    u2 = user(E2)
    s, r = adm.life(u2['id'], u2['version'], 'delete'); check('ELIMINAR sin correo de confirmación: 422 (confirm_email)', s == 422 and fld(r) == 'confirm_email', json.dumps(r))
    s, r = adm.life(u2['id'], u2['version'], 'delete', confirm_email=E1); check('ELIMINAR con otro correo: 422 EMAIL_CONFIRMATION_MISMATCH', s == 422 and err(r) == 'EMAIL_CONFIRMATION_MISMATCH', json.dumps(r))
    key = str(uuid.uuid4())
    s, r = adm.life(u2['id'], u2['version'], 'delete', key=key, confirm_email=E2.upper())
    check('ELIMINAR sin historial (su alta en la bitácora no cuenta): 200, eliminado y correo liberado', s == 200 and r.get('deleted') is True and r.get('status') == 'deleted'
          and r.get('access_enabled') is False and r.get('email_released') is True and r.get('roles') == [], json.dumps(r))
    s, rr = adm.life(u2['id'], u2['version'], 'delete', key=key, confirm_email=E2.upper()); check('reintento de la eliminación: 200 replayed', s == 200 and rr.get('replayed') is True, json.dumps(rr))
    all_users, total = users()
    fns = adm.get('/api/v1/users/functions')[1].get('items', [])
    check('el eliminado no aparece en /users (ni en el total) ni en /users/functions', E2 not in all_users and total == len(all_users) and all(f.get('id') != u2['id'] for f in fns))
    check('el eliminado no se activa, bloquea ni elimina de nuevo: 404', adm.life(u2['id'], r['version'], 'activate')[0] == 404 and adm.life(u2['id'], r['version'], 'delete', confirm_email=E2)[0] == 404)
    bnd = 'sfqa' + uuid.uuid4().hex
    s, rr = adm.call('POST', f'/api/v1/users/{u2["id"]}', f'--{bnd}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n{{}}\r\n--{bnd}--\r\n'.encode(), ifm=r['version'], ctype=f'multipart/form-data; boundary={bnd}')
    check('el eliminado no se edita (404) ni muestra fotografía (404)', s in (404, 422) and adm.get(f'/api/v1/users/{u2["id"]}/photo')[0] == 404, f'{s} {rr}')
    s, rr = adm.call('POST', f'/api/v1/users/{u2["id"]}/access', {'action': 'grant_master_admin', 'actor_password': PASSWORD, 'reason': REASON}, ifm=r['version'])
    check('el eliminado no recibe acceso Master Admin: 404', s == 404, json.dumps(rr))
    s, rr = adm.create(name='UL Correo Reutilizado', email=E2)
    check('el correo del eliminado queda libre para un alta nueva (201)', s == 201, json.dumps(rr))

    # --- bitácora
    _, ev = adm.get('/api/v1/audit-events?page=1&page_size=50&module=users')
    mine = [e for e in ev.get('items', []) if e.get('action') in ('users.block', 'users.activate', 'users.delete') and (e.get('subject_user_name') or '').startswith('UL ')]
    acts = {e["action"] for e in mine}; raw = json.dumps(mine, ensure_ascii=False)
    check('bitácora: users.block, users.activate y users.delete con motivo', {'users.block', 'users.activate', 'users.delete'} <= acts and REASON in raw, json.dumps(sorted(acts)))
    dl = next((e for e in mine if e['action'] == 'users.delete'), {})
    flds = {c.get('field') for c in dl.get('changes', [])}
    check('la eliminación conserva en la bitácora nombre, correo y rol', {'name', 'email', 'role', 'status'} <= flds and E2 in json.dumps(dl), json.dumps(sorted(flds)))
    check('bitácora sin contraseñas', not any(x in raw for x in (PASSWORD, TEMP, FINAL)) and not re.search(r'argon2', raw, re.I))

    # --- cierre: el usuario con historial queda bloqueado; los demás, eliminados
    for e in (E1,):
        u = user(e)
        if u and u['status'] == 'active': adm.life(u['id'], u['version'], 'block')
    for e in (E3, E2):
        u = user(e)
        if u: adm.life(u['id'], u['version'], 'delete', confirm_email=e)
    left = users()[0]
    check('cierre: con historial bloqueado, sin historial eliminados', left.get(E1, {}).get('status') == 'blocked' and E2 not in left and E3 not in left)
except Exception:
    check('la prueba terminó sin excepción', False, traceback.format_exc()[-800:])
for n, ok, d in results:
    print(f"{'PASS' if ok else 'FAIL'}  {n}" + ('' if ok or not d else f'  — {d[:600]}'))
passed = sum(1 for _, ok, _ in results if ok)
print(f'\nUsuarios · bloquear, activar y eliminar (HTTP): {passed}/{len(results)} {"PASS" if passed == len(results) else "FAIL"}')
sys.exit(0 if passed == len(results) else 1)
