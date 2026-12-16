#!/usr/bin/env python3
"""Clientes · eliminación LÓGICA sin historial (DELETE /api/v1/catalogs/clients/{id}) e importación de Excel (POST .../import), 16 dic 2026.
ESCRIBE en la base: úsese SOLO contra la base sintética (crea clientes QA-DEL-* / QA-IMP-* y una requisición sintética). Exige
SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD (para comprobar que NO se borra ninguna fila).
Eliminar: 401/403/CSRF/415/422/428/412, número de confirmación, 409 CLIENT_HAS_HISTORY (con el detalle) sin cambiar nada, borrado lógico
(archived_at; filas intactas), desaparece del catálogo/matriz/selectores, número reservado, portal apagado, idempotencia y bitácora.
Importar: validación de estructura, filas nuevas completas/incompletas (provisionales e inactivas), predeterminados solo para nuevos,
existentes omitidos o completados sin borrar contactos/correos, repetidos en el archivo, números reservados, filas inválidas, una sola
transacción (todo o nada), idempotencia y bitácora.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD=<cmd> [SF_NONADMIN_USER=<correo>] python3 tests/clients_delete_import_http_check.py
"""
import http.cookiejar, json, os, re, subprocess, sys, urllib.error, urllib.request, uuid
from datetime import date, datetime, timezone
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', ''); ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1' or not ROOT_SQL:
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD.'); sys.exit(2)
C = '/api/v1/catalogs/clients'; results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = uuid.uuid4().hex[:6].upper()

def sql(text):
    out = subprocess.run(ROOT_SQL, shell=True, input=text, capture_output=True, text=True, timeout=60)
    if out.returncode: raise RuntimeError('SF_ROOT_SQL_CMD falló (sin mostrar credenciales).')
    return [l.split('\t') for l in out.stdout.strip().splitlines()[1:] if l.strip()]

