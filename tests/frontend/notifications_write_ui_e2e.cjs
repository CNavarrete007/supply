// Campana · guardado (17 dic 2026, «Habilitar campana», «Solo a quien lo hizo») · E2E de interfaz (Chromium) contra Vite + API +
// MariaDB SINTÉTICAS. ESCRIBE: categorías sintéticas (su notificación propia) y marca notificaciones como leídas. Solo datos sintéticos.
// «Solo lo necesario» (17 dic 2026): los mensajes de las pantallas (Reportes → Exportar CSV) son avisos temporales en la esquina que
// NO se guardan ni cuentan en la campana; cambiar de pestaña o tarjeta (Flujo del Proceso, Contratista, Gestión del Contratista) no
// notifica nada; un registro guardado (categoría) sí llega al instante, también a otra pestaña; «Marcar leída» y «Marcar todas como
// leídas» se guardan en MariaDB; sin la cuenta notifywrite la nota lo explica y no se ofrece marcar como leída.
const { chromium } = require('playwright');
const path = require('path');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
const USER = process.env.SF_USER || 'qa.admin.a@supplyflow.invalid';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1' || !/@supplyflow\.invalid$/.test(USER)) {
  console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y usuario QA (@supplyflow.invalid).'); process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const flat = s => String(s).replace(/\s+/g, ' ').trim();

async function login(page) {
  await page.goto(UI + '/');
  await page.locator('input[type=email]').fill(USER);
  await page.locator('input[type=password]').fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  await page.locator('nav button').first().waitFor({ timeout: 20000 });
}
const badge = async page => (await page.getByTestId('nb-badge').count()) ? Number(flat(await page.getByTestId('nb-badge').innerText())) : 0;

