// Cotizaciones › «Editar» de la tarjeta 9 (Decisiones y aprobación por cliente) → tarjeta 6 editable · E2E de interfaz (Chromium)
// contra Vite + API + MariaDB SINTÉTICAS (4 dic 2026). ESCRIBE: úsese solo con SF_SYNTHETIC_WRITES=1.
//
// Casos:
//   A. Requisición con DOS familias «importadas» (en el sandbox de desarrollo se crean con un SQL local, no versionado): «Editar» en la familia de revisión MENOR abre
//      la tarjeta 6 como «Nueva revisión Rev. N+1» con el estatus legible, sin «Abriendo…» colgado; Guardar crea la revisión (201).
//      Antes se quedaba bloqueado con «Hay una revisión más reciente…» porque otra familia tenía revisión más alta.
//   B. «Editar» en la OTRA familia de la misma requisición: aviso de borrador único con «Abrir el borrador …» → se abre en edición.
//   C. Cotización propia de SupplyFlow EN REVISIÓN INTERNA (creada por la API y validada por el comprador): «Editar» ofrece devolverla
//      a borrador (aviso, motivo obligatorio, firma); al confirmar se abre en la tarjeta 6 en edición y un cambio se guarda (PUT 200).
// Usuarios: SF_USER (qa.admin.a, Comprador), SF_REVIEWER_USER (qa.admin.b) y SF_APPROVER_USER (qa.admin.e), misma contraseña.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 [SF_SHOTS=<dir>] node tests/frontend/customer_quote_edit_ui_e2e.cjs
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
const RAW = /legacy_unresolved|approved_legacy|not_requested|under_review/;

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
    const post = async (p, data, extra = {}) => { const csrf = (await api('/api/v1/auth/csrf')).csrf_token; const r = await page.request.post(UI + p, { headers: { 'X-SF-CSRF': csrf, 'Idempotency-Key': randomUUID(), ...extra }, data }); return [r.status(), await r.json().catch(() => ({}))]; };
    const me = (await api('/api/v1/auth/me')).user;
    sessions[who] = { page, api, post, me, errors };
    return sessions[who];
  };
  const must = ([s, o], what) => { if (s !== 200 && s !== 201) throw new Error(`BLOCKED: ${what} (${s} ${JSON.stringify(o).slice(0, 300)})`); return o; };
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
  try {
    const B = await open('buy'); const R = await open('rev'); const A = await open('apr'); const page = B.page;
    check('tres personas distintas con sesión (Comprador, Revisó, Autorizó)', new Set([B.me.public_id, R.me.public_id, A.me.public_id]).size === 3);
    const currentRows = async () => {
      const rows = [];
      for (let p = 1; p <= 40; p++) { const l = await B.api(`/api/v1/quotes/customer-quotes?scope=current&group=all&client=all&page=${p}&page_size=50`); rows.push(...(l.items || [])); if (!l.items || l.items.length < 50) break; }
      return rows;
    };
    // Requisición con ≥ 2 familias vigentes, sin borrador de SupplyFlow, y una base de revisión menor que otra familia.
    const fixture = rows => {
      const by = {}; for (const r of rows) (by[r.requisition_id] ||= []).push(r);
      const c = Object.values(by).filter(f => f.length >= 2 && !f.some(r => r.supplyflow && r.status_key === 'draft')).map(f => {
        const top = f.reduce((a, b) => (Number(b.revision) > Number(a.revision) ? b : a));
        const low = f.find(r => Number(r.revision) < Number(top.revision) && r.is_current && !['superseded', 'cancelled'].includes(r.document_status) && !(r.supplyflow && ['under_review', 'reviewed'].includes(r.internal_approval_status)));
        return low && { base: low, top, leg: low.folio.startsWith('CQ-LEG-') };
      }).filter(Boolean);
      return c.sort((a, b) => Number(b.leg) - Number(a.leg))[0];
    };
    const toCard9 = async () => {
      await page.reload(); await page.locator('nav button').first().waitFor({ timeout: 20000 });
      await page.locator('nav button').filter({ hasText: /Cotizaciones y Comparativo$/ }).click();
      await page.getByRole('button', { name: /Decisión del cliente/ }).first().click(); await page.getByTestId('cqd-card').waitFor();
    };
    // Fila de la tarjeta 9: tarjeta «todos los clientes» y la etapa que la contenga (con paginación).
    const row9 = async folio => {
      await toCard9(); await page.getByTestId('cqd-client-card').first().click(); await page.getByTestId('cqd-list').waitFor();
      const stages = page.getByRole('group', { name: 'Etapa' }).getByRole('button');
      for (const name of await stages.allInnerTexts()) {
        await stages.filter({ hasText: name }).first().click(); await page.waitForTimeout(400);
        for (let pg = 0; pg < 25; pg++) {
          const c = page.locator(`[data-testid="cqd-quote"][data-folio="${folio}"]`); if (await c.count()) return c.first();
          const nx = page.getByRole('button', { name: 'Página siguiente' }); if (!(await nx.count()) || await nx.isDisabled()) break;
          await nx.click(); await page.waitForTimeout(350);
        }
      }
      throw new Error(`BLOCKED: ${folio} no aparece en la tarjeta 9`);
    };
    const visible = async loc => { const b = await loc.boundingBox(); const vh = page.viewportSize().height; return !!b && b.y >= 0 && b.y + Math.min(b.height, 40) <= vh; };
    const in6 = async () => (await page.getByRole('button', { name: /Cotización al cliente/ }).first().getAttribute('aria-pressed')) === 'true';
    const spinning = async () => /Abriendo/.test(flat(await page.getByTestId('cq-card').innerText()));
    // Motivo visible cuando un guardado no se envía (validación, aviso o resultado).
    const why = async () => flat((await page.getByTestId('cq-card').locator('[role=alert], [data-testid="cq-save-why"], [data-testid="cq-result"]').allInnerTexts()).join(' | ')).slice(0, 600);
    // Responsables de la cotización (si la base importada no trae usuarios de SupplyFlow asignados).
    const people = async () => {
      const prep = page.getByRole('combobox', { name: 'Comprador', exact: true });
      if (!(await prep.inputValue())) await prep.selectOption(B.me.public_id).catch(() => prep.selectOption({ index: 1 }));
      const pv = await prep.inputValue();
      for (const [name, want] of [['Revisó', R.me.public_id], ['Autorizó', A.me.public_id]]) {
        const sel = page.getByRole('combobox', { name }); if (await sel.inputValue()) continue;
        const vals = (await sel.locator('option').evaluateAll(os => os.map(o => o.value))).filter(v => v && v !== pv);
        await sel.selectOption(vals.includes(want) ? want : vals[name === 'Revisó' ? 0 : 1]);
      }
    };

    // ================= A. Familia de revisión menor → nueva revisión en la tarjeta 6 =================
    const fx = fixture(await currentRows());
    if (!fx) throw new Error('BLOCKED: falta fixture (requisición con dos familias vigentes, creada con un SQL local de la base sintética)');
    const { base, top } = fx;
    check('fixture: dos familias vigentes en la misma requisición, la base es de revisión menor', Number(base.revision) < Number(top.revision), `${base.folio} Rev. ${base.revision} · ${top.folio} Rev. ${top.revision}`);
    await (await row9(base.folio)).getByRole('button', { name: 'Editar', exact: true }).click();
    const ban = page.getByTestId('cq-revision-banner'); await ban.waitFor({ timeout: 20000 });
    const b1 = flat(await ban.innerText());
    check('A · «Editar» abre la tarjeta 6 como nueva revisión de esa familia (antes: «Hay una revisión más reciente…»)', await in6() && b1.startsWith(`Nueva revisión Rev. ${Number(base.revision) + 1} a partir de ${base.folio}`), b1);
    check('A · el aviso muestra el estatus legible (no la clave interna) y no hay bloqueo', !RAW.test(b1) && await page.getByTestId('cq-block').count() === 0, b1);
    const hintA = flat(await page.getByTestId('cq-card').innerText());
    check('A · la ayuda de «Revisión» habla de la familia de la base (no de la otra familia)', hintA.includes(`Siguiente revisión de la familia de ${base.folio} (Rev. ${base.revision})`) && !hintA.includes(`Vigente: ${top.folio}`));
    check('A · el aviso queda a la vista (la tarjeta se muestra desde su inicio)', await visible(ban));
    await page.waitForTimeout(800);
    check('A · sin «Abriendo…» girando y la revisión propuesta es la siguiente', !(await spinning()) && (await page.getByRole('textbox', { name: 'Revisión' }).inputValue()) === String(Number(base.revision) + 1));
    await shot(page, 'editar9_A_nueva_revision');
    await people();
    await page.getByLabel('Tiempo de entrega ofrecido').fill(`Revisión UI ${RUN}`);
    const save = page.getByRole('button', { name: /Guardar cotización al cliente/ });
    check('A · Guardar disponible', await save.isEnabled());
    const pr = page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/quotes\/customer-quotes$/.test(new URL(r.url()).pathname), { timeout: 20000 });
    await save.click();
    const rA = await pr.catch(async e => { throw new Error(`no se envió el guardado: ${await why()} (${e.message.split('\n')[0]})`); }); const nv = await rA.json().catch(() => ({}));
    const sentA = JSON.parse(rA.request().postData() || '{}');
    check('A · POST 201: nueva revisión desde la familia de revisión menor (revision_of = base)', rA.status() === 201 && sentA.revision_of === base.id && nv.revision === Number(base.revision) + 1, `${rA.status()} ${JSON.stringify(nv).slice(0, 200)}`);
    await page.getByTestId('cq-edit-banner').filter({ hasText: nv.folio || '#' }).waitFor({ timeout: 15000 }).catch(() => {});
    check('A · tras guardar queda en edición del nuevo borrador', flat(await page.getByTestId('cq-edit-banner').innerText().catch(() => '')).startsWith(`Editando el borrador ${nv.folio}`));
    const now = Object.fromEntries((await currentRows()).filter(x => x.requisition_id === base.requisition_id).map(x => [x.id, x]));
    check('A · la base deja de ser vigente; la otra familia sigue igual', !now[base.id] && now[top.id]?.row_version === top.row_version && now[nv.id]?.status_key === 'draft', JSON.stringify(Object.values(now).map(x => x.folio)));

    // ================= B. Otra familia de la misma requisición → borrador único =================
    await (await row9(top.folio)).getByRole('button', { name: 'Editar', exact: true }).click();
    const blk = page.getByTestId('cq-block'); await blk.waitFor({ timeout: 20000 });
    const b2 = flat(await blk.innerText());
    check('B · otra familia: avisa que ya hay un borrador de SupplyFlow y ofrece abrirlo', b2.includes(`ya tiene el borrador ${nv.folio}`) && await page.getByTestId('cq-open-draft').count() === 1 && !(await spinning()), b2);
    check('B · el aviso queda a la vista y no se mezcla con «Editando el borrador»', await visible(blk) && await page.getByTestId('cq-edit-banner').count() === 0);
    check('B · no se puede guardar otra revisión mientras exista el borrador', await page.getByRole('button', { name: /Guardar cotización al cliente/ }).isDisabled());
    await shot(page, 'editar9_B_borrador_unico');
    await page.getByTestId('cq-open-draft').click();
    await page.getByTestId('cq-edit-banner').filter({ hasText: nv.folio }).waitFor({ timeout: 15000 });
    check('B · «Abrir el borrador» lo carga en edición', (await page.getByRole('textbox', { name: 'Folio de cotización' }).inputValue()) === nv.folio && await page.getByTestId('cq-block').count() === 0
      && (await page.getByLabel('Tiempo de entrega ofrecido').inputValue()) === `Revisión UI ${RUN}`);

    // ================= C. Cotización propia en revisión interna → devolver a borrador y editar =================
    const day = new Date().toISOString().slice(0, 10); const year = new Date().getFullYear();
    const cat = await B.api('/api/v1/recovery/catalogs'); const client = cat.clients.find(c => c.status === 'active' && c.code); const cats = cat.categories.filter(c => c.active).map(c => c.name);
    const folio = (await B.api(`/api/v1/recovery/folio?client_id=${client.id}&date=${day}&mode=formal`)).folio;
    const req = must(await B.post('/api/v1/recovery/requisitions', { folio, client_id: client.id, request_date: day, need_date: `${year + 1}-06-01`, project: `PRY-EDUI-${RUN}`, contract: 'CTO', client_reference: `EDUI-${RUN}`,
      priority: 'normal', delivery_place: 'Almacén', requester_name: 'QA', requester_email: 'qa@cliente.invalid', budget: '', currency: 'MXN', description: `Requisición sintética Editar UI ${RUN}`, notes: null,
      source: { type: 'Requisición formal del cliente', date: day, reference: null, notes: null, requirement: 'formal', due_date: null, owner: null },
      items: [{ id: null, description: `Equipo Editar ${RUN}`, quantity: '2', unit: 'pza', category: cats[0] }], document: null }), 'requisición');
    const vb = (await B.api('/api/v1/contractor-management/validation-setup')).buyers.find(b => b.has_user && b.with_access);
    must(await B.post('/api/v1/contractor-management/validations', { requisition_id: req.id, buyer_id: vb.id, technical: 'Conforme', contract: 'Conforme', budget: 'Disponible', strategy: 'Competencia abierta',
      min_quotes: '1', deadline: `${year + 1}-01-20`, criteria: 'Precio', notes: `Editar UI ${RUN}` }), 'validación del contratista');
    const rs = await B.api('/api/v1/quotes/rfq-setup'); const sup = rs.suppliers.find(x => ['authorized', 'active'].includes(x.status));
    const lines = (await B.api(`/api/v1/quotes/rfq-requisitions/${req.id}`)).items;
    const f = must(await B.post('/api/v1/quotes/rfqs', { requisition_id: req.id, supplier_id: sup.id, contact_id: rs.contacts[0].id, issue_date: day, deadline: day, required_date: null, currency: 'MXN',
      delivery_place: '', docs: '', conditions: '', status: 'sent', items: lines.map(l => l.id) }), 'RFQ');
    const it = (await B.api(`/api/v1/quotes/rfqs/${f.id}`)).items;
    const q = must(await B.post('/api/v1/quotes/supplier-quotes', { rfq_id: f.id, supplier_reference: `P-${RUN}`, quote_date: day, valid_until: null, vat: '16', currency: 'MXN', lead_days: '5', payment: 'PPD',
      technical: '100', documentation: '100', notes: '', document: null, lines: [{ line_number: Number(it[0].line_number), offered: true, qty: '2', price: '4100' }] }), 'cotización de proveedor');
    const cq = must(await B.post('/api/v1/quotes/customer-quotes', { requisition_id: req.id, issue_date: day, valid_until: `${year + 1}-01-31`, currency: 'MXN', preparer_id: B.me.public_id,
      reviewer_id: R.me.public_id, approver_id: A.me.public_id, lead_time: '5 días', delivery_place: '', payment_terms: '', warranty: '', inclusions: '', exclusions: '', notes: '', fx_date: day,
      usd_mxn: null, eur_mxn: null, fx_source: 'Manual', discount: '0', vat: '16', sf_enabled: false, sf_pct: '0', sf_comments: '',
      lines: [{ line_id: lines[0].id, source: 'offer', quote_id: q.id, qty: '2', handling: '0', margin: '15', brand_model: '' }] }), 'borrador al cliente');
    must(await B.post(`/api/v1/quotes/customer-quotes/${cq.id}/validate-buyer`, {}, { 'If-Match': '"1"' }), 'validación del comprador');
    const c0 = (await B.api(`/api/v1/quotes/customer-quotes/${cq.id}/internal`)).item;
    check('C · fixture: cotización de SupplyFlow en revisión interna', c0.internal_approval_status === 'under_review', c0.internal_approval_status);
    await (await row9(cq.folio)).getByRole('button', { name: 'Editar', exact: true }).click();
    const dlg = page.getByTestId('cq-step'); await dlg.waitFor({ timeout: 10000 });
    check('C · «Editar» en revisión interna ofrece devolverla a borrador (con explicación), no un aviso sin salida', (await dlg.getAttribute('data-step')) === 'return'
      && flat(await dlg.getByTestId('cq-step-hint').innerText()).includes(`${cq.folio} está en revisión interna: para editarla primero se devuelve a borrador`) && await in6() === false);
    await shot(page, 'editar9_C_devolver');
    await dlg.getByRole('button', { name: 'Devolver' }).click();
    check('C · el motivo es obligatorio (no se envía sin él)', await dlg.count() === 1 && await dlg.getByRole('alert').count() > 0);
    await dlg.getByRole('textbox', { name: 'Motivo de la devolución' }).fill(`Corregir datos desde Editar ${RUN}`);
    const rr = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/customer-quotes/${cq.id}/return`), { timeout: 15000 });
    await dlg.getByRole('button', { name: 'Devolver' }).click();
    const rRet = await rr;
    check('C · devolución a borrador: 200 con versión (If-Match) y motivo', rRet.status() === 200 && /^"\d+"$/.test(rRet.request().headers()['if-match'] || '') && JSON.parse(rRet.request().postData() || '{}').reason?.includes(RUN), String(rRet.status()));
    await page.getByTestId('cq-edit-banner').filter({ hasText: cq.folio }).waitFor({ timeout: 20000 });
    check('C · se abre en la tarjeta 6 como borrador editable', await in6() && (await page.getByRole('textbox', { name: 'Folio de cotización' }).inputValue()) === cq.folio && !(await spinning()));
    await page.getByLabel('% margen partida 1').fill('18'); await page.getByLabel('Tiempo de entrega ofrecido').fill(`Corregido ${RUN}`);
    const pu = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(`/customer-quotes/${cq.id}`), { timeout: 20000 });
    await page.getByRole('button', { name: /Guardar cotización al cliente/ }).click();
    const rPut = await pu;
    check('C · actualizar: PUT 200 con If-Match', rPut.status() === 200 && /^"\d+"$/.test(rPut.request().headers()['if-match'] || ''), String(rPut.status()));
    const c1 = await B.api(`/api/v1/quotes/customer-quotes/${cq.id}/internal`);
    check('C · MariaDB: vuelve a borrador sin revisión pendiente y con el cambio guardado', c1.item.internal_approval_status === 'not_requested' && c1.item.document_status === 'draft' && c1.item.lead_time_text === `Corregido ${RUN}`
      && String(c1.items?.[0]?.margin ?? '').startsWith('18'), JSON.stringify({ s: c1.item.internal_approval_status, lt: c1.item.lead_time_text, m: c1.items?.[0]?.margin }));
    await shot(page, 'editar9_C_guardado');
    check('sin errores de JavaScript', !Object.values(sessions).some(s => s.errors.length), Object.values(sessions).flatMap(s => s.errors).join(' | '));
  } catch (e) {
    check('ejecución completa', false, String(e && e.stack || e));
  } finally {
    await browser.close();
  }
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d && !ok ? `  → ${d}` : ''}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`Cotizaciones · Editar (tarjeta 9 → 6): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
