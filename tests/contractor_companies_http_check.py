#!/usr/bin/env python3
"""Contratista · contrato HTTP del ALTA de empresas contratistas (POST /api/v1/contractors, migración C1, 3 dic 2026).
ESCRIBE: registra empresas sintéticas en contractor_companies (no se eliminan). Úsese SOLO contra la base sintética con la
migración C1 aplicada y la cuenta catalogwrite reaprovisionada. Exige SF_SYNTHETIC_WRITES=1.
Verifica 401/403/CSRF/415/422 por campo (mismas reglas de ContractorInput), 201 con id y versión 1, idempotencia (reintento
200 sin duplicar; misma clave con otro contenido 409), lectura en la matriz (empresa registrada, no activa; la de la sesión
sigue activa), edición con If-Match = row_version (200 versión 2; vencida 412), logotipo (alta y consulta privada), personal
vacío, bitácora contractor.create y que no haya ruta de baja. Si se da SF_ORG_COUNT_CMD (comando que imprime el número de filas
de organizations), comprueba que el alta NO crea organizaciones.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/contractor_companies_http_check.py
"""
import base64, http.cookiejar, json, os, re, struct, subprocess, sys, urllib.error, urllib.request, uuid, zlib
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', ''); ORG_COUNT = os.environ.get('SF_ORG_COUNT_CMD', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
R = '/api/v1/contractors'; results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = uuid.uuid4().hex[:6].upper()


def png(w, h, rgb=(33, 99, 183)):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
data_url = lambda b, mime='image/png': f'data:{mime};base64,' + base64.b64encode(b).decode()


class S:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())); self.csrf = ''
        if email:
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
            self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
    def get(self, p): return json.loads(self.op.open(API + p).read())
    def raw(self, p):
        try:
            r = self.op.open(API + p); return r.status, r.headers.get('Content-Type', ''), r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers.get('Content-Type', ''), e.read()
    def call(self, method, path, body=None, key='new', ifm=None, csrf=True, ctype='application/json'):
        h = {'Content-Type': ctype}
        if csrf and self.csrf: h['X-SF-CSRF'] = self.csrf
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        if ifm is not None: h['If-Match'] = f'"{ifm}"'
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        try:
            r = self.op.open(urllib.request.Request(API + path, data, h, method=method)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'{}')
    def logout(self):
        try: self.call('POST', '/api/v1/auth/logout', {}, key=None)
        except Exception: pass


orgs = lambda: int(subprocess.run(ORG_COUNT, shell=True, capture_output=True, text=True).stdout.strip() or -1) if ORG_COUNT else None
NEW = {'legal_name': f'Contratista Sintético {RUN} S.A. de C.V.', 'tax_id': f'QAC{RUN}', 'phone': '+52 (81) 5555-0101', 'email': f'contratista.{RUN.lower()}@supplyflow.invalid',
       'address': 'Av. Sintética 100\nParque Industrial QA'}
