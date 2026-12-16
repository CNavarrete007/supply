// Usuarios y roles · E2E (Chromium) de los roles del sistema original PREDETERMINADOS y «Administrador» = Master Admin (14 dic 2026,
// autorizado por el usuario: «que por default ya vayan marcadas las casillas para cada rol… elimina del catálogo de roles "Master
// Admin"»), contra Vite + API + MariaDB SINTÉTICAS. Siembra los 4 roles importados (legacy_role_*, legacy_id 'qa-legacy-*', sin
// configuración registrada) con tests/tools/legacy_roles_seed.py (se niega si hay roles importados reales) y comprueba:
//  - tarjeta 3: el catálogo ya no muestra Master Admin aparte; Administrador (19 · Edición · Acceso total, con los usuarios de Master
//    Admin sumados), Compras (17 · Edición · Predeterminada), Operaciones (11 · Edición · Predeterminada), Consulta (17 · Solo consulta);
//  - «Editar» precarga exactamente las casillas de las capturas del sistema original; Administrador con todo marcado y bloqueado;
//    «Guardar rol» sin cambios no envía nada (la predeterminada ya se aplica);
//  - tarjeta 1: el selector «Rol de acceso» ofrece Administrador, Compras, Operaciones y Consulta, no «Master Admin»; la matriz y la
//    barra lateral muestran «Administrador» para la cuenta Master Admin;
//  - un usuario de Operaciones (creado por la API) ve solo sus secciones, sin el aviso de rol sin configuración.
// Desde la página no se envía ninguna escritura (se abortan). Al terminar, el usuario sintético se elimina lógicamente o se bloquea
// sin acceso y los roles sintéticos se quitan.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD='...' [SF_SHOTS=<dir>] node tests/frontend/role_defaults_ui_e2e.cjs
const { chromium } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');
const crypto = require('node:crypto');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1' || !process.env.SF_ROOT_SQL_CMD) {
  console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD.'); process.exit(2);
}
const seed = action => {
  try { return { code: 0, out: JSON.parse(execFileSync('python3', ['-I', path.join(__dirname, '..', 'tools', 'legacy_roles_seed.py'), action], { encoding: 'utf8' }).trim().split('\n').pop()) }; }
  catch (e) { let out = {}; try { out = JSON.parse(String(e.stdout || '').trim().split('\n').pop()); } catch { /* sin salida */ } return { code: e.status || 1, out }; }
};
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (target, name) => { if (SHOTS) await target.screenshot({ path: `${SHOTS}/${name}.png` }); };
const STAMP = Date.now().toString(36);
const REASON = 'Prueba sintética de los roles predeterminados (interfaz).';
const SECTIONS = ['Inicio y Dashboard', 'Flujo del Proceso', 'Clientes', 'Proveedores', 'Suministros de proveedores', 'Contratista', 'Solicitud / Requisición',
  'Gestión del Contratista', 'Cotizaciones y Comparativo', 'Órdenes de Compra', 'Recepción y Entrega', 'Factura', 'Servicios Operativos', 'Automatización con IA',
  'Matriz General', 'Reportes', 'Ayuda e Instructivo', 'Usuarios y roles', 'Configuración'];
const STAFF = SECTIONS.filter(s => !['Usuarios y roles', 'Configuración'].includes(s));
const OPER = ['Inicio y Dashboard', 'Flujo del Proceso', 'Clientes', 'Solicitud / Requisición', 'Gestión del Contratista', 'Recepción y Entrega', 'Factura',
  'Servicios Operativos', 'Matriz General', 'Reportes', 'Ayuda e Instructivo'];
