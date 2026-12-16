#!/usr/bin/env python3
"""Proveedores · eliminación LÓGICA sin historial (DELETE /api/v1/catalogs/suppliers/{id}), 17 dic 2026 (autorizado: «Habilitar eliminar»).
ESCRIBE en la base: úsese SOLO contra la base sintética (crea proveedores QA-SDEL-* y un suministro sintético). Exige SF_SYNTHETIC_WRITES=1 y
SF_ROOT_SQL_CMD (para comprobar que NO se borra ninguna fila).
Comprueba 401/403/CSRF/415/422/428/412/404, número de confirmación, borrado lógico (archived_at; filas intactas), desaparece del catálogo, de
los selectores de Suministros/Servicios/RFQ y del conteo del Dashboard, número reservado, edición y alta de suministros rechazadas,
idempotencia, bitácora supplier.delete y 409 SUPPLIER_HAS_HISTORY (suministro registrado) sin cambiar nada.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD=<cmd> [SF_NONADMIN_USER=<correo>] python3 tests/suppliers_delete_http_check.py
"""
import http.cookiejar, json, os, re, subprocess, sys, urllib.error, urllib.request, uuid
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', ''); ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1' or not ROOT_SQL:
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD.'); sys.exit(2)
P = '/api/v1/catalogs/suppliers'; results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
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
def supplier_body(code, **kw):
    b = {'code': code, 'name': f'Proveedor Sintético {code}', 'tax_id': 'XAXX010101000', 'supplier_key': f'CLAVE-{code}', 'contacts': ['Rosa QA'],
         'emails': ['rosa@prov.invalid'], 'phones': ['81-1000-2000'], 'category': 'Materiales', 'status': 'authorized', 'currency': 'MXN',
         'credit_type': 'Crédito', 'credit_days': 30, 'lead_time_value': 5, 'lead_time_unit': 'días hábiles', 'rating': 80, 'document_notes': '', 'notes': 'Alta sintética para eliminar'}
    b.update(kw); return b
def offering_body(sup, name):
    return {'supplier_id': sup, 'name': name, 'type': 'product', 'category': 'Materiales', 'brand': 'MarcaQA', 'model': 'MOD-1', 'description': 'Suministro sintético',
            'lead_time_value': 5, 'lead_time_unit': 'días hábiles', 'credit_type': 'Crédito', 'credit_days': 30, 'currency': 'MXN', 'minimum_order': '10 piezas',
            'valid_until': '2027-06-30', 'coverage': 'Nacional', 'status': 'active', 'notes': 'Alta sintética'}
def row_counts(public):
    return sql(f"""SELECT (SELECT COUNT(*) FROM business_entities WHERE public_id='{public}'),(SELECT COUNT(*) FROM suppliers s JOIN business_entities e ON e.id=s.id WHERE e.public_id='{public}'),
      (SELECT COUNT(*) FROM party_contacts p JOIN business_entities e ON e.id=p.owner_entity_id WHERE e.public_id='{public}'),(SELECT COUNT(*) FROM party_contact_channels p JOIN business_entities e ON e.id=p.owner_entity_id WHERE e.public_id='{public}')""")[0]
def supplier_count():
    return int(sql("SELECT COUNT(*) FROM suppliers s JOIN business_entities e ON e.id=s.id AND e.organization_id=s.organization_id WHERE e.archived_at IS NULL")[0][0])

