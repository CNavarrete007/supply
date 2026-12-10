#!/usr/bin/env python3
"""Usuarios y roles · «Empresa / contratista» de la persona (migración U1, 10 dic 2026): GET /api/v1/users/companies, campo
`company` de POST /api/v1/users[/{id}], empresa en la matriz (GET /api/v1/users), «Personal / contactos» de Contratista y
«Responsable de compras» de Gestión del Contratista.
ESCRIBE: registra 2 empresas sintéticas en Contratista (cuenta catalogwrite, no se eliminan) y un usuario sintético
qa.uc.<corrida>@supplyflow.invalid que al final se elimina lógicamente. Úsese SOLO contra la base sintética con C1 y U1
aplicadas y useradmin en 46 permisos. Exige SF_SYNTHETIC_WRITES=1.
Verifica 401/403/422 del catálogo; estado OK con el contratista activo y las empresas; alta con empresa; idempotencia; 422 por
formato, empresa inexistente o de otra organización; quitar la empresa («uso general») y reasignarla; la propia cuenta no cambia
su empresa; versión vencida 412; empresa en la matriz; conteos y personal por empresa en Contratista (el contratista activo ya no
lista a la persona asignada); Responsable de compras excluye a la persona asignada (lista y POST 422 BUYER_UNAVAILABLE) y la vuelve
a incluir en «uso general»; bitácora con antes/después; el usuario eliminado deja de contarse.
Migración U2 (la organización —contratista activo, p. ej. GRUPO GEREZ— como opción propia): sin U2, `organization_option`
U2_MIGRATION_REQUIRED y elegirla → 409 U2_MIGRATION_REQUIRED; con U2 (useradmin en 47): asignar la organización (kind
'organization'), matriz y catálogo, «Personal / contactos» de la organización solo con sus asignados (`general_use` cuenta el resto),
Responsable de compras la acepta, pasar de la organización a una empresa y a «uso general» y, con SF_ROOT_SQL_CMD, la regla CHECK
(nunca organización y empresa a la vez) y el permiso U2 retirado → 409 COMPANY_ASSIGNMENT_UNAVAILABLE.
Con SF_ROOT_SQL_CMD (comando que ejecuta SQL de stdin como root en la base SINTÉTICA) además: empresa inactiva → 422
COMPANY_INACTIVE, y sin los 2 permisos U1 de useradmin → USERADMIN_GRANTS_INCOMPLETE / 409 COMPANY_ASSIGNMENT_UNAVAILABLE mientras
el resto de la ficha se sigue guardando (los permisos se restauran al final).
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] [SF_ROOT_SQL_CMD='...']
     python3 tests/user_company_http_check.py
"""
import http.cookiejar, io, json, os, re, subprocess, sys, time, urllib.error, urllib.request, uuid
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', ''); ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = time.strftime('%m%d%H%M%S'); TAG = uuid.uuid4().hex[:4].upper()
REASON = 'Asignación sintética de empresa / contratista para pruebas U1.'
ZERO = '00000000-0000-4000-8000-000000000000'
C = '/api/v1/users/companies'


def multipart(payload):
    bnd = 'sfqa' + uuid.uuid4().hex; out = io.BytesIO()
    out.write(f'--{bnd}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n'.encode() + json.dumps(payload).encode() + b'\r\n')
    out.write(f'--{bnd}--\r\n'.encode())
    return out.getvalue(), f'multipart/form-data; boundary={bnd}'


