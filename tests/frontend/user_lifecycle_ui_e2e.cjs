// Usuarios y roles · E2E de ESCRITURA de la matriz (Chromium) contra Vite + API + MariaDB SINTÉTICAS: BLOQUEAR, ACTIVAR y
// ELIMINAR con el diálogo real (motivo, contraseña del administrador y, al eliminar, correo exacto). Crea por la API tres usuarios
// QA-UL con correo *.invalid: uno con sesión abierta (se bloquea, se cierra su sesión, se activa), uno sin historial (se elimina) y
// uno cuyo único historial es haber cambiado su contraseña (el navegador permite intentarlo y el SERVIDOR lo rechaza con el
// detalle). Desde la página solo se permite POST /api/v1/users/{id}/status; cualquier otra escritura del navegador se aborta.
// Al terminar, los usuarios con historial quedan bloqueados.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/user_lifecycle_ui_e2e.cjs
const { chromium, request } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');
const crypto = require('node:crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') {
  console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const STAMP = Date.now().toString(36);
const mail = n => `qa.ul.ui.${STAMP}.${n}@supplyflow.invalid`;
const U = { open: { name: `UL UI Sesión ${STAMP}`, email: mail('sesion') }, fresh: { name: `UL UI Sin Historial ${STAMP}`, email: mail('nuevo') }, changed: { name: `UL UI Cambió Clave ${STAMP}`, email: mail('clave') } };
const TEMP = `Inicial-${STAMP}-Qx7`, FINAL = `Definitiva-${STAMP}-Zk9`;
const PERMS = Object.fromEntries(['customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare', 'purchase_order.review', 'purchase_order.authorize'].map(k => [k, false]));

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const sent = []; const blocked = [];
  await context.route('**/api/**', route => {
    const r = route.request(); const path = new URL(r.url()).pathname;
    if (r.method() === 'GET' || /\/api\/v1\/auth\/(login|logout)$/.test(path)) return route.continue();
    if (r.method() === 'POST' && /^\/api\/v1\/users\/[0-9a-f-]{36}\/status$/.test(path)) { sent.push({ path, headers: r.headers(), body: r.postDataJSON() }); return route.continue(); }
    blocked.push(`${r.method()} ${path}`); return route.abort('blockedbyclient');
  });
  await stubBell(context); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
  const anon = [];
  const fresh = async () => { const c = await request.newContext({ baseURL: UI }); anon.push(c); return c; };
  const csrfOf = async rc => (await (await rc.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
  const json = async r => r.json().catch(() => ({}));
  const usersByEmail = async () => { // todas las páginas (50 por página)
    let all = [];
    for (let n = 1; n <= 100; n++) { const p = await json(await page.request.get(UI + `/api/v1/users?page=${n}`)); all = all.concat(p.items || []); if (!(p.items || []).length || all.length >= (p.total || 0)) break; }
    return Object.fromEntries(all.map(u => [u.email.toLowerCase(), u]));
  };
  const createUser = async (u, extra = {}) => {
    const p = { name: u.name, email: u.email, position: 'Analista sintético', phone: '833 000 1234', role: 'buyer', status: 'active', access: false, password: '',
      functions: { buyer: false, preparer: false, authorizer: false }, perms: PERMS, remove_photo: false, actor_password: PASSWORD, reason: 'Alta sintética para la prueba de la matriz.', distinct_person: false, ...extra };
    const r = await page.request.post(UI + '/api/v1/users', { headers: { 'X-SF-CSRF': await csrfOf(page.request), 'Idempotency-Key': crypto.randomUUID() }, multipart: { payload: JSON.stringify(p) } });
    return r.status();
  };
  const changePw = async email => { const c = await fresh(); const r = await c.post('/api/v1/auth/password/change', { headers: { 'X-SF-CSRF': await csrfOf(c) }, data: { email, current_password: TEMP, new_password: FINAL } }); return r.status(); };
  const login = async email => { const c = await fresh(); const r = await c.post('/api/v1/auth/login', { headers: { 'X-SF-CSRF': await csrfOf(c) }, data: { email, password: FINAL } }); return [c, r.status()]; };
  const row = email => page.getByRole('row').filter({ hasText: email });
  const dlg = page.getByTestId('user-action');
  const actMsg = dlg.getByTestId('user-action-msg');
  const search = async email => { await page.getByLabel('Buscar usuarios').fill(email); await row(email).waitFor({ timeout: 20000 }); };
  const confirmWith = async ({ reason, password, email = null, button }) => {
    await dlg.getByRole('textbox', { name: 'Motivo' }).fill(reason);
    if (email !== null) await dlg.getByLabel('Correo a confirmar').fill(email);
    await dlg.getByLabel('Tu contraseña para confirmar la acción').fill(password);
    const resp = page.waitForResponse(r => r.request().method() === 'POST' && /\/status$/.test(r.url()), { timeout: 20000 });
    await dlg.getByRole('button', { name: button }).click();
    return (await resp).status();
  };

  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });

    // --- datos sintéticos por la API (fuera del navegador)
    const st = [await createUser(U.open, { access: true, password: TEMP }), await createUser(U.fresh), await createUser(U.changed, { access: true, password: TEMP })];
    const pw = [await changePw(U.open.email), await changePw(U.changed.email)];
    const [sess, ls] = await login(U.open.email);
    check('usuarios sintéticos creados; uno con sesión abierta y otro que solo cambió su contraseña', st.every(s => s === 201) && pw.every(s => s === 200) && ls === 200 && (await sess.get('/api/v1/auth/me')).status() === 200, `${st} ${pw} ${ls}`);

    await page.locator('nav button').filter({ hasText: /Usuarios y roles$/ }).click();
    await page.getByTestId('users-matrix').waitFor({ timeout: 20000 });

    // --- BLOQUEAR
    await search(U.open.email);
    const v0 = (await usersByEmail())[U.open.email].version;
    await row(U.open.email).getByRole('button', { name: 'Bloquear' }).click(); await dlg.waitFor();
    check('diálogo de bloqueo con motivo y tu contraseña', await dlg.getByRole('textbox', { name: 'Motivo' }).isVisible() && await dlg.getByLabel('Tu contraseña para confirmar la acción').isVisible() && await dlg.getByLabel('Correo a confirmar').count() === 0);
    await dlg.getByRole('textbox', { name: 'Motivo' }).fill('Bloqueo sintético por la prueba de la matriz.');
    await dlg.getByRole('button', { name: 'Sí, bloquear' }).click();
    check('sin tu contraseña: aviso local y nada enviado', (await actMsg.innerText()).includes('Escribe tu contraseña') && sent.length === 0);
    const sBad = await confirmWith({ reason: 'Bloqueo sintético por la prueba de la matriz.', password: 'contraseña-incorrecta-QA', button: 'Sí, bloquear' });
    await page.locator('[data-testid="user-action-msg"][data-kind="error"]').waitFor();
    check('contraseña incorrecta: 403, el diálogo sigue abierto con el aviso y la contraseña se borra', sBad === 403 && (await actMsg.innerText()).includes('Tu contraseña no es correcta') && (await dlg.getByLabel('Tu contraseña para confirmar la acción').inputValue()) === '' && (await usersByEmail())[U.open.email].status === 'active');
    const keyBad = sent[0]?.headers['idempotency-key'];
    const sOk = await confirmWith({ reason: 'Bloqueo sintético por la prueba de la matriz.', password: PASSWORD, button: 'Sí, bloquear' });
    await page.getByTestId('matrix-msg').waitFor({ timeout: 20000 });
    const req = sent[sent.length - 1];
    check('BLOQUEAR guardado (200): el diálogo se cierra y avisa en la matriz', sOk === 200 && await dlg.count() === 0 && /Usuario bloqueado correctamente/.test(await page.getByTestId('matrix-msg').innerText()), await page.getByTestId('matrix-msg').innerText());
    check('petición JSON con CSRF, If-Match de la matriz y la misma Idempotency-Key tras el 403', req.headers['content-type'] === 'application/json' && !!req.headers['x-sf-csrf'] && req.headers['if-match'] === `"${v0}"`
      && req.headers['idempotency-key'] === keyBad && req.body.action === 'block' && !('confirm_email' in req.body), JSON.stringify({ h: req.headers['if-match'], a: req.body.action }));
    await row(U.open.email).getByRole('button', { name: 'Activar' }).waitFor({ timeout: 20000 });
    check('la matriz se actualiza: estatus Bloqueado y botón ACTIVAR', /Bloqueado/.test(await row(U.open.email).innerText()));
    check('la sesión abierta del bloqueado se cerró (401)', (await sess.get('/api/v1/auth/me')).status() === 401);
    await shot(page, 'bloqueado');

    // --- ACTIVAR
    await row(U.open.email).getByRole('button', { name: 'Activar' }).click(); await dlg.waitFor();
    const sAct = await confirmWith({ reason: 'Reactivación sintética por la prueba de la matriz.', password: PASSWORD, button: 'Sí, activar' });
    await row(U.open.email).getByRole('button', { name: 'Bloquear' }).waitFor({ timeout: 20000 });
    check('ACTIVAR guardado (200): estatus Activo y vuelve a iniciar sesión', sAct === 200 && /Activo/.test(await row(U.open.email).innerText()) && (await login(U.open.email))[1] === 200
      && /Usuario activado correctamente/.test(await page.getByTestId('matrix-msg').innerText()));

    // --- ELIMINAR con historial visible en la matriz (accesos): el navegador lo impide sin enviar
    const before = sent.length;
    await row(U.open.email).getByRole('button', { name: 'Eliminar' }).click(); await dlg.waitFor();
    check('eliminar a quien inició sesión: «tiene historial… usa BLOQUEAR» sin enviar nada', /No se elimina: tiene historial .* usa BLOQUEAR/.test(await dlg.innerText()) && await dlg.getByRole('button', { name: 'Sí, eliminar' }).count() === 0 && sent.length === before);
    await dlg.getByRole('button', { name: 'Entendido' }).click();

    // --- ELIMINAR con historial que solo conoce el servidor (cambió su contraseña): 409 con el detalle
    await search(U.changed.email);
    await row(U.changed.email).getByRole('button', { name: 'Eliminar' }).click(); await dlg.waitFor();
    check('ELIMINAR exige motivo, correo exacto y tu contraseña (botón deshabilitado con otro correo)', await dlg.getByLabel('Correo a confirmar').isVisible() && await (async () => { await dlg.getByLabel('Correo a confirmar').fill('otro@supplyflow.invalid'); return dlg.getByRole('button', { name: 'Sí, eliminar' }).isDisabled(); })());
    const sHist = await confirmWith({ reason: 'Eliminación sintética: alta capturada por error.', password: PASSWORD, email: U.changed.email.toUpperCase(), button: 'Sí, eliminar' });
    await page.locator('[data-testid="user-action-msg"][data-kind="error"]').waitFor();
    const histText = await dlg.innerText();
    check('el servidor decide: 409 USER_HAS_HISTORY con la lista del historial y nada cambia', sHist === 409 && /No se elimina/.test(histText) && await dlg.getByTestId('user-history').count() === 1
      && /acciones en la bitácora|operaciones registradas/.test(await dlg.getByTestId('user-history').innerText()) && !!(await usersByEmail())[U.changed.email], histText.slice(0, 300));
    await shot(page, 'historial');
    await dlg.getByRole('button', { name: 'Cancelar' }).click();

    // --- ELIMINAR sin historial
    await search(U.fresh.email);
    const badgeBefore = await page.getByTestId('users-badge').innerText();
    await row(U.fresh.email).getByRole('button', { name: 'Eliminar' }).click(); await dlg.waitFor();
    const sDel = await confirmWith({ reason: 'Eliminación sintética: alta capturada por error.', password: PASSWORD, email: ` ${U.fresh.email.toUpperCase()} `, button: 'Sí, eliminar' });
    await page.getByTestId('matrix-msg').filter({ hasText: 'Usuario eliminado' }).waitFor({ timeout: 20000 });
    await row(U.fresh.email).waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    const delReq = sent[sent.length - 1];
    check('ELIMINAR sin historial (200): desaparece de la matriz y el aviso dice que el correo quedó libre', sDel === 200 && await row(U.fresh.email).count() === 0 && /correo quedó libre/.test(await page.getByTestId('matrix-msg').innerText())
      && delReq.body.action === 'delete' && delReq.body.confirm_email === U.fresh.email.toUpperCase());
    await page.getByLabel('Buscar usuarios').fill('');
    const nBefore = Number(badgeBefore.match(/· (\d+)/)?.[1]);
    // The list reloads page by page (50 per page): wait until it settles instead of reading a partial count mid-reload.
    const badgeN = async () => Number((await page.getByTestId('users-badge').innerText()).match(/· (\d+)/)?.[1]);
    for (let i = 0; i < 40 && await badgeN() !== nBefore - 1; i++) await page.waitForTimeout(250);
    const nAfter = await badgeN();
    check('el contador de la matriz baja en uno', nAfter === nBefore - 1, `${badgeBefore} → ${nAfter}`);
    check('/users ya no lo lista', !(await usersByEmail())[U.fresh.email]);
    await shot(page, 'eliminado');

    // --- bitácora
    const ev = await json(await page.request.get(UI + '/api/v1/audit-events?page=1&page_size=50&module=users'));
    const mine = (ev.items || []).filter(e => /^users\.(block|activate|delete)$/.test(e.action) && (e.subject_user_name || '').includes(STAMP));
    const raw = JSON.stringify(mine);
    check('bitácora: bloqueo, activación y eliminación con su motivo, sin contraseñas', ['users.block', 'users.activate', 'users.delete'].every(a => mine.some(e => e.action === a))
      && raw.includes('alta capturada por error') && !raw.includes(PASSWORD) && !raw.includes(FINAL) && !raw.includes(TEMP), `n=${mine.length}`);
    await page.getByRole('button', { name: /^.{0,4}Bitácora de actividad/ }).first().click();
    await page.getByText('Eliminación de usuario').first().waitFor({ timeout: 20000 }).catch(() => {});
    check('la bitácora de la pantalla muestra «Eliminación de usuario» y «Bloqueo de usuario»', await page.getByText('Eliminación de usuario').count() > 0 && await page.getByText('Bloqueo de usuario').count() > 0);

    check('el navegador solo envió POST /api/v1/users/{id}/status', blocked.length === 0 && sent.every(s => /\/status$/.test(s.path)), blocked.join(', '));
    check('sin errores JavaScript', jsErrors.length === 0, jsErrors.join(' | '));
  } catch (e) {
    check('ejecución sin excepciones', false, String(e && e.stack || e).slice(0, 700));
    await shot(page, 'fallo');
  } finally {
    // cierre: quienes tienen historial quedan bloqueados (por la API)
    try {
      const all = await usersByEmail();
      for (const u of [U.open, U.changed]) {
        const x = all[u.email];
        if (x && x.status === 'active') await page.request.post(`${UI}/api/v1/users/${x.id}/status`, { headers: { 'X-SF-CSRF': await csrfOf(page.request), 'Idempotency-Key': crypto.randomUUID(), 'If-Match': `"${x.version}"` }, data: { action: 'block', reason: 'Cierre de la prueba sintética de la matriz.', actor_password: PASSWORD } });
      }
    } catch { /* el cierre no cambia el resultado */ }
    for (const c of anon) await c.dispose().catch(() => {});
    await browser.close();
  }
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${!ok && d ? ` — ${d}` : ''}`);
  const passed = results.filter(r => r[1]).length;
  console.log(`\nUsuarios y roles UI matriz (bloquear/activar/eliminar): ${passed}/${results.length} ${passed === results.length ? 'PASS' : 'FAIL'}`);
  process.exit(passed === results.length ? 0 : 1);
})();
