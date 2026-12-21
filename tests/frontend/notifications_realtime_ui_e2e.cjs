// Campana en tiempo real (17 dic 2026, «Solo a quien la hizo») · Chromium contra Vite + API + MariaDB.
// ESCRIBE en la base: úsese SOLO en la base sintética (exige SF_SYNTHETIC_WRITES=1). Crea por API una requisición sintética
// "QA-CAMPANA-<RUN>" y la edita desde la interfaz (EDITAR → Guardar requisición).
// Comprueba:
// - una petición hecha fuera de la pestaña aparece por el pulso (cada 3 s) sin recargar, en esta pestaña y en otra sesión del mismo usuario;
// - una por guardado (17 dic 2026): editar desde la interfaz la requisición recién registrada y pulsar «Guardar requisición» crea su
//   propia notificación («… actualizada», «Tu petición · Requisiciones y cambios», ligada y bajo «Hoy») al instante, aquí y en la otra
//   sesión, y la pantalla no guarda un aviso duplicado (ningún POST /api/v1/notifications);
// - el enlace abre el módulo y la marca como leída;
// - un formulario (Clientes, se guarda con «Guardar cliente») llega al instante y cada «Guardar cliente» con cambios suma una notificación.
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
    // El contador muestra «99+»: con más de 99 sin leer no se vería subir. Se parte de cero (usuario QA sintético).
    const ra = await page.request.post(UI + '/api/v1/notifications/read', { data: { all: true }, headers: { 'X-SF-CSRF': await csrf() } });
    check('línea base: todas las notificaciones del usuario QA marcadas como leídas', ra.status() === 200, String(ra.status()));
    // Marcar todo como leído se hizo FUERA de las pestañas (antes del primer pulso): el pulso compara con lo que se muestra y lo corrige.
    const z0 = Date.now();
    let zeroA = -1, zeroB = -1;
    while (Date.now() - z0 < 7000 && (zeroA < 0 || zeroB < 0)) {
      if (zeroA < 0 && await badge(page) === 0) zeroA = Date.now() - z0;
      if (zeroB < 0 && await badge(B.page) === 0) zeroB = Date.now() - z0;
      await page.waitForTimeout(150);
    }
    check('«marcar todas» hecho fuera de las pestañas se refleja en ambas por el pulso (contador en 0, ≤ 7 s)', zeroA >= 0 && zeroB >= 0, `${zeroA} ms / ${zeroB} ms`);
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

    // 2) Petición desde la INTERFAZ: EDITAR → Guardar requisición sobre la requisición recién registrada. Es el mismo registro en la
    //    misma sesión de captura: no se repite la notificación (ni aviso temporal duplicado).
    await page.locator('nav button').filter({ hasText: /Solicitud \/ Requisición$/ }).first().click();
    await page.getByText('Cargando información…').first().waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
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
    check('Guardar requisición: 200 con su propia notificación (no la del alta)', put.status() === 200 && !!nid && nid !== seed.headers()['x-sf-notification']
      && put.headers()['x-sf-notification-status'] === 'saved', `${put.status()} ${put.headers()['x-sf-notification-status']} ${Date.now() - t0} ms`);
    const tUp = await waitBadge(page, a1 + 1, 2500);
    check('la campana suma la edición al instante (≤ 2.5 s)', tUp >= 0, `${tUp} ms`);
    await page.getByText(/Requisición guardada\. Ya aparece en la matriz\./).waitFor({ timeout: 20000 });
    await page.waitForTimeout(3500); // más que un pulso
    check('la otra sesión del mismo usuario también la suma (pulso)', await badge(B.page) === b1 + 1 && await badge(page) === a1 + 1, `${await badge(page)}/${a1} · ${await badge(B.page)}/${b1}`);
    check('sin aviso duplicado: la pantalla no guarda otro (ningún POST /api/v1/notifications)', bellPosts.length === posts0, bellPosts.slice(posts0).join(', '));

    await page.getByTestId('nb-button').click();
    const panel = page.getByTestId('nb-panel'); await panel.waitFor();
    const first = panel.getByTestId('nb-item').first();
    await first.waitFor();
    const firstText = flat(await first.innerText());
    check('primera notificación: «Requisición … actualizada» (la de la edición, arriba de la del alta)', firstText.includes(`Requisición ${FOLIO} actualizada`), firstText.slice(0, 200));
    check('etiqueta «Actualización» en la edición', (await first.getAttribute('data-action')) === 'update' && (await first.getByTestId('nb-kind').textContent()) === 'Actualización');
    check('origen «Tu petición · Requisiciones y cambios» (tipo action)', (await first.getAttribute('data-kind')) === 'action' && firstText.includes('Tu petición · Requisiciones y cambios'), firstText.slice(0, 200));
    check('ligada a la requisición (botón «Requisición FOLIO →»)', (await first.getByTestId('nb-entity').count()) === 1 && flat(await first.getByTestId('nb-entity').innerText()) === `Requisición ${FOLIO} →`);
    const dayLabel = flat(await panel.getByTestId('nb-day-label').first().textContent());
    check('agrupada por fecha: primer encabezado «Hoy»', dayLabel === 'Hoy', dayLabel);
    const days = await panel.getByTestId('nb-day').evaluateAll(ds => ds.map(d => d.getAttribute('data-day')));
    check('encabezados de día únicos y en orden descendente', days.length >= 1 && new Set(days).size === days.length && days.every((d, i) => i === 0 || d <= days[i - 1]), days.join(', '));
    const forFolio = (await panel.getByTestId('nb-item').allInnerTexts()).filter(t => t.includes(FOLIO)).length;
    check('dos notificaciones para esa requisición (alta y edición)', forFolio === 2, String(forFolio));
    check('sin aviso temporal duplicado: la campana ya lo tiene (ni «En esta sesión»)', await page.getByTestId('screen-toast').count() === 0 && await panel.getByTestId('nb-local').count() === 0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/campana_tiempo_real.png`, clip: await panel.boundingBox().then(b => ({ x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 8), width: b.width + 16, height: b.height + 16 })) });

    // 3) El enlace abre el módulo y la marca como leída (MariaDB).
    const unreadBefore = (await (await page.request.get(UI + '/api/v1/notifications/pulse')).json()).summary.unread;
    await first.getByTestId('nb-entity').click();
    await page.waitForTimeout(1500);
    const unreadAfter = (await (await page.request.get(UI + '/api/v1/notifications/pulse')).json()).summary.unread;
    const list = await (await page.request.get(UI + '/api/v1/notifications?page=1&page_size=5')).json();
    check('el enlace la marca como leída en MariaDB', unreadAfter === unreadBefore - 1 && list.items.find(x => x.id === nid)?.is_read === true, `${unreadBefore} → ${unreadAfter}`);

    // 4) Formularios de otros módulos (17 dic 2026): una categoría guardada y eliminada desde la página (window.fetch, como cualquier
    //    pantalla) también llega al instante, con su área.
    await page.keyboard.press('Escape').catch(() => {});
    const c1 = await badge(page);
    const res = await page.evaluate(async ({ name }) => {
      const tok = (await (await fetch('/api/v1/auth/csrf')).json()).csrf_token;
      const h = { 'Content-Type': 'application/json', 'X-SF-CSRF': tok };
      const r1 = await fetch('/api/v1/catalogs/categories', { method: 'POST', headers: { ...h, 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ name, description: 'Categoría sintética de la campana', status: 'active' }) });
      const cat = await r1.json();
      const r2 = await fetch(`/api/v1/catalogs/categories/${encodeURIComponent(cat.code)}`, { method: 'DELETE', headers: { ...h, 'Idempotency-Key': crypto.randomUUID(), 'If-Match': `"${cat.version}"` } });
      return { s1: r1.status, s2: r2.status, code: cat.code, n1: r1.headers.get('X-SF-Notification'), n2: r2.headers.get('X-SF-Notification') };
    }, { name: `Campana UI ${FOLIO}` });
    check('categoría guardada y eliminada desde la página: 201/200 con X-SF-Notification', res.s1 === 201 && res.s2 === 200 && !!res.n1 && !!res.n2, JSON.stringify(res));
    const tCat = await waitBadge(page, c1 + 2, 2500);
    check('la campana suma las dos al instante (≤ 2.5 s)', tCat >= 0, `${tCat} ms`);
    if (!(await page.getByTestId('nb-panel').isVisible().catch(() => false))) await page.getByTestId('nb-button').click();
    const p2 = page.getByTestId('nb-panel'); await p2.waitFor();
    await page.waitForFunction(code => document.querySelector('[data-testid="nb-item"]')?.innerText.includes(code), res.code, { timeout: 6000 }).catch(() => {});
    const cat1 = flat(await p2.getByTestId('nb-item').first().innerText());
    const cat2 = flat(await p2.getByTestId('nb-item').nth(1).innerText());
    check('«Categoría … eliminada» y debajo «… registrada», origen «Tu petición · Categorías»', cat1.includes(`Categoría ${res.code} eliminada`) && cat1.includes('Tu petición · Categorías')
      && cat2.includes(`Categoría ${res.code} registrada`), `${cat1.slice(0, 140)} || ${cat2.slice(0, 140)}`);
    check('etiquetas «Eliminación» y «Registro»', (await p2.getByTestId('nb-item').first().getByTestId('nb-kind').textContent()) === 'Eliminación'
      && (await p2.getByTestId('nb-item').nth(1).getByTestId('nb-kind').textContent()) === 'Registro');
    check('nota al pie: solo registrar, actualizar o eliminar y los avisos de flujo; cada «Guardar» que cambia algo es una notificación', flat(await p2.innerText()).includes('Solo se notifica al registrar, actualizar o eliminar en cada módulo')
      && flat(await p2.innerText()).includes('cada «Guardar» que cambia algo es una notificación') && flat(await p2.innerText()).includes('un reintento o un guardado sin cambios tampoco'));

    // 5) Formulario real: Clientes → «Nuevo cliente» → «Guardar cliente». La campana lo muestra al instante, sin ligarlo al cliente
    //    (así el cliente sigue sin historial y «Eliminar» funciona).
    await page.keyboard.press('Escape').catch(() => {});
    await page.locator('nav button').filter({ hasText: /Clientes$/ }).click();
    await page.getByRole('button', { name: /Nuevo cliente/ }).first().click();
    await page.getByTestId('client-form').waitFor();
    const ccode = `QA-BELL-${RUN}`, cname = `Cliente campana ${RUN}`;
    const c2 = await badge(page);
    const posted = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/catalogs/clients', { timeout: 20000 });
    await page.getByLabel('No. de cliente', { exact: true }).fill(ccode);
    await page.getByLabel('Razón social', { exact: true }).fill(cname);
    await page.getByLabel('Proyecto', { exact: true }).fill('PRY-CAMPANA');
    await page.getByLabel('Número de contrato', { exact: true }).fill('CTR-CAMPANA');
    await page.getByRole('button', { name: 'Guardar cliente' }).click();
    const pc = await posted;
    const createdClient = await pc.json().catch(() => ({}));
    check('«Guardar cliente»: 201 con X-SF-Notification', pc.status() === 201 && !!pc.headers()['x-sf-notification'], `${pc.status()} ${pc.headers()['x-sf-notification-status']}`);
    const tCli = await waitBadge(page, c2 + 1, 2500);
    check('la campana suma el alta del cliente al instante (≤ 2.5 s)', tCli >= 0, `${tCli} ms`);
    await page.getByTestId('nb-button').click();
    const p3 = page.getByTestId('nb-panel'); await p3.waitFor();
    await page.waitForFunction(code => document.querySelector('[data-testid="nb-item"]')?.innerText.includes(code), ccode, { timeout: 6000 }).catch(() => {});
    const cli1 = p3.getByTestId('nb-item').first();
    const cliText = flat(await cli1.innerText());
    check('«Cliente … registrado» con su razón social y origen «Tu petición · Clientes»', cliText.includes(`Cliente ${ccode} registrado`) && cliText.includes(cname) && cliText.includes('Tu petición · Clientes'), cliText.slice(0, 200));
    check('sin enlace al cliente (no cuenta como historial)', (await cli1.getByRole('button', { name: /→/ }).count()) === 0);
    // Una por guardado: cada «Guardar cliente» con cambios suma una notificación «Cliente … actualizado» al instante.
    await page.keyboard.press('Escape').catch(() => {});
    const autoPuts = [];
    const onPut = r => { if (r.request().method() === 'PUT' && new URL(r.url()).pathname === `/api/v1/catalogs/clients/${createdClient.id}`) autoPuts.push(r.headers()['x-sf-notification-status']); };
    page.on('response', onPut);
    const c3 = await badge(page);
    const quick = [];
    const saveAgain = async (label, text) => {
      await page.getByLabel(label, { exact: true }).pressSequentially(text, { delay: 20 });
      const before = await badge(page);
      await page.waitForTimeout(1800); // sin pulsar el botón no se guarda nada
      const put = page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === `/api/v1/catalogs/clients/${createdClient.id}`, { timeout: 15000 });
      await page.getByRole('button', { name: 'Guardar cliente' }).click();
      await put;
      quick.push(await waitBadge(page, before + 1, 2500));
    };
    await saveAgain('Nombre comercial', 'Marca campana');
    await saveAgain('Teléfono', '833-000-1111');
    await saveAgain('Observaciones', 'Captura de prueba de la campana');
    await page.waitForTimeout(3600);
    page.off('response', onPut);
    const cliList = await (await page.request.get(UI + '/api/v1/notifications?page=1&page_size=20')).json();
    const upd = cliList.items.filter(x => x.title === `Cliente ${ccode} actualizado`).length;
    check('«Guardar cliente» 3 veces más: 3 notificaciones «Cliente … actualizado», cada una al instante (≤ 2.5 s)', autoPuts.length === 3 && autoPuts.every(x => x === 'saved')
      && quick.every(t => t >= 0) && await badge(page) === c3 + 3 && upd === 3 && cliList.items.filter(x => x.title.includes(ccode)).length === 4,
      `${autoPuts.join(',')} ${quick.join('/')} ms badge ${await badge(page)}/${c3} actualizados=${upd}`);
    if (SHOTS) {
      await page.getByTestId('nb-button').click();
      await page.waitForTimeout(600);
      const p4 = page.getByTestId('nb-panel');
      await page.screenshot({ path: `${SHOTS}/campana_formulario_cliente.png`, clip: await p4.boundingBox().then(b => ({ x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 8), width: b.width + 16, height: b.height + 16 })) });
      await page.keyboard.press('Escape').catch(() => {});
    }
    // Limpieza sintética: el cliente recién creado se elimina (lógico); con su notificación guardada sigue sin historial.
    const cv = (await (await page.request.get(UI + `/api/v1/catalogs/clients/${createdClient.id}`)).json()).item;
    const del = await page.request.delete(UI + `/api/v1/catalogs/clients/${createdClient.id}`, { data: { code: ccode, reason: 'Limpieza de la prueba de la campana' },
      headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': randomUUID(), 'If-Match': `"${cv.version}"` } });
    check('el cliente se puede eliminar (sin historial) y también notifica', del.status() === 200 && !!del.headers()['x-sf-notification'], `${del.status()} ${(await del.text()).slice(0, 160)}`);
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
