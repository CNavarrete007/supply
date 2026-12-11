// Usuarios y roles · E2E de ESCRITURA en la interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS.
// Recorre el flujo real del formulario «Usuarios»: alta con fotografía y contraseña DEFINITIVA (opción por defecto desde el 11 dic
// 2026: la persona entra de inmediato), cambio a una TEMPORAL (al entrar pide cambiarla) (guardado directo con «Guardar
// usuario»: sin panel, motivo ni contraseña del administrador; motivo automático en la bitácora), bloqueo del formulario tras el alta, fotografía en la matriz, actualización con
// If-Match, «No hay cambios», fotografía propia en la barra lateral (y su retiro) y baja lógica del usuario sintético
// (estatus Inactivo, sin acceso). Solo se permiten escrituras a POST /api/v1/users y POST /api/v1/users/{id}; cualquier
// otra petición que no sea GET (salvo login/logout) se aborta y hace fallar la prueba. Crea un usuario QA-UI con correo
// *.invalid y lo deja inactivo al terminar; modifica (y restaura) la fotografía de qa.admin.a.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 node tests/frontend/user_write_ui_e2e.cjs
const { chromium } = require('playwright');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') {
  console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const STAMP = Date.now().toString(36);
const NEW = { name: `QA UI Alta ${STAMP}`, email: `qa.ui.${STAMP}@supplyflow.invalid`, position: 'Comprador de prueba UI', phone: '833 000 1234', pass: `Definitiva${STAMP}Ok7`, temp: `Temporal-${STAMP}-9x` };

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const writes = []; const blocked = [];
  await context.route('**/api/**', route => {
    const r = route.request(); const path = new URL(r.url()).pathname;
    if (r.method() === 'GET' || /\/api\/v1\/auth\/(login|logout)$/.test(path)) return route.continue();
    if (r.method() === 'POST' && /^\/api\/v1\/users(\/[0-9a-f-]{36})?$/.test(path)) { writes.push({ path, headers: r.headers(), body: r.postDataBuffer() }); return route.continue(); }
    blocked.push(`${r.method()} ${path}`); return route.abort('blockedbyclient');
  });
  const api = async p => (await page.request.get(UI + p)).json();
  const userBy = async email => { // todas las páginas (50 por página)
    for (let n = 1; n <= 100; n++) { const p = await api(`/api/v1/users?page=${n}`); const u = (p.items || []).find(x => x.email === email); if (u || !(p.items || []).length || n * 50 >= (p.total || 0)) return u; }
    return undefined;
  };
  const pngOf = async (color, size = 96) => Buffer.from((await page.evaluate(([c, s]) => {
    const cv = document.createElement('canvas'); cv.width = s; cv.height = s; const g = cv.getContext('2d');
    g.fillStyle = c; g.fillRect(0, 0, s, s); g.fillStyle = '#ffffff'; g.fillRect(s / 4, s / 4, s / 2, s / 2);
    return cv.toDataURL('image/png').split(',')[1];
  }, [color, size])), 'base64');
  const msg = page.getByTestId('user-save-msg');
  const waitMsg = async kind => { await page.locator(`[data-testid="user-save-msg"][data-kind="${kind}"]`).waitFor({ timeout: 20000 }); return msg.innerText(); };
  const confirmPanel = page.getByTestId('user-confirm');
  const saveNow = async () => {
    const resp = page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/users/.test(r.url()), { timeout: 20000 });
    await page.getByRole('button', { name: 'Guardar usuario' }).click();
    return (await resp).status();
  };
  const selectUser = async email => {
    const sel = page.getByLabel('Seleccionar usuario');
    const value = await sel.locator('option').filter({ hasText: email }).getAttribute('value');
    await sel.selectOption(value);
    await page.getByTestId('user-mode').filter({ hasText: email }).waitFor();
  };
  const openForm = async () => { await page.getByRole('button', { name: /^.{0,4}Usuarios\s*Alta y actualización/ }).first().click(); await page.getByTestId('user-form').waitFor(); };

  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const ws = await api('/api/v1/users/write-status');
    check('write-status habilitado (38 permisos, almacenamiento privado)', ws.enabled === true && ws.expected_grants === 38 && ws.missing_grants.length === 0 && ws.storage_writable === true, JSON.stringify({ e: ws.enabled, c: ws.code }));
    const adminA = await userBy('qa.admin.a@supplyflow.invalid');
    check('barra lateral: insignia de la sesión con nombre y rol', (await page.getByTestId('session-user').innerText()).includes(adminA.name));

    const wsResp = page.waitForResponse(r => /\/api\/v1\/users\/write-status$/.test(r.url()), { timeout: 20000 });
    await page.locator('nav button').filter({ hasText: /Usuarios y roles$/ }).click();
    check('la vista consulta write-status (200)', (await wsResp).status() === 200);
    await openForm();
    check('sin aviso de guardado deshabilitado', await page.getByTestId('users-write-status').count() === 0);

    // ── Alta: validación local antes de enviar
    await page.getByRole('button', { name: 'Guardar usuario' }).click();
    check('alta vacía: error local, sin panel ni POST', (await waitMsg('error')).length > 0 && await confirmPanel.count() === 0 && writes.length === 0);

    // ── Alta completa con fotografía y contraseña temporal
    const f = page.getByTestId('user-form');
    await f.getByLabel('Nombre completo').fill(NEW.name);
    await f.getByLabel('Usuario / correo').fill(NEW.email);
    await f.getByLabel('Puesto de trabajo').fill(NEW.position);
    await f.getByLabel('Teléfono').fill(NEW.phone);
    await f.getByLabel('Rol de acceso').selectOption('buyer');
    if (!(await f.getByLabel('Permitir acceso al sistema').isChecked())) await f.getByLabel('Permitir acceso al sistema').check();
    check('tipo de contraseña: «Definitiva» elegida por defecto', await f.getByLabel('Definitiva: la persona inicia sesión con ella').isChecked() && !(await f.getByLabel('Temporal: deberá cambiarla al iniciar sesión (vence en 72 h)').isChecked()));
    await f.getByLabel('Contraseña', { exact: true }).fill('Corta123');
    await page.getByRole('button', { name: 'Guardar usuario' }).click();
    check('definitiva débil: aviso local (12 caracteres, letras y números) y sin POST', (await waitMsg('error')).includes('entre 12 y 128') && writes.length === 0);
    await f.getByLabel('Contraseña', { exact: true }).fill(NEW.pass);
    await f.getByLabel('🛒 Comprador', { exact: true }).check();
    const photo1 = await pngOf('#2563eb');
    await f.getByLabel('Fotografía del personal').setInputFiles({ name: 'qa-ui.png', mimeType: 'image/png', buffer: photo1 });
    check('vista previa de la fotografía nueva', await page.locator('[data-testid="user-photo"][data-source="new"] img').count() === 1);
    const stOk = await saveNow();
    const okText = await waitMsg('ok');
    await shot(page, 'alta-guardada');
    const req = writes[0] || { headers: {}, body: Buffer.alloc(0) };
    const body = req.body.toString('latin1');
    check('alta guardada con un clic (201): sin panel de confirmación y con mensaje de éxito', stOk === 201 && /registr/i.test(okText) && await confirmPanel.count() === 0 && writes.length === 1, `${stOk} ${okText}`);
    const sentAlta = JSON.parse(body.split('name="payload"')[1].split('\r\n\r\n')[1].split('\r\n--')[0]);
    check('el payload no lleva contraseña del administrador ni motivo, y sí el tipo «permanent»', !('actor_password' in sentAlta) && !('reason' in sentAlta) && sentAlta.password_mode === 'permanent', Object.keys(sentAlta).join(','));
    check('el mensaje confirma que ya puede iniciar sesión con la definitiva', /Contraseña definitiva registrada: la persona ya puede iniciar sesión con ella/.test(okText) && !okText.includes(NEW.pass), okText);
    check('petición multipart con CSRF, Idempotency-Key y fotografía', /multipart\/form-data/.test(req.headers['content-type'] || '') && !!req.headers['x-sf-csrf'] && /^[0-9a-f-]{36}$/.test(req.headers['idempotency-key'] || '') && body.includes('name="photo"') && body.includes('name="payload"'),
      JSON.stringify({ ct: req.headers['content-type'], k: !!req.headers['idempotency-key'] }));
    check('URL sin contraseñas ni parámetros', writes.every(w => !w.path.includes('?')));
    check('formulario limpio y bloqueado tras el alta', await f.getByLabel('Nombre completo').isDisabled() && (await f.getByLabel('Nombre completo').inputValue()) === '' && await page.getByRole('button', { name: 'Guardar usuario' }).isDisabled());

    const created = await userBy(NEW.email);
    check('registro en MariaDB: rol Comprador, acceso, contraseña definitiva (validada, sin vencimiento) y fotografía', !!created && (created.role_codes || []).includes('buyer') && created.access_enabled && created.credential_state === 'local_validated' && !created.temporary_password_expires_at && created.photo === true && created.position === NEW.position,
      JSON.stringify(created && { r: created.role_codes, a: created.access_enabled, c: created.credential_state, p: created.photo }));
    check('función Comprador declarada como permiso allow', (created?.permission_overrides || []).some(o => o.code === 'function.buyer' && o.effect === 'allow'));
    const ph = await page.request.get(`${UI}/api/v1/users/${created.id}/photo?v=${created.version}`);
    const phBody = await ph.body();
    check('fotografía privada servida idéntica (PNG, no-store)', ph.status() === 200 && ph.headers()['content-type'] === 'image/png' && /no-store/.test(ph.headers()['cache-control'] || '') && Buffer.compare(phBody, photo1) === 0, `${ph.status()} ${phBody.length}/${photo1.length}`);

    // ── Login del nuevo usuario (otro navegador)
    const loginAs = async (email, pw) => {
      const probe = await browser.newContext(); const pp = await probe.newPage();
      await pp.goto(UI + '/');
      const lr = pp.waitForResponse(r => /\/api\/v1\/auth\/login$/.test(r.url()), { timeout: 20000 });
      await pp.locator('input[type=email]').fill(email); await pp.locator('input[type=password]').fill(pw); await pp.locator('button[type=submit]').click();
      const lres = await lr; const lj = await lres.json().catch(() => ({}));
      const inside = lres.status() === 200 ? await pp.locator('nav button').first().waitFor({ timeout: 20000 }).then(() => true, () => false) : false;
      await probe.close();
      return { status: lres.status(), code: lj?.error?.code, inside };
    };
    const l1 = await loginAs(NEW.email, NEW.pass);
    check('login con la contraseña definitiva: entra de inmediato (200), sin pedir cambio', l1.status === 200 && l1.inside, JSON.stringify(l1));

    // ── Matriz: fotografía del nuevo usuario
    await page.getByRole('button', { name: 'Ver matriz' }).click();
    const row = page.getByRole('row').filter({ hasText: NEW.email });
    await row.waitFor({ timeout: 20000 });
    await row.scrollIntoViewIfNeeded();
    const img = row.locator('img'); await img.waitFor();
    await page.waitForFunction(el => el.complete && el.naturalWidth > 0, await img.elementHandle(), { timeout: 10000 }).catch(() => {});
    check('matriz: fotografía cargada en el renglón del nuevo usuario', await img.evaluate(el => el.complete && el.naturalWidth === 96));

    // ── Actualización (If-Match) del puesto
    await openForm();
    await selectUser(NEW.email);
    check('modo actualización con la fotografía registrada', await page.locator('[data-testid="user-photo"][data-source="stored"] img').count() === 1);
    await page.getByRole('button', { name: 'Guardar usuario' }).click();
    check('sin cambios: aviso informativo, sin POST', (await waitMsg('info')).includes('No hay cambios') && writes.length === 1);
    await f.getByLabel('Puesto de trabajo').fill('Comprador senior de prueba UI');
    const stUp = await saveNow();
    const upText = await waitMsg('ok');
    check('el mensaje de éxito lista el campo guardado (puesto)', /: puesto\./.test(upText), upText);
    const upReq = writes[writes.length - 1];
    const after = await userBy(NEW.email);
    check('actualización guardada (200) con If-Match de la versión vista', stUp === 200 && upReq.headers['if-match'] === `"${created.version}"` && after.position === 'Comprador senior de prueba UI' && after.version > created.version,
      `${stUp} ${upReq.headers['if-match']} ${upText}`);
    const nameOn = await f.getByLabel('Nombre completo').isEnabled(); const posNow = await f.getByLabel('Puesto de trabajo').inputValue();
    check('tras actualizar el formulario sigue en modo actualización y sin bloqueo', nameOn && posNow === 'Comprador senior de prueba UI', `habilitado=${nameOn} puesto=${posNow}`);

    // ── Cambio a contraseña TEMPORAL: al entrar pide elegir una nueva; la definitiva anterior deja de servir
    await page.waitForLoadState('networkidle').catch(() => {});
    await f.getByLabel('Temporal: deberá cambiarla al iniciar sesión (vence en 72 h)').check();
    await f.getByLabel('Contraseña', { exact: true }).fill(NEW.temp);
    const stTmp = await saveNow();
    const tmpText = await waitMsg('ok');
    const sentTmp = JSON.parse(writes[writes.length - 1].body.toString('latin1').split('name="payload"')[1].split('\r\n\r\n')[1].split('\r\n--')[0]);
    check('actualización a temporal (200): payload «temporary» y mensaje con vencimiento', stTmp === 200 && sentTmp.password_mode === 'temporary' && /: contraseña\./.test(tmpText) && /Contraseña temporal registrada/.test(tmpText), tmpText);
    const l2 = await loginAs(NEW.email, NEW.temp); const l3 = await loginAs(NEW.email, NEW.pass);
    check('con la temporal, el login pide cambiarla (409 PASSWORD_CHANGE_REQUIRED) y la definitiva anterior ya no entra (401)', l2.status === 409 && l2.code === 'PASSWORD_CHANGE_REQUIRED' && l3.status === 401, JSON.stringify([l2, l3]));

    // ── Fotografía propia → barra lateral; luego retirarla
    await selectUser('qa.admin.a@supplyflow.invalid');
    const photo2 = await pngOf('#16a34a', 64);
    await f.getByLabel('Fotografía del personal').setInputFiles({ name: 'yo.png', mimeType: 'image/png', buffer: photo2 });
    const stSelf = await saveNow();
    await waitMsg('ok');
    const badgeImg = page.getByTestId('session-user-photo'); await badgeImg.waitFor({ timeout: 20000 });
    await page.waitForFunction(el => el.complete && el.naturalWidth > 0, await badgeImg.elementHandle(), { timeout: 10000 }).catch(() => {});
    check('fotografía propia guardada y visible en la barra lateral', stSelf === 200 && await badgeImg.evaluate(el => el.naturalWidth === 64));
    await shot(page, 'foto-propia');
    await selectUser('qa.admin.a@supplyflow.invalid');
    await page.getByRole('button', { name: 'Eliminar fotografía' }).click();
    check('aviso de retiro de la fotografía', await page.getByTestId('photo-remove-note').isVisible());
    const stRm = await saveNow();
    await waitMsg('ok');
    await page.getByTestId('session-user-photo').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    check('fotografía retirada: la barra lateral vuelve a iniciales', stRm === 200 && await page.getByTestId('session-user-photo').count() === 0 && (await userBy('qa.admin.a@supplyflow.invalid')).photo === false);

    // ── Baja lógica del usuario sintético: Inactivo y sin acceso
    await selectUser(NEW.email);
    await f.getByLabel('Estatus').selectOption('inactive');
    await f.getByLabel('Permitir acceso al sistema').uncheck();
    const stOff = await saveNow();
    await waitMsg('ok');
    const off = await userBy(NEW.email);
    check('usuario sintético inactivo y sin acceso', stOff === 200 && off.status === 'inactive' && !off.access_enabled, JSON.stringify({ s: off.status, a: off.access_enabled }));

    // ── Bitácora: eventos users.create / users.update del nuevo usuario sin secretos
    const ev = await api('/api/v1/audit-events?page=1&page_size=50&module=users');
    const evs = (ev.items || []).filter(e => /^users\.(create|update)$/.test(e.action) && e.subject_user_name === NEW.name);
    const raw = JSON.stringify(evs);
    check('bitácora: alta y cambios registrados con motivo automático (guardado directo)', evs.length === 4 && evs.some(e => e.action === 'users.create') && raw.includes('Alta desde la ficha de Usuarios y roles (guardado directo, sin motivo escrito).') && raw.includes('Comprador senior de prueba UI'), `n=${evs.length}`);
    check('bitácora sin contraseñas ni hashes', !raw.includes(NEW.temp) && !raw.includes(NEW.pass) && !raw.includes(PASSWORD) && !/argon2/i.test(raw));

    check('solo escrituras permitidas (POST /api/v1/users[/id])', blocked.length === 0, blocked.join(', '));
    check('sin errores JavaScript', jsErrors.length === 0, jsErrors.join(' | '));
  } catch (e) {
    check('ejecución sin excepciones', false, String(e && e.stack || e).slice(0, 600));
    await shot(page, 'fallo');
  } finally {
    await browser.close();
  }
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${!ok && d ? ` — ${d}` : ''}`);
  const passed = results.filter(r => r[1]).length;
  console.log(`\nUsuarios y roles UI escritura: ${passed}/${results.length} ${passed === results.length ? 'PASS' : 'FAIL'}`);
  process.exit(passed === results.length ? 0 : 1);
})();
