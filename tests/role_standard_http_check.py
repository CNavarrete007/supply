#!/usr/bin/env python3
"""Usuarios y roles · los 4 roles del diseño original (11 dic 2026, autorizado por el usuario: «Renombrar y crear» y «Sí, con
respaldo»): GET /api/v1/roles/standard (plan) y POST /api/v1/roles/standard/apply. ESCRIBE roles y usuarios: úsese SOLO contra la
base sintética (exige SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD para devolver la base sintética a su estado al terminar).

Prepara un rol «consulta» escrito en minúsculas con otro código (para comprobar la localización por nombre) y verifica:
  - guardas: 401, 403 (rol sin configuración), CSRF, 415, 422 (parámetros, motivo, campos), 428 sin versión, 412 con versión vieja,
    reautenticación; conflicto (otro rol con uno de los 4 nombres) → 409 STANDARD_ROLE_CONFLICT sin cambios;
  - plan: Master Admin y Comprador se renombran (por código), Operaciones se crea, Consulta se localiza por nombre;
  - aplicación: una transacción; nombres, descripciones y secciones exactamente como en las capturas del sistema original; los
    códigos y los usuarios no cambian; idempotencia (repetición y conflicto de clave); un segundo intento → 422 NO_CHANGES;
  - acceso efectivo: Compras (17 secciones, guarda), Operaciones (11 secciones, guarda; sin Cotizaciones ni OC) y Consulta (17
    secciones, solo consulta); Usuarios y roles sigue siendo solo de Master Admin; «Administrador» conserva su nombre al editar;
  - bitácora roles.standard con motivo y sin contraseñas.
Al terminar: usuarios sintéticos eliminados (o bloqueados y sin el rol), roles creados eliminados y, con SF_ROOT_SQL_CMD, Master Admin y
Comprador vuelven a su nombre, descripción y configuración anteriores (estado sintético original).
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD='...' [SF_NONADMIN_USER=<correo>] python3 tests/role_standard_http_check.py
"""
import http.cookiejar, io, json, os, re, subprocess, sys, time, traceback, urllib.error, urllib.request, uuid
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', ''); ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1' or not ROOT_SQL:
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = time.strftime('%m%d%H%M%S')
REASON = f'Prueba sintética {RUN}: aplicar los 4 roles del diseño original.'
SECTIONS = ['inicioDashboard', 'flujoProceso', 'clientes', 'proveedores', 'suministrosProveedores', 'contratista', 'solicitudRequisicion', 'gestionContratista',
            'cotizacionesComparativo', 'ordenesCompra', 'recepcionEntrega', 'factura', 'serviciosOperativos', 'automatizacionIA', 'matrizGeneral', 'reportes',
            'ayudaInstructivo', 'usuariosRoles', 'configuracion']
NOT_ADMIN = [k for k in SECTIONS if k not in ('usuariosRoles', 'configuracion')]
OPS = ['inicioDashboard', 'flujoProceso', 'clientes', 'solicitudRequisicion', 'gestionContratista', 'recepcionEntrega', 'factura', 'serviciosOperativos',
       'matrizGeneral', 'reportes', 'ayudaInstructivo']
EXPECTED = {  # capturas del sistema original (Apps Script) compartidas por el usuario
    'master_admin': ('Administrador', 'Acceso total al sistema, configuración, usuarios y roles.', SECTIONS, True, True),
    'buyer': ('Compras', 'Gestiona clientes, proveedores, cotizaciones, órdenes y seguimiento de compras.', NOT_ADMIN, True, False),
    'operaciones': ('Operaciones', 'Gestiona requisiciones, validación, recepción, entrega y trazabilidad operativa.', OPS, True, False),
}
CONSULTA = ('Consulta', 'Consulta información y reportes sin modificar registros.', NOT_ADMIN, False, False)
MANAGED = lambda codes: sorted(c for c in codes if c.startswith('section.') or c in ('role.edit_records', 'role.manage_users'))


