// Campana en tiempo real (17 dic 2026, «Solo a quien la hizo») · Chromium contra Vite + API + MariaDB.
// ESCRIBE en la base: úsese SOLO en la base sintética (exige SF_SYNTHETIC_WRITES=1). Crea por API una requisición sintética
// "QA-CAMPANA-<RUN>" y la edita desde la interfaz (EDITAR → Guardar requisición).
// Comprueba:
// - una petición hecha fuera de la pestaña aparece por el pulso (cada 3 s) sin recargar, en esta pestaña y en otra sesión del mismo usuario;
// - la petición hecha desde la interfaz aparece AL INSTANTE (cabecera X-SF-Notification) como «Tu petición · Requisiciones y cambios»,
//   ligada a su requisición, bajo el encabezado «Hoy», y la pantalla NO guarda un aviso duplicado (ningún POST /api/v1/notifications);
// - el enlace abre el módulo y la marca como leída.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/notifications_realtime_ui_e2e.cjs
const { chromium } = require('playwright');
const { randomUUID } = require('crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const USER = process.env.SF_USER || 'qa.admin.a@supplyflow.invalid';
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1' || !USER.endsWith('@supplyflow.invalid')) {
  console.error('BLOCKED: solo UI local con base sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y usuario QA.'); process.exit(2);
}
const RUN = randomUUID().slice(0, 6).toUpperCase();
const FOLIO = `QA-CAMPANA-${RUN}`;
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const flat = s => String(s || '').replace(/\s+/g, ' ').trim();

async function login(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(UI + '/');
  await page.locator('input[type=email]').fill(USER);
  await page.locator('input[type=password]').fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  await page.locator('nav button').first().waitFor({ timeout: 20000 });
  await page.getByTestId('nb-button').waitFor({ timeout: 15000 });
  return { context, page, errors };
}
const badge = async page => (await page.getByTestId('nb-badge').count()) ? Number(flat(await page.getByTestId('nb-badge').innerText()).replace('+', '')) : 0;
async function waitBadge(page, expected, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await badge(page) >= expected) return Date.now() - t0; await page.waitForTimeout(150); }
  return -1;
}

