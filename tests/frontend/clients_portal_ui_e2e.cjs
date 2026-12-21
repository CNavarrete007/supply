// Clientes · clave del portal (tarjeta 1), acceso real del cliente en /portal, «Eliminar» en la matriz e importación con guardado
// (tarjeta 4) · E2E de interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS (16 dic 2026).
// Escribe SOLO datos sintéticos: la clave del portal de QA01 (al final queda deshabilitada), clientes QA-PUI-* creados aquí
// (se eliminan lógicamente al final) y la importación de un Excel sintético. Cualquier otra escritura /api se aborta y falla.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/clients_portal_ui_e2e.cjs
const { chromium } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');
const XLSX = require('xlsx');
const crypto = require('crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') {
  console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2);
}
const RUN = crypto.randomBytes(3).toString('hex').toUpperCase();
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const KEY_RE = /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/;
const ALLOWED = [
  ['POST', /^\/api\/v1\/auth\/(login|logout)$/],
  ['POST', /^\/api\/v1\/catalogs\/clients\/[0-9a-f-]{36}\/portal\/(key|disable)$/],
  ['DELETE', /^\/api\/v1\/catalogs\/clients\/[0-9a-f-]{36}$/],
  ['POST', /^\/api\/v1\/catalogs\/clients\/import$/],
  ['POST', /^\/api\/v1\/portal\/client\/(login|logout)$/],
];

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: SHOTS ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'] });
  const portalCtx = await browser.newContext({ viewport: { width: 1280, height: 1100 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const cp = await portalCtx.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e))); cp.on('pageerror', e => jsErrors.push(String(e)));
  const consoleLines = []; page.on('console', m => consoleLines.push(m.text())); cp.on('console', m => consoleLines.push(m.text()));
  const blocked = []; const writes = []; const portalPaths = [];
  for (const ctx of [context, portalCtx]) {
    await ctx.route('**/api/**', route => {
      const r = route.request(); const path = new URL(r.url()).pathname;
      if (ctx === portalCtx) portalPaths.push(`${r.method()} ${path}`);
      if (r.method() === 'GET') return route.continue();
      if (ALLOWED.some(([m, re]) => m === r.method() && re.test(path))) { writes.push(`${r.method()} ${path}`); return route.continue(); }
      blocked.push(`${r.method()} ${path}`); return route.abort('blockedbyclient');
    });
    await stubBell(ctx); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
  }
  const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/clientes_portal_${n}.png`, fullPage: true }); };
  const T = (p, id) => p.getByTestId(id);
  const created = [];
  let csrfToken = '';
  const adminWrite = async (method, path, data, extra = {}) => {
    // Token CSRF nuevo en cada escritura, como la aplicación: el acceso del portal en esta misma sesión del navegador lo renueva.
    csrfToken = (await (await page.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const r = await page.request.fetch(UI + path, { method, headers: { 'Content-Type': 'application/json', 'X-SF-CSRF': csrfToken, 'Idempotency-Key': crypto.randomUUID(), ...extra }, data });
    return { status: r.status(), body: await r.json().catch(() => ({})) };
  };
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await page.request.get(UI + p)).json();
    const all = await api('/api/v1/matrix/clients');
    const qa1 = all.items.find(c => c.code === 'QA01'); const qa2 = all.items.find(c => c.code === 'QA02');

    // ================= 1) Tarjeta 1: generar la clave del portal (Master Admin) =================
    await page.locator('nav button').filter({ hasText: /Clientes$/ }).click();
    await page.getByLabel('Buscar en catálogo').fill('QA01');
    await page.getByRole('row').filter({ hasText: qa1.name }).first().waitFor();
    await page.getByRole('row').filter({ hasText: qa1.name }).getByRole('button', { name: /^Editar$/ }).click();
    await T(page, 'portal-state').waitFor({ timeout: 15000 });
    const before = await api(`/api/v1/catalogs/clients/${qa1.id}/portal`);
    check('panel del portal: estado real de MariaDB y servicio activo', before.service.available === true && (await T(page, 'portal-key-state').innerText()) === (before.item.key ? 'Vigente · sin vencimiento' : 'Sin clave'), JSON.stringify(before.service));
    check('sin clave escrita a mano: no hay campo para escribirla', await page.getByLabel('Clave del portal').count() === 0 && await T(page, 'portal-key-value').count() === 0);
    const versionBefore = (await api(`/api/v1/catalogs/clients/${qa1.id}`)).item.version;
    const issueResp = () => page.waitForResponse(r => r.request().method() === 'POST' && /\/portal\/key$/.test(r.url()));
    let r1 = issueResp();
    if (before.item.key) { await T(page, 'portal-issue').click(); await T(page, 'portal-confirm-yes').click(); } else await T(page, 'portal-issue').click();
    r1 = await r1;
    check('«Generar y habilitar» → POST …/portal/key 201', r1.status() === 201);
    await T(page, 'portal-key-value').waitFor();
    const key1 = (await T(page, 'portal-key-value').innerText()).trim();
    check('clave generada por el sistema: 12 caracteres sin ambiguos (XXXX-XXXX-XXXX)', KEY_RE.test(key1), key1.replace(/[A-Z0-9]/g, '*'));
    check('aviso: se muestra una sola vez, dirección /portal y número de cliente', /no se volverá a mostrar/.test(await T(page, 'portal-key-shown').innerText()) && (await T(page, 'portal-key-shown').innerText()).includes(`${UI}/portal`) && (await T(page, 'portal-key-shown').innerText()).includes('QA01'));
    await T(page, 'portal-key-copy').click();
    await page.getByText('Copiada', { exact: true }).waitFor();
    check('«Copiar clave» copia al portapapeles', (await page.evaluate(() => navigator.clipboard.readText())) === key1);
    await T(page, 'portal-state').filter({ hasText: 'Habilitado · puede entrar' }).waitFor();
    check('estado: habilitado y puede entrar', true);
    const store = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    check('la clave no se guarda en el navegador', !store.includes(key1) && !store.includes(key1.replace(/-/g, '')));
    check('generar la clave no cambia la versión de la ficha', (await api(`/api/v1/catalogs/clients/${qa1.id}`)).item.version === versionBefore);
    await shot(page, '1_clave');
    await T(page, 'portal-key-done').click();
    check('«Listo, ocultar» quita la clave de la pantalla', await T(page, 'portal-key-value').count() === 0);

    // ================= 2) Dirección pública /portal: acceso real del cliente =================
    await cp.goto(UI + '/portal');
    await T(cp, 'portal-login').waitFor({ timeout: 20000 });
    check('/portal: pantalla de acceso del cliente (sin la aplicación interna)', await cp.locator('nav button').count() === 0 && (await cp.locator('header').innerText()).includes('GRUPO GEREZ') && (await cp.title()).includes('Portal del Cliente'));
    await T(cp, 'portal-client').fill('QA01');
    await T(cp, 'portal-key').fill('ABCD-EFGH-JKMN');
    const bad = cp.waitForResponse(r => /\/portal\/client\/login$/.test(r.url()));
    await T(cp, 'portal-submit').click();
    check('clave incorrecta → 401 con mensaje genérico', (await bad).status() === 401 && (await T(cp, 'portal-access-message').innerText()).includes('Número de cliente o clave incorrectos'));
    check('la clave se borra del campo después de cada intento', await T(cp, 'portal-key').inputValue() === '');
    await T(cp, 'portal-client').fill('qa01');
    await T(cp, 'portal-key').fill(key1.replace(/-/g, '').toLowerCase());
    const ok1 = cp.waitForResponse(r => /\/portal\/client\/login$/.test(r.url()));
    await T(cp, 'portal-submit').click();
    check('número y clave sin distinguir mayúsculas ni guiones → 200', (await ok1).status() === 200);
    await T(cp, 'client-portal').waitFor({ timeout: 20000 });
    const me = await (await cp.request.get(UI + '/api/v1/portal/client/me')).json();
    check('vista del cliente: insignia de acceso del cliente y sesión segura', (await T(cp, 'cp-badge').innerText()).includes('Acceso del cliente') && (await T(cp, 'cp-alert').innerText()).includes('Sesión segura'));
    check('sin selector de clientes: solo sus datos', await T(cp, 'cp-client').count() === 0 && flat(await T(cp, 'cp-client-name').innerText()) === (me.client.brand_name || me.client.name) && (await T(cp, 'cp-session-client').innerText()).includes('QA01'));
    check('requisiciones del cliente = /me', (await T(cp, 'cp-requisition').locator('option').count()) === Math.max(1, me.requisitions.length) && me.requisitions.length === qa1.requisitions);
    const mt = (await T(cp, 'cp-metric').allInnerTexts()).map(t => flat(t).split(' ')[0]);
    check('métricas = /me', JSON.stringify(mt) === JSON.stringify([me.metrics.total, me.metrics.in_progress, me.metrics.closed, me.metrics.avg_progress === null ? '—' : `${me.metrics.avg_progress}%`, me.metrics.pending_delivery, me.metrics.pending_invoice].map(String)));
    if (me.requisitions.length) {
      const rd = cp.waitForResponse(r => /\/api\/v1\/portal\/client\/requisitions\/[0-9a-f-]{36}$/.test(r.url()));
      await T(cp, 'cp-action-1').click();
      check('«Abrir solicitud» consulta /portal/client/requisitions/{id} (200)', (await rd).status() === 200);
      await T(cp, 'cp-req-doc').waitFor();
      await T(cp, 'cp-modal').getByRole('button', { name: /Cerrar/ }).first().click();
    }
    check('el portal del cliente nunca usa la vista previa interna ni módulos internos', !portalPaths.some(p => /\/portal\/preview|\/catalogs\/|\/matrix\/|\/auth\/me/.test(p)), portalPaths.filter(p => !/\/portal\/client\/|\/auth\/csrf/.test(p)).join(', '));
    await shot(cp, '2_cliente');
    await cp.reload();
    await T(cp, 'client-portal').waitFor({ timeout: 20000 });
    check('al recargar, la sesión del portal (cookie HttpOnly) continúa', true);
    const cookies = await portalCtx.cookies();
    const pc = cookies.find(c => c.name === 'sf_portal');
    check('cookie del portal: HttpOnly, SameSite=Strict y ruta del portal', pc && pc.httpOnly && pc.sameSite === 'Strict' && pc.path === '/api/v1/portal/client' && !cookies.some(c => c.name === 'sf_session'));

    // ================= 3) Generar nueva clave: revoca la anterior y cierra la sesión del cliente =================
    await page.getByRole('button', { name: /Actualizar/ }).first().click();
    await T(page, 'portal-sessions').filter({ hasText: /^[1-9]/ }).waitFor({ timeout: 10000 });
    check('panel: sesiones abiertas del cliente ≥ 1', Number(await T(page, 'portal-sessions').innerText()) >= 1);
    await T(page, 'portal-issue').click();
    check('«Generar nueva clave» pide confirmación (la actual deja de funcionar)', (await T(page, 'portal-confirm').innerText()).includes('dejará de funcionar'));
    const r2 = issueResp();
    await T(page, 'portal-confirm-yes').click();
    check('nueva clave → 201', (await r2).status() === 201);
    await T(page, 'portal-key-value').waitFor();
    const key2 = (await T(page, 'portal-key-value').innerText()).trim();
    check('la nueva clave es distinta', KEY_RE.test(key2) && key2 !== key1);
    await cp.reload();
    await T(cp, 'portal-login').waitFor({ timeout: 20000 });
    check('la sesión del cliente se cerró al generar otra clave', await T(cp, 'client-portal').count() === 0);
    await T(cp, 'portal-client').fill('QA01'); await T(cp, 'portal-key').fill(key1);
    const old = cp.waitForResponse(r => /\/portal\/client\/login$/.test(r.url()));
    await T(cp, 'portal-submit').click();
    check('la clave anterior ya no entra (401)', (await old).status() === 401);
    await T(cp, 'portal-client').fill('QA01'); await T(cp, 'portal-key').fill(key2);
    await T(cp, 'portal-submit').click();
    await T(cp, 'client-portal').waitFor({ timeout: 20000 });
    check('la clave nueva entra', true);
    const out = cp.waitForResponse(r => /\/portal\/client\/logout$/.test(r.url()));
    await T(cp, 'cp-exit').click();
    check('«Cerrar sesión» → POST logout 200 y vuelve al acceso', (await out).status() === 200 && await T(cp, 'portal-login').isVisible() && (await T(cp, 'portal-access-message').innerText()).includes('Cerraste tu sesión'));

    // ================= 4) Deshabilitar el portal =================
    await T(page, 'portal-key-done').click();
    await T(page, 'portal-disable').click();
    await T(page, 'portal-disable-reason').fill(`Prueba UI ${RUN}`);
    const dis = page.waitForResponse(r => r.request().method() === 'POST' && /\/portal\/disable$/.test(r.url()));
    await T(page, 'portal-confirm-yes').click();
    check('«Deshabilitar portal» → 200', (await dis).status() === 200);
    await T(page, 'portal-state').filter({ hasText: 'Deshabilitado' }).waitFor();
    check('estado: deshabilitado y sin clave', (await T(page, 'portal-key-state').innerText()) === 'Sin clave' && (await T(page, 'portal-message').innerText()).includes('Portal deshabilitado'));
    await T(cp, 'portal-client').fill('QA01'); await T(cp, 'portal-key').fill(key2);
    const off = cp.waitForResponse(r => /\/portal\/client\/login$/.test(r.url()));
    await T(cp, 'portal-submit').click();
    check('con el portal deshabilitado la clave ya no entra (401)', (await off).status() === 401);
    check('la clave nunca aparece en la consola', !consoleLines.some(l => l.includes(key1) || l.includes(key2)));

    // ================= 5) Pestaña interna «Portal del Cliente» =================
    await page.locator('nav button').filter({ hasText: /Portal del Cliente$/ }).click();
    await T(page, 'portal-login').waitFor({ timeout: 15000 });
    await T(page, 'portal-submit').waitFor();
    check('pestaña interna: solo el acceso real, sin los avisos de dirección pública ni vista previa', (await T(page, 'portal-access-badge').innerText()).includes('Acceso seguro')
      && await T(page, 'portal-public-address').count() === 0 && await T(page, 'portal-preview-open').count() === 0);

    // ===== 5b) Pestaña interna: al ingresar la clave, el portal se abre en OTRA pestaña (no dentro del módulo) =====
    const k5 = await adminWrite('POST', `/api/v1/catalogs/clients/${qa1.id}/portal/key`, {});
    check('clave nueva para la prueba de la pestaña interna (201)', k5.status === 201 && KEY_RE.test(k5.body.key || ''), String(k5.status));
    await T(page, 'portal-login').waitFor();
    await T(page, 'portal-client').fill('QA01'); await T(page, 'portal-key').fill(k5.body.key);
    const tabEv = context.waitForEvent('page', { timeout: 15000 });
    const inLogin = page.waitForResponse(r => /\/portal\/client\/login$/.test(r.url()));
    await T(page, 'portal-submit').click();
    check('pestaña interna: POST /portal/client/login 200', (await inLogin).status() === 200);
    const tab = await tabEv;
    tab.on('pageerror', e => jsErrors.push(String(e)));
    await tab.waitForLoadState('domcontentloaded');
    check('se abre una pestaña nueva en /portal', new URL(tab.url()).pathname === '/portal', tab.url());
    await T(tab, 'client-portal').waitFor({ timeout: 20000 });
    check('la pestaña se marca como abierta desde el sistema y la dirección queda /portal (sin ?origen)', new URL(tab.url()).pathname === '/portal' && new URL(tab.url()).search === ''
      && await tab.evaluate(() => sessionStorage.getItem('sf_portal_origin')) === 'sistema', tab.url());
    check('la pestaña nueva entra con la sesión del cliente (vista del cliente QA01)', (await T(tab, 'cp-session-client').innerText()).includes('QA01') && await T(tab, 'cp-client').count() === 0);
    await T(page, 'portal-handoff').waitFor();
    check('el módulo NO muestra la vista del cliente: muestra «abierto en otra pestaña»', await T(page, 'client-portal').count() === 0
      && /abierto en otra pestaña/.test(await T(page, 'portal-handoff').innerText()) && (await T(page, 'portal-handoff-client').innerText()).includes('QA01'));
    check('la clave no queda en el módulo', await T(page, 'portal-key').count() === 0 && !(await page.content()).includes(k5.body.key));
    check('«Abrir portal en otra pestaña» es un enlace a /portal (abierto desde el sistema) en pestaña nueva', await T(page, 'portal-handoff-open').getAttribute('href') === '/portal?origen=sistema' && await T(page, 'portal-handoff-open').getAttribute('target') === '_blank');
    await shot(page, '5_pestana_interna_abierta');
    // «Cerrar sesión» en la pestaña abierta desde el sistema (21 dic 2026): cierra la sesión del cliente, la pestaña SE CIERRA (el
    // navegador vuelve a la pestaña del sistema) y el módulo regresa al formulario al instante, sin esperar a que se vuelva a él.
    const tabOut = tab.waitForResponse(r => /\/portal\/client\/logout$/.test(r.url()));
    const tabClosed = tab.waitForEvent('close', { timeout: 15000 }).then(() => true, () => false);
    const pagesOpen = context.pages().length;
    const sysRequests = []; const onSysRequest = r => { if (r.frame()?.page() !== page) sysRequests.push(r.url()); };
    context.on('request', onSysRequest);
    await T(tab, 'cp-exit').click();
    check('cerrar sesión en la otra pestaña → logout 200', (await tabOut).status() === 200);
    check('la pestaña del portal se cierra sola (no se queda abierta como otra pestaña del sistema)', await tabClosed && tab.isClosed() && context.pages().length === pagesOpen - 1);
    context.off('request', onSysRequest);
    check('la pestaña no navegó al sistema antes de cerrarse (sin cargar «/» ni /auth/me)', !sysRequests.some(u => /\/api\/v1\/auth\/me|:\d+\/(\?|$)/.test(u)), sysRequests.join(', '));
    await T(page, 'portal-access-message').filter({ hasText: 'Se cerró la sesión del cliente en la pestaña del portal' }).waitFor({ timeout: 10000 });
    check('el módulo (pestaña original) regresa al formulario sin evento «focus»', await T(page, 'portal-handoff').count() === 0 && await T(page, 'portal-submit').isVisible()
      && await page.locator('nav button').filter({ hasText: /Portal del Cliente$/ }).count() > 0);
    check('sin sesión del cliente (401)', (await page.request.get(UI + '/api/v1/portal/client/session')).status() === 401);
    await shot(page, '5_modulo_tras_cerrar_la_pestana');
    // Navegador que bloquea la pestaña nueva: se avisa y el enlace la abre.
    await page.evaluate(() => { window.open = () => null; });
    await T(page, 'portal-client').fill('QA01'); await T(page, 'portal-key').fill(k5.body.key);
    const inLogin2 = page.waitForResponse(r => /\/portal\/client\/login$/.test(r.url()));
    await T(page, 'portal-submit').click();
    check('segundo acceso 200', (await inLogin2).status() === 200);
    await T(page, 'portal-handoff-blocked').waitFor();
    check('pestaña bloqueada: aviso y botón para abrirla', (await T(page, 'portal-handoff-blocked').innerText()).includes('bloqueó') && await T(page, 'client-portal').count() === 0);
    const tabEv2 = context.waitForEvent('page', { timeout: 15000 });
    await T(page, 'portal-handoff-open').click();
    const tab2 = await tabEv2; tab2.on('pageerror', e => jsErrors.push(String(e)));
    await T(tab2, 'client-portal').waitFor({ timeout: 20000 });
    check('el botón abre el portal del cliente en otra pestaña', (await T(tab2, 'cp-session-client').innerText()).includes('QA01'));
    // La pestaña abierta con el enlace también se cierra sola al «Cerrar sesión» y el módulo vuelve al formulario.
    const tab2Closed = tab2.waitForEvent('close', { timeout: 15000 }).then(() => true, () => false);
    await T(tab2, 'cp-exit').click();
    check('la pestaña abierta con el enlace también se cierra sola al cerrar sesión', await tab2Closed && tab2.isClosed());
    await T(page, 'portal-access-message').filter({ hasText: 'Se cerró la sesión del cliente en la pestaña del portal' }).waitFor({ timeout: 10000 });
    check('y el módulo regresa al formulario', await T(page, 'portal-handoff').count() === 0 && await T(page, 'portal-submit').isVisible());
    await page.bringToFront();
    await T(page, 'portal-client').fill('QA01'); await T(page, 'portal-key').fill(k5.body.key);
    const inLogin3 = page.waitForResponse(r => /\/portal\/client\/login$/.test(r.url()));
    await T(page, 'portal-submit').click();
    check('tercer acceso 200', (await inLogin3).status() === 200);
    await T(page, 'portal-handoff-signout').waitFor();
    const hOut = page.waitForResponse(r => /\/portal\/client\/logout$/.test(r.url()));
    await T(page, 'portal-handoff-signout').click();
    check('«Cerrar sesión del cliente» desde el módulo → logout 200', (await hOut).status() === 200);
    await T(page, 'portal-access-message').filter({ hasText: 'Cerraste tu sesión' }).waitFor();
    check('después de cerrar: sin sesión del cliente (401)', (await page.request.get(UI + '/api/v1/portal/client/session')).status() === 401);
    // Respaldo: si el navegador no deja cerrar la pestaña (p. ej., se pegó la dirección en una pestaña con historial), va al
    // inicio del sistema como antes.
    const k5b = await adminWrite('POST', `/api/v1/catalogs/clients/${qa1.id}/portal/key`, {});
    const fb = await context.newPage(); fb.on('pageerror', e => jsErrors.push(String(e)));
    await fb.goto(UI + '/?view=dashboard'); await fb.locator('aside nav button').first().waitFor({ timeout: 20000 });
    const fbIn = await fb.evaluate(async key => {
      const c = await (await fetch('/api/v1/auth/csrf', { credentials: 'same-origin' })).json();
      const r = await fetch('/api/v1/portal/client/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SF-CSRF': c.csrf_token }, body: JSON.stringify({ client: 'QA01', key }) });
      return r.status;
    }, k5b.body.key);
    await fb.goto(UI + '/portal?origen=sistema'); await T(fb, 'client-portal').waitFor({ timeout: 20000 });
    check('respaldo: pestaña con historial (el navegador no la deja cerrar) abierta en el portal', fbIn === 200 && await fb.evaluate(() => history.length) > 1, String(fbIn));
    await T(fb, 'cp-exit').click();
    await fb.waitForURL(u => new URL(u).pathname === '/', { timeout: 15000 });
    const fbHome = fb.locator('aside nav button').filter({ hasText: /Inicio y Dashboard$/ }).first();
    await fbHome.waitFor({ timeout: 20000 });
    check('respaldo: la pestaña va al inicio del sistema («Inicio y Dashboard» activo) y sin la marca', !fb.isClosed() && new URL(fb.url()).pathname === '/'
      && /bg-\[#1a3868\]/.test(await fbHome.getAttribute('class') || '') && await fb.evaluate(() => sessionStorage.getItem('sf_portal_origin')) === null, fb.url());
    await fb.close(); await page.bringToFront();
    const d5 = await adminWrite('POST', `/api/v1/catalogs/clients/${qa1.id}/portal/disable`, { reason: 'Fin de la prueba de la pestaña interna' });
    check('portal de QA01 deshabilitado de nuevo al terminar', d5.status === 200, String(d5.status));
    await page.reload(); await page.locator('nav button').filter({ hasText: /Portal del Cliente$/ }).first().waitFor({ timeout: 15000 });

    // ================= 6) Matriz: «Eliminar» (lógico, sin historial) =================
    const code = `QA-PUI-${RUN}`;
    const c1 = await adminWrite('POST', '/api/v1/catalogs/clients', { code, name: `Cliente Portal UI ${RUN}`, project: 'PRY-PUI', contract_reference: 'CTO-PUI', status: 'active', contacts: [], emails: [], phone: '', repeat_policy: {} });
    check('cliente sintético para eliminar creado (201)', c1.status === 201, JSON.stringify(c1.body).slice(0, 200));
    const delId = c1.body.item?.id || c1.body.id;
    await page.locator('nav button').filter({ hasText: /Clientes$/ }).click();
    await page.getByRole('button', { name: /Matriz de clientes/ }).first().click();
    await page.getByLabel('Buscar en catálogo').fill(code);
    await page.getByRole('row').filter({ hasText: code }).first().waitFor();
    await page.getByRole('row').filter({ hasText: code }).getByTestId('client-delete').click();
    await T(page, 'delete-code').filter({ hasText: code }).waitFor();
    check('diálogo: explica eliminación lógica, número reservado y sin historial', /no se borra ningún dato/i.test(await T(page, 'delete-dialog').innerText()) && !/MariaDB/.test(await T(page, 'delete-dialog').innerText()) && /reservado/.test(await T(page, 'delete-dialog').innerText()));
    check('«Eliminar cliente» deshabilitado hasta escribir el número exacto', await T(page, 'delete-submit').isDisabled());
    await T(page, 'delete-confirm-code').fill(code.toLowerCase());
    check('número con otras mayúsculas no habilita', await T(page, 'delete-submit').isDisabled());
    await T(page, 'delete-confirm-code').fill(code);
    await T(page, 'delete-reason').fill(`Alta de prueba UI ${RUN}`);
    const del = page.waitForResponse(r => r.request().method() === 'DELETE');
    await T(page, 'delete-submit').click();
    const delR = await del;
    check('DELETE con If-Match → 200', delR.status() === 200 && /^"\d+"$/.test(delR.request().headers()['if-match'] || ''));
    await T(page, 'delete-dialog').waitFor({ state: 'detached' });
    await page.waitForTimeout(600);
    check('desaparece de la matriz', await page.getByRole('row').filter({ hasText: code }).count() === 0);
    check('ficha eliminada responde 404 y no aparece en el directorio', (await page.request.get(`${UI}/api/v1/catalogs/clients/${delId}`)).status() === 404 && !(await api('/api/v1/matrix/clients')).items.some(c => c.code === code));
    const sel = await page.getByLabel('Seleccionar por número de cliente').count() ? await page.getByLabel('Seleccionar por número de cliente').locator('option').allTextContents() : [];
    check('tampoco en los selectores de la ficha', !sel.includes(code));

    // Con historial: QA02 tiene requisiciones → 409 y sugerencia «Inactivo»
    await page.getByLabel('Buscar en catálogo').fill('QA02');
    await page.getByRole('row').filter({ hasText: qa2.name }).first().waitFor();
    await page.getByRole('row').filter({ hasText: qa2.name }).getByTestId('client-delete').click();
    await T(page, 'delete-code').filter({ hasText: 'QA02' }).waitFor();
    await T(page, 'delete-confirm-code').fill('QA02');
    const del2 = page.waitForResponse(r => r.request().method() === 'DELETE');
    await T(page, 'delete-submit').click();
    check('cliente con historial → 409 CLIENT_HAS_HISTORY', (await del2).status() === 409);
    await T(page, 'delete-error').waitFor();
    const derr = await T(page, 'delete-error').innerText();
    check('mensaje: tiene historial (requisiciones) y sugiere «Inactivo»', derr.includes('requisiciones') && derr.includes('Inactivo'), derr.slice(0, 200));
    await shot(page, '3_eliminar_historial');
    await T(page, 'delete-open-record').click();
    await T(page, 'form-mode').filter({ hasText: 'Editando QA02' }).waitFor({ timeout: 10000 });
    check('«Abrir ficha» lleva a la ficha para cambiar el estatus', true);
    check('QA02 sigue en el catálogo', (await page.request.get(`${UI}/api/v1/catalogs/clients/${qa2.id}`)).status() === 200);

    // ================= 7) Tarjeta 4: importar Excel y guardar en MariaDB =================
    await page.getByRole('button', { name: /Importar Excel/ }).first().click();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Client number', 'Legal / company name', 'Brand name', 'RFC', 'Email', 'Contact', 'Project', 'Contract number'],
      [`QA-PUI-${RUN}-A`, `Importado UI ${RUN} A`, 'Marca A', 'XAXX010101000', 'a@import.invalid', 'Ana Import', 'PRY-IMP', 'CTO-IMP'],
      [`QA-PUI-${RUN}-B`, `Importado UI ${RUN} B`, '', '', '', '', '', ''],
      ['#MAL', 'Número inválido', '', '', '', '', 'P', 'C'],
      ['qa01', 'Existe', '', '', '', '', 'P', 'C'],
      [`QA-PUI-${RUN}-A`, 'Repetida', '', '', '', '', 'P', 'C'],
      [code, 'Número de un cliente eliminado', '', '', '', '', 'P', 'C'],
    ]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Clientes');
    await page.getByLabel('Archivo de clientes').setInputFiles({ name: `clientes_ui_${RUN}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) });
    await T(page, 'import-preview').waitFor({ timeout: 15000 });
    const outcomes = await T(page, 'import-preview-row').evaluateAll(els => els.map(e => e.dataset.outcome));
    check('vista previa: nuevo, incompleto, inválido, existente, repetido', JSON.stringify(outcomes) === JSON.stringify(['new', 'new_incomplete', 'invalid', 'existing_skip', 'duplicate_in_file', 'new']), outcomes.join());
    check('nota: el portal de los importados queda deshabilitado', (await T(page, 'import-portal-note').innerText()).includes('deshabilitado'));
    await T(page, 'import-save').click();
    check('«Guardar importación» pide confirmación con el resumen', (await T(page, 'import-confirm').innerText()).includes('Se enviarán 6 fila(s)'));
    const imp = page.waitForResponse(r => r.request().method() === 'POST' && /\/catalogs\/clients\/import$/.test(r.url()));
    await T(page, 'import-confirm-yes').click();
    const impR = await imp;
    const impBody = await impR.json();
    check('POST /catalogs/clients/import → 201', impR.status() === 201, JSON.stringify(impBody).slice(0, 300));
    const sent = JSON.parse(impR.request().postData());
    check('se envían celdas tal cual (proyecto vacío sin predeterminado), sin el archivo', sent.rows.length === 6 && sent.rows[1].project === '' && sent.file_name === `clientes_ui_${RUN}.xlsx` && !('file' in sent));
    await T(page, 'import-result').waitFor();
    const res = await T(page, 'import-result-row').evaluateAll(els => els.map(e => e.dataset.outcome));
    check('resultado del servidor por fila (el número del eliminado queda reservado)', JSON.stringify(res) === JSON.stringify(['new', 'new_incomplete', 'invalid', 'existing_skip', 'duplicate_in_file', 'reserved']), res.join());
    check('contadores = respuesta del servidor', impBody.counts.created === 1 && impBody.counts.created_incomplete === 1 && impBody.counts.invalid === 1 && impBody.counts.skipped === 1 && impBody.counts.duplicate_in_file === 1 && impBody.counts.reserved === 1);
    await shot(page, '4_importacion');
    const dir = await api('/api/v1/matrix/clients');
    const ia = dir.items.find(c => c.code === `QA-PUI-${RUN}-A`); const ib = dir.items.find(c => c.code === `QA-PUI-${RUN}-B`);
    check('MariaDB: el nuevo completo queda Activo y el incompleto Inactivo', ia && ib && (await api(`/api/v1/catalogs/clients/${ia.id}`)).item.status === 'active' && (await api(`/api/v1/catalogs/clients/${ib.id}`)).item.status === 'inactive');
    check('MariaDB: portal de los importados deshabilitado', !(await api(`/api/v1/catalogs/clients/${ia.id}/portal`)).item.portal_enabled);
    if (ia) created.push(ia.id); if (ib) created.push(ib.id);
    await page.getByRole('button', { name: /Matriz de clientes/ }).first().click();
    await page.getByLabel('Buscar en catálogo').fill(`QA-PUI-${RUN}-A`);
    await page.getByRole('row').filter({ hasText: `Importado UI ${RUN} A` }).first().waitFor({ timeout: 10000 });
    check('la matriz muestra el cliente importado', true);
    await page.setViewportSize({ width: 390, height: 900 });
    check('sin desbordamiento horizontal en móvil', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await cp.setViewportSize({ width: 390, height: 900 });
    check('/portal sin desbordamiento horizontal en móvil', await cp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  } catch (e) {
    check('flujo E2E sin excepciones', false, String(e.stack || e).slice(0, 600));
    if (SHOTS) { await page.screenshot({ path: `${SHOTS}/clientes_portal_zz_error.png` }).catch(() => {}); await cp.screenshot({ path: `${SHOTS}/clientes_portal_zz_error_cp.png` }).catch(() => {}); }
  }
  // Limpieza sintética: los clientes importados aquí se eliminan lógicamente (no tienen historial).
  for (const id of created) {
    const d = await page.request.get(`${UI}/api/v1/catalogs/clients/${id}`).then(r => r.json()).catch(() => null);
    if (d?.item) await adminWrite('DELETE', `/api/v1/catalogs/clients/${id}`, { code: d.item.code, reason: 'Limpieza de prueba UI' }, { 'If-Match': `"${d.item.version}"` }).catch(() => {});
  }
  check('ninguna otra escritura /api intentada', blocked.length === 0, blocked.join(', '));
  check('sin errores JS', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
  await browser.close();
  const failed = results.filter(r => !r[1]);
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${!ok && d ? `  → ${d}` : ''}`);
  console.log(`\nClientes · portal, eliminar e importar (UI): ${results.length - failed.length}/${results.length} PASS`);
  process.exit(failed.length ? 1 : 0);
})();
