// Inicio y Dashboard · indicadores ampliados (servicios, Service-to-Cash, Service Fee, abastecimiento por lotes, proveedores,
// recompra, enmiendas, compradores y funciones de OC) · E2E de interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS.
// Solo lectura: toda petición /api que no sea GET (salvo login/logout) se aborta. Valores esperados desde GET /analytics/overview.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... [SF_SHOTS=<dir>] node tests/frontend/main_dashboard_ui_e2e.cjs
const { chromium } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD) { console.error('BLOCKED: solo UI local sintética y SF_QA_PASSWORD.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const fc = n => new Intl.NumberFormat('es-MX').format(Number(n) || 0);
const fa = (n, c) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: c || 'MXN', maximumFractionDigits: 2 }).format(Number(n) || 0);

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const writes = []; const dashPaths = [];
  await context.route('**/api/**', route => {
    const r = route.request(); dashPaths.push(new URL(r.url()).pathname);
    if (r.method() === 'GET' || /\/api\/v1\/auth\/(login|logout)$/.test(r.url())) return route.continue();
    writes.push(`${r.method()} ${new URL(r.url()).pathname}`); return route.abort('blockedbyclient');
  });
  await stubBell(context); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
  const T = id => page.getByTestId(id);
  const card = async label => flat(await page.locator('div').filter({ has: page.locator(`p:text-is("${label}")`) }).last().innerText());
  try {
    await page.goto(UI + '/');
    const first = page.waitForResponse(r => r.url().includes('/api/v1/analytics/overview'));
    const supResp = page.waitForResponse(r => r.url().includes('/api/v1/catalogs/suppliers'));
    const cliResp = page.waitForResponse(r => r.url().includes('/api/v1/catalogs/clients'));
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    const resp = await first;
    const o = await resp.json();
    const q = new URL(resp.url()).searchParams;
    check('sin filtros: el Dashboard consulta todos los clientes y todas las fechas', (q.get('client') || 'all') === 'all' && !q.get('from') && !q.get('to'), resp.url());
    check('el Dashboard consulta analytics/overview (200) con los bloques ampliados', resp.status() === 200 && ['services', 'service_fee', 'sourcing', 'supplier_activity', 'repeat', 'po_amendments', 'buyers', 'po_roles', 'invoices'].every(k => k in o));
    await T('dash-services').waitFor({ timeout: 20000 });
    const body = flat(await page.locator('main').innerText());
    check('sin detalles técnicos (pastillas «MariaDB» y «R3 · MariaDB», Apps Script, «en el servidor») · 21 dic 2026', !/MariaDB|Apps Script|R3 ·|en el servidor/.test(body)
      && body.includes('Incluye estrategia y lotificación por partida antes de las RFQ a proveedores.'), (body.match(/.{40}(MariaDB|Apps Script|R3 ·|en el servidor).{40}/) || [''])[0]);
    check('ya no hay tarjetas con «Pendiente de integración» ni «Pagadas · sin registro de pagos» (22 dic 2026)', !/Pendiente de integraci[oó]n/.test(body.replace(/estatus de pago de cada factura está pendiente de integración/i, '')) && !body.includes('Pagadas · sin registro de pagos'), (body.match(/.{60}Pendiente de integraci.{40}/) || [''])[0]);

    // ---- Tarjetas superiores ----
    const sv = o.services; const fee = o.service_fee;
    const top = flat(await page.locator('main').innerText());
    check('tarjeta Servicios = total de servicios y abiertos', top.includes(`${fc(sv.total)} Servicios Service-to-Cash · ${fc(sv.open)} abierto(s)`));
    const money = {}; for (const x of o.financial.customer_quotes) money[x.currency_code] = 1;
    const cur = Object.keys(money).sort((a, b) => (a === 'MXN' ? -1 : b === 'MXN' ? 1 : a.localeCompare(b)))[0] || '';
    const feeCur = fee.by_currency.find(x => x.currency_code === cur && x.with_fee > 0);
    check('tarjeta Service fee = Service Fee de la moneda seleccionada', top.includes(`${fa(feeCur ? feeCur.fee_amount : 0, cur || 'MXN')} Service fee ${fc(fee.with_fee)} de ${fc(fee.versions)} cotización(es)`), top.match(/.{30}Service fee.{60}/)?.[0]);

    check('lectura ejecutiva: servicios activos (abiertos) reales', top.includes(`servicio(s) activo(s)`) && top.includes(`${fc(sv.open)} servicio(s) activo(s)`));
    const prog = (() => { const tot = sv.stages.reduce((a, n) => a + n, 0); return tot ? Math.round(sv.stages.reduce((a, n, i) => a + n * (i * 100) / 7, 0) / tot) : null; })();
    check('avance del ciclo: Service-to-Cash y Service fee aplicado', top.includes(`Service-to-Cash ${prog === null ? '—' : prog + '%'}`) && top.includes(`Service fee aplicado ${fee.versions ? Math.round(fee.with_fee * 100 / fee.versions) + '%' : '—'}`));
    // ---- Procure-to-Pay y Service-to-Cash (22 dic 2026): reemplazan «Gestión de Cotizaciones» y «Ahorro y Desempeño» ----
    const inv = o.invoice_status || {};
    const stCount = (sm, codes) => (sm.statuses || []).filter(x => codes.includes(x.code)).reduce((n, x) => n + (Number(x.count) || 0), 0);
    const supSum = (await (await supResp).json()).summary || {}, cliSum = (await (await cliResp).json()).summary || {};
    check('Resumen operativo · Proveedores activos = Autorizado (+ Activo anterior) del catálogo (23 dic 2026)', top.includes(`Proveedores activos 🚚 ${fc(stCount(supSum, ['authorized', 'active']))} ${fc(supSum.total)} registrados`), (top.match(/Proveedores activos 🚚.{0,30}/) || [''])[0] + ' ' + JSON.stringify(supSum.statuses));
    check('Resumen operativo · Clientes activos = estatus Activo del catálogo', top.includes(`Clientes activos 🏢 ${fc(stCount(cliSum, ['active']))} ${fc(cliSum.total)} registrados`), (top.match(/Clientes activos 🏢.{0,30}/) || [''])[0]);
    check('Resumen operativo · Facturas: facturas registradas y pagadas de la base (23 dic 2026)', top.includes(`Facturas 📋 ${fc(o.summary.with_invoice)} ${fc(inv.documents)} factura(s) · ${fc(inv.paid)} pagada(s)`) && !top.includes('Pago: pendiente de integración'), (top.match(/Facturas 📋.{0,60}/) || [''])[0]);
    check('ya no están «Gestión de Cotizaciones» ni «Ahorro y Desempeño»', !top.includes('Gestión de Cotizaciones') && !top.includes('Ahorro y Desempeño'));
    const p2p = o.p2p; const sv2 = o.services;
    const kp = async id => T(`dash-${id}-kpi`).evaluateAll(els => els.map(e => [e.dataset.key, e.innerText.replace(/\s+/g, ' ').trim()]));
    const s2cPct = (() => { const tot = sv2.stages.reduce((a, n) => a + n, 0); return tot ? Math.round(sv2.stages.reduce((a, n, i) => a + n * (i * 100) / 7, 0) / tot) : null; })();
    check('Procure-to-Pay: encabezado «Compra / renta · N etapas» y procesos', flat(await T('dash-p2p-subtitle').innerText()) === `Compra / renta · ${p2p.stage_count} etapas` && flat(await T('dash-p2p-badge').innerText()) === `${fc(p2p.total)} proceso(s)`);
    check('Procure-to-Pay: Abiertos, Vencidos, Decisión cliente y Cerrados de la base', JSON.stringify(await kp('p2p')) === JSON.stringify([['open', `${fc(p2p.open)} Abiertos`], ['overdue', `${fc(p2p.overdue)} Vencidos`], ['pending_client', `${fc(p2p.pending_client)} Decisión cliente`], ['closed', `${fc(p2p.closed)} Cerrados`]]), JSON.stringify(await kp('p2p')));
    check('Procure-to-Pay: avance ponderado', flat(await T('dash-p2p-progress').innerText()) === (p2p.progress === null ? '—' : `${p2p.progress}%`));
    check('Service-to-Cash: encabezado «Servicios Operativos · 8 etapas» y servicios', flat(await T('dash-s2c-subtitle').innerText()) === `Servicios Operativos · ${sv2.stage_names.length} etapas` && flat(await T('dash-s2c-badge').innerText()) === `${fc(sv2.total)} servicio(s)`);
    check('Service-to-Cash: Activos, Autorización pendiente, Vencidos y Facturados de la base', JSON.stringify(await kp('s2c')) === JSON.stringify([['open', `${fc(sv2.open)} Activos`], ['pending_auth', `${fc(sv2.pending_auth)} Autorización pendiente`], ['overdue', `${fc(sv2.overdue)} Vencidos`], ['invoiced', `${fc(sv2.invoiced)} Facturados`]]), JSON.stringify(await kp('s2c')));
    check('Service-to-Cash: avance ponderado = etapa / 7 (regla del original)', flat(await T('dash-s2c-progress').innerText()) === (s2cPct === null ? '—' : `${s2cPct}%`));
    // ---- «Distribución Procure-to-Pay · 15 etapas» y «Estado Procure-to-Pay» (22 dic 2026) ----
    const dist = flat(await T('dash-p2p-distribution').innerText()).replace(/\u00AD/g, '');
    check('Distribución: título «15 etapas» y procesos P2P', dist.startsWith(`Distribución Procure-to-Pay · ${p2p.stage_count} etapas`) && flat(await T('dash-p2p-distribution-badge').innerText()) === `${fc(p2p.total)} procesos P2P`, dist.slice(0, 120));
    const p2pBars = await T('dash-p2p-stage').evaluateAll(els => els.map(e => [Number(e.dataset.index), e.dataset.value, e.getAttribute('title')]));
    check('Distribución: 15 barras con los conteos de la base y el nombre completo de cada etapa', p2pBars.length === 15 && p2pBars.every(([i, val, title]) => val === String(p2p.stages[i]) && title.startsWith(`${i + 1}. ${p2p.stage_names[i]}: `)), JSON.stringify(p2pBars.map(b => b[1])));
    check('Distribución: etiquetas en orden (Solicitud → Factura, con Estrategia en 3)', ['Solicitud', 'Validación', 'Estrategia', 'RFQ', 'Ofertas', 'Comparativo', 'Cotización', 'Revisión', 'Autorización', 'Envío', 'Decisión', 'OC', 'Recepción', 'Entrega', 'Factura'].every((l, i) => dist.includes(`${i + 1} ${l}`)), dist);
    check('Distribución: aviso de requisiciones sin etapa solo si las hay', p2p.unmapped > 0 ? flat(await T('dash-p2p-unmapped').innerText()).startsWith(`${fc(p2p.unmapped)} requisición(es)`) : await T('dash-p2p-unmapped').count() === 0);
    check('Estado: «Abiertos, vencidos y cerrados en las 14 etapas.» y total al centro', flat(await T('dash-p2p-status-subtitle').innerText()) === `Abiertos, vencidos y cerrados en las ${p2p.stage_count - 1} etapas.` && flat(await T('dash-p2p-status-total').innerText()) === fc(p2p.total));
    const srows = await T('dash-p2p-status-row').evaluateAll(els => els.map(e => [e.dataset.key, e.innerText.replace(/\s+/g, ' ').trim()]));
    const expRows = [['on_time', `Abiertos en tiempo ${fc(p2p.on_time)}`], ['overdue', `Vencidos ${fc(p2p.overdue)}`], ['closed', `Factura/cierre ${fc(p2p.closed)}`]].concat(p2p.unmapped > 0 ? [['unmapped', `Sin etapa ${fc(p2p.unmapped)}`]] : []);
    check('Estado: Abiertos en tiempo, Vencidos, Factura/cierre (y Sin etapa) de la base', JSON.stringify(srows) === JSON.stringify(expRows), JSON.stringify(srows));
    check('Avance del ciclo · Procure-to-Pay = avance de la tarjeta', p2p.progress === null || top.includes(`Procure-to-Pay ${p2p.progress}%`));
    check('la nota de referencia del mapa se reemplazó por las cifras reales (22 dic 2026)', !top.includes('Mapa de referencia del proceso'));
    // ---- Abastecimiento por lotes ----
    const sc = await page.getByTestId('dash-sourcing-card').allInnerTexts();
    const src = o.sourcing;
    const exp = [[src.to_batch, 'Por lotificar'], [src.batched, 'Requisiciones lotificadas'], [src.items_with_rfq, 'Partidas con RFQ'], [src.assigned_suppliers, 'Proveedores asignados'], [src.pending_rfqs, 'RFQ pendientes'], [src.parallel, 'Rutas paralelas']];
    check('abastecimiento por lotes: 6 tarjetas con los valores reales', sc.length === 6 && exp.every(([n, l], i) => flat(sc[i]).startsWith(`${fc(n)} ${l}`)), sc.map(flat).join(' | '));
    check('nota del abastecimiento ya no dice «no hay endpoint»', !body.includes('todavía no hay un endpoint de consulta'));
    // ---- Mapa del abastecimiento (22 dic 2026): barras con las cifras reales ----
    const KEYS = [['controlled_items', 'Partidas controladas'], ['active_lots', 'Lotes activos'], ['items_with_rfq', 'Partidas con RFQ'], ['direct_items', 'Ruta directa'], ['pending_rfqs', 'RFQ pendientes'], ['assigned_suppliers', 'Proveedores']];
    const bars = await T('dash-sourcing-bar').evaluateAll(els => els.map(e => ({ key: e.dataset.key, value: Number(e.dataset.value), text: e.innerText.replace(/\s+/g, ' ').trim(), width: e.querySelector('[style]')?.style.width || '' })));
    const mx = Math.max(0, ...KEYS.map(([k]) => src[k]));
    check('mapa: 6 barras en el orden de la imagen con los valores de la base', bars.length === 6 && KEYS.every(([k, l], i) => bars[i].key === k && bars[i].value === src[k] && bars[i].text === `${l} ${fc(src[k])}`), JSON.stringify(bars));
    check('mapa: ancho de cada barra = valor / valor mayor', bars.every(b => Math.abs(parseFloat(b.width) - (mx ? b.value * 100 / mx : 0)) < 0.1), bars.map(b => b.width).join(' '));
    check('mapa: Partidas con RFQ, RFQ pendientes y Proveedores = las tarjetas de arriba', flat(sc[2]).startsWith(fc(bars[2].value)) && flat(sc[4]).startsWith(fc(bars[4].value)) && flat(sc[3]).startsWith(fc(bars[5].value)));
    const sum = flat(await T('dash-sourcing-summary').innerText());
    check('mapa: resumen con partidas controladas, lotes, por RFQ y ruta directa', sum.startsWith(`${fc(src.controlled_items)} partidas controladas · ${fc(src.active_lots)} lotes · ${fc(src.rfq_lines)} requieren cotización de proveedor · ${fc(src.direct_items)} siguen precio histórico (ruta directa).`), sum);
    const stateId = !src.active_lots ? 'dash-sourcing-empty' : src.lots_without_supplier ? 'dash-sourcing-alert' : 'dash-sourcing-ok';
    check('mapa: estado de proveedores de los lotes según la base', await T(stateId).count() === 1, stateId);
    // Lotes sin proveedor (solo posible con lotes importados): respuesta simulada en el navegador, sin escribir en la base.
    await page.route('**/api/v1/analytics/overview*', async route => {
      const res = await route.fetch(); const j = await res.json();
      j.sourcing = { ...j.sourcing, lots_without_supplier: 2, active_lots: Math.max(2, j.sourcing.active_lots) };
      await route.fulfill({ response: res, json: j });
    });
    await page.locator('div.rounded-3xl').filter({ hasText: 'Abastecimiento por lotes y rutas paralelas' }).first().getByRole('button', { name: 'Actualizar' }).click();
    await T('dash-sourcing-alert').waitFor({ timeout: 20000 });
    check('mapa: con lotes sin proveedor seleccionado muestra el aviso ámbar', flat(await T('dash-sourcing-alert').innerText()) === '2 lote(s) sin proveedor seleccionado.' && await T('dash-sourcing-ok').count() === 0);
    await page.unroute('**/api/v1/analytics/overview*');
    await page.locator('div.rounded-3xl').filter({ hasText: 'Abastecimiento por lotes y rutas paralelas' }).first().getByRole('button', { name: 'Actualizar' }).click();
    await T(stateId).waitFor({ timeout: 20000 });

    // ---- Proveedores, servicios, Service-to-Cash, Service Fee ----
    const sup = o.supplier_activity.suppliers;
    // ---- Embudo comercial, Valor económico integral y ranking de proveedores (22 dic 2026) ----
    const fnRows = await T('dash-funnel-row').evaluateAll(els => els.map(e => [e.dataset.key, e.innerText.replace(/\s+/g, ' ').trim()]));
    const fnExp = [['rfqs', 'RFQ emitidas'], ['supplier_quotes', 'Ofertas recibidas'], ['customer_quotes', 'Cotizaciones al cliente'], ['approved', 'Aprobadas'], ['service_fee', 'Service Fee aplicable'],
      ['purchase_orders', 'OC proveedor'], ['services_invoiced', 'Servicios facturados'], ['invoices', 'Facturas']].map(([k, l]) => [k, `${l} ${fc(o.funnel[k])}`]);
    check('Embudo comercial: 8 documentos con los conteos de la base', JSON.stringify(fnRows) === JSON.stringify(fnExp), JSON.stringify(fnRows));
    const fnMax = Math.max(...Object.values(o.funnel));
    const fnW = await T('dash-funnel-row').evaluateAll(els => els.map(e => e.querySelector('[style]')?.style.width || ''));
    check('Embudo comercial: el mayor llena la barra', !fnMax || fnW[Object.values(o.funnel).indexOf(fnMax)] === '100%', JSON.stringify(fnW));
    const curSel = page.locator('select[data-testid=dash-value-currency]');
    const curNow = (await curSel.count()) ? await curSel.inputValue() : (await T('dash-value-currency').count() ? flat(await T('dash-value-currency').innerText()) : '');
    const amt = (rows, c, f = 'amount') => Number((rows || []).find(x => x.currency_code === c)?.[f] || 0);
    const expV = { quotes: amt(o.financial.customer_quotes, curNow), fee: (o.service_fee.by_currency.find(x => x.currency_code === curNow && x.with_fee > 0)?.fee_amount) || 0, po: amt(o.financial.purchase_orders, curNow), services: amt(o.services.value, curNow), invoices: amt(o.invoices, curNow) };
    const vb = await T('dash-value-bar').evaluateAll(els => els.map(e => [e.dataset.key, Number(e.dataset.value), e.innerText.replace(/\s+/g, ' ').trim()]));
    check('Valor económico: Cotizaciones, Service Fee, OC, Servicios y Facturación de la moneda elegida', vb.map(x => x[0]).join() === 'quotes,fee,po,services,invoices' && vb.every(([k, v]) => Math.abs(v - expV[k]) < 0.005), `${curNow} ${JSON.stringify(vb)} · ${JSON.stringify(expV)}`);
    // ---- Sección ⚡ 👥 🧾 ✅ 💵 🧮 (23 dic 2026, imagen del original) ----
    const kv = async id => T(id).evaluateAll(els => els.map(e => [e.dataset.key, e.dataset.value === '' ? null : Number(e.dataset.value), e.innerText.replace(/\s+/g, ' ').trim()]));
    check('se quitó «Requisiciones por mes»', !flat(await page.locator('main').innerText()).includes('Requisiciones por mes'));
    const icons = await page.evaluate(() => ['Prioridad de requisiciones', 'Actividad por cliente', 'Conversión documental del proceso', 'Seguimiento de cierres', 'Pipeline económico', 'Estatus de facturación']
      .map(t => { const h = [...document.querySelectorAll('h3')].find(x => x.textContent.trim() === t); const i = h?.closest('div.flex.items-center.justify-between')?.querySelector('[aria-hidden="true"]'); return i ? [i.textContent.trim(), Math.round(i.getBoundingClientRect().width)] : null; }));
    check('seis tarjetas con ⚡ 👥 🧾 ✅ 💵 🧮 del tamaño de las demás', JSON.stringify(icons) === JSON.stringify([['⚡', 40], ['👥', 40], ['🧾', 40], ['✅', 40], ['💵', 40], ['🧮', 40]]), JSON.stringify(icons));
    const cv = await kv('dash-conversion-row');
    const cvExp = [['internal_validations', o.internal_validations, 'Validaciones internas'], ['rfqs', o.funnel.rfqs, 'RFQ emitidas'], ['supplier_quotes', o.funnel.supplier_quotes, 'Ofertas de proveedor'],
      ['customer_quotes', o.funnel.customer_quotes, 'Cotizaciones al cliente'], ['purchase_orders', o.funnel.purchase_orders, 'Órdenes de compra'], ['invoices', o.funnel.invoices, 'Facturas']];
    check('Conversión documental: validaciones internas y documentos de la base, en el orden de la imagen', JSON.stringify(cv) === JSON.stringify(cvExp.map(([k, n, l]) => [k, n, `${l} ${fc(n)}`])), JSON.stringify(cv));
    const cvW = await T('dash-conversion-fill').evaluateAll(els => els.map(e => parseFloat(e.style.width)));
    const cvMax = Math.max(1, ...cvExp.map(x => x[1]));
    check('Conversión documental: ancho = valor / mayor', cvW.every((w, i) => Math.abs(w - cvExp[i][1] * 100 / cvMax) < 0.1), JSON.stringify(cvW));
    const cl = await kv('dash-closures-bar');
    check('Seguimiento de cierres: Recepción, Entrega, Aceptación y Factura de la base', JSON.stringify(cl) === JSON.stringify([['receipt', o.summary.with_receipt, 'Recepción'], ['delivery', o.summary.with_delivery, 'Entrega'], ['acceptance', o.summary.with_acceptance, 'Aceptación'], ['invoice', o.summary.with_invoice, 'Factura']].map(([k, n, l]) => [k, n, `${fc(n)} ${l}`])), JSON.stringify(cl));
    const pl = await kv('dash-pipeline-bar');
    check('Pipeline económico: Cotización cliente, OC y Facturación = Valor económico (misma moneda)', pl.map(x => x[0]).join() === 'quotes,po,invoices' && pl.every(([k, v]) => Math.abs(v - expV[k]) < 0.005) && pl.every(x => x[2].endsWith(curNow)), JSON.stringify(pl) + ' ' + JSON.stringify(expV));
    const ivs = await kv('dash-invoice-status-row');
    const lbl = { registered: 'Registrada', pending_payment: 'Pendiente de pago', paid: 'Pagada', cancelled: 'Cancelada' };
    const ivExp = o.invoice_status.statuses.filter(x => x.invoices > 0).map(x => [x.code === 'other' ? `other:${x.label || 'Otro'}` : x.code, x.invoices, `${lbl[x.code] || x.label || 'Otro'} ${fc(x.invoices)}`]);
    check('Estatus de facturación: facturas por estatus de la base', ivExp.length ? JSON.stringify(ivs) === JSON.stringify(ivExp) : body.includes('No existen facturas registradas para analizar su estatus.'), JSON.stringify(ivs));
    const pr = await kv('dash-priority-bar');
    check('Prioridad: solo prioridades con requisiciones (Crítica, Alta, Normal u Otra)', pr.length >= 1 && pr.every(x => x[1] > 0) && pr.every(x => ['urgent', 'high', 'normal', 'other'].includes(x[0])), JSON.stringify(pr));
    const ac = await T('dash-activity-row').evaluateAll(els => els.map(e => Number(e.dataset.value)));
    check('Actividad por cliente: hasta 5 clientes ordenados por requisiciones', ac.length >= 1 && ac.length <= 5 && ac.every((n, i) => i === 0 || ac[i - 1] >= n), JSON.stringify(ac));
    if (await curSel.count()) {
      const other = (await curSel.locator('option').allInnerTexts()).find(c => c !== curNow);
      await curSel.selectOption(other); await page.waitForTimeout(300);
      const vb2 = await T('dash-value-bar').evaluateAll(els => els.map(e => [e.dataset.key, Number(e.dataset.value)]));
      check(`Valor económico: el selector de moneda cambia los importes (${other})`, Math.abs(vb2[0][1] - amt(o.financial.customer_quotes, other)) < 0.005 && Math.abs(vb2[2][1] - amt(o.financial.purchase_orders, other)) < 0.005, JSON.stringify(vb2));
      await curSel.selectOption(curNow); await page.waitForTimeout(200);
    } else check('Valor económico: una sola moneda (sin selector)', (o.financial.customer_quotes || []).length <= 1);
    check('Valor económico: aviso de servicios sin moneda solo si los hay', o.services.value_without_currency > 0 ? flat(await T('dash-value-nocurrency').innerText()).startsWith(`${fc(o.services.value_without_currency)} servicio(s) sin moneda`) : await T('dash-value-nocurrency').count() === 0);
    if (sup.length) {
      const rk = await T('dash-supplier-row').evaluateAll(els => els.map(e => e.innerText.replace(/\s+/g, ' ').trim()));
      const rkExp = sup.slice(0, 5).map((s, i) => `${i + 1} ${s.name.toLocaleUpperCase('es-MX')} ${fc(s.rfqs)} RFQ · ${fc(s.quotes)} oferta(s) · ${fc(s.awards)} adjudicación(es) ${fc(s.score)}`);
      check('Proveedores con mayor actividad: top 5 en orden con puntaje, RFQ, ofertas y adjudicaciones', JSON.stringify(rk) === JSON.stringify(rkExp), JSON.stringify(rk).slice(0, 400));
    } else check('proveedores con mayor actividad: estado vacío', body.includes('Sin RFQ, ofertas ni adjudicaciones.'));
    // ---- «Analítica ampliada» (22 dic 2026): seis tarjetas del original con cifras reales ----
    const ax = Object.fromEntries(await T('dash-ax-stat').evaluateAll(els => els.map(e => [e.dataset.key, e.innerText.replace(/\s+/g, ' ').trim()])));
    const ist = o.invoice_status; const svs = o.services;
    const expAx = { services: `${fc(svs.total)} Servicios`, active: `${fc(svs.open)} Activos`, quotes: `${fc(fee.versions)} Cotizaciones`, approved: `${fc(fee.approved)} Aprobadas`,
      with_fee: `${fc(fee.with_fee)} Con Service Fee`, pending_client: `${fc(fee.pending_client)} Pendiente cliente`, services_authorized: `${fc(svs.authorized)} Servicios autorizados`,
      pending_auth: `${fc(svs.pending_auth)} Autorización pendiente`, in_review: `${fc(fee.in_review)} Cotizaciones en revisión`, po: `${fc(o.funnel.purchase_orders)} OC registradas`,
      invoices: `${fc(ist.documents)} Facturas`, paid: `${fc(ist.paid)} Pagadas`, pending: `${fc(ist.pending)} Pendientes`, services_invoiced: `${fc(svs.invoiced)} Servicios facturados` };
    check('Analítica ampliada: conteos de Servicios, Cotización + Service Fee, Autorizaciones y Facturación de la base', Object.entries(expAx).every(([k, v]) => ax[k] === v), JSON.stringify(Object.entries(expAx).filter(([k, v]) => ax[k] !== v).map(([k, v]) => [k, ax[k], v])));
    const main = [...svs.money].sort((a, b) => b.services - a.services || (a.currency_code === 'MXN' ? -1 : b.currency_code === 'MXN' ? 1 : 0))[0];
    const mPct = main && main.price > 0 ? Math.round(((main.price - main.cost) / main.price) * 1000) / 10 : 0;
    check('Servicios Operativos: ingresos y margen bruto en la moneda principal', !svs.total || (ax.revenue === `${fa(main.price, main.currency_code || 'MXN')} Ingresos` && ax.margin === `${mPct}% Margen bruto`), `${ax.revenue} · ${ax.margin}`);
    const types = await T('dash-service-type').evaluateAll(els => els.map(e => e.innerText.replace(/\s+/g, ' ').trim()));
    check('Servicios Operativos: barras por tipo de servicio (top 5)', JSON.stringify(types) === JSON.stringify(svs.by_type.slice(0, 5).map(x => `${x.name || 'Sin tipo'} ${fc(x.services)}`)), JSON.stringify(types));
    const boxes = await T('dash-s2c-box').evaluateAll(els => els.map(e => [e.dataset.value, e.innerText.replace(/\s+/g, ' ').trim(), e.getAttribute('title')]));
    const shortS2c = ['Solicitud', 'Autorización', 'Programación', 'OC proveedor', 'Ejecución', 'Evidencia', 'Validación', 'Factura'];
    check('Service-to-Cash · 8 etapas: cuadros con conteo, rótulo corto y nombre completo', boxes.length === 8 && boxes.every(([v, txt, title], i) => v === String(svs.stages[i]) && txt === `${fc(svs.stages[i])} ${i + 1}. ${shortS2c[i]}` && title === `${i + 1}. ${svs.stage_names[i]}`), JSON.stringify(boxes));
    check('Service-to-Cash · 8 etapas: avance ponderado = tarjeta Service-to-Cash', flat(await T('dash-s2c-weighted').innerText()) === `Avance ponderado ${s2cPct === null ? '—' : s2cPct + '%'}`);
    const qCur = cur; const qFee = fee.by_currency.find(x => x.currency_code === qCur && x.with_fee > 0);
    check('Cotización + Service Fee: Service Fee acumulado y valor cotizado de la moneda elegida', !qCur || (ax.fee_amount === `${fa(qFee ? qFee.fee_amount : 0, qCur)} Service Fee acumulado` && ax.quoted === `${fa(o.financial.customer_quotes.find(x => x.currency_code === qCur).amount, qCur)} Valor cotizado total`), `${ax.fee_amount} · ${ax.quoted}`);
    const risks = await T('dash-risk').evaluateAll(els => els.map(e => [e.dataset.key, e.innerText.replace(/\s+/g, ' ').trim()]));
    const expRisk = [['p2p_overdue', o.p2p.overdue, `Atención: ${fc(o.p2p.overdue)} requisición(es) vencida(s) en Procure-to-Pay.`], ['services_overdue', svs.overdue, `Atención: ${fc(svs.overdue)} servicio(s) con fecha requerida vencida.`],
      ['pending_client', fee.pending_client, `Atención: ${fc(fee.pending_client)} cotización(es) pendientes de decisión del cliente.`]].filter(r => r[1] > 0).map(r => [r[0], r[2]]);
    check('Riesgos transversales: vencidas P2P, servicios vencidos y cotizaciones pendientes del cliente (solo si hay)', JSON.stringify(risks.filter(r => ['p2p_overdue', 'services_overdue', 'pending_client'].includes(r[0]))) === JSON.stringify(expRisk), JSON.stringify(risks));
    check('Analítica ampliada: emojis de cada tarjeta', ['🚛', '🧭', '💼', '✅', '🧾', '🚨'].every(e => body.includes(e)));

    // ---- Recompra, enmiendas, rutas y políticas ----
    const rp = o.repeat;
    const r3 = flat(await page.locator('main').innerText());
    check('recompra: precios respetados, por recotizar y precio comercial pendiente', r3.includes(`${fc(rp.honored)} Precios respetados`) && r3.includes(`${fc(rp.requote)} Partidas por recotizar`) && r3.includes(`${fc(rp.price_pending)} Precio comercial pendiente`));
    check('enmiendas de OC: versiones enmendadas y solicitudes', r3.includes(`${fc(o.po_amendments.amended_versions)} Enmiendas de OC Versiones enmendadas · ${fc(o.po_amendments.requests_total)} solicitud(es)`));
    if (rp.items) {
      const pr = flat(await T('dash-price-routes').innerText());
      check('rutas de precio al cliente por tratamiento', rp.price_modes.every(m => pr.includes(fc(m.n))) && /Precio fijo|Nuevo precio|Validar precio/.test(pr), pr);
      check('rutas de abastecimiento por tratamiento', /Reutilizar|Validar costo|Recotizar proveedor/.test(flat(await T('dash-supply-routes').innerText())));
    } else check('rutas: estado vacío sin partidas desde historial', body.includes('Sin partidas desde historial.'));
    const pol = flat(await T('dash-client-policies').innerText());
    check('políticas de clientes de venta y abasto', pol.includes('Venta ·') && pol.includes('Abasto ·') && rp.client_policies.sales.every(x => pol.includes(fc(x.n))), pol.slice(0, 300));

    // ---- Compradores y segregación de funciones ----
    if (o.buyers.items.length) {
      const bt = flat(await T('dash-req-buyers').innerText());
      check('compradores de requisiciones (validación interna): nombre, requisiciones y con OC', o.buyers.items.every(x => bt.includes(`${x.name || 'Sin comprador asignado'} ${fc(x.requisitions)} ${fc(x.with_po)} con OC`)), bt);
    } else check('compradores de requisiciones: estado vacío', body.includes('Sin requisiciones validadas.'));
    const bs = o.buyers.summary, ps = o.po_roles.summary;
    // ---- Segregación de funciones · Órdenes de Compra: columnas por función y Matriz ejecutiva (23 dic 2026, imagen del original) ----
    const amtx = l => l.slice().sort((a, b) => (a.currency_code === 'MXN' ? -1 : b.currency_code === 'MXN' ? 1 : a.currency_code.localeCompare(b.currency_code))).map(x => fa(x.amount, x.currency_code)).join(' · ') || '—';
    for (const k of ['buyer', 'preparer', 'authorizer']) {
      const list = o.po_roles[k];
      const cols = await page.locator(`[data-testid="dash-po-${k}"] [data-testid="dash-po-col"]`).evaluateAll(els => els.map(e => [e.dataset.name, Number(e.dataset.value), e.innerText.replace(/\s+/g, ' ').trim()]));
      check(`funciones de OC · ${k}: una columna por persona con OC y monto de la base`, JSON.stringify(cols) === JSON.stringify(list.map(x => [x.name, x.orders, `${fc(x.orders)} ${x.name || 'Sin asignar'} ${amtx(x.amounts)}`])), JSON.stringify(cols).slice(0, 400));
      const fl = await page.locator(`[data-testid="dash-po-${k}"] [data-testid="dash-po-col-fill"]`).evaluateAll(els => els.map(e => e.getBoundingClientRect().height / e.parentElement.getBoundingClientRect().height));
      const mx = Math.max(1, ...list.map(x => x.orders));
      check(`funciones de OC · ${k}: altura proporcional a sus OC`, fl.length === list.length && fl.every((h, i) => Math.abs(h - Math.max(list[i].orders / mx, 0.03)) < 0.02), JSON.stringify(fl));
    }
    const LBL = { buyer: 'Comprador', preparer: 'Preparó / Revisó', authorizer: 'Autorizó' };
    const expM = ['buyer', 'preparer', 'authorizer'].flatMap(k => o.po_roles[k].filter(x => x.id).map(x => ({ ...x, label: LBL[k] })))
      .sort((a, b) => a.label.localeCompare(b.label, 'es') || b.orders - a.orders || a.name.localeCompare(b.name, 'es'));
    const mrows = await T('dash-po-matrix-row').evaluateAll(els => els.map(e => [...e.cells].map(c => c.innerText.trim())));
    check('Matriz ejecutiva: persona, función, OC, monto, pendientes de autorización y emitidas / autorizadas de la base', JSON.stringify(mrows) === JSON.stringify(expM.map(x => [x.name, x.label, fc(x.orders), amtx(x.amounts), fc(x.pending), fc(x.authorized)])), JSON.stringify(mrows).slice(0, 500));
    const sh = flat(await T('dash-po-roles').innerText());
    check('Segregación de funciones: título, subtítulos, insignia de OC activas y las tres funciones', ['Segregación de funciones · Órdenes de Compra', 'Las tres funciones se muestran por separado para evitar confundir requisiciones con responsabilidades de la OC.',
      'Comprador de la OC', 'Órdenes y monto gestionado como comprador.', 'Preparó / Revisó', 'Persona responsable de preparar/revisar la OC.', 'Autorizó', 'Persona registrada como autorizador de la OC.',
      'Matriz ejecutiva de responsabilidades de OC', 'Consolidado por persona y función, sin modificar las Órdenes de Compra originales.', 'PERSONA FUNCIÓN OC MONTO GESTIONADO PENDIENTES DE AUTORIZACIÓN EMITIDAS / AUTORIZADAS'].every(x => sh.includes(x))
      && flat(await T('dash-po-count').innerText()) === `${fc(ps.active)} OC`, sh.slice(0, 300));
    const emo = await T('dash-po-roles').evaluate(e => [...e.querySelectorAll('[aria-hidden="true"]')].map(x => x.textContent.trim()).filter(Boolean));
    check('Segregación de funciones: emojis 🛒 ✍️ ✅ 🔐', ['🛒', '✍️', '✅', '🔐'].every(x => emo.includes(x)), JSON.stringify(emo));
    // ---- Dashboard de compradores: encabezado, dos fuentes y seis tarjetas como la imagen del original (23 dic 2026) ----
    const poAmt = ps.amounts.filter(x => x.documents > 0).sort((a, b) => (a.currency_code === 'MXN' ? -1 : b.currency_code === 'MXN' ? 1 : a.currency_code.localeCompare(b.currency_code)))
      .map(x => fa(x.amount, x.currency_code)).join(' · ') || 'Sin importes';
    const expK = [['req_buyers', bs.buyers, 'Compradores requisiciones', `${fc(bs.assigned)} requisición(es) asignada(s)`], ['req_unassigned', bs.unassigned, 'Requisiciones sin comprador', 'Pendientes de asignación'],
      ['po_active', ps.active, 'OC activas', poAmt], ['po_buyers', ps.buyers, 'Compradores de OC', 'Personas con función de compra'],
      ['po_prepared', ps.prepared, 'Preparadas / revisadas', `${fc(ps.preparers)} persona(s)`], ['po_authorized', ps.authorized, 'Autorizadas con responsable', `${fc(ps.authorizers)} autorizador(es)`]];
    const kpis = await T('dash-buyer-kpi').evaluateAll(els => els.map(e => [e.dataset.key, Number(e.dataset.value), e.innerText.replace(/\s+/g, ' ').trim()]));
    check('Dashboard de compradores: seis tarjetas con las cifras de la base (compradores, sin comprador, OC activas e importe, Comprador, Preparó y Autorizó)',
      JSON.stringify(kpis) === JSON.stringify(expK.map(([k, n, l, sub]) => [k, n, `${fc(n)} ${l} ${sub}`])), JSON.stringify(kpis).slice(0, 600));
    check('Dashboard de compradores: sin comprador = total − asignadas', bs.unassigned === o.summary.total - bs.assigned, `${bs.unassigned} · ${o.summary.total} − ${bs.assigned}`);
    const tops = await T('dash-buyer-kpi').evaluateAll(els => els.map(e => { const c = getComputedStyle(e); return [c.borderTopWidth, c.borderTopColor]; }));
    check('Dashboard de compradores: barra superior de color distinta en cada tarjeta', tops.every(([w]) => w === '4px') && new Set(tops.map(([, c]) => c)).size === 6, JSON.stringify(tops));
    const bh = flat(await T('dash-buyers').innerText());
    check('Dashboard de compradores: etiqueta, título, subtítulo, «↻ Actualizar» y las dos fuentes', ['Responsabilidades y segregación de funciones', 'Dashboard de compradores, preparación/revisión y autorización',
      'Separa las responsabilidades de las requisiciones de las funciones propias de las Órdenes de Compra.', '↻ Actualizar', 'Requisiciones / Gestión del Contratista',
      'El comprador/responsable se toma de la validación interna vinculada a cada requisición.', 'Órdenes de Compra', 'Comprador, Preparó/Revisó y Autorizó se leen directamente de cada OC emitida.'].every(x => bh.includes(x))
      && await T('dash-buyers-source').count() === 2, bh.slice(0, 400));
    check('Dashboard de compradores: «↻ Actualizar» en negritas y del tamaño del diseño', await T('dash-buyers-refresh').locator('span').evaluate(e => { const c = getComputedStyle(e); return Number(c.fontWeight) >= 800 && c.fontSize === '14px'; }));
    const reload = page.waitForResponse(r => r.url().includes('/api/v1/analytics/overview'), { timeout: 20000 });
    await T('dash-buyers-refresh').click();
    const again13 = await reload;
    await T('dash-buyer-kpi').first().waitFor({ timeout: 30000 }); await T('dash-services').waitFor({ timeout: 30000 });
    const kpis2 = await T('dash-buyer-kpi').evaluateAll(els => els.map(e => [e.dataset.key, Number(e.dataset.value)]));
    check('«↻ Actualizar» vuelve a consultar la base y muestra las mismas cifras', again13.status() === 200 && JSON.stringify(kpis2) === JSON.stringify(expK.map(([k, n]) => [k, n])), JSON.stringify(kpis2));
    // ---- Compradores responsables de requisiciones: columnas y detalle por comprador (23 dic 2026, imagen del original) ----
    const det = o.buyers.detail, nm = x => x.name || 'Sin comprador asignado';
    const cols = await T('dash-buyer-col').evaluateAll(els => els.map(e => [e.dataset.name, Number(e.dataset.value), Number(e.dataset.active), e.innerText.replace(/\s+/g, ' ').trim()]));
    check('Compradores responsables: una columna por comprador (y sin comprador) con requisiciones y activas de la base', JSON.stringify(cols) === JSON.stringify(det.map(x => [x.name, x.requisitions, x.active, `${fc(x.requisitions)} ${nm(x)} ${fc(x.active)} activa(s)`])), JSON.stringify(cols).slice(0, 500));
    const fills = await T('dash-buyer-col-fill').evaluateAll(els => els.map(e => e.getBoundingClientRect().height / e.parentElement.getBoundingClientRect().height));
    const dmax = Math.max(1, ...det.map(x => x.requisitions));
    check('Compradores responsables: altura de cada columna proporcional a sus requisiciones', fills.length === det.length && fills.every((h, i) => Math.abs(h - Math.max(det[i].requisitions / dmax, 0.03)) < 0.02), JSON.stringify(fills));
    const trs = await T('dash-buyer-row').evaluateAll(els => els.map(e => [...e.cells].map(c => c.innerText.trim())));
    check('Detalle por comprador: comprador, requisiciones, activas, cerradas y RFQ de la base', JSON.stringify(trs) === JSON.stringify(det.map(x => [nm(x), fc(x.requisitions), fc(x.active), fc(x.closed), fc(x.rfqs)])), JSON.stringify(trs).slice(0, 500));
    check('Detalle por comprador: activas + cerradas = requisiciones y suma = total', det.every(x => x.active + x.closed === x.requisitions) && det.reduce((n, x) => n + x.requisitions, 0) === bs.requisitions);
    const dh = flat(await T('dash-buyer-detail').innerText());
    check('Compradores responsables: título, subtítulos, encabezados e insignia de compradores', ['Compradores responsables de requisiciones', 'Asignación proveniente de Gestión del Contratista.', 'Requisiciones por comprador',
      'Carga actual de requisiciones asignadas.', 'Detalle por comprador', 'Requisiciones, activas, cerradas y RFQ relacionadas.', 'COMPRADOR REQUISICIONES ACTIVAS CERRADAS RFQ'].every(x => dh.includes(x))
      && flat(await T('dash-buyer-count').innerText()) === `${fc(bs.buyers)} comprador(es)` && bs.buyers === det.filter(x => x.name).length, dh.slice(0, 300));
    if (SHOTS) { await page.screenshot({ path: `${SHOTS}/main-dash-top.png` }); }

    // ---- Encabezado y filtros retirados (21 dic 2026, pedido del usuario) ----
    const hero = flat(await page.locator('main h1').first().locator('xpath=ancestor::div[contains(@class,"rounded-3xl")][1]').innerText());
    check('encabezado sin «Centro de control inteligente» ni «Fuente: MariaDB · Solo consulta»', hero.includes('Control integral de compras y servicios')
      && !hero.includes('Centro de control inteligente') && !hero.includes('Fuente: MariaDB') && !hero.includes('Alcance:'), hero.slice(0, 200));
    check('encabezado sin el botón «Reportes» (se conservan Nueva solicitud, Cotizaciones y Trazabilidad)', !/\bReportes\b/.test(hero)
      && ['Nueva solicitud', 'Cotizaciones / Service Fee', 'Trazabilidad integral'].every(x => hero.includes(x)), hero.slice(0, 300));
    check('sin la barra de filtros (Cliente, Desde, Hasta, Limpiar)', await page.locator('#dash-client, #dash-from, #dash-to').count() === 0
      && await page.locator('main').getByRole('button', { name: /^Limpiar$/ }).count() === 0 && !body.includes('Desde (fecha de solicitud)'));
    check('los textos vacíos ya no mencionan «este filtro»', !/(para|en) este filtro|requisiciones del filtro/.test(body));
    check('«Actualizar» del abastecimiento sigue consultando la analítica', await (async () => {
      const again = page.waitForResponse(r => r.url().includes('/api/v1/analytics/overview'), { timeout: 15000 }).then(r => r.status(), () => 0);
      await page.locator('main').getByRole('button', { name: /Actualizar/ }).first().click();
      return await again === 200;
    })());
    check('el navegador no consulta el catálogo de clientes del filtro', !dashPaths.some(x => x.startsWith('/api/v1/matrix/clients')), dashPaths.filter(x => x.includes('clients')).join(', '));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    check('teléfono (390 px): sin desplazamiento horizontal de la página', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    // ---- «Abrir →» de Siguientes acciones guiadas abre la requisición elegida (22 dic 2026) ----
    await page.setViewportSize({ width: 1440, height: 1000 });
    const matrixRows = await page.evaluate(async () => (await (await fetch('/api/v1/recovery/matrix', { credentials: 'same-origin' })).json()).items || []);
    const shown = await T('dash-next-open').evaluateAll(els => els.map(e => e.dataset.id));
    const byId = Object.fromEntries(matrixRows.map(r => [r.id, r]));
    check('Siguientes acciones: cada «Abrir →» lleva el id de una requisición en recepción o validación', shown.length > 0 && shown.every(id => byId[id] && [0, 1].includes(byId[id].stage_index)), shown.join(', '));
    const kinds = [shown.find(id => byId[id]?.editable), shown.find(id => byId[id] && !byId[id].editable)].filter(Boolean);
    for (const id of kinds) {
      const r = byId[id];
      await page.locator('nav button').filter({ hasText: 'Inicio y Dashboard' }).first().click();
      await page.locator(`[data-testid="dash-next-open"][data-id="${id}"]`).click();
      await page.locator('.sf-rf1 [role="status"]').filter({ hasText: r.folio }).waitFor({ timeout: 20000 });
      const notice = flat(await page.locator('.sf-rf1 [role="status"]').filter({ hasText: r.folio }).first().innerText());
      if (r.editable) {
        check(`«Abrir →» (editable) abre ${r.folio} en Registro con sus datos`, await page.locator('#reqFolio').inputValue() === r.folio && notice.includes('abierta desde el Dashboard') && notice.includes('Guardar requisición'), notice);
      } else {
        const row = T('req-focus-row');
        check(`«Abrir →» (en consulta) muestra ${r.folio} resaltada en la Matriz`, await row.count() === 1 && flat(await row.innerText()).includes(r.folio) && notice.includes('permanece en consulta'), notice);
      }
    }
    check('se probó «Abrir →» con al menos una requisición', kinds.length >= 1, `${kinds.length} caso(s)`);
    // ---- Control de solicitudes sin requisición (23 dic 2026, imagen del original) ----
    await page.locator('nav button').filter({ hasText: 'Inicio y Dashboard' }).first().click();
    await T('dash-reg-card').first().waitFor({ timeout: 30000 });
    const regDash = await T('dash-reg-card').evaluateAll(els => els.map(e => [e.dataset.key, Number(e.dataset.value), e.innerText.replace(/\s+/g, ' ').trim()]));
    const dayNow = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const provRows = matrixRows.filter(r => r.is_provisional);
    const isDone = r => /^Regularizada/u.test(String(r.regularization_status || ''));
    const regExp = { total: provRows.length, done: provRows.filter(isDone).length, overdue: provRows.filter(r => !isDone(r) && r.regularization_due_date && String(r.regularization_due_date).slice(0, 10) < dayNow).length };
    regExp.pending = regExp.total - regExp.done;
    check('Control sin requisición: Provisionales, Pendientes (incluye vencidas), Vencidas y Regularizadas de la base', JSON.stringify(regDash) === JSON.stringify([['total', regExp.total, 'PROVISIONALES'], ['pending', regExp.pending, 'PENDIENTES'], ['overdue', regExp.overdue, 'VENCIDAS'], ['done', regExp.done, 'REGULARIZADAS']].map(([k, n, l]) => [k, n, `${fc(n)} ${l}`])), JSON.stringify(regDash) + ' ' + JSON.stringify(regExp));
    check('Control sin requisición: ícono 🗒️ y botón «Abrir control →»', flat(await T('dash-reg-control').innerText()).includes('Control de solicitudes sin requisición') && (await T('dash-reg-control').innerText()).includes('🗒️') && flat(await T('dash-reg-open').innerText()) === 'Abrir control →');
    await T('dash-reg-open').click();
    await page.getByTestId('regularization-panel').waitFor({ timeout: 20000 });
    const regMod = await page.locator('[data-testid="regularization-panel"] .sf-reg-kpi .n').allInnerTexts();
    check('«Abrir control →» abre Sin requisición / Regularización con las mismas cifras', JSON.stringify(regMod.map(Number)) === JSON.stringify([regExp.total, regExp.pending, regExp.overdue, regExp.done]), JSON.stringify(regMod));
    await page.locator('nav button').filter({ hasText: 'Solicitud / Requisición' }).first().click().catch(() => {});
    check('ninguna escritura enviada (solo GET)', writes.length === 0, writes.join(', '));
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 300));
  } catch (e) {
    check('ejecución sin excepciones', false, String(e).slice(0, 400));
  } finally {
    await browser.close();
  }
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nInicio y Dashboard · indicadores ampliados (UI): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