def root_sql(sql):
    out = subprocess.run(ROOT_SQL, shell=True, input=sql, capture_output=True, text=True)
    if out.returncode != 0: raise RuntimeError('SF_ROOT_SQL_CMD falló (código %d)' % out.returncode)
    return out.stdout
q = lambda v: 'NULL' if v is None else "'" + str(v).replace('\\', '\\\\').replace("'", "''") + "'"


def multipart(payload):
    bnd = 'sfqa' + uuid.uuid4().hex; out = io.BytesIO()
    out.write(f'--{bnd}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n'.encode() + json.dumps(payload).encode() + b'\r\n')
    out.write(f'--{bnd}--\r\n'.encode())
    return out.getvalue(), f'multipart/form-data; boundary={bnd}'


class S:
    def __init__(self, email=None, password=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.login_status = None
        if email: self.login_status, _ = self.call('POST', '/api/v1/auth/login', {'email': email, 'password': password or PASSWORD}, key=None)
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
        except urllib.error.HTTPError as e:
            try: return e.code, json.loads(e.read() or b'{}')
            except ValueError: return e.code, {}
    def logout(self):
        try: self.call('POST', '/api/v1/auth/logout', {}, key=None)
        except Exception: pass


err = lambda r: (r.get('error') or {}).get('code'); msg = lambda r: (r.get('error') or {}).get('message') or ''; fld = lambda r: (r.get('error') or {}).get('field')
def role_body(name, on, edit, description='Rol sintético de la prueba de los 4 roles.'):
    return {'name': name, 'description': description, 'can_edit': edit, 'can_manage_users': False, 'sections': {k: k in on for k in SECTIONS},
            'reason': REASON, 'actor_password': PASSWORD}
NOPERMS = {'customer_quote.prepare': False, 'customer_quote.review': False, 'customer_quote.authorize': False, 'purchase_order.prepare': False, 'purchase_order.review': False, 'purchase_order.authorize': False}
NOFN = {'buyer': False, 'preparer': False, 'authorizer': False}
USER_PW = 'std' + uuid.uuid4().hex[:6]
def user_body(email, role, **kw):
    p = {'name': f'Persona Roles {RUN}', 'email': email, 'position': 'Analista sintético', 'phone': '+52 833 000 0000', 'role': role, 'status': 'active',
         'access': True, 'password': USER_PW, 'functions': dict(NOFN), 'perms': dict(NOPERMS), 'remove_photo': False, 'distinct_person': False}
    p.update(kw); return p

adm = S(USER)
def roles(): return {r['code']: r for r in adm.get('/api/v1/roles')[1].get('items', [])}
def plan(): return adm.get('/api/v1/roles/standard')
def apply(version, key='new', who=None, **kw):
    b = {'reason': REASON, 'actor_password': PASSWORD}; b.update(kw)
    return (who or adm).call('POST', '/api/v1/roles/standard/apply', b, key=key, ifm=version)
def find_user(email):
    page = 1
    while True:
        s, r = adm.get(f'/api/v1/users?page={page}')
        for u in r.get('items', []):
            if u['email'].lower() == email.lower(): return u
        if not r.get('items') or page * 50 >= r.get('total', 0): return None
        page += 1
def access(sess):
    s, me = sess.get('/api/v1/auth/me'); return s, (me.get('user') or {}).get('access') or {}

created_roles, created_users = [], []
snapshot = {}
CQ = f'qa_std_{RUN}'                      # rol que se renombra «consulta» (se localiza por nombre)
try:
    check('sesión del administrador sintético', adm.login_status == 200, adm.login_status)
    before = roles()
    snapshot = {c: before[c] for c in ('master_admin', 'buyer') if c in before}
    check('punto de partida sintético: Master Admin y Comprador, sin Operaciones ni Consulta', set(snapshot) == {'master_admin', 'buyer'}
          and not any(c in before for c in ('operaciones', 'consulta')) and not any(r['name'].lower() in ('operaciones', 'consulta', 'compras', 'administrador') for r in before.values()),
          sorted((c, r['name']) for c, r in before.items()))

    # --- guardas
    s, r = S().get('/api/v1/roles/standard')
    check('plan sin sesión → 401', s == 401, f'{s} {r}')
    if NONADMIN:
        o = S(NONADMIN)
        s, r = o.get('/api/v1/roles/standard')
        check('plan con rol sin Master Admin → 403', s == 403 and err(r) == 'FORBIDDEN', f'{s} {r}')
        s, r = apply('0' * 16, who=o)
        check('aplicar con rol sin Master Admin → 403', s == 403 and err(r) == 'FORBIDDEN', f'{s} {r}')
        o.logout()
    s, r = adm.get('/api/v1/roles/standard?x=1')
    check('plan con parámetros → 422', s == 422 and err(r) == 'INVALID_REQUEST', f'{s} {r}')

    # rol con otro código y nombre «consulta» (minúsculas): debe localizarse por nombre
    s, r = adm.call('POST', '/api/v1/roles', role_body(f'QA Std {RUN}', ['clientes'], False))
    if s in (200, 201): created_roles.append(CQ)
    check('preparación: rol sintético con otro código', s == 201 and r.get('code') == CQ, f'{s} {r}')
    s, r = adm.call('POST', f'/api/v1/roles/{CQ}', role_body('consulta', ['clientes'], False), ifm=r.get('version'))
    check('preparación: renombrado a «consulta» (minúsculas)', s == 200 and r.get('name') == 'consulta', f'{s} {r}')

    s, p = plan()
    t = {x['key']: x for x in p.get('targets', [])}
    check('plan: 200 con versión, 4 roles, sin conflictos y aplicable', s == 200 and re.fullmatch(r'[a-f0-9]{16}', p.get('version', '')) and list(t) == ['administrador', 'compras', 'operaciones', 'consulta']
          and p.get('conflicts') == [] and p.get('can_apply') is True and p.get('applied') is False and p.get('changes') == 4, f'{s} {p}')
    check('plan: Master Admin → «Administrador» (por código, se actualiza)', t.get('administrador', {}).get('code') == 'master_admin' and t['administrador']['matched_by'] == 'code'
          and t['administrador']['action'] == 'update' and t['administrador']['name_before'] == snapshot['master_admin']['name'], t.get('administrador'))
    check('plan: Comprador (buyer) → «Compras» (por código) con sus usuarios', t.get('compras', {}).get('code') == 'buyer' and t['compras']['matched_by'] == 'code'
          and t['compras']['action'] == 'update' and t['compras']['users'] == snapshot['buyer']['users'] and t['compras']['users'] > 0, t.get('compras'))
    check('plan: «Operaciones» se crea con el código operaciones', t.get('operaciones', {}).get('action') == 'create' and t['operaciones']['code'] == 'operaciones'
          and t['operaciones']['matched_by'] is None and sorted(t['operaciones']['config']['sections']) == sorted(OPS), t.get('operaciones'))
    check('plan: «Consulta» se localiza por nombre (sin distinguir mayúsculas) y conserva su código', t.get('consulta', {}).get('code') == CQ and t['consulta']['matched_by'] == 'name'
          and t['consulta']['action'] == 'update' and t['consulta']['config']['can_edit'] is False, t.get('consulta'))
    check('plan: los usuarios afectados son los de Master Admin y Compras', p.get('users_affected') == snapshot['master_admin']['users'] + snapshot['buyer']['users'], p.get('users_affected'))
    V = p.get('version')

    s, r = adm.call('POST', '/api/v1/roles/standard/apply', {'reason': REASON, 'actor_password': PASSWORD}, ifm=V, csrf=False)
    check('aplicar sin CSRF → 403 CSRF_INVALID', s == 403 and err(r) == 'CSRF_INVALID', f'{s} {r}')
    s, r = adm.call('POST', '/api/v1/roles/standard/apply', json.dumps({'reason': REASON, 'actor_password': PASSWORD}).encode(), ifm=V, ctype='text/plain')
    check('aplicar sin JSON → 415', s == 415 and err(r) == 'JSON_REQUIRED', f'{s} {r}')
    s, r = apply(None)
    check('aplicar sin versión del plan → 428 VERSION_REQUIRED', s == 428 and err(r) == 'VERSION_REQUIRED', f'{s} {r}')
    s, r = apply(V, key=None)
    check('aplicar sin Idempotency-Key → 422', s == 422 and err(r) == 'IDEMPOTENCY_REQUIRED', f'{s} {r}')
    s, r = apply(V, reason='corto')
    check('aplicar con motivo corto → 422 (reason)', s == 422 and err(r) == 'INVALID_ROLE' and fld(r) == 'reason', f'{s} {r}')
    s, r = apply(V, extra=True)
    check('aplicar con campo no admitido → 422', s == 422 and err(r) == 'INVALID_ROLE', f'{s} {r}')
    s, r = apply('0' * 16)
    check('aplicar con versión vieja → 412 STALE_VERSION', s == 412 and err(r) == 'STALE_VERSION', f'{s} {r}')
    s, r = apply(V, actor_password='contraseña-incorrecta-QA')
    check('contraseña del administrador incorrecta → 403 REAUTH_FAILED', s == 403 and err(r) == 'REAUTH_FAILED', f'{s} {r}')
    check('tras los rechazos nada cambió (misma versión del plan)', plan()[1].get('version') == V)

    # --- conflicto: otro rol con el nombre «Operaciones» además del código operaciones
    s1, a = adm.call('POST', '/api/v1/roles', role_body('Operaciones', ['clientes'], False))
    if s1 in (200, 201): created_roles.append('operaciones')
    s2, b = adm.call('POST', '/api/v1/roles', role_body(f'QA Std {RUN} B', ['clientes'], False))
    if s2 in (200, 201): created_roles.append(f'qa_std_{RUN}_b')
    s3, a = adm.call('POST', '/api/v1/roles/operaciones', role_body(f'QA Std {RUN} Ops', ['clientes'], False), ifm=a.get('version'))
    s4, b = adm.call('POST', f'/api/v1/roles/qa_std_{RUN}_b', role_body('OPERACIONES', ['clientes'], False), ifm=b.get('version'))
    check('preparación del conflicto (código operaciones con otro nombre y otro rol llamado «OPERACIONES»)', (s1, s2, s3, s4) == (201, 201, 200, 200), (s1, s2, s3, s4))
    s, pc = plan()
    conf = pc.get('conflicts', [])
    check('plan con conflicto: no aplicable y lo describe', s == 200 and pc.get('can_apply') is False and any(c['type'] == 'name' and c['code'] == f'qa_std_{RUN}_b' and c['target'] == 'Operaciones' for c in conf), pc)
    s, r = apply(pc.get('version'))
    check('aplicar con conflicto → 409 STANDARD_ROLE_CONFLICT con el detalle, sin cambios', s == 409 and err(r) == 'STANDARD_ROLE_CONFLICT' and r['error'].get('conflicts')
          and roles()['master_admin']['name'] == snapshot['master_admin']['name'], f'{s} {r}')
    for code in ('operaciones', f'qa_std_{RUN}_b'):
        rr = roles().get(code)
        s, d = adm.call('DELETE', f'/api/v1/roles/{code}', {'reason': REASON, 'actor_password': PASSWORD, 'confirm_name': rr['name']}, ifm=rr['version'])
        if s == 200: created_roles.remove(code)
        check(f'se retira el rol del conflicto {code}', s == 200, f'{s} {d}')
    check('sin el conflicto el plan vuelve a la versión revisada', plan()[1].get('version') == V)

    # --- aplicar
    KEY = str(uuid.uuid4())
    s, r = apply(V, key=KEY)
    if s == 200: created_roles.append('operaciones')
    ch = {c['role']: c for c in r.get('changed', [])}
    check('aplicar → 200 con los 4 cambios', s == 200 and r.get('replayed') is False and set(ch) == {'master_admin', 'buyer', 'operaciones', CQ}, f'{s} {r}')
    check('cambios: renombres con antes/después; Operaciones creada; Consulta localizada por nombre', ch.get('master_admin', {}).get('name') == {'before': snapshot['master_admin']['name'], 'after': 'Administrador'}
          and ch.get('buyer', {}).get('name', {}).get('after') == 'Compras' and ch.get('operaciones', {}).get('action') == 'create' and ch.get(CQ, {}).get('matched_by') == 'name', ch)
    check('después: plan aplicado, nada pendiente', r.get('plan', {}).get('applied') is True and r['plan'].get('can_apply') is False
          and all(x['action'] == 'none' for x in r['plan'].get('targets', [])), r.get('plan'))
    s2, r2 = apply(V, key=KEY)
    check('misma clave → repetición (replayed) sin aplicar de nuevo', s2 == 200 and r2.get('replayed') is True and r2.get('changed') == r.get('changed'), f'{s2} {r2.get("replayed")}')
    s2, r2 = apply(V, key=KEY, reason='Otro motivo distinto para la misma clave.')
    check('misma clave con otro cuerpo → 409', s2 == 409 and err(r2) == 'IDEMPOTENCY_CONFLICT', f'{s2} {r2}')
    s2, p2 = plan()
    s3, r3 = apply(p2.get('version'))
    check('segundo intento con el plan nuevo → 422 NO_CHANGES', s3 == 422 and err(r3) == 'NO_CHANGES', f'{s3} {r3}')

    after = roles()
    for code, (name, desc, on, edit, manage) in list(EXPECTED.items()) + [(CQ, CONSULTA)]:
        x = after.get(code, {}); cfg = x.get('config', {})
        check(f'rol {code}: «{name}», descripción y secciones del diseño original', x.get('name') == name and x.get('description') == desc
              and sorted(k for k, v in cfg.get('sections', {}).items() if v) == sorted(on) and cfg.get('can_edit') is edit and cfg.get('can_manage_users') is manage,
              {k: x.get(k) for k in ('name', 'description', 'config')})
    check('los códigos y los usuarios no cambian', after['master_admin']['users'] == snapshot['master_admin']['users'] and after['buyer']['users'] == snapshot['buyer']['users']
          and after['master_admin'].get('is_system') is True, {c: (after[c]['users'], after[c]['is_system']) for c in ('master_admin', 'buyer')})
    check('se conservan los códigos no administrados de Master Admin', [p['code'] for p in after['master_admin']['permissions'] if p['code'] not in MANAGED([p['code']])]
          == [p['code'] for p in snapshot['master_admin']['permissions'] if p['code'] not in MANAGED([p['code']])], after['master_admin']['permissions'])
    s, r = adm.call('POST', '/api/v1/roles/master_admin', {**role_body('Master Admin', SECTIONS, True), 'can_manage_users': True}, ifm=after['master_admin']['version'])
    check('«Administrador» es rol del sistema: conserva su nuevo nombre (422 SYSTEM_ROLE_NAME)', s == 422 and err(r) == 'SYSTEM_ROLE_NAME', f'{s} {r}')

    # --- acceso efectivo
    if NONADMIN:
        o = S(NONADMIN)
        s, acc = access(o)
        check('/auth/me Compras: 17 secciones (sin Usuarios y roles ni Configuración), guarda, configurado', s == 200 and acc.get('master') is False
              and sorted(acc.get('sections', [])) == sorted(NOT_ADMIN) and acc.get('can_edit') is True and acc.get('configured') is True, acc)
        bad = [(p, st) for p in ('/api/v1/purchase-orders', '/api/v1/quotes/rfqs', '/api/v1/catalogs/suppliers', '/api/v1/analytics/overview', '/api/v1/reception/matrix', '/api/v1/invoices')
               for st in [o.get(p)[0]] if st != 200]
        check('Compras: OC, Cotizaciones, Proveedores, Dashboard, Recepción y Factura → 200', not bad, bad)
        bad = [(p, st) for p in ('/api/v1/settings', '/api/v1/roles', '/api/v1/audit-events') for st in [o.get(p)[0]] if st != 403]
        check('Compras: Configuración y Usuarios y roles → 403', not bad, bad)
        s, r = o.call('POST', '/api/v1/catalogs/clients', {'code': 'QA-NO'})
        check('Compras guarda en Clientes (la validación se alcanza: 422)', s == 422, f'{s} {r}')
        s, r = apply(p2.get('version'), who=o)
        check('Compras no aplica roles (403)', s == 403, f'{s} {r}')
        o.logout()

    EO, EC = f'qa.std.{RUN}.ops@supplyflow.invalid', f'qa.std.{RUN}.con@supplyflow.invalid'
    for email, code in ((EO, 'operaciones'), (EC, CQ)):
        body, ct = multipart(user_body(email, code, name=f'Persona Roles {RUN} {code[:4]}'))
        s, r = adm.call('POST', '/api/v1/users', body, ctype=ct)
        if s in (200, 201): created_users.append(email)
        check(f'alta del usuario sintético con el rol {code}', s == 201 and r.get('role_codes') == [code], f'{s} {r}')
    uo = S(EO, USER_PW)
    s, acc = access(uo)
    check('/auth/me Operaciones: sus 11 secciones y guarda', s == 200 and sorted(acc.get('sections', [])) == sorted(OPS) and acc.get('can_edit') is True and acc.get('configured') is True, acc)
    bad = [(p, st) for p in ('/api/v1/reception/matrix', '/api/v1/invoices', '/api/v1/services/matrix', '/api/v1/analytics/process-flow', '/api/v1/catalogs/clients',
                             '/api/v1/contractor-management/validations', '/api/v1/recovery/matrix', '/api/v1/analytics/overview') for st in [uo.get(p)[0]] if st != 200]
    check('Operaciones: Recepción, Factura, Servicios, Flujo, Clientes, Gestión, Requisiciones y Dashboard → 200', not bad, bad)
    bad = [(p, st) for p in ('/api/v1/quotes/rfqs', '/api/v1/purchase-orders', '/api/v1/catalogs/suppliers', '/api/v1/settings', '/api/v1/roles') for st in [uo.get(p)[0]] if st != 403]
    check('Operaciones: Cotizaciones, OC, Proveedores, Configuración y Usuarios y roles → 403', not bad, bad)
    s, r = uo.call('POST', '/api/v1/catalogs/clients', {'code': 'QA-NO'})
    check('Operaciones guarda en Clientes (la validación se alcanza: 422)', s == 422, f'{s} {r}')
    uo.logout()
    uc = S(EC, USER_PW)
    s, acc = access(uc)
    check('/auth/me Consulta: 17 secciones, sin edición', s == 200 and sorted(acc.get('sections', [])) == sorted(NOT_ADMIN) and acc.get('can_edit') is False, acc)
    bad = [(p, st) for p in ('/api/v1/purchase-orders', '/api/v1/quotes/rfqs', '/api/v1/analytics/overview', '/api/v1/invoices') for st in [uc.get(p)[0]] if st != 200]
    check('Consulta: consulta OC, Cotizaciones, Dashboard y Factura (200)', not bad, bad)
    s, r = uc.call('POST', '/api/v1/catalogs/clients', {'code': 'QA-NO'})
    check('Consulta no guarda: 403 «solo consulta»', s == 403 and 'solo consulta' in msg(r), f'{s} {r}')
    s, r = uc.get('/api/v1/settings')
    check('Consulta: Configuración → 403', s == 403, f'{s} {r}')
    uc.logout()

    _, ev = adm.get('/api/v1/audit-events?page=1&page_size=50&module=roles&action=roles.standard')
    mine = [e for e in ev.get('items', []) if REASON in json.dumps(e.get('changes'), ensure_ascii=False)]
    raw = json.dumps(mine, ensure_ascii=False)
    full = root_sql(f"SELECT changes_json FROM audit_events WHERE action_code='roles.standard' AND changes_json LIKE {q('%' + REASON + '%')} ORDER BY id DESC LIMIT 1;")
    check('bitácora roles.standard: una entrada con motivo, los 4 roles y sin contraseñas', len(mine) == 1 and '"operaciones"' in full and f'"{CQ}"' in full
          and '"master_admin"' in full and PASSWORD not in raw + full and 'actor_password' not in raw + full, len(mine))
except Exception:
    check('ejecución sin excepciones', False, traceback.format_exc())
finally:
    for email in created_users:
        try:
            u = find_user(email)
            if not u: continue
            s, r = adm.call('POST', f"/api/v1/users/{u['id']}/status", {'action': 'delete', 'reason': REASON, 'actor_password': PASSWORD, 'confirm_email': email}, ifm=u['version'])
            if s != 200:  # con historial (inició sesión): sin acceso, bloqueado y con el rol buyer para poder retirar los roles sintéticos
                body, ct = multipart(user_body(email, 'buyer', name=u['name'], access=False, password='', status='blocked'))
                s, r = adm.call('POST', f"/api/v1/users/{u['id']}", body, ifm=u['version'], ctype=ct)
            check(f'limpieza del usuario {email.split("@")[0]}', s == 200, f'{s} {r}')
        except Exception:
            check('limpieza de usuarios', False, traceback.format_exc())
    for code in created_roles:
        try:
            r = roles().get(code)
            if not r: continue
            s, d = adm.call('DELETE', f'/api/v1/roles/{code}', {'reason': REASON, 'actor_password': PASSWORD, 'confirm_name': r['name']}, ifm=r['version'])
            check(f'limpieza del rol {code}', s == 200, f'{s} {d}')
        except Exception:
            check('limpieza de roles', False, traceback.format_exc())
    try:  # estado sintético original de Master Admin y Comprador (nombre, descripción y códigos administrados)
        sql = []
        for code, r in snapshot.items():
            sql.append(f"UPDATE roles SET name={q(r['name'])},description={q(r['description'])} WHERE code={q(code)};")
            sql.append("DELETE rp FROM role_permissions rp JOIN roles r ON r.id=rp.role_id AND r.organization_id=rp.organization_id JOIN permissions p ON p.id=rp.permission_id "
                       f"WHERE r.code={q(code)} AND (p.code LIKE 'section.%' OR p.code IN ('role.edit_records','role.manage_users'));")
            keep = MANAGED(p['code'] for p in r['permissions'])
            if keep:
                sql.append("INSERT INTO role_permissions (organization_id,role_id,permission_id) SELECT r.organization_id,r.id,p.id FROM roles r JOIN permissions p "
                           f"WHERE r.code={q(code)} AND p.code IN ({','.join(q(c) for c in keep)});")
        if sql:
            root_sql('\n'.join(sql))
            now = roles()
            check('base sintética restaurada (Master Admin y Comprador como antes)', all(now[c]['version'] == snapshot[c]['version'] for c in snapshot), {c: now[c]['name'] for c in snapshot})
    except Exception:
        check('restauración de la base sintética', False, traceback.format_exc())
    adm.logout()

fails = [r for r in results if not r[1]]
for n, ok, d in results:
    print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f' :: {d}'))
print(f'{len(results) - len(fails)}/{len(results)} PASS')
sys.exit(1 if fails else 0)