class S:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())); self.login_status = None
        if email: self.login_status = self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)[0]
    def get(self, p):
        try: r = self.op.open(API + p); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
    def call(self, method, path, body=None, key='new', ifm=None, csrf=True, ctype='application/json'):
        h = {'Content-Type': ctype}
        if csrf: h['X-SF-CSRF'] = json.loads(self.op.open(API + '/api/v1/auth/csrf').read())['csrf_token']
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        if ifm is not None: h['If-Match'] = f'"{ifm}"'
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        try: r = self.op.open(urllib.request.Request(API + path, data, h, method=method)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
    def save(self, payload, uid=None, ver=None, key='new'):
        body, ct = multipart(payload)
        return self.call('POST', '/api/v1/users' + (f'/{uid}' if uid else ''), body, key=key, ifm=ver, ctype=ct)
    def logout(self):
        try: self.call('POST', '/api/v1/auth/logout', {}, key=None)
        except Exception: pass


def root_sql(sql):
    out = subprocess.run(ROOT_SQL, shell=True, input=sql, capture_output=True, text=True)
    if out.returncode != 0: raise RuntimeError('SF_ROOT_SQL_CMD falló (código %d)' % out.returncode)
    return out.stdout


NOPERMS = {'customer_quote.prepare': False, 'customer_quote.review': False, 'customer_quote.authorize': False, 'purchase_order.prepare': False, 'purchase_order.review': False, 'purchase_order.authorize': False}
NOFN = {'buyer': False, 'preparer': False, 'authorizer': False}
EMAIL = f'qa.uc.{RUN}.{TAG.lower()}@supplyflow.invalid'
def payload(**kw):
    p = {'name': f'Persona Empresa QA {TAG}', 'email': EMAIL, 'position': 'Comprador sintético', 'phone': '+52 833 000 0001', 'role': 'buyer', 'status': 'active',
         'access': True, 'password': f'Temp-{uuid.uuid4().hex[:10]}-Qa!', 'functions': dict(NOFN), 'perms': dict(NOPERMS), 'remove_photo': False,
         'actor_password': PASSWORD, 'reason': REASON, 'distinct_person': False}
    p.update(kw); return p
def of(u, **kw):  # ficha actual → payload de actualización (sin contraseña nueva)
    eff = {o['code']: o['effect'] for o in u.get('permission_overrides', [])}
    p = payload(name=u['name'], email=u['email'], position=u.get('position') or '', phone=u.get('phone') or '', role=(u.get('role_codes') or [''])[0],
                status={'active': 'active', 'blocked': 'blocked'}.get(u['status'], 'inactive'), access=u['access_enabled'], password='',
                perms={k: eff.get(k) == 'allow' for k in NOPERMS}, functions={k: eff.get(f'function.{k}') == 'allow' for k in NOFN})
    p.update(kw); return p
err = lambda r: (r.get('error') or {}).get('code'); fld = lambda r: (r.get('error') or {}).get('field')

adm = S(USER)
def listed(uid):
    page = 1
    while True:
        s, r = adm.get(f'/api/v1/users?page={page}')
        for u in r.get('items', []):
            if u['id'] == uid: return u, r
        if not r.get('items') or page * r.get('page_size', 50) >= r.get('total', 0): return None, r
        page += 1
def personnel(cid):
    return adm.get(f'/api/v1/contractors/{cid}/personnel')[1]
def contractor(cid):
    return next((c for c in adm.get('/api/v1/contractors')[1].get('items', []) if c['id'] == cid), None)
def buyers():
    return {b['id']: b for b in adm.get('/api/v1/contractor-management/validation-setup')[1].get('buyers', [])}

uid = None; person = None; revoked = False; revoked_u2 = False; inactive_cid = None; PRE = False
try:
    check('sesión del administrador sintético', adm.login_status == 200)
    check('sin sesión: 401', S().get(C)[0] == 401)
    if NONADMIN:
        o = S(NONADMIN); check('sin Master Admin: 403', o.get(C)[0] == 403); o.logout()
    check('parámetros no admitidos: 422', adm.get(C + '?x=1')[0] == 422)
    st, cat = adm.get(C)
    _, clist = adm.get('/api/v1/contractors')
    if st == 200 and cat.get('code') == 'C1_MIGRATION_REQUIRED':
        raise SystemExit('BLOCKED: C1_MIGRATION_REQUIRED — la base no tiene contractor_companies')
    if st == 200 and cat.get('code') == 'U1_MIGRATION_REQUIRED':
        # Base SIN U1 (estado previo a la migración): comprobaciones de compatibilidad, sin escribir nada.
        PRE = True
        check('sin U1: catálogo 200 con enabled false, U1_MIGRATION_REQUIRED y las empresas de Contratista',
              cat.get('enabled') is False and cat.get('migration') == 'U1_PENDING' and isinstance(cat.get('items'), list)
              and all(i['people'] == 0 for i in cat['items']) and (cat.get('active_contractor') or {}).get('id') == clist.get('active_id'), json.dumps(cat)[:300])
        _, lst = adm.get('/api/v1/users?page=1')
        check('sin U1: la matriz declara U1_PENDING y todos en «uso general»', lst.get('companies') == 'U1_PENDING' and all(x.get('company', 'x') is None for x in lst.get('items', [])))
        target = next((x for x in lst.get('items', []) if x['email'].lower() != USER.lower() and x.get('position') and x.get('role_codes') and x['status'] in ('active', 'inactive', 'blocked')), None)
        if target:
            s, r = adm.save(of(target, company=ZERO), target['id'], target['version'])
            check('sin U1: asignar una empresa → 409 U1_MIGRATION_REQUIRED (campo company), sin cambios', s == 409 and err(r) == 'U1_MIGRATION_REQUIRED' and fld(r) == 'company', f'{s} {err(r)} {fld(r)}')
        check('sin U1: Contratista y Responsable de compras como antes (sin filtro por empresa)', clist.get('personnel_by_company') is False
              and adm.get('/api/v1/contractor-management/validation-setup')[1].get('buyers_by_company') is False)
        if cat.get('items'):
            pc = personnel(cat['items'][0]['id'])
            check('sin U1: el personal de una empresa registrada sigue vacío', pc.get('items') == [] and pc.get('by_company') is False)
        raise SystemExit(0)
    check('catálogo: 200 OK, U1 aplicada, contratista activo = organización de la sesión, sin secretos',
          st == 200 and cat.get('enabled') is True and cat.get('code') == 'OK' and cat.get('migration') == 'U1_APPLIED' and cat.get('missing_grants') == []
          and (cat.get('active_contractor') or {}).get('id') == clist.get('active_id') and clist.get('personnel_by_company') is True
          and not re.search(r'(?i)password|secret|/run/|[0-9a-f]{64}', json.dumps(cat)), json.dumps(cat)[:400])
    ORG = clist.get('active_id'); ORG_NAME = (cat.get('active_contractor') or {}).get('name')
    opt = cat.get('organization_option') or {}
    U2 = opt.get('migration') == 'U2_APPLIED'
    if U2:
        check('U2 aplicada: la organización es opción propia (organization_option OK) y el catálogo cuenta sus personas',
              opt == {'enabled': True, 'code': 'OK', 'migration': 'U2_APPLIED'} and isinstance(cat['active_contractor'].get('people'), int)
              and clist.get('personnel_by_organization') is True, json.dumps(opt))
    else:
        check('sin U2: organization_option U2_MIGRATION_REQUIRED (la organización no es opción propia; Contratista como con U1)',
              opt == {'enabled': False, 'code': 'U2_MIGRATION_REQUIRED', 'migration': 'U2_PENDING'} and clist.get('personnel_by_organization') is False, json.dumps(opt))

    # --- dos empresas sintéticas registradas desde Contratista (cuenta catalogwrite)
    comp = []
    for n in ('A', 'B'):
        s, c = adm.call('POST', '/api/v1/contractors', {'legal_name': f'Empresa U1 {n} {RUN}-{TAG} S.A. de C.V.', 'tax_id': f'QU{n}{TAG}', 'phone': '+52 (81) 5555-0102',
                                                       'email': f'u1.{n.lower()}.{TAG.lower()}@supplyflow.invalid', 'address': 'Av. Sintética 200'})
        if s != 201: raise SystemExit(f'BLOCKED: no se pudo registrar la empresa sintética {n} ({s} {err(c)}); ¿cuenta catalogwrite?')
        comp.append(c['id'])
    A, B = comp
    _, cat = adm.get(C)
    ia = next((i for i in cat['items'] if i['id'] == A), None)
    check('las empresas registradas aparecen en el catálogo (activas, 0 personas)', ia and ia['status'] == 'active' and ia['people'] == 0 and any(i['id'] == B for i in cat['items']), json.dumps(ia))

    # --- alta con empresa
    bad = [('abc', 'formato'), (ZERO, 'inexistente'), (123, 'número')]
    got = [(d, *adm.save(payload(company=v))) for v, d in bad]
    check('empresa inválida en el alta: 422 con campo company (formato → INVALID_USER; inexistente → COMPANY_UNKNOWN)',
          all(s == 422 and fld(r) == 'company' for _, s, r in got) and err(got[1][2]) == 'COMPANY_UNKNOWN' and err(got[0][2]) == err(got[2][2]) == 'INVALID_USER',
          str([(d, s, err(r), fld(r)) for d, s, r in got]))
    key = str(uuid.uuid4()); p0 = payload(company=A)
    s, r = adm.save(p0, key=key)
    u = r if isinstance(r, dict) and 'id' in r else {}
    uid = u.get('id')
    check('alta con empresa: 201 y la respuesta trae la empresa', s == 201 and (u.get('company') or {}).get('id') == A and u['company'].get('status') == 'active', f'{s} {json.dumps(r)[:300]}')
    s2, r2 = adm.save(p0, key=key)
    check('reintento con la misma clave: repite la respuesta (replayed) sin duplicar', s2 in (200, 201) and r2.get('replayed') is True and r2.get('id') == uid
          and (r2.get('company') or {}).get('id') == A, f'{s2} {err(r2)}')
    lu, lst = listed(uid)
    check('matriz: la persona muestra su empresa y la lista declara U1_APPLIED', lu and (lu.get('company') or {}).get('id') == A and lst.get('companies') == 'U1_APPLIED', json.dumps(lu)[:300] if lu else 'no listado')
    others = [x for x in lst.get('items', []) if x['id'] != uid]
    check('matriz: los demás usuarios traen company (objeto o null)', all('company' in x for x in others))
    _, cat = adm.get(C)
    check('catálogo: la empresa A cuenta 1 persona', next(i for i in cat['items'] if i['id'] == A)['people'] == 1)

    # --- Contratista: personal por empresa
    pa = personnel(A); po = personnel(clist['active_id'])
    check('Contratista · Personal de la empresa A lista a la persona (by_company)', pa.get('by_company') is True and [x['name'] for x in pa.get('items', [])] == [p0['name']], json.dumps(pa)[:300])
    check('Contratista · el contratista activo ya no la lista', all(x['name'] != p0['name'] for x in po.get('items', [])))
    ca = contractor(A)
    check('Contratista · matriz: la empresa A cuenta 1 persona activa con acceso', ca and ca['personnel'] == 1 and ca['personnel_total'] == 1 and ca['with_access'] == 1, json.dumps(ca)[:300])

    # --- Gestión del Contratista: Responsable de compras
    bl = buyers()
    person_id = next((x['id'] for x in pa.get('items', [])), None)
    check('Responsable de compras: excluye a la persona asignada a otra empresa', person_id and person_id not in bl)
    setup = adm.get('/api/v1/contractor-management/validation-setup')[1]
    if setup.get('requisitions') and person_id:
        rq = setup['requisitions'][0]['id']
        s, r = adm.call('POST', '/api/v1/contractor-management/validations', {'requisition_id': rq, 'buyer_id': person_id, 'technical': 'Conforme', 'contract': 'Conforme',
                       'budget': 'Disponible', 'strategy': 'Competencia abierta', 'min_quotes': '3', 'deadline': f'{time.localtime().tm_year + 1}-01-15',
                       'criteria': 'Precio, plazo, calidad', 'notes': f'U1 {TAG}'})
        check('Responsable de compras asignado a otra empresa: 422 BUYER_UNAVAILABLE (no se registra la validación)', s == 422 and err(r) == 'BUYER_UNAVAILABLE' and fld(r) == 'buyer_id'
              and 'otra empresa' in (r.get('error') or {}).get('message', ''), f'{s} {r}')

    # --- edición
    s, r = adm.save(of(lu, company=''), uid, lu['version'])
    u2 = r if isinstance(r, dict) and 'id' in r else {}
    check('quitar la empresa («uso general»): 200 y company null', s == 200 and u2.get('company') is None, f'{s} {err(r)}')
    check('versión vencida: 412', adm.save(of(lu, company=B), uid, lu['version'])[0] == 412)
    po = personnel(ORG)
    if U2:
        check('con U2, «uso general» vuelve a Responsable de compras pero NO al personal de la organización (general_use lo cuenta); la empresa A queda vacía',
              person_id in buyers() and all(x['id'] != person_id for x in po.get('items', [])) and po.get('by_organization') is True
              and isinstance(po.get('general_use'), int) and po['general_use'] >= 1 and personnel(A).get('items') == [], json.dumps({k: po.get(k) for k in ('by_organization', 'general_use')}))
    else:
        check('vuelve a la lista de Responsable de compras y al personal del contratista activo; la empresa A queda vacía',
              person_id in buyers() and any(x['id'] == person_id for x in po.get('items', [])) and personnel(A).get('items') == [])
    s, r = adm.save(of(u2, company=B), uid, u2['version'])
    u3 = r if isinstance(r, dict) and 'id' in r else {}
    check('reasignar a la empresa B: 200', s == 200 and (u3.get('company') or {}).get('id') == B, f'{s} {err(r)}')
    s, r = adm.save(of(u3, company=B, name=f'Persona Empresa QA {TAG} (ed)'), uid, u3['version'])
    u4 = r if isinstance(r, dict) and 'id' in r else {}
    check('misma empresa con otro cambio: 200 sin tocar la empresa', s == 200 and (u4.get('company') or {}).get('id') == B, f'{s} {err(r)}')
    s, r = adm.save(of(u4, company=None, phone='+52 833 000 0002'), uid, u4['version'])
    u4b = r if isinstance(r, dict) and 'id' in r else {}
    check('company null: 200 y conserva la empresa B', s == 200 and (u4b.get('company') or {}).get('id') == B, f'{s} {err(r)}')
    s, r = adm.save({k: v for k, v in of(u4b, name=f'Persona Empresa QA {TAG}').items() if k != 'company'}, uid, u4b['version'])
    u5 = r if isinstance(r, dict) and 'id' in r else {}
    check('payload sin company (cliente anterior): 200 y conserva la empresa B', s == 200 and (u5.get('company') or {}).get('id') == B, f'{s} {err(r)}')

    # --- U2: la organización (contratista activo) como opción propia
    if not U2:
        s, r = adm.save(of(u5, company=ORG), uid, u5['version'])
        check('sin U2: elegir la organización → 409 U2_MIGRATION_REQUIRED (campo company), sin cambios', s == 409 and err(r) == 'U2_MIGRATION_REQUIRED' and fld(r) == 'company'
              and (listed(uid)[0].get('company') or {}).get('id') == B, f'{s} {err(r)}')
    else:
        before_org = adm.get(C)[1]['active_contractor']['people']
        s, r = adm.save(of(u5, company=ORG), uid, u5['version'])
        uo = r if isinstance(r, dict) and 'id' in r else {}
        check('U2: asignar la organización: 200 y company = {organización, kind organization}', s == 200 and uo.get('company') == {'id': ORG, 'name': ORG_NAME, 'status': 'active', 'kind': 'organization'},
              f'{s} {err(r)} {uo.get("company")}')
        lo, _ = listed(uid)
        check('U2: la matriz muestra la organización (kind organization) y el catálogo suma 1 persona', lo and (lo.get('company') or {}).get('kind') == 'organization'
              and (lo.get('company') or {}).get('id') == ORG and adm.get(C)[1]['active_contractor']['people'] == before_org + 1, json.dumps(lo.get('company') if lo else None))
        po = personnel(ORG)
        check('U2: «Personal / contactos» de la organización la lista; la empresa B ya no', any(x['id'] == person_id for x in po.get('items', [])) and personnel(B).get('items') == [])
        check('U2: Responsable de compras la acepta (asignada a la organización)', person_id in buyers())
        s, r = adm.save(of(uo, company=ORG, phone='+52 833 000 0003'), uid, uo['version'])
        uo2 = r if isinstance(r, dict) and 'id' in r else {}
        check('U2: misma organización con otro cambio: 200 sin tocarla', s == 200 and (uo2.get('company') or {}).get('kind') == 'organization', f'{s} {err(r)}')
        if ROOT_SQL:
            out = subprocess.run(ROOT_SQL, shell=True, input=f"UPDATE people SET contractor_company_id=(SELECT id FROM contractor_companies WHERE public_id='{A}') WHERE public_id='{person_id}';",
                                 capture_output=True, text=True)
            check('U2: la regla CHECK de la base impide organización y empresa a la vez (UPDATE directo rechazado)', out.returncode != 0 and 'ck_people_contractor_assignment' in (out.stderr + out.stdout))
            root_sql("REVOKE UPDATE (contractor_is_organization) ON supplyflow_dev.people FROM 'supplyflow_useradmin_local'@'%';"); revoked_u2 = True
            _, cs = adm.get(C)
            check('U2 sin su permiso: USERADMIN_GRANTS_INCOMPLETE con 1 faltante', cs.get('code') == 'USERADMIN_GRANTS_INCOMPLETE' and len(cs.get('missing_grants', [])) == 1
                  and (cs.get('organization_option') or {}).get('enabled') is False, json.dumps(cs)[:300])
            s, r = adm.save(of(uo2, company=B), uid, uo2['version'])
            check('U2 sin su permiso: cambiar la empresa → 409 COMPANY_ASSIGNMENT_UNAVAILABLE', s == 409 and err(r) == 'COMPANY_ASSIGNMENT_UNAVAILABLE' and fld(r) == 'company', f'{s} {err(r)}')
            root_sql("GRANT UPDATE (contractor_is_organization) ON supplyflow_dev.people TO 'supplyflow_useradmin_local'@'%';"); revoked_u2 = False
        s, r = adm.save(of(uo2, company=B), uid, uo2['version'])
        u5 = r if isinstance(r, dict) and 'id' in r else {}
        check('U2: de la organización a la empresa B: 200 (kind company) y la organización ya no la lista', s == 200 and (u5.get('company') or {}).get('id') == B
              and u5['company'].get('kind') == 'company' and all(x['id'] != person_id for x in personnel(ORG).get('items', [])), f'{s} {err(r)}')
        e2 = f'qa.uc2.{RUN}.{TAG.lower()}@supplyflow.invalid'
        s, r = adm.save(payload(company=ORG, email=e2, name=f'Persona Organización QA {TAG}', access=False, password=None))
        n2 = r if isinstance(r, dict) and 'id' in r else {}
        check('U2: alta directa con la organización: 201 y kind organization', s == 201 and (n2.get('company') or {}).get('kind') == 'organization'
              and n2['company'].get('id') == ORG, f'{s} {err(r)} {json.dumps(r)[:200]}')
        if n2.get('id'):
            s, r = adm.call('POST', f"/api/v1/users/{n2['id']}/status", {'action': 'delete', 'reason': REASON, 'actor_password': PASSWORD, 'confirm_email': e2}, ifm=n2['version'])
            check('U2: el alta de prueba se elimina (lógico) y deja de contarse en la organización', s == 200 and all(x['name'] != f'Persona Organización QA {TAG}' for x in personnel(ORG).get('items', [])), f'{s} {err(r)}')

    # --- la propia cuenta no cambia su empresa
    me, page = None, 1
    while not me:
        _, rr = adm.get(f'/api/v1/users?page={page}')
        me = next((x for x in rr.get('items', []) if x['email'].lower() == USER.lower()), None)
        if not rr.get('items'): break
        page += 1
    s, r = adm.save(of(me, company=A), me['id'], me['version'])
    check('la propia cuenta no puede cambiar su empresa: 403/409 SELF_NOT_ALLOWED', s in (403, 409) and err(r) == 'SELF_NOT_ALLOWED', f'{s} {err(r)}')

    # --- bitácora
    _, log = adm.get('/api/v1/audit-events?module=users&page_size=50')
    evs = [e for e in log.get('items', []) if (e.get('subject_user_name') or '').startswith(f'Persona Empresa QA {TAG}')]
    blob = json.dumps(evs)
    check('bitácora: users.create con la empresa y users.update con antes/después de company', any(e.get('action') == 'users.create' for e in evs)
          and any(e.get('action') == 'users.update' for e in evs) and A in blob and B in blob and '"company"' in blob and (not U2 or ORG in blob), blob[:400])
    check('bitácora sin contraseñas', not any(p in blob for p in (PASSWORD, p0['password'])))

    # --- con acceso root a la base SINTÉTICA: empresa inactiva y permisos U1 incompletos
    if ROOT_SQL:
        root_sql(f"UPDATE contractor_companies SET status_code='inactive' WHERE public_id='{A}';"); inactive_cid = A
        s, r = adm.save(of(u5, company=A), uid, u5['version'])
        check('empresa inactiva: 422 COMPANY_INACTIVE (campo company)', s == 422 and err(r) == 'COMPANY_INACTIVE' and fld(r) == 'company', f'{s} {err(r)}')
        root_sql(f"UPDATE contractor_companies SET status_code='active' WHERE public_id='{A}';"); inactive_cid = None
        root_sql("REVOKE SELECT ON supplyflow_dev.contractor_companies FROM 'supplyflow_useradmin_local'@'%';"
                 "REVOKE UPDATE (contractor_company_id) ON supplyflow_dev.people FROM 'supplyflow_useradmin_local'@'%';"); revoked = True
        _, cs = adm.get(C)
        check('sin los 2 permisos U1: USERADMIN_GRANTS_INCOMPLETE, enabled false, faltantes nombrados',
              cs.get('enabled') is False and cs.get('code') == 'USERADMIN_GRANTS_INCOMPLETE' and len(cs.get('missing_grants', [])) == 2, json.dumps(cs)[:300])
        s, r = adm.save(of(u5, company=A), uid, u5['version'])
        check('sin los permisos U1: cambiar la empresa → 409 COMPANY_ASSIGNMENT_UNAVAILABLE', s == 409 and err(r) == 'COMPANY_ASSIGNMENT_UNAVAILABLE' and fld(r) == 'company', f'{s} {err(r)}')
        s, r = adm.save({k: v for k, v in of(u5, position='Comprador sintético II').items() if k != 'company'}, uid, u5['version'])
        u5 = r if s == 200 else u5
        check('sin los permisos U1: el resto de la ficha se guarda sin enviar company; la respuesta marca la empresa como no legible (no «uso general»)', s == 200 and u5.get('position') == 'Comprador sintético II'
              and u5.get('company') == {'id': None, 'name': None, 'status': 'unreadable', 'kind': 'company'}, f'{s} {err(r)} {u5.get("company")}')
        lu5, _ = listed(uid)
        check('sin los permisos U1: la matriz (cuenta API) sigue mostrando la empresa B', lu5 and (lu5.get('company') or {}).get('id') == B)
        root_sql("GRANT SELECT ON supplyflow_dev.contractor_companies TO 'supplyflow_useradmin_local'@'%';"
                 "GRANT UPDATE (contractor_company_id) ON supplyflow_dev.people TO 'supplyflow_useradmin_local'@'%';"); revoked = False
        check('permisos restaurados: OK', adm.get(C)[1].get('code') == 'OK')

    # --- eliminación lógica: deja de contarse en la empresa
    lu, _ = listed(uid)
    s, r = adm.call('POST', f'/api/v1/users/{uid}/status', {'action': 'delete', 'reason': REASON, 'actor_password': PASSWORD, 'confirm_email': EMAIL}, ifm=lu['version'])
    _, cat = adm.get(C)
    check('usuario eliminado (lógico): ya no se cuenta en la empresa ni en su personal', s == 200 and next(i for i in cat['items'] if i['id'] == B)['people'] == 0
          and personnel(B).get('items') == [] and contractor(B)['personnel_total'] == 0, f'{s} {err(r)}')
    if s == 200: uid = None
except SystemExit as e:
    if not PRE: raise
finally:
    if ROOT_SQL and revoked_u2:
        root_sql("GRANT UPDATE (contractor_is_organization) ON supplyflow_dev.people TO 'supplyflow_useradmin_local'@'%';")
    if ROOT_SQL and revoked:
        root_sql("GRANT SELECT ON supplyflow_dev.contractor_companies TO 'supplyflow_useradmin_local'@'%';"
                 "GRANT UPDATE (contractor_company_id) ON supplyflow_dev.people TO 'supplyflow_useradmin_local'@'%';")
    if ROOT_SQL and inactive_cid:
        root_sql(f"UPDATE contractor_companies SET status_code='active' WHERE public_id='{inactive_cid}';")
    if uid:
        try:
            lu, _ = listed(uid)
            if lu: adm.save(of(lu, access=False, status='inactive', company=''), uid, lu['version'])
        except Exception:
            pass
    adm.logout()

ok = sum(1 for _, k, _ in results if k)
for n, k, d in results:
    print(('PASS ' if k else 'FAIL ') + n + ('' if k or not d else f'  → {d}'))
print(f'{ok}/{len(results)}')
sys.exit(0 if ok == len(results) else 1)
