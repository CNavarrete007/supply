#!/usr/bin/env python3
"""Configuración · GUARDADO en MariaDB (14 dic 2026): GET /api/v1/settings/write-status y POST /api/v1/settings/{pestaña}.

SOLO sobre la base SINTÉTICA: exige SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD (comando que ejecuta SQL de stdin como root en la base
sintética). Antes de escribir siembra la configuración sintética con tests/tools/settings_seed.py, que se NIEGA si encuentra un grupo
de organization_settings o una versión de política sin la marca sintética (datos reales); al terminar la vuelve a sembrar.
Verifica 401/403/CSRF/422/415/428/412/409/413, idempotencia (repetición sin duplicar), serialización de dos guardados simultáneos,
las cinco pestañas (claves originales, claves ajenas conservadas, grupos no tocados byte a byte, «sin cambios» no reescribe),
logotipo privado (reemplazar, reutilizar, eliminar conservando el archivo), versiones nuevas de la política de aprobación (sin tocar las
anteriores) y que Cotizaciones aplica la versión más reciente (desactivada = sin política), y la bitácora settings.<pestaña>.update.
Uso: SF_API=http://127.0.0.1:8090 SF_QA_PASSWORD=<clave> SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD=<cmd> [SF_USER=<admin>] [SF_NONADMIN_USER=<correo>]
     python3 tests/settings_write_http_check.py
"""
import http.cookiejar, json, os, re, struct, subprocess, sys, threading, urllib.error, urllib.request, uuid, zlib

API = os.environ.get('SF_API', 'http://127.0.0.1:8090').rstrip('/'); USER = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
PASSWORD = os.environ.get('SF_QA_PASSWORD', ''); NONADMIN = os.environ.get('SF_NONADMIN_USER', ''); ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
if not re.match(r'^http://(127\.0\.0\.1|localhost)(:\d+)?$', API) or not PASSWORD or os.environ.get('SF_SYNTHETIC_WRITES') != '1' or not ROOT_SQL:
    print('BLOCKED: solo API local con SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD (base sintética).'); sys.exit(2)
HERE = os.path.dirname(os.path.abspath(__file__))
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
S, WS = '/api/v1/settings', '/api/v1/settings/write-status'


def sql(text):
    out = subprocess.run(ROOT_SQL, shell=True, input=text, capture_output=True, text=True, timeout=60)
    if out.returncode:
        raise RuntimeError('SF_ROOT_SQL_CMD falló (sin mostrar credenciales).')
    return [l.split('\t') for l in out.stdout.strip().splitlines()[1:] if l.strip()]


def seed(action='seed'):
    out = subprocess.run([sys.executable, os.path.join(HERE, 'tools', 'settings_seed.py'), action], capture_output=True, text=True, env={**os.environ, 'SF_USER': USER}, timeout=120)
    r = json.loads(out.stdout.strip().splitlines()[-1]) if out.stdout.strip() else {'ok': False}
    if not r.get('ok'):
        print('BLOCKED: settings_seed.py', action, json.dumps(r, ensure_ascii=False)); sys.exit(2)
    return r


def session(email=None):
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    if email:
        tok = json.loads(op.open(API + '/api/v1/auth/csrf').read())['csrf_token']
        op.open(urllib.request.Request(API + '/api/v1/auth/login', json.dumps({'email': email, 'password': PASSWORD}).encode(), {'Content-Type': 'application/json', 'X-SF-CSRF': tok}))
    op.tok = json.loads(op.open(API + '/api/v1/auth/csrf').read())['csrf_token']
    return op


def resp(op, path, method='GET', body=None, headers=None):
    try:
        r = op.open(urllib.request.Request(API + path, body, headers or {}, method=method)); raw = r.read(); st, hd = r.status, dict(r.headers)
    except urllib.error.HTTPError as e:
        raw = e.read(); st, hd = e.code, dict(e.headers)
    try:
        return st, hd, json.loads(raw) if raw and 'json' in hd.get('Content-Type', '') else raw
    except ValueError:
        return st, hd, raw


def logout(op):
    try:
        op.open(urllib.request.Request(API + '/api/v1/auth/logout', b'{}', {'Content-Type': 'application/json', 'X-SF-CSRF': op.tok}))
    except Exception:
        pass


