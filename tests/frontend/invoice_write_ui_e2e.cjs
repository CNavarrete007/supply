// Factura · E2E de ESCRITURA en el navegador (Chromium) contra Vite + API + MariaDB SINTÉTICAS (cuenta invoicewrite).
// Prepara con la API real una requisición sintética «lista para facturar» (OC-QA-R###A/B recibidas al 100 % y entrega aceptada) y
// después, desde la pantalla:
//  0. RECEPCIÓN PARCIAL (autorizado 9 dic 2026): sin ninguna entrega aceptada la pantalla no deja facturar (dice qué falta por
//     OC y no envía nada); con solo la OC A recibida y su entrega aceptada, la requisición aparece
//     «facturable (recepción parcial)», el contexto lo explica por OC, se registra la factura y su detalle la marca
//     «Recepción parcial» con lo pendiente en el historial (luego se elimina lógicamente y se completa la recepción);
//  1. FACTURAR (tarjeta 3) → registro con el XML del CFDI (el UUID se llena solo): el primer POST se corta (sin respuesta) y el
//     reintento reutiliza la MISMA Idempotency-Key (multipart/form-data con «payload» + «file»); formulario limpio y bloqueado;
//  2. el archivo XML se abre desde el almacenamiento privado (texto plano), edición con If-Match (Pagada + observaciones → v2);
//     otra sesión edita entretanto → 412 → recarga → guardado; reemplazo del archivo por un PDF (revisión 2);
//  3. matriz: CANCELAR (motivo) de una segunda factura, CANCELAR bloqueado en la pagada, ELIMINAR (número + motivo) → ya no aparece;
//     detalle con historial y «Ver archivo».
// Requiere SF_SYNTHETIC_WRITES=1 y una siembra nueva (seed_reception.sql → OC-QA-R###A/B sin recepciones). Nunca con datos reales.
// Uso: SF_SYNTHETIC_WRITES=1 SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... [SF_SHOTS=<dir>] node tests/frontend/invoice_write_ui_e2e.cjs
const { chromium } = require('playwright');
const crypto = require('crypto'); const zlib = require('zlib');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (process.env.SF_SYNTHETIC_WRITES !== '1' || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD) {
  console.error('BLOCKED: solo UI local con base SINTÉTICA, SF_SYNTHETIC_WRITES=1 y SF_QA_PASSWORD.'); process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const flat = s => String(s).replace(/\s+/g, ' ');
const crcT = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const png = (w, h, seed) => {
  const rows = []; for (let y = 0; y < h; y++) { const r = [0]; for (let x = 0; x < w; x++) r.push((x * 8 + seed * 40) % 256, (y * 6 + seed * 70) % 256, (x * y + seed * 90) % 256); rows.push(Buffer.from(r)); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
};
const purl = b => `data:image/png;base64,${b.toString('base64')}`;
const pdf = tag => Buffer.from(`%PDF-1.4\n% factura sintetica ${tag}\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`);
const cfdi = u => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="QA" Folio="${crypto.randomBytes(3).toString('hex')}" SubTotal="1000.00" Total="1160.00" Moneda="MXN"><cfdi:Complemento><tfd:TimbreFiscalDigital Version="1.1" UUID="${u}" FechaTimbrado="2026-12-01T10:00:00"/></cfdi:Complemento></cfdi:Comprobante>\n`);
const qty = v => String(Number(v));

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const writes = []; // { method, path, key, match, ctype, aborted }
  let cutNext = false;
  await context.route('**/api/v1/invoices**', route => {
    const r = route.request();
    if (r.method() === 'GET') return route.continue();
    const h = r.headers();
    const item = { method: r.method(), path: new URL(r.url()).pathname, key: h['idempotency-key'] || '', match: h['if-match'] || '', ctype: h['content-type'] || '', aborted: cutNext };
    writes.push(item);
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
    const send = async (method, path, data, extra = {}) => {
      const csrf = (await api('/api/v1/auth/csrf')).csrf_token;
      const r = await page.request.fetch(UI + path, { method, headers: { 'Content-Type': 'application/json', 'X-SF-CSRF': csrf, Origin: UI, 'Idempotency-Key': crypto.randomUUID(), ...extra }, data: JSON.stringify(data) });
      return { status: r.status(), body: await r.json().catch(() => ({})) };
    };
    const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const ws = await api('/api/v1/invoices/write-status');
    if (ws.code !== 'OK') throw new Error(`write-status de Factura ${ws.code}: la cuenta invoicewrite no está habilitada.`);

    // ---------- Preparación (API real): OC A recibida al 100 % + entrega PARCIAL aceptada (la OC B sigue sin recepción) ----------
    const orders = (await api('/api/v1/reception/orders?q=OC-QA-R&page=1&page_size=50')).items.filter(o => /^OC-QA-R\d{3}[AB]$/.test(o.folio) && !Number(o.receipt_count)).sort((a, b) => b.folio.localeCompare(a.folio));
    const pa = orders.find(o => o.folio.endsWith('A') && orders.some(x => x.folio === `${o.folio.slice(0, -1)}B`));
    if (!pa) throw new Error('Sin OC sintéticas nuevas «OC-QA-R###A/B»: ejecuta seed_reception.sql antes de esta prueba.');
    const pb = orders.find(o => o.folio === `${pa.folio.slice(0, -1)}B`);
    const reqFolio = `QA-RCV-REQ-${pa.folio.slice(7, 10)}`;
    const receive = async po => {
      const d = await api(`/api/v1/reception/orders/${po.id}`);
      const x = await send('POST', '/api/v1/reception/receipts', { purchase_order_id: po.id, receipt_date: today, type: 'total', quality: 'conforme', documentation: 'completa', evidence: 'REM-QA-FAC-UI', notes: '', lines: d.items.map(i => ({ line_number: i.line_number, received: qty(i.quantity), rejected: '0' })), photos: [] });
      check(`preparación: recepción total de ${po.folio} (201)`, x.status === 201, JSON.stringify(x.body).slice(0, 200));
    };
    const c1 = (await api('/api/v1/reception/deliverable?client=all')).clients.find(c => c.name === 'Cliente Sintético Uno');
    const deliver = async (type, seed) => {
      const dreq = (await api(`/api/v1/reception/deliverable?client=${c1.id}`)).requisitions.find(r => r.folio === reqFolio);
      const dx = await send('POST', '/api/v1/reception/deliveries', { client_id: c1.id, type, delivery_date: today, place: 'Almacén sintético QA', acceptance: 'accepted',
        lines: dreq.items.filter(i => i.available > 0).map(i => ({ requisition_id: dreq.id, item_id: i.id, quantity: qty(i.available) })), evidence: 'ACUSE-QA-FAC-UI', notes: '',
        delivered_by: { name: 'QA Entrega Contratista', position: 'Almacenista' }, received_by: { name: 'QA Recibe Cliente', position: 'Residente de obra', company: 'Cliente Sintético Uno' },
        signatures: { deliverer: { image: purl(png(120, 40, seed)), consent: true }, receiver: { image: purl(png(120, 40, seed + 64)), consent: true } }, photos: [] });
      check(`preparación: entrega ${type === 'complete' ? 'completa' : 'parcial'} aceptada de ${reqFolio} (201)`, dx.status === 201, JSON.stringify(dx.body).slice(0, 200));
      return dx.body;
    };
    const NUM = `QA-UI-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const pReq = (await api('/api/v1/invoices/requisitions')).items.find(r => r.folio === reqFolio);
    const pform = page.getByTestId('invoice-form'); const pf = l => pform.getByLabel(l, { exact: true });
    const selReq = page.getByLabel('Requisición entregada y aceptada');
    const openRegister = async () => {
      await page.locator('nav button').filter({ hasText: /^.{0,3}Factura$/ }).click();
      await page.getByRole('button', { name: /Registro de factura/ }).first().click();
      await selReq.locator('option', { hasText: reqFolio }).waitFor({ state: 'attached' });
      const t = flat(await selReq.locator('option', { hasText: reqFolio }).innerText());
      await selReq.selectOption(pReq.id); await page.getByTestId('invoice-readiness').waitFor();
      return t;
    };
    const fillPartial = async () => {
      await pf('Número de factura').fill(`${NUM}-P`);
      await pf('Emisor / razón social').fill('Contratista Sintético QA');
      await pf('Subtotal').fill('500'); await pf('Impuestos').fill('80');
      await pform.getByRole('button', { name: /Calcular total/ }).click();
      await pform.getByLabel('Archivo de la factura').setInputFiles({ name: 'Factura parcial QA UI.pdf', mimeType: 'application/pdf', buffer: pdf(`${NUM}-P`) });
    };

    // ---------- 0a · Sin ninguna entrega aceptada: no se puede facturar (la pantalla no envía nada) ----------
    const optBlocked = await openRegister();
    check('selector: sin recepciones la requisición aparece «recepción pendiente»', optBlocked.endsWith('recepción pendiente'), optBlocked);
    const bTxt = flat(await page.getByTestId('invoice-context').innerText());
    check('contexto bloqueado: cada OC con lo que falta y el mínimo (una entrega aceptada)', await page.getByTestId('invoice-readiness').getAttribute('data-state') === 'blocked'
      && [pa, pb].every(o => bTxt.includes(`${o.folio}: sin recepción, entrega sin aceptación del cliente`)) && bTxt.includes('se necesita al menos una entrega aceptada'), bTxt);
    await fillPartial();
    await pform.getByRole('button', { name: /Guardar factura/ }).click();
    const bMsg = flat(await page.getByTestId('invoice-save-msg').innerText());
    check('Guardar sin entrega aceptada: «no tiene ninguna entrega aceptada por el cliente» y no se envía el POST', bMsg.includes('aún no puede facturarse: no tiene ninguna entrega aceptada por el cliente')
      && bMsg.includes(`${pb.folio}: sin recepción`) && writes.filter(w => w.method === 'POST').length === 0, bMsg);

    // ---------- 0b · Recepción parcial: OC A recibida y su entrega aceptada → facturable ----------
    await receive(pa);
    const dpart = await deliver('partial', 3);
    await page.goto(UI + '/'); await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const optText = await openRegister();
    check('selector: la requisición aparece «facturable (recepción parcial)»', optText.endsWith('facturable (recepción parcial)'), optText);
    const pctx = page.getByTestId('invoice-readiness');
    const pTxt = flat(await page.getByTestId('invoice-context').innerText());
    check('contexto: facturable con recepción parcial, pendiente por OC y que se marcará en el historial', await pctx.getAttribute('data-state') === 'partial'
      && pTxt.includes('Facturable con recepción parcial') && pTxt.includes(`${pb.folio}: sin recepción, entrega sin aceptación del cliente`) && !pTxt.includes(`${pa.folio}:`)
      && pTxt.includes('quedará marcada como «recepción parcial»') && pTxt.includes(dpart.folio), pTxt);
    await fillPartial();
    check('sin error de requisición antes de guardar (lo parcial no bloquea)', await pform.getByRole('alert').count() === 0);
    const pres = page.waitForResponse(r => r.url().endsWith('/api/v1/invoices') && r.request().method() === 'POST');
    await pform.getByRole('button', { name: /Guardar factura/ }).click();
    const pr = await pres; const pinv = await pr.json();
    await page.waitForFunction(() => { const m = document.querySelector('[data-testid="invoice-save-msg"]'); return m && m.dataset.kind !== 'info'; });
    const pmsg = flat(await page.getByTestId('invoice-save-msg').innerText());
    check('factura con recepción parcial guardada (201, reception_scope=partial)', pr.status() === 201 && pinv.reception_scope === 'partial', JSON.stringify(pinv).slice(0, 300));
    check('mensaje de éxito: marcada como «recepción parcial» con lo pendiente', pmsg.includes(`Factura ${pinv.folio} registrada correctamente`) && pmsg.includes(`Marcada como «recepción parcial» en su historial (pendiente: ${pb.folio}: sin recepción`), pmsg);
    await shot(page, 'facw_0_parcial');
    await page.getByRole('button', { name: /Matriz de facturas/ }).first().click();
    await page.getByTestId('invoice-matrix').locator('[data-testid="invoice-client-card"][data-client="Cliente Sintético Uno"]').getByRole('button', { name: /Abrir matriz/ }).click();
    await page.getByRole('searchbox', { name: 'Buscar', exact: true }).fill(`${NUM}-P`);
    const rowP = page.getByRole('row').filter({ hasText: pinv.folio }); await rowP.waitFor();
    await rowP.getByRole('button', { name: /Ver$/ }).click();
    await page.getByTestId('invoice-history').waitFor();
    const pHist = flat(await page.getByTestId('invoice-history').innerText());
    check('detalle: insignia «Recepción parcial» y el historial con lo pendiente y la entrega aceptada', await page.getByTestId('invoice-detail-partial').count() === 1
      && pHist.includes(`Recepción parcial: ${pb.folio}: sin recepción, entrega sin aceptación del cliente (entrega aceptada: ${dpart.folio})`), pHist);
    await page.getByRole('dialog', { name: 'Detalle de factura' }).getByRole('button', { name: 'Cerrar' }).click();
    // La factura parcial sintética se elimina (lógicamente) y se completa la recepción para seguir con la requisición lista.
    const pdel = await send('DELETE', `/api/v1/invoices/${pinv.id}`, { confirm_number: `${NUM}-P`, reason: 'Factura parcial sintética de la prueba E2E' }, { 'If-Match': '"1"' });
    check('la factura parcial sintética se elimina lógicamente (200)', pdel.status === 200 && pdel.body.deleted === true, JSON.stringify(pdel.body).slice(0, 200));
    writes.length = 0;
    await receive(pb);
    await deliver('complete', 7);
    const req = (await api('/api/v1/invoices/requisitions')).items.find(r => r.folio === reqFolio);
    check(`${reqFolio} lista para facturar`, req && req.ready && !req.invoiced, JSON.stringify(req));
    await page.goto(UI + '/');
    await page.locator('nav button').first().waitFor({ timeout: 20000 });

    // ---------- 1 · FACTURAR → registro con el XML del CFDI (corte de red + reintento con la misma clave) ----------
    await page.locator('nav button').filter({ hasText: /^.{0,3}Factura$/ }).click();
    check('sin aviso de modo consulta (guardado habilitado)', await page.getByTestId('invoice-write-notice').count() === 0 && await page.getByText(/Modo consulta MariaDB/).count() === 0);
    await page.getByRole('button', { name: /Control de facturación/ }).click();
    const cv = page.getByTestId('invoice-control');
    await cv.locator(`tr[data-folio="${reqFolio}"]`).waitFor();
    await cv.getByRole('button', { name: `Facturar ${reqFolio}` }).click();
    const form = page.getByTestId('invoice-form'); await page.getByTestId('invoice-context').waitFor();
    const fld = l => form.getByLabel(l, { exact: true });
    const iv = l => fld(l).inputValue();
    const save = () => form.getByRole('button', { name: /Guardar factura|Guardando/ });
    const msg = async () => { // final message (never the transient «Guardando…»)
      await page.waitForFunction(() => { const m = document.querySelector('[data-testid="invoice-save-msg"]'); return m && m.dataset.kind !== 'info'; });
      const m = page.getByTestId('invoice-save-msg'); return [await m.getAttribute('data-kind'), flat(await m.innerText())];
    };
    check('FACTURAR: nueva captura con la requisición lista', await page.getByLabel('Requisición entregada y aceptada').inputValue() === req.id && flat(await page.getByTestId('invoice-context').innerText()).includes('Recibida al 100 % y aceptada por el cliente.'));
    const U1 = crypto.randomUUID().toUpperCase(); const X1 = cfdi(U1);
    await fld('Número de factura').fill(`${NUM}-1`);
    await fld('Emisor / razón social').fill('Contratista Sintético QA');
    await fld('Subtotal').fill('1,000'); await fld('Impuestos').fill('160');
    await form.getByRole('button', { name: /Calcular total/ }).click();
    await form.getByLabel('Archivo de la factura').setInputFiles({ name: 'CFDI QA UI.xml', mimeType: 'text/xml', buffer: X1 });
    await page.waitForFunction(u => document.querySelector('input[aria-label="UUID / Folio fiscal"]')?.value === u, U1, { timeout: 5000 }).catch(() => {});
    check('el UUID se llena solo desde el TimbreFiscalDigital del XML', await iv('UUID / Folio fiscal') === U1, await iv('UUID / Folio fiscal'));
    check('Calcular total = 1160.00', await iv('Total') === '1160.00');
    check('texto del archivo: máx. 8 MB y almacenamiento privado', (await form.innerText()).includes('máx. 8 MB') && (await form.innerText()).includes('almacenamiento privado'));
    cutNext = true;
    await save().click();
    let [kind, text] = await msg();
    check('registro: sin respuesta del servidor → reintento sin duplicar; el formulario sigue editable', kind === 'error' && text.includes('Presiona el botón otra vez') && await fld('Número de factura').isEnabled() && writes.length === 1 && writes[0].aborted, `${kind} ${text}`);
    const created = page.waitForResponse(r => r.url().endsWith('/api/v1/invoices') && r.request().method() === 'POST');
    await save().dblclick();
    const res1 = await created; const a = await res1.json();
    await page.getByTestId('invoice-mode').filter({ hasText: `Factura ${a.folio} guardada` }).waitFor();
    [kind, text] = await msg();
    const posts = writes.filter(w => w.method === 'POST');
    check('registro: el reintento usa la MISMA Idempotency-Key y el doble clic no envía otro POST', posts.length === 2 && /^[0-9a-f-]{36}$/.test(posts[0].key) && posts[0].key === posts[1].key, JSON.stringify(posts));
    check('registro: multipart/form-data con X-SF-CSRF (payload + file)', posts.every(p => p.ctype.startsWith('multipart/form-data; boundary=')), posts.map(p => p.ctype).join(' | '));
    check(`registro guardado (201): ${a.folio} ligado a ${pa.folio} y ${pb.folio}`, res1.status() === 201 && /^FAC-\d{4}-\d{4}$/.test(a.folio) && a.purchase_orders.join(',') === [pa.folio, pb.folio].sort().join(',') && a.file.mime === 'application/xml', JSON.stringify(a).slice(0, 300));
    check('registro: mensaje de éxito con folio, OC y archivo privado', kind === 'success' && [`Factura ${a.folio} registrada correctamente`, `${NUM}-1`, 'Archivo privado guardado (CFDI QA UI.xml'].every(x => text.includes(x)), text);
    check('registro: formulario limpio y bloqueado', await iv('Número de factura') === '' && await fld('Número de factura').isDisabled() && await save().isDisabled() && await page.getByLabel('Requisición entregada y aceptada').isDisabled());
    await page.getByTestId('invoice-context').getByRole('button', { name: new RegExp(a.folio) }).waitFor();
    check('la nueva factura aparece en el expediente de la requisición', flat(await page.getByTestId('invoice-context').innerText()).includes(`${a.folio} · ${NUM}-1`));
    await shot(page, 'facw_1_registro');

    // ---------- 2 · Archivo privado, edición con If-Match, conflicto de versión y reemplazo del archivo ----------
    await page.getByTestId('invoice-context').getByRole('button', { name: new RegExp(a.folio) }).click();
    await page.getByTestId('invoice-mode').filter({ hasText: `Modo actualización: ${a.folio}` }).waitFor();
    check('modo actualización: versión 1, UUID y archivo registrado', (await page.getByTestId('invoice-mode').innerText()).includes('versión 1') && await iv('UUID / Folio fiscal') === U1 && (await page.getByTestId('invoice-file').innerText()).includes('CFDI QA UI.xml'));
    const fileRes = page.waitForResponse(r => r.url().endsWith(`/api/v1/invoices/${a.id}/file`));
    await form.getByRole('button', { name: /Ver archivo registrado/ }).click();
    check('Ver archivo registrado: GET del almacenamiento privado (200)', (await fileRes).status() === 200);
    const fv = page.getByTestId('invoice-file-view'); await fv.getByTestId('invoice-file-text').waitFor();
    check('XML mostrado como texto (bytes íntegros) con descarga', (await fv.getByTestId('invoice-file-text').innerText()).includes(`UUID="${U1}"`) && (await fv.locator('a[download]').getAttribute('href')).startsWith('blob:') && flat(await fv.innerText()).includes('revisión 1'));
    await fv.getByRole('button', { name: 'Cerrar' }).click();
    await form.getByRole('button', { name: /Guardar factura/ }).click();
    [kind, text] = await msg();
    check('sin cambios: no envía nada', text.includes('No hay cambios que guardar.') && writes.filter(w => w.method === 'PUT').length === 0);
    await fld('Estatus').selectOption('paid');
    check('el estatus no ofrece «Cancelada» (se cancela con su botón y motivo)', await fld('Estatus').locator('option[value="cancelled"]').count() === 0 && await form.getByRole('button', { name: /Cancelar factura/ }).isEnabled());
    await fld('Observaciones').fill('Pagada por transferencia sintética (E2E)');
    const put1 = page.waitForResponse(r => r.url().endsWith(`/api/v1/invoices/${a.id}`) && r.request().method() === 'PUT');
    await save().click();
    const e1 = await put1; const e1b = await e1.json();
    await page.getByTestId('invoice-save-msg').filter({ hasText: 'actualizada correctamente' }).waitFor();
    [kind, text] = await msg();
    const puts = writes.filter(w => w.method === 'PUT');
    check('edición: PUT JSON con If-Match "1" e Idempotency-Key', puts.length === 1 && puts[0].match === '"1"' && puts[0].ctype.startsWith('application/json') && /^[0-9a-f-]{36}$/.test(puts[0].key), JSON.stringify(puts));
    check('edición guardada (200): versión 2, estatus y observaciones', e1.status() === 200 && e1b.version === 2 && kind === 'success' && text.includes('(versión 2): estatus, observaciones'), `${e1.status()} ${text}`);
    await page.getByTestId('invoice-mode').filter({ hasText: 'versión 2' }).waitFor();
    // Otra sesión edita la factura (versión 2 → 3) mientras la pantalla sigue en la versión 2.
    const other = await send('PUT', `/api/v1/invoices/${a.id}`, { invoice_number: `${NUM}-1`, fiscal_uuid: U1, issue_date: today, due_date: '', currency: 'MXN', status: 'paid', issuer: 'Contratista Sintético QA', receiver: 'Cliente Sintético Uno', subtotal: '1000.00', taxes: '160.00', total: '1160.00', payment_terms: 'Transferencia', notes: 'Pagada por transferencia sintética (E2E)' }, { 'If-Match': '"2"' });
    check('otra sesión edita la factura (200, versión 3)', other.status === 200 && other.body.version === 3, JSON.stringify(other.body).slice(0, 200));
    await form.getByLabel('Archivo de la factura').setInputFiles({ name: 'Factura QA UI.pdf', mimeType: 'application/pdf', buffer: pdf(NUM) });
    const put2 = page.waitForResponse(r => r.url().endsWith(`/api/v1/invoices/${a.id}`) && r.request().method() === 'PUT');
    await save().click();
    const e2 = await put2; const e2b = await e2.json();
    [kind, text] = await msg();
    check('conflicto: 412 STALE_VERSION con mensaje claro (nada se sobrescribe)', e2.status() === 412 && e2b.error?.code === 'STALE_VERSION' && kind === 'error' && text.includes('cambió'), `${e2.status()} ${text}`);
    await page.getByTestId('invoice-mode').filter({ hasText: 'versión 3' }).waitFor({ timeout: 10000 });
    check('la pantalla recarga la versión 3 con los datos de la otra sesión', await iv('Condiciones / método de pago') === 'Transferencia');
    await form.getByLabel('Archivo de la factura').setInputFiles({ name: 'Factura QA UI.pdf', mimeType: 'application/pdf', buffer: pdf(NUM) });
    const put3 = page.waitForResponse(r => r.url().endsWith(`/api/v1/invoices/${a.id}`) && r.request().method() === 'PUT');
    await save().click();
    const e3 = await put3; const e3b = await e3.json();
    await page.getByTestId('invoice-save-msg').filter({ hasText: 'Archivo reemplazado' }).waitFor();
    [kind, text] = await msg();
    const p3 = writes.filter(w => w.method === 'PUT').at(-1);
    check('reemplazo del archivo: If-Match "3", revisión 2 (PDF)', e3.status() === 200 && p3.match === '"3"' && e3b.document_revision_number === 2 && e3b.file?.mime === 'application/pdf' && text.includes('Archivo reemplazado: revisión 2'), `${e3.status()} ${text}`);
    await page.getByTestId('invoice-mode').filter({ hasText: 'versión 4' }).waitFor();
    check('el archivo vigente es el PDF (revisión 2)', (await page.getByTestId('invoice-file').innerText()).includes('Factura QA UI.pdf') && (await page.getByTestId('invoice-file').innerText()).includes('revisión 2'));
    // «UUID / Folio fiscal» de captura libre y sin límite (8-9 dic 2026): se teclea texto (letra O, espacios, acento, «ñ», símbolo) y se guarda en MariaDB tal cual.
    // Sin la migración FU1 la columna solo acepta 64 caracteres ASCII: entonces se teclea el mismo texto sin acento ni símbolos.
    const FU1 = (await (await page.request.get(`${UI}/api/v1/invoices/write-status`)).json()).fiscal_uuid?.fu1 === true; console.log(`  · base ${FU1 ? 'CON' : 'SIN'} la migración FU1`);
    const FREE = FU1 ? ' Folio libre DO11 en trámite «ñ» № 7 ' : ' Folio libre DO11 en tramite ';
    await fld('UUID / Folio fiscal').fill(''); await fld('UUID / Folio fiscal').focus(); await page.keyboard.type(FREE, { delay: 5 });
    check('UUID de texto libre: se conserva cada carácter tecleado y sin alerta mientras se escribe', await form.getByRole('alert').count() === 0 && await iv('UUID / Folio fiscal') === FREE, await iv('UUID / Folio fiscal'));
    const put4 = page.waitForResponse(r => r.url().endsWith(`/api/v1/invoices/${a.id}`) && r.request().method() === 'PUT');
    await save().click();
    const e4 = await put4; const e4b = await e4.json();
    await page.getByTestId('invoice-mode').filter({ hasText: 'versión 5' }).waitFor();
    [kind, text] = await msg();
    const p4 = writes.filter(w => w.method === 'PUT').at(-1);
    const g4 = await (await page.request.get(`${UI}/api/v1/invoices/${a.id}`)).json();
    check('UUID de texto libre guardado (PUT 200, If-Match "4", versión 5, solo cambia el UUID)', e4.status() === 200 && p4.match === '"4"' && e4b.version === 5 && (e4b.changed || []).join() === 'fiscal_uuid' && kind === 'success', `${e4.status()} ${text} ${JSON.stringify(e4b).slice(0, 200)}`);
    check('MariaDB guarda el texto libre tal cual (solo sin los espacios de los extremos) y la pantalla lo recarga', g4.item?.fiscal_uuid === FREE.trim() && await iv('UUID / Folio fiscal') === FREE.trim(), `${g4.item?.fiscal_uuid} | ${await iv('UUID / Folio fiscal')}`);
    await shot(page, 'facw_2_edicion');

    // ---------- 3 · Matriz: segunda factura, CANCELAR, ELIMINAR, detalle ----------
    const b = await (async () => {
      const csrf = (await api('/api/v1/auth/csrf')).csrf_token;
      const r = await page.request.post(UI + '/api/v1/invoices', { headers: { 'X-SF-CSRF': csrf, Origin: UI, 'Idempotency-Key': crypto.randomUUID() },
        multipart: { payload: JSON.stringify({ requisition_id: req.id, invoice_number: `${NUM}-2`, fiscal_uuid: '', issue_date: today, due_date: '', currency: 'MXN', status: 'registered', issuer: 'Contratista Sintético QA', receiver: 'Cliente Sintético Uno', subtotal: '', taxes: '80.00', total: '580.00', payment_terms: '', notes: '' }),
          file: { name: 'Factura QA UI 2.pdf', mimeType: 'application/pdf', buffer: pdf(`${NUM}-2`) } } });
      return { ...(await r.json()), http: r.status() };
    })();
    check('segunda factura registrada por la API (201)', b.http === 201 && /^FAC-/.test(b.folio), JSON.stringify(b).slice(0, 200));
    await page.getByRole('button', { name: /Matriz de facturas/ }).first().click();
    const mx = page.getByTestId('invoice-matrix');
    await mx.locator('[data-testid="invoice-client-card"][data-client="Cliente Sintético Uno"]').getByRole('button', { name: /Abrir matriz/ }).click();
    await page.getByRole('searchbox', { name: 'Buscar', exact: true }).fill(NUM);
    const rowA = page.getByRole('row').filter({ hasText: a.folio }); const rowB = page.getByRole('row').filter({ hasText: b.folio });
    await rowB.waitFor();
    check('matriz: las dos facturas nuevas con su archivo', await rowA.count() === 1 && flat(await rowB.innerText()).includes('application/pdf'));
    await rowA.getByRole('button', { name: 'CANCELAR' }).click();
    check('CANCELAR la pagada: bloqueado con explicación', (await page.getByTestId('invoice-cancel').innerText()).includes('Está pagada') && await page.getByTestId('invoice-cancel').getByRole('button', { name: 'Cancelar factura' }).count() === 0);
    await page.getByTestId('invoice-cancel').getByRole('button', { name: 'Cerrar' }).last().click();
    await rowB.getByRole('button', { name: 'CANCELAR' }).click();
    const cd = page.getByTestId('invoice-cancel');
    await cd.getByLabel('Motivo de la cancelación').fill('corto');
    await cd.getByRole('button', { name: 'Cancelar factura' }).click();
    check('CANCELAR exige motivo (mín. 10) sin enviar nada', (await page.getByTestId('invoice-cancel-msg').innerText()).includes('mínimo 10 caracteres') && writes.filter(w => w.method === 'PATCH').length === 0);
    await cd.getByLabel('Motivo de la cancelación').fill('Sustituida por la factura corregida (E2E)');
    const pt = page.waitForResponse(r => r.url().endsWith(`/api/v1/invoices/${b.id}/cancel`) && r.request().method() === 'PATCH');
    await cd.getByRole('button', { name: 'Cancelar factura' }).click();
    const cres = await pt;
    await page.getByTestId('invoice-flash').filter({ hasText: 'cancelada' }).waitFor();
    const patch = writes.filter(w => w.method === 'PATCH');
    check('CANCELAR: PATCH con If-Match "1" (200) y aviso en la matriz', cres.status() === 200 && patch.length === 1 && patch[0].match === '"1"' && (await page.getByTestId('invoice-flash').innerText()).includes(`Factura ${b.folio} (${NUM}-2) cancelada`));
    await rowB.filter({ hasText: 'Cancelada' }).waitFor();
    check('la fila muestra «Cancelada» (total tachado)', await rowB.locator('td.line-through').count() === 1);
    await rowB.getByRole('button', { name: 'ELIMINAR' }).click();
    const dd = page.getByTestId('invoice-delete');
    check('ELIMINAR explica que es lógica y conserva la auditoría', (await dd.innerText()).includes('La eliminación es lógica'));
    await dd.getByLabel('Número de factura a eliminar').fill('OTRO-1');
    await dd.getByLabel('Motivo de la eliminación').fill('Registrada por error en la prueba E2E');
    await dd.getByRole('button', { name: 'Eliminar', exact: true }).click();
    check('ELIMINAR exige el número exacto (sin enviar)', (await page.getByTestId('invoice-delete-msg').innerText()).includes(`Escribe exactamente el número de factura (${NUM}-2)`) && writes.filter(w => w.method === 'DELETE').length === 0);
    await dd.getByLabel('Número de factura a eliminar').fill(`${NUM}-2`.toLowerCase());
    const dres = page.waitForResponse(r => r.url().endsWith(`/api/v1/invoices/${b.id}`) && r.request().method() === 'DELETE');
    await dd.getByRole('button', { name: 'Eliminar', exact: true }).click();
    const dr = await dres;
    await page.getByTestId('invoice-flash').filter({ hasText: 'eliminada' }).waitFor();
    const dels = writes.filter(w => w.method === 'DELETE');
    check('ELIMINAR: DELETE con If-Match "2" (200) y aviso', dr.status() === 200 && dels.length === 1 && dels[0].match === '"2"' && (await page.getByTestId('invoice-flash').innerText()).includes('Su número queda libre'));
    await rowB.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
    check('la eliminada ya no aparece en la matriz', await rowB.count() === 0 && await rowA.count() === 1);
    await rowA.getByRole('button', { name: 'ELIMINAR' }).click();
    check('ELIMINAR la pagada: bloqueado', (await page.getByTestId('invoice-delete').innerText()).includes('Está pagada'));
    await page.getByTestId('invoice-delete').getByRole('button', { name: 'Cerrar' }).last().click();
    await rowA.getByRole('button', { name: /Ver$/ }).click();
    await page.getByTestId('invoice-history').waitFor();
    const hist = flat(await page.getByTestId('invoice-history').innerText());
    check('detalle: historial (Registrada + 4 ediciones) con actor', (hist.match(/Editada/g) || []).length === 4 && hist.includes('Registrada') && hist.includes('QA Admin A'), hist);
    const dfile = page.waitForResponse(r => r.url().endsWith(`/api/v1/invoices/${a.id}/file`));
    await page.getByTestId('invoice-detail').getByRole('button', { name: /Ver archivo/ }).click();
    check('detalle: «Ver archivo» abre el PDF vigente (200)', (await dfile).status() === 200);
    await page.getByTestId('invoice-file-view').locator('iframe').waitFor();
    check('PDF en visor integrado (blob:, revisión 2)', (await page.getByTestId('invoice-file-view').locator('iframe').getAttribute('src')).startsWith('blob:') && flat(await page.getByTestId('invoice-file-view').innerText()).includes('revisión 2'));
    await shot(page, 'facw_3_archivo');
    await page.getByTestId('invoice-file-view').getByRole('button', { name: 'Cerrar' }).click();
    await page.getByRole('dialog', { name: 'Detalle de factura' }).getByRole('button', { name: 'Cerrar' }).click();
    await page.setViewportSize({ width: 390, height: 900 });
    check('sin desbordamiento horizontal en móvil', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  } catch (e) {
    check('flujo E2E sin excepciones', false, String(e).slice(0, 500));
  }
  check('sin errores JS', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
  await browser.close();
  const failed = results.filter(r => !r[1]);
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${!ok && d ? `  → ${d}` : ''}`);
  console.log(`\nFactura escritura UI: ${results.length - failed.length}/${results.length} PASS`);
  process.exit(failed.length ? 1 : 0);
})();