anon = S()
check('sin sesión: 401', anon.call('DELETE', f'{P}/00000000-0000-4000-8000-000000000000', {'code': 'X'}, {**key(), **ifm(1)})[0] == 401)
a = S(USER)
try:
    dcode = f'QA-SDEL-{RUN}'
    st, d1 = a.call('POST', P, supplier_body(dcode), key())
    if st != 201: raise SystemExit(f'BLOCKED: no se pudo crear el proveedor sintético ({st} {d1})')
    did, dver = d1['id'], d1['version']
    if NONADMIN:
        o = S(NONADMIN); check('sin sección Proveedores con edición: 403', o.call('DELETE', f'{P}/{did}', {'code': dcode}, {**key(), **ifm(dver)})[0] == 403); o.logout()
    check('sin CSRF: 403', a.call('DELETE', f'{P}/{did}', {'code': dcode}, {**key(), **ifm(dver), 'X-SF-CSRF': '0' * 64})[0] == 403)
    check('sin JSON: 415', a.call('DELETE', f'{P}/{did}', b'code=1', {**key(), **ifm(dver), 'Content-Type': 'text/plain'})[0] == 415)
    st, js = a.call('DELETE', f'{P}/{did}', {}, {**key(), **ifm(dver)})
    check('sin número de confirmación: 422 (mensaje de proveedor)', st == 422 and js['error']['code'] == 'INVALID_SUPPLIER' and 'número de proveedor' in js['error']['message'], f'{st} {js}')
    check('campo desconocido: 422', a.call('DELETE', f'{P}/{did}', {'code': dcode, 'force': True}, {**key(), **ifm(dver)})[0] == 422)
    check('motivo con caracteres de control: 422', a.call('DELETE', f'{P}/{did}', {'code': dcode, 'reason': 'a\x07b'}, {**key(), **ifm(dver)})[0] == 422)
    check('sin Idempotency-Key: 422', a.call('DELETE', f'{P}/{did}', {'code': dcode}, ifm(dver))[0] == 422)
    check('sin If-Match: 428', a.call('DELETE', f'{P}/{did}', {'code': dcode}, key())[0] == 428)
    st, js = a.call('DELETE', f'{P}/{did}', {'code': dcode}, {**key(), **ifm(dver + 5)})
    check('versión vieja: 412 STALE_VERSION', st == 412 and js['error']['code'] == 'STALE_VERSION', f'{st} {js}')
    st, js = a.call('DELETE', f'{P}/{did}', {'code': dcode + 'X'}, {**key(), **ifm(dver)})
    check('número distinto: 422 CODE_MISMATCH', st == 422 and js['error']['code'] == 'CODE_MISMATCH' and dcode in js['error']['message'], f'{st} {js}')
    check('id inexistente: 404', a.call('DELETE', f'{P}/00000000-0000-4000-8000-000000000000', {'code': 'X'}, {**key(), **ifm(1)})[0] == 404)
    check('id no UUID: 404', a.call('DELETE', f'{P}/no-es-uuid', {'code': 'X'}, {**key(), **ifm(1)})[0] == 404)
    before_rows = row_counts(did)
    active_before = supplier_count()
    dash_before = a.get('/api/v1/analytics/overview').get('catalogs', {}).get('suppliers')
    kdel = key()
    st, dd = a.call('DELETE', f'{P}/{did}', {'code': dcode, 'reason': 'Alta de prueba sin uso'}, {**kdel, **ifm(dver)})
    check('sin historial: 200 deleted, versión +1, no importado', st == 200 and dd['deleted'] is True and dd['version'] == dver + 1 and dd['imported'] is False and dd['code'] == dcode, f'{st} {dd}')
    st, rep = a.call('DELETE', f'{P}/{did}', {'code': dcode, 'reason': 'Alta de prueba sin uso'}, {**kdel, **ifm(dver)})
    check('repetición idempotente: 200 replayed', st == 200 and rep.get('replayed') is True and rep['id'] == did, f'{st} {rep}')
    st, js = a.call('DELETE', f'{P}/{did}', {'code': dcode, 'reason': 'Otro motivo'}, {**kdel, **ifm(dver)})
    check('misma clave con otro contenido: 409', st == 409, f'{st} {js}')
    check('NO borra filas (entidad, proveedor, contactos y canales intactos)', row_counts(did) == before_rows and before_rows[:2] == ['1', '1'], f'{before_rows} → {row_counts(did)}')
    arch = sql(f"SELECT archived_at IS NOT NULL,row_version FROM business_entities WHERE public_id='{did}'")
    check('archived_at marcado y versión +1', arch and arch[0] == ['1', str(dver + 1)], str(arch))
    check('eliminado: detalle 404', a.call('GET', f'{P}/{did}')[0] == 404)
    lst = a.get(f'{P}?page=1&page_size=25&q={dcode}&status=all')
    check('eliminado: no aparece en el catálogo ni en la matriz', lst.get('total') == 0 and not lst.get('items'), str(lst.get('total')))
    check('eliminado: el conteo de proveedores activos baja en 1', supplier_count() == active_before - 1)
    dash_after = a.get('/api/v1/analytics/overview').get('catalogs', {}).get('suppliers')
    if dash_before is not None:
        check('Dashboard: el total de proveedores ya no lo cuenta', dash_after == dash_before - 1, f'{dash_before} → {dash_after}')
    so = a.get('/api/v1/services/new-request/contracting')
    if '_status' not in so:
        check('eliminado: no aparece en el selector de Servicios Operativos', not any(x.get('id') == did for x in so.get('suppliers', [])), str(len(so.get('suppliers', []))))
    st, js = a.call('POST', '/api/v1/catalogs/supplier-offerings', offering_body(did, f'Suministro de eliminado {RUN}'), key())
    check('eliminado: alta de suministro rechazada (no se encuentra el proveedor)', st in (404, 409, 422), f'{st} {js}')
    st, js = a.call('POST', P, supplier_body(dcode), key())
    check('número reservado: alta con el mismo número 409 CODE_TAKEN (proveedor eliminado)', st == 409 and js['error']['code'] == 'CODE_TAKEN' and 'eliminado' in js['error']['message'], f'{st} {js}')
    st, js = a.call('PUT', f'{P}/{did}', supplier_body(dcode), {**key(), **ifm(dver + 1)})
    check('eliminado: editar 404', st == 404, f'{st} {js}')
    st, js = a.call('DELETE', f'{P}/{did}', {'code': dcode}, {**key(), **ifm(dver + 1)})
    check('eliminado: eliminar de nuevo 404', st == 404, f'{st} {js}')
    ev = sql(f"SELECT JSON_VALUE(a.changes_json,'$.deletion'),JSON_VALUE(a.changes_json,'$.code_reserved'),JSON_VALUE(a.changes_json,'$.reason'),JSON_VALUE(a.changes_json,'$.before.code') FROM audit_events a JOIN business_entities e ON e.id=a.subject_entity_id WHERE e.public_id='{did}' AND a.action_code='supplier.delete'")
    check('bitácora supplier.delete (lógica, número reservado, motivo, ficha anterior)', len(ev) == 1 and ev[0][0] == 'logical' and ev[0][1] in ('1', 'true') and ev[0][2] == 'Alta de prueba sin uso' and ev[0][3] == dcode, str(ev))

    # Sin motivo: la bitácora registra uno automático.
    acode = f'QA-SDEL-{RUN}-A'
    st, a1 = a.call('POST', P, supplier_body(acode), key())
    st, ad = a.call('DELETE', f'{P}/{a1["id"]}', {'code': acode}, {**key(), **ifm(a1['version'])})
    ev = sql(f"SELECT JSON_VALUE(a.changes_json,'$.reason') FROM audit_events a JOIN business_entities e ON e.id=a.subject_entity_id WHERE e.public_id='{a1['id']}' AND a.action_code='supplier.delete'")
    check('sin motivo: 200 y motivo automático en la bitácora', st == 200 and ev and 'sin historial' in ev[0][0], f'{st} {ev}')

    # Con historial (un suministro registrado): 409 y nada cambia.
    hcode = f'QA-SDELH-{RUN}'
    st, h1 = a.call('POST', P, supplier_body(hcode), key())
    hid, hver = h1['id'], h1['version']
    st, off = a.call('POST', '/api/v1/catalogs/supplier-offerings', offering_body(hid, f'Suministro historial {RUN}'), key())
    if st != 201: raise SystemExit(f'BLOCKED: no se pudo registrar el suministro sintético ({st} {off})')
    st, js = a.call('DELETE', f'{P}/{hid}', {'code': hcode}, {**key(), **ifm(hver)})
    hist = js.get('error', {}).get('history', [])
    check('con historial: 409 SUPPLIER_HAS_HISTORY con el detalle (suministros registrados: 1)', st == 409 and js['error']['code'] == 'SUPPLIER_HAS_HISTORY'
          and any(i['source'] == 'supplier_offerings.supplier_id' and i['count'] == 1 for i in hist) and 'suministros registrados: 1' in js['error']['message'] and 'Inactivo' in js['error']['message'], f'{st} {js}')
    st, hd = a.call('GET', f'{P}/{hid}')
    check('con historial: el proveedor sigue igual (visible, misma versión)', st == 200 and hd['item']['version'] == hver, f'{st}')
    idem = sql(f"SELECT COUNT(*) FROM idempotency_keys WHERE endpoint_code='catalog.suppliers.delete:{hid}'")
    check('con historial: la transacción se revierte (sin fila de idempotencia)', idem == [['0']], str(idem))
    ev = sql(f"SELECT COUNT(*) FROM audit_events a JOIN business_entities e ON e.id=a.subject_entity_id WHERE e.public_id='{hid}' AND a.action_code='supplier.delete'")
    check('con historial: sin bitácora de eliminación', ev == [['0']], str(ev))
    # Un proveedor con RFQ/OC (si la base tiene alguno) también responde 409.
    doc = sql("SELECT e.public_id,s.code,e.row_version FROM suppliers s JOIN business_entities e ON e.id=s.id AND e.organization_id=s.organization_id WHERE e.archived_at IS NULL AND (EXISTS(SELECT 1 FROM rfqs r WHERE r.supplier_id=s.id) OR EXISTS(SELECT 1 FROM purchase_orders p WHERE p.supplier_id=s.id)) LIMIT 1")
    if doc:
        st, js = a.call('DELETE', f'{P}/{doc[0][0]}', {'code': doc[0][1]}, {**key(), **ifm(int(doc[0][2]))})
        check('proveedor con RFQ/OC: 409 SUPPLIER_HAS_HISTORY', st == 409 and js['error']['code'] == 'SUPPLIER_HAS_HISTORY', f'{st} {js.get("error", {}).get("message")}')
finally:
    a.logout()

w = max(len(r[0]) for r in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for r in results if not r[1])
print(f'\nProveedores · eliminar (HTTP): {len(results) - failed}/{len(results)} PASS')
sys.exit(1 if failed else 0)