(async () => {
  const browser = await chromium.launch();
  const A = await login(browser);
  const B = await login(browser); // otra sesión del mismo usuario (otro contexto: sin BroadcastChannel compartido)
  const page = A.page;
  const bellPosts = [];
  page.on('request', r => { if (r.method() === 'POST' && /\/api\/v1\/notifications(\/read)?$/.test(new URL(r.url()).pathname)) bellPosts.push(new URL(r.url()).pathname); });
  const csrf = async () => (await (await page.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
  try {
    const ws = await (await page.request.get(UI + '/api/v1/notifications/write-status')).json();
    check('guardado de la campana activo (cuenta notifywrite) y pulso de 3 s', ws.enabled === true && ws.pulse_seconds === 3, JSON.stringify(ws).slice(0, 200));
    await page.waitForTimeout(3500); // primer pulso: línea base
    const a0 = await badge(page), b0 = await badge(B.page);

    // 1) Petición hecha FUERA de la pestaña (API directa): llega por el pulso, sin recargar.
    const clients = (await (await page.request.get(UI + '/api/v1/recovery/catalogs')).json()).clients;
    const client = clients.find(c => c.status === 'active' && /^QA/.test(c.code || '')) || clients.find(c => c.status === 'active');
    const body = { folio: FOLIO, client_id: client.id, request_date: '2026-12-17', need_date: '2027-01-15', project: 'PRY-QA-CAMPANA', contract: 'CTO-QA',
      client_reference: 'CAMPANA', priority: 'normal', delivery_place: 'Almacén QA', requester_name: 'Solicitante QA', requester_email: 'campana@cliente.invalid',
      budget: null, currency: 'MXN', description: 'Sintético campana en tiempo real', notes: '', document: null,
      items: [{ id: null, description: 'Partida campana QA', quantity: '3', unit: 'pza', category: 'Servicios' }],
      source: { type: 'Solicitud verbal / llamada', date: '2026-12-17', reference: 'Llamada QA', notes: '', requirement: 'alternative', due_date: '2027-01-31', owner: 'Responsable QA' } };
    const seed = await page.request.post(UI + '/api/v1/recovery/requisitions', { data: body, headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': randomUUID() } });
    check('petición por API: 201 con X-SF-Notification', seed.status() === 201 && !!seed.headers()['x-sf-notification'], `${seed.status()} ${seed.headers()['x-sf-notification-status']}`);
    const created = await seed.json();
    const ta = await waitBadge(page, a0 + 1, 6000), tb = await waitBadge(B.page, b0 + 1, 6000);
    check('esta pestaña la recibe por el pulso sin recargar (≤ 6 s)', ta >= 0, `${ta} ms`);
    check('otra sesión del mismo usuario la recibe por el pulso (≤ 6 s)', tb >= 0, `${tb} ms`);

    // 2) Petición desde la INTERFAZ: EDITAR → Guardar requisición. Debe llegar al instante y sin aviso duplicado.
    await page.locator('nav button').filter({ hasText: /Solicitud \/ Requisición$/ }).first().click();
    await page.getByText('Cargando datos de MariaDB').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await page.getByRole('button', { name: /Sin requisición \/ Regularización/ }).click();
    await page.getByLabel('Buscar solicitud provisional').fill(FOLIO);
    const row = page.getByTestId('reg-row').filter({ hasText: FOLIO });
    await row.waitFor({ timeout: 15000 });
    await row.getByRole('button', { name: 'EDITAR' }).click();
    await page.getByText('Modo edición activo.').waitFor({ timeout: 15000 });
    await page.locator('#rf1-description').fill('Sintético campana en tiempo real (editado)');
    const a1 = await badge(page), b1 = await badge(B.page);
    const posts0 = bellPosts.length;
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(`/api/v1/recovery/requisitions/${created.id}`), { timeout: 20000 });
    await page.getByRole('button', { name: /Guardar requisición/ }).click();
    const put = await saved;
    const t0 = Date.now();
    const nid = put.headers()['x-sf-notification'];
    check('Guardar requisición: 200 con X-SF-Notification', put.status() === 200 && !!nid, `${put.status()} ${put.headers()['x-sf-notification-status']}`);
    const tInstant = await waitBadge(page, a1 + 1, 2500);
    check('la campana se actualiza al instante (≤ 2.5 s, sin esperar el pulso)', tInstant >= 0, `${Date.now() - t0} ms`);
    await page.getByText(/Requisición guardada\. Ya aparece en la matriz\./).waitFor({ timeout: 20000 });
    await page.waitForTimeout(1200);
    check('sin aviso duplicado: la pantalla no guarda otro (ningún POST /api/v1/notifications)', bellPosts.length === posts0, bellPosts.slice(posts0).join(', '));

    await page.getByTestId('nb-button').click();
    const panel = page.getByTestId('nb-panel'); await panel.waitFor();
    const first = panel.getByTestId('nb-item').first();
    await first.waitFor();
    const firstText = flat(await first.innerText());
    check('primera notificación: «Requisición … actualizada» con su versión', firstText.includes(`Requisición ${FOLIO} actualizada`) && /\(versión \d+\)/.test(firstText), firstText.slice(0, 200));
    check('origen «Tu petición · Requisiciones y cambios» (tipo action)', (await first.getAttribute('data-kind')) === 'action' && firstText.includes('Tu petición · Requisiciones y cambios'), firstText.slice(0, 200));
    check('ligada a la requisición (botón «Requisición FOLIO →»)', (await first.getByTestId('nb-entity').count()) === 1 && flat(await first.getByTestId('nb-entity').innerText()) === `Requisición ${FOLIO} →`);
    const dayLabel = flat(await panel.getByTestId('nb-day-label').first().textContent());
    check('agrupada por fecha: primer encabezado «Hoy»', dayLabel === 'Hoy', dayLabel);
    const days = await panel.getByTestId('nb-day').evaluateAll(ds => ds.map(d => d.getAttribute('data-day')));
    check('encabezados de día únicos y en orden descendente', days.length >= 1 && new Set(days).size === days.length && days.every((d, i) => i === 0 || d <= days[i - 1]), days.join(', '));
    const second = flat(await panel.getByTestId('nb-item').nth(1).innerText());
    check('debajo, la de la petición por API («Requisición … registrada»)', second.includes(`Requisición ${FOLIO} registrada`), second.slice(0, 160));
    check('no aparece en «En esta sesión (no se guardan)»', !(await panel.getByTestId('nb-local-item').filter({ hasText: FOLIO }).count()));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/campana_tiempo_real.png`, clip: await panel.boundingBox().then(b => ({ x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 8), width: b.width + 16, height: b.height + 16 })) });
    const tb2 = await waitBadge(B.page, b1 + 1, 6000);
    check('la otra sesión también la recibe (pulso)', tb2 >= 0, `${tb2} ms`);

    // 3) El enlace abre el módulo y la marca como leída (MariaDB).
    const unreadBefore = (await (await page.request.get(UI + '/api/v1/notifications/pulse')).json()).summary.unread;
    await first.getByTestId('nb-entity').click();
    await page.waitForTimeout(1500);
    const unreadAfter = (await (await page.request.get(UI + '/api/v1/notifications/pulse')).json()).summary.unread;
    const list = await (await page.request.get(UI + '/api/v1/notifications?page=1&page_size=5')).json();
    check('el enlace la marca como leída en MariaDB', unreadAfter === unreadBefore - 1 && list.items.find(x => x.id === nid)?.is_read === true, `${unreadBefore} → ${unreadAfter}`);
    check('sin errores de JavaScript', A.errors.length === 0 && B.errors.length === 0, [...A.errors, ...B.errors].join(' | ').slice(0, 300));
  } catch (e) {
    check('flujo sin excepción', false, String(e && e.stack || e).slice(0, 400));
  } finally {
    await browser.close();
  }
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || !d ? '' : `  → ${d}`}`);
  const passed = results.filter(r => r[1]).length;
  console.log(`\nCampana en tiempo real (UI): ${passed}/${results.length} PASS`);
  process.exit(passed === results.length ? 0 : 1);
})();
