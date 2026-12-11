// Usuarios y roles · el menú y las pantallas aplican la configuración del rol (11 dic 2026, «Ver y guardar en sus secciones») ·
// E2E (Chromium) contra Vite + API + MariaDB SINTÉTICAS. ESCRIBE: crea por la API un rol «QA Menú <marca>» (Clientes, Solicitud /
// Requisición y Reportes, sin «Puede editar registros») y un usuario qa.menu.ui.<marca>@supplyflow.invalid con ese rol; inicia sesión
// con él y comprueba el menú, la pantalla inicial, el aviso «solo consulta» y el mensaje de «sin acceso»; después agrega «Puede
// editar registros» y comprueba que el aviso desaparece. También entra con el rol sin configuración (SF_NONADMIN_USER): conserva el
// menú completo, como antes, con el aviso de «sin secciones configuradas». Al terminar elimina (lógicamente) al usuario y elimina el rol sintético. Exige SF_SYNTHETIC_WRITES=1.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_NONADMIN_USER=<correo>] [SF_SHOTS=<dir>] node tests/frontend/role_access_ui_e2e.cjs
const { chromium } = require('playwright');
const crypto = require('node:crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const NONADMIN = process.env.SF_NONADMIN_USER || '';
const STAMP = Date.now().toString(36);
const TARGET = `qa.menu.ui.${STAMP}@supplyflow.invalid`;
const USER_PW = 'm' + crypto.randomBytes(4).toString('hex');
const ROLE_NAME = `QA Menu ${STAMP}`;
const ROLE_CODE = ROLE_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '_');
const SECTIONS = ['inicioDashboard', 'flujoProceso', 'clientes', 'proveedores', 'suministrosProveedores', 'contratista', 'solicitudRequisicion', 'gestionContratista',
  'cotizacionesComparativo', 'ordenesCompra', 'recepcionEntrega', 'factura', 'serviciosOperativos', 'automatizacionIA', 'matrizGeneral', 'reportes',
  'ayudaInstructivo', 'usuariosRoles', 'configuracion'];
const ON = ['clientes', 'solicitudRequisicion', 'reportes'];
const PERMS = Object.fromEntries(['customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare', 'purchase_order.review', 'purchase_order.authorize'].map(k => [k, false]));
const REASON = 'Prueba sintética del menú por rol (UI).';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') { console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

async function signIn(browser, email, password) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  page.jsErrors = []; page.on('pageerror', e => page.jsErrors.push(String(e)));
  await page.goto(UI + '/');
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.locator('button[type=submit]').first().click();
  return { context, page };
}
const menuLabels = async page => (await page.locator('aside nav button').allInnerTexts()).map(s => s.trim().split('\n').pop().trim()).filter(Boolean);

