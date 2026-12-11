#!/usr/bin/env python3
"""Usuarios y roles · APLICACIÓN de la configuración de roles en el servidor (11 dic 2026, autorizado por el usuario: «Ver y guardar en
sus secciones»). ESCRIBE roles, usuarios y un cliente sintético: úsese SOLO contra la base sintética (exige SF_SYNTHETIC_WRITES=1).

Crea dos roles «QA Acceso <corrida> …» y dos usuarios qa.acc.<corrida>.*@supplyflow.invalid:
  - «Consulta»: Inicio y Dashboard, Reportes, Solicitud / Requisición y Clientes, SIN «Puede editar registros».
  - «Edición»: Clientes y Solicitud / Requisición CON «Puede editar registros».
Verifica: /auth/me con el acceso efectivo (Master Admin, rol sin configuración, consulta, edición); lectura 200 en sus secciones y 403
en las demás; guardar 403 «solo consulta» sin «Puede editar registros»; con él, la validación se alcanza (422) y un alta real de cliente
sintético responde 201; módulos fuera de sus secciones y operaciones de Master Admin (Usuarios y roles, revisión independiente R3B,
firmas de OC, control interno de la cotización) siguen en 403; un cambio del rol aplica en la siguiente solicitud sin volver a iniciar
sesión. Al terminar, los usuarios quedan eliminados lógicamente (o bloqueados y sin el rol, si ya tienen historial) y los roles
sintéticos eliminados.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/role_access_http_check.py
"""
import http.cookiejar, io, json, os, re, sys, time, traceback, unicodedata, urllib.error, urllib.request, uuid
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = time.strftime('%m%d%H%M%S')
REASON = 'Prueba sintética de la aplicación de roles por sección.'
SECTIONS = ['inicioDashboard', 'flujoProceso', 'clientes', 'proveedores', 'suministrosProveedores', 'contratista', 'solicitudRequisicion', 'gestionContratista',
            'cotizacionesComparativo', 'ordenesCompra', 'recepcionEntrega', 'factura', 'serviciosOperativos', 'automatizacionIA', 'matrizGeneral', 'reportes',
            'ayudaInstructivo', 'usuariosRoles', 'configuracion']
ZERO = '00000000-0000-4000-8000-000000000000'

def code_of(name):  # igual que roleCodeOf (roleForm.mjs) y RoleWriteInput::codeOf
    s = ''.join(c for c in unicodedata.normalize('NFD', name.strip()) if not 0x300 <= ord(c) <= 0x36F).lower()
    return re.sub(r'[^a-z0-9]+', '_', s).strip('_')[:64]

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
def role_body(name, on, edit, description='Rol sintético de la prueba de acceso por sección.'):
    return {'name': name, 'description': description, 'can_edit': edit, 'can_manage_users': False, 'sections': {k: k in on for k in SECTIONS},
            'reason': REASON, 'actor_password': PASSWORD}
NOPERMS = {'customer_quote.prepare': False, 'customer_quote.review': False, 'customer_quote.authorize': False, 'purchase_order.prepare': False, 'purchase_order.review': False, 'purchase_order.authorize': False}
NOFN = {'buyer': False, 'preparer': False, 'authorizer': False}
def user_body(email, role, **kw):
    p = {'name': f'Persona Acceso {RUN}', 'email': email, 'position': 'Analista sintético', 'phone': '+52 833 000 0000', 'role': role, 'status': 'active',
         'access': True, 'password': USER_PW, 'functions': dict(NOFN), 'perms': dict(NOPERMS), 'remove_photo': False, 'distinct_person': False}
    p.update(kw); return p
USER_PW = 'acc' + uuid.uuid4().hex[:6]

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
created_roles, created_users = [], []
READ_A = ['/api/v1/analytics/overview', '/api/v1/recovery/matrix', '/api/v1/recovery/catalogs', '/api/v1/catalogs/clients', '/api/v1/requisitions/drafts',
          '/api/v1/recovery/changes', '/api/v1/catalogs/categories', '/api/v1/catalogs/currencies', '/api/v1/matrix/clients']
