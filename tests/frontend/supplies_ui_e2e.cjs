// Suministros de proveedores · E2E de interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS. Solo lectura: toda
// petición /api que no sea GET (salvo login/logout) se aborta y hace fallar la prueba. Los valores esperados se
// calculan desde la API (requiere suministros sintéticos de PRV-QA-02, PRV-QA-03 y PRV-QA-07).
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... [SF_SHOTS=<dir>] node tests/frontend/supplies_ui_e2e.cjs
const { chromium } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD) { console.error('BLOCKED: solo UI local sintética y SF_QA_PASSWORD.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const writes = [];
  await context.route('**/api/**', route => {
    const r = route.request();
    if (r.method() === 'GET' || /\/api\/v1\/auth\/(login|logout)$/.test(r.url())) return route.continue();
    writes.push(`${r.method()} ${new URL(r.url()).pathname}`); return route.abort('blockedbyclient');
  });
  await stubBell(context); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await page.request.get(UI + p)).json();
    const head = await api('/api/v1/catalogs/supplier-offerings?page=1&page_size=50');
    const aceros = head.summary.suppliers.find(s => s.code === 'PRV-QA-02');

    const first = page.waitForResponse(r => /\/api\/v1\/catalogs\/supplier-offerings\?page=1&page_size=25/.test(r.url()));
    await page.locator('nav button').filter({ hasText: /Suministros de proveedores$/ }).click();
    check('matriz consulta suministros (200)', (await first).status() === 200);
    check('sin aviso de "pendiente de integración" ni el aviso amarillo superior (retirado a petición del usuario, 17 dic 2026)', await page.getByText('Módulo pendiente de integración').count() === 0
      && await page.getByText(/El alta y la edición de suministros se guardan/).count() === 0);
    for (const t of ['Registro de suministro', 'Matriz de suministros', 'Resumen comercial']) check(`tarjeta "${t}" visible`, await page.getByRole('button', { name: new RegExp(t) }).first().isVisible());
    // Diseño: primero las tarjetas por proveedor; la tabla se abre desde una tarjeta (o búsqueda/filtros).
    await page.getByTestId('supplier-cards').waitFor();
    await page.getByTestId('matrix-footer').filter({ hasText: `${head.total} suministros encontrados.` }).waitFor();
    check('tabla cerrada hasta abrir una tarjeta; pie con total y "Matriz optimizada"', await page.getByTestId('offerings-table').count() === 0 && (await page.getByTestId('matrix-footer').innerText()).includes('Matriz optimizada'));
    const allCard = page.getByRole('button', { name: /Todos los proveedores/ }).last();
    const allTxt = (await allCard.innerText()).replace(/\s+/g, ' ');
    check('tarjeta "Todos los proveedores": avatar TOD, Vista general y "Abrir todos"', allTxt.startsWith('TOD Todos los proveedores Vista general') && allTxt.includes('Abrir todos'), allTxt);
    check('opciones fijas de estatus del diseño', (await page.getByLabel('Estatus').locator('option').allTextContents()).join('|') === 'Todos los estatus|Activo|Inactivo|No disponible');
    await allCard.click();
    await page.getByTestId('offerings-table').waitFor();
    await page.getByText(`${head.total} registros mostrados`).waitFor();
    check('"Abrir todos" abre la tabla con título y conteo', (await page.getByTestId('offerings-table').innerText()).includes('Todos los proveedores'));
    check('tarjeta "Vista general" con totales reales', (await page.getByRole('button', { name: /Vista general/ }).innerText()).replace(/\s+/g, ' ').includes(`${head.summary.total} Registros`));
    const card = page.getByRole('button', { name: new RegExp(aceros.name) });
    const cardTxt = (await card.innerText()).replace(/\s+/g, ' ');
    check('tarjeta por proveedor (avatar, Proveedor · número, registros/activos/otros, Abrir proveedor)', cardTxt.includes(`${aceros.total} Registros ${aceros.active} Activos ${aceros.total - aceros.active} Otros`) && cardTxt.startsWith('AS ' + aceros.name) && cardTxt.includes(`Proveedor · ${aceros.code}`) && cardTxt.includes('Abrir proveedor'), cardTxt);
    const row = page.getByRole('row').filter({ hasText: 'Placa A36' });
    const rt = (await row.innerText()).replace(/\s+/g, ' ');
    check('fila con tipo, categoría, marca, entrega, crédito y estatus reales', ['Aceros Sintéticos del Norte', 'Producto', 'Materiales', 'AceroQA', '5 días hábiles', 'Crédito · 30 días', 'Activo'].every(x => rt.includes(x)), rt);
    check('"Nuevo suministro" habilitado', await page.getByRole('button', { name: /Nuevo suministro/ }).isEnabled());
    await shot(page, 'suministros_1_matriz');
    const byCard = page.waitForResponse(r => new RegExp(`supplier=${aceros.id}`).test(r.url()));
    await card.click();
    check('tarjeta filtra por proveedor en el servidor (200)', (await byCard).status() === 200);
    await page.getByText(`${aceros.total} registros mostrados`).waitFor();
    check('solo suministros del proveedor', await page.getByRole('row').filter({ hasText: 'Manómetro' }).count() === 0);
    check('título de la tabla con el proveedor abierto', (await page.getByTestId('offerings-table').innerText()).includes(aceros.name));
    await page.getByRole('button', { name: 'Cerrar matriz' }).click();
    check('✕ cierra la tabla', await page.getByTestId('offerings-table').count() === 0);
    await page.getByRole('button', { name: /Todos los proveedores/ }).last().click();
    const stResp = page.waitForResponse(r => /status=unavailable/.test(r.url()));
    await page.getByLabel('Estatus').selectOption('unavailable');
    check('filtro de estatus en el servidor (200)', (await stResp).status() === 200);
    const unavailable = (await api('/api/v1/catalogs/supplier-offerings?page=1&page_size=1&q=&status=unavailable&supplier=all')).total;
    await page.getByText(`${unavailable} registros mostrados`).waitFor();
    check('estatus "No disponible" traducido', (await page.getByRole('row').filter({ hasText: 'Compresor 5 HP' }).innerText()).includes('No disponible'));
    await page.getByLabel('Estatus').selectOption('all');
    const qResp = page.waitForResponse(r => /q=termopar/i.test(r.url()));
    await page.getByLabel('Buscar suministros').fill('termopar');
    check('búsqueda en el servidor (200)', (await qResp).status() === 200);
    await page.getByText('1 registros mostrados').waitFor();
    await page.getByLabel('Buscar suministros').fill('');
    await page.getByText(`${head.total} registros mostrados`).waitFor();

    // Ficha desde la matriz
    await page.getByRole('row').filter({ hasText: 'Placa A36' }).getByRole('button', { name: /^Ver$/ }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=offering-form] input')].some(i => i.value === 'A36-1/4'));
    const vals = await page.getByTestId('offering-form').locator('input, textarea, select').evaluateAll(els => els.map(e => (e.tagName === 'SELECT' ? (e.selectedOptions[0]?.textContent || '').trim() : e.value)));
    check('ficha con datos reales', ['Producto', 'Materiales', 'AceroQA', 'A36-1/4', '5', 'Días hábiles', 'Crédito', '30', 'MXN', '1 tonelada', '2026-12-31', 'Nacional', 'Activo'].every(x => vals.includes(x)), vals.join(' | '));
    check('banner "precios únicamente mediante cotización"; ficha editable y guardar habilitado', await page.getByText(/Precios únicamente mediante cotización/).isVisible() && await page.getByRole('button', { name: /Guardar suministro/ }).isEnabled() && await page.getByTestId('offering-form').locator('input[readonly], textarea[readonly]').count() === 0);
    await shot(page, 'suministros_2_ficha');

    // Resumen comercial
    await page.getByRole('button', { name: /Resumen comercial/ }).first().click();
    await page.getByLabel('Proveedor del resumen').selectOption(aceros.id);
    const sum = page.getByTestId('commercial-summary');
    await sum.getByText('Suministros registrados').waitFor();
    const kpi = async l => (await sum.getByText(l, { exact: true }).locator('xpath=preceding-sibling::span[1]').innerText()).trim();
    const sup = (await api(`/api/v1/catalogs/suppliers/${aceros.id}`)).item;
    check('KPIs: registrados, categorías, entrega promedio (solo días), crédito y calificación', await kpi('Suministros registrados') === String(aceros.total) && await kpi('Categorías') === '2' && await kpi('Entrega promedio') === '4' && await kpi('Días de crédito habitual') === String(sup.credit_days) && Number(await kpi('Calificación')) === Number(sup.rating),
      `${await kpi('Suministros registrados')}|${await kpi('Categorías')}|${await kpi('Entrega promedio')}|${await kpi('Días de crédito habitual')}|${await kpi('Calificación')}`);
    const st = await sum.innerText();
    const line = label => (st.split('\n').find(l => l.startsWith(label)) || '');
    const same = (text, list) => text.split(': ')[1]?.split(' / ').sort().join('|') === [...list].sort().join('|');
    check('detalle: moneda, entrega y crédito habituales, tipos de crédito y cobertura', line('Moneda habitual:') === `Moneda habitual: ${sup.currency}` && line('Crédito habitual:').includes(`${sup.credit_days} días`)
      && same(line('Tipos de crédito:'), ['Crédito', 'Contado']) && same(line('Cobertura:'), ['Nacional', 'Tamaulipas']) && st.includes('2 de 3 con tiempo en días'), st.split('\n').slice(-12).join(' | '));
    await shot(page, 'suministros_3_resumen');

    check('sin escrituras a la API', writes.length === 0, writes.join(', '));
    check('sin errores JavaScript', jsErrors.length === 0, jsErrors.join(' | '));
  } catch (e) {
    check('flujo sin excepción', false, e.stack || String(e));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/suministros_zz_error.png` }).catch(() => {});
  } finally { await browser.close(); }
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nSuministros UI: ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
