// Campana · guardado (17 dic 2026, «Habilitar campana», «Solo a quien lo hizo») · E2E de interfaz (Chromium) contra Vite + API +
// MariaDB SINTÉTICAS. ESCRIBE: guarda avisos propios del usuario QA y marca notificaciones como leídas. Solo datos sintéticos.
// Comprueba: un aviso real de una pantalla (Reportes → Exportar CSV) se guarda con POST /api/v1/notifications y aparece al instante,
// también en otra pestaña abierta; «Marcar leída» y «Marcar todas como leídas» se guardan en MariaDB; los avisos de navegación no se
// envían; sin la cuenta notifywrite el aviso queda en «En esta sesión» con el motivo y no se ofrece marcar como leída.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/notifications_write_ui_e2e.cjs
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
  const saved = page.waitForResponse(r => r.url().endsWith('/api/v1/notifications') && r.request().method() === 'POST', { timeout: 20000 });
  await button.click();
  return saved;
}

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
    check('write-status: guardado habilitado (7 permisos, destinatario = quien lo hizo)', status.enabled === true && status.expected_grants === 7 && status.recipients === 'self', JSON.stringify(status));
    await page.waitForTimeout(800);
    const before = await api('?page=1&page_size=1');
    check('contador inicial = no leídas en MariaDB', await badge(page) === before.summary.unread, `${await badge(page)} vs ${before.summary.unread}`);

    // Segunda pestaña con la misma sesión: debe actualizarse sola (BroadcastChannel) sin recargar.
    const page2 = await context.newPage(); page2.on('pageerror', e => jsErrors.push(String(e)));
    await page2.goto(UI + '/'); await page2.locator('nav button').first().waitFor({ timeout: 20000 }); await page2.waitForTimeout(800);

    // 1. Aviso real de una pantalla: Reportes → Exportar CSV.
    const res = await exportReport(page);
    const body = await res.json();
    check('Exportar CSV guarda su aviso: POST /api/v1/notifications → 201', res.status() === 201 && body.notification?.type === 'session.info' && body.notification.title === 'Exportar CSV', `${res.status()} ${JSON.stringify(body).slice(0, 200)}`);
    const id = body.notification?.id;
    await page.waitForTimeout(400);
    check('el contador sube 1 al instante', await badge(page) === before.summary.unread + 1, `${await badge(page)}`);
    const after = await api('?page=1&page_size=5');
    check('MariaDB: total +1 y no leídas +1 (sin duplicados)', after.summary.total === before.summary.total + 1 && after.summary.unread === before.summary.unread + 1, JSON.stringify(after.summary));
    check('MariaDB: la notificación es del usuario en sesión, sin documento ligado', after.items[0]?.id === id && after.items[0].entity === null && after.items[0].sender_name && after.items[0].message.startsWith('Se exportaron'), JSON.stringify(after.items[0]).slice(0, 200));
    await page2.waitForTimeout(1500);
    check('otra pestaña abierta se actualiza sola (sin recargar)', await badge(page2) === before.summary.unread + 1, `${await badge(page2)}`);

    await T('nb-button').click(); await T('nb-panel').waitFor();
    const first = T('nb-item').first();
    check('el aviso aparece primero en la campana como «Aviso de tu sesión», no leído', (await first.getAttribute('data-kind')) === 'session' && (await first.getAttribute('data-read')) === '0'
      && flat(await first.innerText()).includes('Exportar CSV') && flat(await first.innerText()).includes('Aviso de tu sesión'));
    check('no queda en «En esta sesión» (ya está en MariaDB)', await T('nb-local').count() === 0);
    check('nota: se guarda en MariaDB y solo tú las ves', flat(await T('nb-note').innerText()).includes('se guardan en MariaDB'));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'campana_1_aviso_guardado.png') });

    // 2. Marcar leída (una).
    const readRes = page.waitForResponse(r => r.url().endsWith('/api/v1/notifications/read') && r.request().method() === 'POST');
    await first.getByTestId('nb-read').click();
    const rr = await readRes; const rb = await rr.json();
    check('«Marcar leída» → POST /notifications/read 200, 1 actualizada', rr.status() === 200 && rb.updated === 1, JSON.stringify(rb));
    await page.waitForTimeout(300);
    check('la notificación queda leída en la lista y sin el botón', (await first.getAttribute('data-read')) === '1' && await first.getByTestId('nb-read').count() === 0);
    const afterRead = await api('?page=1&page_size=1');
    check('MariaDB: no leídas vuelve al valor inicial', afterRead.summary.unread === before.summary.unread, JSON.stringify(afterRead.summary));
    check('el contador baja 1', await badge(page) === before.summary.unread, `${await badge(page)}`);
    await page.keyboard.press('Escape');

    // 3. Aviso de navegación: no se envía a la API y se queda en la sesión.
    const postsBefore = posts.length;
    await page.locator('nav button').filter({ hasText: /Flujo del Proceso$/ }).click();
    await page.locator('button').filter({ hasText: 'Rutas especiales' }).first().click(); await page.waitForTimeout(800);
    check('aviso de navegación (Flujo del Proceso): no se guarda', posts.length === postsBefore, posts.slice(postsBefore).join(', '));
    await T('nb-button').click(); await T('nb-local').waitFor();
    check('…y aparece en «En esta sesión (no se guardan)»', flat(await T('nb-local').innerText()).toLowerCase().includes('en esta sesión (no se guardan)')
      && (await T('nb-local-item').first().getAttribute('data-state')) === 'local');

    // 4. Marcar todas como leídas.
    await page.keyboard.press('Escape');
    await exportReport(page); await page.waitForTimeout(400);
    check('segundo aviso guardado', (await api('?page=1&page_size=1')).summary.unread >= 1);
    await T('nb-button').click(); await T('nb-panel').waitFor();
    const allRes = page.waitForResponse(r => r.url().endsWith('/api/v1/notifications/read') && r.request().method() === 'POST');
    await T('nb-read-all').click();
    const ar = await allRes;
    check('«Marcar todas como leídas» → 200 y 0 sin leer en MariaDB', ar.status() === 200 && (await ar.json()).summary.unread === 0);
    await page.waitForTimeout(400);
    check('sin contador y sin botón «Marcar todas»', await page.getByTestId('nb-badge').count() === 0 && await T('nb-read-all').count() === 0);
    check('MariaDB: 0 sin leer', (await api('?status=unread&page=1&page_size=1')).total === 0);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'campana_2_todas_leidas.png') });
    await page.keyboard.press('Escape');
    await page2.close();

    // 5. Sin la cuenta notifywrite: el aviso queda en la sesión con el motivo; no se ofrece marcar como leída.
    const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const p3 = await ctx3.newPage(); p3.on('pageerror', e => jsErrors.push(String(e)));
    await ctx3.route('**/api/v1/notifications/write-status', route => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ enabled: false, code: 'NOTIFY_WRITE_NOT_PROVISIONED', expected_grants: 7, missing_grants: [] }) }));
    await ctx3.route('**/api/v1/notifications', route => route.request().method() === 'POST'
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOTIFY_WRITE_NOT_PROVISIONED', message: 'El guardado de la campana no está habilitado en este equipo (falta la cuenta notifywrite: overlay compose.supply-notifywrite.yml y su secreto). No se guardó nada.' } }) })
      : route.continue());
    await login(p3);
    const unreadBefore = (await (await p3.request.get(UI + '/api/v1/notifications?page=1&page_size=1')).json()).summary.unread;
    const r3 = await exportReport(p3);
    check('sin cuenta: el servidor responde 503 NOTIFY_WRITE_NOT_PROVISIONED', r3.status() === 503);
    await p3.waitForTimeout(500);
    await p3.getByTestId('nb-button').click(); await p3.getByTestId('nb-local').waitFor();
    const unsaved = p3.getByTestId('nb-local-item').first();
    check('el aviso queda en «En esta sesión» marcado «No se guardó en MariaDB» con el motivo', (await unsaved.getAttribute('data-state')) === 'unsaved'
      && flat(await unsaved.innerText()).includes('No se guardó en MariaDB') && flat(await unsaved.innerText()).includes('no está habilitado'));
    check('cuenta en el contador (MariaDB + sesión)', await badge(p3) === unreadBefore + 1, `${await badge(p3)} vs ${unreadBefore + 1}`);
    check('nota: explica que el guardado no está habilitado (cuenta notifywrite)', flat(await p3.getByTestId('nb-note').innerText()).includes('no está habilitado en este equipo'));
    check('sin botones «Marcar leída» de MariaDB', await p3.getByTestId('nb-read').count() === 0);
    if (SHOTS) await p3.screenshot({ path: path.join(SHOTS, 'campana_3_sin_cuenta.png') });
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
