#!/usr/bin/env python3
"""Servicios Operativos · contrato HTTP de las escrituras (cuenta supplyflow_servicewrite_local, 2 dic 2026):
GET /services/write-status, POST /services/requisitions (requisición maestra de servicio) y POST /services (expediente).
ESCRIBE en la base: úsese SOLO contra la base sintética/desechable (crea requisiciones de servicio y expedientes sintéticos que
no se pueden eliminar). Exige SF_SYNTHETIC_WRITES=1.
Verifica 401/403/CSRF/415/422 por campo, idempotencia (misma clave → misma respuesta; otra carga → 409), folio duplicado
(también en mayúsculas/minúsculas), cliente inactivo, tipo del catálogo y tipo de origen, ruta Servicio con una partida
«1 servicio», que la requisición queda visible (disponibilidad de folio y Matriz de requisiciones) y NO editable en Registro,
expediente con folio SRV-AÑO-00000 consecutivo, datos específicos del tipo, proveedor y OC vigente, un expediente por
requisición, lectura en la Matriz de servicios y en el detalle, y que no existan rutas para editar ni eliminar servicios.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] python3 tests/service_write_http_check.py
"""
import http.cookiejar, json, os, re, sys, urllib.error, urllib.request, uuid
from datetime import date
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1':
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); sys.exit(2)
R = '/api/v1/services/requisitions'; SV = '/api/v1/services'; results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = uuid.uuid4().hex[:6].upper(); ZERO = '00000000-0000-4000-8000-000000000000'; TODAY = date.today().isoformat(); YEAR = TODAY[:4]

class S:
    def __init__(self, email=None):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())); self.csrf = ''
        if email:
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
            self.call('POST', '/api/v1/auth/login', {'email': email, 'password': PASSWORD}, key=None)
            self.csrf = self.get('/api/v1/auth/csrf')['csrf_token']
    def get(self, p): return json.loads(self.op.open(API + p).read())
    def status(self, p):
        try: return self.op.open(API + p).status
        except urllib.error.HTTPError as e: return e.code
    def call(self, method, path, body=None, key='new', csrf=True, ctype='application/json'):
        h = {'Content-Type': ctype}
        if csrf and self.csrf: h['X-SF-CSRF'] = self.csrf
        if key: h['Idempotency-Key'] = str(uuid.uuid4()) if key == 'new' else key
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        try:
            r = self.op.open(urllib.request.Request(API + path, data, h, method=method)); return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'{}')
    def logout(self):
        try: self.call('POST', '/api/v1/auth/logout', {}, key=None)
        except Exception: pass

