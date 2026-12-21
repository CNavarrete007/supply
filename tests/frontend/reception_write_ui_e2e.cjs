// Recepción y Entrega · E2E de ESCRITURA en el navegador (Chromium) contra Vite + API + MariaDB SINTÉTICAS.
// Guarda de verdad (cuenta receptionwrite) sobre la OC sintética recién sembrada «OC-QA-R###A» y su requisición «QA-RCV-REQ-###»:
//  1. recepción parcial por partida con 2 fotografías: el primer POST se corta (sin respuesta) y el reintento reutiliza la
//     MISMA Idempotency-Key; un doble clic no duplica; formulario limpio y bloqueado; las fotos se abren desde el almacenamiento privado;
//  2. carrera: otra sesión recibe una partida mientras la pantalla está abierta → 409 en la partida, recarga y guardado Total (100 %);
//  3. formato de entrega firmado (firmas dibujadas + fotografía): bloqueado, huellas del servidor y formato/PDF con las firmas;
//  4. matriz con los registros nuevos y usuario no Master Admin: aviso (el módulo es solo de Master Admin; el 403 del POST lo cubre la prueba HTTP).
// Requiere SF_SYNTHETIC_WRITES=1 y una siembra nueva (bash <scratchpad>/sqlq.sh -t < seed_reception.sql). Nunca usar con datos reales.
// Uso: SF_SYNTHETIC_WRITES=1 SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... [SF_NONADMIN_USER=...] node tests/frontend/reception_write_ui_e2e.cjs
const { chromium } = require('playwright');
const crypto = require('crypto'); const zlib = require('zlib');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const NONADMIN = process.env.SF_NONADMIN_USER || '';
const SHOTS = process.env.SF_SHOTS || '';
if (process.env.SF_SYNTHETIC_WRITES !== '1' || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD) {
  console.error('BLOCKED: solo UI local con base SINTÉTICA, SF_SYNTHETIC_WRITES=1 y SF_QA_PASSWORD.'); process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const flat = s => String(s).replace(/\s+/g, ' ');
// PNG RGB w×h con un patrón distinto por semilla (fotografías de prueba diferentes → huellas diferentes).
const crcT = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const png = (w, h, seed) => {
  const rows = []; for (let y = 0; y < h; y++) { const r = [0]; for (let x = 0; x < w; x++) r.push((x * 8 + seed * 40) % 256, (y * 6 + seed * 70) % 256, (x * y + seed * 90) % 256); rows.push(Buffer.from(r)); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
};

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const posts = []; // { path, key, aborted }
  let cutNext = false;
  await context.route('**/api/v1/reception/**', route => {
    const r = route.request();
    if (r.method() !== 'POST') return route.continue();
    const item = { path: new URL(r.url()).pathname, key: r.headers()['idempotency-key'] || '', aborted: cutNext };
    posts.push(item);
    if (cutNext) { cutNext = false; return route.abort('connectionreset'); }
    return route.continue();
  });
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await page.request.get(UI + p)).json();
    const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });

    // Siembra nueva: la OC «A» más reciente sin recepciones (y su requisición sintética).
    const seeded = (await api('/api/v1/reception/orders?q=OC-QA-R&status=pending&page=1&page_size=50')).items
      .filter(o => /^OC-QA-R\d{3}A$/.test(o.folio) && !Number(o.receipt_count) && o.authorized !== false).sort((a, b) => b.folio.localeCompare(a.folio));
    if (!seeded.length) throw new Error('Sin OC sintética nueva «OC-QA-R###A»: ejecuta seed_reception.sql antes de esta prueba.');
    const po = seeded[0]; const n = po.folio.slice(7, 10); const reqFolio = `QA-RCV-REQ-${n}`;
    const pd = await api(`/api/v1/reception/orders/${po.id}`);
    const [l1, l2] = pd.items; const q1 = Number(l1.quantity), q2 = Number(l2.quantity), ordered = q1 + q2;
    check(`siembra: ${po.folio} (${q1} + ${q2} ${l1.unit_label}) ligada a ${reqFolio}`, pd.items.length === 2 && po.requisitions === reqFolio, JSON.stringify(po));

    await page.locator('nav button').filter({ hasText: /Recepción y Entrega$/ }).click();
    await page.getByRole('button', { name: /Registro de recepción/ }).click();
    const rfm = page.getByTestId('reception-form'); await rfm.waitFor();
    check('guardado habilitado: sin aviso de bloqueo ni el aviso azul superior', await page.getByTestId('reception-write-info').count() === 0 && await page.getByTestId('reception-write-notice').count() === 0);
    const fld = l => rfm.getByLabel(l, { exact: true });
    const recIn = k => rfm.getByLabel(`Recibido ahora #${k}`, { exact: true }); const rejIn = k => rfm.getByLabel(`Rechazado ahora #${k}`, { exact: true });
    const save = () => rfm.getByRole('button', { name: /Guardar recepción|Guardando/ });
    const msg = async () => { const m = page.getByTestId('reception-save-msg'); await m.waitFor(); return [await m.getAttribute('data-kind'), flat(await m.innerText())]; };
    // Selector sin buscador (como el diseño): lista todas las OC.
    await fld('Orden de compra').locator(`option[value="${po.id}"]`).waitFor({ state: 'attached' });
    await fld('Orden de compra').selectOption(po.id); await page.getByTestId('reception-line').first().waitFor();
    check('contexto de la OC: Requisición · Total · Compromiso', flat(await page.getByTestId('order-context').innerText()).includes(`Requisición: ${reqFolio} · Total: $`));

    // 1 · Recepción parcial por partida con rechazo, nota y 2 fotografías.
    await fld('Tipo de recepción').selectOption('partial');
    const rec1 = Math.max(2, Math.floor(q1 / 2) + 1);
    await recIn(l1.line_number).fill(String(rec1)); await rejIn(l1.line_number).fill('1');
    await rfm.getByLabel(`Nota de calidad #${l1.line_number}`, { exact: true }).fill('Una pieza con golpe (prueba E2E de escritura)');
    await fld('Inspección de calidad').selectOption('observaciones');
    await fld('Documentación recibida').selectOption('incompleta');
    await fld('Evidencia / remisión / factura').fill(`REM-E2E-W-${n}`);
    await fld('Observaciones / no conformidad').fill('Una pieza golpeada queda pendiente de reposición (prueba E2E).');
    await rfm.getByLabel('Fotografías de recepción').setInputFiles([{ name: 'descarga.png', mimeType: 'image/png', buffer: png(64, 48, Number(n)) }, { name: 'etiqueta.png', mimeType: 'image/png', buffer: png(48, 64, Number(n) + 50) }]);
    await page.getByTestId('reception-photo-count').filter({ hasText: '2 fotografías' }).waitFor();
    const pctAfter = Math.round((rec1 - 1) / ordered * 10000) / 100;
    check('recepción: % tras guardar calculado con lo aceptado', await fld('Cantidad / % recibido').inputValue() === pctAfter.toLocaleString('es-MX', { maximumFractionDigits: 2 }), await fld('Cantidad / % recibido').inputValue());
    cutNext = true;
    await save().click();
    let [kind, text] = await msg();
    check('recepción: sin respuesta del servidor → aviso de reintento sin duplicar; el formulario sigue editable', kind === 'error' && text.includes('Presiona el botón otra vez') && await recIn(l1.line_number).isEnabled() && posts.length === 1 && posts[0].aborted, `${kind} ${text}`);
    const done1 = page.waitForResponse(r => r.url().endsWith('/api/v1/reception/receipts') && r.request().method() === 'POST');
    await save().dblclick();
    const res1 = await done1; const body1 = await res1.json();
    await page.getByTestId('reception-locked').waitFor();
    [kind, text] = await msg();
    const recPosts = posts.filter(p => p.path.endsWith('/receipts'));
    check('recepción: el reintento usa la MISMA Idempotency-Key y el doble clic no envía otro POST', recPosts.length === 2 && /^[0-9a-f-]{36}$/.test(recPosts[0].key) && recPosts[0].key === recPosts[1].key, JSON.stringify(recPosts));
    check(`recepción guardada (201): ${body1.folio}, ${pctAfter} %, no completa`, res1.status() === 201 && /^REC-/.test(body1.folio) && body1.received_percent === pctAfter && body1.complete === false, JSON.stringify(body1).slice(0, 300));
    check('recepción: mensaje de éxito (guardada correctamente, partidas, rechazo, fotos, la OC no cambia)', kind === 'success' && [`Recepción ${body1.folio} guardada correctamente`, '1 partida(s)', 'rechazadas pendientes de reposición', '2 fotografía(s)', 'La OC no cambia.'].every(x => text.includes(x)), text);
    check('recepción: formulario limpio y bloqueado tras guardar', await rfm.locator('fieldset').first().evaluate(el => el.disabled) && await save().isDisabled() && (await page.getByTestId('reception-photo-count').innerText()).trim() === '0 fotografías'
      && (await page.getByTestId('reception-locked').innerText()).includes(body1.folio));
    await page.getByTestId('receipt-detail').getByText(body1.folio).first().waitFor();
    const rdt = flat(await page.getByTestId('receipt-detail').innerText());
    check('recepción: detalle con rechazo, nota de calidad y 2 fotografías', ['Piezas rechazadas', 'Una pieza con golpe (prueba E2E de escritura)', `REM-E2E-W-${n}`].every(x => rdt.includes(x)) && await page.getByTestId('receipt-detail').getByTestId('evidence-file').count() === 2, rdt.slice(0, 500));
    const imgResp = page.waitForResponse(r => /\/reception\/receipts\/[^/]+\/files\/[^/]+$/.test(r.url()));
    await page.getByTestId('receipt-detail').getByTestId('evidence-file').first().getByRole('button', { name: /Ver/ }).click();
    check('fotografía guardada: GET desde el almacenamiento privado (200)', (await imgResp).status() === 200);
    const viewer = page.getByTestId('image-viewer'); await viewer.locator('img').waitFor();
    check('fotografía guardada: visor con la imagen JPG', (await viewer.locator('img').getAttribute('src')).startsWith('data:image/jpeg'));
    await shot(page, 'recw_1_recepcion');
    await viewer.getByRole('button', { name: /Cerrar/ }).click();
    await page.waitForFunction(([id, t]) => (document.querySelector(`select[aria-label="Orden de compra"] option[value="${id}"]`)?.textContent || '').includes(t), [po.id, `${pctAfter} % recibido`], { timeout: 10000 }).catch(() => {});
    check('OC tras la 1.ª recepción: avance de la serie en el selector', (await fld('Orden de compra').locator(`option[value="${po.id}"]`).innerText()).includes(`${pctAfter} % recibido`), await fld('Orden de compra').locator(`option[value="${po.id}"]`).innerText());

    // 2 · Carrera: «Limpiar» (conserva la OC) → Total carga lo pendiente; otra sesión recibe 1 pieza de la partida 2 → 409 + recarga.
    await rfm.getByRole('button', { name: /^.{0,3}Limpiar$/ }).click();
    const out1 = q1 - (rec1 - 1);
    check('Limpiar desbloquea y Total carga lo pendiente por partida', await recIn(l1.line_number).inputValue() === String(out1) && await recIn(l2.line_number).inputValue() === String(q2) && await fld('Cantidad / % recibido').inputValue() === '100');
    const csrf = (await api('/api/v1/auth/csrf')).csrf_token;
    const other = await page.request.post(UI + '/api/v1/reception/receipts', { headers: { 'Content-Type': 'application/json', 'X-SF-CSRF': csrf, Origin: UI, 'Idempotency-Key': crypto.randomUUID() },
      data: { purchase_order_id: po.id, receipt_date: today, type: 'partial', quality: 'conforme', documentation: 'completa', evidence: null, notes: null, lines: [{ line_number: l2.line_number, received: '1', rejected: '0' }], photos: [] } });
    const otherB = await other.json();
    check('otra sesión registra 1 pieza de la partida 2 (201)', other.status() === 201, JSON.stringify(otherB).slice(0, 200));
    await fld('Inspección de calidad').selectOption('conforme');
    const r422 = page.waitForResponse(r => r.url().endsWith('/api/v1/reception/receipts') && r.request().method() === 'POST');
    await save().click();
    const x422 = await r422; const b422 = await x422.json();
    [kind, text] = await msg();
    await page.getByTestId('reception-line').nth(1).filter({ hasText: 'excede lo pendiente' }).waitFor({ timeout: 10000 }).catch(() => {});
    check('carrera: 409 LINE_EXCEEDS_OUTSTANDING marcado en la partida 2', x422.status() === 409 && b422.error?.code === 'LINE_EXCEEDS_OUTSTANDING' && kind === 'error'
      && flat(await page.getByTestId('reception-line').nth(1).innerText()).includes(b422.error?.message || '§'), `${kind} ${text} | ${JSON.stringify(b422)} | fila: ${flat(await page.getByTestId('reception-line').nth(1).innerText())}`);
    await page.waitForFunction(v => document.querySelector('input[aria-label="Recibido ahora #2"]')?.value === v, String(q2 - 1));
    check('carrera: la OC se recarga y Total ajusta la partida 2 a lo pendiente real', await recIn(l2.line_number).inputValue() === String(q2 - 1));
    const done2 = page.waitForResponse(r => r.url().endsWith('/api/v1/reception/receipts') && r.request().method() === 'POST');
    await save().click();
    const res2 = await done2; const body2 = await res2.json();
    [kind, text] = await msg();
    const k = posts.filter(p => p.path.endsWith('/receipts')).map(p => p.key);
    check('recepción Total guardada: OC al 100 % (completa) con llave nueva', res2.status() === 201 && body2.complete === true && body2.received_percent === 100 && kind === 'success' && text.includes('100 % (completa)') && k[2] !== k[3] && k[3] !== k[0], `${JSON.stringify(body2).slice(0, 200)} ${text}`);
    await rfm.getByRole('button', { name: /^.{0,3}Limpiar$/ }).click();
    await page.waitForFunction(id => document.querySelector(`select[aria-label="Orden de compra"] option[value="${id}"]`)?.disabled === true, po.id);
    check('OC completa: deshabilitada en el selector («— completa»)', (await fld('Orden de compra').locator(`option[value="${po.id}"]`).innerText()).includes('— completa'));

    // 3 · Formato de entrega firmado de la requisición sintética.
    const dlvAll = await api('/api/v1/reception/deliverable?client=all');
    let client = null; let req = null;
    for (const c of dlvAll.clients) { const d = await api(`/api/v1/reception/deliverable?client=${c.id}`); const r = d.requisitions.find(x => x.folio === reqFolio); if (r) { client = c; req = r; break; } }
    check(`entrega: ${reqFolio} con saldo por entregar`, !!req && req.items.every(i => i.available > 0), JSON.stringify(req).slice(0, 300));
    await page.getByRole('button', { name: /^🚚.*Entrega al cliente/ }).click();
    const dfm = page.getByTestId('delivery-form'); await dfm.waitFor();
    const dfl = l => dfm.getByLabel(l, { exact: true });
    await dfl('Cliente').locator(`option[value="${client.id}"]`).waitFor({ state: 'attached' });
    await dfl('Cliente').selectOption(client.id);
    const card = page.getByTestId('delivery-req').filter({ hasText: reqFolio });
    await card.waitFor();
    await card.getByRole('checkbox').check();
    const i1 = req.items[0]; const dq = Math.min(3, i1.available);
    await dfm.getByLabel(new RegExp(`Cantidad a entregar ${reqFolio} #${i1.line_number}$`)).fill(String(dq));
    await dfl('Lugar de entrega').fill('Almacén sintético del cliente (E2E escritura)');
    await dfl('Evidencia / remisión / acuse').fill(`REM-E2E-ENT-${n}`);
    await dfl('Entregó por el contratista').fill('QA Entrega E2E'); await dfl('Puesto de quien entrega').fill('Almacenista');
    await dfl('Recibió por el cliente').fill('QA Receptor E2E'); await dfl('Puesto de quien recibe').fill('Residente de obra');
    for (const [role, path] of [['deliverer', [[60, 40], [90, 70], [130, 30], [170, 80]]], ['receiver', [[50, 70], [110, 30], [150, 90], [210, 40]]]]) {
      const cv = page.getByTestId(`po-sign-${role}`).locator('canvas'); await cv.scrollIntoViewIfNeeded(); const bb = await cv.boundingBox();
      await page.mouse.move(bb.x + 30, bb.y + 90); await page.mouse.down(); for (const [dx, dy] of path) await page.mouse.move(bb.x + dx, bb.y + dy, { steps: 4 }); await page.mouse.up();
      await page.getByTestId(`po-sign-status-${role}`).filter({ hasText: 'Firma capturada' }).waitFor();
    }
    await dfm.getByLabel('Confirmación: Firma de quien entrega').check(); await dfm.getByLabel('Confirmación: Firma de quien recibe').check();
    await dfm.getByLabel('Fotografías de entrega').setInputFiles([{ name: 'entrega.png', mimeType: 'image/png', buffer: png(40, 40, Number(n) + 120) }]);
    await page.getByTestId('delivery-photo-count').filter({ hasText: '1 foto(s)' }).waitFor();
    const dres = page.waitForResponse(r => r.url().endsWith('/api/v1/reception/deliveries') && r.request().method() === 'POST');
    await dfm.getByRole('button', { name: /Guardar y firmar formato/ }).click();
    const dR = await dres; const dB = await dR.json();
    await page.getByTestId('delivery-locked').waitFor();
    const dm = flat(await page.getByTestId('delivery-save-msg').innerText());
    check(`entrega guardada (201): ${dB.folio} firmada y bloqueada`, dR.status() === 201 && /^ENT-/.test(dB.folio) && dB.status === 'signed' && dB.locked === true, JSON.stringify(dB).slice(0, 300));
    check('entrega: mensaje de éxito y formulario bloqueado', (await page.getByTestId('delivery-save-msg').getAttribute('data-kind')) === 'success' && dm.includes(dB.folio) && await dfm.getByRole('button', { name: /Guardar y firmar formato/ }).isDisabled(), dm);
    const hs = [...flat(await page.getByTestId('delivery-hashes').innerText()).matchAll(/código de integridad: ([0-9a-f]{64})/g)].map(m => m[1]);
    check('entrega: huellas registradas por el servidor (contenido y dos firmas distintas)', hs.length === 3 && hs[0] === dB.document_sha256 && hs[1] === dB.signatures?.deliverer && hs[2] === dB.signatures?.receiver && hs[1] !== hs[2], JSON.stringify(hs));
    await page.getByTestId('delivery-locked').getByRole('button', { name: 'Ver formato' }).click();
    const dlg = page.getByRole('dialog', { name: 'Formato de entrega' });
    const frame = page.frameLocator('iframe[title="Formato de entrega"]');
    await frame.getByText(dB.folio, { exact: true }).waitFor({ timeout: 60000 });
    await frame.locator('img.sigimg').nth(1).waitFor({ timeout: 20000 });
    const ft = flat(await frame.locator('body').innerText());
    check('formato: folio, requisición, lugar, firmantes, huella y 2 imágenes de firma', [dB.folio, reqFolio, 'Almacén sintético del cliente (E2E escritura)', 'QA ENTREGA E2E', 'QA RECEPTOR E2E', dB.document_sha256].every(x => ft.includes(x))
      && await frame.locator('img.sigimg').count() === 2 && (await frame.locator('img.sigimg').first().getAttribute('src')).startsWith('data:image/png'), ft.slice(0, 500));
    await shot(page, 'recw_2_formato');
    const dlP = page.waitForEvent('download');
    await dlg.getByRole('button', { name: /PDF/ }).click();
    const dl = await dlP; const pdfPath = require('path').join(require('os').tmpdir(), `sfw-${Date.now()}.pdf`); await dl.saveAs(pdfPath);
    const pdf = require('fs').readFileSync(pdfPath).toString('latin1'); require('fs').unlinkSync(pdfPath);
    check(`PDF ${dB.folio}.pdf con las imágenes de las firmas`, dl.suggestedFilename() === `${dB.folio}.pdf` && pdf.includes(dB.folio) && (pdf.match(/\/Subtype \/Image/g) || []).length >= 2);
    await dlg.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await dfm.getByRole('button', { name: /Nueva entrega/ }).click();
    await card.waitFor();
    check('«Nueva entrega» desbloquea el formato, conserva el cliente y el saldo de la requisición se actualiza', await dfm.getByRole('button', { name: /Guardar y firmar formato/ }).isEnabled() && await page.getByTestId('delivery-locked').count() === 0
      && await dfl('Cliente').inputValue() === client.id && (await api(`/api/v1/reception/deliverable?client=${client.id}`)).requisitions.find(r => r.folio === reqFolio).items[0].available === i1.available - dq
      && flat(await card.innerText()).includes(`${req.items.reduce((t, i) => t + i.available, 0) - dq} Disponible`), flat(await card.innerText()));

    // 4 · Matriz con los registros nuevos.
    await page.getByRole('button', { name: /^📋.*Matriz de recepción y entrega/ }).click();
    await page.getByRole('button', { name: /Todos los clientes/i }).click();
    const mx = page.getByTestId('reception-matrix');
    await mx.getByLabel('Buscar', { exact: true }).fill(dB.folio);
    const er = page.getByRole('row').filter({ hasText: dB.folio }); await er.waitFor();
    check('matriz: la entrega nueva aparece firmada y bloqueada', flat(await er.innerText()).toLowerCase().includes('firmada y bloqueada'));
    await mx.getByLabel('Buscar', { exact: true }).fill(body1.folio);
    await page.getByRole('row').filter({ hasText: body1.folio }).waitFor();
    check('matriz: la recepción nueva aparece con su OC', flat(await page.getByRole('row').filter({ hasText: body1.folio }).innerText()).includes(po.folio));
    await shot(page, 'recw_3_matriz');
  } catch (e) {
    await shot(page, 'recw_error');
    check('flujo E2E de escritura sin excepciones', false, String(e).slice(0, 500));
  }

  // 5 · Usuario sin rol Master Admin: aviso de solo consulta y 403 al guardar.
  if (NONADMIN) {
    const c2 = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); const p2 = await c2.newPage();
    try {
      await p2.goto(UI + '/');
      await p2.locator('input[type=email]').fill(NONADMIN); await p2.locator('input[type=password]').fill(PASSWORD);
      await p2.locator('button[type=submit]').click(); await p2.locator('nav button, [data-testid=role-no-access]').first().waitFor({ timeout: 20000 });
      // 11 dic 2026: un rol SIN configuración (qa.buyer en la base sintética) conserva el menú completo, como antes; el servidor
      // responde 403 y la pantalla explica cómo configurarlo (Usuarios y roles → Roles y permisos).
      await p2.locator('nav button').filter({ hasText: /Recepción y Entrega$/ }).click();
      check('rol sin configuración: aviso de rol sin secciones configuradas', await p2.getByTestId('role-unconfigured').isVisible()
        && /configurarlo en Usuarios y roles → Roles y permisos/.test(await p2.getByTestId('role-unconfigured').innerText()));
      await p2.getByRole('button', { name: /Registro de recepción/ }).click();
      await p2.getByTestId('reception-write-notice').waitFor();
      const notice = flat(await p2.getByTestId('reception-write-notice').innerText());
      check('rol sin configuración: «no puede guardar» con el motivo del servidor (sin secciones configuradas)', notice.includes('Tu usuario no puede guardar en Recepción y Entrega') && notice.includes('aún no tiene secciones configuradas'), notice.slice(0, 300));
      check('rol sin configuración: la consulta muestra el acceso denegado', await p2.getByTestId('reception-form').getByRole('alert').first().isVisible());
      const st = await p2.evaluate(async () => (await fetch('/api/v1/reception/write-status', { credentials: 'same-origin' })).status);
      check('rol sin configuración: el servidor responde 403 al estado del guardado', st === 403, st);
    } catch (e) { check('flujo no Master Admin sin excepciones', false, String(e).slice(0, 400)); }
    await c2.close();
  }
  check('sin errores JS', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
  await browser.close();
  const failed = results.filter(r => !r[1]);
  for (const [nm, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${nm}${!ok && d ? `  → ${d}` : ''}`);
  console.log(`\nRecepción y Entrega UI (escritura): ${results.length - failed.length}/${results.length} PASS`);
  process.exit(failed.length ? 1 : 0);
})();
