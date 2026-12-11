#!/usr/bin/env python3
"""Usuarios y roles · alta y actualización de usuarios (POST /api/v1/users, POST /api/v1/users/{id}, GET /api/v1/users/{id}/photo,
GET /api/v1/users/write-status). ESCRIBE personas y usuarios: úsese SOLO contra la base sintética (exige SF_SYNTHETIC_WRITES=1);
crea usuarios nuevos con correo qa.uw.<corrida>.*@supplyflow.invalid y al final los deja sin acceso e «Inactivo» (no se borran).
Verifica: diagnóstico 38 permisos; 401/403/CSRF/415/422/428/412/404/413; reautenticación opcional (si se envía, se verifica) y guardado directo sin contraseña ni motivo
(10 dic 2026, motivo automático en la bitácora); validación por campo; fotografía por
contenido (PNG/JPG/WebP ≤ 2 MB) en almacenamiento privado con SHA-256; idempotencia (la misma clave repite la respuesta y otra
contraseña con la misma clave es conflicto); correo único; rol existente; contraseña DEFINITIVA (11 dic 2026: la persona entra con
ella; «temporary» ya no se admite) → login 200 de inmediato, sin restricciones de complejidad (1 carácter, solo letras o igual al
correo se aceptan; solo se rechazan > 128 y caracteres de control); cambio voluntario de contraseña por la persona
→ cambio → sesión; Master Admin nuevo exige persona distinta; permisos por documento y funciones declaradas (allow/deny contra el
rol); revocación de sesiones al cambiar rol, correo, contraseña, estatus o acceso; reglas sobre la propia cuenta; bitácora sin
contraseñas ni hashes.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/user_write_http_check.py
"""
import hashlib, http.cookiejar, io, json, os, re, struct, sys, time, urllib.error, urllib.request, uuid, zlib
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = time.strftime('%m%d%H%M%S')
REASON = 'Alta de personal sintético para pruebas de escritura de usuarios.'
SECRETS = []  # contraseñas usadas en la corrida: nunca deben aparecer en bitácora ni respuestas