err = lambda o: (o.get('error') or {}).get('code'); fld = lambda o: (o.get('error') or {}).get('field')
adm = S(USER)
try:
    st = adm.get('/api/v1/services/write-status')
    check('write-status: cuenta servicewrite habilitada con 18 permisos (sin secretos)', st.get('code') == 'OK' and st.get('expected_grants') == 18 and st.get('missing_grants') == [] and st.get('enabled') is True, st)
    if st.get('code') != 'OK': raise SystemExit('BLOCKED: la cuenta servicewrite no está habilitada en esta API')
    cat = adm.get('/api/v1/recovery/catalogs'); clients = [c for c in cat['clients'] if c.get('code')]
    client = next(c for c in clients if c['status'] == 'active'); inactive = next((c for c in clients if c['status'] != 'active'), None)
    types = adm.get('/api/v1/services/new-request')['service_types']
    transporte = next(t for t in types if t['name'] == 'Transporte')
    folio = adm.get(f"/api/v1/recovery/folio?client_id={client['id']}&date={TODAY}&mode=formal")['folio']
    req = lambda **k: {'service_type_code': transporte['code'], 'service_type': 'Transporte', 'client_id': client['id'], 'folio': folio, 'internal_reference': f'SRV-QA-{RUN}',
                       'project': f'PRY-SRV-{RUN}', 'contract': 'CTO-QA', 'request_date': TODAY, 'need_date': None, 'requester_name': 'Solicitante QA',
                       'requester_email': 'qa@cliente.invalid', 'delivery_place': 'Patio sintético', 'description': f'Traslado sintético {RUN}', **k}

    # ---------- Frontera común: sesión, rol, CSRF, JSON, Idempotency-Key ----------
    anon = S()
    check('sin sesión: 401 en requisición, expediente y write-status', anon.call('POST', R, req(), csrf=False)[0] == 401 and anon.call('POST', SV, {}, csrf=False)[0] == 401 and anon.status('/api/v1/services/write-status') == 401)
    if NONADMIN:
        na = S(NONADMIN); s1, o1 = na.call('POST', R, req()); na.logout()
        check('usuario sin Master Admin: 403 FORBIDDEN', s1 == 403 and err(o1) == 'FORBIDDEN', (s1, o1))
    s1, o1 = adm.call('POST', R, req(), csrf=False)
    check('sin X-SF-CSRF: 403 CSRF_INVALID', s1 == 403 and err(o1) == 'CSRF_INVALID', (s1, o1))
    s1, o1 = adm.call('POST', R, req(), key=None)
    check('sin Idempotency-Key: 422 IDEMPOTENCY_REQUIRED', s1 == 422 and err(o1) == 'IDEMPOTENCY_REQUIRED', (s1, o1))
    s1, o1 = adm.call('POST', R, b'folio=x', ctype='application/x-www-form-urlencoded')
    check('sin JSON: 415 JSON_REQUIRED', s1 == 415 and err(o1) == 'JSON_REQUIRED', (s1, o1))

    # ---------- Requisición maestra: validación por campo ----------
    bad = {'folio': req(folio='  '), 'requester_email': req(requester_email='sin-arroba'), 'project': req(project=''), 'request_date': req(request_date='2026-02-30'),
           'need_date': req(need_date='2026-13-01'), 'client_id': req(client_id='x'), 'reference': req(internal_reference='R' * 256), 'form': {**req(), 'ghost': 1},
           'service': req(service_type='')}
    out = {k: adm.call('POST', R, v) for k, v in bad.items()}
    check('requisición: 422 INVALID_SERVICE_REQUISITION con el campo exacto', all(s == 422 and err(o) == 'INVALID_SERVICE_REQUISITION' and fld(o) == k for k, (s, o) in out.items()),
          {k: (s, err(o), fld(o)) for k, (s, o) in out.items()})
    s1, o1 = adm.call('POST', R, req(service_type_code='no_existe'))
    check('tipo con código fuera del catálogo: 422 SERVICE_TYPE_UNKNOWN', s1 == 422 and err(o1) == 'SERVICE_TYPE_UNKNOWN' and fld(o1) == 'service', (s1, o1))
    s1, o1 = adm.call('POST', R, req(service_type_code=None, service_type='Servicio inventado'))
    check('tipo sin código que no es de los 9 del original: 422 SERVICE_TYPE_UNKNOWN', s1 == 422 and err(o1) == 'SERVICE_TYPE_UNKNOWN', (s1, o1))
    if inactive:
        s1, o1 = adm.call('POST', R, req(client_id=inactive['id']))
        check('cliente no activo: 422 CLIENT_UNAVAILABLE (campo client_id)', s1 == 422 and err(o1) == 'CLIENT_UNAVAILABLE' and fld(o1) == 'client_id', (s1, o1))

    # ---------- Alta, idempotencia y folio duplicado ----------
    key = str(uuid.uuid4())
    s1, r1 = adm.call('POST', R, req(), key=key)
    check('requisición creada: 201 con ruta Servicio y una partida', s1 == 201 and r1.get('folio') == folio and r1.get('route') == 'service' and r1.get('line_count') == 1 and r1.get('service_type') == 'Transporte' and r1.get('replayed') is False, (s1, r1))
    s2, r2 = adm.call('POST', R, req(), key=key)
    check('mismo Idempotency-Key y misma captura: 200 con la misma respuesta (replayed)', s2 == 200 and r2.get('id') == r1.get('id') and r2.get('replayed') is True, (s2, r2))
    s2, r2 = adm.call('POST', R, req(description='otra'), key=key)
    check('misma clave con otra captura: 409 IDEMPOTENCY_CONFLICT', s2 == 409 and err(r2) == 'IDEMPOTENCY_CONFLICT', (s2, r2))
    s2, r2 = adm.call('POST', R, req(folio=folio.lower()))
    check('folio ya usado (sin distinguir mayúsculas): 409 DUPLICATE_FOLIO en el campo folio', s2 == 409 and err(r2) == 'DUPLICATE_FOLIO' and fld(r2) == 'folio', (s2, r2))
    av = adm.get(f'/api/v1/services/new-request/availability?folio={folio}')
    check('el folio queda ocupado en Solicitud / Requisición (disponibilidad)', av['folio']['available'] is False and av['folio']['requisition'] == folio, av)
    det = adm.get(f"/api/v1/recovery/requisitions/{r1['id']}")
    item = det.get('item') or det
    check('la requisición se consulta en Solicitud / Requisición con su cliente, proyecto y partida «1 servicio»',
          item.get('folio') == folio and item.get('project') == f'PRY-SRV-{RUN}' and len(det.get('items') or item.get('items') or []) == 1, {k: item.get(k) for k in ('folio', 'project', 'client')})
    lines = det.get('items') or item.get('items') or []
    check('partida: descripción del alcance, 1 servicio, categoría = tipo', bool(lines) and lines[0].get('description') == f'Traslado sintético {RUN}' and str(lines[0].get('quantity')).startswith('1') and lines[0].get('unit') == 'servicio' and lines[0].get('category') == 'Transporte', lines[:1])
    check('no es editable en Registro de requisición (no es RF1): la API la marca de solo consulta', (item.get('editable') is False) or (item.get('can_edit') is False) or (det.get('editable') is False), {k: item.get(k) for k in ('editable', 'can_edit')})
    other = adm.get(f"/api/v1/recovery/folio?client_id={client['id']}&date={TODAY}&mode=formal")['folio']
    s3, r3 = adm.call('POST', R, req(folio=other, service_type_code=None, service_type='Otro servicio', internal_reference=None, description=None))
    check('tipo de origen (fuera del catálogo): 201 y el alcance usa el nombre del servicio', s3 == 201 and r3.get('service_type') == 'Otro servicio', (s3, r3))

    # ---------- Expediente: validación ----------
    k = adm.get('/api/v1/services/new-request/contracting')
    po = next((p for p in k['purchase_orders']), None)
    svc = lambda **x: {'requisition_id': r1['id'], 'service_type_code': transporte['code'], 'service_type': 'Transporte', 'client_id': client['id'], 'project': f'PRY-SRV-{RUN}',
                       'contract': 'CTO-QA', 'request_date': TODAY, 'required_date': None, 'responsible': 'Coordinador QA', 'status': 'Programado',
                       'authorization': {'type': 'Orden de Servicio (SO) del cliente', 'status': 'Autorizada / recibida', 'reference': f'SO-{RUN}', 'date': TODAY, 'amount': '1500.50', 'currency': 'MXN', 'valid_until': None},
                       'requires_supplier': bool(po), 'supplier_id': po['supplier_id'] if po else None, 'purchase_order_id': po['id'] if po else None,
                       'quantity': '2', 'unit': 'viaje', 'cost': '800', 'price': '1250.75', 'details': {'origin': 'Planta A', 'destination': 'Planta B', 'plates': 'QA-123'},
                       'description': f'Traslado sintético {RUN}', 'notes': 'Nota QA', **x}
    bad = {'quantity': svc(quantity='0'), 'cost': svc(cost='-1'), 'price': svc(price='1,000'), 'auth_currency': svc(authorization={**svc()['authorization'], 'currency': 'GBP'}),
           'detail-ghost': svc(details={'ghost': 'x'}), 'requisition': svc(requisition_id='no-uuid'), 'status': svc(status=''), 'unit': svc(unit=''),
           'auth_date': svc(authorization={**svc()['authorization'], 'date': '2026-02-31'}), 'form': {**svc(), 'folio': 'SRV-1'}}
    out = {kk: adm.call('POST', SV, v) for kk, v in bad.items()}
    check('expediente: 422 INVALID_SERVICE con el campo exacto (sin folio del cliente: lo asigna el servidor)', all(s == 422 and err(o) == 'INVALID_SERVICE' and fld(o) == kk for kk, (s, o) in out.items()),
          {kk: (s, err(o), fld(o)) for kk, (s, o) in out.items()})
    s1, o1 = adm.call('POST', SV, svc(status='Estatus inventado'))
    check('estatus fuera de la lista: 422 VALUE_NOT_ALLOWED', s1 == 422 and err(o1) == 'VALUE_NOT_ALLOWED' and fld(o1) == 'status', (s1, o1))
    s1, o1 = adm.call('POST', SV, svc(requisition_id=ZERO))
    check('requisición inexistente: 404 REQUISITION_NOT_FOUND', s1 == 404 and err(o1) == 'REQUISITION_NOT_FOUND', (s1, o1))
    supply = next((x for x in adm.get('/api/v1/recovery/matrix?page=1&page_size=50').get('items', []) if x.get('route') in ('supply', 'Suministro') or x.get('route_code') == 'supply'), None)
    if supply:
        s1, o1 = adm.call('POST', SV, svc(requisition_id=supply['id']))
        check('requisición de suministro: 409 NOT_SERVICE_REQUISITION', s1 == 409 and err(o1) == 'NOT_SERVICE_REQUISITION', (s1, o1))
    if po:
        otro = next((s for s in k['suppliers'] if s['id'] != po['supplier_id']), None)
        s1, o1 = adm.call('POST', SV, svc(supplier_id=otro['id']))
        check('OC de otro proveedor: 422 PURCHASE_ORDER_UNAVAILABLE', s1 == 422 and err(o1) == 'PURCHASE_ORDER_UNAVAILABLE' and fld(o1) == 'po_id', (s1, o1))

    # ---------- Alta del expediente ----------
    seq = adm.get('/api/v1/services/new-request')['service_folio_sequences']
    expected = f"SRV-{YEAR}-{(int(seq.get(YEAR, 0)) + 1):05d}"
    key = str(uuid.uuid4())
    s1, e1 = adm.call('POST', SV, svc(), key=key)
    check('expediente creado: 201 con folio SRV-AÑO-00000 consecutivo, requisición y estatus', s1 == 201 and e1.get('folio') == expected and e1.get('requisition') == folio and e1.get('status') == 'Programado' and e1.get('status_code') == 'programado', (s1, e1, expected))
    check('proveedor y OC vigentes vinculados', (not po) or (e1.get('purchase_order') == po['folio'] and bool(e1.get('supplier'))), e1)
    s2, e2 = adm.call('POST', SV, svc(), key=key)
    check('reintento con la misma clave: 200 replayed, mismo folio (sin duplicar)', s2 == 200 and e2.get('replayed') is True and e2.get('folio') == e1.get('folio'), (s2, e2))
    s2, e2 = adm.call('POST', SV, svc())
    check('segundo expediente para la misma requisición: 409 SERVICE_EXISTS con el folio existente', s2 == 409 and err(e2) == 'SERVICE_EXISTS' and e1.get('folio', '?') in (e2.get('error') or {}).get('message', ''), (s2, e2))
    m = adm.get(f"/api/v1/services/matrix?page=1&page_size=10&client=all&buyer=all&q={e1.get('folio')}")
    row = next((x for x in m['items'] if x['folio'] == e1.get('folio')), None)
    check('aparece en la Matriz de servicios con su requisición, tipo y estatus', row is not None and row.get('requisition') == folio and row.get('status') == 'Programado', row)
    d = adm.get(f"/api/v1/services/{e1['id']}"); it = d['item']
    check('detalle: cliente, proyecto, responsable, autorización, cantidad, unidad, costo y venta guardados',
          it['client_id'] == client['id'] and it['project'] == f'PRY-SRV-{RUN}' and it['responsible'] == 'Coordinador QA' and it['authorization_type'] == 'Orden de Servicio (SO) del cliente'
          and it['authorization_status'] == 'Autorizada / recibida' and it['authorization_reference'] == f'SO-{RUN}' and float(it['authorization_amount']) == 1500.5
          and float(it['quantity']) == 2 and it['unit_label'] == 'viaje' and float(it['cost']) == 800 and float(it['price']) == 1250.75 and it['internal_reference'] == f'SRV-QA-{RUN}', it)
    check('datos específicos del tipo Transporte (todas sus claves; las no capturadas vacías)', d['details'].get('origin') == 'Planta A' and d['details'].get('plates') == 'QA-123' and len(d['details']) == 11 and d['details'].get('cargo') == '' and it['detail_schema_code'] == 'legacy_transporte', d['details'])
    check('sin archivos (los adjuntos son la segunda entrega)', d['files'] == [] and it['evidence_count'] == 0, d['files'])
    s4, e4 = adm.call('POST', SV, svc(requisition_id=r3['id'], service_type_code=None, service_type='Otro servicio', details={}, requires_supplier=False, supplier_id=None, purchase_order_id=None,
                                       authorization={'type': None, 'status': 'Pendiente de documento', 'reference': None, 'date': None, 'amount': '0', 'currency': 'MXN', 'valid_until': None}, status='Solicitado'))
    nxt = f"SRV-{YEAR}-{(int(e1['folio'][-5:]) + 1):05d}" if e1.get('folio') else '?'
    check('expediente con tipo de origen y ejecución interna: 201 con el siguiente folio', s4 == 201 and e4.get('folio') == nxt and e4.get('supplier') is None and e4.get('purchase_order') is None, (s4, e4, nxt))
    s5, o5 = adm.call('POST', SV, svc(requisition_id=r3['id'], service_type_code=None, service_type='Otro servicio', details={'origin': 'x'}))
    check('datos específicos de otro tipo: 422 (Otro servicio no tiene campos propios)', s5 == 422 and fld(o5) == 'detail-origin', (s5, o5))

    # ---------- Rutas que NO existen (editar / eliminar servicios) ----------
    no = [adm.call(mth, f"{SV}/{e1.get('id', ZERO)}", {})[0] for mth in ('PUT', 'PATCH', 'DELETE')] + [adm.call('DELETE', f"{R}/{r1.get('id', ZERO)}", {})[0]]
    check('sin rutas para editar ni eliminar servicios o su requisición (404/405)', all(x in (404, 405) for x in no), no)
finally:
    adm.logout()
w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else str(d)[:400]}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nServicios · escritura (HTTP): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
