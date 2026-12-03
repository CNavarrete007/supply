// Contratista · ALTA de empresas contratistas desde la interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS (3 dic 2026).
// ESCRIBE: registra una empresa sintética en contractor_companies (no se elimina). Exige SF_SYNTHETIC_WRITES=1 y la migración C1.
// Flujo: «Guardar contratista» SIN EDITAR (ya no aparece el aviso amarillo de bloqueo) → validación del navegador → POST con la
// PRIMERA respuesta perdida (el servidor sí la guardó) → reintento con la misma clave sin duplicar → matriz con la empresa nueva →
// EDITAR esa empresa → PUT con su versión → la matriz lee el cambio. La empresa de la sesión no cambia.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/contractor_companies_ui_e2e.cjs
const { chromium } = require('playwright');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') { console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const RUN = Math.random().toString(16).slice(2, 8).toUpperCase();

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 })).newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const posts = []; let lose = true;
  await page.route(/\/api\/v1\/contractors$/, async r => {
    if (r.request().method() !== 'POST') return r.continue();
    posts.push(r.request().headers());
    if (lose) { lose = false; await r.fetch(); return r.abort('connectionreset'); } // el servidor la guarda; la respuesta se pierde
    return r.continue();
  });
  const api = async p => (await page.request.get(UI + p)).json();
  const NAME = `Contratista UI ${RUN} S.A. de C.V.`;
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const before = await api('/api/v1/contractors');
    if (!before.companies_enabled) throw new Error('BLOCKED: la migración C1 no está aplicada en esta base');
    await page.locator('nav button').filter({ hasText: /^[^A-Za-z]*Contratista$/ }).click();
    await page.locator('input[name="companyName"]').waitFor();
    check('modo captura: «Registro de una empresa contratista nueva» (sin pedir EDITAR)', (await page.getByTestId('company-mode').innerText()).includes('Captura disponible')
      && (await page.locator('body').innerText()).includes('Registro de una empresa contratista nueva'));

    // Validación del navegador (mismas reglas de ContractorInput): no envía nada.
    await page.locator('input[name="companyName"]').fill(NAME);
    await page.locator('input[name="phone"]').fill('llamar a recepción');
    await page.getByRole('button', { name: /Guardar contratista/ }).click();
    await page.getByTestId('company-msg').waitFor();
    check('teléfono inválido: error de validación (no el aviso amarillo de bloqueo) y sin POST', (await page.getByTestId('company-msg').innerText()).includes('Teléfono inválido')
      && !(await page.getByTestId('company-msg').innerText()).includes('no está habilitado') && posts.length === 0, await page.getByTestId('company-msg').innerText());

    await page.locator('input[name="rfc"]').fill(`QAU${RUN}`);
    await page.locator('input[name="phone"]').fill('+52 (81) 5555-0303');
    await page.locator('input[name="email"]').fill(`ui.${RUN.toLowerCase()}@supplyflow.invalid`);
    await page.locator('textarea[name="address"]').fill('Calle Sintética UI 300\nMonterrey, N.L.');
    await page.getByRole('button', { name: /Guardar contratista/ }).click();
    await page.locator('[data-testid=company-msg]', { hasText: 'No se confirmó el guardado' }).waitFor({ timeout: 20000 });
    const mid = await api('/api/v1/contractors');
    check('respuesta perdida: «No se confirmó…» aunque el servidor SÍ registró la empresa', mid.items.filter(x => x.legal_name === NAME).length === 1);
    const h0 = posts[0] || {};
    check('el POST lleva X-SF-CSRF e Idempotency-Key', /^[a-f0-9]{64}$/.test(h0['x-sf-csrf'] || '') && /^[0-9a-f-]{36}$/.test(h0['idempotency-key'] || ''), JSON.stringify(h0).slice(0, 200));
    const created = page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/contractors$/.test(r.url()));
    await page.getByRole('button', { name: /Guardar contratista/ }).click();
    const res = await created; const body = await res.json();
    check('reintento con la MISMA clave: 200 con la misma empresa (replayed), sin duplicar', posts.length === 2 && posts[0]['idempotency-key'] === posts[1]['idempotency-key'] && res.status() === 200 && body.replayed === true && body.version === 1, `${res.status()} ${JSON.stringify(body)}`);
    await page.getByTestId('contractor-row').first().waitFor({ timeout: 15000 });
    const after = await api('/api/v1/contractors');
    const mine = after.items.filter(x => x.legal_name === NAME);
    check('MariaDB: UNA empresa registrada con sus datos, versión 1, no activa', mine.length === 1 && mine[0].kind === 'company' && mine[0].version === 1 && mine[0].active === false
      && mine[0].tax_identifier === `QAU${RUN}` && mine[0].postal_address === 'Calle Sintética UI 300\nMonterrey, N.L.', JSON.stringify(mine[0] || {}).slice(0, 300));
    check('la empresa de la sesión sigue activa y primera', after.items[0].kind === 'organization' && after.items[0].active === true && after.active_id === before.active_id);
    const row = page.getByTestId('contractor-row').filter({ hasText: NAME.toUpperCase() });
    check('la matriz muestra la empresa nueva (después de guardar pasa a la matriz)', await row.count() === 1 && await page.getByTestId('contractor-row').count() === after.total);
    await shot(page, 'cc-matrix');

    // EDITAR la empresa registrada → PUT con su versión (row_version).
    await row.getByRole('button', { name: /^editar$/i }).click();
    await page.locator('input[name="companyName"]').waitFor();
    check('EDITAR precarga la empresa registrada en modo edición', await page.locator('input[name="companyName"]').inputValue() === NAME && (await page.getByTestId('company-mode').innerText()).includes('Editando'));
    await page.locator('input[name="phone"]').fill('+52 81 5555 0404');
    const put = page.waitForResponse(r => r.request().method() === 'PUT' && /\/api\/v1\/contractors\//.test(r.url()));
    await page.getByRole('button', { name: /Guardar contratista/ }).click();
    const pr = await put; const pb = await pr.json();
    check('edición: PUT 200, If-Match = versión 1 y versión nueva 2', pr.status() === 200 && pr.request().headers()['if-match'] === '"1"' && pb.version === 2 && JSON.stringify(pb.changed) === '["phone"]', `${pr.status()} ${JSON.stringify(pb)}`);
    const fin = (await api('/api/v1/contractors')).items.find(x => x.id === mine[0].id);
    check('MariaDB: la edición quedó (teléfono, versión 2)', fin && fin.phone === '+52 81 5555 0404' && fin.version === 2, JSON.stringify(fin || {}).slice(0, 200));
    check('sin errores JS', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 300));
  } catch (e) {
    check('flujo E2E sin excepciones', false, String(e).slice(0, 400));
  } finally {
    await browser.close();
  }
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nContratista · alta de empresas (UI): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
