// Órdenes de Compra › Matriz de órdenes (tarjeta 2) · «Solicitud de modificación de Orden de Compra» · E2E de interfaz (Chromium)
// del GUARDADO REAL contra Vite + API + MariaDB SINTÉTICAS. ESCRIBE: registra desde la pantalla una solicitud sobre una OC
// sintética autorizada (folio con SF_PO_PREFIX, por omisión «OC-QA-W»; en el sandbox se crean con seed_po_modw.sql) con un
// corte de red DESPUÉS de que el servidor guardó (la pantalla reintenta con la MISMA Idempotency-Key y el servidor responde
// «repetición», sin duplicar); después abre el diálogo sobre otra OC sintética, otra sesión registra una solicitud sobre ella
// por la API y la pantalla recibe REQUEST_EXISTS (409) y recarga la matriz. Comprueba que la OC no cambia, que la matriz,
// Enmiendas y Revisión muestran la solicitud pendiente, que el historial dice «solicitud de modificación enviada» y que quien
// autoriza la ve asignada y con notificación. Nunca aprueba, rechaza, genera Rev. N, edita ni elimina. Exige SF_SYNTHETIC_WRITES=1.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_APPROVER_USER=<correo>] [SF_SHOTS=<dir>]
//      node tests/frontend/po_modification_write_ui_e2e.cjs
const { chromium } = require('playwright');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
const PREFIX = process.env.SF_PO_PREFIX || 'OC-QA-W';
const APPROVER = process.env.SF_APPROVER_USER || 'qa.admin.b@supplyflow.invalid';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') { console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const RUN = Math.random().toString(16).slice(2, 8).toUpperCase();
const MOD_PATH = /\/api\/v1\/purchase-orders\/[0-9a-f-]{36}\/modification-requests$/;
const same = (a, b) => ['folio', 'version_number', 'state_key', 'approval_status', 'total_amount', 'currency', 'commitment_date', 'supplier_name'].every(k => String(a[k]) === String(b[k]));

