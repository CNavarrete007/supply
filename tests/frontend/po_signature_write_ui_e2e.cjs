// Órdenes de Compra › tarjeta 6 «Formato de Orden de Compra» · firma «Compró / Comprador» · E2E de interfaz (Chromium) del
// GUARDADO REAL contra Vite + API + MariaDB SINTÉTICAS. ESCRIBE: desde la pantalla un Master Admin dibuja la firma del comprador
// de una OC sintética (folio con SF_PO_PREFIX, por omisión «OC-QA-W»; sandbox: seed_po_modw.sql), confirma que es del comprador y
// la registra con un corte de red DESPUÉS de que el servidor guardó (la pantalla reintenta con la MISMA Idempotency-Key y el
// servidor responde «repetición», sin duplicar). Después: la firma aparece registrada (quién la capturó) e impresa con su nota, ya
// no se puede reemplazar; en otra OC sintética otra sesión registra la firma mientras la pantalla captura → SIGNATURE_EXISTS (409)
// y el formato se recarga; en la OC con firma importada (OC-QA-L001, seed_po_sign.sql) no se ofrece guardar. Comprueba que la OC
// no cambia, que la imagen privada coincide (SHA-256) y el historial. Preparó/Autorizó nunca se envían. Exige SF_SYNTHETIC_WRITES=1.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_OTHER_USER=<correo>] [SF_SHOTS=<dir>]
//      node tests/frontend/po_signature_write_ui_e2e.cjs
const { chromium } = require('playwright');
const crypto = require('crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
const PREFIX = process.env.SF_PO_PREFIX || 'OC-QA-W';
const OTHER = process.env.SF_OTHER_USER || 'qa.admin.b@supplyflow.invalid';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') { console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const SIGN_PATH = /\/api\/v1\/purchase-orders\/[0-9a-f-]{36}\/signatures\/buyer$/;
const same = (a, b) => ['folio', 'version_number', 'state_key', 'approval_status', 'total_amount', 'currency', 'buyer_id', 'buyer_name', 'supplier_name'].every(k => String(a[k]) === String(b[k]));
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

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
  const other = await browser.newContext(); // otra sesión de Master Admin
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
    const hasBuyerSig = d => (d.signatures || []).some(s => /buy|compr/i.test(s.role || ''));
    const free = [];
    for (const p of (await api(`/api/v1/purchase-orders?page=1&page_size=50&q=${encodeURIComponent(PREFIX)}&sort=oldest&scope=current`)).items) {
      if (!p.folio.startsWith(PREFIX) || !p.buyer_id || ['cancelled', 'superseded'].includes(p.state_key)) continue;
      if (!hasBuyerSig(await api(`/api/v1/purchase-orders/${p.id}`))) free.push(p);
      if (free.length === 2) break;
    }
    if (free.length < 2) throw new Error(`Se necesitan 2 OC ${PREFIX}### con comprador y sin firma de comprador (en el sandbox: seed_po_modw.sql).`);
    const [poA, poB] = free;
    const detA0 = (await api(`/api/v1/purchase-orders/${poA.id}`)).item;
    const l1 = (await api('/api/v1/purchase-orders?page=1&page_size=5&q=OC-QA-L001&scope=current')).items.find(p => p.folio === 'OC-QA-L001');

    // 1) Matriz → «Formato PDF» de la OC sintética → tarjeta 6
    await page.locator('nav button').filter({ hasText: /Órdenes de Compra$/ }).click();
    const mx = page.getByTestId('po-matrix');
    await mx.locator('[data-testid="po-buyer-card"][data-buyer="Todas las órdenes de compra"]').click();
    const openFormat = async folio => {
      await page.getByRole('button', { name: /Matriz de órdenes/ }).first().click();
      if (!(await page.getByLabel('Buscar órdenes').isVisible().catch(() => false))) await mx.locator('[data-testid="po-buyer-card"][data-buyer="Todas las órdenes de compra"]').click();
      await page.getByLabel('Buscar órdenes').fill(folio); await page.getByTestId('po-range').filter({ hasText: 'de 1 órdenes de compra' }).waitFor();
      await mx.locator(`tr[data-folio="${folio}"]`).getByRole('button', { name: 'Formato PDF' }).click();
      await page.getByTestId('po-format').waitFor();
      await page.frameLocator('iframe[title="Formato de OC"]').getByText(folio, { exact: false }).first().waitFor();
    };
    await openFormat(poA.folio);
    const fc = page.getByTestId('po-format-card'); const frame = page.frameLocator('iframe[title="Formato de OC"]');
    await page.waitForTimeout(400);
    check('sin aviso de guardado en la tarjeta 6 (cuenta powrite habilitada)', await page.getByTestId('po-sign-write-status').count() === 0);
    check('aviso superior: la firma del comprador se guarda; Preparó/Autorizó siguen bloqueadas', flat(await page.locator('main').innerText()).includes('se guarda la firma «Compró / Comprador» a nombre del comprador asignado (no se reemplaza)') && flat(await page.locator('main').innerText()).includes('las firmas Preparó/Autorizó'));
    check('estado inicial: «Sin firma» y sin casilla de confirmación', (await page.getByTestId('po-sign-status-buyer').innerText()) === 'Sin firma' && await page.getByTestId('po-sign-consent').count() === 0);
    const draw = async () => {
      const bb = await page.getByTestId('po-sign-buyer').locator('canvas').boundingBox();
      await page.mouse.move(bb.x + 30, bb.y + 90); await page.mouse.down();
      for (const [dx, dy] of [[60, 40], [90, 70], [130, 30], [170, 80], [220, 50], [260, 75]]) await page.mouse.move(bb.x + dx, bb.y + dy, { steps: 4 });
      await page.mouse.up(); await page.getByTestId('po-sign-status-buyer').filter({ hasText: 'Firma capturada' }).waitFor();
    };
    await draw();
    await page.getByLabel('Imagen de firma: Autorizó').setInputFiles({ name: 'firma.png', mimeType: 'image/png', buffer: PNG1 });
    await page.getByTestId('po-sign-status-authorizer').filter({ hasText: 'Firma capturada' }).waitFor();
    const consent = page.getByTestId('po-sign-consent');
    check('confirmación a nombre del comprador asignado', flat(await consent.innerText()).includes(`Confirmo que esta firma es de ${detA0.buyer_name}, comprador(a) de la OC ${poA.folio}`));
    await fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
    check('sin confirmación: no se envía y se pide marcarla', flat(await page.getByTestId('po-sign-msg').innerText()).includes('Marca la confirmación') && writes.length === 0, writes.join(', '));
    await consent.locator('input[type=checkbox]').check();

    // 2) Corte de red DESPUÉS de que el servidor guardó → reintento con la MISMA clave → repetición (sin duplicar)
    let firstKey = ''; let firstStatus = 0; let firstBody = null; let sentImage = '';
    await page.route(SIGN_PATH, async route => {
      if (route.request().method() !== 'POST') return route.continue();
      firstKey = route.request().headers()['idempotency-key'] || '';
      const body = JSON.parse(route.request().postData() || '{}'); sentImage = body.image || '';
      check('cuerpo del POST: comprador, imagen PNG y confirmación (sin Preparó/Autorizó)', Object.keys(body).sort().join(',') === 'buyer_id,consent,image' && body.buyer_id === detA0.buyer_id && body.consent === true && /^data:image\/png;base64,/.test(body.image), Object.keys(body).join(','));
      const real = await route.fetch(); firstStatus = real.status(); firstBody = await real.json().catch(() => null);
      return route.abort('connectionreset');
    }, { times: 1 });
    await fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
    await page.getByTestId('po-sign-msg').filter({ hasText: 'sin respuesta del servidor' }).waitFor();
    check('primer envío: el servidor guardó (201) pero la pantalla no recibió respuesta', firstStatus === 201 && firstBody?.role === 'buyer', JSON.stringify(firstBody));
    const replay = page.waitForResponse(r => SIGN_PATH.test(r.url()) && r.request().method() === 'POST');
    await fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
    const rr = await replay;
    check('reintento con la MISMA Idempotency-Key → 200 «repetición»', rr.request().headers()['idempotency-key'] === firstKey && rr.status() === 200 && (await rr.json()).replayed === true);
    await page.getByTestId('po-sign-msg').filter({ hasText: 'registrada en' }).waitFor();
    const okText = flat(await page.getByTestId('po-sign-msg').innerText());
    check('mensaje de éxito: comprador, OC, quién capturó, no se duplicó y Autorizó solo en la sesión',
      okText.includes(`Firma «Compró / Comprador» de ${detA0.buyer_name} registrada en ${poA.folio}`) && okText.includes(`capturada por ${me.name} a su nombre`) && okText.includes('no se duplicó') && okText.includes('Autorizó: firma de autorización')
      && await page.getByTestId('po-sign-msg').getAttribute('data-kind') === 'success', okText);
    await page.getByTestId('po-sign-status-buyer').filter({ hasText: 'Firma registrada en SupplyFlow' }).waitFor();
    check('estado del comprador: «Firma registrada en SupplyFlow · fecha · capturó …»', (await page.getByTestId('po-sign-status-buyer').innerText()).includes(`capturó ${me.name}`));
    await frame.getByText('registrada en SupplyFlow el', { exact: false }).waitFor();
    const ft = flat(await frame.locator('body').innerText());
    check('formato impreso: firma registrada con su nota (a nombre del comprador) + Autorizó capturada y marcada como no registrada',
      ft.includes(`Firma «Compró» de ${detA0.buyer_name} registrada en SupplyFlow el`) && ft.includes(`capturada por ${me.name} a su nombre`) && ft.includes('no registradas en SupplyFlow') && await frame.locator('img[alt="Firma"]').count() === 2, ft.slice(-400));
    await shot(page, 'oc_6_firma_registrada');
    await fc.getByRole('button', { name: /Limpiar todas las firmas/ }).click();
    await page.getByTestId('po-sign-status-authorizer').filter({ hasText: 'Sin firma' }).waitFor();
    check('«Limpiar todas las firmas» no quita la firma registrada del documento', await frame.locator('img[alt="Firma"]').count() === 1 && !flat(await frame.locator('body').innerText()).includes('no registradas en SupplyFlow'));

    // 3) Ya no se reemplaza: una captura nueva solo vale para la vista previa
    await draw();
    check('OC con firma registrada: sin casilla, aviso «se conserva y no se reemplaza»', await page.getByTestId('po-sign-consent').count() === 0 && flat(await page.getByTestId('po-sign-block').innerText()).includes('se conserva y no se reemplaza'));
    const before = writes.length;
    await fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
    check('guardar otra vez: no se envía nada', writes.length === before && flat(await page.getByTestId('po-sign-msg').innerText()).includes('ya tiene la firma «Compró / Comprador»'), writes.join(', '));

    // 4) Datos en MariaDB: la OC no cambia, imagen privada idéntica, historial
    const detA = await api(`/api/v1/purchase-orders/${poA.id}`);
    check('la OC no se modificó', same(detA0, detA.item), JSON.stringify(detA.item).slice(0, 300));
    const sg = (detA.signatures || []).filter(s => s.role === 'buyer');
    check('detalle: una sola firma «buyer» de SupplyFlow con quién la capturó', sg.length === 1 && sg[0].sf_image === true && sg[0].captured_by === me.name, JSON.stringify(sg));
    const img = await api(`/api/v1/purchase-orders/${poA.id}/signatures/buyer`);
    const sha = s => crypto.createHash('sha256').update(Buffer.from(String(s).split(',')[1] || '', 'base64')).digest('hex');
    check('imagen privada = la enviada (SHA-256) y content_matches', sha(img.image) === sha(sentImage) && sha(img.image) === firstBody?.signature_sha256 && img.content_matches === true);
    const hist = ((await api('/api/v1/purchase-orders/tasks')).history || []).filter(h => h.purchase_order_id === poA.id && h.action_code === 'po.signature.buyer.recorded');
    check('historial de la OC: un evento «po.signature.buyer.recorded»', hist.length === 1, JSON.stringify(hist).slice(0, 300));

    // 5) Otra sesión registra la firma de la otra OC mientras esta pantalla la captura → SIGNATURE_EXISTS y recarga
    await openFormat(poB.folio);
    await draw(); await page.getByTestId('po-sign-consent').locator('input[type=checkbox]').check();
    const op = await login(other, OTHER);
    const csrf = (await (await op.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const o = await op.request.post(UI + `/api/v1/purchase-orders/${poB.id}/signatures/buyer`, { headers: { 'Content-Type': 'application/json', 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID() },
      data: { buyer_id: poB.buyer_id, image: sentImage, consent: true } });
    check('otra sesión registró la firma de la segunda OC (201)', o.status() === 201, await o.text());
    const conflict = page.waitForResponse(r => SIGN_PATH.test(r.url()) && r.request().method() === 'POST');
    await fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
    const cr = await conflict;
    check('esta pantalla recibe 409 SIGNATURE_EXISTS', cr.status() === 409 && (await cr.json()).error?.code === 'SIGNATURE_EXISTS');
    await page.getByTestId('po-sign-status-buyer').filter({ hasText: 'Firma capturada' }).waitFor();
    check('mensaje: la firma existente se conserva', flat(await page.getByTestId('po-sign-msg').innerText()).includes('se conserva y no se reemplaza'));
    await page.getByTestId('po-sign-block').waitFor();
    check('el formato se recargó: la OC ya muestra su firma registrada (sin casilla)', await page.getByTestId('po-sign-consent').count() === 0);

    // 6) OC con firma de comprador importada: no se ofrece guardar
    if (l1) {
      await openFormat('OC-QA-L001');
      check('firma importada: «Firma registrada en SupplyFlow · fecha»', (await page.getByTestId('po-sign-status-buyer').innerText()).startsWith('Firma registrada en SupplyFlow · 2026-11-20'));
      const n = writes.length; await draw();
      await fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
      check('firma importada: no se envía y se conserva', writes.length === n && await page.getByTestId('po-sign-consent').count() === 0 && flat(await page.getByTestId('po-sign-msg').innerText()).includes('se conserva y no se reemplaza'), writes.join(', '));
    }
    const signWrites = writes.filter(w => SIGN_PATH.test(w.split(' ')[1]));
    check('esta pantalla solo envió POST de la firma del comprador (corte + reintento + conflicto)', writes.length === 3 && signWrites.length === 3 && writes.every(w => w.startsWith('POST ')), writes.join(', '));
    console.log(`Firmas sintéticas: ${poA.folio} (desde la pantalla) y ${poB.folio} (otra sesión)`);
  } catch (e) {
    check('flujo completo sin excepciones', false, String(e).slice(0, 400));
    if (SHOTS && page) await page.screenshot({ path: `${SHOTS}/oc_6_firma_error.png` }).catch(() => {});
  }
  check('sin errores JS', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
  await browser.close();
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nÓrdenes de Compra · firma «Compró / Comprador» (UI, guardado real): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