DENY_A = ['/api/v1/analytics/process-flow', '/api/v1/purchase-orders', '/api/v1/invoices', '/api/v1/users', '/api/v1/roles', '/api/v1/settings',
          '/api/v1/quotes/rfqs', '/api/v1/reception/matrix', '/api/v1/catalogs/suppliers', '/api/v1/contractors', '/api/v1/services/matrix', '/api/v1/audit-events',
          '/api/v1/contractor-management/validations', '/api/v1/purchase-orders/write-status', '/api/v1/invoices/write-status', '/api/v1/quotes/write-status']
try:
    check('sesión del administrador sintético', adm.login_status == 200, adm.login_status)
    s, me = adm.get('/api/v1/auth/me'); acc = (me.get('user') or {}).get('access') or {}
    check('/auth/me Master Admin: 19 secciones, edita, administra usuarios, aplicado', s == 200 and acc.get('master') is True and sorted(acc.get('sections', [])) == sorted(SECTIONS)
          and acc.get('can_edit') is True and acc.get('can_manage_users') is True and acc.get('enforced') is True, f'{s} {acc}')
    s, ws = adm.get('/api/v1/roles/write-status')
    check('roles/write-status: permissions_enforced = true', s == 200 and ws.get('permissions_enforced') is True, ws.get('permissions_enforced'))
    s, ws = adm.get('/api/v1/users/write-status')
    check('users/write-status: role_sections_enforced = true (excepciones por documento aún sin aplicar)', s == 200 and ws.get('role_sections_enforced') is True
          and ws.get('permissions_enforced') is False, f"{ws.get('role_sections_enforced')} {ws.get('permissions_enforced')}")
    if NONADMIN:
        o = S(NONADMIN); s, me = o.get('/api/v1/auth/me'); acc = (me.get('user') or {}).get('access') or {}
        check('/auth/me rol sin configuración: sin secciones ni edición', s == 200 and acc.get('master') is False and acc.get('sections') == [] and acc.get('can_edit') is False
              and acc.get('configured') is False, acc)
        s, r = o.get('/api/v1/analytics/overview')
        check('rol sin configuración: Dashboard 403 con la indicación de Roles y permisos', s == 403 and 'Roles y permisos' in msg(r), f'{s} {r}')
        o.logout()

    # --- roles sintéticos
    NA, NB = f'QA Acceso {RUN} Consulta', f'QA Acceso {RUN} Edición'
    A_ON = ['inicioDashboard', 'reportes', 'solicitudRequisicion', 'clientes']; B_ON = ['clientes', 'solicitudRequisicion']
    s, ra = adm.call('POST', '/api/v1/roles', role_body(NA, A_ON, False)); CA = code_of(NA)
    if s in (200, 201): created_roles.append(CA)
    check('alta del rol de consulta (sin «Puede editar registros»)', s == 201, f'{s} {ra}')
    s, rb = adm.call('POST', '/api/v1/roles', role_body(NB, B_ON, True)); CB = code_of(NB)
    if s in (200, 201): created_roles.append(CB)
    check('alta del rol de edición (con «Puede editar registros»)', s == 201, f'{s} {rb}')

    EA, EB = f'qa.acc.{RUN}.consulta@supplyflow.invalid', f'qa.acc.{RUN}.edicion@supplyflow.invalid'
    for email, code in ((EA, CA), (EB, CB)):
        body, ct = multipart(user_body(email, code, name=f'Persona Acceso {RUN} {code[-8:]}'))
        s, r = adm.call('POST', '/api/v1/users', body, ctype=ct)
        if s in (200, 201): created_users.append(email)
        check(f'alta del usuario sintético con el rol {code}', s == 201 and r.get('role_codes') == [code], f'{s} {r}')

    # --- solo consulta
    ua = S(EA, USER_PW)
    check('inicio de sesión del usuario de consulta', ua.login_status == 200, ua.login_status)
    s, me = ua.get('/api/v1/auth/me'); acc = (me.get('user') or {}).get('access') or {}
    check('/auth/me consulta: sus 4 secciones, sin edición, configurado', s == 200 and acc.get('master') is False and sorted(acc.get('sections', [])) == sorted(A_ON)
          and acc.get('can_edit') is False and acc.get('can_manage_users') is False and acc.get('configured') is True, acc)
    bad = [(p, s) for p in READ_A for s in [ua.get(p)[0]] if s != 200]
    check(f'consulta: {len(READ_A)} lecturas de sus secciones responden 200', not bad, bad)
    s, _ = ua.get('/api/v1/settings/logo')
    check('consulta: el logotipo de la organización no se bloquea por rol (200, o 404 sin logotipo)', s in (200, 404), s)
    bad = [(p, s, err(r)) for p in DENY_A for s, r in [ua.get(p)] if s != 403 or err(r) != 'FORBIDDEN']
    check(f'consulta: {len(DENY_A)} lecturas fuera de sus secciones responden 403 FORBIDDEN', not bad, bad)
    s, r = ua.get('/api/v1/analytics/process-flow')
    check('el 403 del módulo explica que falta la sección del rol', 'Roles y permisos' in msg(r), msg(r))
    writes = [('POST', '/api/v1/catalogs/clients', {'code': 'QA-NO'}), ('POST', '/api/v1/requisitions/drafts', {}), ('POST', '/api/v1/recovery/requisitions', {}),
              ('POST', '/api/v1/catalogs/categories', {}), ('POST', f'/api/v1/recovery/requisitions/{ZERO}/changes', {})]
    bad = [(p, s, msg(r)) for m, p, b in writes for s, r in [ua.call(m, p, b)] if s != 403 or 'solo consulta' not in msg(r)]
    check('consulta: guardar en sus secciones responde 403 «solo consulta… Puede editar registros»', not bad, bad)
    s, r = ua.call('POST', '/api/v1/catalogs/suppliers', {})
    check('consulta: guardar fuera de sus secciones responde 403 «no tiene acceso»', s == 403 and 'no tiene acceso' in msg(r), f'{s} {r}')
    other = find_user(USER)
    s, _ = ua.get(f"/api/v1/users/{other['id']}/photo") if other else (0, {})
    check('consulta: la fotografía de otra persona responde 403 (sin «Usuarios y roles»)', s == 403, s)
    s, _ = ua.get(f"/api/v1/users/{me['user']['public_id']}/photo") if me.get('user', {}).get('public_id') else (0, {})
    check('consulta: su propia fotografía no se bloquea por rol (404 sin foto)', s in (200, 404), s)

    # --- cambio del rol: aplica en la siguiente solicitud, sin volver a iniciar sesión
    cur = roles().get(CA, {})
    s, r = adm.call('POST', f'/api/v1/roles/{CA}', role_body(NA, A_ON + ['ordenesCompra'], False), ifm=cur.get('version'))
    check('Master Admin agrega «Órdenes de Compra» al rol de consulta', s == 200, f'{s} {r}')
    s, _ = ua.get('/api/v1/purchase-orders')
    check('la sesión abierta ya consulta Órdenes de Compra (200)', s == 200, s)
    s, r = ua.call('POST', f'/api/v1/purchase-orders/{ZERO}/modification-requests', {})
    check('…pero no registra en OC sin «Puede editar registros» (403 solo consulta)', s == 403 and 'solo consulta' in msg(r), f'{s} {r}')
    ua.logout()

    # --- con «Puede editar registros»
    ub = S(EB, USER_PW)
    check('inicio de sesión del usuario de edición', ub.login_status == 200, ub.login_status)
    s, me = ub.get('/api/v1/auth/me'); acc = (me.get('user') or {}).get('access') or {}
    check('/auth/me edición: 2 secciones y edita', sorted(acc.get('sections', [])) == sorted(B_ON) and acc.get('can_edit') is True and acc.get('master') is False, acc)
    reach = [('POST', '/api/v1/catalogs/clients', {}), ('POST', '/api/v1/requisitions/drafts', {}), ('POST', '/api/v1/recovery/requisitions', {})]
    bad = [(p, s, err(r)) for m, p, b in reach for s, r in [ub.call(m, p, b)] if s in (401, 403)]
    check('edición: guardar en sus secciones ya no se bloquea por rol (llega a la validación)', not bad, bad)
    s, wst = ub.get('/api/v1/catalogs/write-status')
    if s == 200 and wst.get('enabled'):
        code = f'QA-ACC-{RUN[-6:]}'
        cb = {'code': code, 'name': f'Cliente Sintético Acceso {RUN}', 'brand_name': 'Marca QA', 'tax_id': 'XAXX010101000', 'project': 'PRY-QA-ACC', 'contract_reference': 'CTO-QA-ACC',
              'phone': '833-456-7890', 'contacts': ['Ana QA'], 'emails': ['ana@qa.invalid'], 'status': 'active', 'address': 'Calle QA 1', 'terms': 'Contado', 'notes': 'Alta sintética (acceso por rol)',
              'repeat_policy': {'sales_policy': 'guaranteed', 'sourcing_policy': 'requote_always', 'price_validity_days': 90, 'contract_reference': '', 'contract_valid_until': None, 'min_margin_pct': None}}
        s, r = ub.call('POST', '/api/v1/catalogs/clients', cb)
        check('edición: alta real de un cliente sintético (201) con un rol que no es Master Admin', s == 201 and r.get('id'), f'{s} {r}')
    else:
        check('edición: guardado de catálogos habilitado en el sandbox (catalogwrite)', False, f'{s} {wst}')
    denied = [('POST', f'/api/v1/purchase-orders/{ZERO}/modification-requests', {}, 'no tiene acceso'), ('POST', '/api/v1/invoices', {}, 'no tiene acceso'),
              ('POST', f'/api/v1/recovery/changes/{ZERO}/decision', {}, 'Master Admin'), ('POST', f'/api/v1/recovery/changes/{ZERO}/commercial-executions/{ZERO}/review', {}, 'Master Admin'),
              ('POST', '/api/v1/roles', role_body(f'QA Acceso {RUN} Intruso', B_ON, True), None), ('POST', f'/api/v1/users/{ZERO}/status', {'action': 'block'}, None)]
    bad = [(p, s, msg(r)) for m, p, b, t in denied for s, r in [ub.call(m, p, b)] if s != 403 or (t and t not in msg(r))]
    check('edición: OC/Factura fuera de sus secciones, revisión independiente, roles y usuarios siguen en 403', not bad, bad)
    body, ct = multipart(user_body(f'qa.acc.{RUN}.intruso@supplyflow.invalid', CB))
    s, r = ub.call('POST', '/api/v1/users', body, ctype=ct)
    check('edición: dar de alta usuarios sigue siendo solo de Master Admin (403)', s == 403, f'{s} {r}')
    ub.logout()
    s, me = adm.get('/api/v1/auth/me')
    check('Master Admin conserva todo tras los cambios', ((me.get('user') or {}).get('access') or {}).get('master') is True, me)
except Exception:
    check('ejecución sin excepciones', False, traceback.format_exc())
finally:
    for email in created_users:
        try:
            u = find_user(email)
            if not u: continue
            s, r = adm.call('POST', f"/api/v1/users/{u['id']}/status", {'action': 'delete', 'reason': REASON, 'actor_password': PASSWORD, 'confirm_email': email}, ifm=u['version'])
            if s != 200:  # con historial (p. ej., el cliente sintético): sin acceso, bloqueado y sin el rol sintético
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
    adm.logout()

fails = [r for r in results if not r[1]]
for n, ok, d in results:
    print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f' :: {d}'))
print(f'{len(results) - len(fails)}/{len(results)} PASS')
sys.exit(1 if fails else 0)
