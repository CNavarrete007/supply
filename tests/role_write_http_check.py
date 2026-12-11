#!/usr/bin/env python3
"""Usuarios y roles · guardar, editar y eliminar roles (POST /api/v1/roles, POST /api/v1/roles/{code}, DELETE /api/v1/roles/{code};
10 dic 2026). ESCRIBE roles: úsese SOLO contra la base sintética (exige SF_SYNTHETIC_WRITES=1). Crea roles «QA Roles <corrida> …»
(código qa_roles_<corrida>_…) y un usuario qa.rw.<corrida>@supplyflow.invalid sin historial; al terminar, los roles sintéticos quedan
eliminados y el usuario eliminado lógicamente.
Verifica: write-status (44 permisos; permissions_enforced: true desde el 11 dic 2026); GET /roles con versión y configuración; 401/403/CSRF/415/422/428/412/404; reautenticación;
validación (nombre, secciones, «administrar usuarios» sin su sección, motivo, campos extra); alta con código derivado del nombre
(acentos y ñ), configuración registrada en role_permissions; idempotencia y conflicto; nombre/código duplicados; edición (versión,
sin cambios, renombre, código fijo); reglas de Master Admin (nombre fijo y conservar edición/administración/sección); ELIMINAR solo
sin usuarios (409 con el rol asignado, después 200), nombre exacto, roles del sistema; el eliminado desaparece, no se edita y no se
asigna a usuarios (422 ROLE_UNKNOWN); el código queda libre; bitácora roles.create/update/delete con motivo y sin contraseñas.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/role_write_http_check.py
"""
import http.cookiejar, json, os, re, sys, time, traceback, unicodedata, urllib.error, urllib.request, uuid
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = time.strftime('%m%d%H%M%S')
REASON = 'Prueba sintética de alta, edición y eliminación de roles.'
SECTIONS = ['inicioDashboard', 'flujoProceso', 'clientes', 'proveedores', 'suministrosProveedores', 'contratista', 'solicitudRequisicion', 'gestionContratista',
            'cotizacionesComparativo', 'ordenesCompra', 'recepcionEntrega', 'factura', 'serviciosOperativos', 'automatizacionIA', 'matrizGeneral', 'reportes',
            'ayudaInstructivo', 'usuariosRoles', 'configuracion']

def code_of(name):  # igual que roleCodeOf (roleForm.mjs) y RoleWriteInput::codeOf
    s = ''.join(c for c in unicodedata.normalize('NFD', name.strip()) if not 0x300 <= ord(c) <= 0x36F).lower()
    return re.sub(r'[^a-z0-9]+', '_', s).strip('_')[:64]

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

def body(name, on=('inicioDashboard', 'clientes'), edit=False, manage=False, description='Rol sintético de pruebas.', **kw):
    b = {'name': name, 'description': description, 'can_edit': edit, 'can_manage_users': manage, 'sections': {k: k in on for k in SECTIONS},
         'reason': REASON, 'actor_password': PASSWORD}
    b.update(kw); return b

adm = S(USER)
def roles(): return {r['code']: r for r in adm.get('/api/v1/roles')[1].get('items', [])}
err = lambda r: (r.get('error') or {}).get('code'); fld = lambda r: (r.get('error') or {}).get('field')
def save(b, code=None, ver=None, key='new', who=None):
    return (who or adm).call('POST', '/api/v1/roles' + (f'/{code}' if code else ''), b, key=key, ifm=ver)
def delete(code, ver, name, key='new', **kw):
    b = {'reason': REASON, 'actor_password': PASSWORD, 'confirm_name': name}; b.update(kw)
    return adm.call('DELETE', f'/api/v1/roles/{code}', b, key=key, ifm=ver)
def audit(action, code):
    _, ev = adm.get(f'/api/v1/audit-events?page=1&page_size=50&module=roles&action={action}')
    return [e for e in ev.get('items', []) if json.dumps(e.get('changes'), ensure_ascii=False).find(f'"{code}"') >= 0]
