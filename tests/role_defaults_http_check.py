#!/usr/bin/env python3
"""Usuarios y roles · roles del sistema original PREDETERMINADOS y «Administrador» = Master Admin (14 dic 2026, autorizado por el usuario:
«que por default ya vayan marcadas las casillas para cada rol… Master Admin y Administrador vienen siendo lo mismo, así que elimina del
catálogo de roles "Master Admin"»). ESCRIBE roles y usuarios sintéticos: úsese SOLO contra la base sintética (SF_SYNTHETIC_WRITES=1 y
SF_ROOT_SQL_CMD para sembrar los 4 roles importados con legacy_id 'qa-legacy-*'; tests/tools/legacy_roles_seed.py se niega si encuentra
roles importados reales).

Verifica: GET /roles con la configuración predeterminada (19/17/11/17), «Administrador» con acceso total y Master Admin integrado a él
(merged_into, nombre visible «Administrador» en /auth/me y en /users); código reservado; un usuario por rol con /auth/me, lecturas 200
en sus secciones y 403 fuera de ellas, Consulta «solo consulta» al guardar; el usuario Administrador hace operaciones de Master Admin
(Usuarios y roles) y aparece como contacto de compras de las RFQ; alta de un Administrador exige «persona distinta»; la configuración
registrada manda sobre la predeterminada; Administrador conserva edición/administración y no se elimina. Al terminar, los usuarios
quedan eliminados lógicamente (o bloqueados, sin acceso y con el rol Comprador, si ya tienen historial) y los roles sintéticos se quitan.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD='...' python3 tests/role_defaults_http_check.py
"""
import http.cookiejar, io, json, os, re, subprocess, sys, time, traceback, urllib.error, urllib.request, uuid
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1' or not os.environ.get('SF_ROOT_SQL_CMD'):
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD.'); sys.exit(2)
SEED = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tools', 'legacy_roles_seed.py')
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = time.strftime('%m%d%H%M%S'); REASON = 'Prueba sintética de los roles predeterminados del sistema original.'
SECTIONS = ['inicioDashboard', 'flujoProceso', 'clientes', 'proveedores', 'suministrosProveedores', 'contratista', 'solicitudRequisicion', 'gestionContratista',
            'cotizacionesComparativo', 'ordenesCompra', 'recepcionEntrega', 'factura', 'serviciosOperativos', 'automatizacionIA', 'matrizGeneral', 'reportes',
            'ayudaInstructivo', 'usuariosRoles', 'configuracion']
STAFF = [k for k in SECTIONS if k not in ('usuariosRoles', 'configuracion')]
OPER = ['inicioDashboard', 'flujoProceso', 'clientes', 'solicitudRequisicion', 'gestionContratista', 'recepcionEntrega', 'factura', 'serviciosOperativos', 'matrizGeneral',
        'reportes', 'ayudaInstructivo']
EXPECT = {'legacy_role_admin': (SECTIONS, True, True), 'legacy_role_compras': (STAFF, True, False), 'legacy_role_operaciones': (OPER, True, False),
          'legacy_role_consulta': (STAFF, False, False)}
ZERO = '00000000-0000-4000-8000-000000000000'


def seed(action):
    out = subprocess.run([sys.executable, '-I', SEED, action], capture_output=True, text=True, env=dict(os.environ, SF_USER=USER))
    try: return out.returncode, json.loads(out.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError): return out.returncode, {'ok': False, 'error': out.stderr[-300:]}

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

err = lambda r: (r.get('error') or {}).get('code'); msg = lambda r: (r.get('error') or {}).get('message') or ''
on = lambda cfg: sorted(k for k, v in ((cfg or {}).get('sections') or {}).items() if v)
def role_body(name, sections, edit, manage=False, description=None):
    return {'name': name, 'description': description, 'can_edit': edit, 'can_manage_users': manage, 'sections': {k: k in sections for k in SECTIONS},
            'reason': REASON, 'actor_password': PASSWORD}
NOPERMS = {'customer_quote.prepare': False, 'customer_quote.review': False, 'customer_quote.authorize': False, 'purchase_order.prepare': False, 'purchase_order.review': False, 'purchase_order.authorize': False}
NOFN = {'buyer': False, 'preparer': False, 'authorizer': False}
USER_PW = 'def' + uuid.uuid4().hex[:6]
def user_body(email, role, **kw):
    p = {'name': f'Persona Rol {RUN} {role[12:]}', 'email': email, 'position': 'Analista sintético', 'phone': '+52 833 000 0000', 'role': role, 'status': 'active',
         'access': True, 'password': USER_PW, 'functions': dict(NOFN), 'perms': dict(NOPERMS), 'remove_photo': False, 'distinct_person': False}
    p.update(kw); return p