def multipart(payload, logo=None, extra=None):
    b = '----sfqa' + uuid.uuid4().hex; parts = []
    fields = {'payload': json.dumps(payload)} if payload is not None else {}
    fields.update(extra or {})
    for k, v in fields.items():
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    if logo is not None:
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="logo"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\n'.encode() + logo + b'\r\n')
    return b''.join(parts) + f'--{b}--\r\n'.encode(), 'multipart/form-data; boundary=' + b


def png(w, h, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')


def post(op, section, body, version, key=None, ctype='application/json', csrf=True, if_match=True, path=None):
    h = {'Content-Type': ctype, 'Idempotency-Key': key or str(uuid.uuid4())}
    if csrf:
        h['X-SF-CSRF'] = op.tok
    if if_match:
        h['If-Match'] = f'"{version}"'
    data = body if isinstance(body, bytes) else json.dumps(body).encode()
    return resp(op, path or f'{S}/{section}', 'POST', data, h)


def save_identity(op, payload, version, logo=None, key=None):
    body, ctype = multipart(payload, logo)
    return post(op, 'identity', body, version, key, ctype)


def groups(org):
    return {g: {'json': bytes.fromhex(hx).decode(), 'by': by, 'at': at} for g, hx, by, at in
            sql(f"SELECT settings_group,HEX(settings_json),COALESCE(updated_by,''),updated_at FROM organization_settings WHERE organization_id={org}")}


def policies(org):
    return [dict(zip(('v', 'enabled', 'cur', 'unit', 'doc', 'basis', 'op', 'rules', 'from', 'until', 'by'), r)) for r in
            sql(f"SELECT version_number,enabled,currency_code,unit_price_limit,document_limit,total_basis,comparison_operator,rules_json,effective_from,COALESCE(effective_until,'NULL'),COALESCE(created_by,'NULL') "
                f"FROM approval_policy_versions WHERE organization_id={org} AND applies_to='customer_quote' ORDER BY version_number")]


BASE = {}
audits = lambda org, action: int(sql(f"SELECT COUNT(*) FROM audit_events WHERE organization_id={org} AND module_code='settings' AND action_code='{action}'")[0][0]) - BASE.get(action, 0)
J = lambda g, name: json.loads(g[name]['json'])
IDENT = {'system_name': 'SupplyFlow QA', 'slogan': 'Compras sintéticas', 'company': 'Empresa QA S.A.', 'document_language': 'es', 'client_document_language': 'es',
         'supplier_document_language': 'en', 'logo': 'keep'}
PARAMS = {'currency': 'MXN', 'req_prefix': 'REQ', 'po_prefix': 'OC', 'alert_days': 3, 'min_quotes': 3, 'tax_pct': '16'}
APPROVALS = {'enabled': True, 'currency': 'MXN', 'item_limit': '50000', 'total_limit': '250000'}
EMAIL = {'internal_enabled': True, 'cc_buyer': True, 'cc_admin': False, 'client_enabled': False, 'req_created': True, 'process_updates': True, 'quote_client': False,
         'delivery': True, 'invoice': False, 'sender_name': 'SupplyFlow QA', 'reply_to': '', 'client_language': 'document', 'max_recipients': 10}

seed('seed')
org, admin_id = (int(x) for x in sql(f"SELECT organization_id,id FROM users WHERE login_email='{USER}'")[0])
seeded = groups(org)
BASE.update({f'settings.{x}.update': audits(org, f'settings.{x}.update') for x in ('identity', 'parameters', 'approvals', 'conditions', 'email')})  # bitácora previa: no se borra
anon = session()
check('sin sesión: 401 en write-status y en el guardado', resp(anon, WS)[0] == 401 and post(anon, 'parameters', PARAMS, '0' * 32)[0] == 401)
if NONADMIN:
    o = session(NONADMIN)
    st1 = resp(o, WS)[0]; st2, _, b2 = post(o, 'parameters', PARAMS, '0' * 32)
    check('rol sin Configuración: 403 en write-status y en el guardado', st1 == 403 and st2 == 403, f'{st1} {st2} {b2}'); logout(o)
adm = session(USER)
try:
    st, hd, w = resp(adm, WS)
    check('write-status: cuenta settingswrite completa (14 permisos) y rol con edición', st == 200 and w.get('enabled') is True and w.get('code') == 'OK' and w.get('expected_grants') == 14
          and w.get('missing_grants') == [] and w.get('can_write') is True and 'no-store' in hd.get('Cache-Control', ''), json.dumps(w))
    check('write-status: sin secretos ni nombres de cuenta', not re.search(r'password|secret|settingswrite_local|/run/', json.dumps(w)), json.dumps(w))
    check('write-status: 422 con parámetros', resp(adm, WS + '?x=1')[0] == 422)
    s = resp(adm, S)[2]; V = s['versions']

    # ---- Protecciones comunes ----
    check('pestaña inexistente: 404', post(adm, 'x', PARAMS, V['parameters'], path=f'{S}/backup')[0] == 404)
    st, _, b = post(adm, 'parameters', PARAMS, V['parameters'], csrf=False); check('sin CSRF: 403 CSRF_INVALID', st == 403 and b['error']['code'] == 'CSRF_INVALID', b)
    st, _, b = post(adm, 'parameters', PARAMS, V['parameters'], path=f'{S}/parameters?x=1'); check('parámetros en la URL: 422', st == 422, b)
    st, _, b = post(adm, 'parameters', PARAMS, V['parameters'], key='no-uuid'); check('sin Idempotency-Key válida: 422 IDEMPOTENCY_REQUIRED', st == 422 and b['error']['code'] == 'IDEMPOTENCY_REQUIRED', b)
    st, _, b = post(adm, 'parameters', PARAMS, V['parameters'], if_match=False); check('sin If-Match: 428 IF_MATCH_REQUIRED', st == 428 and b['error']['code'] == 'IF_MATCH_REQUIRED', b)
    st, _, b = post(adm, 'parameters', b'currency=MXN', V['parameters'], ctype='application/x-www-form-urlencoded'); check('pestañas 2-5 sin JSON: 415 JSON_REQUIRED', st == 415 and b['error']['code'] == 'JSON_REQUIRED', b)
    st, _, b = post(adm, 'identity', IDENT, V['identity']); check('identidad sin multipart: 415 MULTIPART_REQUIRED', st == 415 and b['error']['code'] == 'MULTIPART_REQUIRED', b)
    bad = [({**PARAMS, 'req_prefix': 'req'}, 'req_prefix'), ({**PARAMS, 'currency': 'ZZZ'}, 'currency'), ({**PARAMS, 'tax_pct': '16.125'}, 'tax_pct'), ({**PARAMS, 'alert_days': 366}, 'alert_days'),
           ({**PARAMS, 'min_quotes': 0}, 'min_quotes'), ({**PARAMS, 'extra': 1}, None), ({k: v for k, v in PARAMS.items() if k != 'po_prefix'}, None)]
    outs = [post(adm, 'parameters', body, V['parameters']) for body, _ in bad]
    check('parámetros inválidos, claves desconocidas o faltantes: 422 INVALID_SETTINGS con el campo', all(st == 422 and b['error']['code'] == 'INVALID_SETTINGS' and (f is None or b['error'].get('field') == f)
                                                                                                    for (st, _, b), (_, f) in zip(outs, bad)), json.dumps([(o[0], o[2]) for o in outs], ensure_ascii=False)[:400])
    check('validación: nada cambió en MariaDB', groups(org) == seeded and audits(org, 'settings.parameters.update') == 0)

    # ---- Pestaña 2: parámetros ----
    key = str(uuid.uuid4()); body = {**PARAMS, 'currency': 'USD', 'req_prefix': 'REQ-QA', 'alert_days': 5, 'tax_pct': '8.5'}
    st, _, out = post(adm, 'parameters', body, V['parameters'], key)
    g = groups(org); p = J(g, 'legacy_purchasing')
    check('parámetros: 200 guardado con las claves originales cambiadas', st == 200 and out['saved'] is True and sorted(out['changed']) == ['alertDays', 'currency', 'reqPrefix', 'tax']
          and out['groups'] == ['legacy_purchasing'] and re.fullmatch(r'[a-f0-9]{32}', out['version']) and out['replayed'] is False, out)
    check('parámetros: legacy_purchasing con los valores, la marca y el actor', p['currency'] == 'USD' and p['reqPrefix'] == 'REQ-QA' and p['alertDays'] == 5 and p['tax'] == 8.5 and p['poPrefix'] == 'OC'
          and p['_qa_seed'] == 'qa-settings-v1' and g['legacy_purchasing']['by'] == str(admin_id), p)
    check('parámetros: los demás grupos quedan idénticos byte a byte', all(g[k] == seeded[k] for k in seeded if k != 'legacy_purchasing'))
    check('parámetros: bitácora settings.parameters.update (1)', audits(org, 'settings.parameters.update') == 1)
    st2, _, again = post(adm, 'parameters', body, V['parameters'], key)
    check('misma solicitud repetida: 200 replayed sin volver a guardar', st2 == 200 and again['replayed'] is True and again['version'] == out['version'] and audits(org, 'settings.parameters.update') == 1, again)
    st3, _, b = post(adm, 'parameters', {**body, 'alert_days': 6}, V['parameters'], key)
    check('misma clave con otro contenido: 409 IDEMPOTENCY_CONFLICT', st3 == 409 and b['error']['code'] == 'IDEMPOTENCY_CONFLICT', b)
    st4, _, b = post(adm, 'parameters', {**body, 'alert_days': 6}, V['parameters'])
    check('versión anterior (otra sesión ya guardó): 412 STALE_VERSION', st4 == 412 and b['error']['code'] == 'STALE_VERSION', b)
    s = resp(adm, S)[2]; V = s['versions']
    check('GET /settings: muestra lo guardado y la versión nueva', s['parameters']['currency'] == 'USD' and s['parameters']['req_prefix'] == 'REQ-QA' and V['parameters'] == out['version'])
    before = groups(org)['legacy_purchasing']
    st, _, nc = post(adm, 'parameters', body, V['parameters'])
    check('sin cambios: 200 saved=false, no reescribe el grupo ni registra bitácora', st == 200 and nc['saved'] is False and nc['groups'] == [] and groups(org)['legacy_purchasing'] == before
          and audits(org, 'settings.parameters.update') == 1, nc)

    # ---- Dos guardados simultáneos con la misma versión: uno gana, el otro 412 ----
    res = []
    th = [threading.Thread(target=lambda a: res.append(post(adm, 'parameters', {**body, 'alert_days': a}, V['parameters'])[0]), args=(d,)) for d in (7, 8)]
    [t.start() for t in th]; [t.join() for t in th]
    check('concurrencia: dos guardados con la misma versión → 200 y 412', sorted(res) == [200, 412], res)
    s = resp(adm, S)[2]; V = s['versions']

    # ---- Pestaña 3: aprobaciones y versiones de la política ----
    st, _, b = post(adm, 'approvals', {**APPROVALS, 'item_limit': '0'}, V['approvals'])
    check('aprobaciones: límite 0 → 422 item_limit', st == 422 and b['error'].get('field') == 'item_limit', b)
    st, _, b = post(adm, 'approvals', {**APPROVALS, 'enabled': 'yes'}, V['approvals'])
    check('aprobaciones: «enabled» no booleano → 422', st == 422 and b['error'].get('field') == 'enabled', b)
    st, _, same = post(adm, 'approvals', APPROVALS, V['approvals'])
    check('aprobaciones iguales a la versión vigente: sin versión nueva', st == 200 and same['saved'] is False and same['policy_version'] == 1 and len(policies(org)) == 1, same)
    v1 = policies(org)[0]
    st, _, a2 = post(adm, 'approvals', {**APPROVALS, 'item_limit': '75000.50', 'total_limit': '300000'}, V['approvals'])
    pol = policies(org); qp = J(groups(org), 'legacy_quote_policy')
    today = sql('SELECT UTC_DATE()')[0][0]
    check('aprobaciones: versión 2 con límites nuevos, base y operador heredados, vigente hoy', st == 200 and a2['saved'] and a2['policy_version'] == 2 and 'approvalPolicyVersion' in a2['changed']
          and len(pol) == 2 and pol[1]['enabled'] == '1' and float(pol[1]['unit']) == 75000.5 and float(pol[1]['doc']) == 300000 and pol[1]['basis'] == 'beforeTaxAfterDiscount' and pol[1]['op'] == '>'
          and pol[1]['from'].startswith(today) and pol[1]['until'] == 'NULL' and pol[1]['by'] == str(admin_id) and json.loads(pol[1]['rules'])['source'] == 'supplyflow_settings_v1'
          and json.loads(pol[1]['rules'])['previous_version'] == 1, json.dumps([a2, pol], ensure_ascii=False)[:500])
    check('aprobaciones: la versión 1 no se modificó', pol[0] == v1)
    check('aprobaciones: legacy_quote_policy con límites, fecha y autor; conserva la base del original', qp['customerQuoteItemApprovalLimit'] == 75000.5 and qp['customerQuoteTotalApprovalLimit'] == 300000
          and qp['customerQuoteApprovalUpdatedBy'] == USER and qp['customerQuoteApprovalUpdatedAt'] != '2026-01-01T00:00:00Z' and qp['customerQuoteApprovalTotalBase'] == 'beforeTaxAfterDiscount', qp)
    cq = resp(adm, '/api/v1/quotes/customer-quote-setup')[2]
    cp = [x for x in cq['policies'] if x['applies_to'] == 'customer_quote']
    check('Cotizaciones aplica la versión 2 (la más reciente)', len(cp) == 1 and cp[0]['version_number'] == 2 and float(cp[0]['unit_price_limit']) == 75000.5, cp)
    V = resp(adm, S)[2]['versions']
    st, _, a3 = post(adm, 'approvals', {**APPROVALS, 'enabled': False, 'item_limit': '75000.50', 'total_limit': '300000'}, V['approvals'])
    pol = policies(org); cq = resp(adm, '/api/v1/quotes/customer-quote-setup')[2]; s = resp(adm, S)[2]
    check('desactivar la regla: versión 3 desactivada; Cotizaciones queda sin política', st == 200 and a3['policy_version'] == 3 and pol[2]['enabled'] == '0'
          and not [x for x in cq['policies'] if x['applies_to'] == 'customer_quote'] and s['approvals']['policy']['version_number'] == 3 and s['approvals']['policy']['enabled'] is False, a3)
    check('bitácora settings.approvals.update (2)', audits(org, 'settings.approvals.update') == 2)
    st, _, b = post(adm, 'approvals', APPROVALS, V['approvals'])
    check('aprobaciones con la versión anterior a la 3: 412', st == 412, b)
    V = s['versions']

    # ---- Pestaña 4: condiciones ----
    conds = [{'active': True, 'es': 'Precios en USD.\nVigencia: 15 días.', 'en': 'Prices in USD.\nValid for 15 days.'}, {'active': False, 'es': 'Entrega LAB planta.', 'en': 'FOB plant delivery.'},
             {'active': True, 'es': 'Pago a 30 días.', 'en': 'Net 30.'}]
    st, _, b = post(adm, 'conditions', {'conditions': conds * 3}, V['conditions'])
    check('condiciones: más de 8 → 422', st == 422 and b['error']['code'] == 'INVALID_SETTINGS', b)
    st, _, b = post(adm, 'conditions', {'conditions': [{'active': True, 'es': 'x' * 501, 'en': 'y'}]}, V['conditions'])
    check('condiciones: texto de más de 500 caracteres → 422', st == 422, b)
    st, _, c = post(adm, 'conditions', {'conditions': [{**conds[0], 'es': conds[0]['es'].replace('\n', '\r\n')}] + conds[1:]}, V['conditions'])
    gc = J(groups(org), 'legacy_quote_conditions')
    check('condiciones: guardadas con saltos de línea normalizados y la marca conservada', st == 200 and c['saved'] and gc['customerQuoteDefaultConditions'] == conds and gc['_qa_seed'] == 'qa-settings-v1', gc)
    s = resp(adm, S)[2]; V = s['versions']
    check('GET /settings: 3 condiciones', [(x['active'], x['es']) for x in s['conditions']] == [(x['active'], x['es']) for x in conds])

    # ---- Pestaña 5: correos ----
    for body_, f in (({**EMAIL, 'reply_to': 'no-es-correo'}, 'reply_to'), ({**EMAIL, 'max_recipients': 51}, 'max_recipients'), ({**EMAIL, 'sender_name': ''}, 'sender_name'),
                     ({**EMAIL, 'client_language': 'fr'}, 'client_language'), ({**EMAIL, 'cc_admin': 1}, 'payload'), ({**EMAIL, 'daily_limit': 0}, 'daily_limit'),
                     ({**EMAIL, 'daily_limit': 10001}, 'daily_limit'), ({**EMAIL, 'daily_limit': 1.5}, 'daily_limit'), ({**EMAIL, 'daily_limit': 'abc'}, 'daily_limit'),
                     ({**EMAIL, 'daily_limit': None}, 'daily_limit')):
        st, _, b = post(adm, 'email', body_, V['email'])
        check(f'correos: {f} inválido → 422', st == 422 and b['error'].get('field') == f, b)
    st, _, e = post(adm, 'email', {**EMAIL, 'cc_admin': True, 'client_enabled': True, 'reply_to': 'compras.qa@supplyflow.invalid', 'client_language': 'en', 'max_recipients': 20}, V['email'])
    ge = J(groups(org), 'legacy_email')
    check('correos: guardados en legacy_email', st == 200 and e['saved'] and ge['emailCcAdmin'] is True and ge['emailClientEnabled'] is True and ge['emailReplyTo'] == 'compras.qa@supplyflow.invalid'
          and ge['emailClientLanguage'] == 'en' and ge['emailMaxRecipients'] == 20 and ge['_qa_seed'] == 'qa-settings-v1', ge)
    check('correos: sin «daily_limit» no se toca el límite diario (sigue el predeterminado)', 'emailDailyRecipientLimit' not in ge and resp(adm, S)[2]['email']['daily_limit'] is None, ge)
    s = resp(adm, S)[2]; V = s['versions']
    E2 = {**EMAIL, 'cc_admin': True, 'client_enabled': True, 'reply_to': 'compras.qa@supplyflow.invalid', 'client_language': 'en', 'max_recipients': 20}
    st, _, d0 = post(adm, 'email', {**E2, 'daily_limit': 1500}, V['email'])
    check('límite diario: guardar el predeterminado (1,500) sin haber otro no es un cambio', st == 200 and d0['saved'] is False and 'emailDailyRecipientLimit' not in J(groups(org), 'legacy_email'), d0)
    st, _, d1 = post(adm, 'email', {**E2, 'daily_limit': '100'}, V['email'])
    ge = J(groups(org), 'legacy_email')
    check('límite diario: guardado en legacy_email (emailDailyRecipientLimit) con la bitácora', st == 200 and d1['saved'] and d1['changed'] == ['emailDailyRecipientLimit']
          and ge['emailDailyRecipientLimit'] == 100 and ge['emailMaxRecipients'] == 20 and ge['_qa_seed'] == 'qa-settings-v1'
          and int(sql(f"SELECT COUNT(*) FROM audit_events WHERE organization_id={org} AND action_code='settings.email.update' AND JSON_VALUE(changes_json,'$.changes.emailDailyRecipientLimit.to')='100'")[0][0]) >= 1, [d1, ge])
    s = resp(adm, S)[2]; V = s['versions']
    q = resp(adm, S + '/email-quota')[2]
    check('límite diario: GET /settings y la cuota de hoy usan el guardado', s['email']['daily_limit'] == 100 and s['email']['daily_limit_default'] == 1500
          and q['daily_limit'] == 100 and q['limit_source'] == 'saved' and q['available'] == max(0, 100 - q['used_today']), [s['email'], q])
    st, _, d2 = post(adm, 'email', {**E2, 'daily_limit': 1500}, V['email'])
    s = resp(adm, S)[2]; V = s['versions']
    check('límite diario: volver a 1,500 una vez guardado sí es un cambio', st == 200 and d2['saved'] and J(groups(org), 'legacy_email')['emailDailyRecipientLimit'] == 1500
          and s['email']['daily_limit'] == 1500 and resp(adm, S + '/email-quota')[2]['limit_source'] == 'saved', d2)
    st, _, d3 = post(adm, 'email', {**E2, 'daily_limit': 100}, V['email'])
    s = resp(adm, S)[2]; V = s['versions']

    # ---- Pestaña 1: identidad y logotipo ----
    logo = png(4, 3, (30, 64, 175))
    st, _, b = save_identity(adm, {**IDENT, 'logo': 'replace'}, V['identity'])
    check('identidad: «replace» sin archivo → 422 logo', st == 422 and b['error'].get('field') == 'logo', b)
    st, _, b = save_identity(adm, IDENT, V['identity'], logo)
    check('identidad: archivo con «keep» → 422 logo', st == 422 and b['error'].get('field') == 'logo', b)
    st, _, b = save_identity(adm, {**IDENT, 'logo': 'replace'}, V['identity'], b'no es una imagen')
    check('identidad: archivo que no es imagen → 422', st == 422 and b['error'].get('field') == 'logo', b)
    st, _, b = save_identity(adm, {**IDENT, 'logo': 'replace'}, V['identity'], b'\x89PNG' + b'\0' * (2 * 1024 * 1024 + 10))
    check('identidad: logotipo de más de 2 MiB → 413', st == 413, b)
    st, _, b = save_identity(adm, {**IDENT, 'system_name': ''}, V['identity'])
    check('identidad: nombre vacío → 422 system_name', st == 422 and b['error'].get('field') == 'system_name', b)
    body, ctype = multipart(IDENT, None, {'otro': 'x'})
    st, _, b = post(adm, 'identity', body, V['identity'], ctype=ctype)
    check('identidad: campos multipart no admitidos → 422', st == 422, b)
    files0 = int(sql(f'SELECT COUNT(*) FROM files WHERE organization_id={org}')[0][0])
    st, _, i1 = save_identity(adm, {**IDENT, 'system_name': 'SupplyFlow QA 2', 'supplier_document_language': 'es', 'logo': 'replace'}, V['identity'], logo)
    g = groups(org); br, org_ = J(g, 'legacy_branding'), J(g, 'legacy_organization')
    media = (org_.get('contractorLogo') or {}).get('_media') or {}
    frow = sql(f"SELECT storage_backend,detected_mime,size_bytes,LOWER(HEX(sha256)) FROM files WHERE organization_id={org} AND id={int(media.get('file_id') or 0)}")
    import hashlib
    check('identidad: guardada (nombre, idioma y logotipo nuevo)', st == 200 and i1['saved'] and sorted(i1['changed']) == ['contractorLogo', 'supplierDocumentLanguage', 'systemName'], i1)
    check('identidad: claves ajenas conservadas (color, datos de contacto, marca)', br['themeColor'] == '#1e40af' and br['systemName'] == 'SupplyFlow QA 2' and org_['contractorName'] == 'Empresa QA'
          and org_['contractorPhone'] == '000 000 0000' and org_['contractorAddress'] == 'Calle Sintética 1' and org_['_qa_seed'] == 'qa-settings-v1', [br, org_])
    check('logotipo: archivo privado registrado con su huella', frow and frow[0][0] == 'supplyflow_catalog_private_v1' and frow[0][1] == 'image/png' and int(frow[0][2]) == len(logo)
          and frow[0][3] == hashlib.sha256(logo).hexdigest() and media.get('source') == 'supplyflow_settings_v1', frow)
    st, hd, raw = resp(adm, S + '/logo')
    check('GET /settings/logo: devuelve exactamente la imagen guardada', st == 200 and hd.get('Content-Type', '').startswith('image/png') and raw == logo, st)
    s = resp(adm, S)[2]; V = s['versions']
    files1 = int(sql(f'SELECT COUNT(*) FROM files WHERE organization_id={org}')[0][0])  # +1, o +0 si la misma imagen ya estaba registrada (otra corrida)
    st, _, i2 = save_identity(adm, {**IDENT, 'system_name': 'SupplyFlow QA 2', 'supplier_document_language': 'es', 'logo': 'replace'}, V['identity'], logo)
    check('el mismo logotipo otra vez: sin cambios y sin duplicar el archivo', st == 200 and i2['saved'] is False and files1 - files0 in (0, 1) and int(sql(f'SELECT COUNT(*) FROM files WHERE organization_id={org}')[0][0]) == files1, i2)
    st, _, i3 = save_identity(adm, {**IDENT, 'system_name': 'SupplyFlow QA 2', 'supplier_document_language': 'es', 'logo': 'remove'}, V['identity'])
    g = groups(org)
    check('eliminar el logotipo: contractorLogo = null y el archivo se conserva', st == 200 and i3['changed'] == ['contractorLogo'] and J(g, 'legacy_organization')['contractorLogo'] is None
          and J(g, 'legacy_organization')['contractorName'] == 'Empresa QA' and int(sql(f'SELECT COUNT(*) FROM files WHERE organization_id={org}')[0][0]) == files1, i3)
    check('GET /settings/logo: 404 sin logotipo', resp(adm, S + '/logo')[0] == 404)
    check('bitácora settings.identity.update (2) con detalle del logotipo', audits(org, 'settings.identity.update') == 2
          and int(sql(f"SELECT COUNT(*) FROM audit_events WHERE organization_id={org} AND action_code='settings.identity.update' AND JSON_VALUE(changes_json,'$.logo.action')='replace' AND actor_user_id={admin_id}")[0][0]) >= 1)
    check('grupos fuera de las pestañas guardadas intactos (legacy_counters)', groups(org)['legacy_counters'] == seeded['legacy_counters'])
    # ---- Cuota de hoy (GET /settings/email-quota, solo lectura): destinatarios de envíos «enviado» registrados HOY (zona de la organización) ----
    import datetime as dt
    from zoneinfo import ZoneInfo
    q0 = resp(adm, S + '/email-quota')[2]
    day0 = dt.datetime.fromisoformat(q0['date']).replace(tzinfo=ZoneInfo(q0['timezone'])).astimezone(dt.timezone.utc).replace(tzinfo=None)
    now = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None, microsecond=0)
    rows = [('qa-quota-1', max(day0, now - dt.timedelta(seconds=5)), 'sent', None, {'to': ['a@qa.invalid', 'b@qa.invalid'], 'cc': ['c@qa.invalid']}),
            ('qa-quota-2', max(day0, now - dt.timedelta(seconds=5)), 'failed', 'Error', {'to': ['d@qa.invalid', 'e@qa.invalid']}),
            ('qa-quota-3', max(day0, now - dt.timedelta(seconds=5)), 'sent', 'Enviado', {'to': 'f@qa.invalid', 'bcc': ['g@qa.invalid']}),
            ('qa-quota-4', day0 - dt.timedelta(hours=1), 'sent', None, {'to': ['h@qa.invalid'] * 4})]
    try:
        for lid, when, code, legacy, rec in rows:
            leg = 'NULL' if legacy is None else "'" + legacy + "'"
            sql(f"INSERT INTO supplyflow_dev.email_delivery_logs (organization_id,legacy_id,event_type,reference_text,recipients_snapshot,status_code,legacy_status,occurred_at) "
                f"VALUES ({org},'{lid}','qa.quota','QA-CUOTA','{json.dumps(rec)}','{code}',{leg},'{when:%Y-%m-%d %H:%M:%S}');")
        st, _, q1 = resp(adm, S + '/email-quota')
        check('cuota de hoy: suma solo los destinatarios enviados hoy (Para+CC+CCO: 3 + 2) y no los fallidos ni los de ayer', st == 200 and q1['used_today'] - q0['used_today'] == 5
              and q1['sends_today'] - q0['sends_today'] == 2 and q1['available'] == max(0, 100 - q1['used_today']) and q1['daily_limit'] == 100 and q1['date'] == q0['date'], [q0, q1])
    finally:
        sql(f"DELETE FROM supplyflow_dev.email_delivery_logs WHERE organization_id={org} AND legacy_id LIKE 'qa-quota-%';")
    check('cuota de hoy: los envíos sintéticos se retiraron', resp(adm, S + '/email-quota')[2]['used_today'] == q0['used_today'])
    blob = json.dumps([out, a2, c, e, i1])
    check('respuestas sin ids internos ni rutas', not re.search(r'"(id|organization_id|file_id|storage_key|user_id)"\s*:', blob) and '/var/' not in blob and 'writable' not in blob)
finally:
    logout(adm)
    seed('seed')
w = max(len(n) for n, _, _ in results)
for n, ok, dd in results:
    print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else str(dd)[:600]}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nConfiguración · guardado (HTTP): {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