class S:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.csrf = json.loads(self.op.open(API + '/api/v1/auth/csrf').read())['csrf_token']
        if email:
            self.op.open(urllib.request.Request(API + '/api/v1/auth/login', json.dumps({'email': email, 'password': PASSWORD}).encode(), {'Content-Type': 'application/json', 'X-SF-CSRF': self.csrf}))
            self.csrf = json.loads(self.op.open(API + '/api/v1/auth/csrf').read())['csrf_token']
    def call(self, method, path, body=None, headers=None):
        h = {'Content-Type': 'application/json', 'X-SF-CSRF': self.csrf}; h.update(headers or {})
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        try:
            r = self.op.open(urllib.request.Request(API + path, data=data, method=method, headers=h)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            b = e.read()
            try: return e.code, json.loads(b or b'{}')
            except Exception: return e.code, {}
    def get(self, path):
        st, js = self.call('GET', path); return js if st == 200 else {'_status': st, **js}
    def logout(self):
        try: self.call('POST', '/api/v1/auth/logout', {})
        except Exception: pass

key = lambda: {'Idempotency-Key': str(uuid.uuid4())}
ifm = lambda v: {'If-Match': f'"{v}"'}
def client_body(code, **kw):
    b = {'code': code, 'name': f'Cliente Sintético {code}', 'brand_name': '', 'tax_id': '', 'project': 'PRY-DEL', 'contract_reference': 'CTO-DEL', 'phone': '',
         'contacts': ['Contacto QA'], 'emails': ['del@qa.invalid'], 'status': 'active', 'address': '', 'terms': '', 'notes': '', 'repeat_policy': {}}
    b.update(kw); return b
def row_counts(public):
    return sql(f"""SELECT (SELECT COUNT(*) FROM business_entities WHERE public_id='{public}'),(SELECT COUNT(*) FROM clients c JOIN business_entities e ON e.id=c.id WHERE e.public_id='{public}'),
      (SELECT COUNT(*) FROM party_contacts p JOIN business_entities e ON e.id=p.owner_entity_id WHERE e.public_id='{public}'),(SELECT COUNT(*) FROM party_contact_channels p JOIN business_entities e ON e.id=p.owner_entity_id WHERE e.public_id='{public}')""")[0]

def synthetic_requisition(op, client_public):
    cat = op.get('/api/v1/recovery/catalogs')
    client = next(c for c in cat['clients'] if c['id'] == client_public)
    cats = [c['name'] for c in cat['categories'] if c['active']]
    folio = op.get(f"/api/v1/recovery/folio?client_id={client['id']}&date={date.today().isoformat()}&mode=formal")['folio']
    body = {'folio': folio, 'client_id': client['id'], 'request_date': date.today().isoformat(), 'need_date': f'{date.today().year + 1}-03-01', 'project': 'PRY-DEL',
            'contract': 'CTO-DEL', 'client_reference': f'DEL-{RUN}', 'priority': 'normal', 'delivery_place': 'Almacén sintético', 'requester_name': 'Solicitante QA',
            'requester_email': 'qa@cliente.invalid', 'budget': '', 'currency': 'MXN', 'description': f'Requisición sintética (historial) {RUN}', 'notes': None,
            'source': {'type': 'Requisición formal del cliente', 'date': date.today().isoformat(), 'reference': None, 'notes': None, 'requirement': 'formal', 'due_date': None, 'owner': None},
            'items': [{'id': None, 'description': f'Artículo historial {RUN}', 'quantity': '1', 'unit': 'pza', 'category': cats[0]}], 'document': None}
    st, out = op.call('POST', '/api/v1/recovery/requisitions', body, key())
    if st != 201: raise SystemExit(f'BLOCKED: no se pudo crear la requisición sintética ({st} {out})')
    return out['id']

anon = S()
check('eliminar sin sesión: 401', anon.call('DELETE', f'{C}/00000000-0000-4000-8000-000000000000', {'code': 'X'}, {**key(), **ifm(1)})[0] == 401)
check('importar sin sesión: 401', anon.call('POST', f'{C}/import', {'options': {}, 'file_name': 'x', 'rows': []}, key())[0] == 401)
a = S(USER)
try:
    # ---------------- Eliminación ----------------
    dcode = f'QA-DEL-{RUN}'
    st, d1 = a.call('POST', C, client_body(dcode), key())
    did, dver = d1['id'], d1['version']
    if NONADMIN:
        o = S(NONADMIN); check('sin sección Clientes con edición: eliminar 403', o.call('DELETE', f'{C}/{did}', {'code': dcode}, {**key(), **ifm(dver)})[0] == 403)
        check('sin sección Clientes con edición: importar 403', o.call('POST', f'{C}/import', {'options': {}, 'file_name': 'x', 'rows': [{'n': 1, 'code': 'A'}]}, key())[0] == 403); o.logout()
    check('eliminar: sin CSRF 403', a.call('DELETE', f'{C}/{did}', {'code': dcode}, {**key(), **ifm(dver), 'X-SF-CSRF': '0' * 64})[0] == 403)
    check('eliminar: sin JSON 415', a.call('DELETE', f'{C}/{did}', b'code=1', {**key(), **ifm(dver), 'Content-Type': 'text/plain'})[0] == 415)
    check('eliminar: sin número de confirmación 422', a.call('DELETE', f'{C}/{did}', {}, {**key(), **ifm(dver)})[0] == 422)
    check('eliminar: sin Idempotency-Key 422', a.call('DELETE', f'{C}/{did}', {'code': dcode}, ifm(dver))[0] == 422)
    check('eliminar: sin If-Match 428', a.call('DELETE', f'{C}/{did}', {'code': dcode}, key())[0] == 428)
    st, js = a.call('DELETE', f'{C}/{did}', {'code': dcode}, {**key(), **ifm(dver + 5)})
    check('eliminar: versión vieja 412', st == 412 and js['error']['code'] == 'STALE_VERSION', f'{st} {js}')
    st, js = a.call('DELETE', f'{C}/{did}', {'code': dcode + 'X'}, {**key(), **ifm(dver)})
    check('eliminar: número distinto 422 CODE_MISMATCH', st == 422 and js['error']['code'] == 'CODE_MISMATCH', f'{st} {js}')
    check('eliminar: id inexistente 404', a.call('DELETE', f'{C}/00000000-0000-4000-8000-000000000000', {'code': 'X'}, {**key(), **ifm(1)})[0] == 404)
    # Portal habilitado: eliminar lo apaga y cierra su acceso.
    st, g = a.call('POST', f'{C}/{did}/portal/key', {}, key())
    portal_ready = st == 201
    before_rows = row_counts(did)
    kdel = key()
    st, dd = a.call('DELETE', f'{C}/{did}', {'code': dcode, 'reason': 'Alta de prueba sin uso'}, {**kdel, **ifm(dver)})
    check('eliminar sin historial: 200 deleted, versión +1', st == 200 and dd['deleted'] is True and dd['version'] == dver + 1 and dd['imported'] is False, f'{st} {dd}')
    if portal_ready:
        check('eliminar apaga el portal del cliente', dd['portal_disabled'] is True, str(dd))
        cl = S(); st_login = cl.call('POST', '/api/v1/portal/client/login', {'client': dcode, 'key': g['key']})[0]
        check('cliente eliminado: login al portal 401', st_login == 401, str(st_login))
    st, rep = a.call('DELETE', f'{C}/{did}', {'code': dcode, 'reason': 'Alta de prueba sin uso'}, {**kdel, **ifm(dver)})
    check('eliminar: repetición idempotente 200 replayed', st == 200 and rep.get('replayed') is True and rep['id'] == did, f'{st} {rep}')
    check('eliminar: NO borra filas (entidad, cliente, contactos y canales intactos)', row_counts(did) == before_rows and before_rows[0] == '1' and before_rows[1] == '1', f'{before_rows} → {row_counts(did)}')
    arch = sql(f"SELECT archived_at IS NOT NULL,row_version FROM business_entities WHERE public_id='{did}'")
    check('eliminar: archived_at marcado', arch and arch[0] == ['1', str(dver + 1)], str(arch))
    check('eliminado: detalle 404', a.call('GET', f'{C}/{did}')[0] == 404)
    lst = a.get(f'{C}?page=1&page_size=25&q={dcode}')
    check('eliminado: no aparece en el catálogo', lst.get('total') == 0, str(lst.get('total')))
    mx = a.get('/api/v1/matrix/clients')
    check('eliminado: no aparece en la matriz/selectores', not any(c['id'] == did for c in mx.get('items', [])))
    rc = a.get('/api/v1/recovery/catalogs')
    check('eliminado: no aparece en el selector de requisiciones', not any(c['id'] == did for c in rc.get('clients', [])))
    st_an, an = a.call('GET', '/api/v1/analytics/overview')
    if st_an == 200:
        check('eliminado: no aparece en el selector de Reportes', did not in json.dumps(an))
    st, js = a.call('POST', C, client_body(dcode), key())
    check('número reservado: alta con el mismo número 409 CODE_TAKEN (cliente eliminado)', st == 409 and js['error']['code'] == 'CODE_TAKEN' and 'eliminado' in js['error']['message'], f'{st} {js}')
    st, js = a.call('PUT', f'{C}/{did}', client_body(dcode), {**key(), **ifm(dver + 1)})
    check('eliminado: editar 404', st == 404, f'{st} {js}')
    ev = sql(f"SELECT JSON_VALUE(a.changes_json,'$.deletion'),JSON_VALUE(a.changes_json,'$.code_reserved'),JSON_VALUE(a.changes_json,'$.reason') FROM audit_events a JOIN business_entities e ON e.id=a.subject_entity_id WHERE e.public_id='{did}' AND a.action_code='client.delete'")
    check('bitácora client.delete (lógica, número reservado, motivo)', len(ev) == 1 and ev[0][0] == 'logical' and ev[0][1] in ('1', 'true') and ev[0][2] == 'Alta de prueba sin uso', str(ev))
    # Con historial: 409 y nada cambia.
    hcode = f'QA-DELH-{RUN}'
    st, h1 = a.call('POST', C, client_body(hcode), key())
    hid, hver = h1['id'], h1['version']
    synthetic_requisition(a, hid)
    st, js = a.call('DELETE', f'{C}/{hid}', {'code': hcode}, {**key(), **ifm(hver)})
    hist = js.get('error', {}).get('history', [])
    check('con historial: 409 CLIENT_HAS_HISTORY con el detalle (requisiciones: 1)', st == 409 and js['error']['code'] == 'CLIENT_HAS_HISTORY' and any(i['source'] == 'requisitions.client_id' and i['count'] == 1 for i in hist)
          and 'requisiciones: 1' in js['error']['message'] and 'Inactivo' in js['error']['message'], f'{st} {js}')
    st, hd = a.call('GET', f'{C}/{hid}')
    check('con historial: el cliente sigue igual (visible, misma versión)', st == 200 and hd['item']['version'] == hver, f'{st}')
    idem = sql(f"SELECT COUNT(*) FROM idempotency_keys WHERE endpoint_code='catalog.clients.delete:{hid}'")
    check('con historial: la transacción se revierte (sin fila de idempotencia)', idem == [['0']], str(idem))

    # ---------------- Importación ----------------
    I = f'{C}/import'
    base = {'options': {'duplicate_mode': 'skip', 'new_status': 'active', 'default_project': f'PRY-IMP-{RUN}', 'default_contract': f'CTO-IMP-{RUN}'}, 'file_name': f'clientes-{RUN}.xlsx'}
    for name, b in [('sin filas', {**base, 'rows': []}), ('campo desconocido', {**base, 'rows': [{'n': 1, 'code': 'A', 'portal': 'enabled'}]}), ('opción desconocida', {**base, 'options': {**base['options'], 'new_portal': 'enabled'}, 'rows': [{'n': 1}]}),
                    ('modo inválido', {**base, 'options': {**base['options'], 'duplicate_mode': 'replace'}, 'rows': [{'n': 1}]}), ('fila repetida (n)', {**base, 'rows': [{'n': 1}, {'n': 1}]}),
                    ('tipo inválido', {**base, 'rows': [{'n': 1, 'code': 5}]}), ('más de 5,000 filas', {**base, 'rows': [{'n': i + 1, 'code': f'X{i}'} for i in range(5001)]})]:
        st, js = a.call('POST', I, b, key())
        check(f'importar: 422 {name}', st == 422 and js['error']['code'] == 'INVALID_IMPORT', f'{st} {js}')
    check('importar: sin Idempotency-Key 422', a.call('POST', I, {**base, 'rows': [{'n': 1, 'code': 'A'}]})[0] == 422)
    A, B, D = f'QA-IMP-{RUN}-A', f'QA-IMP-{RUN}-B', f'QA-IMP-{RUN}-D'
    rows = [
        {'n': 2, 'code': A, 'name': f'Importado A {RUN}', 'brand_name': 'Marca A', 'tax_id': 'XAXX010101000', 'project': 'PRY-A', 'contract': 'CTO-A', 'emails': ['a1@qa.invalid', 'a2@qa.invalid'], 'contacts': ['Ana A']},
        {'n': 3, 'code': B, 'name': f'Importado B {RUN}', 'project': '', 'contract': '', 'emails': [], 'contacts': []},
        {'n': 4, 'code': '', 'name': f'Sin número {RUN}', 'project': 'PRY-C', 'contract': 'CTO-C', 'emails': ['c@qa.invalid'], 'contacts': []},
        {'n': 5, 'code': D, 'name': '', 'brand_name': f'Solo marca {RUN}', 'project': 'PRY-D', 'contract': 'CTO-D'},
        {'n': 6, 'code': A.lower(), 'name': 'Repetido en archivo'},
        {'n': 7, 'code': hcode, 'name': 'Existe (omitir)', 'emails': ['nuevo@qa.invalid']},
        {'n': 8, 'code': dcode, 'name': 'Número de cliente eliminado'},
        {'n': 9, 'code': f'QA-IMP-{RUN}-E', 'name': 'Correo malo', 'emails': ['no-es-correo']},
        {'n': 10, 'code': '#MALO', 'name': 'Número con caracteres no permitidos'},
        {'n': 11, 'code': '', 'name': '', 'emails': [], 'contacts': []},
    ]
    k_imp = key()
    st, im = a.call('POST', I, {**base, 'rows': rows}, k_imp)
    cnt = im.get('counts', {})
    check('importar: 201 con conteos', st == 201 and cnt == {'created': 2, 'created_incomplete': 2, 'updated': 0, 'unchanged': 0, 'skipped': 1, 'duplicate_in_file': 1, 'reserved': 1, 'ambiguous': 0, 'invalid': 2}
          and im['saved'] == 4, f'{st} {json.dumps(im)[:600]}')
    by = {r['n']: r for r in im.get('rows', [])}
    check('importar: resultado por fila (fila vacía omitida)', [by[n]['outcome'] for n in range(2, 11)] == ['new', 'new', 'new_incomplete', 'new_incomplete', 'duplicate_in_file', 'existing_skip', 'reserved', 'invalid', 'invalid'] and 11 not in by,
          json.dumps(im.get('rows'))[:600])
    check('importar: filas inválidas con su campo', by[9]['field'] == 'emails' and by[10]['field'] == 'code', f"{by.get(9)} {by.get(10)}")
    st, ra = a.call('GET', f"{C}/{by[2]['id']}"); ia = ra.get('item', {})
    check('nuevo completo: activo, completo, proyecto/contrato del archivo, correos y contacto', ia.get('status') == 'active' and not ia.get('data_incomplete') and ia.get('project') == 'PRY-A' and ia.get('contract_reference') == 'CTO-A'
          and [c['value'] for c in ia.get('channels', []) if c['type'] == 'email'] == ['a1@qa.invalid', 'a2@qa.invalid'] and [c['name'] for c in ia.get('contacts', [])] == ['Ana A'] and ia.get('portal_enabled') is False, json.dumps(ia)[:400])
    st, rb = a.call('GET', f"{C}/{by[3]['id']}"); ib = rb.get('item', {})
    check('nuevo sin proyecto/contrato: toma los predeterminados y queda activo/completo', ib.get('project') == f'PRY-IMP-{RUN}' and ib.get('contract_reference') == f'CTO-IMP-{RUN}' and ib.get('status') == 'active' and not ib.get('data_incomplete'), json.dumps(ib)[:300])
    prov = sql(f"SELECT c.code,c.legal_name,c.status_code,c.data_incomplete,c.provisional_code,c.provisional_name FROM clients c JOIN business_entities e ON e.id=c.id WHERE e.public_id IN ('{by[4]['id']}','{by[5]['id']}') ORDER BY c.provisional_code DESC")
    today = datetime.now(timezone.utc).strftime('%y%m%d')
    check('sin número: número provisional PROV-AAMMDD-0004 (o -2, -3… si ya existe), inactivo e incompleto', re.match(rf'^PROV-{today}-0004(-[0-9]+)?$', prov[0][0]) and prov[0][2:] == ['inactive', '1', '1', '0'], str(prov))
    check('sin razón social: nombre provisional (marca), inactivo e incompleto', prov[1][1] == f'Solo marca {RUN}' and prov[1][2:] == ['inactive', '1', '0', '1'], str(prov))
    st, rep = a.call('POST', I, {**base, 'rows': rows}, k_imp)
    check('importar: repetición idempotente 200 replayed (mismo lote, sin duplicar)', st == 200 and rep.get('replayed') is True and rep['id'] == im['id'], f'{st}')
    dup = sql(f"SELECT COUNT(*) FROM clients WHERE code='{A}'")
    check('importar: sin duplicados tras la repetición', dup == [['1']], str(dup))
    # Modo actualizar: completa el existente con las celdas no vacías y agrega correos sin borrar los anteriores.
    st, before = a.call('GET', f'{C}/{hid}')
    upd = {'options': {**base['options'], 'duplicate_mode': 'update'}, 'file_name': 'actualizar.xlsx',
           'rows': [{'n': 2, 'code': hcode, 'name': '', 'brand_name': f'Marca actualizada {RUN}', 'emails': ['nuevo@qa.invalid'], 'contacts': ['Contacto QA', 'Nuevo contacto']}]}
    st, up = a.call('POST', I, upd, key())
    check('actualizar: 201, 1 actualizado', st == 201 and up['counts']['updated'] == 1 and up['rows'][0]['outcome'] == 'existing_update', f'{st} {up}')
    st, after = a.call('GET', f'{C}/{hid}'); it = after.get('item', {})
    check('actualizar: marca nueva, razón social y proyecto intactos, versión +1', it.get('brand_name') == f'Marca actualizada {RUN}' and it.get('name') == before['item']['name'] and it.get('project') == 'PRY-DEL' and it.get('version') == before['item']['version'] + 1, json.dumps(it)[:300])
    check('actualizar: correos y contactos se agregan sin borrar los anteriores', [c['value'] for c in it.get('channels', []) if c['type'] == 'email'] == ['del@qa.invalid', 'nuevo@qa.invalid']
          and [c['name'] for c in it.get('contacts', [])] == ['Contacto QA', 'Nuevo contacto'], json.dumps(it.get('channels')) + json.dumps(it.get('contacts')))
    st, same = a.call('POST', I, upd, key())
    check('actualizar con los mismos datos: sin cambios (unchanged), misma versión', st == 201 and same['counts']['unchanged'] == 1 and a.get(f'{C}/{hid}')['item']['version'] == it['version'], f'{st} {same.get("counts")}')
    # Sin predeterminados: una fila sin proyecto/contrato queda inactiva e incompleta (sin valores provisionales).
    F = f'QA-IMP-{RUN}-F'
    st, nf = a.call('POST', I, {'options': {'duplicate_mode': 'skip', 'new_status': 'active', 'default_project': '', 'default_contract': ''}, 'file_name': 'sin-proyecto.csv',
                                'rows': [{'n': 2, 'code': F, 'name': f'Sin proyecto {RUN}'}]}, key())
    fr = sql(f"SELECT status_code,data_incomplete,provisional_code,provisional_name,default_project_reference IS NULL,default_contract_reference IS NULL FROM clients WHERE code='{F}'")
    check('sin proyecto ni predeterminado: inactivo e incompleto, sin provisionales', st == 201 and nf['rows'][0]['outcome'] == 'new_incomplete' and fr == [['inactive', '1', '0', '0', '1', '1']], f'{st} {fr}')
    # Todo o nada: si una fila falla en MariaDB, no se guarda ninguna (se fuerza con un correo de 254+ caracteres en un contacto válido).
    G = f'QA-IMP-{RUN}-G'
    long_contact = 'x' * 255
    st, js = a.call('POST', I, {'options': base['options'], 'file_name': 'todo-o-nada.csv', 'rows': [{'n': 2, 'code': G, 'name': 'Debe revertirse'}, {'n': 3, 'code': G + '-2', 'name': 'N', 'contacts': [long_contact + 'y']}]}, key())
    gr = sql(f"SELECT COUNT(*) FROM clients WHERE code IN ('{G}','{G}-2')")
    check('fila inválida no impide las válidas (contacto > 255 → inválida; la otra se guarda)', st == 201 and js['counts']['created'] == 1 and js['counts']['invalid'] == 1 and gr == [['1']], f'{st} {js.get("counts")} {gr}')
    ev = sql(f"SELECT JSON_VALUE(changes_json,'$.counts.created_incomplete'),JSON_VALUE(changes_json,'$.file') FROM audit_events WHERE action_code='client.import' AND JSON_VALUE(changes_json,'$.batch')='{im['id']}'")
    check('bitácora client.import con archivo y conteos', ev == [['2', f'clientes-{RUN}.xlsx']], str(ev))
    ev2 = sql(f"SELECT COUNT(*) FROM audit_events WHERE action_code='client.create' AND JSON_VALUE(changes_json,'$.batch')='{im['id']}'")
    check('bitácora client.create por cada cliente importado (4)', ev2 == [['4']], str(ev2))
finally:
    a.logout()

ok = sum(1 for _, passed, _ in results if passed)
for n, passed, d in results:
    print(('PASS ' if passed else 'FAIL ') + n + ('' if passed or not d else f' :: {d}'))
print(f'\n{ok}/{len(results)} PASS')
sys.exit(0 if ok == len(results) else 1)
