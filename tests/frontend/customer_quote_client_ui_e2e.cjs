// Cotizaciones › entrega al cliente (Fase 1, 3 dic 2026) · E2E de interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS.
// ESCRIBE: por la API crea requisición, validación, RFQ, cotización de proveedor y cotización al cliente, y la lleva a «Autorizada
// internamente» con tres Master Admin sintéticos (Comprador qa.admin.a, Revisó qa.admin.b, Autorizó qa.admin.e). Después, en el
// navegador del Comprador: tarjeta 9 ENVIAR AL CLIENTE sin PDF → «Ir a la tarjeta 7»; tarjeta 7 «Emitir PDF oficial» con la
// respuesta PERDIDA la primera vez (el servidor sí la procesa) y reintento con la MISMA Idempotency-Key; descarga idéntica (SHA-256);
// tarjeta 9 registrar envío (validación de fecha) y decisión «Aprobada» con evidencia PNG (y un archivo falso rechazado por contenido);
// historial y descargas; segunda cotización: otra persona emite primero (409 → se recarga) y decisión «Solicita modificación»;
// cotización importada: no se emite ni se decide. Exige SF_SYNTHETIC_WRITES=1.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 node tests/frontend/customer_quote_client_ui_e2e.cjs
const { chromium } = require('playwright');
const { randomUUID, createHash } = require('crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const USERS = { buy: process.env.SF_USER || 'qa.admin.a@supplyflow.invalid', rev: process.env.SF_REVIEWER_USER || 'qa.admin.b@supplyflow.invalid', apr: process.env.SF_APPROVER_USER || 'qa.admin.e@supplyflow.invalid' };
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') { console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const sha = b => createHash('sha256').update(b).digest('hex');
const RUN = Math.random().toString(16).slice(2, 8).toUpperCase();
const TZ = 'America/Mexico_City';
const localDay = (offset = 0) => new Date(Date.now() + offset * 86400000).toLocaleDateString('en-CA', { timeZone: TZ });

(async () => {
  const browser = await chromium.launch();
  const sessions = {};
  const open = async who => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1, timezoneId: TZ, acceptDownloads: true });
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill(USERS[who]); await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click(); await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await page.request.get(UI + p)).json();
    const post = async (p, data, ifm) => { const csrf = (await api('/api/v1/auth/csrf')).csrf_token; const r = await page.request.post(UI + p, { headers: { 'X-SF-CSRF': csrf, 'Idempotency-Key': randomUUID(), ...(ifm ? { 'If-Match': `"${ifm}"` } : {}) }, data }); return [r.status(), await r.json().catch(() => ({}))]; };
    const me = (await api('/api/v1/auth/me')).user;
    sessions[who] = { page, api, post, me, errors };
    return sessions[who];
  };
  const must = ([s, o], what) => { if (s !== 200 && s !== 201) throw new Error(`BLOCKED: ${what} (${s} ${JSON.stringify(o).slice(0, 300)})`); return o; };
  try {
    const B = await open('buy'); const R = await open('rev'); const A = await open('apr');
    check('tres personas distintas con sesión (Comprador, Revisó, Autorizó)', new Set([B.me.public_id, R.me.public_id, A.me.public_id]).size === 3);
    const day = localDay(); const year = Number(day.slice(0, 4));
    // ---------- Fixtures por la API: cotización al cliente «Autorizada internamente» ----------
    const authorized = async tag => {
      const cat = await B.api('/api/v1/recovery/catalogs'); const client = cat.clients.find(c => c.status === 'active' && c.code); const cats = cat.categories.filter(c => c.active).map(c => c.name);
      const folio = (await B.api(`/api/v1/recovery/folio?client_id=${client.id}&date=${day}&mode=formal`)).folio;
      const req = must(await B.post('/api/v1/recovery/requisitions', { folio, client_id: client.id, request_date: day, need_date: `${year + 1}-06-01`, project: `PRY-ENTUI-${RUN}`, contract: 'CTO', client_reference: `ENTUI-${RUN}-${tag}`,
        priority: 'normal', delivery_place: 'Almacén', requester_name: 'QA', requester_email: 'qa@cliente.invalid', budget: '', currency: 'MXN', description: `Requisición sintética entrega UI ${RUN}`, notes: null,
        source: { type: 'Requisición formal del cliente', date: day, reference: null, notes: null, requirement: 'formal', due_date: null, owner: null },
        items: [{ id: null, description: `Equipo entrega UI ${RUN}${tag}`, quantity: '3', unit: 'pza', category: cats[0] }], document: null }), 'requisición');
      const vb = (await B.api('/api/v1/contractor-management/validation-setup')).buyers.find(b => b.has_user && b.with_access);
      must(await B.post('/api/v1/contractor-management/validations', { requisition_id: req.id, buyer_id: vb.id, technical: 'Conforme', contract: 'Conforme', budget: 'Disponible', strategy: 'Competencia abierta',
        min_quotes: '1', deadline: `${year + 1}-01-20`, criteria: 'Precio', notes: `ENTUI ${RUN}` }), 'validación del contratista');
      const rs = await B.api('/api/v1/quotes/rfq-setup'); const sup = rs.suppliers.find(x => ['authorized', 'active'].includes(x.status));
      const lines = (await B.api(`/api/v1/quotes/rfq-requisitions/${req.id}`)).items;
      const f = must(await B.post('/api/v1/quotes/rfqs', { requisition_id: req.id, supplier_id: sup.id, contact_id: rs.contacts[0].id, issue_date: day, deadline: day, required_date: null, currency: 'MXN',
        delivery_place: '', docs: '', conditions: '', status: 'sent', items: lines.map(l => l.id) }), 'RFQ');
      const it = (await B.api(`/api/v1/quotes/rfqs/${f.id}`)).items;
      const q = must(await B.post('/api/v1/quotes/supplier-quotes', { rfq_id: f.id, supplier_reference: `P-ENTUI-${RUN}${tag}`, quote_date: day, valid_until: null, vat: '16', currency: 'MXN', lead_days: '5', payment: 'PPD',
        technical: '100', documentation: '100', notes: '', document: null, lines: [{ line_number: Number(it[0].line_number), offered: true, qty: '3', price: '2750' }] }), 'cotización de proveedor');
      const cq = must(await B.post('/api/v1/quotes/customer-quotes', { requisition_id: req.id, issue_date: day, valid_until: `${year + 1}-01-31`, currency: 'MXN', preparer_id: B.me.public_id,
        reviewer_id: R.me.public_id, approver_id: A.me.public_id, lead_time: '5 días', delivery_place: '', payment_terms: '', warranty: '', inclusions: '', exclusions: '', notes: '', fx_date: day,
        usd_mxn: null, eur_mxn: null, fx_source: 'Manual', discount: '0', vat: '16', sf_enabled: false, sf_pct: '0', sf_comments: '',
        lines: [{ line_id: lines[0].id, source: 'offer', quote_id: q.id, qty: '3', handling: '0', margin: '20', brand_model: '' }] }), 'borrador al cliente');
      let ver = cq.version;
      for (const [S, step] of [[B, 'validate-buyer'], [R, 'review'], [A, 'authorize']]) { must(await S.post(`/api/v1/quotes/customer-quotes/${cq.id}/${step}`, {}, ver), step); ver += 1; }
      return { ...cq, version: ver };
    };
    const awardsBefore = (await B.api('/api/v1/quotes/awards?status=all&page_size=1')).total;
    const cq = await authorized('A');
    // ---------- Navegación ----------
    const P = B.page;
    const toQuotes = async name => { await P.locator('nav button').filter({ hasText: /Cotizaciones y Comparativo$/ }).click(); await P.getByRole('button', { name }).first().click(); };
    const toCard9Row = async (folio, group = 'Por atender') => {
      await P.reload(); await P.locator('nav button').first().waitFor({ timeout: 20000 });
      await toQuotes(/Decisión del cliente/);
      await P.getByTestId('cqd-client-card').first().click(); await P.getByTestId('cqd-list').waitFor();
      if (group !== 'Por atender') { await P.getByTestId('cqd-list').getByRole('button', { name: group, exact: true }).click(); await P.waitForTimeout(400); }
      const row = P.locator(`[data-testid="cqd-quote"][data-folio="${folio}"]`);
      for (let i = 0; i < 30 && !(await row.count()); i++) {
        const next = P.getByRole('button', { name: 'Página siguiente' }); if (!(await next.count()) || !(await next.isEnabled())) break;
        await next.click(); await P.waitForTimeout(400);
      }
      await row.first().waitFor({ timeout: 10000 }); return row.first();
    };
    const writes = [];
    P.on('request', r => { if (r.method() === 'POST' && /\/customer-quotes\/[^/]+\/(issue|send|decision)$/.test(r.url())) writes.push(r); });

    // ---------- 1) Tarjeta 9: ENVIAR AL CLIENTE sin PDF oficial → «Ir a la tarjeta 7» ----------
    let row = await toCard9Row(cq.folio);
    await row.getByTestId('cqd-send').click();
    await P.getByTestId('cqd-notice').waitFor();
    const n1 = flat(await P.getByTestId('cqd-notice').innerText());
    check('sin PDF oficial: «Primero emite el PDF oficial … tarjeta 7» y no se envía nada', n1.includes(`Primero emite el PDF oficial de ${cq.folio} en la tarjeta 7`) && writes.length === 0, n1);
    await P.getByTestId('cqd-go-format').click();
    await P.getByTestId('format-delivery').waitFor({ timeout: 20000 });
    await P.locator('[data-testid="format-delivery"][data-stage="authorized"]').waitFor({ timeout: 20000 });
    check('«Ir a la tarjeta 7» abre el formato de esa cotización, lista para emitir', (await P.getByRole('combobox', { name: 'Cotización al cliente' }).inputValue()) === cq.id && await P.getByTestId('format-issue').isVisible());
    const f0 = flat(await P.getByTestId('format-doc').contentFrame().locator('body').innerText());
    check('el formato autorizado no lleva la marca de borrador', !f0.includes('NO VÁLIDA PARA EL CLIENTE') && f0.includes(cq.folio));

    // ---------- 2) Emitir PDF oficial: respuesta perdida + reintento con la misma clave ----------
    await P.getByTestId('format-issue').click(); await P.getByTestId('format-issue-dialog').waitFor();
    check('diálogo de emisión: explica bloqueo de la revisión y que SupplyFlow no envía correos', /queda bloqueada/.test(await P.getByTestId('format-issue-dialog').innerText()) && /no envía el correo/.test(await P.getByTestId('format-issue-dialog').innerText()));
    let lost = true;
    await P.route(`**/api/v1/quotes/customer-quotes/${cq.id}/issue`, async route => {
      if (lost) { lost = false; await route.fetch(); await route.abort('connectionreset'); return; } // el servidor la procesa; el navegador no recibe la respuesta
      await route.continue();
    });
    await P.getByTestId('format-issue-confirm').click();
    await P.locator('[data-testid="format-issue-result"][data-kind="error"]').waitFor({ timeout: 60000 });
    const lostTxt = flat(await P.getByTestId('format-issue-result').innerText());
    check('respuesta perdida: «No se confirmó … sin duplicarla»', lostTxt.includes('No se confirmó (sin respuesta del sistema)') && lostTxt.includes('sin duplicarla'), lostTxt);
    const ok2 = P.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/customer-quotes/${cq.id}/issue`));
    await P.getByTestId('format-issue-confirm').click();
    const r2 = await ok2; const b2 = await r2.json();
    const [w1, w2] = writes.filter(w => w.url().endsWith('/issue'));
    const pdfSent = Buffer.from(w2.postDataJSON().document.data, 'base64');
    check('reintento: misma Idempotency-Key y mismo archivo; 200 «replayed» (no se duplicó)', r2.status() === 200 && b2.replayed === true && w1.headers()['idempotency-key'] === w2.headers()['idempotency-key']
      && w1.postData() === w2.postData() && w2.headers()['if-match'] === `"${cq.version}"`, JSON.stringify(b2).slice(0, 200));
    check('el PDF subido es un PDF real (≤ 8 MB) y su huella coincide con la registrada', pdfSent.subarray(0, 5).toString() === '%PDF-' && pdfSent.length <= 8 * 1024 * 1024 && sha(pdfSent) === b2.pdf_sha256, `${pdfSent.length} bytes`);
    await P.locator('[data-testid="format-delivery"][data-stage="issued"]').waitFor({ timeout: 20000 });
    const pnl = flat(await P.getByTestId('format-delivery').innerText());
    check('tarjeta 7: «PDF oficial emitido el …» y siguiente paso (tarjeta 9), sin la huella a la vista', pnl.includes('PDF oficial emitido el') && !pnl.includes(b2.pdf_sha256) && !pnl.includes('SHA-256') && pnl.includes('registra el envío en la tarjeta 9') && !(await P.getByTestId('format-issue').count()), pnl);
    const dl = P.waitForEvent('download');
    await P.getByTestId('format-official').click();
    const file = await (await dl).path(); const bytes = require('fs').readFileSync(file);
    check('«Descargar PDF oficial» baja exactamente el archivo emitido (misma huella)', sha(bytes) === b2.pdf_sha256 && (await (await dl).suggestedFilename()).endsWith('.pdf'));
    const d1 = (await B.api(`/api/v1/quotes/customer-quotes/${cq.id}`)).item;
    check('API: document_status issued, sigue «Autorizada internamente», no editable', d1.document_status === 'issued' && d1.legacy_status === 'Autorizada internamente' && d1.issued?.sha256 === b2.pdf_sha256);

    // ---------- 3) Tarjeta 9: registrar envío ----------
    row = await toCard9Row(cq.folio);
    await row.getByTestId('cqd-send').click();
    const sd = P.getByTestId('cqd-send-dialog'); await sd.waitFor({ timeout: 15000 });
    check('diálogo de envío: SupplyFlow no envía correos, ligado al PDF oficial (sin huella a la vista) y descarga', flat(await sd.innerText()).includes('SupplyFlow no envía correos') && flat(await sd.innerText()).includes('El envío queda ligado al PDF oficial')
      && !flat(await sd.innerText()).includes(b2.pdf_sha256.slice(0, 16)) && !flat(await sd.innerText()).includes('SHA-256') && await sd.getByRole('link', { name: 'Descargar PDF oficial' }).count() === 1);
    const before = writes.length;
    await sd.getByLabel('Fecha del envío').fill(localDay(1));
    await sd.getByRole('textbox', { name: 'Enviada a' }).fill(`Compras del cliente ${RUN}`);
    await sd.getByTestId('cqd-send-record').click();
    check('fecha futura: la pantalla lo marca y no envía nada', flat(await sd.innerText()).includes('El envío no puede tener fecha futura') && writes.length === before);
    await sd.getByLabel('Fecha del envío').fill(day);
    await sd.getByLabel('Hora del envío').fill('09:45');
    await sd.getByRole('combobox', { name: 'Medio de envío' }).selectOption('messaging');
    await sd.getByRole('textbox', { name: 'Correo o teléfono del destinatario' }).fill('compras@cliente.invalid');
    await sd.getByRole('textbox', { name: 'Nota del envío' }).fill(`Enviada por WhatsApp ${RUN}`);
    const rs = P.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/customer-quotes/${cq.id}/send`));
    await sd.getByTestId('cqd-send-record').click();
    const r3 = await rs; const b3 = await r3.json(); const sbody = r3.request().postDataJSON();
    check('envío: 200 «Enviada al cliente», cuerpo exacto e If-Match vigente', r3.status() === 200 && b3.status === 'Enviada al cliente' && b3.sent_at === `${day} 09:45`
      && JSON.stringify(Object.keys(sbody)) === JSON.stringify(['sent_date', 'sent_time', 'channel', 'recipient', 'recipient_contact', 'note']) && sbody.channel === 'messaging'
      && r3.request().headers()['if-match'] === `"${cq.version + 1}"`, JSON.stringify(b3).slice(0, 200));
    await P.getByTestId('cqd-notice').filter({ hasText: 'Enviada al cliente' }).waitFor({ timeout: 10000 });
    row = await toCard9Row(cq.folio);
    check('fila: «Enviada al cliente», sin ENVIAR y con REGISTRAR DECISIÓN', flat(await row.innerText()).includes('Enviada al cliente') && !(await row.getByTestId('cqd-send').count()) && await row.getByTestId('cqd-decide').count() === 1);

    // ---------- 4) Registrar decisión «Aprobada» con evidencia ----------
    await row.getByTestId('cqd-decide').click();
    const dd = P.getByTestId('cqd-decision'); await dd.waitFor({ timeout: 15000 });
    check('diálogo de decisión: ligado al PDF enviado (sin huella a la vista) y con quién registra', flat(await dd.innerText()).includes('La decisión queda ligada al PDF enviado.') && !flat(await dd.innerText()).includes('SHA-256') && flat(await dd.innerText()).includes(`Registra ${B.me.name}`));
    await dd.getByText('Aprobada por el cliente').click();
    await dd.getByRole('textbox', { name: 'Quién decide por el cliente' }).fill(`Gerente de compras ${RUN}`);
    await dd.getByLabel('Hora de la decisión').fill('16:20');
    const fake = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(40, 1)]);
    await dd.getByLabel('Evidencia de la decisión').setInputFiles({ name: 'aceptacion.png', mimeType: 'image/png', buffer: fake });
    const before2 = writes.length;
    await dd.getByTestId('cqd-record').click();
    await dd.getByTestId('cqd-result').waitFor();
    check('evidencia falsa (GIF con nombre .png): se rechaza por su contenido y no se envía', flat(await dd.getByTestId('cqd-result').innerText()).includes('se revisa el contenido') && writes.length === before2);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`SupplyFlow QA ${RUN}`)]);
    await dd.getByLabel('Evidencia de la decisión').setInputFiles({ name: 'aceptacion-cliente.png', mimeType: 'image/png', buffer: png });
    const rd = P.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/customer-quotes/${cq.id}/decision`));
    await dd.getByTestId('cqd-record').click();
    const r4 = await rd; const b4 = await r4.json();
    check('decisión: 200 «Aprobada» con evidencia', r4.status() === 200 && b4.status === 'Aprobada' && b4.evidence === true && b4.client_decision_status === 'approved', JSON.stringify(b4).slice(0, 200));
    await P.getByTestId('cqd-notice').filter({ hasText: 'Aprobada' }).waitFor({ timeout: 10000 });
    row = await toCard9Row(cq.folio, 'Aprobadas');
    check('la cotización pasa a «Aprobadas» sin REGISTRAR DECISIÓN', flat(await row.innerText()).includes('Aprobada') && !(await row.getByTestId('cqd-decide').count()));
    await row.getByRole('button', { name: 'Historial' }).click();
    await row.getByTestId('cqd-decision-row').first().waitFor();
    const hi = flat(await row.getByTestId('cqd-history').innerText());
    check('historial: PDF oficial (sin huella a la vista), envío (medio, destinatario, quién registró) y decisión con evidencia', hi.includes('PDF oficial emitido') && !hi.includes(b2.pdf_sha256) && !hi.includes('SHA-256') && hi.includes('Enviada al cliente')
      && hi.includes(`Compras del cliente ${RUN}`) && hi.includes('Mensajería') && hi.includes(`Registró ${B.me.name}`) && hi.includes(`Gerente de compras ${RUN}`) && hi.includes('aceptacion-cliente.png'), hi.slice(0, 600));
    const ev = await P.request.get(`${UI}/api/v1/quotes/customer-quotes/${cq.id}/decision-evidence`);
    check('la evidencia se descarga idéntica (privada, no-store)', ev.status() === 200 && Buffer.compare(await ev.body(), png) === 0 && /no-store/.test(ev.headers()['cache-control'] || ''));
    const dec = (await B.api(`/api/v1/quotes/customer-quotes/${cq.id}`)).decisions.slice(-1)[0];
    check('API: decisión ligada al PDF enviado, registrada por el Comprador, hora declarada', dec.document_sha256 === b2.pdf_sha256 && dec.recorded_by === B.me.name && String(dec.decision_at).startsWith(`${day} 16:20`) && dec.provenance === 'internal_recorded');

    // ---------- 5) Segunda cotización: otra persona emite primero; decisión «Solicita modificación» ----------
    const cq2 = await authorized('B');
    await P.reload(); await P.locator('nav button').first().waitFor({ timeout: 20000 });
    await toQuotes(/Formato para el cliente/);
    await P.getByRole('combobox', { name: 'Cotización al cliente' }).locator(`option[value="${cq2.id}"]`).waitFor({ state: 'attached', timeout: 15000 });
    await P.getByRole('combobox', { name: 'Cotización al cliente' }).selectOption(cq2.id);
    await P.locator('[data-testid="format-delivery"][data-stage="authorized"]').waitFor({ timeout: 20000 });
    await P.getByTestId('format-issue').click(); await P.getByTestId('format-issue-dialog').waitFor();
    const other = Buffer.from(`%PDF-1.4\n% emitido por otra persona ${RUN}\n%%EOF\n`);
    must(await A.post(`/api/v1/quotes/customer-quotes/${cq2.id}/issue`, { document: { name: 'otro.pdf', data: other.toString('base64') } }, cq2.version), 'emisión por otra persona');
    await P.getByTestId('format-issue-confirm').click();
    await P.locator('[data-testid="format-delivery"][data-stage="issued"]').waitFor({ timeout: 60000 });
    const cc = flat(await P.getByTestId('format-issue-result').innerText());
    const od = await P.request.get(`${UI}/api/v1/quotes/customer-quotes/${cq2.id}/issued-document`);
    check('otra persona emitió primero: aviso (sin sobrescribir) y la tarjeta se recarga con su PDF (el oficial es el suyo)', !cc.includes('quedó guardado') && flat(await P.getByTestId('format-delivery').innerText()).includes('PDF oficial emitido el')
      && od.status() === 200 && sha(await od.body()) === sha(other), cc);
    must(await A.post(`/api/v1/quotes/customer-quotes/${cq2.id}/send`, { sent_date: day, sent_time: '', channel: 'email', recipient: 'Cliente QA', recipient_contact: '', note: '' }, cq2.version + 1), 'envío por la API');
    row = await toCard9Row(cq2.folio);
    await row.getByTestId('cqd-decide').click();
    const dd2 = P.getByTestId('cqd-decision'); await dd2.waitFor({ timeout: 15000 });
    await dd2.getByText('Solicita modificación').click();
    await dd2.getByRole('textbox', { name: 'Quién decide por el cliente' }).fill('Ingeniería del cliente');
    await dd2.getByRole('textbox', { name: 'Comentario o motivo' }).fill('corto');
    const before3 = writes.length;
    await dd2.getByTestId('cqd-record').click();
    check('solicitud de cambios sin motivo suficiente: lo pide y no envía', flat(await dd2.innerText()).includes('mínimo 10 caracteres') && writes.length === before3);
    await dd2.getByRole('textbox', { name: 'Comentario o motivo' }).fill(`Cambiar a 5 piezas y marca alterna ${RUN}`);
    await dd2.getByRole('combobox', { name: 'Canal' }).selectOption('meeting');
    const rd2 = P.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/customer-quotes/${cq2.id}/decision`));
    await dd2.getByTestId('cqd-record').click();
    const r5 = await rd2; const b5 = await r5.json();
    check('«Solicita modificación»: 200 sin evidencia (evidence null en el cuerpo)', r5.status() === 200 && b5.client_decision_status === 'change_requested' && r5.request().postDataJSON().evidence === null && b5.evidence === false, JSON.stringify(b5).slice(0, 200));

    // ---------- 6) Importada: se consulta, no se emite ni se decide ----------
    let imp = null;
    for (let pg = 1; pg <= 40 && !imp; pg++) {
      const l = await B.api(`/api/v1/quotes/customer-quotes?page=${pg}&page_size=50&scope=current`);
      imp = l.items.find(x => !x.supplyflow && ['sent', 'expired'].includes(x.status_key)) || null;
      if (!l.items.length || pg * 50 >= l.total) break;
    }
    if (imp) {
      await P.reload(); await P.locator('nav button').first().waitFor({ timeout: 20000 });
      await toQuotes(/Formato para el cliente/);
      await P.getByRole('searchbox', { name: 'Buscar cotización' }).fill(imp.folio);
      await P.getByRole('combobox', { name: 'Cotización al cliente' }).locator(`option[value="${imp.id}"]`).waitFor({ state: 'attached', timeout: 15000 });
      await P.getByRole('combobox', { name: 'Cotización al cliente' }).selectOption(imp.id);
      await P.locator('[data-testid="format-delivery"][data-stage="imported"]').waitFor({ timeout: 20000 });
      check(`importada (${imp.folio}) en la tarjeta 7: sin «Emitir PDF oficial» y con explicación`, !(await P.getByTestId('format-issue').count()) && flat(await P.getByTestId('format-delivery').innerText()).includes('se importó o es anterior a SupplyFlow'));
      const irow = await toCard9Row(imp.folio, 'Sin respuesta');
      const before4 = writes.length;
      await irow.getByTestId('cqd-decide').click();
      await P.getByTestId('cqd-notice').waitFor();
      check(`importada (${imp.folio}) en la tarjeta 9: REGISTRAR DECISIÓN explica que no se modifica y no envía nada`, flat(await P.getByTestId('cqd-notice').innerText()).includes('se importó o es anterior a SupplyFlow') && writes.length === before4 && !(await P.getByTestId('cqd-decision').count()));
    } else {
      check('hay una cotización importada enviada para comprobar que no se modifica', false, 'sin datos');
    }
    const aw = (await B.api('/api/v1/quotes/awards?status=all&page_size=1')).total;
    check('no se registró ninguna adjudicación (la adjudicación definitiva es la Fase 2)', aw === awardsBefore, `${awardsBefore} → ${aw}`);
    if (SHOTS) {
      await P.reload(); await P.locator('nav button').first().waitFor({ timeout: 20000 });
      await toQuotes(/Formato para el cliente/);
      await P.getByRole('combobox', { name: 'Cotización al cliente' }).locator(`option[value="${cq.id}"]`).waitFor({ state: 'attached', timeout: 15000 });
      await P.getByRole('combobox', { name: 'Cotización al cliente' }).selectOption(cq.id);
      await P.locator('[data-testid="format-delivery"][data-stage="decided"]').waitFor({ timeout: 20000 });
      await P.getByTestId('format-card').screenshot({ path: `${SHOTS}/entrega-tarjeta7.png` });
    }
    for (const [w, S] of Object.entries(sessions)) check(`sin errores de JavaScript (${w})`, S.errors.length === 0, S.errors.join(' | '));
  } catch (e) {
    check('flujo completo sin excepciones', false, String(e && e.stack || e).slice(0, 800));
  } finally {
    await browser.close();
  }
  const failed = results.filter(r => !r[1]);
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'} · ${n}${ok || !d ? '' : ` — ${d}`}`);
  console.log(`Cotizaciones · entrega al cliente (UI): ${results.length - failed.length}/${results.length} ${failed.length ? 'FAIL' : 'PASS'}`);
  process.exit(failed.length ? 1 : 0);
})();
