// Proveedores · matriz · «ELIMINAR» (eliminación lógica, solo sin historial) · E2E de interfaz (Chromium) contra Vite + API +
// MariaDB SINTÉTICAS (17 dic 2026). Escribe SOLO proveedores QA-SDUI-* creados aquí (uno queda con un suministro registrado, es
// decir, con historial, y no se puede eliminar). Desde el navegador solo se permite DELETE /api/v1/catalogs/suppliers/{id};
// cualquier otra escritura /api se aborta y hace fallar la prueba.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/suppliers_delete_ui_e2e.cjs
const { chromium } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');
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
const supplierBody = code => ({ code, name: `Proveedor UI ${code}`, tax_id: 'XAXX010101000', supplier_key: `CLAVE-${code}`, contacts: ['Rosa QA'], emails: ['rosa@prov.invalid'],
  phones: ['81-1000-2000'], category: 'Materiales', status: 'authorized', currency: 'MXN', credit_type: 'Crédito', credit_days: 30, lead_time_value: 5,
  lead_time_unit: 'días hábiles', rating: 80, document_notes: '', notes: 'Alta sintética (prueba UI de eliminar)' });
const offeringBody = (supplierId, name) => ({ supplier_id: supplierId, name, type: 'product', category: 'Materiales', brand: 'MarcaQA', model: 'MOD-1',
  description: 'Suministro sintético', lead_time_value: 5, lead_time_unit: 'días hábiles', credit_type: 'Crédito', credit_days: 30, currency: 'MXN',
  minimum_order: '10 piezas', valid_until: '2027-06-30', coverage: 'Nacional', status: 'active', notes: 'Alta sintética' });

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const blocked = []; const deletes = [];
  await context.route('**/api/**', route => {
    const r = route.request(); const path = new URL(r.url()).pathname;
    if (r.method() === 'GET' || /^\/api\/v1\/auth\/(login|logout)$/.test(path)) return route.continue();
    if (r.method() === 'DELETE' && /^\/api\/v1\/catalogs\/suppliers\/[0-9a-f-]{36}$/.test(path)) { deletes.push(path); return route.continue(); }
    blocked.push(`${r.method()} ${path}`); return route.abort('blockedbyclient');
  });
  await stubBell(context); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
  const shot = async n => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/proveedores_eliminar_${n}.png`, fullPage: false }); };
  const T = id => page.getByTestId(id);
  // Preparación sintética por API (fuera del navegador; no pasa por la intercepción).
  const write = async (method, path, data, extra = {}) => {
    const csrf = (await (await page.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const r = await page.request.fetch(UI + path, { method, headers: { 'Content-Type': 'application/json', 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID(), ...extra }, data });
    return { status: r.status(), body: await r.json().catch(() => ({})) };
  };
  const get = async p => { const r = await page.request.get(UI + p); return { status: r.status(), body: await r.json().catch(() => ({})) }; };
  const searchMatrix = async text => { await page.getByLabel('Buscar en catálogo').fill(text); };
  const row = name => page.getByRole('row').filter({ hasText: name });
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });

    const codes = { a: `QA-SDUI-${RUN}-A`, h: `QA-SDUI-${RUN}-H`, s: `QA-SDUI-${RUN}-S` };
    const ids = {};
    for (const [k, code] of Object.entries(codes)) {
      const r = await write('POST', '/api/v1/catalogs/suppliers', supplierBody(code));
      if (r.status !== 201) throw new Error(`alta sintética ${code}: ${r.status} ${JSON.stringify(r.body)}`);
      ids[k] = r.body.item?.id || r.body.id;
    }
    const off = await write('POST', '/api/v1/catalogs/supplier-offerings', offeringBody(ids.h, `Suministro UI ${RUN}`));
    if (off.status !== 201) throw new Error(`suministro sintético: ${off.status} ${JSON.stringify(off.body)}`);
    const activeBefore = (await get('/api/v1/catalogs/suppliers?per_page=1')).body;

    await page.locator('nav button').filter({ hasText: /Proveedores$/ }).click();
    await page.getByRole('button', { name: /Matriz de proveedores/ }).first().click();
    await page.getByLabel('Buscar en catálogo').waitFor();
    check('sin el aviso superior de bloqueo (como en Clientes)', await page.getByText(/siguen bloqueados|sigue bloqueado/).count() === 0 && await page.getByText(/se guardan en MariaDB automáticamente, con autorización/).count() === 0);

    // ===== 1) Proveedor sin historial: ELIMINAR con confirmación por número =====
    await searchMatrix(codes.a);
    await row(`Proveedor UI ${codes.a}`).first().waitFor({ timeout: 15000 });
    const btn = row(`Proveedor UI ${codes.a}`).getByTestId('supplier-delete');
    check('ELIMINAR habilitado en la matriz', await btn.isEnabled() && /solo sin historial/.test(await btn.getAttribute('title')));
    await btn.click();
    await T('delete-code').filter({ hasText: codes.a }).waitFor({ timeout: 10000 });
    const text = await T('delete-dialog').innerText();
    check('diálogo «Eliminar proveedor» con número y razón social', text.includes('Eliminar proveedor') && text.includes(`Proveedor UI ${codes.a}`));
    check('diálogo: eliminación lógica, número reservado y solo sin historial', /No se borra ningún dato/.test(text) && !/MariaDB/.test(text) && /reservado/.test(text) && /suministros registrados/.test(text) && /Inactivo/.test(text));
    check('botón deshabilitado hasta escribir el número exacto', await T('delete-submit').isDisabled());
    await T('delete-confirm-code').fill(codes.a.toLowerCase());
    check('número con otras mayúsculas no habilita', await T('delete-submit').isDisabled());
    await T('delete-confirm-code').fill(codes.a);
    await T('delete-reason').fill(`Prueba UI ${RUN}`);
    check('número exacto habilita «Eliminar proveedor»', await T('delete-submit').isEnabled());
    await shot('1_dialogo');
    const resp = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(ids.a));
    await T('delete-submit').click();
    const dr = await resp;
    const sent = dr.request();
    const sentBody = JSON.parse(sent.postData() || '{}');
    const h = sent.headers();
    check('DELETE /catalogs/suppliers/{id} → 200 deleted', dr.status() === 200 && (await dr.json()).deleted === true);
    check('envía número, motivo, If-Match, CSRF e Idempotency-Key', sentBody.code === codes.a && sentBody.reason === `Prueba UI ${RUN}` && h['if-match'] === '"1"' && /^[0-9a-f]{64}$/.test(h['x-sf-csrf'] || '') && /^[0-9a-f-]{36}$/.test(h['idempotency-key'] || ''), JSON.stringify({ sentBody, im: h['if-match'] }));
    await T('delete-dialog').waitFor({ state: 'detached', timeout: 10000 });
    check('el diálogo se cierra al eliminar', true);
    await page.getByText('No se encontraron proveedores.').waitFor({ timeout: 10000 });
    check('la matriz ya no lo muestra (se recarga sola)', await row(`Proveedor UI ${codes.a}`).count() === 0);
    check('MariaDB: detalle 404', (await get(`/api/v1/catalogs/suppliers/${ids.a}`)).status === 404);
    const activeAfter = (await get('/api/v1/catalogs/suppliers?per_page=1')).body;
    const totalOf = x => Number(x.total ?? x.meta?.total ?? x.pagination?.total);
    check('total de proveedores activos −1', Number.isFinite(totalOf(activeBefore)) && totalOf(activeAfter) === totalOf(activeBefore) - 1, JSON.stringify({ b: totalOf(activeBefore), a: totalOf(activeAfter) }));
    const reserved = await write('POST', '/api/v1/catalogs/suppliers', supplierBody(codes.a));
    check('número reservado: alta con el mismo número 409 CODE_TAKEN', reserved.status === 409 && reserved.body.error?.code === 'CODE_TAKEN' && /eliminado/.test(reserved.body.error?.message), JSON.stringify(reserved.body));

    // ===== 2) Proveedor con historial (suministro registrado): 409 con el detalle y «Abrir ficha» =====
    await searchMatrix(codes.h);
    await row(`Proveedor UI ${codes.h}`).first().waitFor({ timeout: 15000 });
    await row(`Proveedor UI ${codes.h}`).getByTestId('supplier-delete').click();
    await T('delete-code').filter({ hasText: codes.h }).waitFor({ timeout: 10000 });
    await T('delete-confirm-code').fill(codes.h);
    const hr = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(ids.h));
    await T('delete-submit').click();
    check('con historial: 409', (await hr).status() === 409);
    await T('delete-error').waitFor();
    const err = await T('delete-error').innerText();
    check('con historial: explica y lista «suministros registrados: 1»', /tiene historial/.test(err) && /suministros registrados: 1/.test(err) && /Inactivo/.test(err), err);
    await shot('2_historial');
    check('con historial: el proveedor sigue en MariaDB', (await get(`/api/v1/catalogs/suppliers/${ids.h}`)).status === 200);
    await T('delete-open-record').click();
    await T('delete-dialog').waitFor({ state: 'detached' });
    await page.waitForFunction(c => [...document.querySelectorAll('input[aria-label="No. de proveedor"]')].some(i => i.value === c), codes.h, { timeout: 15000 });
    check('«Abrir ficha para cambiarlo a Inactivo» abre su ficha', true);
    const opts = await page.getByLabel('Seleccionar por número de proveedor').locator('option').allTextContents();
    check('selector de la ficha: sin el eliminado y con el que tiene historial', !opts.some(o => o.includes(codes.a)) && opts.some(o => o.includes(codes.h)), String(opts.length));

    // ===== 3) Versión vieja (412): se recarga y se confirma de nuevo; Escape/Cancelar no eliminan =====
    await page.getByRole('button', { name: /Matriz de proveedores/ }).first().click();
    await searchMatrix(codes.s);
    await row(`Proveedor UI ${codes.s}`).first().waitFor({ timeout: 15000 });
    await row(`Proveedor UI ${codes.s}`).getByTestId('supplier-delete').click();
    await T('delete-code').filter({ hasText: codes.s }).waitFor({ timeout: 10000 });
    await page.keyboard.press('Escape');
    await T('delete-dialog').waitFor({ state: 'detached' });
    await row(`Proveedor UI ${codes.s}`).getByTestId('supplier-delete').click();
    await T('delete-code').filter({ hasText: codes.s }).waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await T('delete-dialog').waitFor({ state: 'detached' });
    check('Escape y Cancelar cierran sin eliminar', deletes.filter(p => p.includes(ids.s)).length === 0 && (await get(`/api/v1/catalogs/suppliers/${ids.s}`)).status === 200);
    await row(`Proveedor UI ${codes.s}`).getByTestId('supplier-delete').click();
    await T('delete-code').filter({ hasText: codes.s }).waitFor({ timeout: 10000 });
    const bump = await write('PUT', `/api/v1/catalogs/suppliers/${ids.s}`, { ...supplierBody(codes.s), notes: 'Cambio de otra persona' }, { 'If-Match': '"1"' });
    if (bump.status !== 200) throw new Error(`cambio concurrente: ${bump.status} ${JSON.stringify(bump.body)}`);
    await T('delete-confirm-code').fill(codes.s);
    const sr = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(ids.s));
    await T('delete-submit').click();
    check('versión vieja: 412', (await sr).status() === 412);
    await T('delete-error').filter({ hasText: /Otra persona modificó este proveedor/ }).waitFor();
    check('versión vieja: avisa y recarga los datos', true);
    await page.setViewportSize({ width: 390, height: 860 });
    check('móvil: diálogo sin desbordamiento horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await shot('3_movil');
    await page.setViewportSize({ width: 1440, height: 1000 });
    const sr2 = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(ids.s));
    await T('delete-submit').click();
    const sr2r = await sr2;
    check('confirmar de nuevo con la versión recargada → 200 (If-Match "2", clave nueva)', sr2r.status() === 200 && sr2r.request().headers()['if-match'] === '"2"'
      && sr2r.request().headers()['idempotency-key'] !== (await sr).request().headers()['idempotency-key']);
    await T('delete-dialog').waitFor({ state: 'detached' });
    check('MariaDB: el segundo proveedor también queda eliminado (404)', (await get(`/api/v1/catalogs/suppliers/${ids.s}`)).status === 404);
    // El único bloqueo que queda (guardar la importación) se explica en su tarjeta.
    await page.getByRole('button', { name: /Importar Excel/ }).first().click();
    await T('import-save-note').waitFor();
    check('Importar Excel: «Guardar importación» deshabilitado y explicado en su tarjeta', await page.getByRole('button', { name: /Guardar importación/ }).isDisabled()
      && /aún no está habilitado/.test(await T('import-save-note').innerText()));
    await shot('4_importar');
  } catch (e) {
    check('flujo E2E sin excepciones', false, String(e.stack || e).slice(0, 600));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/proveedores_eliminar_zz_error.png` }).catch(() => {});
  }
  check('ninguna otra escritura /api desde la pantalla', blocked.length === 0, blocked.join(', '));
  check('sin errores JS', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
  await browser.close();
  const failed = results.filter(r => !r[1]);
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${!ok && d ? `  → ${d}` : ''}`);
  console.log(`\nProveedores · eliminar (UI): ${results.length - failed.length}/${results.length} PASS`);
  process.exit(failed.length ? 1 : 0);
})();