async function login(context, email) {
  const page = await context.newPage();
  await page.goto(UI + '/');
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  await page.locator('nav button').first().waitFor({ timeout: 20000 });
  return page;
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await context.addInitScript(() => { window.print = () => {}; window.close = () => {}; });
  const other = await browser.newContext(); // quien autoriza (otra sesión)
  let page;
  const jsErrors = [];
  const writes = [];
  try {
    page = await login(context, 'qa.admin.a@supplyflow.invalid');
    page.on('pageerror', e => jsErrors.push(String(e)));
    page.on('request', r => { if (r.method() !== 'GET' && /\/api\/v1\/purchase-orders/.test(r.url())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
    const api = async p => (await page.request.get(UI + p)).json();
    const ws = await api('/api/v1/purchase-orders/write-status');
    check('guardado habilitado (write-status OK, 19 permisos)', ws.code === 'OK' && ws.enabled === true && ws.expected_grants === 19, JSON.stringify(ws));
    const me = (await api('/api/v1/auth/me')).user;
    const users = []; for (let p = 1; ; p++) { const r = await api(`/api/v1/users?page=${p}`); users.push(...r.items); if (users.length >= r.total || !r.items.length) break; }
    const ap = users.find(u => u.email === APPROVER);
    check('autorizador sintético activo con acceso y distinto de quien solicita', ap && ap.status === 'active' && ap.access_enabled && ap.id !== me.public_id, APPROVER);
    const free = (await api(`/api/v1/purchase-orders?page=1&page_size=50&q=${encodeURIComponent(PREFIX)}&sort=oldest`)).items
      .filter(p => p.folio.startsWith(PREFIX) && !p.mod_pending && !p.mod_approved && ['issued', 'sent', 'accepted'].includes(p.state_key));
    if (free.length < 2) throw new Error(`Se necesitan 2 OC ${PREFIX}### autorizadas sin solicitud abierta (en el sandbox: seed_po_modw.sql).`);
    const [poA, poB] = free;
    const detA0 = (await api(`/api/v1/purchase-orders/${poA.id}`)).item;
    const tk0 = await api('/api/v1/purchase-orders/tasks');

    // 1) Matriz de órdenes → «Todas» → buscar la OC sintética → SOLICITAR MODIFICACIÓN
    await page.locator('nav button').filter({ hasText: /Órdenes de Compra$/ }).click();
    const mx = page.getByTestId('po-matrix');
    await mx.locator('[data-testid="po-buyer-card"][data-buyer="Todas las órdenes de compra"]').click();
    const findRow = async folio => { await page.getByLabel('Buscar órdenes').fill(folio); await page.getByTestId('po-range').filter({ hasText: 'de 1 órdenes de compra' }).waitFor(); return mx.locator(`tr[data-folio="${folio}"]`); };
    let row = await findRow(poA.folio);
    await row.getByRole('button', { name: /Solicitar modificación/i }).click();
    const rq = page.getByTestId('po-request'); await rq.waitFor();
    await page.waitForFunction(() => { const s = document.querySelector('[data-testid="po-request"] select[aria-label="Autoriza la modificación"]'); return s && !s.disabled && s.options.length > 1; });
    check('sin aviso de guardado (cuenta powrite habilitada)', await page.getByTestId('po-write-status').count() === 0);
    await rq.getByRole('combobox', { name: 'Tipo de modificación' }).selectOption('price');
    await rq.getByRole('combobox', { name: 'Urgencia' }).selectOption('alta');
    await rq.getByRole('combobox', { name: 'Autoriza la modificación' }).selectOption(ap.id);
    await rq.getByRole('textbox', { name: 'Referencia / evidencia' }).fill(`Correo sintético ${RUN}`);
    await rq.getByRole('combobox', { name: 'Impacto estimado' }).selectOption('increase');
    const reason = `Proveedor sintético actualiza precio unitario (prueba UI ${RUN})`;
    await rq.getByRole('textbox', { name: 'Motivo / justificación' }).fill(reason);

    // 2) Corte de red DESPUÉS de guardar: el servidor registra la solicitud, pero la respuesta no llega a la pantalla.
    let firstKey = ''; let firstStatus = 0; let firstBody = null;
    await page.route(MOD_PATH, async route => {
      if (route.request().method() !== 'POST') return route.continue();
      firstKey = route.request().headers()['idempotency-key'] || '';
      const real = await route.fetch(); firstStatus = real.status(); firstBody = await real.json().catch(() => null);
      return route.abort('connectionreset');
    }, { times: 1 });
    await rq.getByRole('button', { name: /Enviar para aprobación/ }).click();
    await page.getByTestId('po-request-msg').waitFor();
    check('primer envío guardado por el servidor (201) aunque la respuesta se perdió', firstStatus === 201 && /^MOD-\d{4}-\d{4,}$/.test(firstBody?.folio || ''), JSON.stringify([firstStatus, firstBody?.folio]));
    check('la pantalla avisa «sin respuesta» y conserva los datos', flat(await page.getByTestId('po-request-msg').innerText()).includes('No se confirmó el registro (sin respuesta del servidor)') && await rq.getByRole('textbox', { name: 'Motivo / justificación' }).inputValue() === reason);
    const second = page.waitForResponse(r => MOD_PATH.test(r.url()) && r.request().method() === 'POST');
    await rq.getByRole('button', { name: /Enviar para aprobación/ }).click();
    const r2 = await second; const b2 = await r2.json();
    check('reintento con la MISMA Idempotency-Key → 200 repetición (sin duplicar)', r2.request().headers()['idempotency-key'] === firstKey && r2.status() === 200 && b2.replayed === true && b2.folio === firstBody.folio, JSON.stringify([r2.status(), b2.replayed]));
    const folio = b2.folio;
    await page.getByTestId('po-action-msg').waitFor();
    const okMsg = flat(await page.getByTestId('po-action-msg').innerText());
    check('diálogo cerrado y aviso de éxito con folio, OC, tipo, urgencia y quién decide', await rq.count() === 0 && okMsg.startsWith(`Solicitud ${folio} registrada para ${poA.folio} (Precio, urgencia Alta); la decide ${ap.name}.`) && okMsg.includes('no se duplicó'), okMsg);
    check('sin el aviso amarillo superior (retirado a petición del usuario, 17 dic 2026)', !flat(await page.locator('main').innerText()).includes('SOLICITAR MODIFICACIÓN guarda la solicitud pendiente y no cambia la OC.'));
    await shot(page, 'oc_2_solicitud_registrada');

    // 3) MariaDB: una sola solicitud pendiente, la OC sin cambios, matriz/detalle/tareas actualizados
    const detA1r = await api(`/api/v1/purchase-orders/${poA.id}`); const detA1 = detA1r.item;
    check('la OC no cambió (folio, versión, estado, autorización, monto, fechas, proveedor)', same(detA0, detA1), JSON.stringify([detA0.state_key, detA1.state_key]));
    const reqs = (detA1r.modification_requests || []).filter(m => m.folio === folio);
    check('detalle de la OC: la solicitud pendiente con tipo, urgencia, motivo y autorizador', reqs.length === 1 && reqs[0].status === 'pending' && reqs[0].change_type === 'Precio' && reqs[0].urgency === 'Alta' && reqs[0].reason === reason, JSON.stringify(reqs[0] || null));
    const tk1 = await api('/api/v1/purchase-orders/tasks');
    const mine = tk1.all_modification_requests.filter(m => m.folio === folio);
    check('una sola solicitud nueva en MariaDB (sin duplicado por el reintento)', tk1.all_modification_requests.length === tk0.all_modification_requests.length + 1 && mine.length === 1 && mine[0].requested_by_me, JSON.stringify(mine));
    check('historial (workflow_events): «solicitud de modificación enviada»', tk1.history.some(h => h.folio === poA.folio && h.action_code === 'po.modification.requested' && String(h.comment_text || '').startsWith(folio)));
    row = await findRow(poA.folio);
    await row.getByRole('button', { name: /Solicitar modificación/i }).click();
    check('matriz recargada: SOLICITAR MODIFICACIÓN ya no procede (solicitud pendiente)', flat(await page.getByTestId('po-action-msg').innerText()).includes(`Ya existe una solicitud pendiente (${folio})`));

    // 4) Otra sesión registra una solicitud sobre la OC B mientras esta pantalla tiene el diálogo abierto → 409 REQUEST_EXISTS
    row = await findRow(poB.folio);
    await row.getByRole('button', { name: /Solicitar modificación/i }).click();
    await rq.waitFor();
    await page.waitForFunction(() => { const s = document.querySelector('[data-testid="po-request"] select[aria-label="Autoriza la modificación"]'); return s && !s.disabled && s.options.length > 1; });
    await rq.getByRole('combobox', { name: 'Autoriza la modificación' }).selectOption(ap.id);
    await rq.getByRole('textbox', { name: 'Motivo / justificación' }).fill(`Cambio de cantidad sintético (prueba UI ${RUN})`);
    const pageB = await login(other, APPROVER);
    const csrf = (await (await pageB.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const rb = await pageB.request.post(`${UI}/api/v1/purchase-orders/${poB.id}/modification-requests`, { headers: { 'X-SF-CSRF': csrf, 'Idempotency-Key': require('crypto').randomUUID() },
      data: { type: 'date', urgency: 'normal', approver_id: me.public_id, reference: null, impact: 'schedule', reason: `Solicitud concurrente sintética (prueba UI ${RUN})` } });
    const bOther = await rb.json();
    check('otra sesión registró una solicitud sobre la OC B (201)', rb.status() === 201, JSON.stringify(bOther).slice(0, 200));
    const conflict = page.waitForResponse(r => MOD_PATH.test(r.url()) && r.request().method() === 'POST');
    const reload = page.waitForResponse(r => /\/api\/v1\/purchase-orders\?page=1&page_size=15&/.test(r.url()));
    await rq.getByRole('button', { name: /Enviar para aprobación/ }).click();
    const rc = await conflict; const bc = await rc.json();
    check('pantalla: 409 REQUEST_EXISTS con el folio de la otra solicitud', rc.status() === 409 && bc.error?.code === 'REQUEST_EXISTS' && flat(await page.getByTestId('po-request-msg').innerText()).includes(bOther.folio), JSON.stringify(bc));
    check('pantalla: la matriz se recarga tras el conflicto', (await reload).status() === 200);
    await shot(page, 'oc_2_solicitud_conflicto');
    await rq.getByRole('button', { name: 'Cancelar' }).click();

    // 5) Revisión y autorización (tarjeta 5) de quien solicita: historial y «Todas las pendientes»
    await page.getByRole('button', { name: /Revisión y autorización/ }).first().click();
    const rv = page.getByTestId('po-review'); await rv.waitFor();
    await rv.getByRole('tab', { name: /Historial/ }).click();
    await page.getByTestId('po-review-history').filter({ hasText: `${poA.folio} · ${poA.folio} solicitud de modificación enviada` }).waitFor({ timeout: 15000 }).catch(() => {});
    check('tarjeta 5 · historial: «OC · OC solicitud de modificación enviada» con el comentario', flat(await page.getByTestId('po-review-history').innerText()).includes(`${poA.folio} · ${poA.folio} solicitud de modificación enviada`));
    await rv.getByRole('tab', { name: /Solicitudes de modificación/ }).click();
    const md = page.getByTestId('po-review-mods'); await md.waitFor();
    await md.getByRole('combobox', { name: 'Filtro de solicitudes' }).selectOption('pending');
    check('tarjeta 5 · solicitudes: la nueva aparece pendiente', await md.locator(`[data-testid="po-mod"][data-folio="${folio}"]`).count() === 1);

    // 6) Quien autoriza: la solicitud asignada y la notificación
    const tB = await (await pageB.request.get(UI + '/api/v1/purchase-orders/tasks')).json();
    check('autorizador: la solicitud aparece asignada (pendiente, OC y quién la pidió)', tB.modification_requests.some(m => m.folio === folio && m.status === 'pending' && m.purchase_order_folio === poA.folio && m.requested_by === me.name), JSON.stringify(tB.modification_requests.map(m => m.folio)));
    const nB = await (await pageB.request.get(UI + '/api/v1/notifications?page=1')).json().catch(() => ({}));
    check('autorizador: notificación «Solicitud de modificación MOD-… · OC-…»', (nB.items || []).some(n => String(n.title || '').includes(`Solicitud de modificación ${folio} · ${poA.folio}`)), JSON.stringify((nB.items || []).map(n => n.title).slice(0, 3)));

    check('solo se escribieron solicitudes de modificación (nunca aprobar, rechazar, Rev. N, editar ni eliminar)', writes.length === 3 && writes.every(w => /^POST \/api\/v1\/purchase-orders\/[0-9a-f-]{36}\/modification-requests$/.test(w)), writes.join(' | '));
    console.log(`Solicitudes sintéticas: ${folio} (${poA.folio}, desde la pantalla) y ${bOther.folio} (${poB.folio}, otra sesión)`);
  } catch (e) {
    check('flujo completo sin excepciones', false, String(e).slice(0, 400));
  }
  check('sin errores JS', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
  await browser.close();
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nÓrdenes de Compra · solicitud de modificación (UI, guardado real): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