created = []
try:
    check('sesión del administrador sintético', adm.login_status == 200, adm.login_status)
    s, ws = adm.get('/api/v1/roles/write-status')
    check('write-status: habilitado con 44 permisos, 19 secciones, configuración aplicada (11 dic 2026)', s == 200 and ws.get('enabled') and ws.get('expected_grants') == 44
          and ws.get('missing_grants') == [] and len(ws.get('sections', [])) == 19 and len(ws.get('managed_permissions', [])) == 21 and ws.get('permissions_enforced') is True, f'{s} {ws}')
    before = roles()
    m = before.get('master_admin', {})
    check('GET /roles: versión, configuración, sistema e importado', re.fullmatch(r'[a-f0-9]{16}', m.get('version', '')) and set(m.get('config', {}).get('sections', {})) == set(SECTIONS)
          and m.get('is_system') is True and m.get('imported') is False and 'configured' in m, m)

    # --- guardas
    NAME = f'QA Roles {RUN} Compras Ñandú'
    CODE = code_of(NAME)
    s, r = S().call('POST', '/api/v1/roles', body(NAME), csrf=False)
    check('sin sesión → 401', s == 401, f'{s} {r}')
    if NONADMIN:
        na = S(NONADMIN)
        s, r = save(body(NAME), who=na)
        check('usuario sin Master Admin → 403 FORBIDDEN', s == 403 and err(r) == 'FORBIDDEN', f'{s} {r}')
    s, r = adm.call('POST', '/api/v1/roles', body(NAME), csrf=False)
    check('sin CSRF → 403 CSRF_INVALID', s == 403 and err(r) == 'CSRF_INVALID', f'{s} {r}')
    s, r = adm.call('POST', '/api/v1/roles', json.dumps(body(NAME)).encode(), ctype='text/plain')
    check('no JSON → 415 JSON_REQUIRED', s == 415 and err(r) == 'JSON_REQUIRED', f'{s} {r}')
    s, r = adm.call('POST', '/api/v1/roles?x=1', body(NAME))
    check('parámetros en la URL → 422 INVALID_REQUEST', s == 422 and err(r) == 'INVALID_REQUEST', f'{s} {r}')
    s, r = save(body(NAME), key=None)
    check('sin Idempotency-Key → 422 IDEMPOTENCY_REQUIRED', s == 422 and err(r) == 'IDEMPOTENCY_REQUIRED', f'{s} {r}')
    s, r = save(body('Nombre de rol cualquiera'), code='buyer')
    check('editar sin If-Match → 428 VERSION_REQUIRED', s == 428 and err(r) == 'VERSION_REQUIRED', f'{s} {r}')
    s, r = save(body('Nombre de rol cualquiera'), code='no_existe_' + RUN, ver='0' * 16)
    check('rol inexistente → 404', s == 404 and err(r) == 'NOT_FOUND', f'{s} {r}')
    s, r = save(body('Nombre de rol cualquiera'), code='m%C3%A1s', ver='0' * 16)
    check('código con caracteres no válidos → 400/404 (no llega al repositorio)', s in (400, 404), f'{s} {r}')

    # --- validación
    for label, b, f in [('nombre corto', body('QA'), 'name'), ('nombre sin letras ni números', body('¡¿ — ?!'), 'name'),
                        ('sin secciones', body(NAME, on=()), 'sections'), ('administrar usuarios sin la sección «Usuarios y roles»', body(NAME, manage=True), 'sections'),
                        ('motivo corto', body(NAME, reason='corto'), 'reason'), ('descripción de 501 caracteres', body(NAME, description='x' * 501), 'description'),
                        ('secciones incompletas', {**body(NAME), 'sections': {'clientes': True}}, 'sections'), ('campo no admitido', {**body(NAME), 'code': 'otro'}, 'body')]:
        s, r = save(b)
        check(f'validación: {label} → 422 ({f})', s == 422 and err(r) == 'INVALID_ROLE' and fld(r) == f, f'{s} {r}')
    s, r = save(body(NAME, actor_password='contraseña-incorrecta-QA'))
    check('contraseña del administrador incorrecta → 403 REAUTH_FAILED (no se crea)', s == 403 and err(r) == 'REAUTH_FAILED' and CODE not in roles(), f'{s} {r}')

    # --- alta
    KEY = str(uuid.uuid4())
    s, r = save(body(NAME, on=('inicioDashboard', 'clientes', 'proveedores', 'reportes'), edit=True), key=KEY)
    created.append(CODE)
    cfg = r.get('config', {})
    check('alta → 201 con código derivado del nombre (acentos y ñ)', s == 201 and r.get('code') == CODE and CODE == f'qa_roles_{RUN}_compras_nandu' and r.get('replayed') is False, f'{s} {r}')
    check('alta: configuración registrada (4 secciones, edición, sin administración)', r.get('configured') is True and cfg.get('can_edit') is True and cfg.get('can_manage_users') is False
          and [k for k, v in cfg.get('sections', {}).items() if v] == ['inicioDashboard', 'clientes', 'proveedores', 'reportes']
          and sorted(p['code'] for p in r.get('permissions', [])) == sorted(['section.inicioDashboard', 'section.clientes', 'section.proveedores', 'section.reportes', 'role.edit_records'])
          and r.get('is_system') is False and r.get('imported') is False and r.get('users') == 0, r)
    v1 = r.get('version')
    s, r2 = save(body(NAME, on=('inicioDashboard', 'clientes', 'proveedores', 'reportes'), edit=True), key=KEY)
    check('reintento con la misma clave → 200 replayed (sin duplicar)', s == 200 and r2.get('replayed') is True and r2.get('code') == CODE
          and sum(1 for c in roles() if c == CODE) == 1, f'{s} {r2}')
    s, r = save(body(NAME, on=('clientes',)), key=KEY)
    check('misma clave con otro contenido → 409 IDEMPOTENCY_CONFLICT', s == 409 and err(r) == 'IDEMPOTENCY_CONFLICT', f'{s} {r}')
    s, r = save(body(f'qa roles {RUN} COMPRAS ñandu'))
    check('mismo nombre (mayúsculas y acentos distintos) → 409', s == 409 and err(r) in ('ROLE_NAME_TAKEN', 'ROLE_CODE_TAKEN') and fld(r) == 'name', f'{s} {r}')
    s, r = save(body(f'QA Roles {RUN} Compras-Nandu'))
    check('otro nombre con el mismo código → 409 ROLE_CODE_TAKEN', s == 409 and err(r) == 'ROLE_CODE_TAKEN', f'{s} {r}')
    s, r = save(body('Master Admin'))
    check('nombre «Master Admin» → 409', s == 409 and err(r) in ('ROLE_NAME_TAKEN', 'ROLE_CODE_TAKEN'), f'{s} {r}')
    now = roles().get(CODE, {})
    check('GET /roles lista el rol nuevo con la misma versión', now.get('version') == v1 and now.get('name') == NAME, now)
    a = audit('roles.create', CODE)
    check('bitácora roles.create con motivo, secciones y sin contraseña', len(a) == 1 and REASON in json.dumps(a[0]['changes'], ensure_ascii=False)
          and PASSWORD not in json.dumps(a, ensure_ascii=False) and 'actor_password' not in json.dumps(a), a)

    # --- edición
    NAME2 = f'QA Roles {RUN} Compras Norte'
    upd = body(NAME2, on=('inicioDashboard', 'clientes', 'usuariosRoles', 'factura'), edit=False, manage=True, description='Rol sintético editado.')
    s, r = save(upd, code=CODE, ver='f' * 16)
    check('versión vieja → 412 STALE_VERSION', s == 412 and err(r) == 'STALE_VERSION', f'{s} {r}')
    s, r = save(body(NAME, on=('inicioDashboard', 'clientes', 'proveedores', 'reportes'), edit=True), code=CODE, ver=v1)
    check('editar sin cambios → 422 NO_CHANGES', s == 422 and err(r) == 'NO_CHANGES', f'{s} {r}')
    s, r = save(body('Comprador', on=('clientes',)), code=CODE, ver=v1)
    check('renombrar a un nombre existente → 409 ROLE_NAME_TAKEN', s == 409 and err(r) == 'ROLE_NAME_TAKEN', f'{s} {r}')
    s, r = save(upd, code=CODE, ver=v1)
    cfg = r.get('config', {})
    check('edición → 200: nombre, descripción y configuración; el código no cambia', s == 200 and r.get('code') == CODE and r.get('name') == NAME2 and r.get('description') == 'Rol sintético editado.'
          and cfg.get('can_edit') is False and cfg.get('can_manage_users') is True and [k for k, v in cfg.get('sections', {}).items() if v] == ['inicioDashboard', 'clientes', 'factura', 'usuariosRoles']
          and r.get('version') not in (None, v1) and r.get('users_affected') == 0, f'{s} {r}')
    v2 = r.get('version')
    a = audit('roles.update', CODE)
    ch = a[0]['changes'] if a else {}
    check('bitácora roles.update: antes/después del nombre y permisos añadidos/retirados', len(a) == 1 and 'section.factura' in json.dumps(ch) and 'role.edit_records' in json.dumps(ch)
          and NAME in json.dumps(ch, ensure_ascii=False) and NAME2 in json.dumps(ch, ensure_ascii=False) and PASSWORD not in json.dumps(a, ensure_ascii=False), ch)

    # --- Master Admin
    m = roles()['master_admin']
    keep = [k for k, v in m['config']['sections'].items() if v] or ['inicioDashboard', 'usuariosRoles']
    s, r = save(body('Administrador General', on=keep, edit=True, manage=True), code='master_admin', ver=m['version'])
    check('Master Admin: cambiar el nombre → 422 SYSTEM_ROLE_NAME', s == 422 and err(r) == 'SYSTEM_ROLE_NAME', f'{s} {r}')
    s, r = save(body(m['name'], on=[k for k in keep if k != 'usuariosRoles'] or ['clientes'], edit=True, manage=False), code='master_admin', ver=m['version'])
    check('Master Admin: quitar administración / sección «Usuarios y roles» → 422 MASTER_ROLE_REQUIRED', s == 422 and err(r) == 'MASTER_ROLE_REQUIRED' and fld(r) == 'master', f'{s} {r}')
    s, r = save(body(m['name'], on=keep + ['usuariosRoles'], edit=False, manage=True), code='master_admin', ver=m['version'])
    check('Master Admin: quitar la edición → 422 MASTER_ROLE_REQUIRED', s == 422 and err(r) == 'MASTER_ROLE_REQUIRED', f'{s} {r}')
    check('Master Admin sin cambios tras los rechazos', roles()['master_admin']['version'] == m['version'])

    # --- eliminación
    EMAIL = f'qa.rw.{RUN}@supplyflow.invalid'
    bnd = 'sfqa' + uuid.uuid4().hex
    p = {'name': 'RW Usuario Sintético', 'email': EMAIL, 'position': 'Analista sintético', 'phone': '', 'role': CODE, 'status': 'active', 'access': False, 'password': '',
         'functions': {'buyer': False, 'preparer': False, 'authorizer': False},
         'perms': {k: False for k in ('customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare', 'purchase_order.review', 'purchase_order.authorize')},
         'remove_photo': False, 'actor_password': PASSWORD, 'reason': 'Alta de personal sintético para la prueba de roles.', 'distinct_person': False}
    s, u = adm.call('POST', '/api/v1/users', f'--{bnd}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n{json.dumps(p)}\r\n--{bnd}--\r\n'.encode(), ctype=f'multipart/form-data; boundary={bnd}')
    check('usuario sintético con el rol nuevo (201)', s == 201 and u.get('role_codes') == [CODE], f'{s} {u}')
    check('el rol muestra 1 usuario asignado', roles()[CODE]['users'] == 1)
    s, r = delete(CODE, v2, NAME2)
    check('ELIMINAR un rol en uso → 409 ROLE_IN_USE (1 usuario)', s == 409 and err(r) == 'ROLE_IN_USE' and r['error'].get('users') == 1, f'{s} {r}')
    s, r = adm.call('POST', f"/api/v1/users/{u.get('id')}/status", {'action': 'delete', 'reason': 'Retiro del usuario sintético de la prueba de roles.', 'actor_password': PASSWORD, 'confirm_email': EMAIL}, ifm=u.get('version'))
    check('se elimina el usuario sintético (sin historial)', s == 200 and r.get('deleted') is True, f'{s} {r}')
    check('el rol queda sin usuarios', roles()[CODE]['users'] == 0)
    s, r = delete(CODE, v2, NAME)
    check('nombre distinto al eliminar → 422 NAME_CONFIRMATION_MISMATCH', s == 422 and err(r) == 'NAME_CONFIRMATION_MISMATCH', f'{s} {r}')
    s, r = delete(CODE, v1, NAME2)
    check('eliminar con versión vieja → 412', s == 412 and err(r) == 'STALE_VERSION', f'{s} {r}')
    s, r = delete(CODE, v2, NAME2, confirm_name=None)
    check('eliminar sin nombre de confirmación → 422 (confirm_name)', s == 422 and fld(r) == 'confirm_name', f'{s} {r}')
    m = roles()['master_admin']
    s, r = delete('master_admin', m['version'], m['name'])
    check('eliminar Master Admin → 409 SYSTEM_ROLE', s == 409 and err(r) == 'SYSTEM_ROLE', f'{s} {r}')
    b = roles().get('buyer')
    if b:
        s, r = delete('buyer', b['version'], b['name'])
        check('eliminar Comprador (en uso por usuarios sintéticos) → 409', s == 409 and err(r) in ('ROLE_IN_USE', 'SYSTEM_ROLE'), f'{s} {r}')
    DKEY = str(uuid.uuid4())
    s, r = delete(CODE, v2, NAME2, key=DKEY)
    check('ELIMINAR sin usuarios → 200', s == 200 and r.get('deleted') is True and r.get('code') == CODE, f'{s} {r}')
    s, r = delete(CODE, v2, NAME2, key=DKEY)
    check('reintento de la eliminación con la misma clave → 200 replayed', s == 200 and r.get('replayed') is True, f'{s} {r}')
    check('el rol eliminado desaparece de GET /roles', CODE not in roles())
    s, r = save(upd, code=CODE, ver=v2)
    check('editar el rol eliminado → 404', s == 404 and err(r) == 'NOT_FOUND', f'{s} {r}')
    bnd = 'sfqa' + uuid.uuid4().hex
    p2 = {**p, 'email': f'qa.rw.{RUN}.b@supplyflow.invalid'}
    s, r = adm.call('POST', '/api/v1/users', f'--{bnd}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n{json.dumps(p2)}\r\n--{bnd}--\r\n'.encode(), ctype=f'multipart/form-data; boundary={bnd}')
    check('asignar el rol eliminado a un usuario → 422 ROLE_UNKNOWN', s == 422 and err(r) == 'ROLE_UNKNOWN', f'{s} {r}')
    a = audit('roles.delete', CODE)
    ch = {c['field']: c['value'] for c in (a[0]['changes'] if a else [])}
    check('bitácora roles.delete conserva código, nombre, permisos y motivo', len(a) == 1 and ch.get('name') == NAME2 and ch.get('role') == CODE and 'section.factura' in json.dumps(ch)
          and REASON in json.dumps(ch, ensure_ascii=False) and PASSWORD not in json.dumps(a, ensure_ascii=False), ch)
    s, r = save(body(NAME2, on=('clientes',)))
    check('el código queda libre: se vuelve a crear', s == 201 and r.get('code') == code_of(NAME2), f'{s} {r}')
    if s == 201:
        s, r = delete(r['code'], r['version'], NAME2)
        check('limpieza: se elimina el rol recreado', s == 200, f'{s} {r}')
    created.clear()
    if NONADMIN:
        s, r = na.get('/api/v1/roles/write-status')
        check('write-status sin Master Admin → 403', s == 403, f'{s} {r}')
except Exception:
    check('ejecución sin excepciones', False, traceback.format_exc())
finally:
    for c in created:  # limpieza best-effort si la prueba se interrumpió
        r = roles().get(c)
        if r and r['users'] == 0: delete(c, r['version'], r['name'])

w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else str(d)[:600]}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nRoles (escritura): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
