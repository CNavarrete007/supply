#!/usr/bin/env python3
"""Portal del Cliente · acceso externo (16 dic 2026): clave generada por el sistema y sesión del cliente con su número y su clave.
ESCRIBE en la base: úsese SOLO contra la base sintética (crea clientes QA-PORTAL-* y una requisición sintética). Exige SF_SYNTHETIC_WRITES=1
y SF_ROOT_SQL_CMD (para comprobar que la clave NUNCA queda en texto en MariaDB).
Verifica: 401/403/CSRF/415/422 de la administración; la clave se devuelve una sola vez (la repetición idempotente no la trae), formato
ABCD-EFGH-JKMN, solo su huella Argon2id en portal_access_tokens; inicio de sesión del cliente (CSRF, 401 genérico, 429 tras 5 fallos,
cookie HttpOnly/SameSite=Strict/Path), sus datos y SOLO los suyos (otra requisición → 404), logotipo; generar otra clave, inactivar al
cliente o deshabilitar el portal cierran el acceso de inmediato; cierre de sesión; bitácora.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD=<cmd> [SF_NONADMIN_USER=<correo>] python3 tests/client_portal_access_http_check.py
"""
import base64, http.cookiejar, json, os, re, struct, subprocess, sys, urllib.error, urllib.request, uuid, zlib
from datetime import date
API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', ''); ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1' or not ROOT_SQL:
    print('BLOCKED: solo API local con base sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD.'); sys.exit(2)
C = '/api/v1/catalogs/clients'; P = '/api/v1/portal/client'; results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
RUN = uuid.uuid4().hex[:6].upper()
KEY_RE = re.compile(r'^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$')

def sql(text):
    out = subprocess.run(ROOT_SQL, shell=True, input=text, capture_output=True, text=True, timeout=60)
    if out.returncode: raise RuntimeError('SF_ROOT_SQL_CMD falló (sin mostrar credenciales).')
    return [l.split('\t') for l in out.stdout.strip().splitlines()[1:] if l.strip()]

def png(w, h, rgb=(16, 185, 129)):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')

class S:
    def __init__(self, email=None):
        self.jar = http.cookiejar.CookieJar(); self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar)); self.csrf = ''
        self.refresh()
        if email:
            self.op.open(urllib.request.Request(API + '/api/v1/auth/login', json.dumps({'email': email, 'password': PASSWORD}).encode(), {'Content-Type': 'application/json', 'X-SF-CSRF': self.csrf}))
            self.refresh()
    def refresh(self):
        self.csrf = json.loads(self.op.open(API + '/api/v1/auth/csrf').read())['csrf_token']
    def call(self, method, path, body=None, headers=None, raw=False):
        h = {'Content-Type': 'application/json', 'X-SF-CSRF': self.csrf}; h.update(headers or {})
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        try:
            r = self.op.open(urllib.request.Request(API + path, data=data, method=method, headers=h)); b = r.read()
            return r.status, (b if raw else json.loads(b or b'{}')), r.headers
        except urllib.error.HTTPError as e:
            b = e.read()
            try: return e.code, json.loads(b or b'{}'), e.headers
            except Exception: return e.code, {}, e.headers
    def get(self, path):
        st, js, _ = self.call('GET', path); return js if st == 200 else {'_status': st, **js}
    def logout(self):
        try: self.call('POST', '/api/v1/auth/logout', {})
        except Exception: pass

key = lambda: {'Idempotency-Key': str(uuid.uuid4())}
def client_body(code, **kw):
    b = {'code': code, 'name': f'Cliente Portal Sintético {code}', 'brand_name': 'Portal QA', 'tax_id': 'XAXX010101000', 'project': 'PRY-PORTAL', 'contract_reference': 'CTO-PORTAL',
         'phone': '', 'contacts': ['Contacto Portal QA'], 'emails': ['portal@qa.invalid'], 'status': 'active', 'address': '', 'terms': '', 'notes': 'Cliente sintético del portal', 'repeat_policy': {}}
    b.update(kw); return b
def portal_login(s, code, k):
    return s.call('POST', f'{P}/login', {'client': code, 'key': k})

