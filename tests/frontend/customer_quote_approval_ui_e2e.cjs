// Cotizaciones › control interno de la cotización al cliente · E2E de interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS.
// ESCRIBE: crea por la API una requisición, su validación, una RFQ enviada, la cotización del proveedor y el borrador al cliente
// (Comprador = qa.admin.a, Revisó = qa.admin.b, Autorizó = qa.admin.e). Luego, con TRES sesiones de navegador distintas:
// el Comprador valida desde la tarjeta 8 (VALIDAR COMPRADOR), Revisó registra su revisión y Autorizó autoriza desde la tarjeta 9.
// Comprueba que cada quien solo ve su paso, la constancia de firma, la marca «BORRADOR» del formato antes de autorizar y su
// ausencia después, las firmas en el historial y la devolución a borrador con motivo. Exige SF_SYNTHETIC_WRITES=1.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 node tests/frontend/customer_quote_approval_ui_e2e.cjs
const { chromium } = require('playwright');
const { randomUUID } = require('crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const USERS = { buy: process.env.SF_USER || 'qa.admin.a@supplyflow.invalid', rev: process.env.SF_REVIEWER_USER || 'qa.admin.b@supplyflow.invalid', apr: process.env.SF_APPROVER_USER || 'qa.admin.e@supplyflow.invalid' };
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') { console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const RUN = Math.random().toString(16).slice(2, 8).toUpperCase();

(async () => {
  const browser = await chromium.launch();
  const sessions = {};
  const open = async who => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill(USERS[who]); await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click(); await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await page.request.get(UI + p)).json();
    const post = async (p, data) => { const csrf = (await api('/api/v1/auth/csrf')).csrf_token; const r = await page.request.post(UI + p, { headers: { 'X-SF-CSRF': csrf, 'Idempotency-Key': randomUUID() }, data }); return [r.status(), await r.json().catch(() => ({}))]; };
    const me = (await api('/api/v1/auth/me')).user;
    sessions[who] = { page, api, post, me, errors };
    return sessions[who];
  };
  const must = ([s, o], what) => { if (s !== 200 && s !== 201) throw new Error(`BLOCKED: ${what} (${s} ${JSON.stringify(o).slice(0, 300)})`); return o; };
  try {
    const B = await open('buy'); const R = await open('rev'); const A = await open('apr');
    check('tres personas distintas con sesión (Comprador, Revisó, Autorizó)', new Set([B.me.public_id, R.me.public_id, A.me.public_id]).size === 3);
    const day = new Date().toISOString().slice(0, 10); const year = new Date().getFullYear();
    // ---------- Fixtures por la API (como el Comprador) ----------
    const draft = async tag => {
      const cat = await B.api('/api/v1/recovery/catalogs'); const client = cat.clients.find(c => c.status === 'active' && c.code); const cats = cat.categories.filter(c => c.active).map(c => c.name);
      const folio = (await B.api(`/api/v1/recovery/folio?client_id=${client.id}&date=${day}&mode=formal`)).folio;
      const req = must(await B.post('/api/v1/recovery/requisitions', { folio, client_id: client.id, request_date: day, need_date: `${year + 1}-06-01`, project: `PRY-APRUI-${RUN}`, contract: 'CTO', client_reference: `APRUI-${RUN}-${tag}`,
        priority: 'normal', delivery_place: 'Almacén', requester_name: 'QA', requester_email: 'qa@cliente.invalid', budget: '', currency: 'MXN', description: `Requisición sintética autorización UI ${RUN}`, notes: null,
        source: { type: 'Requisición formal del cliente', date: day, reference: null, notes: null, requirement: 'formal', due_date: null, owner: null },
        items: [{ id: null, description: `Equipo UI ${RUN}`, quantity: '2', unit: 'pza', category: cats[0] }], document: null }), 'requisición');
      const vb = (await B.api('/api/v1/contractor-management/validation-setup')).buyers.find(b => b.has_user && b.with_access);
      must(await B.post('/api/v1/contractor-management/validations', { requisition_id: req.id, buyer_id: vb.id, technical: 'Conforme', contract: 'Conforme', budget: 'Disponible', strategy: 'Competencia abierta',
        min_quotes: '1', deadline: `${year + 1}-01-20`, criteria: 'Precio', notes: `UI ${RUN}` }), 'validación del contratista');
      const rs = await B.api('/api/v1/quotes/rfq-setup'); const sup = rs.suppliers.find(x => ['authorized', 'active'].includes(x.status));
      const lines = (await B.api(`/api/v1/quotes/rfq-requisitions/${req.id}`)).items;
      const f = must(await B.post('/api/v1/quotes/rfqs', { requisition_id: req.id, supplier_id: sup.id, contact_id: rs.contacts[0].id, issue_date: day, deadline: day, required_date: null, currency: 'MXN',
        delivery_place: '', docs: '', conditions: '', status: 'sent', items: lines.map(l => l.id) }), 'RFQ');
      const it = (await B.api(`/api/v1/quotes/rfqs/${f.id}`)).items;
      const q = must(await B.post('/api/v1/quotes/supplier-quotes', { rfq_id: f.id, supplier_reference: `P-${RUN}`, quote_date: day, valid_until: null, vat: '16', currency: 'MXN', lead_days: '5', payment: 'PPD',
        technical: '100', documentation: '100', notes: '', document: null, lines: [{ line_number: Number(it[0].line_number), offered: true, qty: '2', price: '4100' }] }), 'cotización de proveedor');
      return must(await B.post('/api/v1/quotes/customer-quotes', { requisition_id: req.id, issue_date: day, valid_until: `${year + 1}-01-31`, currency: 'MXN', preparer_id: B.me.public_id,
        reviewer_id: R.me.public_id, approver_id: A.me.public_id, lead_time: '5 días', delivery_place: '', payment_terms: '', warranty: '', inclusions: '', exclusions: '', notes: '', fx_date: day,
        usd_mxn: null, eur_mxn: null, fx_source: 'Manual', discount: '0', vat: '16', sf_enabled: false, sf_pct: '0', sf_comments: '',
        lines: [{ line_id: lines[0].id, source: 'offer', quote_id: q.id, qty: '2', handling: '0', margin: '15', brand_model: '' }] }), 'borrador al cliente');
    };
    const cq = await draft('A');
    // ---------- Navegación ----------
    const toQuotes = async (S, name) => { await S.page.locator('nav button').filter({ hasText: /Cotizaciones y Comparativo$/ }).click(); await S.page.getByRole('button', { name }).first().click(); };
    const toCard9Row = async (S, folio) => {
      await S.page.reload(); await S.page.locator('nav button').first().waitFor({ timeout: 20000 }); // estado limpio (página 1, sin cliente elegido)
      await toQuotes(S, /Decisión del cliente/);
      await S.page.getByTestId('cqd-client-card').first().click(); await S.page.getByTestId('cqd-list').waitFor();
      const row = S.page.locator(`[data-testid="cqd-quote"][data-folio="${folio}"]`);
      for (let i = 0; i < 20 && !(await row.count()); i++) {
        const next = S.page.getByRole('button', { name: 'Página siguiente' }); if (!(await next.count()) || !(await next.isEnabled())) break;
        await next.click(); await S.page.waitForTimeout(400);
      }
      await row.first().waitFor({ timeout: 10000 }); return row.first();
    };
    // ---------- Formato antes de autorizar: marca BORRADOR ----------
    const d0 = await B.api(`/api/v1/quotes/customer-quotes/${cq.id}`);
    check('API: borrador sin firmas internas todavía', Array.isArray(d0.signatures) && d0.signatures.length === 0);
    await toQuotes(B, /Formato para el cliente/);
    await B.page.getByRole('combobox', { name: 'Cotización al cliente' }).locator(`option[value="${cq.id}"]`).waitFor({ state: 'attached', timeout: 15000 });
    await B.page.getByRole('combobox', { name: 'Cotización al cliente' }).selectOption(cq.id);
    await B.page.getByTestId('format-doc').contentFrame().getByText('BORRADOR · NO VÁLIDA PARA EL CLIENTE').waitFor({ timeout: 15000 });
    const f0 = flat(await B.page.getByTestId('format-doc').contentFrame().locator('body').innerText());
    check('tarjeta 7: el borrador lleva la marca «BORRADOR · NO VÁLIDA PARA EL CLIENTE» y las 3 firmas «Pendiente»', f0.includes('BORRADOR · NO VÁLIDA PARA EL CLIENTE') && (f0.match(/Pendiente/g) || []).length >= 3, f0.slice(0, 200));
    // ---------- 1) Comprador: VALIDAR COMPRADOR en la tarjeta 8 ----------
    await toQuotes(B, /Matriz de cotizaciones al cliente/);
    await B.page.getByTestId('cqm-client-card').first().waitFor(); await B.page.getByRole('button', { name: /Abrir todas/ }).click();
    await B.page.getByRole('searchbox', { name: 'Buscar cotización al cliente' }).fill(cq.folio);
    const row8 = B.page.locator(`[data-testid="cqm-row"][data-folio="${cq.folio}"]`); await row8.waitFor({ timeout: 15000 });
    await row8.getByRole('button', { name: /VALIDAR COMPRADOR/ }).click();
    const dlg = B.page.getByTestId('cq-step'); await dlg.waitFor();
    check('constancia de firma del Comprador (nombre, folio, ligada al contenido exacto; sin la huella SHA-256 a la vista)', flat(await dlg.getByTestId('cq-step-statement').innerText()).includes(`${B.me.name} firma electrónicamente la validación del comprador de ${cq.folio}`)
      && flat(await dlg.innerText()).includes('La firma queda ligada al contenido exacto de la cotización') && !flat(await dlg.innerText()).includes('SHA-256'));
    const v1 = B.page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/customer-quotes/${cq.id}/validate-buyer`));
    await dlg.getByRole('button', { name: 'Firmar' }).click();
    const r1 = await v1; const h1 = (await r1.json()).content_sha256;
    check('validación: 200 con If-Match y huella', r1.status() === 200 && r1.request().headers()['if-match'] === '"1"' && /^[0-9a-f]{64}$/.test(h1 || ''));
    await B.page.getByTestId('cqm-notice').filter({ hasText: 'En revisión interna' }).waitFor({ timeout: 10000 });
    await row8.filter({ hasText: 'En revisión interna' }).waitFor({ timeout: 10000 });
    check('tarjeta 8: la fila pasa a «En revisión interna»', flat(await row8.innerText()).includes('En revisión interna'));
    // ---------- 2) Comprador en la tarjeta 9: ve quién sigue, sin botón de revisión ----------
    const rowB = await toCard9Row(B, cq.folio);
    const ib = flat(await rowB.getByTestId('cqd-internal').innerText());
    check('tarjeta 9 (Comprador): «Pendiente: revisión de …», sin «Registrar revisión»', ib.includes(`Pendiente: revisión de ${R.me.name}`) && await rowB.getByRole('button', { name: 'Registrar revisión' }).count() === 0, ib);
    // ---------- 3) Revisó: Registrar revisión ----------
    const rowR = await toCard9Row(R, cq.folio);
    check('tarjeta 9 (Revisó): botones «Registrar revisión» y «Devolver a borrador»', await rowR.getByRole('button', { name: 'Registrar revisión' }).count() === 1 && await rowR.getByRole('button', { name: 'Devolver a borrador' }).count() === 1);
    await rowR.getByRole('button', { name: 'Registrar revisión' }).click();
    const v2 = R.page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/customer-quotes/${cq.id}/review`));
    await R.page.getByTestId('cq-step').getByRole('button', { name: 'Firmar' }).click();
    const r2 = await v2;
    check('revisión: 200, misma huella que validó el comprador', r2.status() === 200 && (await r2.json()).content_sha256 === h1);
    await R.page.getByTestId('cqd-notice').filter({ hasText: 'Registrar revisión' }).waitFor({ timeout: 10000 });
    // ---------- 4) Autorizó: Autorizar ----------
    const rowA = await toCard9Row(A, cq.folio);
    const ia = flat(await rowA.getByTestId('cqd-internal').innerText());
    check('tarjeta 9 (Autorizó): «Revisada por … Pendiente: autorización de …» y botón «Autorizar»', ia.includes(`Revisada por ${R.me.name}`) && ia.includes(`autorización de ${A.me.name}`) && await rowA.getByRole('button', { name: 'Autorizar' }).count() === 1, ia);
    await rowA.getByRole('button', { name: 'Autorizar' }).click();
    const v3 = A.page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/customer-quotes/${cq.id}/authorize`));
    await A.page.getByTestId('cq-step').getByRole('button', { name: 'Firmar' }).click();
    const r3 = await v3;
    check('autorización: 200 «Autorizada internamente»', r3.status() === 200 && (await r3.json()).status === 'Autorizada internamente');
    const rowA2 = await toCard9Row(A, cq.folio);
    await rowA2.getByTestId('cqd-internal').filter({ hasText: 'Autorizada internamente' }).waitFor({ timeout: 10000 });
    check('tarjeta 9: autorizada, con «Enviar al cliente» y sin pasos internos', flat(await rowA2.innerText()).includes('Autorizada internamente') && await rowA2.getByRole('button', { name: /Enviar al cliente/i }).count() === 1
      && await rowA2.getByRole('button', { name: 'Autorizar' }).count() === 0);
    await rowA2.getByRole('button', { name: 'Historial' }).click();
    await rowA2.getByTestId('cqd-signature').nth(2).waitFor();
    const sigs = (await rowA2.getByTestId('cqd-signature').allInnerTexts()).map(flat);
    check('historial: tres firmas internas con firmante (la huella no se muestra: sin detalles técnicos)', sigs.length === 3 && sigs[0].startsWith('Validación del comprador') && sigs[0].includes(B.me.name) && sigs[1].includes(R.me.name) && sigs[2].includes(A.me.name) && sigs.every(s => !s.includes(h1) && !s.includes('SHA-256')), sigs.join(' | '));
    const sg = (await A.api(`/api/v1/quotes/customer-quotes/${cq.id}`)).signatures || [];
    check('API: las tres firmas conservan la misma huella del contenido', sg.length === 3 && sg.every(s => s.content_sha256 === h1), JSON.stringify(sg.map(s => s.content_sha256)));
    // ---------- 5) Formato autorizado: sin marca, firmas registradas ----------
    await toQuotes(A, /Formato para el cliente/);
    await A.page.getByRole('combobox', { name: 'Cotización al cliente' }).locator(`option[value="${cq.id}"]`).waitFor({ state: 'attached', timeout: 15000 });
    await A.page.getByRole('combobox', { name: 'Cotización al cliente' }).selectOption(cq.id);
    await A.page.getByTestId('format-doc').contentFrame().getByText(cq.folio).first().waitFor({ timeout: 15000 });
    const f1 = flat(await A.page.getByTestId('format-doc').contentFrame().locator('body').innerText());
    check('tarjeta 7 autorizada: sin marca de borrador y las 3 firmas «Firmado electrónicamente»', !f1.includes('NO VÁLIDA PARA EL CLIENTE') && (f1.match(/Firmado electrónicamente/g) || []).length === 3 && f1.includes(R.me.name) && f1.includes(A.me.name), f1.slice(-400));
    // ---------- 5b) EDITAR (tarjeta 8) sobre la autorizada → nueva revisión editable Rev. 1; la autorizada no cambia ----------
    await B.page.reload(); await B.page.locator('nav button').first().waitFor({ timeout: 20000 });
    await toQuotes(B, /Matriz de cotizaciones al cliente/);
    await B.page.getByTestId('cqm-client-card').first().waitFor(); await B.page.getByRole('button', { name: /Abrir todas/ }).click();
    await B.page.getByRole('searchbox', { name: 'Buscar cotización al cliente' }).fill(cq.folio);
    const row8b = B.page.locator(`[data-testid="cqm-row"][data-folio="${cq.folio}"]`); await row8b.waitFor({ timeout: 15000 });
    // Conexión cortada al abrir (como «Failed to fetch»): mensaje claro, nada cambia y «Reintentar» abre la revisión.
    await B.page.route('**/api/v1/quotes/customer-quotes/*/internal', r => r.abort('connectionreset'), { times: 1 });
    await row8b.getByRole('button', { name: /EDITAR/ }).click();
    await B.page.getByTestId('cq-open-retry').waitFor({ timeout: 20000 });
    const nf = flat(await B.page.getByTestId('cq-result').innerText());
    check('conexión cortada al abrir EDITAR: «El sistema no respondió…», sin «Failed to fetch», con Reintentar', nf.includes(`No se pudo abrir ${cq.folio}: El sistema no respondió`) && !/servidor|\bAPI\b/.test(nf) && nf.includes('No se modificó nada') && !nf.includes('Failed to fetch') && !(await B.page.getByTestId('cq-revision-banner').count()), nf);
    await B.page.getByTestId('cq-open-retry').click();
    await B.page.getByTestId('cq-revision-banner').waitFor({ timeout: 20000 });
    await B.page.getByTestId('cq-line').first().waitFor();
    const rb = flat(await B.page.getByTestId('cq-revision-banner').innerText());
    check('EDITAR en una autorizada abre la tarjeta 6 como «Nueva revisión Rev. 1» con todos sus datos', rb.startsWith(`Nueva revisión Rev. 1 a partir de ${cq.folio}`) && rb.includes('se conserva sin cambios')
      && (await B.page.getByRole('textbox', { name: 'Revisión' }).inputValue()) === '1' && (await B.page.getByRole('combobox', { name: 'Revisó' }).inputValue()) === R.me.public_id
      && (await B.page.getByRole('combobox', { name: 'Autorizó' }).inputValue()) === A.me.public_id && (await B.page.getByLabel('% margen partida 1').inputValue()) === '15'
      && (await B.page.getByLabel('Tiempo de entrega ofrecido').inputValue()) === '5 días' && await B.page.getByRole('button', { name: /Guardar cotización al cliente/ }).isEnabled(), rb);
    check('la partida usa el «Costo de la Rev. 0» guardado', flat(await B.page.getByTestId('cq-line').first().innerText()).includes(`Costo de la Rev. 0 · ${cq.folio}`));
    await B.page.getByLabel('% margen partida 1').fill('18');
    const crv = B.page.waitForResponse(r => r.request().method() === 'POST' && /\/quotes\/customer-quotes$/.test(r.url()));
    await B.page.getByRole('button', { name: /Guardar cotización al cliente/ }).click();
    const rr = await crv; const ro = await rr.json(); const rbody = rr.request().postDataJSON();
    check('guardar la revisión: 201, folio «base-1», revision_of y costo de la revisión anterior', rr.status() === 201 && ro.folio === `${cq.folio}-1` && ro.revision === 1 && rbody.revision_of === cq.id
      && rbody.lines[0].source === 'previous' && rbody.lines[0].quote_id === cq.id && rbody.lines[0].margin === '18', JSON.stringify(ro).slice(0, 200));
    await B.page.locator('[data-testid="cq-edit-banner"]', { hasText: ro.folio }).waitFor({ timeout: 20000 });
    check('tras guardar, la revisión se abre como borrador editable (Rev. 1)', flat(await B.page.getByTestId('cq-edit-banner').innerText()).startsWith(`Editando el borrador ${ro.folio} · Rev. 1`));
    const base1 = (await B.api(`/api/v1/quotes/customer-quotes/${cq.id}`)).item;
    check('la cotización autorizada no cambió', base1.internal_approval_status === 'approved' && base1.legacy_status === 'Autorizada internamente');
    // ---------- 6) Devolución a borrador con motivo (otra cotización) ----------
    const cq2 = await draft('B');
    const csrf2 = (await B.api('/api/v1/auth/csrf')).csrf_token;
    const vr2 = await B.page.request.post(`${UI}/api/v1/quotes/customer-quotes/${cq2.id}/validate-buyer`, { headers: { 'X-SF-CSRF': csrf2, 'Idempotency-Key': randomUUID(), 'If-Match': '"1"' }, data: {} });
    must([vr2.status(), await vr2.json()], 'validación del borrador 2 (API)');
    const rowR2 = await toCard9Row(R, cq2.folio);
    await rowR2.getByRole('button', { name: 'Devolver a borrador' }).click();
    const dlg2 = R.page.getByTestId('cq-step'); await dlg2.getByRole('button', { name: 'Devolver' }).click();
    check('devolver sin motivo: la pantalla lo pide y no envía nada', flat(await dlg2.innerText()).includes('Escribe el motivo'));
    await dlg2.getByRole('textbox', { name: 'Motivo de la devolución' }).fill(`Ajustar margen ${RUN}`);
    const v4 = R.page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/customer-quotes/${cq2.id}/return`));
    await dlg2.getByRole('button', { name: 'Devolver' }).click();
    const r4 = await v4;
    check('devolución: 200 y vuelve a «Borrador» con el motivo enviado', r4.status() === 200 && (await r4.json()).status === 'Borrador' && r4.request().postDataJSON().reason === `Ajustar margen ${RUN}`);
    const cmp2 = (await B.api(`/api/v1/quotes/customer-quotes/${cq2.id}`)).item;
    check('devuelta: vuelve a ser borrador editable (sin revisión ni autorización)', cmp2.internal_approval_status === 'not_requested' && !cmp2.reviewed_by && !cmp2.approved_by);
    for (const [w, S] of Object.entries(sessions)) check(`sin errores de JavaScript (${w})`, S.errors.length === 0, S.errors.join(' | '));
  } catch (e) {
    check('flujo completo sin excepciones', false, String(e && e.stack || e).slice(0, 600));
  } finally {
    await browser.close();
  }
  const failed = results.filter(r => !r[1]);
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'} · ${n}${ok || !d ? '' : ` — ${d}`}`);
  console.log(`Cotizaciones · revisión y autorización interna (UI): ${results.length - failed.length}/${results.length} ${failed.length ? 'FAIL' : 'PASS'}`);
  process.exit(failed.length ? 1 : 0);
})();