def png(w=32, h=32, seed=0):
    raw = b''.join(b'\x00' + bytes(v for x in range(w) for v in ((x * 7 + y * 3 + seed) % 256, (x * 5 + seed) % 256, (y * 9) % 256)) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')

def pil(fmt, seed):
    try:
        from PIL import Image
    except Exception:
        return None
    im = Image.new('RGB', (40, 30), ((seed * 40) % 256, 120, 200)); b = io.BytesIO(); im.save(b, fmt); return b.getvalue()

def multipart(payload, photo=None, extra=None):
    bnd = 'sfqa' + uuid.uuid4().hex; out = io.BytesIO()
    def part(name, data, filename=None, ctype=None):
        out.write(f'--{bnd}\r\nContent-Disposition: form-data; name="{name}"'.encode() + (f'; filename="{filename}"'.encode() if filename else b'') + b'\r\n')
        if ctype: out.write(f'Content-Type: {ctype}\r\n'.encode())
        out.write(b'\r\n' + data + b'\r\n')
    part('payload', json.dumps(payload).encode() if not isinstance(payload, (bytes, str)) else (payload.encode() if isinstance(payload, str) else payload))
    if photo is not None: part('photo', photo[0], photo[1], photo[2])
    for k, v in (extra or {}).items(): part(k, v.encode())
    out.write(f'--{bnd}--\r\n'.encode())
    return out.getvalue(), f'multipart/form-data; boundary={bnd}'

class S:
    def __init__(self, email=None, password=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.login_status = None; self.login_body = {}
        if email: self.login_status, self.login_body = self.call('POST', '/api/v1/auth/login', {'email': email, 'password': password or PASSWORD}, key=None)
    def raw(self, p):
        try: r = self.op.open(API + p); return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e: return e.code, e.headers, e.read()
    def get(self, p):
        s, _, b = self.raw(p)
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
    def save(self, payload, uid=None, ver=None, photo=None, key='new', csrf=True, extra=None):
        body, ct = multipart(payload, photo, extra)
        return self.call('POST', '/api/v1/users' + (f'/{uid}' if uid else ''), body, key=key, ifm=ver, csrf=csrf, ctype=ct)
    def logout(self):
        try: self.call('POST', '/api/v1/auth/logout', {}, key=None)
        except Exception: pass

NOPERMS = {'customer_quote.prepare': False, 'customer_quote.review': False, 'customer_quote.authorize': False, 'purchase_order.prepare': False, 'purchase_order.review': False, 'purchase_order.authorize': False}
NOFN = {'buyer': False, 'preparer': False, 'authorizer': False}
def payload(**kw):
    p = {'name': 'Persona Sintética QA', 'email': f'qa.uw.{RUN}.x@supplyflow.invalid', 'position': 'Analista sintético', 'phone': '+52 833 000 0000', 'role': 'buyer', 'status': 'active',
         'access': False, 'password': '', 'functions': dict(NOFN), 'perms': dict(NOPERMS), 'remove_photo': False, 'actor_password': PASSWORD, 'reason': REASON, 'distinct_person': False}
    p.update(kw); return p
def of(u):  # ficha actual como payload (para actualizar)
    eff = {o['code']: o['effect'] for o in u.get('permission_overrides', [])}
    return payload(name=u['name'], email=u['email'], position=u.get('position') or '', phone=u.get('phone') or '', role=(u.get('role_codes') or [''])[0],
                   status={'active': 'active', 'blocked': 'blocked'}.get(u['status'], 'inactive'), access=u['access_enabled'],
                   perms={k: eff.get(k) == 'allow' for k in NOPERMS}, functions={k: eff.get(f'function.{k}') == 'allow' for k in NOFN})
adm = S(USER)
def users():
    out, page = {}, 1
    while True:
        s, r = adm.get(f'/api/v1/users?page={page}')
        for u in r.get('items', []): out[u['email'].lower()] = u
        if len(out) >= r.get('total', 0) or not r.get('items'): return out
        page += 1
err = lambda r: (r.get('error') or {}).get('code'); fld = lambda r: (r.get('error') or {}).get('field')
created = []
try:
    check('sesión del administrador sintético', adm.login_status == 200, f'{adm.login_status} {adm.login_body}')
    st, ws = adm.get('/api/v1/users/write-status')
    check('write-status: OK, 38 permisos, almacenamiento escribible, permisos aún no evaluados por los módulos, sin secretos',
          st == 200 and ws.get('enabled') is True and ws.get('expected_grants') == 38 and ws.get('missing_grants') == [] and ws.get('storage_writable') is True
          and ws.get('permissions_enforced') is False and len(ws.get('managed_permissions', [])) == 9 and not re.search(r'(?i)secret|/run/|\.txt|[0-9a-f]{64}', json.dumps(ws)), json.dumps(ws))
    check('write-status: parámetros desconocidos → 422; sin sesión → 401', adm.get('/api/v1/users/write-status?x=1')[0] == 422 and S().get('/api/v1/users/write-status')[0] == 401)
    st, acc = adm.get('/api/v1/users/access-status')
    check('access-status (gestión de acceso) sigue con su contrato base de 18', st == 200 and acc.get('expected_grants') == 18 and acc.get('code') == 'OK', json.dumps(acc))

    # --- guardas comunes
    anon = S()
    check('alta sin sesión: 401', anon.save(payload(), csrf=False)[0] == 401)
    if NONADMIN:
        o = S(NONADMIN)
        check('alta sin Master Admin: 403 (alta, write-status y foto ajena)', o.save(payload())[0] == 403 and o.get('/api/v1/users/write-status')[0] == 403); o_s = o
    check('sin CSRF: 403 CSRF_INVALID', err(adm.save(payload(), csrf=False)[1]) == 'CSRF_INVALID')
    check('JSON en lugar de multipart: 415', adm.call('POST', '/api/v1/users', payload())[0] == 415)
    check('sin Idempotency-Key: 422 IDEMPOTENCY_REQUIRED', err(adm.save(payload(), key=None)[1]) == 'IDEMPOTENCY_REQUIRED')
    check('campo de formulario no admitido: 422', adm.save(payload(), extra={'role_id': '1'})[0] == 422)
    qb, qct = multipart(payload())
    check('parámetros en la URL: 422', adm.call('POST', '/api/v1/users?x=1', qb, ctype=qct)[0] == 422)
    bad = [(payload(name='Al'), 'name'), (payload(email='no-es-correo'), 'email'), (payload(position=''), 'position'), (payload(phone='12ab'), 'phone'), (payload(role='Rol Raro!'), 'role'),
           (payload(status='suspended'), 'status'), (payload(access=True, password='con\ttabulador'), 'password'), (payload(reason='corto'), 'reason'), (payload(actor_password=123), 'actor_password'),
           (payload(perms={'customer_quote.prepare': True}), 'perms'), (payload(functions={**NOFN, 'god': True}), 'functions'), ({**payload(), 'organization_id': 9}, 'body'), ('{x', 'body'),
           (payload(access=True, password='x' * 129), 'password')]
    got = [(f, *adm.save(b)) for b, f in bad]
    check('validación por campo: 422 INVALID_USER con el campo', all(s == 422 and err(r) == 'INVALID_USER' and fld(r) == f for f, s, r in got), str([(f, s, fld(r)) for f, s, r in got if not (s == 422 and fld(r) == f)]))
    s, r = adm.save(payload(), photo=(b'esto no es una imagen' * 10, 'falsa.png', 'image/png'))
    check('fotografía falsa (texto con extensión .png): 422 en «photo»', s == 422 and fld(r) == 'photo', f'{s} {r}')
    s, r = adm.save(payload(), photo=(png(8, 8), 'mini.png', 'image/png'))
    check('fotografía menor a 16×16: 422', s == 422 and fld(r) == 'photo', f'{s} {r}')
    big = png(4, 4)[:8] + os.urandom(2 * 1024 * 1024 + 10)
    s, r = adm.save(payload(), photo=(big, 'grande.png', 'image/png'))
    check('fotografía de más de 2 MB: 413', s == 413 and fld(r) == 'photo', f'{s} {r}')
    s, r = adm.save(payload(actor_password=PASSWORD + 'x'))
    check('reautenticación incorrecta: 403 REAUTH_FAILED (no se guarda nada)', s == 403 and err(r) == 'REAUTH_FAILED' and f'qa.uw.{RUN}.x@supplyflow.invalid' not in users(), f'{s} {r}')

    # --- guardado directo (10 dic 2026): sin contraseña del administrador ni motivo → 201 y motivo automático en la bitácora
    direct = payload(name='Directo Sintético QA', email=f'qa.uw.{RUN}.direct@supplyflow.invalid'); direct.pop('actor_password'); direct.pop('reason')
    s, r = adm.save(direct)
    check('guardado directo: alta sin contraseña del administrador ni motivo → 201', s == 201 and r.get('action') == 'create', f'{s} {r}')
    du = users().get(f'qa.uw.{RUN}.direct@supplyflow.invalid')
    s2, r2 = adm.save({**{k: v for k, v in of(du).items() if k not in ('actor_password', 'reason')}, 'position': 'Analista directo'}, du['id'], du['version']) if du else (0, {})
    check('guardado directo: actualización sin contraseña ni motivo → 200 (If-Match sigue exigido)', s2 == 200 and r2.get('position') == 'Analista directo', f'{s2} {r2}')
    _, logd = adm.get('/api/v1/audit-events?module=users&page_size=20')
    dd = json.dumps([e for e in logd.get('items', []) if e.get('subject_user_name') == 'Directo Sintético QA'], ensure_ascii=False)
    check('guardado directo: la bitácora registra el alta y la actualización con motivo automático',
          'Alta desde la ficha de Usuarios y roles (guardado directo, sin motivo escrito).' in dd and 'Actualización desde la ficha de Usuarios y roles (guardado directo, sin motivo escrito).' in dd, dd[:300])
    nm = payload(name='Admin Directo QA', email=f'qa.uw.{RUN}.madm@supplyflow.invalid', role='master_admin', access=True, password=f'Temporal-{RUN}-9x'); nm.pop('actor_password'); nm.pop('reason')
    s, r = adm.save(nm)
    check('guardado directo: nuevo Master Admin sin «persona distinta» → 422 DISTINCT_PERSON_REQUIRED (sin autoaprobación)', s == 422 and err(r) == 'DISTINCT_PERSON_REQUIRED'
          and f'qa.uw.{RUN}.madm@supplyflow.invalid' not in users(), f'{s} {r}')

    # --- contraseña definitiva (11 dic 2026): la persona inicia sesión de inmediato con la que escribe el Master Admin
    PEM = f'qa.uw.{RUN}.perm@supplyflow.invalid'; PERM = f'Definitiva{RUN}Qx'; PERM2 = f'Otra{RUN}Definitiva'; PERM3 = f'Tercera{RUN}Clave'; SECRETS.extend([PERM, PERM2, PERM3])
    PNAME = f'Definitiva Sintética QA {RUN}'
    pm = payload(name=PNAME, email=PEM, access=True, password=PERM, password_mode='permanent'); pm.pop('actor_password'); pm.pop('reason')
    s, r = adm.save({**pm, 'password_mode': 'forever'})
    check('modo de contraseña desconocido → 422 INVALID_USER (password_mode)', s == 422 and err(r) == 'INVALID_USER' and fld(r) == 'password_mode', f'{s} {r}')
    s, r = adm.save({**pm, 'password_mode': 'temporary'})
    check('contraseña temporal: ya no se registra → 422 INVALID_USER (password_mode) con la explicación, sin alta', s == 422 and fld(r) == 'password_mode'
          and 'definitiva' in r['error']['message'] and PEM not in users(), f'{s} {r}')
    # Sin restricciones de complejidad (11 dic 2026): una contraseña de 1 carácter, sin números o igual al correo se guarda y sirve
    # para entrar. Al terminar la cuenta queda sin acceso (no deja una cuenta activa con contraseña trivial en el sandbox).
    SEM = f'qa.uw.{RUN}.simple@supplyflow.invalid'; SIMPLE = 'Q'
    s, r = adm.save(payload(name=f'Simple Sintética QA {RUN}', email=SEM, access=True, password=SIMPLE))
    cs = S(SEM, SIMPLE)
    check('sin restricciones: contraseña de 1 carácter → 201 local_validated y entra (200)', s == 201 and r.get('credential_state') == 'local_validated' and cs.login_status == 200
          and cs.get('/api/v1/auth/me')[0] == 200, f'{s} {r} {cs.login_status}')
    su = users().get(SEM)
    s, r = adm.save({**of(su), 'password': 'sololetras'}, su['id'], su['version']) if su else (0, {})
    check('sin restricciones: solo letras → 200 y entra; la anterior ya no', s == 200 and S(SEM, 'sololetras').login_status == 200 and S(SEM, SIMPLE).login_status == 401, f'{s} {r}')
    su = users().get(SEM)
    s, r = adm.save({**of(su), 'password': SEM.upper()}, su['id'], su['version']) if su else (0, {})
    check('sin restricciones: igual al correo (contiene el usuario) → 200 y entra', s == 200 and S(SEM, SEM.upper()).login_status == 200, f'{s} {r}')
    su = users().get(SEM)
    s, r = adm.save({**of(su), 'access': False}, su['id'], su['version']) if su else (0, {})
    check('cuenta simple: queda sin acceso al terminar (200) y ya no entra', s == 200 and S(SEM, SEM.upper()).login_status == 401, f'{s} {r}')
    s, r = adm.save(pm)
    check('alta con contraseña definitiva: 201, credencial validada, sin vencimiento ni cambio pendiente, credential_mode permanent', s == 201 and r.get('credential_state') == 'local_validated'
          and r.get('credential_set') is True and r.get('temporary_password_expires_at') is None and r.get('temporary_password_set') is False and r.get('credential_mode') == 'permanent'
          and PERM not in json.dumps(r), json.dumps(r)[:400])
    c = S(PEM, PERM); st, me = c.get('/api/v1/auth/me')
    check('inicia sesión de inmediato con la definitiva (200 y /auth/me), sin pedir cambio', c.login_status == 200 and st == 200, f'{c.login_status} {c.login_body} {st}')
    pu = users().get(PEM)
    s, r = adm.save({**of(pu), 'password': PERM2, 'password_mode': 'permanent'}, pu['id'], pu['version']) if pu else (0, {})
    check('actualización con otra definitiva: 200, cierra su sesión; la anterior ya no entra y la nueva sí', s == 200 and r.get('credential_state') == 'local_validated' and r.get('sessions_revoked', 0) >= 1
          and r.get('credential_mode') == 'permanent' and c.get('/api/v1/auth/me')[0] == 401 and S(PEM, PERM).login_status == 401 and S(PEM, PERM2).login_status == 200, f'{s} {r}')
    pu = users().get(PEM)
    s, r = adm.save({k: v for k, v in {**of(pu), 'password': PERM3}.items() if k != 'password_mode'}, pu['id'], pu['version']) if pu else (0, {})
    check('sin el campo password_mode también es definitiva: local_validated y entra de inmediato', s == 200 and r.get('credential_state') == 'local_validated' and r.get('credential_mode') == 'permanent'
          and r.get('temporary_password_set') is False and S(PEM, PERM3).login_status == 200, f'{s} {r}')
    st, logp = adm.get('/api/v1/audit-events?module=users&page_size=50')
    pd = json.dumps([e for e in logp.get('items', []) if e.get('subject_user_name') == PNAME], ensure_ascii=False)
    check('bitácora: alta con credential_mode «permanent» y actualizaciones con permanent_credential (nunca temporal), sin contraseñas',
          'credential_mode' in pd and 'permanent' in pd and 'permanent_credential' in pd and 'temporary_credential' not in pd and not any(x in pd for x in (PERM, PERM2, PERM3)), pd[:300])

    # --- alta sin acceso (personal operativo) con fotografía, permisos y funciones
    P1 = png(48, 48, seed=int(RUN[-4:]) % 200); sha1 = hashlib.sha256(P1).hexdigest()
    p1 = payload(name='Operativo Sintético Uno', email=f'qa.uw.{RUN}.op@supplyflow.invalid', perms={**NOPERMS, 'purchase_order.prepare': True}, functions={**NOFN, 'buyer': True})
    k1 = str(uuid.uuid4())
    s, u1 = adm.save(p1, photo=(P1, 'foto.png', 'image/png'), key=k1)
    created.append(u1.get('id'))
    check('alta sin acceso: 201, sin contraseña, foto, permisos y función declarada registrados', s == 201 and u1.get('access_enabled') is False and u1.get('credential_set') is False
          and u1.get('photo') is True and u1.get('role_codes') == ['buyer'] and u1.get('version') == 1 and u1.get('credential_state') == 'reset_required'
          and {'purchase_order.prepare', 'function.buyer'} <= {o['code'] for o in u1.get('permission_overrides', []) if o['effect'] == 'allow'} and u1.get('replayed') is False, json.dumps(u1))
    s, r = adm.save(p1, photo=(P1, 'foto.png', 'image/png'), key=k1)
    check('reintento con la misma clave: 200 con la misma respuesta (replayed), sin duplicar', s == 200 and r.get('replayed') is True and r.get('id') == u1.get('id'), f'{s} {r}')
    s, r = adm.save({**p1, 'phone': '+52 833 111 1111'}, photo=(P1, 'foto.png', 'image/png'), key=k1)
    check('misma clave con otro contenido: 409 IDEMPOTENCY_CONFLICT', s == 409 and err(r) == 'IDEMPOTENCY_CONFLICT', f'{s} {r}')
    s, r = adm.save({**p1, 'email': p1['email'].upper()})
    check('correo repetido (sin distinguir mayúsculas): 409 EMAIL_TAKEN', s == 409 and err(r) == 'EMAIL_TAKEN' and fld(r) == 'email', f'{s} {r}')
    check('rol inexistente: 422 ROLE_UNKNOWN', err(adm.save(payload(email=f'qa.uw.{RUN}.r@supplyflow.invalid', role='rol_inexistente'))[1]) == 'ROLE_UNKNOWN')
    check('acceso sin contraseña: 422 PASSWORD_REQUIRED', err(adm.save(payload(email=f'qa.uw.{RUN}.r@supplyflow.invalid', access=True))[1]) == 'PASSWORD_REQUIRED')
    check('contraseña sin acceso: 422 PASSWORD_NOT_ALLOWED', err(adm.save(payload(email=f'qa.uw.{RUN}.r@supplyflow.invalid', password='Temporal-123'))[1]) == 'PASSWORD_NOT_ALLOWED')
    check('Master Admin nuevo con acceso sin confirmar persona distinta: 422 DISTINCT_PERSON_REQUIRED',
          err(adm.save(payload(email=f'qa.uw.{RUN}.r@supplyflow.invalid', role='master_admin', access=True, password='Temporal-123'))[1]) == 'DISTINCT_PERSON_REQUIRED')
    check('ninguna de las altas rechazadas quedó registrada', f'qa.uw.{RUN}.r@supplyflow.invalid' not in users())
    U = users(); l1 = U.get(p1['email'])
    check('la matriz (GET /users) muestra foto, sin contraseña, rol y excepciones', l1 and l1.get('photo') is True and l1.get('credential_set') is False and l1.get('version') == 1
          and l1.get('position') == 'Analista sintético' and l1.get('phone') == '+52 833 000 0000', json.dumps(l1))
    s, h, b = adm.raw(f"/api/v1/users/{u1['id']}/photo?v=1")
    check('fotografía (Master Admin): 200 image/png, privada, mismo SHA-256', s == 200 and h.get('Content-Type') == 'image/png' and 'no-store' in (h.get('Cache-Control') or '')
          and h.get('X-Content-Type-Options') == 'nosniff' and hashlib.sha256(b).hexdigest() == sha1, f'{s} {dict(h)}')
    check('fotografía sin sesión: 401; parámetro desconocido: 422; usuario inexistente: 404',
          anon.raw(f"/api/v1/users/{u1['id']}/photo")[0] == 401 and adm.raw(f"/api/v1/users/{u1['id']}/photo?x=1")[0] == 422 and adm.raw('/api/v1/users/00000000-0000-4000-8000-000000000000/photo')[0] == 404)
    if NONADMIN: check('fotografía de otra persona sin Master Admin: 403', o_s.raw(f"/api/v1/users/{u1['id']}/photo")[0] == 403)
    check('sin acceso no puede iniciar sesión', S(p1['email'], 'cualquier-cosa-123').login_status == 401)

    # --- alta con acceso y contraseña definitiva → entra de inmediato; después la cambia ella misma
    T1 = f'Inicial{uuid.uuid4().hex[:8]}Qa7'; SECRETS.append(T1)
    p2 = payload(name='Comprador Sintético Dos', email=f'qa.uw.{RUN}.buyer@supplyflow.invalid', access=True, password=T1, perms={**NOPERMS, 'customer_quote.prepare': True, 'customer_quote.review': True})
    s, u2 = adm.save(p2)
    created.append(u2.get('id'))
    check('alta con acceso: 201, contraseña definitiva (local_validated, sin vencimiento), sin foto, sin contraseña en la respuesta',
          s == 201 and u2.get('access_enabled') is True and u2.get('credential_set') is True and u2.get('credential_state') == 'local_validated' and u2.get('temporary_password_set') is False
          and u2.get('temporary_password_expires_at') is None and u2.get('photo') is False and T1 not in json.dumps(u2), json.dumps(u2))
    c = S(p2['email'], T1)
    check('login con la contraseña definitiva: 200 y /auth/me, sin pedir cambio', c.login_status == 200 and c.get('/api/v1/auth/me')[0] == 200, f'{c.login_status} {c.login_body}')
    N1 = f'Definitiva-{uuid.uuid4().hex[:8]}-2026'; SECRETS.append(N1)
    s, r = c.call('POST', '/api/v1/auth/password/change', {'email': p2['email'], 'current_password': T1, 'new_password': N1}, key=None)
    check('la persona cambia ella misma su contraseña («¿Cambiar contraseña?»): 200 y la anterior deja de servir', s == 200 and S(p2['email'], T1).login_status == 401, f'{s} {r}')
    c = S(p2['email'], N1); st, me = c.get('/api/v1/auth/me')
    check('inicia sesión con la definitiva; /auth/me con rol Comprador, sin foto y versión', c.login_status == 200 and st == 200 and [x['code'] for x in me['user']['roles']] == ['buyer']
          and me['user'].get('photo') is False and isinstance(me['user'].get('version'), int), f'{c.login_status} {me}')
    check('un comprador no consulta la escritura de usuarios: 403', c.get('/api/v1/users/write-status')[0] == 403 and c.save(payload())[0] == 403)
    check('la propia fotografía sin registrar: 404 PHOTO_NOT_FOUND', c.get(f"/api/v1/users/{u2['id']}/photo")[0] == 404)

    # --- actualización
    u2l = users()[p2['email']]; UP = f"/api/v1/users/{u2l['id']}"
    upd = of(u2l)
    body, ct = multipart(upd)
    check('actualizar sin If-Match: 428', adm.call('POST', UP, body, ctype=ct)[0] == 428)
    check('actualizar con versión vencida: 412 STALE_VERSION', err(adm.save(upd, u2l['id'], u2l['version'] + 5)[1]) == 'STALE_VERSION')
    check('actualizar usuario inexistente: 404', adm.save(upd, '00000000-0000-4000-8000-000000000000', 1)[0] == 404)
    check('actualizar con id no UUID: 404', adm.save(upd, 'no-uuid', 1)[0] == 404)
    s, r = adm.save(upd, u2l['id'], u2l['version'])
    check('sin cambios: 409 NO_CHANGES', s == 409 and err(r) == 'NO_CHANGES', f'{s} {r}')
    P2 = pil('JPEG', 3) or png(40, 40, 3); mime2 = 'image/jpeg' if P2[:3] == b'\xff\xd8\xff' else 'image/png'
    upd2 = {**upd, 'name': 'Comprador Sintético Dos Editado', 'position': 'Comprador sénior sintético', 'phone': '(833) 222-3344',
            'perms': {**upd['perms'], 'customer_quote.review': False, 'purchase_order.review': True}, 'functions': {**NOFN, 'preparer': True}}
    s, r2 = adm.save(upd2, u2l['id'], u2l['version'], photo=(P2, 'foto.jpg', mime2))
    check('actualizar ficha, foto, permisos y función: 200, versión +1, cambios listados, sesión conservada',
          s == 200 and r2.get('version') == u2l['version'] + 1 and set(r2.get('changed', [])) == {'name', 'position', 'phone', 'photo', 'permissions'} and r2.get('sessions_revoked') == 0
          and r2.get('photo') is True and c.get('/api/v1/auth/me')[0] == 200, json.dumps(r2))
    allow = {o['code'] for o in r2.get('permission_overrides', []) if o['effect'] == 'allow'}
    check('permisos guardados: quita «revisar cotización», agrega «revisar OC» y la función Preparó', allow == {'customer_quote.prepare', 'purchase_order.review', 'function.preparer'}, str(allow))
    s, h, b = c.raw(f"/api/v1/users/{u2l['id']}/photo?v={r2.get('version')}")
    check('la propia persona ve su fotografía (sin ser Master Admin)', s == 200 and h.get('Content-Type') == mime2 and hashlib.sha256(b).hexdigest() == hashlib.sha256(P2).hexdigest(), f'{s}')
    check('/auth/me ya indica que tiene fotografía', c.get('/api/v1/auth/me')[1].get('user', {}).get('photo') is True)
    W = pil('WEBP', 5)
    if W:
        s, r = adm.save({**upd2, 'phone': '8332223345'}, u2l['id'], r2['version'], photo=(W, 'foto.webp', 'image/webp'))
        check('fotografía WebP aceptada por contenido', s == 200 and r.get('photo') is True and 'photo' in r.get('changed', []), f'{s} {r}')
        r2 = r if s == 200 else r2
    # rol → Master Admin: persona distinta y revocación de sesiones
    cur = users()[p2['email']]
    s, r = adm.save({**of(cur), 'role': 'master_admin'}, cur['id'], cur['version'])
    check('cambiar a Master Admin sin confirmar persona distinta: 422 DISTINCT_PERSON_REQUIRED', s == 422 and err(r) == 'DISTINCT_PERSON_REQUIRED', f'{s} {r}')
    s, r = adm.save({**of(cur), 'role': 'master_admin', 'distinct_person': True}, cur['id'], cur['version'])
    check('cambiar el rol: 200, rol Master Admin y sesiones del usuario revocadas', s == 200 and r.get('role_codes') == ['master_admin'] and r.get('sessions_revoked', 0) >= 1
          and c.get('/api/v1/auth/me')[0] == 401, json.dumps(r))
    cur = users()[p2['email']]
    s, r = adm.save({**of(cur), 'role': 'buyer'}, cur['id'], cur['version'])
    check('regresar a Comprador: 200', s == 200 and r.get('role_codes') == ['buyer'], f'{s} {r}')
    # correo y contraseña nueva (definitiva), revocan sesiones
    c = S(p2['email'], N1); cur = users()[p2['email']]
    NEWMAIL = f'qa.uw.{RUN}.buyer2@supplyflow.invalid'; T2 = f'Nueva{uuid.uuid4().hex[:8]}Def9'; SECRETS.append(T2)
    s, r = adm.save({**of(cur), 'email': NEWMAIL, 'password': T2}, cur['id'], cur['version'])
    check('cambiar correo y fijar otra contraseña definitiva: 200, revoca sesiones, credencial validada', s == 200 and r.get('email') == NEWMAIL and r.get('credential_state') == 'local_validated'
          and set(r.get('changed', [])) == {'email', 'password'} and c.get('/api/v1/auth/me')[0] == 401 and T2 not in json.dumps(r), json.dumps(r))
    check('el correo anterior ya no inicia sesión; el nuevo entra de inmediato con la nueva', S(p2['email'], N1).login_status == 401 and S(NEWMAIL, T2).login_status == 200)
    cur = users()[NEWMAIL]
    s, r = adm.save({**of(cur), 'phone': '+52 833 999 0000'}, cur['id'], cur['version'])
    check('editar sin escribir contraseña conserva la definitiva (sigue entrando)', s == 200 and r.get('credential_state') == 'local_validated' and S(NEWMAIL, T2).login_status == 200, f'{s} {r}')
    # estatus y acceso
    cur = users()[NEWMAIL]
    s, r = adm.save({**of(cur), 'status': 'blocked'}, cur['id'], cur['version'])
    check('bloquear: 200, estatus blocked (persona activa)', s == 200 and r.get('status') == 'blocked' and r.get('person_active') is True, f'{s} {r}')
    check('bloqueado no inicia sesión', S(NEWMAIL, T2).login_status == 401)
    cur = users()[NEWMAIL]
    s, r = adm.save({**of(cur), 'access': False, 'password': 'Otra-Definitiva-1'}, cur['id'], cur['version'])
    check('quitar acceso con contraseña: 422 PASSWORD_NOT_ALLOWED', s == 422 and err(r) == 'PASSWORD_NOT_ALLOWED', f'{s} {r}')
    s, r = adm.save({**of(cur), 'access': False, 'status': 'inactive', 'remove_photo': True}, cur['id'], cur['version'])
    check('inactivar, quitar acceso y fotografía: 200, persona inactiva, sin foto', s == 200 and r.get('access_enabled') is False and r.get('status') == 'inactive'
          and r.get('person_active') is False and r.get('photo') is False, f'{s} {r}')
    check('sin fotografía: 404', adm.raw(f"/api/v1/users/{cur['id']}/photo")[0] == 404)
    cur = users()[NEWMAIL]
    s, r = adm.save({**of(cur), 'access': True, 'status': 'active'}, cur['id'], cur['version'])
    check('reactivar acceso con su contraseña definitiva guardada: 200 sin escribir otra, y vuelve a entrar con ella', s == 200 and r.get('access_enabled') is True
          and r.get('credential_state') == 'local_validated' and S(NEWMAIL, T2).login_status == 200, f'{s} {r}')
    cur = users()[NEWMAIL]
    s, r = adm.save({**of(cur), 'access': False, 'status': 'inactive'}, cur['id'], cur['version'])
    check('se deja inactivo y sin acceso de nuevo', s == 200 and r.get('access_enabled') is False, f'{s} {r}')

    # --- la propia cuenta
    me = users()[USER]
    mine = {**of(me), 'position': me.get('position') or 'Administración sintética'}
    s, r = adm.save({**mine, 'role': 'buyer'}, me['id'], me['version'])
    check('propia cuenta: cambiar el rol → 409 SELF_NOT_ALLOWED', s == 409 and err(r) == 'SELF_NOT_ALLOWED', f'{s} {r}')
    s, r = adm.save({**mine, 'perms': {**mine['perms'], 'purchase_order.authorize': not mine['perms']['purchase_order.authorize']}}, me['id'], me['version'])
    check('propia cuenta: cambiar permisos → 409 SELF_NOT_ALLOWED', s == 409 and err(r) == 'SELF_NOT_ALLOWED', f'{s} {r}')
    s, r = adm.save({**mine, 'access': True, 'password': 'Nueva-Para-Mi-1'}, me['id'], me['version'])
    check('propia cuenta: fijarse contraseña → 409 SELF_NOT_ALLOWED', s == 409 and err(r) == 'SELF_NOT_ALLOWED', f'{s} {r}')
    old_phone = mine['phone']
    s, r = adm.save({**mine, 'phone': '+52 833 444 5566'}, me['id'], me['version'])
    check('propia cuenta: cambiar teléfono → 200, sin revocar la sesión', s == 200 and r.get('sessions_revoked') == 0 and adm.get('/api/v1/auth/me')[0] == 200, f'{s} {r}')
    me = users()[USER]
    s, r = adm.save({**of(me), 'phone': old_phone}, me['id'], me['version'])  # el puesto ya quedó registrado
    check('propia cuenta: teléfono restaurado', s == 200 and (r.get('phone') or '') == old_phone, f'{s} {r}')

    # --- bitácora sin secretos
    st, log = adm.get('/api/v1/audit-events?module=users&page_size=50')
    acts = [x['action'] for x in log.get('items', [])]; dump = json.dumps(log, ensure_ascii=False)
    check('bitácora: users.create y users.update registrados', {'users.create', 'users.update'} <= set(acts), str(acts[:12]))
    check('bitácora sin contraseñas, hashes ni la contraseña del administrador', not any(x in dump for x in SECRETS + [PASSWORD]) and '$argon2id$' not in dump)
except Exception:
    import traceback; check('la prueba terminó sin excepción', False, traceback.format_exc()[-700:])
finally:
    # Los usuarios creados quedan sin acceso e «Inactivo» (no se eliminan: no hay borrado).
    for email in [f'qa.uw.{RUN}.op@supplyflow.invalid', f'qa.uw.{RUN}.direct@supplyflow.invalid', f'qa.uw.{RUN}.perm@supplyflow.invalid']:
        u = users().get(email)
        if u and (u['status'] != 'inactive' or u['access_enabled']):
            adm.save({**of(u), 'status': 'inactive', 'access': False}, u['id'], u['version'])
    adm.logout()

w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d[:400]}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nUsuarios · alta y actualización (HTTP): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