def synthetic_requisition(op, client_public, run):
    cat = op.get('/api/v1/recovery/catalogs')
    client = next(c for c in cat['clients'] if c['id'] == client_public)
    cats = [c['name'] for c in cat['categories'] if c['active']]
    folio = op.get(f"/api/v1/recovery/folio?client_id={client['id']}&date={date.today().isoformat()}&mode=formal")['folio']
    body = {'folio': folio, 'client_id': client['id'], 'request_date': date.today().isoformat(), 'need_date': f'{date.today().year + 1}-03-01', 'project': 'PRY-PORTAL',
            'contract': 'CTO-PORTAL', 'client_reference': f'PORTAL-{run}', 'priority': 'normal', 'delivery_place': 'Almacén sintético', 'requester_name': 'Solicitante QA',
            'requester_email': 'qa@cliente.invalid', 'budget': '', 'currency': 'MXN', 'description': f'Requisición sintética del portal {run}', 'notes': None,
            'source': {'type': 'Requisición formal del cliente', 'date': date.today().isoformat(), 'reference': None, 'notes': None, 'requirement': 'formal', 'due_date': None, 'owner': None},
            'items': [{'id': None, 'description': f'Guantes portal {run}', 'quantity': '4', 'unit': 'par', 'category': cats[0]}], 'document': None}
    st, out, _ = op.call('POST', '/api/v1/recovery/requisitions', body, key())
    if st != 201: raise SystemExit(f'BLOCKED: no se pudo crear la requisición sintética ({st} {out})')
    return out['id']

