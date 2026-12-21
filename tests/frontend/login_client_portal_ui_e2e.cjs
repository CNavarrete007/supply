// Pantalla de inicio de sesión · pestaña «Portal del cliente» con el acceso REAL (21 dic 2026: reemplaza el alert() antiguo
// «El portal de clientes aún no tiene autenticación en esta versión local») · E2E de interfaz (Chromium) contra Vite + API + MariaDB
// SINTÉTICAS (SF_SYNTHETIC_WRITES=1: genera una clave del portal para un cliente sintético y, al terminar, la deja como estaba).
// - Sin sesión interna: la pestaña «Portal del cliente» de «/» ya no muestra ningún alert(); una clave incorrecta responde 401 con el
//   mensaje genérico del servidor en la pantalla, la clave se borra del campo y no se sale de «/».
// - Con la clave correcta (POST /api/v1/portal/client/login) la misma pestaña pasa a /portal?origen=login (la dirección queda /portal)
//   con la vista del cliente (cookie sf_portal), sin sesión interna; aun después de recargar, «Cerrar sesión» cierra la sesión del
//   cliente y REGRESA a la pantalla de inicio de sesión con la pestaña «Portal del cliente» abierta y «Cerraste tu sesión del portal»
//   (21 dic 2026, pedido del usuario). Mientras se va, NO aparece la tarjeta del portal («Regresando al inicio de sesión…») ni el
//   texto «Comprobando sesión segura...»: solo el fondo oscuro de la pantalla de inicio (observado en cada documento de la pestaña).
//   Al ENTRAR (y al recargar) tampoco aparece la tarjeta del portal ni «Comprobando sesión segura...»: fondo oscuro y luego la
//   vista del cliente. Quien entra directo a /portal se sigue quedando en su pantalla de acceso.
// Solo se permiten: inicio/cierre de sesión interno del administrador, acceso/cierre del cliente y generar/deshabilitar la clave del
// cliente sintético elegido. Cualquier otra escritura se aborta y se reporta.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/login_client_portal_ui_e2e.cjs
const { chromium } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');
const path = require('path');
const crypto = require('crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') {
  console.error('BLOCKED: solo UI local con base sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const WRONG_KEY = 'clave-sintetica-login-QA';
const ALLOWED = [
  ['POST', /^\/api\/v1\/auth\/(login|logout)$/],
  ['POST', /^\/api\/v1\/portal\/client\/(login|logout)$/],
  ['POST', /^\/api\/v1\/catalogs\/clients\/[0-9a-f-]{36}\/portal\/(key|disable)$/],
];

(async () => {
  const browser = await chromium.launch();
  const blocked = []; const bodies = []; const jsErrors = []; const consoleLines = []; const dialogs = [];
  const guard = async ctx => {
    await ctx.route('**/api/**', route => {
      const r = route.request(); const p = new URL(r.url()).pathname;
      if (r.postData()) bodies.push(r.postData());
      if (r.method() === 'GET' || ALLOWED.some(([m, re]) => m === r.method() && re.test(p))) return route.continue();
      blocked.push(`${r.method()} ${p}`); return route.abort('blockedbyclient');
    });
    await stubBell(ctx);
  };
  // Administrador (contexto propio): elige un cliente sintético activo y le genera la clave.
  const admin = await browser.newContext();
  await guard(admin);
  const ap = await admin.newPage();
  const api = async p => (await ap.request.get(UI + p)).json();
  const adminWrite = async (p, data) => {
    const csrf = (await (await ap.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const r = await ap.request.post(UI + p, { headers: { 'Content-Type': 'application/json', 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID() }, data });
    return { status: r.status(), body: await r.json().catch(() => ({})) };
  };
  // Cliente: navegador sin sesión interna.
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await guard(context);
  const page = await context.newPage();
  page.on('pageerror', e => jsErrors.push(String(e)));
  page.on('console', m => consoleLines.push(m.text()));
  page.on('dialog', d => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
  // Observador de la transición al cerrar sesión: cada documento de la pestaña informa lo que se llega a dibujar.
  let watching = false; const seen = { card: [], leaving: [], checking: [], arriving: [] };
  const resetSeen = () => { for (const k of Object.keys(seen)) seen[k].length = 0; };
  await page.exposeFunction('sfSeen', (what, v) => { if (watching && seen[what]) seen[what].push(v); });
  await page.addInitScript(() => {
    const report = (w, v) => { try { if (window.sfSeen) window.sfSeen(w, v); } catch { /* */ } };
    const scan = () => {
      if (!document.body) return;
      if (document.querySelector('[data-testid="portal-login"]')) report('card', location.pathname + location.search);
      const lv = document.querySelector('[data-testid="portal-leaving"]');
      // fondo | elementos fuera del aviso para lectores de pantalla | texto del aviso (oculto a la vista)
      const av = document.querySelector('[data-testid="portal-arriving"]');
      if (av) report('arriving', `${getComputedStyle(av).backgroundColor}|${[...av.children].filter(el => !el.classList.contains('sr-only')).length}|${av.querySelector('.sr-only')?.textContent || ''}`);
      if (lv) report('leaving', `${getComputedStyle(lv).backgroundColor}|${[...lv.children].filter(el => !el.classList.contains('sr-only')).length}|${lv.querySelector('.sr-only')?.textContent || ''}`);
      const visible = [...document.body.querySelectorAll('*')].some(el => el.childElementCount === 0 && !el.classList.contains('sr-only')
        && /Comprobando sesión segura|Regresando al inicio/.test(el.textContent || ''));
      if (visible) report('checking', location.pathname + location.search);
    };
    new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true });
    document.addEventListener('DOMContentLoaded', scan);
  });
  const T = id => page.getByTestId(id);
  const shot = async n => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `login_portal_${n}.png`) }); };
  let chosen = null; let wasEnabled = true;
  try {
    await ap.goto(UI + '/');
    await ap.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await ap.locator('input[type=password]').fill(PASSWORD);
    await ap.locator('button[type=submit]').click();
    await ap.locator('nav button').first().waitFor({ timeout: 20000 });
    const list = await api('/api/v1/portal/preview/clients');
    for (const c of list.items || []) {
      const detail = await api(`/api/v1/catalogs/clients/${c.id}`);
      if (detail.item?.status === 'active') { chosen = c; break; }
    }
    check('hay un cliente sintético activo', !!chosen);
    wasEnabled = !!(await api(`/api/v1/catalogs/clients/${chosen.id}/portal`)).item?.portal_enabled;
    const k = await adminWrite(`/api/v1/catalogs/clients/${chosen.id}/portal/key`, {});
    check('clave del portal generada para el cliente sintético (201)', k.status === 201 && /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(k.body.key || ''), String(k.status));

    // ---- Pantalla de inicio de sesión, pestaña «Portal del cliente» ----
    await page.goto(UI + '/');
    await T('login-tab-client').click();
    await T('login-client-submit').waitFor();
    check('pestaña «Portal del cliente» con número, clave y botón', await T('login-client-number').count() === 1 && await T('login-client-key').count() === 1
      && (await T('login-client-submit').innerText()).includes('Consultar mi estatus'));
    check('sin sesión interna ni del portal al empezar', (await page.request.get(UI + '/api/v1/auth/me')).status() === 401
      && (await page.request.get(UI + '/api/v1/portal/client/session')).status() === 401);
    await shot('1_pestana');

    await T('login-client-number').fill(chosen.code);
    await T('login-client-key').fill(WRONG_KEY);
    const bad = page.waitForResponse(r => /\/api\/v1\/portal\/client\/login$/.test(r.url()));
    await T('login-client-submit').click();
    check('clave incorrecta → 401 en POST /api/v1/portal/client/login', (await bad).status() === 401);
    await T('login-client-error').waitFor();
    check('mensaje genérico del servidor en la pantalla (sin alert())', (await T('login-client-error').innerText()).includes('Número de cliente o clave incorrectos') && dialogs.length === 0, dialogs.join(' | '));
    check('la clave se borra del campo y se queda en «/»', await T('login-client-key').inputValue() === '' && new URL(page.url()).pathname === '/');
    check('la clave incorrecta solo viaja en el inicio de sesión y no aparece en consola', bodies.filter(b => b.includes(WRONG_KEY)).length === 1 && !consoleLines.some(l => l.includes(WRONG_KEY)));
    await shot('2_clave_incorrecta');

    await T('login-client-key').fill(k.body.key);
    check('al escribir de nuevo se quita el mensaje de error', await T('login-client-error').count() === 0);
    const good = page.waitForResponse(r => /\/api\/v1\/portal\/client\/login$/.test(r.url()));
    const DARK = /^(rgb\(2, 6, 23\)|oklch\(0\.129 0\.042 264\.695\))\|0\|Comprobando sesión segura\.\.\.$/;
    resetSeen(); watching = true;
    await T('login-client-submit').click();
    check('clave correcta → 200', (await good).status() === 200);
    await page.waitForURL(u => new URL(u).pathname === '/portal', { timeout: 15000 });
    await T('client-portal').waitFor({ timeout: 20000 });
    await page.waitForTimeout(300);
    watching = false;
    check('al entrar no aparece la tarjeta del portal ni «Comprobando sesión segura...»', seen.card.length === 0 && seen.checking.length === 0, [...seen.card, ...seen.checking].join(', '));
    check('al entrar: solo el fondo oscuro mientras se comprueba la sesión', seen.arriving.length > 0 && seen.arriving.every(v => DARK.test(v)), seen.arriving.slice(0, 2).join(' ; '));
    check('la misma pestaña pasa a /portal con la vista del cliente', (await T('cp-session-client').innerText()).includes(chosen.code));
    check('la dirección queda /portal (sin «?origen») y la pestaña recuerda que vino del inicio de sesión', new URL(page.url()).search === ''
      && await page.evaluate(() => sessionStorage.getItem('sf_portal_origin')) === 'login', page.url());
    const me = await (await page.request.get(UI + '/api/v1/portal/client/me')).json();
    check('la sesión del portal es la del cliente elegido (/portal/client/me)', me?.client?.code === chosen.code, JSON.stringify(me?.client || {}).slice(0, 160));
    check('sin sesión interna: el acceso del cliente no abre el sistema', (await page.request.get(UI + '/api/v1/auth/me')).status() === 401);
    check('la clave correcta solo viajó en el inicio de sesión y no está en consola', bodies.filter(b => b.includes(k.body.key)).length === 1 && !consoleLines.some(l => l.includes(k.body.key)));
    await shot('3_portal');

    resetSeen(); watching = true;
    await page.reload();
    await T('client-portal').waitFor({ timeout: 20000 });
    await page.waitForTimeout(300);
    watching = false;
    check('al recargar /portal sigue la vista del cliente', new URL(page.url()).pathname === '/portal');
    check('al recargar tampoco aparece la tarjeta del portal', seen.card.length === 0 && seen.checking.length === 0 && seen.arriving.every(v => DARK.test(v)), [...seen.card, ...seen.checking].join(', '));
    resetSeen();

    const out = page.waitForResponse(x => /\/portal\/client\/logout$/.test(x.url()));
    watching = true;
    await T('cp-exit').click();
    check('«Cerrar sesión» cierra la sesión del cliente (200)', (await out).status() === 200);
    await page.waitForURL(u => new URL(u).pathname === '/', { timeout: 15000 });
    await T('login-client-signed-out').waitFor({ timeout: 15000 });
    await page.waitForTimeout(300);
    watching = false;
    check('al cerrar no aparece la tarjeta del portal («Regresando…»)', seen.card.length === 0, seen.card.join(', '));
    check('al cerrar no aparece el texto «Comprobando sesión segura...» ni «Regresando…»', seen.checking.length === 0, seen.checking.join(', '));
    check('mientras se va: solo el fondo oscuro (slate-950) y el aviso solo para lectores de pantalla', seen.leaving.length > 0
      && seen.leaving.every(v => /^(rgb\(2, 6, 23\)|oklch\(0\.129 0\.042 264\.695\))\|0\|Sesión cerrada\. Regresando al inicio de sesión…$/.test(v)), seen.leaving.slice(0, 2).join(' ; '));
    check('regresa a la pantalla de inicio de sesión con la pestaña «Portal del cliente» abierta', await T('login-client-number').count() === 1
      && (await T('login-client-signed-out').innerText()).includes('Cerraste tu sesión del portal'));
    check('la dirección queda «/» (sin «?acceso») y se olvida el origen', new URL(page.url()).search === ''
      && await page.evaluate(() => sessionStorage.getItem('sf_portal_origin')) === null, page.url());
    check('sin sesión del portal ni interna después de cerrar', (await page.request.get(UI + '/api/v1/portal/client/session')).status() === 401
      && (await page.request.get(UI + '/api/v1/auth/me')).status() === 401);
    await shot('4_regreso_login');
    await T('login-client-number').fill('x');
    check('el aviso «Cerraste tu sesión» se conserva hasta el siguiente intento', await T('login-client-signed-out').count() === 1);
    await T('login-tab-client').click();

    // ---- Quien entra directo a /portal (pestaña nueva, sin marca) se queda en su pantalla de acceso ----
    const direct = await context.newPage();
    direct.on('pageerror', e => jsErrors.push(String(e)));
    direct.on('dialog', d => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    await direct.goto(UI + '/portal');
    await direct.getByTestId('portal-submit').waitFor({ timeout: 20000 });
    await direct.getByTestId('portal-client').fill(chosen.code); await direct.getByTestId('portal-key').fill(k.body.key);
    await direct.getByTestId('portal-submit').click();
    await direct.getByTestId('client-portal').waitFor({ timeout: 20000 });
    const out2 = direct.waitForResponse(x => /\/portal\/client\/logout$/.test(x.url()));
    await direct.getByTestId('cp-exit').click();
    check('directo a /portal: «Cerrar sesión» (200)', (await out2).status() === 200);
    await direct.getByTestId('portal-login').waitFor({ timeout: 15000 });
    await direct.waitForTimeout(800);
    check('directo a /portal: se queda en su pantalla de acceso (no va al inicio de sesión del sistema)', new URL(direct.url()).pathname === '/portal'
      && await direct.locator('input[type=email]').count() === 0, direct.url());
    await direct.close();

    // ---- Inglés y móvil ----
    await page.goto(UI + '/');
    await page.getByRole('button', { name: /English/ }).click();
    await T('login-tab-client').click();
    check('inglés: «Check My Status»', (await T('login-client-submit').innerText()).includes('Check My Status'));
    await page.setViewportSize({ width: 390, height: 900 });
    check('móvil: la pantalla de acceso sin desbordamiento horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    check('ningún alert() en todo el flujo', dialogs.length === 0, dialogs.join(' | '));
  } catch (err) {
    check('ejecución sin excepciones', false, String(err).slice(0, 400));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'login_portal_zz_error.png') }).catch(() => {});
  } finally {
    if (chosen && !wasEnabled) {
      const d = await adminWrite(`/api/v1/catalogs/clients/${chosen.id}/portal/disable`, { reason: 'Fin de la prueba UI del acceso del cliente' }).catch(() => ({ status: 0 }));
      check('el portal del cliente sintético vuelve a quedar deshabilitado', d.status === 200, String(d.status));
    }
    check('ninguna otra escritura a la API', blocked.length === 0, blocked.join(', '));
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
    await browser.close();
  }
  const w = Math.max(...results.map(x => x[0].length));
  for (const [nm, ok, dd] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${nm.padEnd(w)}  ${ok ? '' : dd}`);
  const failed = results.filter(x => !x[1]).length;
  console.log(`\nAcceso del cliente desde la pantalla de inicio (UI): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
