// Usuarios y roles · E2E de ESCRITURA de roles (Chromium) contra Vite + API + MariaDB SINTÉTICAS (10 dic 2026): crear, editar y
// eliminar un rol con el formulario y el diálogo reales (motivo y contraseña del administrador; al eliminar, nombre exacto).
// Rol sintético «RW UI <marca> Logística». Comprueba: confirmación antes de enviar, contraseña incorrecta (403) sin perder el panel y
// con la misma Idempotency-Key al reintentar, alta (201) con formulario limpio y bloqueado, catálogo con la configuración
// registrada, edición precargada desde MariaDB con If-Match, conflicto de versión (412) por un cambio en otra sesión, eliminación
// rechazada por el SERVIDOR cuando el rol se asignó a un usuario después de abrir la pantalla (409), eliminación final (200) y
// bitácora. Desde la página solo se permiten POST /api/v1/roles[/{code}] y DELETE /api/v1/roles/{code}; cualquier otra
// escritura del navegador se aborta. Al terminar no queda el rol (y el usuario sintético queda eliminado lógicamente).
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/role_write_ui_e2e.cjs
const { chromium } = require('playwright');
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
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const STAMP = Date.now().toString(36);
const NAME = `RW UI ${STAMP} Logística`;
const CODE = `rw_ui_${STAMP}_logistica`;
const REASON = 'Rol sintético para la prueba de la pantalla de roles.';
const PERMS = Object.fromEntries(['customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare', 'purchase_order.review', 'purchase_order.authorize'].map(k => [k, false]));

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const sent = []; const blocked = [];
  await context.route('**/api/**', route => {
    const r = route.request(); const path = new URL(r.url()).pathname;
    if (r.method() === 'GET' || /\/api\/v1\/auth\/(login|logout)$/.test(path)) return route.continue();
    if ((r.method() === 'POST' && /^\/api\/v1\/roles(\/[A-Za-z0-9_.-]+)?$/.test(path)) || (r.method() === 'DELETE' && /^\/api\/v1\/roles\/[A-Za-z0-9_.-]+$/.test(path))) {
      sent.push({ method: r.method(), path, headers: r.headers(), body: r.postDataJSON() }); return route.continue();
    }
    blocked.push(`${r.method()} ${path}`); return route.abort('blockedbyclient');
  });
  await stubBell(context); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
  const json = async r => r.json().catch(() => ({}));
  const csrf = async () => (await json(await page.request.get(UI + '/api/v1/auth/csrf'))).csrf_token;
  const apiRoles = async () => Object.fromEntries((((await json(await page.request.get(UI + '/api/v1/roles'))).items) || []).map(r => [r.code, r]));
  const card = code => page.locator(`[data-testid="role-card"][data-code="${code}"]`);
  const msg = page.getByTestId('role-save-msg');
  const confirm = page.getByTestId('role-confirm');
  const val = async label => page.getByLabel(label).inputValue();
  const isRoleWrite = r => ['POST', 'DELETE'].includes(r.request().method()) && /\/api\/v1\/roles(\/[^/?]+)?$/.test(new URL(r.url()).pathname);
  const confirmSave = async password => {
    await confirm.getByLabel('Motivo del cambio de rol').fill(REASON);
    await confirm.getByLabel('Tu contraseña para confirmar el rol').fill(password);
    const resp = page.waitForResponse(isRoleWrite, { timeout: 20000 });
    await confirm.getByRole('button', { name: 'Confirmar y guardar rol' }).click();
    return (await resp).status();
  };
  const openRoles = async () => {
    await page.locator('nav button').filter({ hasText: /Usuarios y roles$/ }).click();
    await page.getByRole('button', { name: /Roles y permisos/ }).first().click();
    await card('master_admin').waitFor({ timeout: 20000 });
  };
  let userId = null;

  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    await openRoles();
    const before = Object.keys(await apiRoles()).length;
    check('aviso: roles habilitados y sin aviso de permisos faltantes', /crear, editar y eliminar roles/.test(await page.getByTestId('users-lock').innerText()) && await page.getByTestId('role-write-status').count() === 0);

    // --- ALTA
    await page.getByLabel('Nombre del rol').fill(NAME);
    await page.getByLabel('Descripción').fill('Rol sintético de logística (QA).');
    await page.getByLabel('Puede crear, editar, seleccionar, continuar y eliminar registros').check();
    await page.getByLabel('Clientes', { exact: true }).check();
    await page.getByLabel('Reportes', { exact: true }).check();
    await page.getByRole('button', { name: /Guardar rol/ }).click();
    const ct = await confirm.innerText();
    check('Guardar rol abre la confirmación (código derivado y 4 secciones) sin enviar nada', ct.includes(`código ${CODE}`) && ct.includes('4 sección(es)') && sent.length === 0, ct);
    const s403 = await confirmSave('contraseña-incorrecta-QA');
    await msg.filter({ hasText: 'Tu contraseña no es correcta' }).waitFor({ timeout: 10000 }).catch(() => {});
    const m403 = await msg.innerText(); const pw403 = await confirm.getByLabel('Tu contraseña para confirmar el rol').inputValue(); const r403 = await apiRoles();
    check('contraseña incorrecta → 403: aviso, el panel sigue y la contraseña se borra', s403 === 403 && m403.includes('Tu contraseña no es correcta') && await confirm.isVisible()
      && pw403 === '' && !(CODE in r403), `${s403} ${m403} pw=${pw403.length} ${CODE in r403}`);
    const s201 = await confirmSave(PASSWORD);
    await card(CODE).waitFor({ timeout: 20000 });
    const created = (await apiRoles())[CODE];
    check('alta guardada (201): aviso con el código y el rol en el catálogo', s201 === 201 && (await msg.innerText()).includes(`registrado en MariaDB con el código ${CODE}`) && !!created, await msg.innerText());
    check('reintento tras el 403 con la MISMA Idempotency-Key; cuerpo sin campos extra', sent.length === 2 && sent[0].headers['idempotency-key'] === sent[1].headers['idempotency-key']
      && !sent[0].headers['if-match'] && Object.keys(sent[1].body).sort().join() === 'actor_password,can_edit,can_manage_users,description,name,reason,sections', JSON.stringify(sent.map(x => x.headers['idempotency-key'])));
    check('MariaDB: configuración registrada (4 secciones + edición)', created && created.configured && created.config.can_edit && !created.config.can_manage_users
      && Object.entries(created.config.sections).filter(([, v]) => v).map(([k]) => k).join() === 'inicioDashboard,clientes,reportes,ayudaInstructivo', JSON.stringify(created && created.config));
    check('tras el alta: formulario limpio y bloqueado; catálogo +1 con «4 registradas»', await page.getByTestId('role-mode').getAttribute('data-locked') === 'true' && await val('Nombre del rol') === ''
      && await page.getByRole('button', { name: /Guardar rol/ }).isDisabled() && (await page.getByTestId('roles-badge').innerText()) === `${before + 1} roles`
      && (await card(CODE).innerText()).includes('4 registradas'));
    await shot(page, 'roles_1_alta');

    // --- EDICIÓN (precarga desde MariaDB, If-Match)
    await card(CODE).getByRole('button', { name: 'Editar' }).click();
    for (let i = 0; i < 25 && await val('Nombre del rol') !== NAME; i++) await page.waitForTimeout(200);
    check('editar: precarga la configuración registrada (no el acceso efectivo)', await val('Nombre del rol') === NAME && (await page.getByTestId('role-sections-source').innerText()).includes('configuración registrada')
      && await page.getByLabel('Clientes', { exact: true }).isChecked() && await page.getByLabel('Reportes', { exact: true }).isChecked() && !(await page.getByLabel('Proveedores', { exact: true }).isChecked())
      && await page.getByLabel('Puede crear, editar, seleccionar, continuar y eliminar registros').isChecked());
    await page.getByLabel('Descripción').fill('Rol sintético de logística, editado (QA).');
    await page.getByLabel('Reportes', { exact: true }).uncheck();
    await page.getByLabel('Factura', { exact: true }).check();
    await page.getByRole('button', { name: /Guardar rol/ }).click();
    check('confirmación de la edición con los campos cambiados', /descripción, 2 sección\(es\)/.test(await confirm.innerText()), await confirm.innerText());
    const s200 = await confirmSave(PASSWORD);
    for (let i = 0; i < 25 && !(await page.getByLabel('Factura', { exact: true }).isChecked() && (await card(CODE).innerText()).includes('editado')); i++) await page.waitForTimeout(200);
    const edited = (await apiRoles())[CODE];
    const upd = sent[sent.length - 1];
    check('edición guardada (200) con If-Match de la versión anterior', s200 === 200 && upd.path === `/api/v1/roles/${CODE}` && upd.headers['if-match'] === `"${created.version}"`
      && (await msg.innerText()).includes('actualizado en MariaDB') && edited.version !== created.version, `${s200} ${upd.headers['if-match']}`);
    check('MariaDB: Factura sí, Reportes no; la pantalla sigue en edición con lo guardado', edited.config.sections.factura && !edited.config.sections.reportes && edited.description === 'Rol sintético de logística, editado (QA).'
      && /Modo edición/.test(await page.getByTestId('role-mode').innerText()) && await page.getByLabel('Factura', { exact: true }).isChecked());

    // --- CONFLICTO DE VERSIÓN: otro administrador cambia el rol (API) mientras la pantalla lo tiene abierto
    const body = { name: NAME, description: 'Cambio desde otra sesión (QA).', can_edit: true, can_manage_users: false, sections: { ...edited.config.sections }, reason: REASON, actor_password: PASSWORD };
    const other = await page.request.post(`${UI}/api/v1/roles/${CODE}`, { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'If-Match': `"${edited.version}"` }, data: body });
    await page.getByLabel('Proveedores', { exact: true }).check();
    await page.getByRole('button', { name: /Guardar rol/ }).click();
    const s412 = await confirmSave(PASSWORD);
    for (let i = 0; i < 25 && await page.getByLabel('Descripción').inputValue() !== 'Cambio desde otra sesión (QA).'; i++) await page.waitForTimeout(200);
    check('cambio en otra sesión → 412: aviso y el formulario recarga lo vigente', other.status() === 200 && s412 === 412 && (await msg.innerText()).includes('El rol cambió')
      && await page.getByLabel('Descripción').inputValue() === 'Cambio desde otra sesión (QA).' && !(await page.getByLabel('Proveedores', { exact: true }).isChecked()));

    // --- ELIMINAR: el servidor rechaza un rol asignado después de abrir la pantalla
    const p = { name: `RW UI Usuario ${STAMP}`, email: `qa.rw.ui.${STAMP}@supplyflow.invalid`, position: 'Analista sintético', phone: '', role: CODE, status: 'active', access: false, password: '',
      functions: { buyer: false, preparer: false, authorizer: false }, perms: PERMS, remove_photo: false, actor_password: PASSWORD, reason: 'Alta sintética para la prueba de roles.', distinct_person: false };
    const cu = await page.request.post(UI + '/api/v1/users', { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID() }, multipart: { payload: JSON.stringify(p) } });
    const cuBody = await json(cu); userId = cuBody.id;
    const dlg = page.getByTestId('role-delete');
    await card(CODE).getByRole('button', { name: 'Eliminar' }).click();
    check('diálogo de eliminación: nombre, motivo y contraseña; botón deshabilitado con otro nombre', cu.status() === 201 && await dlg.getByLabel('Motivo de la eliminación del rol').isVisible()
      && await dlg.getByLabel('Tu contraseña para eliminar el rol').isVisible() && await (async () => { await dlg.getByLabel('Nombre a confirmar').fill('Otro nombre'); return dlg.getByRole('button', { name: 'Sí, eliminar' }).isDisabled(); })());
    const fillDel = async () => {
      await dlg.getByLabel('Nombre a confirmar').fill(NAME);
      await dlg.getByLabel('Motivo de la eliminación del rol').fill('Retiro del rol sintético de la prueba de pantalla.');
      await dlg.getByLabel('Tu contraseña para eliminar el rol').fill(PASSWORD);
      const resp = page.waitForResponse(isRoleWrite, { timeout: 20000 });
      await dlg.getByRole('button', { name: 'Sí, eliminar' }).click();
      return (await resp).status();
    };
    const s409 = await fillDel();
    for (let i = 0; i < 10 && !/en uso por 1 usuario/.test(await dlg.innerText()); i++) await page.waitForTimeout(200); // inmediato: lo informa el 409, sin esperar la recarga
    const d409 = await dlg.innerText(); const b409 = await dlg.getByRole('button', { name: 'Sí, eliminar' }).count();
    check('rol asignado mientras tanto → el SERVIDOR responde 409 y el diálogo se actualiza (en uso, sin aviso repetido)', s409 === 409 && /en uso por 1 usuario/i.test(d409) && b409 === 0
      && d409.split('Rol en uso por').length === 2, `${s409} botones=${b409} ${d409}`);
    await shot(page, 'roles_2_en_uso');
    await dlg.getByRole('button', { name: 'Entendido' }).click();
    const u = cuBody;
    const del = await page.request.post(`${UI}/api/v1/users/${u.id}/status`, { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'If-Match': `"${u.version}"` },
      data: { action: 'delete', reason: 'Retiro del usuario sintético de la prueba de roles.', actor_password: PASSWORD, confirm_email: p.email } });
    userId = del.status() === 200 ? null : userId;
    await page.reload(); await page.locator('nav button').first().waitFor({ timeout: 20000 }); await openRoles();
    await card(CODE).getByRole('button', { name: 'Eliminar' }).click();
    const s200d = await fillDel();
    await card(CODE).waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    check('ELIMINAR sin usuarios (200): se cierra el diálogo, aviso y el rol sale del catálogo', del.status() === 200 && s200d === 200 && await dlg.count() === 0 && (await page.getByTestId('catalog-msg').innerText()).includes('eliminado de MariaDB')
      && await card(CODE).count() === 0 && (await page.getByTestId('roles-badge').innerText()) === `${before} roles` && !(CODE in await apiRoles()));
    await shot(page, 'roles_3_eliminado');

    // --- bitácora
    const ev = await json(await page.request.get(UI + '/api/v1/audit-events?page=1&page_size=50&module=roles'));
    const mine = (ev.items || []).filter(e => JSON.stringify(e.changes).includes(`"${CODE}"`)).map(e => e.action).sort();
    check('bitácora: alta, 2 ediciones y eliminación del rol, sin contraseñas', mine.join() === 'roles.create,roles.delete,roles.update,roles.update' && !JSON.stringify(ev).includes(PASSWORD), mine.join());
    await page.getByRole('button', { name: /Bitácora/ }).first().click();
    await page.getByText('Eliminación de rol').first().waitFor({ timeout: 20000 }).catch(() => {});
    check('la pestaña Bitácora muestra «Eliminación de rol» y «Alta de rol»', await page.getByText('Eliminación de rol').count() >= 1 && await page.getByText('Alta de rol').count() >= 1);
    check('solo se enviaron escrituras de roles; sin errores de JavaScript', blocked.length === 0 && sent.every(x => /\/api\/v1\/roles/.test(x.path)) && jsErrors.length === 0, `${blocked} ${jsErrors}`);
  } catch (e) {
    check('ejecución sin excepciones', false, String(e && e.stack || e).slice(0, 700));
    await shot(page, 'fallo');
  } finally {
    try { // cierre: sin rol ni usuario sintético
      const r = (await apiRoles())[CODE];
      if (userId) {
        let all = [];
        for (let n = 1; n <= 100; n++) { const p = await json(await page.request.get(UI + `/api/v1/users?page=${n}`)); all = all.concat(p.items || []); if (!(p.items || []).length || all.length >= (p.total || 0)) break; }
        const x = all.find(y => y.id === userId);
        if (x) await page.request.post(`${UI}/api/v1/users/${x.id}/status`, { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'If-Match': `"${x.version}"` }, data: { action: 'delete', reason: 'Cierre de la prueba sintética de roles.', actor_password: PASSWORD, confirm_email: x.email } });
      }
      const r2 = (await apiRoles())[CODE];
      if (r2 && r2.users === 0) await page.request.delete(`${UI}/api/v1/roles/${CODE}`, { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'If-Match': `"${r2.version}"` }, data: { reason: 'Cierre de la prueba sintética de roles.', actor_password: PASSWORD, confirm_name: r2.name } });
      void r;
    } catch { /* el cierre no cambia el resultado */ }
    await browser.close();
  }
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${!ok && d ? ` — ${d}` : ''}`);
  const passed = results.filter(r => r[1]).length;
  console.log(`\nUsuarios y roles UI (guardar, editar y eliminar roles): ${passed}/${results.length} ${passed === results.length ? 'PASS' : 'FAIL'}`);
  process.exit(passed === results.length ? 0 : 1);
})();
