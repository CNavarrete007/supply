// Usuarios y roles · segundo Master Admin DESDE LA FICHA + inicio de sesión con su contraseña DEFINITIVA y cambio voluntario
// («¿Cambiar contraseña?») · E2E (Chromium) contra Vite + API + MariaDB SINTÉTICAS. El bloque «Acceso y rol Master Admin» se
// retiró de la ficha (10 dic 2026) y desde el 11 dic 2026 la ficha solo registra contraseñas definitivas (a petición del usuario):
// «Guardar usuario» asigna y retira el rol, el acceso y la contraseña. ESCRIBE: da de alta por
// la API un usuario sintético propio de cada corrida (qa.access.ui.<marca>@supplyflow.invalid, Comprador sin acceso), lo hace
// Master Admin con la ficha y lo deja como Comprador SIN acceso al terminar (no toca a qa.reviewer.c, que usa la prueba HTTP).
// Exige SF_SYNTHETIC_WRITES=1.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/user_access_ui_e2e.cjs
const { chromium } = require('playwright');
const crypto = require('node:crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const STAMP = Date.now().toString(36);
const TARGET = `qa.access.ui.${STAMP}@supplyflow.invalid`;
const PERMS = Object.fromEntries(['customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare', 'purchase_order.review', 'purchase_order.authorize'].map(k => [k, false]));
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1' || !TARGET.endsWith('.invalid')) { console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y objetivo .invalid.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const REASON = 'Segundo Master Admin para revisión independiente (sintético UI).';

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

(async () => {
  const browser = await chromium.launch();
  let A, C;
  try {
    A = await signIn(browser, 'qa.admin.a@supplyflow.invalid', PASSWORD);
    const pa = A.page; await pa.locator('nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await pa.request.get(UI + p)).json();
    const findTarget = async () => {
      for (let n = 1; n <= 100; n++) { const p = await api(`/api/v1/users?page=${n}`); const u = (p.items || []).find(x => x.email === TARGET); if (u || !(p.items || []).length) return u; }
      return undefined;
    };
    { // usuario sintético propio: Comprador, sin acceso (alta por la API; la ficha hace el resto)
      const csrf = (await api('/api/v1/auth/csrf')).csrf_token;
      const p = { name: `Acceso UI ${STAMP}`, email: TARGET, position: 'Revisor sintético', phone: '', role: 'buyer', status: 'active', access: false, password: '',
        functions: { buyer: false, preparer: false, authorizer: false }, perms: PERMS, remove_photo: false, actor_password: PASSWORD, reason: 'Alta sintética para la prueba de acceso (UI).', distinct_person: false };
      const cu = await pa.request.post(UI + '/api/v1/users', { headers: { 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID() }, multipart: { payload: JSON.stringify(p) } });
      if (cu.status() !== 201) throw new Error('alta sintética: ' + cu.status() + ' ' + (await cu.text()).slice(0, 200));
    }
    const t = await findTarget();
    if (!t) throw new Error('no aparece el usuario sintético ' + TARGET);
    const writes = [];
    pa.on('request', r => { if (r.method() !== 'GET' && /\/api\/v1\/users/.test(r.url())) writes.push({ path: new URL(r.url()).pathname, method: r.method() }); });
    await pa.locator('nav button').filter({ hasText: /Usuarios y roles$/ }).click();
    await pa.getByRole('button', { name: /Alta y actualización: ficha/ }).click();
    const f = pa.getByTestId('user-form'); await f.waitFor();
    const selectTarget = async () => { await pa.getByLabel('Seleccionar usuario').selectOption(t.id); await pa.getByTestId('user-mode').filter({ hasText: TARGET }).waitFor({ timeout: 15000 }); };
    await selectTarget();
    check('la ficha ya no muestra «Acceso y rol Master Admin» y «Guardar usuario» guarda directo', await pa.getByTestId('user-access').count() === 0 && await pa.getByText('Acceso y rol Master Admin').count() === 0
      && await pa.getByRole('button', { name: 'Guardar usuario' }).isEnabled());

    // Segundo Master Admin con la ficha: rol, acceso y contraseña definitiva escrita por el administrador.
    const confirm = pa.getByTestId('user-confirm');
    const msg = pa.getByTestId('user-save-msg');
    const waitMsg = async kind => { await pa.locator(`[data-testid="user-save-msg"][data-kind="${kind}"]`).waitFor({ timeout: 20000 }); return msg.innerText(); };
    const saveNow = async () => { // guardado directo (10 dic 2026): sin panel, motivo ni contraseña del administrador
      const resp = pa.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/users\//.test(r.url()), { timeout: 20000 });
      await pa.getByRole('button', { name: 'Guardar usuario' }).click();
      return (await resp).status();
    };
    const temp = 'Inicial-' + crypto.randomBytes(4).toString('hex') + '-8K'; // definitiva: con ella entra de inmediato
    await f.getByLabel('Rol de acceso').selectOption('master_admin');
    if (!(await f.getByLabel('Permitir acceso al sistema').isChecked())) await f.getByLabel('Permitir acceso al sistema').check();
    await f.getByLabel('Contraseña', { exact: true }).fill(temp);
    await pa.getByRole('button', { name: 'Guardar usuario' }).click();
    check('nuevo Master Admin: la ficha exige la casilla «persona distinta» (sin panel y sin enviar)', (await waitMsg('error')).includes('persona es distinta') && writes.length === 0
      && await confirm.count() === 0 && await pa.getByTestId('distinct-person').count() === 1);
    await pa.getByLabel('Confirmo que esta persona es distinta de mí').check();
    const sGrant = await saveNow();
    await waitMsg('ok');
    const g = await findTarget();
    check('ficha guardada (200): Master Admin con acceso y contraseña definitiva (sin cambio pendiente)', sGrant === 200 && JSON.stringify(g.role_codes) === '["master_admin"]' && g.access_enabled === true && g.credential_state === 'local_validated',
      JSON.stringify({ sGrant, r: g.role_codes, a: g.access_enabled, c: g.credential_state }));
    await shot(pa, 'access-01-ficha-master');

    // Primer inicio de sesión del nuevo Master Admin: entra de inmediato con la definitiva (sin «Elige tu nueva contraseña»).
    const C0 = await signIn(browser, TARGET, temp);
    await C0.page.locator('nav button').first().waitFor({ timeout: 20000 });
    check('login con la contraseña definitiva: entra de inmediato, sin pedir cambio', await C0.page.getByTestId('password-change').count() === 0
      && JSON.stringify((await (await C0.page.request.get(UI + '/api/v1/auth/me')).json()).user.roles.map(r => r.code)) === '["master_admin"]');
    await C0.context.close();

    // Cambio voluntario con «¿Cambiar contraseña?» del inicio de sesión (la persona elige la suya y entra).
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); const pc = await ctx.newPage();
    pc.jsErrors = []; pc.on('pageerror', e => pc.jsErrors.push(String(e)));
    C = { context: ctx, page: pc };
    await pc.goto(UI + '/');
    await pc.locator('input[type=email]').fill(TARGET);
    await pc.getByRole('button', { name: '¿Cambiar contraseña?' }).click();
    await pc.getByLabel('Contraseña actual').fill(temp);
    await pc.getByLabel('Nueva contraseña', { exact: true }).fill(temp);
    await pc.getByLabel('Confirmar nueva contraseña').fill(temp);
    await pc.getByRole('button', { name: /Guardar y entrar/ }).click();
    check('regla en el navegador: la nueva debe ser distinta de la actual', (await pc.getByTestId('password-change-error').innerText()).includes('distinta de la actual'));
    check('el cambio indica que no hay requisitos de longitud ni de caracteres', (await pc.innerText('body')).includes('Sin requisitos de longitud ni de caracteres'));
    const newpw = 'r' + crypto.randomBytes(2).toString('hex'); // 5 caracteres, sin mayúsculas: sin restricciones desde el 11 dic 2026
    await pc.getByLabel('Nueva contraseña', { exact: true }).fill(newpw);
    await pc.getByLabel('Confirmar nueva contraseña').fill(newpw);
    await shot(pc, 'access-02-cambio');
    await pc.getByRole('button', { name: /Guardar y entrar/ }).click();
    await pc.locator('nav button').first().waitFor({ timeout: 20000 });
    const me = await (await pc.request.get(UI + '/api/v1/auth/me')).json();
    check('guarda la nueva contraseña y entra como Master Admin', JSON.stringify(me.user.roles.map(r => r.code)) === '["master_admin"]');
    await pc.locator('nav button').filter({ hasText: /Solicitud \/ Requisición$/ }).first().click();
    await pc.getByText('Cargando información…').first().waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await pc.locator('#reqSubnav').getByRole('button', { name: /Control de cambios/ }).click();
    await pc.getByTestId('change-control').waitFor({ timeout: 15000 });
    check('el nuevo Master Admin abre Control de cambios', await pc.getByTestId('change-control').isVisible());
    await shot(pc, 'access-03-nuevo-admin');

    // Retirar el rol con la ficha. El nuevo admin cambió su contraseña (versión nueva): con la ficha sin actualizar, el servidor
    // responde 412 y la ficha se recarga; después se aplica con la versión vigente.
    const retire = async () => {
      await f.getByLabel('Rol de acceso').selectOption('buyer');
      if (await f.getByLabel('Permitir acceso al sistema').isChecked()) await f.getByLabel('Permitir acceso al sistema').uncheck();
      return saveNow();
    };
    const s412 = await retire();
    const t412 = await waitMsg('warn');
    check('versión vencida (el usuario cambió su contraseña): 412, no se aplica y se recarga', s412 === 412 && /cambió desde que se abrió/.test(t412) && (await findTarget()).role_codes.includes('master_admin'), `${s412} ${t412}`);
    await pa.waitForTimeout(800);
    await selectTarget();
    const sRet = await retire();
    await waitMsg('ok');
    const r = await findTarget();
    check('retirar Master Admin desde la ficha (200): Comprador sin acceso y el nuevo admin pierde la sesión', sRet === 200 && JSON.stringify(r.role_codes) === '["buyer"]' && r.access_enabled === false
      && (await pc.request.get(UI + '/api/v1/auth/me')).status() === 401, JSON.stringify({ sRet, r: r.role_codes, a: r.access_enabled }));
    check('solo se usó «Guardar usuario» (POST /users/{id}); ninguna llamada al endpoint de acceso', writes.length === 3 && writes.every(w => w.method === 'POST' && /^\/api\/v1\/users\/[^/]+$/.test(w.path)), JSON.stringify(writes));
    await pa.setViewportSize({ width: 390, height: 900 });
    check('responsive: sin desbordamiento horizontal', await pa.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

    // Enlace voluntario «¿Cambiar contraseña?» en el login.
    const L = await browser.newContext(); const pl = await L.newPage();
    await pl.goto(UI + '/'); await pl.getByRole('button', { name: '¿Cambiar contraseña?' }).click();
    check('login: «¿Cambiar contraseña?» abre el formulario con contraseña actual', await pl.getByLabel('Contraseña actual').count() === 1);
    await pl.getByRole('button', { name: 'Cancelar' }).click();
    check('cancelar regresa al inicio de sesión', await pl.getByRole('button', { name: '¿Cambiar contraseña?' }).count() === 1);
    await L.close();
    check('sin errores JavaScript', !pa.jsErrors.length && !pc.jsErrors.length, [...pa.jsErrors, ...pc.jsErrors].join(' | ').slice(0, 400));
  } catch (e) {
    check('flujo E2E sin excepciones', false, String(e.stack || e).slice(0, 500));
    if (A) await shot(A.page, 'access-zz-error').catch(() => {});
  } finally { await browser.close(); }
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nUsuarios · acceso Master Admin (UI): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