async function exportReport(page) {
  await page.locator('nav button').filter({ hasText: /^.*Reportes$/ }).first().click();
  await page.locator('button[type=submit]').filter({ hasText: 'Generar reporte' }).click();
  const button = page.locator('button').filter({ hasText: 'Exportar CSV' }).first();
  await button.waitFor(); await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent.includes('Exportar CSV') && !b.disabled), null, { timeout: 20000 });
  await button.click();
}
// Guarda (y luego elimina) una categoría sintética desde la página, como cualquier formulario (window.fetch).
const category = (page, op, data) => page.evaluate(async ({ op, data }) => {
  const tok = (await (await fetch('/api/v1/auth/csrf')).json()).csrf_token;
  const h = { 'Content-Type': 'application/json', 'X-SF-CSRF': tok, 'Idempotency-Key': crypto.randomUUID() };
  const r = op === 'create'
    ? await fetch('/api/v1/catalogs/categories', { method: 'POST', headers: h, body: JSON.stringify({ name: data.name, description: 'Categoría sintética de la campana', status: 'active' }) })
    : await fetch(`/api/v1/catalogs/categories/${encodeURIComponent(data.code)}`, { method: 'DELETE', headers: { ...h, 'If-Match': `"${data.version}"` } });
  return { status: r.status, body: await r.json().catch(() => ({})), notice: r.headers.get('X-SF-Notification') };
}, { op, data });

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const posts = [];
  page.on('request', r => { if (r.method() === 'POST' && /\/api\/v1\/notifications/.test(r.url())) posts.push(new URL(r.url()).pathname); });
  const T = id => page.getByTestId(id);
  const api = async q => (await page.request.get(UI + '/api/v1/notifications' + q)).json();
  try {
    await login(page);
    const status = await (await page.request.get(UI + '/api/v1/notifications/write-status')).json();
    check('write-status: guardado habilitado (7 permisos, destinatario = quien lo hizo, solo eventos)', status.enabled === true && status.expected_grants === 7 && status.recipients === 'self' && status.shows === 'events', JSON.stringify(status));
    // Con más de 99 sin leer el contador muestra «99+» y no se vería subir 1: se parte de cero (usuario QA sintético), como en
    // notifications_realtime_ui_e2e (las pruebas de guardado de los demás módulos acumulan notificaciones del usuario QA).
    if ((await api('?page=1&page_size=1')).summary.unread > 90) {
      const tok = (await (await page.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
      const ra = await page.request.post(UI + '/api/v1/notifications/read', { data: { all: true }, headers: { 'X-SF-CSRF': tok } });
      check('línea base: notificaciones del usuario QA marcadas como leídas (tenía más de 90 sin leer)', ra.status() === 200, String(ra.status()));
      await page.reload(); await page.locator('nav button').first().waitFor({ timeout: 20000 });
    }
    await page.waitForTimeout(800);
    const before = await api('?page=1&page_size=1');
    check('contador inicial = no leídas en MariaDB', await badge(page) === before.summary.unread, `${await badge(page)} vs ${before.summary.unread}`);

    // Segunda pestaña con la misma sesión: debe actualizarse sola (BroadcastChannel) sin recargar.
    const page2 = await context.newPage(); page2.on('pageerror', e => jsErrors.push(String(e)));
    await page2.goto(UI + '/'); await page2.locator('nav button').first().waitFor({ timeout: 20000 }); await page2.waitForTimeout(800);

    // 1. Mensaje de una pantalla (Reportes → Exportar CSV): aviso temporal en la esquina; no se guarda ni cuenta en la campana.
    const postsBefore = posts.length;
    await exportReport(page);
    const toast = T('screen-toast').first();
    await toast.waitFor({ timeout: 5000 });
    check('Exportar CSV: aviso temporal en la esquina con el resultado', flat(await toast.innerText()).includes('Exportar CSV') && flat(await toast.innerText()).includes('Se exportaron'), flat(await toast.innerText()));
    await page.waitForTimeout(800);
    check('…sin guardarlo en MariaDB (ningún POST /api/v1/notifications)', posts.length === postsBefore, posts.slice(postsBefore).join(', '));
    const afterCsv = await api('?page=1&page_size=1');
    check('…ni contarlo en la campana (contador y MariaDB sin cambios)', await badge(page) === before.summary.unread && afterCsv.summary.total === before.summary.total, `${await badge(page)} ${JSON.stringify(afterCsv.summary)}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'campana_1_aviso_temporal.png') });
    await page.waitForFunction(() => !document.querySelector('[data-testid="screen-toast"]'), null, { timeout: 7000 }).catch(() => {});
    check('el aviso temporal desaparece solo (≤ 6 s)', await T('screen-toast').count() === 0);

    // 2. Cambiar de pestaña o tarjeta no notifica nada.
    await page.locator('nav button').filter({ hasText: /Flujo del Proceso$/ }).click();
    await page.locator('button').filter({ hasText: 'Rutas especiales' }).first().click(); await page.waitForTimeout(300);
    await page.locator('nav button').filter({ hasText: /^.*Contratista$/ }).first().click(); await page.waitForTimeout(300);
    const ctTabs = page.locator('main button').filter({ hasText: /Matriz de contratistas/ });
    if (await ctTabs.count()) { await ctTabs.first().click(); await page.waitForTimeout(300); }
    await page.locator('nav button').filter({ hasText: /Gestión del Contratista$/ }).first().click(); await page.waitForTimeout(300);
    const gmTab = page.locator('main button').filter({ hasText: /Matriz|Estrategia/ });
    if (await gmTab.count()) { await gmTab.first().click(); await page.waitForTimeout(500); }
    check('navegación (Flujo del Proceso, Contratista, Gestión del Contratista): sin aviso temporal', await T('screen-toast').count() === 0);
    check('…sin cambio en el contador ni escrituras', await badge(page) === before.summary.unread && posts.length === postsBefore, `${await badge(page)} ${posts.slice(postsBefore).join(', ')}`);
    await T('nb-button').click(); await T('nb-panel').waitFor();
    check('la campana ya no tiene «En esta sesión»', await T('nb-local').count() === 0 && !flat(await T('nb-panel').innerText()).includes('En esta sesión'));
    check('nota: solo registrar, actualizar o eliminar y los avisos de flujo; cambiar de pestaña no notifica', flat(await T('nb-note').innerText()).includes('Solo se notifica al registrar, actualizar o eliminar en cada módulo')
      && flat(await T('nb-note').innerText()).includes('cambiar de pestaña no notifican'));
    await page.keyboard.press('Escape');

    // 3. Un registro guardado sí llega al instante (y a la otra pestaña).
    const name = `Campana guardado ${Date.now().toString(36)}`;
    const made = await category(page, 'create', { name });
    check('categoría guardada: 201 con X-SF-Notification', made.status === 201 && !!made.notice, JSON.stringify(made).slice(0, 200));
    await page.waitForTimeout(600);
    check('el contador sube 1 al instante', await badge(page) === before.summary.unread + 1, `${await badge(page)}`);
    await page2.waitForTimeout(1500);
    check('otra pestaña abierta se actualiza sola (sin recargar)', await badge(page2) === before.summary.unread + 1, `${await badge(page2)}`);
    await T('nb-button').click(); await T('nb-panel').waitFor();
    const first = T('nb-item').first();
    await page.waitForFunction(code => document.querySelector('[data-testid="nb-item"]')?.innerText.includes(code), made.body.code, { timeout: 5000 }).catch(() => {});
    check('aparece primero: «Categoría … registrada», «Tu petición · Categorías», no leída', (await first.getAttribute('data-kind')) === 'action' && (await first.getAttribute('data-read')) === '0'
      && flat(await first.innerText()).includes(`Categoría ${made.body.code} registrada`) && flat(await first.innerText()).includes('Tu petición · Categorías'), flat(await first.innerText()).slice(0, 160));
    check('etiqueta «Registro» (alta)', (await first.getAttribute('data-action')) === 'create' && (await first.getByTestId('nb-kind').textContent()) === 'Registro');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'campana_2_registro_guardado.png') });

    // 4. Marcar leída (una).
    const readRes = page.waitForResponse(r => r.url().endsWith('/api/v1/notifications/read') && r.request().method() === 'POST');
    await first.getByTestId('nb-read').click();
    const rr = await readRes; const rb = await rr.json();
    check('«Marcar leída» → POST /notifications/read 200, 1 actualizada', rr.status() === 200 && rb.updated === 1, JSON.stringify(rb));
    await page.waitForTimeout(300);
    check('la notificación queda leída en la lista y sin el botón', (await first.getAttribute('data-read')) === '1' && await first.getByTestId('nb-read').count() === 0);
    check('el contador vuelve al valor inicial', await badge(page) === before.summary.unread && (await api('?page=1&page_size=1')).summary.unread === before.summary.unread, `${await badge(page)}`);
    await page.keyboard.press('Escape');

    // 5. Marcar todas como leídas.
    const gone = await category(page, 'delete', { code: made.body.code, version: made.body.version });
    check('categoría eliminada: 200 con su notificación', gone.status === 200 && !!gone.notice, JSON.stringify(gone).slice(0, 200));
    await page.waitForTimeout(500);
    await T('nb-button').click(); await T('nb-panel').waitFor();
    const allRes = page.waitForResponse(r => r.url().endsWith('/api/v1/notifications/read') && r.request().method() === 'POST');
    await T('nb-read-all').click();
    const ar = await allRes;
    check('«Marcar todas como leídas» → 200 y 0 sin leer en MariaDB', ar.status() === 200 && (await ar.json()).summary.unread === 0);
    await page.waitForTimeout(400);
    check('sin contador y sin botón «Marcar todas»', await page.getByTestId('nb-badge').count() === 0 && await T('nb-read-all').count() === 0);
    check('MariaDB: 0 sin leer', (await api('?status=unread&page=1&page_size=1')).total === 0);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'campana_3_todas_leidas.png') });
    await page.keyboard.press('Escape');
    await page2.close();

    // 6. Sin la cuenta notifywrite: la nota lo explica y no se ofrece marcar como leída; los mensajes de pantalla siguen siendo temporales.
    const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const p3 = await ctx3.newPage(); p3.on('pageerror', e => jsErrors.push(String(e)));
    await ctx3.route('**/api/v1/notifications/write-status', route => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ enabled: false, code: 'NOTIFY_WRITE_NOT_PROVISIONED', expected_grants: 7, missing_grants: [] }) }));
    await login(p3);
    await exportReport(p3);
    await p3.getByTestId('screen-toast').first().waitFor({ timeout: 5000 });
    check('sin cuenta: Exportar CSV muestra su aviso temporal', flat(await p3.getByTestId('screen-toast').first().innerText()).includes('Exportar CSV'));
    await p3.getByTestId('nb-button').click(); await p3.getByTestId('nb-panel').waitFor();
    check('nota: explica que el guardado no está disponible, sin detalles técnicos', flat(await p3.getByTestId('nb-note').innerText()).includes('no está disponible en este equipo') && !/MariaDB|notifywrite/.test(await p3.getByTestId('nb-note').innerText()));
    check('sin «En esta sesión» ni botones «Marcar leída»', await p3.getByTestId('nb-local').count() === 0 && await p3.getByTestId('nb-read').count() === 0);
    if (SHOTS) await p3.screenshot({ path: path.join(SHOTS, 'campana_4_sin_cuenta.png') });
    await ctx3.close();
  } catch (err) {
    check('ejecución sin excepciones', false, String(err).slice(0, 400));
  } finally {
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
    await browser.close();
  }
  const w = Math.max(...results.map(r => r[0].length));
  for (const [nm, ok, dd] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${nm.padEnd(w)}  ${ok ? '' : dd}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nCampana · guardado (UI): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