anon = S()
check('sin sesión: estado del portal 401', anon.call('GET', f'{C}/00000000-0000-4000-8000-000000000000/portal')[0] == 401)
check('sin sesión: generar clave 401', anon.call('POST', f'{C}/00000000-0000-4000-8000-000000000000/portal/key', {}, key())[0] == 401)
check('portal: sin sesión de cliente /me 401', anon.call('GET', f'{P}/me')[0] == 401)
check('portal: /session sin cookie 401', anon.call('GET', f'{P}/session')[0] == 401)
a = S(USER)
try:
    code = f'QA-PORTAL-{RUN}'
    st, c1, _ = a.call('POST', C, client_body(code, logo={'data': 'data:image/png;base64,' + base64.b64encode(png(40, 20)).decode(), 'name': 'logo portal.png'}), key())
    check('alta del cliente sintético: 201', st == 201, f'{st} {c1}')
    cid = c1['id']; version = c1['version']
    st, s0, _ = a.call('GET', f'{C}/{cid}/portal')
    check('estado inicial: portal deshabilitado, sin clave, servicio listo', st == 200 and s0['item']['portal_enabled'] is False and s0['item']['key'] is None and s0['service']['available'] is True
          and s0['service']['expected_grants'] == 16 and s0['manage']['allowed'] is True and s0['login_path'] == '/portal', json.dumps(s0)[:400])
    if NONADMIN:
        o = S(NONADMIN)
        check('sin Master Admin: generar clave 403', o.call('POST', f'{C}/{cid}/portal/key', {}, key())[0] == 403)
        check('sin Master Admin: deshabilitar 403', o.call('POST', f'{C}/{cid}/portal/disable', {}, key())[0] == 403)
        o.logout()
    check('generar: sin CSRF 403', a.call('POST', f'{C}/{cid}/portal/key', {}, {**key(), 'X-SF-CSRF': '0' * 64})[0] == 403)
    check('generar: sin JSON 415', a.call('POST', f'{C}/{cid}/portal/key', b'x', {**key(), 'Content-Type': 'text/plain'})[0] == 415)
    check('generar: sin Idempotency-Key 422', a.call('POST', f'{C}/{cid}/portal/key', {})[0] == 422)
    st, js, _ = a.call('POST', f'{C}/{cid}/portal/key', {'key': 'MI-CLAVE-1234'}, key())
    check('generar: no acepta una clave escrita (solo la genera el sistema) 422', st == 422, f'{st} {js}')
    check('generar: id inexistente 404', a.call('POST', f'{C}/00000000-0000-4000-8000-000000000000/portal/key', {}, key())[0] == 404)
    k1 = key()
    st, g1, hd = a.call('POST', f'{C}/{cid}/portal/key', {}, k1)
    key1 = g1.get('key') or ''
    check('generar y habilitar: 201, clave de 12 caracteres ABCD-EFGH-JKMN, portal habilitado', st == 201 and KEY_RE.match(key1) and g1['portal_enabled'] is True and g1['replayed'] is False, f'{st} {g1}')
    check('respuesta con la clave: no-store', 'no-store' in (hd.get('Cache-Control') or ''), hd.get('Cache-Control'))
    st, rep, _ = a.call('POST', f'{C}/{cid}/portal/key', {}, k1)
    check('repetición idempotente: 200 sin la clave (solo se muestra una vez)', st == 200 and rep.get('replayed') is True and rep.get('key') is None, f'{st} {rep}')
    plain = key1.replace('-', '')
    leaks = sql(f"SELECT (SELECT COUNT(*) FROM audit_events WHERE changes_json LIKE '%{plain}%' OR changes_json LIKE '%{key1}%')+(SELECT COUNT(*) FROM idempotency_keys WHERE response_json LIKE '%{plain}%' OR response_json LIKE '%{key1}%')+(SELECT COUNT(*) FROM portal_access_tokens WHERE token_hash LIKE '%{plain}%' OR token_selector LIKE '%{plain}%')")
    check('la clave no queda en texto en MariaDB (bitácora, idempotencia, tokens)', leaks and leaks[0][0] == '0', str(leaks))
    tok = sql(f"SELECT t.expires_at,JSON_EXTRACT(t.allowed_actions_json,'$[0]'),LENGTH(t.token_hash),t.revoked_at IS NULL,c.portal_enabled,c.portal_locked FROM portal_access_tokens t JOIN clients c ON c.id=t.client_id JOIN business_entities e ON e.id=c.id WHERE e.public_id='{cid}' ORDER BY t.id")
    check('token: sin vencimiento (9999-12-31), portal.read, huella de 32 bytes, vigente; cliente habilitado', len(tok) == 1 and tok[0][0].startswith('9999-12-31') and tok[0][1] == '"portal.read"' and tok[0][2] == '32'
          and tok[0][3] == '1' and tok[0][4] == '1' and tok[0][5] == '0', str(tok))
    st, s1, _ = a.call('GET', f'{C}/{cid}/portal')
    check('estado: clave vigente (fecha y quién la generó) sin revelarla', st == 200 and s1['item']['key'] and s1['item']['key']['active'] and s1['item']['key']['expires'] == 'never' and s1['item']['can_sign_in'] is True
          and plain not in json.dumps(s1) and key1 not in json.dumps(s1) and 'token_hash' not in json.dumps(s1), json.dumps(s1)[:400])
    rid = synthetic_requisition(a, cid, RUN)

    cl = S()
    check('login: sin CSRF 403', cl.call('POST', f'{P}/login', {'client': code, 'key': key1}, {'X-SF-CSRF': '1' * 64})[0] == 403)
    check('login: sin JSON 415', cl.call('POST', f'{P}/login', b'client=1', {'Content-Type': 'text/plain'})[0] == 415)
    check('login: campos extra 422', cl.call('POST', f'{P}/login', {'client': code, 'key': key1, 'org': 1})[0] == 422)
    st, js, _ = portal_login(cl, code, 'AAAA-BBBB-CCCC')
    check('login: clave incorrecta 401 genérico', st == 401 and js['error']['code'] == 'INVALID_CREDENTIALS', f'{st} {js}')
    st2, js2, _ = portal_login(cl, f'NO-EXISTE-{RUN}', key1)
    check('login: número inexistente 401 con el MISMO mensaje', st2 == 401 and js2 == js, f'{st2} {js2}')
    st, me0, _ = cl.call('GET', f'{P}/me')
    check('sin sesión tras fallos: /me 401', st == 401)
    st, lg, hd = portal_login(cl, code.lower(), plain.lower())
    cookie = hd.get('Set-Cookie') or ''
    check('login: número y clave sin distinguir mayúsculas ni guiones → 200', st == 200 and lg['client']['code'] == code and lg['client']['id'] == cid, f'{st} {lg}')
    check('cookie sf_portal: HttpOnly, SameSite=Strict, Path=/api/v1/portal/client', 'sf_portal=' in cookie and 'httponly' in cookie.lower() and 'samesite=strict' in cookie.lower() and 'path=/api/v1/portal/client' in cookie.lower(), cookie)
    st, ss, _ = cl.call('GET', f'{P}/session')
    check('/session: 200 con el cliente', st == 200 and ss['client']['code'] == code, f'{st} {ss}')
    st, me, _ = cl.call('GET', f'{P}/me')
    check('/me: sus datos (no vista previa) y su requisición', st == 200 and me['client']['code'] == code and me['preview'] is False and me['read_only'] is True
          and any(r['id'] == rid for r in me['requisitions']) and me['session']['client']['id'] == cid, json.dumps(me)[:400])
    check('/me: rechaza parámetros 422', cl.call('GET', f'{P}/me?client=otro')[0] == 422)
    st, rq, _ = cl.call('GET', f'{P}/requisitions/{rid}')
    check('/requisitions/{id}: partidas de SU requisición', st == 200 and rq['requisition']['id'] == rid and len(rq['items']) == 1, f'{st} {json.dumps(rq)[:300]}')
    other = sql(f"SELECT e.public_id FROM requisitions r JOIN business_entities e ON e.id=r.id JOIN business_entities ce ON ce.id=r.client_id WHERE ce.public_id<>'{cid}' AND e.archived_at IS NULL LIMIT 1")
    if other:
        check('aislamiento: requisición de OTRO cliente → 404', cl.call('GET', f'{P}/requisitions/{other[0][0]}')[0] == 404)
    oq = sql(f"SELECT e.public_id FROM customer_quote_versions v JOIN business_entities e ON e.id=v.id JOIN requisitions r ON r.id=v.requisition_id JOIN business_entities ce ON ce.id=r.client_id WHERE ce.public_id<>'{cid}' LIMIT 1")
    if oq:
        check('aislamiento: cotización de OTRO cliente → 404', cl.call('GET', f'{P}/quotes/{oq[0][0]}')[0] == 404)
    check('id no válido → 404', cl.call('GET', f'{P}/requisitions/no-es-uuid')[0] == 404)
    st, logo, hd = cl.call('GET', f'{P}/logo', raw=True)
    check('/logo: su logotipo (image/png, no-store, sandbox)', st == 200 and logo[:8] == b'\x89PNG\r\n\x1a\n' and hd.get('Content-Type') == 'image/png' and 'sandbox' in (hd.get('Content-Security-Policy') or ''), f'{st} {hd.get("Content-Type")}')
    check('la sesión del cliente NO abre módulos internos (catálogo 401)', cl.call('GET', f'{C}?page=1&page_size=5')[0] == 401)
    check('la sesión del cliente NO abre la vista previa interna (401)', cl.call('GET', '/api/v1/portal/preview/clients')[0] == 401)
    st, s2, _ = a.call('GET', f'{C}/{cid}/portal')
    check('estado: 1 sesión abierta, último uso registrado', st == 200 and s2['item']['active_sessions'] == 1 and s2['item']['key']['last_used_at'] and s2['item']['last_login_at'], json.dumps(s2['item']))

    # Otra clave: la anterior deja de servir y la sesión abierta se cierra.
    st, g2, _ = a.call('POST', f'{C}/{cid}/portal/key', {}, key())
    key2 = g2.get('key') or ''
    check('generar nueva clave: 201, distinta, revoca la anterior y cierra 1 sesión', st == 201 and KEY_RE.match(key2) and key2 != key1 and g2['previous_keys_revoked'] == 1 and g2['sessions_closed'] == 1, f'{st} {g2}')
    check('sesión abierta con la clave anterior → 401', cl.call('GET', f'{P}/me')[0] == 401)
    check('clave anterior → 401', portal_login(S(), code, key1)[0] == 401)
    cl2 = S(); st, _, _ = portal_login(cl2, code, key2)
    check('clave nueva → 200', st == 200)
    # Inactivar al cliente cierra el acceso; reactivarlo lo devuelve (la clave sigue vigente).
    st, up, _ = a.call('PUT', f'{C}/{cid}', client_body(code, status='inactive'), {**key(), 'If-Match': f'"{version}"'})
    version = up.get('version', version)
    check('inactivar al cliente (ficha): 200', st == 200, f'{st} {up}')
    check('cliente inactivo: sesión → 401', cl2.call('GET', f'{P}/me')[0] == 401)
    check('cliente inactivo: login → 401', portal_login(S(), code, key2)[0] == 401)
    st, js, _ = a.call('POST', f'{C}/{cid}/portal/key', {}, key())
    check('cliente inactivo: generar clave → 409 CLIENT_INACTIVE', st == 409 and js['error']['code'] == 'CLIENT_INACTIVE', f'{st} {js}')
    st, up, _ = a.call('PUT', f'{C}/{cid}', client_body(code, status='active'), {**key(), 'If-Match': f'"{version}"'})
    version = up.get('version', version)
    check('reactivar: login con la clave vigente → 200', st == 200 and portal_login(cl2, code, key2)[0] == 200)
    # Cierre de sesión del cliente.
    check('logout sin CSRF 403', cl2.call('POST', f'{P}/logout', {}, {'X-SF-CSRF': '2' * 64})[0] == 403)
    st, lo, hd = cl2.call('POST', f'{P}/logout', {})
    check('logout: 200 y borra la cookie', st == 200 and 'sf_portal=' in (hd.get('Set-Cookie') or ''), f'{st} {lo}')
    check('después de logout: /me 401', cl2.call('GET', f'{P}/me')[0] == 401)
    # Deshabilitar.
    cl3 = S(); portal_login(cl3, code, key2)
    check('deshabilitar: motivo > 500 → 422', a.call('POST', f'{C}/{cid}/portal/disable', {'reason': 'x' * 501}, key())[0] == 422)
    st, d1, _ = a.call('POST', f'{C}/{cid}/portal/disable', {'reason': 'Prueba sintética'}, key())
    check('deshabilitar: 200, revoca la clave y cierra las 2 sesiones abiertas (la del cliente cuando estuvo inactivo y la nueva)', st == 200 and d1['portal_enabled'] is False and d1['changed'] is True and d1['keys_revoked'] == 1 and d1['sessions_closed'] == 2, f'{st} {d1}')
    check('portal deshabilitado: sesión → 401 y login → 401', cl3.call('GET', f'{P}/me')[0] == 401 and portal_login(S(), code, key2)[0] == 401)
    st, d2, _ = a.call('POST', f'{C}/{cid}/portal/disable', {}, key())
    check('deshabilitar de nuevo: 200 sin cambios', st == 200 and d2['changed'] is False, f'{st} {d2}')
    st, s3, _ = a.call('GET', f'{C}/{cid}/portal')
    check('estado final: deshabilitado, sin clave vigente, 2 claves generadas en total', st == 200 and s3['item']['portal_enabled'] is False and s3['item']['key'] is None and s3['item']['keys_issued'] == 2, json.dumps(s3['item']))
    st, dt, _ = a.call('GET', f'{C}/{cid}')
    check('la ficha no cambió de versión por el portal', st == 200 and dt['item']['version'] == version, f"{dt.get('item', {}).get('version')} vs {version}")
    # Límite de intentos (número propio para no afectar a otras pruebas).
    rl = S(); bad = f'QA-RL-{RUN}'
    codes = [portal_login(rl, bad, 'ZZZZ-ZZZZ-ZZZZ')[0] for _ in range(6)]
    check('límite de intentos: 5 fallidos → el sexto 429', codes[:5] == [401] * 5 and codes[5] == 429, str(codes))
    # Mismo arreglo en el acceso interno: la consulta previa ya no reinicia el contador (correo inexistente propio de la prueba).
    il = S(); mail = f'qa.rl.{RUN.lower()}@supplyflow.invalid'
    icodes = [il.call('POST', '/api/v1/auth/login', {'email': mail, 'password': 'incorrecta'})[0] for _ in range(6)]
    check('acceso interno: 5 contraseñas incorrectas → el sexto intento 429', icodes[:5] == [401] * 5 and icodes[5] == 429, str(icodes))
    ev = sql(f"SELECT a.action_code,COUNT(*) FROM audit_events a JOIN business_entities e ON e.id=a.subject_entity_id WHERE e.public_id='{cid}' AND a.action_code IN ('client.portal.key_issued','client.portal.disabled','portal.login','portal.logout') GROUP BY a.action_code ORDER BY 1")
    got = {r[0]: int(r[1]) for r in ev}
    check('bitácora: 2 claves, 1 deshabilitado, 4 inicios de sesión, 1 cierre', got == {'client.portal.key_issued': 2, 'client.portal.disabled': 1, 'portal.login': 4, 'portal.logout': 1}, str(got))
    sess = sql(f"SELECT COUNT(*),SUM(s.revoked_at IS NOT NULL),SUM(s.user_id IS NULL AND s.principal_kind='client_portal' AND s.authentication_method='portal_key_argon2id') FROM auth_sessions s JOIN business_entities e ON e.id=s.client_id WHERE e.public_id='{cid}'")
    check('sesiones client_portal: 4, todas cerradas, sin usuario interno', sess and sess[0] == ['4', '4', '4'], str(sess))
finally:
    a.logout()

ok = sum(1 for _, passed, _ in results if passed)
for n, passed, d in results:
    print(('PASS ' if passed else 'FAIL ') + n + ('' if passed or not d else f' :: {d}'))
print(f'\n{ok}/{len(results)} PASS')
sys.exit(0 if ok == len(results) else 1)
