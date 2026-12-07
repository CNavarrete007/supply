// Órdenes de Compra › tarjeta 6 «Formato de Orden de Compra» · firmas «Compró / Comprador», «Preparó» y «Autorizó» · E2E de
// interfaz (Chromium) del GUARDADO REAL contra Vite + API + MariaDB SINTÉTICAS. ESCRIBE: desde la pantalla un Master Admin captura
// las tres firmas de una OC sintética autorizada (folio con SF_PO_PREFIX, por omisión «OC-QA-W»; sandbox: seed_po_modw.sql), marca
// la confirmación de cada una y las registra con un corte de red DESPUÉS de que el servidor guardó la primera (la pantalla reintenta
// con la MISMA Idempotency-Key, el servidor responde «repetición» sin duplicar y sigue con las demás). Después: las firmas aparecen
// registradas (quién las capturó) e impresas con su nota y ya no se reemplazan; en otra OC otra sesión registra la firma del
// comprador mientras la pantalla la captura → SIGNATURE_EXISTS (409) y el formato se recarga; en una OC en borrador «OC-QA-S…»
// (seed_po_signd.sql) se registra «Preparó» y «Autorizó» queda solo en la sesión (la OC aún no está autorizada); en las OC con firmas
// importadas (OC-QA-L001 y OC-QA-L002, seed_po_sign.sql y seed_po_signpa.sql) no se ofrece guardar. Comprueba que la OC no cambia,
// que las imágenes privadas coinciden (SHA-256) y el historial. Exige SF_SYNTHETIC_WRITES=1.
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
const SIGN_PATH = /\/api\/v1\/purchase-orders\/[0-9a-f-]{36}\/signatures\/(buyer|preparer|authorizer)$/;
const BUYER_PATH = /\/api\/v1\/purchase-orders\/[0-9a-f-]{36}\/signatures\/buyer$/;
const roleOf = u => (u.match(/signatures\/(\w+)$/) || [])[1];
const same = (a, b) => ['folio', 'version_number', 'state_key', 'approval_status', 'authorized_at', 'total_amount', 'currency', 'buyer_id', 'buyer_name', 'preparer_id', 'preparer_name', 'authorizer_id', 'authorizer_name', 'supplier_name'].every(k => String(a[k]) === String(b[k]));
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
    const bodies = {}; // último cuerpo POST enviado por rol (desde la pantalla)
    page.on('request', r => {
      if (r.method() === 'GET' || !/\/api\/v1\/purchase-orders/.test(r.url())) return;
      writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
      if (SIGN_PATH.test(r.url())) bodies[roleOf(r.url())] = JSON.parse(r.postData() || '{}');
    });
    const api = async p => (await page.request.get(UI + p)).json();
    const ws = await api('/api/v1/purchase-orders/write-status');
    check('guardado habilitado (write-status OK, 19 permisos)', ws.code === 'OK' && ws.enabled === true && ws.expected_grants === 19, JSON.stringify(ws));
    const me = (await api('/api/v1/auth/me')).user;
    const unsigned = async (prefix, n) => {
      const out = [];
      for (const p of (await api(`/api/v1/purchase-orders?page=1&page_size=50&q=${encodeURIComponent(prefix)}&sort=oldest&scope=current`)).items) {
        if (!p.folio.startsWith(prefix) || !p.buyer_id || !p.preparer_id || !p.authorizer_id || ['cancelled', 'superseded'].includes(p.state_key)) continue;
        if (!((await api(`/api/v1/purchase-orders/${p.id}`)).signatures || []).length) out.push(p);
        if (out.length === n) break;
      }
      return out;
    };
    const free = await unsigned(PREFIX, 2); const [draft] = await unsigned('OC-QA-S', 1);
    if (free.length < 2 || !draft) throw new Error(`Se necesitan 2 OC ${PREFIX}### y 1 OC-QA-S### sin firmas (en el sandbox: seed_po_modw.sql y seed_po_signd.sql).`);
    const [poA, poB] = free;
    const detA0 = (await api(`/api/v1/purchase-orders/${poA.id}`)).item;
    const find = async f => (await api(`/api/v1/purchase-orders?page=1&page_size=5&q=${f}&scope=current`)).items.find(p => p.folio === f);
    const l1 = await find('OC-QA-L001'); const l2 = await find('OC-QA-L002');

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
      await page.waitForTimeout(300);
    };
    await openFormat(poA.folio);
    const fc = page.getByTestId('po-format-card'); const frame = page.frameLocator('iframe[title="Formato de OC"]');
    const consent = role => page.locator(`[data-testid="po-sign-consent"][data-role="${role}"]`);
    const block = role => page.locator(`[data-testid="po-sign-block"][data-role="${role}"]`);
    const msg = async () => flat(await page.getByTestId('po-sign-msg').innerText());
    const save = () => fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
    check('sin aviso de guardado en la tarjeta 6 (cuenta powrite habilitada)', await page.getByTestId('po-sign-write-status').count() === 0);
    const main = flat(await page.locator('main').innerText());
    check('aviso superior: se guardan Compró, Preparó y Autorizó (esta solo en OC autorizadas); autorizar y reemplazar siguen bloqueados',
      main.includes('se guardan las firmas «Compró / Comprador», «Preparó» y «Autorizó» (esta solo en OC ya autorizadas)') && main.includes('reemplazar o borrar firmas'), main.slice(0, 300));
    check('estado inicial: «Sin firma» en las tres y sin casillas', (await page.getByTestId('po-sign-status-buyer').innerText()) === 'Sin firma' && (await page.getByTestId('po-sign-status-preparer').innerText()) === 'Sin firma'
      && (await page.getByTestId('po-sign-status-authorizer').innerText()) === 'Sin firma' && await page.getByTestId('po-sign-consent').count() === 0);
    const draw = async (role = 'buyer') => {
      const bb = await page.getByTestId(`po-sign-${role}`).locator('canvas').boundingBox();
      await page.mouse.move(bb.x + 30, bb.y + 90); await page.mouse.down();
      for (const [dx, dy] of [[60, 40], [90, 70], [130, 30], [170, 80], [220, 50], [260, 75]]) await page.mouse.move(bb.x + dx, bb.y + dy, { steps: 4 });
      await page.mouse.up(); await page.getByTestId(`po-sign-status-${role}`).filter({ hasText: 'Firma capturada' }).waitFor();
    };
    const upload = async (role, label) => {
      await page.getByLabel(`Imagen de firma: ${label}`).setInputFiles({ name: 'firma.png', mimeType: 'image/png', buffer: PNG1 });
      await page.getByTestId(`po-sign-status-${role}`).filter({ hasText: 'Firma capturada' }).waitFor();
    };
    await draw(); await upload('preparer', 'Preparó'); await upload('authorizer', 'Autorizó');
    check('una confirmación por firma, a nombre de la persona asignada', flat(await consent('buyer').innerText()).includes(`Confirmo que esta firma es de ${detA0.buyer_name}, comprador(a) de la OC ${poA.folio}`)
      && flat(await consent('preparer').innerText()).includes(`Confirmo que esta firma es de ${detA0.preparer_name}, quien preparó la OC ${poA.folio}`)
      && flat(await consent('authorizer').innerText()).includes(`Confirmo que esta firma es de ${detA0.authorizer_name}, quien autorizó la OC ${poA.folio}`)
      && flat(await consent('authorizer').innerText()).includes('Es evidencia de la autorización ya otorgada; no cambia el estatus de la OC.'));
    await save();
    check('sin confirmaciones: no se envía y se pide la de «Compró / Comprador»', (await msg()).includes('Marca la confirmación de «Compró / Comprador»') && writes.length === 0, writes.join(', '));
    await consent('buyer').locator('input[type=checkbox]').check(); await consent('preparer').locator('input[type=checkbox]').check();
    await save();
    check('falta la de «Autorizó»: no se envía nada (ni las confirmadas)', (await msg()).includes('Marca la confirmación de «Autorizó»') && writes.length === 0, writes.join(', '));
    await consent('authorizer').locator('input[type=checkbox]').check();

    // 2) Corte de red DESPUÉS de que el servidor guardó la primera → reintento con la MISMA clave → repetición y continúa con las demás
    let firstKey = ''; let firstStatus = 0; let firstBody = null;
    await page.route(BUYER_PATH, async route => {
      if (route.request().method() !== 'POST') return route.continue();
      firstKey = route.request().headers()['idempotency-key'] || '';
      const real = await route.fetch(); firstStatus = real.status(); firstBody = await real.json().catch(() => null);
      return route.abort('connectionreset');
    }, { times: 1 });
    await save();
    await page.getByTestId('po-sign-msg').filter({ hasText: 'sin respuesta del servidor' }).waitFor();
    check('primer envío: el servidor guardó «Compró» (201) pero la pantalla no recibió respuesta y no siguió', firstStatus === 201 && firstBody?.role === 'buyer' && writes.length === 1 && (await msg()).startsWith('«Compró / Comprador»: No se confirmó'), JSON.stringify(firstBody) + writes.join(', '));
    check('cuerpo del POST del comprador: buyer_id, imagen PNG y confirmación', Object.keys(bodies.buyer || {}).sort().join(',') === 'buyer_id,consent,image' && bodies.buyer.buyer_id === detA0.buyer_id && bodies.buyer.consent === true && /^data:image\/png;base64,/.test(bodies.buyer.image));
    const replay = page.waitForResponse(r => BUYER_PATH.test(r.url()) && r.request().method() === 'POST');
    await save();
    const rr = await replay;
    check('reintento con la MISMA Idempotency-Key → 200 «repetición»', rr.request().headers()['idempotency-key'] === firstKey && rr.status() === 200 && (await rr.json()).replayed === true);
    await page.getByTestId('po-sign-msg').filter({ hasText: 'registradas en' }).waitFor();
    const okText = await msg();
    check('mensaje de éxito: las tres firmas, OC, quién capturó y no se duplicó',
      okText.includes(`Firmas «Compró / Comprador» de ${detA0.buyer_name}, «Preparó» de ${detA0.preparer_name} y «Autorizó» de ${detA0.authorizer_name} registradas en ${poA.folio}`) && okText.includes(`capturadas por ${me.name} a su nombre`)
      && okText.includes('no se duplicó') && okText.includes('La OC no se modificó') && await page.getByTestId('po-sign-msg').getAttribute('data-kind') === 'success', okText);
    for (const [role, key] of [['preparer', 'preparer_id'], ['authorizer', 'authorizer_id']]) {
      check(`cuerpo del POST de «${role}»: ${key}, imagen PNG y confirmación (sin otras claves)`, Object.keys(bodies[role] || {}).sort().join(',') === [key, 'consent', 'image'].sort().join(',') && bodies[role][key] === detA0[key] && bodies[role].consent === true, JSON.stringify(Object.keys(bodies[role] || {})));
    }
    for (const role of ['buyer', 'preparer', 'authorizer']) await page.getByTestId(`po-sign-status-${role}`).filter({ hasText: `capturó ${me.name}` }).waitFor();
    check('estados: las tres «Firma registrada en SupplyFlow · fecha · capturó …»', true);
    await frame.getByText('Firma «Autorizó»', { exact: false }).waitFor();
    const ft = flat(await frame.locator('body').innerText());
    check('formato impreso: tres firmas registradas con su nota y ninguna «no registrada»',
      ft.includes(`Firma «Compró» de ${detA0.buyer_name} registrada en SupplyFlow el`) && ft.includes(`Firma «Preparó» de ${detA0.preparer_name} registrada en SupplyFlow el`) && ft.includes(`Firma «Autorizó» de ${detA0.authorizer_name} registrada en SupplyFlow el`)
      && !ft.includes('no registradas en SupplyFlow') && await frame.locator('img[alt="Firma"]').count() === 3, ft.slice(-500));
    await shot(page, 'oc_6_firmas_registradas');

    // 3) Ya no se reemplazan: una captura nueva solo vale para la vista previa
    await draw('buyer'); await upload('authorizer', 'Autorizó');
    check('OC con firmas registradas: sin casillas, aviso «se conserva y no se reemplaza» por firma', await page.getByTestId('po-sign-consent').count() === 0
      && flat(await block('buyer').innerText()).includes('se conserva y no se reemplaza') && flat(await block('authorizer').innerText()).includes('ya tiene la firma «Autorizó»'));
    const before = writes.length;
    await save();
    check('guardar otra vez: no se envía nada', writes.length === before && (await msg()).startsWith(`No se guardó nada en ${poA.folio}.`), writes.join(', '));
    check('la captura nueva se marca «no registrada» en la vista previa', flat(await frame.locator('body').innerText()).includes('no registradas en SupplyFlow'));
    await fc.getByRole('button', { name: /Limpiar todas las firmas/ }).click();
    await page.getByTestId('po-sign-status-authorizer').filter({ hasText: 'Firma registrada' }).waitFor();
    check('«Limpiar todas las firmas» no quita las firmas registradas del documento', await frame.locator('img[alt="Firma"]').count() === 3 && !flat(await frame.locator('body').innerText()).includes('no registradas en SupplyFlow'));

    // 4) Datos en MariaDB: la OC no cambia, imágenes privadas idénticas, historial
    const detA = await api(`/api/v1/purchase-orders/${poA.id}`);
    check('la OC no se modificó (estatus, autorización y personas)', same(detA0, detA.item), JSON.stringify(detA.item).slice(0, 300));
    const sha = s => crypto.createHash('sha256').update(Buffer.from(String(s).split(',')[1] || '', 'base64')).digest('hex');
    const hist = ((await api('/api/v1/purchase-orders/tasks')).history || []).filter(h => h.purchase_order_id === poA.id);
    for (const role of ['buyer', 'preparer', 'authorizer']) {
      const sg = (detA.signatures || []).filter(s => s.role === role);
      const img = await api(`/api/v1/purchase-orders/${poA.id}/signatures/${role}`);
      check(`«${role}»: una firma de SupplyFlow, imagen privada = la enviada (SHA-256), content_matches y un evento en el historial`, sg.length === 1 && sg[0].sf_image === true && sg[0].captured_by === me.name
        && sha(img.image) === sha(bodies[role].image) && img.content_matches === true && hist.filter(h => h.action_code === `po.signature.${role}.recorded`).length === 1, JSON.stringify(sg));
    }

    // 5) Otra sesión registra la firma del comprador de la otra OC mientras esta pantalla la captura → SIGNATURE_EXISTS y recarga
    await openFormat(poB.folio);
    await draw(); await consent('buyer').locator('input[type=checkbox]').check();
    const op = await login(other, OTHER);
    const csrf = (await (await op.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const o = await op.request.post(UI + `/api/v1/purchase-orders/${poB.id}/signatures/buyer`, { headers: { 'Content-Type': 'application/json', 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID() },
      data: { buyer_id: poB.buyer_id, image: bodies.buyer.image, consent: true } });
    check('otra sesión registró la firma de la segunda OC (201)', o.status() === 201, await o.text());
    const conflict = page.waitForResponse(r => BUYER_PATH.test(r.url()) && r.request().method() === 'POST');
    await save();
    const cr = await conflict;
    check('esta pantalla recibe 409 SIGNATURE_EXISTS', cr.status() === 409 && (await cr.json()).error?.code === 'SIGNATURE_EXISTS');
    await page.getByTestId('po-sign-status-buyer').filter({ hasText: 'Firma capturada' }).waitFor();
    check('mensaje: la firma existente se conserva', (await msg()).includes('se conserva y no se reemplaza'));
    await block('buyer').waitFor();
    check('el formato se recargó: la OC ya muestra su firma registrada (sin casilla)', await page.getByTestId('po-sign-consent').count() === 0);

    // 6) OC en borrador (aún no autorizada): «Preparó» se registra; «Autorizó» queda solo en la sesión
    await openFormat(draft.folio);
    const detD0 = (await api(`/api/v1/purchase-orders/${draft.id}`)).item;
    await upload('preparer', 'Preparó'); await upload('authorizer', 'Autorizó');
    check('borrador: «Autorizó» sin casilla, con aviso «aún no está autorizada»; «Preparó» con su casilla', await consent('authorizer').count() === 0 && await consent('preparer').count() === 1
      && flat(await block('authorizer').innerText()).includes(`La OC ${draft.folio} aún no está autorizada`));
    await consent('preparer').locator('input[type=checkbox]').check();
    const n0 = writes.length; await save();
    await page.getByTestId('po-sign-msg').filter({ hasText: 'registrada en' }).waitFor();
    const dm = await msg();
    check('borrador: solo se envió «Preparó»; el mensaje explica que «Autorizó» queda en la sesión', writes.length === n0 + 1 && /signatures\/preparer$/.test(writes[writes.length - 1])
      && dm.includes(`Firma «Preparó» de ${detD0.preparer_name} registrada en ${draft.folio}`) && dm.includes('aún no está autorizada') && dm.includes('Esa firma capturada se usa solo en la vista previa'), dm);
    await page.getByTestId('po-sign-status-preparer').filter({ hasText: 'Firma registrada' }).waitFor();
    const detD = (await api(`/api/v1/purchase-orders/${draft.id}`)).item;
    check('borrador: la OC sigue en borrador y pendiente (la firma no autoriza)', same(detD0, detD) && detD.state_key === 'draft' && detD.approval_status === 'pending', JSON.stringify(detD).slice(0, 200));

    // 7) OC con firmas importadas: no se ofrece guardar
    for (const [po, role, label, date] of [[l1, 'buyer', 'Compró / Comprador', '2026-11-20'], [l2, 'preparer', 'Preparó', '2026-11-20'], [l2, 'authorizer', 'Autorizó', '2026-11-20']]) {
      if (!po) continue;
      await openFormat(po.folio);
      check(`${po.folio} · «${label}» importada: «Firma registrada en SupplyFlow · fecha»`, (await page.getByTestId(`po-sign-status-${role}`).innerText()).startsWith(`Firma registrada en SupplyFlow · ${date}`));
      const n = writes.length; await (role === 'buyer' ? draw() : upload(role, label));
      await save();
      check(`${po.folio} · «${label}» importada: no se envía y se conserva`, writes.length === n && await page.getByTestId('po-sign-consent').count() === 0 && (await msg()).includes('se conserva y no se reemplaza'), writes.join(', '));
    }
    const signWrites = writes.filter(w => SIGN_PATH.test(w.split(' ')[1]));
    check('esta pantalla solo envió POST de firmas (corte, reintento, Preparó, Autorizó, conflicto y Preparó del borrador)', writes.length === 6 && signWrites.length === 6 && writes.every(w => w.startsWith('POST ')), writes.join(', '));
    console.log(`Firmas sintéticas: ${poA.folio} (tres, desde la pantalla), ${poB.folio} (otra sesión) y ${draft.folio} (Preparó)`);
  } catch (e) {
    check('flujo completo sin excepciones', false, String(e).slice(0, 400));
    if (SHOTS && page) await page.screenshot({ path: `${SHOTS}/oc_6_firma_error.png` }).catch(() => {});
  }
  check('sin errores JS', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
  await browser.close();
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nÓrdenes de Compra · firmas Compró/Preparó/Autorizó (UI, guardado real): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
