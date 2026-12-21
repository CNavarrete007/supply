// Servicios Operativos · guardado REAL desde la interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS (2 dic 2026).
// ESCRIBE: crea una requisición maestra de servicio y su expediente (no se pueden eliminar). Exige SF_SYNTHETIC_WRITES=1.
// Flujo: aviso de la cuenta (write-status simulado) → «+ Nueva solicitud» (Servicio · Transporte) → «Crear requisición y continuar»
// con la PRIMERA respuesta perdida (el servidor sí la procesó) → reintento con la misma clave (sin duplicar) → «Nuevo servicio» con
// proveedor/OC, importes y datos específicos → «Guardar servicio» con la primera respuesta perdida → reintento → guardado →
// «Ver en la Matriz de servicios». Comprueba por la API que hay UNA requisición y UN expediente con lo capturado.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/service_write_ui_e2e.cjs
const { chromium } = require('playwright');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') { console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name, full = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); };
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const RUN = Math.random().toString(16).slice(2, 8).toUpperCase();

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const posts = { req: [], svc: [] };
  const T = id => page.getByTestId(id);
  const val = id => T(id).inputValue();
  // Pierde la PRIMERA respuesta de cada POST después de que el servidor la procesó (como un corte de red al volver).
  const lose = { req: true, svc: true };
  await page.route('**/api/v1/services/requisitions', async r => {
    posts.req.push(r.request().headers()['idempotency-key']);
    if (lose.req) { lose.req = false; await r.fetch(); return r.abort('connectionreset'); }
    return r.continue();
  });
  await page.route(/\/api\/v1\/services$/, async r => {
    if (r.request().method() !== 'POST') return r.continue();
    posts.svc.push(r.request().headers()['idempotency-key']);
    if (lose.svc) { lose.svc = false; await r.fetch(); return r.abort('connectionreset'); }
    return r.continue();
  });
  const toServices = async () => { await page.locator('nav button').filter({ hasText: /Servicios Operativos$/ }).click(); await T('services-tab-1').waitFor(); };
  const toStep3 = async key => {
    await T('services-tab-2').click(); await T('svc-new-modal').waitFor();
    await T('svc-op-service').click(); await T('svc-new-next').click();
    await page.locator(`[data-testid=svc-service-option][data-key=${key}]`).click(); await T('svc-new-next').click();
    await T('svc-client').waitFor();
  };
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await page.request.get(UI + p)).json();
    const ws = await api('/api/v1/services/write-status');
    if (ws.code !== 'OK') throw new Error(`BLOCKED: la cuenta servicewrite no está habilitada (${ws.code})`);
    const catalogs = await api('/api/v1/recovery/catalogs');
    const c0 = catalogs.clients.find(c => c.code && c.contact && c.email && c.status === 'active');
    const K = await api('/api/v1/services/new-request/contracting');
    const po0 = K.purchase_orders[0]; const s0 = po0 ? K.suppliers.find(s => s.id === po0.supplier_id) : null;

    // ---------- Aviso cuando la cuenta no está habilitada (respuesta simulada de write-status) ----------
    await page.route('**/api/v1/services/write-status', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: false, code: 'SERVICE_WRITE_NOT_PROVISIONED', expected_grants: 18, missing_grants: [], read_only: true }) }));
    await toServices(); await toStep3('transporte');
    await T('service-write-status').waitFor({ timeout: 10000 });
    check('sin cuenta de escritura: el paso 3 avisa que el guardado no está disponible y a quién acudir (sin detalles técnicos)', (await T('service-write-status').getAttribute('data-code')) === 'SERVICE_WRITE_NOT_PROVISIONED' && (await T('service-write-status').innerText()).includes('contacta al administrador del sistema') && !/compose|overlay|MariaDB|secreto/.test(await T('service-write-status').innerText()));
    await page.unroute('**/api/v1/services/write-status');
    await page.reload(); await page.locator('nav button').first().waitFor({ timeout: 20000 });

    // ---------- Paso 3: crear la requisición maestra ----------
    await toServices(); await toStep3('transporte');
    check('con la cuenta habilitada no hay aviso', !(await T('service-write-status').count()));
    await T('svc-client').click(); await T('svc-client-search').fill(c0.name);
    await T('svc-client-option').filter({ hasText: `${c0.code} · ${c0.name}` }).first().click();
    await T('svc-gen-folio').click(); await page.waitForFunction(() => document.querySelector('[data-testid=svc-folio]').value !== '');
    const folio = await val('svc-folio');
    await T('svc-project').fill(`PRY-UI-${RUN}`);
    await T('svc-gen-reference').click(); await page.waitForFunction(() => document.querySelector('[data-testid=svc-reference]').value !== '');
    const ref = await val('svc-reference');
    await T('svc-description').fill(`Traslado UI ${RUN}`);
    await T('svc-new-submit').click();
    await page.locator('[data-testid=svc-new-error]', { hasText: 'No se confirmó el guardado' }).waitFor({ timeout: 20000 });
    const av1 = await api(`/api/v1/services/new-request/availability?folio=${encodeURIComponent(folio)}`);
    check('respuesta perdida: aviso «No se confirmó…» aunque el servidor SÍ creó la requisición', av1.folio.available === false && await T('svc-new-modal').count() === 1);
    await T('svc-new-submit').click();
    await T('service-form').waitFor({ timeout: 20000 });
    check('reintento con la MISMA Idempotency-Key: el servidor devuelve la misma requisición (sin duplicar) y abre «Nuevo servicio»', posts.req.length === 2 && posts.req[0] === posts.req[1] && /^[0-9a-f-]{36}$/.test(posts.req[0]), posts.req.join(' / '));
    check('«Requisición … creada correctamente» y el formulario hereda folio y referencia', (await T('sf-link-note').innerText()).includes(`Requisición ${folio} creada correctamente.`) && await val('sf-requisition') === folio && await val('sf-reference') === ref);
    const rm = await api(`/api/v1/recovery/matrix?page=1&page_size=25&q=${encodeURIComponent(folio)}`);
    const rrow = (rm.items || []).filter(x => x.folio === folio);
    check('Solicitud / Requisición → Matriz: UNA requisición con ese folio', rrow.length === 1, JSON.stringify(rrow).slice(0, 200));
    await shot(page, 'svcw-form');

    // ---------- «Nuevo servicio»: captura y guardado ----------
    await T('sf-status').selectOption('Programado');
    await T('sf-responsible').fill(`Coordinador UI ${RUN}`);
    await T('sf-auth_type').selectOption('Orden de Servicio (SO) del cliente');
    await T('sf-auth_status').selectOption('Autorizada / recibida');
    await T('sf-auth_reference').fill(`SO-UI-${RUN}`);
    if (po0) { await T('sf-requires').selectOption('yes'); await T('sf-supplier_id').selectOption(s0.id); await T('sf-po_id').selectOption(po0.id); }
    await T('sf-quantity').fill('2'); await T('sf-unit').fill('viaje');
    await T('sf-cost').fill('800'); await T('sf-price').fill('1250.75');
    await T('sf-detail-origin').fill('Planta A'); await T('sf-detail-destination').fill('Planta B');
    await T('sf-save').click();
    await page.locator('[data-testid=sf-error]', { hasText: 'No se confirmó el guardado' }).waitFor({ timeout: 20000 });
    const m1 = await api(`/api/v1/services/matrix?page=1&page_size=10&client=all&buyer=all&q=${encodeURIComponent(folio)}`);
    check('respuesta perdida: aviso «No se confirmó…» aunque el servidor SÍ guardó el expediente', (m1.items || []).filter(x => x.requisition === folio).length === 1 && await T('sf-save').isEnabled());
    await T('sf-save').click();
    await T('sf-saved').waitFor({ timeout: 20000 });
    const m2 = await api(`/api/v1/services/matrix?page=1&page_size=10&client=all&buyer=all&q=${encodeURIComponent(folio)}`);
    const rows = (m2.items || []).filter(x => x.requisition === folio); const row = rows[0] || {};
    check('reintento con la MISMA clave: UN solo expediente para la requisición (sin duplicar)', posts.svc.length === 2 && posts.svc[0] === posts.svc[1] && rows.length === 1, `${posts.svc.join(' / ')} · ${rows.length}`);
    check('mensaje: «Servicio SRV-AÑO-00000 guardado correctamente, vinculado a la requisición …»', /^SRV-\d{4}-\d{5}$/.test(row.folio || '') && flat(await T('sf-saved').innerText()).includes(`Servicio ${row.folio} guardado correctamente, vinculado a la requisición ${folio} (estatus Programado).`), flat(await T('sf-saved').innerText()));
    check('botón «Servicio guardado» deshabilitado (un expediente por requisición)', await T('sf-save').isDisabled() && (await T('sf-save').innerText()).includes('Servicio guardado'));
    const d = await api(`/api/v1/services/${row.id}`); const it = d.item || {};
    check('lo capturado quedó en MariaDB: estatus, responsable, autorización, importes, proveedor/OC y datos específicos',
      it.status === 'Programado' && it.responsible === `Coordinador UI ${RUN}` && it.authorization_reference === `SO-UI-${RUN}` && it.authorization_status === 'Autorizada / recibida'
      && Number(it.quantity) === 2 && it.unit_label === 'viaje' && Number(it.cost) === 800 && Number(it.price) === 1250.75 && it.internal_reference === ref
      && (!po0 || (it.supplier_po === po0.folio || String(it.supplier_po || '').includes(po0.folio))) && d.details?.origin === 'Planta A' && d.details?.destination === 'Planta B', JSON.stringify(it).slice(0, 300));
    await shot(page, 'svcw-saved', true);
    await T('sf-see-matrix').click(); await T('service-matrix').waitFor();
    check('«Ver en la Matriz de servicios» abre la Matriz', !(await T('service-form').count()));
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 300));
  } catch (e) {
    check('ejecución sin excepciones', false, String(e).slice(0, 400));
  } finally {
    await browser.close();
  }
  const w = Math.max(...results.map(([n]) => n.length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`\nServicios · guardado (UI): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