anon = S()
check('sin sesión: 401', anon.call('POST', R, NEW, csrf=False)[0] == 401)
adm = S(USER)
try:
    first = adm.get(R)
    if not first.get('companies_enabled'):
        raise SystemExit('BLOCKED: la migración C1 (contractor_companies) no está aplicada en esta base')
    org_before = orgs()
    if NONADMIN:
        o = S(NONADMIN); check('sin Master Admin: 403', o.call('POST', R, NEW)[0] == 403); o.logout()
    check('sin X-SF-CSRF: 403 CSRF_INVALID', adm.call('POST', R, NEW, csrf=False)[1].get('error', {}).get('code') == 'CSRF_INVALID')
    check('sin JSON: 415', adm.call('POST', R, b'legal_name=x', ctype='application/x-www-form-urlencoded')[0] == 415)
    check('sin Idempotency-Key: 422 IDEMPOTENCY_KEY_REQUIRED', adm.call('POST', R, NEW, key=None)[1].get('error', {}).get('code') == 'IDEMPOTENCY_KEY_REQUIRED')
    bad = [({**NEW, 'legal_name': ''}, 'legal_name'), ({**NEW, 'legal_name': 'x' * 256}, 'legal_name'), ({**NEW, 'tax_id': 'RFC<script>'}, 'tax_id'), ({**NEW, 'phone': 'llamar'}, 'phone'),
           ({**NEW, 'email': 'qa@'}, 'email'), ({**NEW, 'address': 'y' * 4001}, 'address'), ({**NEW, 'logo': {'data': 'data:image/svg+xml;base64,PHN2Zy8+', 'name': 'x.svg'}}, 'logo'),
           ({**NEW, 'status': 'inactive'}, 'body'), ({**NEW, 'id': str(uuid.uuid4())}, 'body'), (['lista'], 'body')]
    got = [(f, *adm.call('POST', R, b)) for b, f in bad]
    check('cuerpo inválido: 422 INVALID_CONTRACTOR con el campo (mismas reglas de ContractorInput)', all(st == 422 and r.get('error', {}).get('code') == 'INVALID_CONTRACTOR' and r['error'].get('field') == f for f, st, r in got),
          str([(f, st, r.get('error', {}).get('field')) for f, st, r in got if st != 422 or r.get('error', {}).get('field') != f]))

    key = str(uuid.uuid4())
    st, c = adm.call('POST', R, NEW, key=key)
    check('alta: 201 con id (UUID), versión 1, estatus activo y razón social', st == 201 and re.match(r'^[0-9a-f-]{36}$', c.get('id', '')) and c.get('version') == 1 and c.get('status') == 'active'
          and c.get('legal_name') == NEW['legal_name'] and c.get('replayed') is False, f'{st} {c}')
    CID = c.get('id', '')
    st2, c2 = adm.call('POST', R, NEW, key=key)
    check('reintento con la misma clave: 200 con la misma empresa (sin duplicar)', st2 == 200 and c2.get('id') == CID and c2.get('replayed') is True, f'{st2} {c2}')
    check('misma clave con otro contenido: 409', adm.call('POST', R, {**NEW, 'phone': '555 000 2222'}, key=key)[0] == 409)
    lst = adm.get(R); items = lst['items']; row = next((x for x in items if x['id'] == CID), None)
    check('la matriz la muestra: registrada (kind company), no activa, versión 1 y con sus datos', row is not None and row.get('kind') == 'company' and row.get('active') is False and row.get('version') == 1
          and row['legal_name'] == NEW['legal_name'] and row['tax_identifier'] == NEW['tax_id'] and row['phone'] == NEW['phone'] and row['email'] == NEW['email'] and row['postal_address'] == NEW['address'], str(row))
    check('una sola fila por alta (el reintento no duplicó)', sum(1 for x in items if x['legal_name'] == NEW['legal_name']) == 1)
    check('la empresa de la sesión sigue primera y activa; el resumen cuenta las registradas', items[0].get('kind') == 'organization' and items[0].get('active') is True and lst['active_id'] == items[0]['id']
          and lst['summary']['companies'] == first['summary']['companies'] + 1 and lst['total'] == first['total'] + 1, str(lst['summary']))
    check('búsqueda por RFC encuentra la empresa registrada', any(x['id'] == CID for x in adm.get(f"{R}?q={NEW['tax_id']}")['items']))
    if ORG_COUNT:
        check('el alta NO crea filas en organizations', orgs() == org_before, f'{org_before} → {orgs()}')

    EDIT = {**NEW, 'legal_name': NEW['legal_name'] + ' (editada)', 'phone': '+52 81 5555 0202', 'logo': {'data': data_url(png(24, 12)), 'name': 'logo.png'}}
    st, u = adm.call('PUT', f'{R}/{CID}', EDIT, ifm=1)
    check('edición de la empresa registrada (If-Match 1): 200, versión 2 y campos cambiados', st == 200 and u.get('version') == 2 and {'legal_name', 'phone', 'logo_file'} <= set(u.get('changed', [])), f'{st} {u}')
    check('versión vencida (If-Match 1 otra vez): 412 STALE_VERSION', adm.call('PUT', f'{R}/{CID}', {**EDIT, 'phone': '555'}, ifm=1)[0] == 412)
    row = next(x for x in adm.get(R)['items'] if x['id'] == CID)
    check('la matriz lee la edición (versión 2, logotipo propio guardado)', row['version'] == 2 and row['legal_name'] == EDIT['legal_name'] and row['has_logo'] is True and row['logo_stored'] is True, str({k: row[k] for k in ('version', 'has_logo', 'logo_stored')}))
    lst_, ctype, body = adm.raw(f'{R}/{CID}/logo')
    check('logotipo de la empresa registrada: 200 PNG desde el resguardo privado', lst_ == 200 and ctype.startswith('image/png') and body[:8] == b'\x89PNG\r\n\x1a\n', f'{lst_} {ctype}')
    with_logo = {**NEW, 'legal_name': f'Contratista con logo {RUN}', 'tax_id': '', 'phone': '', 'email': '', 'address': '', 'logo': {'data': data_url(png(10, 10)), 'name': 'l.png'}}
    st, c3 = adm.call('POST', R, with_logo)
    check('alta con logotipo y solo la razón social: 201', st == 201 and c3.get('version') == 1 and adm.raw(f"{R}/{c3.get('id')}/logo")[0] == 200, f'{st} {c3}')
    pr = adm.get(f'{R}/{CID}/personnel')
    check('personal de una empresa registrada: lista vacía (200), no 404', pr['total'] == 0 and pr['items'] == [] and pr['contractor']['id'] == CID)
    aud = [x for x in adm.get('/api/v1/audit-events?module=catalogs&page_size=50')['items'] if x['action'] == 'contractor.create']
    check('bitácora: contractor.create registrada', len(aud) >= 1, str(len(aud)))
    check('sin ruta de baja (DELETE ≠ 2xx)', not 200 <= adm.call('DELETE', f'{R}/{CID}', {})[0] < 300)
finally:
    adm.logout()
w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else str(d)[:300]}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nContratista · alta de empresas (HTTP): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