// Capturas del sistema original (Administrador, Compras, Operaciones, Consulta).
const EXPECT = {
  legacy_role_admin: { name: 'Administrador', on: SECTIONS, edit: true, manage: true, pills: ['19 secciones', 'Edición', 'Acceso total'] },
  legacy_role_compras: { name: 'Compras', on: STAFF, edit: true, manage: false, pills: ['17 secciones', 'Edición', 'Predeterminada'] },
  legacy_role_operaciones: { name: 'Operaciones', on: OPER, edit: true, manage: false, pills: ['11 secciones', 'Edición', 'Predeterminada'] },
  legacy_role_consulta: { name: 'Consulta', on: STAFF, edit: false, manage: false, pills: ['17 secciones', 'Solo consulta', 'Predeterminada'] },
};
const OPER_EMAIL = `qa.defui.${STAMP}.operaciones@supplyflow.invalid`;
const OPER_PW = 'ui' + crypto.randomBytes(4).toString('hex');

(async () => {
  let seeded = false; let browser; let userId = null; let adminReq = null;
  try {
    const st = seed('status');
    if (st.code === 2) { console.log('BLOCKED: ' + JSON.stringify(st.out)); process.exit(2); }
    const sd = seed('seed'); seeded = sd.code === 0;
    check('roles importados sintéticos sembrados sin configuración registrada', seeded && Object.keys(sd.out.roles || {}).length === 4, JSON.stringify(sd.out));

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: SHOTS ? 1900 : 1100 }, deviceScaleFactor: SHOTS ? 2 : 1 });
    const page = await context.newPage();
    const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
    const blocked = [];
    await context.route('**/api/**', route => {
      const r = route.request(); const p = new URL(r.url()).pathname;
      if (r.method() === 'GET' || /\/api\/v1\/auth\/(login|logout)$/.test(p)) return route.continue();
      blocked.push(`${r.method()} ${p}`); return route.abort('blockedbyclient');
    });
    await stubBell(context); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
    const card = code => page.locator(`[data-testid="role-card"][data-code="${code}"]`);
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    adminReq = page.request;
    const sideText = await page.locator('aside, nav').first().innerText().catch(() => '');
    check('barra lateral: la cuenta Master Admin se muestra como «Administrador»', /Administrador/.test(sideText) && !/Master Admin/.test(sideText), sideText.slice(-200));

    // --- tarjeta 3: catálogo
    await page.locator('nav button').filter({ hasText: /Usuarios y roles$/ }).click();
    await page.getByRole('button', { name: /Roles y permisos/ }).first().click();
    await card('legacy_role_admin').waitFor({ timeout: 20000 });
    const codes = await page.locator('[data-testid="role-card"]').evaluateAll(els => els.map(e => e.dataset.code));
    check('catálogo sin «Master Admin» aparte (integrado a Administrador)', !codes.includes('master_admin') && codes.includes('legacy_role_admin'), codes.join(','));
    check('el contador del catálogo coincide con las tarjetas visibles', (await page.getByTestId('roles-badge').innerText()).startsWith(`${codes.length} `), await page.getByTestId('roles-badge').innerText());
    const apiRoles = Object.fromEntries((((await (await page.request.get(UI + '/api/v1/roles')).json()).items) || []).map(r => [r.code, r]));
    const adminUsers = (apiRoles.legacy_role_admin?.users || 0) + (apiRoles.master_admin?.users || 0);
    for (const [code, e] of Object.entries(EXPECT)) {
      const txt = (await card(code).innerText()).replace(/\s+/g, ' ');
      const pillsOk = e.pills.every(p => txt.includes(p));
      const usersOk = code !== 'legacy_role_admin' || txt.includes(`${adminUsers} usuario(s)`);
      check(`tarjeta ${e.name}: ${e.pills.join(' · ')}${code === 'legacy_role_admin' ? ` · ${adminUsers} usuario(s) (incluye Master Admin)` : ''}`, pillsOk && usersOk, txt);
    }
    await shot(page.getByTestId('role-catalog'), 'role-defaults-catalog');

    // --- «Editar»: casillas de las capturas
    const form = page.getByTestId('role-form');
    const box = label => form.getByLabel(label, { exact: true });
    for (const [code, e] of Object.entries(EXPECT)) {
      await card(code).getByRole('button', { name: 'Editar' }).click();
      await page.waitForFunction(n => document.querySelector('[data-testid="role-form"] input[aria-label="Nombre del rol"]')?.value === n, e.name, { timeout: 10000 });
      const on = []; const disabled = [];
      for (const s of SECTIONS) { if (await box(s).isChecked()) on.push(s); if (await box(s).getAttribute('aria-disabled') === 'true') disabled.push(s); }
      const edit = await box('Puede crear, editar, seleccionar, continuar y eliminar registros').isChecked();
      const manage = await box('Puede administrar usuarios y roles').isChecked();
      const same = on.length === e.on.length && e.on.every(s => on.includes(s));
      let lock = code === 'legacy_role_admin' ? disabled.length === 19 && await box('Puede administrar usuarios y roles').getAttribute('aria-disabled') === 'true' : disabled.length === 0;
      if (code === 'legacy_role_admin') { await box('Reportes').click({ force: true }); lock = lock && await box('Reportes').isChecked(); } // un clic no la desmarca
      const src = await page.getByTestId('role-sections-source').getAttribute('data-source');
      check(`«Editar» ${e.name}: ${e.on.length} secciones, edita=${e.edit}, administra=${e.manage} como en la captura${code === 'legacy_role_admin' ? ' (bloqueadas: acceso total)' : ''}`,
        same && edit === e.edit && manage === e.manage && lock && src === (code === 'legacy_role_admin' ? 'admin' : 'default'), `${on.length} ${edit} ${manage} ${disabled.length} ${src} ${e.on.filter(s => !on.includes(s))}`);
      await shot(form, `role-defaults-${code.slice(12)}`);
    }
    await card('legacy_role_compras').getByRole('button', { name: 'Editar' }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="role-form"] input[aria-label="Nombre del rol"]')?.value === 'Compras');
    await form.getByRole('button', { name: /Guardar rol/ }).click();
    const m = await page.getByTestId('role-save-msg').innerText();
    check('«Guardar rol» sin cambios en Compras: «No hay cambios que guardar» (la predeterminada ya se aplica) y sin envío', /No hay cambios que guardar/.test(m) && !(await page.getByTestId('role-confirm').count()), m);
    await card('legacy_role_admin').getByRole('button', { name: 'Editar' }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="role-form"] input[aria-label="Nombre del rol"]')?.value === 'Administrador');
    const note = await page.getByTestId('role-flags-note').innerText();
    check('nota de Administrador: mismo rol que Master Admin, casillas no editables', /Administrador y Master Admin son el mismo rol/.test(note), note);

    // --- tarjeta 1: selector de rol y matriz
    await page.locator('button[aria-pressed]').filter({ hasText: 'Alta y actualización' }).click();
    await page.getByLabel('Rol de acceso').waitFor({ timeout: 10000 });
    const opts = await page.getByLabel('Rol de acceso').locator('option').allInnerTexts();
    check('ficha: «Rol de acceso» ofrece Administrador, Compras, Operaciones y Consulta, sin «Master Admin»', ['Administrador', 'Compras', 'Operaciones', 'Consulta'].every(o => opts.includes(o))
      && !opts.some(o => /Master Admin/.test(o)), opts.join(' | '));

    await page.locator('button[aria-pressed]').filter({ hasText: 'Consulta y busca las cuentas' }).click();
    const row = page.locator('tr').filter({ hasText: 'qa.admin.a@supplyflow.invalid' }).first();
    await row.waitFor({ timeout: 10000 });
    const rowText = (await row.innerText()).replace(/\s+/g, ' ');
    check('matriz: la cuenta Master Admin aparece con el rol «Administrador»', /Administrador/.test(rowText) && !/Master Admin/.test(rowText), rowText.slice(0, 200));

    // --- usuario de Operaciones (alta por la API, fuera de la página)
    const csrf = (await (await adminReq.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const payload = { name: `Persona Operaciones UI ${STAMP}`, email: OPER_EMAIL, position: 'Analista sintético', phone: '+52 833 000 0000', role: 'legacy_role_operaciones', status: 'active',
      access: true, password: OPER_PW, functions: { buyer: false, preparer: false, authorizer: false },
      perms: Object.fromEntries(['customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare', 'purchase_order.review', 'purchase_order.authorize'].map(k => [k, false])),
      remove_photo: false, distinct_person: false };
    const cr = await adminReq.post(UI + '/api/v1/users', { headers: { 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID() }, multipart: { payload: JSON.stringify(payload) } });
    const cj = await cr.json().catch(() => ({})); userId = cj.id || null;
    check('alta del usuario sintético de Operaciones (API)', cr.status() === 201 && userId, `${cr.status()} ${JSON.stringify(cj).slice(0, 200)}`);
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
    const p2 = await ctx2.newPage(); p2.on('pageerror', e => jsErrors.push(String(e)));
    await p2.goto(UI + '/');
    await p2.locator('input[type=email]').fill(OPER_EMAIL);
    await p2.locator('input[type=password]').fill(OPER_PW);
    await p2.locator('button[type=submit]').click();
    await p2.locator('aside nav button').first().waitFor({ timeout: 20000 });
    const nav = (await p2.locator('aside nav button').allInnerTexts()).join(' | ').replace(/\s+/g, ' ');
    check('Operaciones: el menú muestra sus secciones (Recepción, Factura, Servicios, Matriz General)', ['Recepción', 'Factura', 'Servicios', 'Matriz General'].every(t => nav.includes(t)), nav);
    check('Operaciones: el menú no muestra Cotizaciones, Órdenes de Compra, Proveedores ni Usuarios y roles', !/Cotizaciones|Órdenes de Compra|Proveedores|Usuarios y roles/.test(nav), nav);
    check('Operaciones: sin el aviso de rol sin configurar (la predeterminada ya aplica)', (await p2.getByTestId('role-unconfigured').count()) === 0);
    await shot(p2, 'role-defaults-operaciones-menu');
    await ctx2.close();

    check('la página no envió escrituras (solo lectura y sesión)', blocked.length === 0, blocked.join(', '));
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | '));
  } catch (e) {
    check('ejecución sin excepciones', false, e.stack || String(e));
  } finally {
    try {
      if (userId && adminReq) {
        const list = async () => { const items = []; for (let p = 1; p < 50; p++) { const r = await (await adminReq.get(`${UI}/api/v1/users?page=${p}`)).json(); items.push(...(r.items || [])); if (!r.items?.length || p * 50 >= r.total) break; } return items; };
        const u = (await list()).find(x => x.id === userId);
        if (u) {
          const csrf = (await (await adminReq.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
          let r = await adminReq.post(`${UI}/api/v1/users/${u.id}/status`, { headers: { 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID(), 'If-Match': `"${u.version}"`, 'Content-Type': 'application/json' },
            data: { action: 'delete', reason: REASON, actor_password: PASSWORD, confirm_email: OPER_EMAIL } });
          if (r.status() !== 200) { // con historial (inició sesión): bloqueado, sin acceso y con el rol Comprador
            const body = { name: u.name, email: OPER_EMAIL, position: 'Analista sintético', phone: '+52 833 000 0000', role: 'buyer', status: 'blocked', access: false, password: '',
              functions: { buyer: false, preparer: false, authorizer: false }, perms: {}, remove_photo: false, distinct_person: false };
            body.perms = Object.fromEntries(['customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare', 'purchase_order.review', 'purchase_order.authorize'].map(k => [k, false]));
            r = await adminReq.post(`${UI}/api/v1/users/${u.id}`, { headers: { 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID(), 'If-Match': `"${u.version}"` }, multipart: { payload: JSON.stringify(body) } });
          }
          check('limpieza del usuario sintético de Operaciones', r.status() === 200, `${r.status()}`);
        }
      }
    } catch (e) { check('limpieza del usuario', false, String(e)); }
    if (seeded) { const c = seed('clean'); check('limpieza de los roles importados sintéticos', c.code === 0, JSON.stringify(c.out)); }
    if (browser) await browser.close();
  }
  const fails = results.filter(r => !r[1]);
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${ok ? '' : ` :: ${d}`}`);
  console.log(`Roles predeterminados (UI): ${results.length - fails.length}/${results.length} PASS`);
  process.exit(fails.length ? 1 : 0);
})();