adm = S(USER)
def roles(): return {r['code']: r for r in adm.get('/api/v1/roles')[1].get('items', [])}
def find_user(email):
    page = 1
    while True:
        s, r = adm.get(f'/api/v1/users?page={page}')
        for u in r.get('items', []):
            if u['email'].lower() == email.lower(): return u
        if not r.get('items') or page * 50 >= r.get('total', 0): return None
        page += 1

created_users, seeded = [], False
try:
    check('sesión del administrador sintético (Master Admin)', adm.login_status == 200, adm.login_status)
    code, st = seed('status')
    if code == 2:
        print('BLOCKED: ' + json.dumps(st, ensure_ascii=False)); sys.exit(2)
    if 'legacy_role_operaciones' not in st.get('roles', {}):
        s, r = adm.call('POST', '/api/v1/roles', role_body('Legacy Role Operaciones', OPER, True))
        check('código reservado: «Legacy Role Operaciones» → legacy_role_operaciones no se crea desde «Nuevo rol» (409)', s == 409 and err(r) == 'ROLE_CODE_TAKEN', f'{s} {r}')
    code, st = seed('seed'); seeded = code == 0
    check('roles importados sintéticos sembrados sin configuración registrada', seeded and all(v['permissions'] == 0 for v in st.get('roles', {}).values()) and len(st.get('roles', {})) == 4, st)

    # --- catálogo
    R = roles()
    for c, (secs, edit, manage) in EXPECT.items():
        r = R.get(c, {}); d = r.get('default_config') or {}
        check(f'GET /roles {c}: predeterminada {len(secs)} secciones, edita={edit}, administra={manage}; sin registrar', r.get('config_source') == 'default' and r.get('configured') is False
              and on(d) == sorted(secs) and d.get('can_edit') is edit and d.get('can_manage_users') is manage and r.get('imported') is True, r)
    a, m = R.get('legacy_role_admin', {}), R.get('master_admin', {})
    check('GET /roles: Administrador es rol administrador; Master Admin integrado a él (merged_into, nombre visible «Administrador»)',
          a.get('admin') is True and m.get('admin') is True and m.get('merged_into') == 'legacy_role_admin' and m.get('display_name') == 'Administrador'
          and R.get('legacy_role_compras', {}).get('admin') is False and R.get('buyer', {}).get('merged_into') is None, f"{a.get('admin')} {m.get('merged_into')} {m.get('display_name')}")
    s, me = adm.get('/api/v1/auth/me'); u = me.get('user') or {}
    check('/auth/me de la cuenta Master Admin: se muestra «Administrador» (código master_admin) y conserva todo', s == 200 and u.get('roles') == [{'code': 'master_admin', 'name': 'Administrador'}]
          and (u.get('access') or {}).get('master') is True, u.get('roles'))
    me_u = find_user(USER) or {}
    check('/users: la cuenta Master Admin aparece como «Administrador» en la matriz', me_u.get('roles') == ['Administrador'] and me_u.get('role_codes') == ['master_admin'], me_u.get('roles'))

    # --- alta de un usuario por rol
    EMAILS = {c: f'qa.def.{RUN}.{c[12:]}@supplyflow.invalid' for c in EXPECT}
    body, ct = multipart(user_body(EMAILS['legacy_role_admin'], 'legacy_role_admin'))
    s, r = adm.call('POST', '/api/v1/users', body, ctype=ct)
    check('alta de un Administrador sin «persona distinta» → 422 DISTINCT_PERSON_REQUIRED (como un Master Admin nuevo)', s == 422 and err(r) == 'DISTINCT_PERSON_REQUIRED', f'{s} {r}')
    for c, email in EMAILS.items():
        body, ct = multipart(user_body(email, c, distinct_person=c == 'legacy_role_admin'))
        s, r = adm.call('POST', '/api/v1/users', body, ctype=ct)
        if s in (200, 201): created_users.append(email)
        check(f'alta del usuario sintético con el rol {c}', s == 201 and r.get('role_codes') == [c], f'{s} {r}')

    # --- acceso efectivo de cada rol (sin haber guardado ninguna configuración)
    sess = {c: S(e, USER_PW) for c, e in EMAILS.items()}
    for c, (secs, edit, manage) in EXPECT.items():
        o = sess[c]; s, me = o.get('/api/v1/auth/me'); acc = (me.get('user') or {}).get('access') or {}
        admin = c == 'legacy_role_admin'
        check(f'/auth/me {c}: {len(secs)} secciones, edita={edit}, {"acceso total" if admin else "configurado por la predeterminada"}', o.login_status == 200 and s == 200
              and sorted(acc.get('sections', [])) == sorted(secs) and acc.get('can_edit') is edit and acc.get('master') is admin and acc.get('can_manage_users') is admin
              and acc.get('configured') is True, f'{o.login_status} {acc}')
    PATHS = {'quotes': '/api/v1/quotes/rfqs', 'pos': '/api/v1/purchase-orders', 'suppliers': '/api/v1/catalogs/suppliers', 'contractors': '/api/v1/contractors',
             'reception': '/api/v1/reception/matrix', 'invoices': '/api/v1/invoices', 'services': '/api/v1/services/matrix', 'flow': '/api/v1/analytics/process-flow',
             'mgmt': '/api/v1/contractor-management/validations', 'users': '/api/v1/users', 'roles': '/api/v1/roles', 'settings': '/api/v1/settings', 'audit': '/api/v1/audit-events',
             'dashboard': '/api/v1/analytics/overview', 'matrix': '/api/v1/recovery/matrix'}
    def reads(o, allow, deny):
        return [(k, s) for k in allow for s in [o.get(PATHS[k])[0]] if s != 200] + [(k, s, err(r)) for k in deny for s, r in [o.get(PATHS[k])] if s != 403 or err(r) != 'FORBIDDEN']
    bad = reads(sess['legacy_role_admin'], list(PATHS), [])
    check('Administrador: todas las lecturas (incluidas Usuarios y roles, Configuración y bitácora) responden 200', not bad, bad)
    bad = reads(sess['legacy_role_compras'], ['quotes', 'pos', 'suppliers', 'contractors', 'reception', 'invoices', 'services', 'flow', 'mgmt', 'dashboard', 'matrix'],
                ['roles', 'settings', 'audit'])  # /users también lo consulta Órdenes de Compra (autorizador de la solicitud de modificación)
    check('Compras: 17 secciones en 200; roles, Configuración y bitácora en 403', not bad, bad)
    # Contratistas también lo consulta Gestión del Contratista (sección de Operaciones); /users, Usuarios y roles u OC (Operaciones no tiene ninguna).
    bad = reads(sess['legacy_role_operaciones'], ['reception', 'invoices', 'services', 'flow', 'mgmt', 'contractors', 'dashboard', 'matrix'], ['quotes', 'pos', 'suppliers', 'users', 'roles', 'settings'])
    check('Operaciones: sus 11 secciones en 200; Cotizaciones, OC, Proveedores, Usuarios y Configuración en 403', not bad, bad)
    bad = reads(sess['legacy_role_consulta'], ['quotes', 'pos', 'suppliers', 'reception', 'invoices', 'dashboard'], ['roles', 'settings', 'audit'])
    check('Consulta: lecturas de sus 17 secciones en 200; roles, Configuración y bitácora en 403', not bad, bad)
    s, r = sess['legacy_role_consulta'].call('POST', '/api/v1/catalogs/clients', {})
    check('Consulta: guardar responde 403 «solo consulta»', s == 403 and 'solo consulta' in msg(r), f'{s} {r}')
    s, r = sess['legacy_role_compras'].call('POST', '/api/v1/catalogs/clients', {})
    check('Compras: guardar ya no se bloquea por rol (llega a la validación)', s not in (401, 403), f'{s} {err(r)}')
    s, r = sess['legacy_role_operaciones'].call('POST', '/api/v1/catalogs/suppliers', {})
    check('Operaciones: guardar fuera de sus secciones responde 403 «no tiene acceso»', s == 403 and 'no tiene acceso' in msg(r), f'{s} {r}')

    # --- Administrador hace lo de Master Admin
    ad = sess['legacy_role_admin']
    s, ws = ad.get('/api/v1/users/write-status')
    check('Administrador: users/write-status 200 (operación de Master Admin)', s == 200 and 'enabled' in ws, f'{s} {ws}')
    s, r = ad.call('POST', '/api/v1/roles', {'name': 'x'})
    check('Administrador: guardar roles ya no responde 403 (llega a la validación, 422)', s == 422, f'{s} {err(r)}')
    s, r = ad.call('POST', f'/api/v1/recovery/changes/{ZERO}/decision', {})
    check('Administrador: la revisión independiente R3B no se le niega por rol', s != 403, f'{s} {err(r)}')
    for c in ('legacy_role_compras', 'legacy_role_operaciones'):
        s, r = sess[c].call('POST', '/api/v1/roles', {'name': 'x'})
        check(f'{c}: guardar roles sigue siendo solo de Administrador / Master Admin (403)', s == 403, f'{s} {err(r)}')
    s, setup = adm.get('/api/v1/quotes/rfq-setup')
    ids = {c.get('email', '').lower() for c in setup.get('contacts', [])}
    check('RFQ: el usuario Administrador aparece entre los contactos de compras (Comprador / Master Admin / Administrador)', s == 200 and EMAILS['legacy_role_admin'] in ids
          and EMAILS['legacy_role_consulta'] not in ids, f'{s} {len(ids)}')

    # --- la configuración registrada manda sobre la predeterminada
    R = roles(); q = R['legacy_role_consulta']
    s, r = adm.call('POST', '/api/v1/roles/legacy_role_consulta', role_body('Consulta', ['inicioDashboard', 'reportes'], False, description=q.get('description')), ifm=q['version'])
    check('Master Admin registra otra configuración para Consulta (2 secciones)', s == 200 and r.get('config_source') == 'registered' and on(r.get('config')) == ['inicioDashboard', 'reportes'], f'{s} {r}')
    s, me = sess['legacy_role_consulta'].get('/api/v1/auth/me'); acc = (me.get('user') or {}).get('access') or {}
    check('la sesión abierta de Consulta ya ve solo la configuración registrada', sorted(acc.get('sections', [])) == ['inicioDashboard', 'reportes'], acc)
    s, _ = sess['legacy_role_consulta'].get(PATHS['quotes'])
    check('…y Cotizaciones le responde 403', s == 403, s)

    # --- Administrador: rol del sistema que conserva todo
    a = roles()['legacy_role_admin']
    s, r = adm.call('POST', '/api/v1/roles/legacy_role_admin', role_body('Administrador', SECTIONS, True, False, description=a.get('description')), ifm=a['version'])
    check('Administrador no puede perder la administración de usuarios y roles (422 MASTER_ROLE_REQUIRED)', s == 422 and err(r) == 'MASTER_ROLE_REQUIRED', f'{s} {r}')
    s, r = adm.call('DELETE', '/api/v1/roles/legacy_role_admin', {'reason': REASON, 'actor_password': PASSWORD, 'confirm_name': 'Administrador'}, ifm=a['version'])
    check('Administrador no se elimina (409 SYSTEM_ROLE)', s == 409 and err(r) == 'SYSTEM_ROLE', f'{s} {r}')
    for o in sess.values(): o.logout()
except SystemExit:
    raise
except Exception:
    check('ejecución sin excepciones', False, traceback.format_exc())
finally:
    for email in created_users:
        try:
            u = find_user(email)
            if not u: continue
            s, r = adm.call('POST', f"/api/v1/users/{u['id']}/status", {'action': 'delete', 'reason': REASON, 'actor_password': PASSWORD, 'confirm_email': email}, ifm=u['version'])
            if s != 200:  # con historial (inició sesión): sin acceso, bloqueado y con el rol Comprador
                body, ct = multipart(user_body(email, 'buyer', name=u['name'], access=False, password='', status='blocked'))
                s, r = adm.call('POST', f"/api/v1/users/{u['id']}", body, ifm=u['version'], ctype=ct)
            check(f'limpieza del usuario {email.split("@")[0]}', s == 200, f'{s} {r}')
        except Exception:
            check('limpieza de usuarios', False, traceback.format_exc())
    if seeded:
        code, st = seed('clean')
        check('limpieza de los roles importados sintéticos', code == 0, st)
    adm.logout()

fails = [r for r in results if not r[1]]
for n, ok, d in results:
    print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f' :: {d}'))
print(f'{len(results) - len(fails)}/{len(results)} PASS')
sys.exit(1 if fails else 0)