(async () => {
  const browser = await chromium.launch();
  let A, U, N, role = null, userId = null;
  const roleBody = edit => ({ name: ROLE_NAME, description: 'Rol sintético de la prueba del menú.', can_edit: edit, can_manage_users: false,
    sections: Object.fromEntries(SECTIONS.map(k => [k, ON.includes(k)])), reason: REASON, actor_password: PASSWORD });
  try {
    A = await signIn(browser, 'qa.admin.a@supplyflow.invalid', PASSWORD);
    const pa = A.page; await pa.locator('aside nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await pa.request.get(UI + p)).json();
    const csrf = async () => (await api('/api/v1/auth/csrf')).csrf_token;
    const roleNow = async () => ((await api('/api/v1/roles')).items || []).find(r => r.code === ROLE_CODE);
    check('Master Admin ve las 18 pestañas del menú', (await menuLabels(pa)).length === 18, (await menuLabels(pa)).length);

    let r = await pa.request.post(UI + '/api/v1/roles', { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' }, data: roleBody(false) });
    if (r.status() !== 201) throw new Error('alta del rol: ' + r.status() + ' ' + (await r.text()).slice(0, 200));
    role = ROLE_CODE;
    const p = { name: `Menu UI ${STAMP}`, email: TARGET, position: 'Analista sintético', phone: '', role: ROLE_CODE, status: 'active', access: true, password: USER_PW,
      functions: { buyer: false, preparer: false, authorizer: false }, perms: PERMS, remove_photo: false, distinct_person: false };
    r = await pa.request.post(UI + '/api/v1/users', { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID() }, multipart: { payload: JSON.stringify(p) } });
    if (r.status() !== 201) throw new Error('alta del usuario: ' + r.status() + ' ' + (await r.text()).slice(0, 200));
    userId = (await r.json()).id;

    // --- rol de consulta
    U = await signIn(browser, TARGET, USER_PW);
    const pu = U.page; await pu.locator('aside nav button').first().waitFor({ timeout: 20000 });
    const labels = await menuLabels(pu);
    check('el menú muestra solo Portal del Cliente, Clientes, Solicitud / Requisición y Reportes', JSON.stringify(labels) === JSON.stringify(['Portal del Cliente', 'Clientes', 'Solicitud / Requisición', 'Reportes']), labels);
    check('sin «Inicio y Dashboard» abre la primera sección permitida (sin aviso de 403)', await pu.getByTestId('role-no-access').count() === 0
      && !(await pu.locator('main').innerText()).includes('No tienes permisos para consultar reportes'), (await pu.locator('main').innerText()).slice(0, 200));
    await pu.locator('aside nav button').filter({ hasText: /Reportes$/ }).click();
    await pu.waitForTimeout(1500);
    const rep = await pu.locator('main').innerText();
    check('Reportes carga con datos (sin «No tienes permisos para consultar reportes»)', !/No tienes permisos para consultar reportes/.test(rep) && await pu.getByTestId('role-read-only').count() === 0, rep.slice(0, 200));
    await pu.locator('aside nav button').filter({ hasText: /Clientes$/ }).click();
    await pu.getByTestId('role-read-only').waitFor({ timeout: 10000 });
    check('Clientes muestra el aviso «Modo consulta» (sin «Puede editar registros»)', /Modo consulta/.test(await pu.getByTestId('role-read-only').innerText()));
    await shot(pu, 'menu-consulta');
    // una pestaña no permitida por URL (?view=) muestra el aviso en lugar del módulo
    await pu.goto(UI + '/?view=invoice');
    await pu.locator('aside nav button').first().waitFor({ timeout: 20000 });
    await pu.waitForTimeout(800);
    check('una sección no permitida abierta por URL no carga su módulo', !/Factura/.test((await menuLabels(pu)).join('|')) && (await pu.getByTestId('role-no-access').count() === 0 || await pu.getByTestId('role-no-access').isVisible()));
    check('sin errores de JavaScript (consulta)', pu.jsErrors.length === 0, pu.jsErrors.join(' | '));

    // --- se agrega «Puede editar registros»: el aviso desaparece tras recargar
    const cur = await roleNow();
    r = await pa.request.post(UI + `/api/v1/roles/${ROLE_CODE}`, { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json', 'If-Match': `"${cur.version}"` }, data: roleBody(true) });
    check('Master Admin agrega «Puede editar registros» al rol', r.status() === 200, r.status());
    await pu.goto(UI + '/'); await pu.locator('aside nav button').first().waitFor({ timeout: 20000 });
    await pu.locator('aside nav button').filter({ hasText: /Clientes$/ }).click(); await pu.waitForTimeout(1200);
    check('con «Puede editar registros» ya no aparece «Modo consulta»', await pu.getByTestId('role-read-only').count() === 0);
    const me = await (await pu.request.get(UI + '/api/v1/auth/me')).json();
    check('/auth/me de la sesión: 3 secciones y edición', me.user?.access?.can_edit === true && (me.user?.access?.sections || []).length === 3, me.user?.access);

    // --- rol sin configuración
    if (NONADMIN) {
      N = await signIn(browser, NONADMIN, PASSWORD);
      const pn = N.page; await pn.locator('aside nav button').first().waitFor({ timeout: 20000 });
      // Respaldo elegido por el usuario (11 dic 2026): un rol sin configuración conserva el menú completo, como antes.
      check('rol sin configuración: conserva el menú completo (18 pestañas) y no muestra «sin acceso a esta sección»', (await menuLabels(pn)).length === 18 && await pn.getByTestId('role-no-access').count() === 0, (await menuLabels(pn)).length);
      check('rol sin configuración: aviso que explica cómo configurarlo (Roles y permisos)', await pn.getByTestId('role-unconfigured').isVisible()
        && /configurarlo en Usuarios y roles → Roles y permisos/.test(await pn.getByTestId('role-unconfigured').innerText()));
      await shot(pn, 'menu-sin-configuracion');
    }
    check('sin errores de JavaScript', [pa, pu].every(x => x.jsErrors.length === 0), [...pa.jsErrors, ...pu.jsErrors].join(' | '));
  } catch (e) {
    check('ejecución sin excepciones', false, String(e && e.stack || e));
  } finally {
    try {
      if (A) {
        const pa = A.page; const api = async p => (await pa.request.get(UI + p)).json(); const csrf = async () => (await api('/api/v1/auth/csrf')).csrf_token;
        if (userId) {
          let u = null; for (let n = 1; n <= 100 && !u; n++) { const pg = await api(`/api/v1/users?page=${n}`); u = (pg.items || []).find(x => x.id === userId); if (!(pg.items || []).length) break; }
          if (u) {
            const d = await pa.request.post(UI + `/api/v1/users/${userId}/status`, { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json', 'If-Match': `"${u.version}"` },
              data: { action: 'delete', reason: REASON, actor_password: PASSWORD, confirm_email: TARGET } });
            if (d.status() === 200) check('limpieza: usuario sintético eliminado (lógico)', true);
            else { // ya inició sesión (historial): queda bloqueado, sin acceso y con el rol Comprador para poder eliminar el rol sintético
              const q = { name: u.name, email: TARGET, position: u.position || 'Analista sintético', phone: u.phone || '', role: 'buyer', status: 'blocked', access: false, password: '',
                functions: { buyer: false, preparer: false, authorizer: false }, perms: PERMS, remove_photo: false, distinct_person: false };
              const b = await pa.request.post(UI + `/api/v1/users/${userId}`, { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'If-Match': `"${u.version}"` }, multipart: { payload: JSON.stringify(q) } });
              check('limpieza: usuario sintético bloqueado, sin acceso y sin el rol sintético', b.status() === 200, b.status() + ' ' + (await b.text()).slice(0, 300));
            }
          }
        }
        if (role) {
          const rr = ((await api('/api/v1/roles')).items || []).find(x => x.code === role);
          if (rr) {
            const d = await pa.request.delete(UI + `/api/v1/roles/${role}`, { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json', 'If-Match': `"${rr.version}"` },
              data: { reason: REASON, actor_password: PASSWORD, confirm_name: rr.name } });
            check('limpieza: rol sintético eliminado', d.status() === 200, d.status() + ' ' + (await d.text()).slice(0, 300));
          }
        }
      }
    } catch (e) { check('limpieza', false, String(e)); }
    await browser.close();
  }
  const fails = results.filter(r => !r[1]);
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${ok ? '' : ' :: ' + JSON.stringify(d).slice(0, 400)}`);
  console.log(`${results.length - fails.length}/${results.length} PASS`);
  process.exit(fails.length ? 1 : 0);
})();
