// Portal del Cliente · pestaña interna (solo el acceso real del cliente) y vista del cliente en la pestaña nueva · E2E de interfaz
// (Chromium) contra Vite + API + MariaDB SINTÉTICAS (SF_SYNTHETIC_WRITES=1: genera una clave del portal para un cliente sintético).
// - El módulo muestra solo el acceso (sin los avisos «Dirección para tus clientes» ni «Vista previa interna», retirados el 17 dic 2026).
// - Una clave incorrecta se rechaza con un mensaje genérico; con la clave correcta el portal se abre en OTRA pestaña con los datos del
//   cliente, y se comparan con lo que el servidor entrega a esa sesión (/api/v1/portal/client/me, /requisitions/{id}, /quotes/{id}).
// - «Cerrar sesión» en esa pestaña (abierta desde el sistema) cierra la sesión del cliente y regresa al inicio del sistema (/).
// Solo se permiten estas escrituras: inicio/cierre de sesión interno, acceso/cierre del cliente y generar/deshabilitar la clave del
// cliente sintético elegido (al terminar se deja como estaba si estaba deshabilitado). Cualquier otra se aborta y se reporta.
// El flujo completo de la clave (regenerar, deshabilitar, pestaña bloqueada) está en clients_portal_ui_e2e.cjs.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/portal_ui_e2e.cjs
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
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const money = v => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const WRONG_KEY = 'clave-sintetica-e2e-QA';
const ALLOWED = [
  ['POST', /^\/api\/v1\/auth\/(login|logout)$/],
  ['POST', /^\/api\/v1\/portal\/client\/(login|logout)$/],
  ['POST', /^\/api\/v1\/catalogs\/clients\/[0-9a-f-]{36}\/portal\/(key|disable)$/],
];

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 2200 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  // Transición al abrir el módulo: anota si llegó a verse la tarjeta del portal con «Comprobando sesión segura...» (antes de
  // 21 dic 2026 aparecía un momento) y si se usó el espacio vacío de la comprobación.
  await page.addInitScript(() => {
    window.__sfModule = { cardChecking: 0, blankChecking: 0 };
    const look = () => {
      if (document.querySelector('[data-testid="portal-login"] [data-testid="portal-checking"]')) window.__sfModule.cardChecking += 1;
      if (document.querySelector('[data-testid="portal-module-checking"]')) window.__sfModule.blankChecking += 1;
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
  });
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const consoleLines = []; page.on('console', m => consoleLines.push(m.text()));
  const blocked = []; const bodies = []; const tabPaths = [];
  await context.route('**/api/**', route => {
    const r = route.request(); const p = new URL(r.url()).pathname;
    let fromTab = false; try { fromTab = !!r.frame()?.page() && r.frame().page() !== page; } catch { fromTab = false; }
    if (fromTab) tabPaths.push(`${r.method()} ${p}`);
    if (r.postData()) bodies.push(r.postData());
    if (r.method() === 'GET' || ALLOWED.some(([m, re]) => m === r.method() && re.test(p))) return route.continue();
    blocked.push(`${r.method()} ${p}`); return route.abort('blockedbyclient');
  });
  await stubBell(context); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
  const T = (pg, id) => pg.getByTestId(id);
  const shot = async (pg, n) => { if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, `portal_${n}.png`), fullPage: true }); };
  const api = async p => (await page.request.get(UI + p)).json();
  const adminWrite = async (p, data) => {
    const csrf = (await (await page.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const r = await page.request.post(UI + p, { headers: { 'Content-Type': 'application/json', 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID() }, data });
    return { status: r.status(), body: await r.json().catch(() => ({})) };
  };
  let chosen = null; let wasEnabled = true; let tab = null;
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });

    // ---- Módulo: solo el acceso, sin avisos; una clave incorrecta se rechaza con un mensaje genérico ----
    await page.locator('nav button').filter({ hasText: /Portal del Cliente$/ }).click();
    await T(page, 'portal-access-badge').waitFor();
    await T(page, 'portal-submit').waitFor();
    const seenModule = await page.evaluate(() => window.__sfModule);
    check('al abrir el módulo no aparece la tarjeta del portal mientras se comprueba la sesión (solo el espacio vacío)', seenModule.cardChecking === 0 && seenModule.blankChecking > 0
      && await T(page, 'portal-module-checking').count() === 0, JSON.stringify(seenModule));
    check('módulo: insignia «Acceso seguro de clientes» y sin aviso genérico', (await T(page, 'portal-access-badge').innerText()).includes('Acceso seguro') && !(await page.locator('main').innerText()).includes('Módulo pendiente de integración'));
    check('módulo: sin los avisos «Dirección para tus clientes» ni «Vista previa interna»', await T(page, 'portal-public-address').count() === 0 && await T(page, 'portal-preview-open').count() === 0
      && !/Dirección para tus clientes|Vista previa interna|Abrir vista previa/.test(await page.locator('main').innerText()));
    await T(page, 'portal-client').fill('QA01');
    await T(page, 'portal-key').fill(WRONG_KEY);
    const pagesBefore = context.pages().length;
    const loginResp = page.waitForResponse(r => /\/api\/v1\/portal\/client\/login$/.test(r.url()));
    await T(page, 'portal-submit').click();
    check('clave incorrecta → 401 (POST /portal/client/login)', (await loginResp).status() === 401);
    await T(page, 'portal-access-message').waitFor();
    check('mensaje genérico, la clave se borra del campo y no se abre ninguna pestaña', (await T(page, 'portal-access-message').innerText()).includes('Número de cliente o clave incorrectos') && await T(page, 'portal-key').inputValue() === '' && context.pages().length === pagesBefore);
    check('la clave incorrecta no aparece en consola y solo viaja en el inicio de sesión', !consoleLines.some(l => l.includes(WRONG_KEY)) && bodies.filter(b => b.includes(WRONG_KEY)).length === 1);
    await shot(page, '1_acceso');

    // ---- Cliente sintético con más documentos: se le genera una clave (base desechable) ----
    const list = await api('/api/v1/portal/preview/clients');
    let best = null;
    for (const c of list.items.filter(x => x.requisitions > 0)) {
      const detail = await api(`/api/v1/catalogs/clients/${c.id}`);
      if (detail.item?.status !== 'active') continue;
      const o = await api(`/api/v1/portal/preview/clients/${c.id}`);
      for (const r of o.requisitions) {
        const score = (r.quotes.length ? 1 : 0) + (r.purchase_orders.length ? 1 : 0) + (r.receipts.length ? 1 : 0) + (r.deliveries.length ? 1 : 0) + (r.invoices.length ? 1 : 0);
        if (!best || score > best.score) best = { score, client: c, r };
      }
    }
    check('hay un cliente activo con requisiciones en la base sintética', !!best);
    chosen = best.client;
    wasEnabled = !!(await api(`/api/v1/catalogs/clients/${chosen.id}/portal`)).item?.portal_enabled;
    const k = await adminWrite(`/api/v1/catalogs/clients/${chosen.id}/portal/key`, {});
    check('clave del portal generada para el cliente sintético (201)', k.status === 201 && /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(k.body.key || ''), String(k.status));

    // ---- Acceso correcto desde el módulo: el portal se abre en otra pestaña con los datos del cliente ----
    await T(page, 'portal-client').fill(chosen.code); await T(page, 'portal-key').fill(k.body.key);
    const tabEv = context.waitForEvent('page', { timeout: 15000 });
    await T(page, 'portal-submit').click();
    tab = await tabEv;
    tab.on('pageerror', e => jsErrors.push(String(e)));
    await tab.setViewportSize({ width: 1440, height: 2200 });
    await T(tab, 'client-portal').waitFor({ timeout: 20000 });
    check('se abre otra pestaña en /portal con la vista del cliente', new URL(tab.url()).pathname === '/portal' && (await T(tab, 'cp-session-client').innerText()).includes(chosen.code));
    await T(page, 'portal-handoff').waitFor();
    check('el módulo no muestra los datos del cliente, solo «abierto en otra pestaña»', await T(page, 'client-portal').count() === 0 && /abierto en otra pestaña/.test(await T(page, 'portal-handoff').innerText()));
    const tget = async p => (await tab.request.get(UI + p)).json();
    const o = await tget('/api/v1/portal/client/me');
    check('insignia y aviso del acceso del cliente (solo consulta, sesión segura)', (await T(tab, 'cp-badge').innerText()).includes('solo consulta') && (await T(tab, 'cp-alert').innerText()).includes('Sesión segura'));
    check('sin selector de clientes: solo sus datos', await T(tab, 'cp-client').count() === 0 && flat(await T(tab, 'cp-client-name').innerText()) === (o.client.brand_name || o.client.name));
    const r = o.requisitions.find(x => x.id === best.r.id) || o.requisitions[0];
    await T(tab, 'cp-requisition').selectOption(r.id);
    await tab.waitForTimeout(400);
    await shot(tab, '2_cliente');
    const mt = (await T(tab, 'cp-metric').allInnerTexts()).map(t => flat(t).split(' ')[0]);
    check('métricas del cliente = /me', JSON.stringify(mt) === JSON.stringify([o.metrics.total, o.metrics.in_progress, o.metrics.closed, o.metrics.avg_progress === null ? '—' : `${o.metrics.avg_progress}%`, o.metrics.pending_delivery, o.metrics.pending_invoice].map(String)));
    const steps = await T(tab, 'cp-step').evaluateAll(els => els.map(e => e.dataset.status));
    check('8 etapas: completadas, actual y pendientes según la etapa del servidor', steps.length === 8 && (r.stage ? steps.every((s, i) => s === (i + 1 < r.stage ? 'completed' : i + 1 === r.stage ? 'current' : 'pending')) : steps.every(s => s === 'pending')));
    check('avance = progreso de la política (Matriz de requisiciones)', flat(await T(tab, 'cp-progress').innerText()) === (r.stage ? `${r.progress}%` : '—'));
    check('cotizaciones enviadas al cliente = /me', await T(tab, 'cp-quote').count() === r.quotes.length);
    const poText = r.purchase_orders.length ? flat(await T(tab, 'cp-doc-5').innerText()) : '';
    check('OC: folio, fechas y estatus; sin proveedor ni montos', r.purchase_orders.every(p => poText.includes(p.folio) && poText.includes(p.status)) && !/Proveedor:|Monto:/.test(poText));
    const docs = flat(await tab.locator('[data-testid^="cp-doc-"]').allInnerTexts().then(a => a.join(' ')));
    check('recepciones, entregas y facturas = /me', r.receipts.every(x => docs.includes(x.folio)) && r.deliveries.every(x => docs.includes(x.folio)) && r.invoices.every(x => docs.includes(x.folio)));
    const ph = { receipt: r.receipts.reduce((n, x) => n + x.photos, 0), delivery: r.deliveries.reduce((n, x) => n + x.photos, 0) };
    check('fotografías = /me', flat(await T(tab, 'cp-photos-receipt').innerText()).endsWith(String(ph.receipt)) && flat(await T(tab, 'cp-photos-delivery').innerText()).endsWith(String(ph.delivery)));
    check('firma de enterado: no disponible en el portal (solo consulta)', r.invoices.length ? (await T(tab, 'cp-signature').innerText()).includes('no está disponible') : (await T(tab, 'cp-signature').innerText()).includes('aún no ha sido cargada'));
    if (r.quotes.length) {
      const q = r.quotes[0];
      const doc = await tget(`/api/v1/portal/client/quotes/${q.id}`);
      await T(tab, 'cp-quote-open').first().click();
      await tab.locator('#printable-doc').waitFor();
      await shot(tab, '3_cotizacion');
      const d = flat(await tab.locator('#printable-doc').innerText());
      check('formato de cotización: folio, partidas y total guardado', d.includes(q.folio) && doc.items.every(i => d.includes(i.description)) && d.includes(`${doc.quote.currency} ${money(doc.quote.total_amount)}`));
      check('formato de cotización: sin banner de terceros si no hay terceros', (Number(doc.quote.third_party_total_amount) > 0) === d.includes('THIRD PARTY PAYMENT'));
      await T(tab, 'cp-modal').getByRole('button', { name: /Cerrar/ }).first().click();
    }
    const rd = await tget(`/api/v1/portal/client/requisitions/${r.id}`);
    await T(tab, 'cp-action-1').click();
    await T(tab, 'cp-req-doc').waitFor();
    check('Abrir solicitud: partidas = /requisitions/{id}', await T(tab, 'cp-req-item').count() === rd.items.length);
    await T(tab, 'cp-modal').getByRole('button', { name: /Cerrar/ }).first().click();
    await T(tab, 'cp-action-7').click();
    await T(tab, 'cp-modal').waitFor();
    check('Ver evidencia (entrega): conteo de fotografías', (await T(tab, 'cp-modal').innerText()).includes(`${ph.delivery} fotografía(s)`));
    await T(tab, 'cp-modal').getByRole('button', { name: /Cerrar/ }).first().click();
    const unm = o.requisitions.find(y => y.stage === null);
    if (unm) {
      await T(tab, 'cp-requisition').selectOption(unm.id); await tab.waitForTimeout(300);
      check('sin etapa inferida: aviso y todas las etapas pendientes', await T(tab, 'cp-no-stage').count() === 1 && (await T(tab, 'cp-step').evaluateAll(els => els.every(e => e.dataset.status === 'pending'))));
    }
    check('la pestaña del cliente solo consulta el portal del cliente (nunca la vista previa ni módulos internos)', !tabPaths.some(p => /\/portal\/preview|\/catalogs\/|\/matrix\/|\/auth\/me/.test(p)), tabPaths.filter(p => !/\/portal\/client\/|\/auth\/csrf/.test(p)).join(', '));

    await tab.locator('[data-testid="client-portal"] strong').filter({ hasText: 'English' }).click(); await tab.waitForTimeout(200);
    check('idioma inglés en la vista del cliente', (await T(tab, 'cp-badge').innerText()).includes('read-only'));
    const emails = ((await tab.locator('body').innerText()).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).filter(e => !/\.invalid$|@grupogerez\.com$/i.test(e));
    check('sin datos escritos en el código (solo correos sintéticos o de la empresa)', emails.length === 0, emails.join(', '));
    await tab.setViewportSize({ width: 390, height: 900 });
    check('móvil: la vista del cliente sin desbordamiento horizontal', await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    const out = tab.waitForResponse(x => /\/portal\/client\/logout$/.test(x.url()));
    const tabClosed = tab.waitForEvent('close', { timeout: 15000 }).then(() => true, () => false);
    const pagesOpen = context.pages().length;
    await T(tab, 'cp-exit').click();
    check('«Sign out» en la pestaña del cliente cierra la sesión (200)', (await out).status() === 200);
    check('la pestaña abierta desde el sistema se cierra sola (no se queda como otra pestaña del sistema)', await tabClosed && tab.isClosed() && context.pages().length === pagesOpen - 1);
    check('sin sesión del cliente después de cerrar (401)', (await page.request.get(UI + '/api/v1/portal/client/session')).status() === 401);
    // Sin evento «focus»: el módulo se entera por el aviso entre pestañas y regresa al formulario.
    await T(page, 'portal-submit').waitFor({ timeout: 10000 });
    check('el módulo regresa al formulario al instante con «Se cerró la sesión del cliente…»', await T(page, 'portal-handoff').count() === 0
      && (await T(page, 'portal-access-message').innerText()).includes('Se cerró la sesión del cliente en la pestaña del portal'));
    await page.setViewportSize({ width: 390, height: 900 });
    check('móvil: el módulo vuelve al acceso y sin desbordamiento horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  } catch (err) {
    check('ejecución sin excepciones', false, String(err).slice(0, 400));
    if (SHOTS) { await page.screenshot({ path: path.join(SHOTS, 'portal_zz_error.png') }).catch(() => {}); if (tab) await tab.screenshot({ path: path.join(SHOTS, 'portal_zz_error_tab.png') }).catch(() => {}); }
  } finally {
    if (chosen && !wasEnabled) {
      const d = await adminWrite(`/api/v1/catalogs/clients/${chosen.id}/portal/disable`, { reason: 'Fin de la prueba UI del portal' }).catch(() => ({ status: 0 }));
      check('el portal del cliente sintético vuelve a quedar deshabilitado', d.status === 200, String(d.status));
    }
    check('ninguna otra escritura a la API', blocked.length === 0, blocked.join(', '));
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
    await browser.close();
  }
  const w = Math.max(...results.map(x => x[0].length));
  for (const [nm, ok, dd] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${nm.padEnd(w)}  ${ok ? '' : dd}`);
  const failed = results.filter(x => !x[1]).length;
  console.log(`\nPortal del Cliente (UI): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
