// Inicio y Dashboard · pruebas de los cálculos puros. Ejecutar: node --test tests/frontend/dashboard_model.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { P2P_STAGES, scopeRows, stageDistribution, processStatus, priorityDistribution, clientActivity, nextActions, alerts, recentMoves,
  averageProgress, moneyByCurrency, documentsOf, activeCount, SUPPLIER_ACTIVE_CODES, changeSummary, historyBased, daysBetween, pct, isOverdue, servicesSummary, s2cStages, supplierScore, s2cProgress, S2C_PROGRESS,
  priorityBars, conversionRows, invoiceStatusRows } from '../../src/views/dashboard/model.mjs';

const DAY = '2026-11-10';
const r = o => ({ id: o.id, folio: o.folio || o.id, client_id: o.client_id || 'c1', client: o.client || 'Cliente Uno', stage_index: 0, priority: 'normal',
  request_date: '2026-11-01', need_date: '2026-12-01', progress: 10, updated_at: '2026-11-02 10:00:00', created_at: '2026-11-02 10:00:00', ...o });
const rows = [
  r({ id: 'a', stage_index: 0, need_date: '2026-11-05', priority: 'urgent', progress: 10 }),             // overdue (past need, received)
  r({ id: 'b', stage_index: 4, need_date: '2026-11-09', priority: 'high', progress: 64, client_id: 'c2', client: 'Cliente Dos' }), // overdue at PO
  r({ id: 'c', stage_index: 6, need_date: '2026-10-01', progress: 90 }),                                  // delivered: not overdue
  r({ id: 'd', stage_index: 7, need_date: '2026-10-01', progress: 100, updated_at: '2026-11-09 08:00:00' }), // invoiced/closed
  r({ id: 'e', stage_index: null, need_date: '2026-10-01', progress: null, history_based: true }),          // unknown stage
  r({ id: 'f', stage_index: 1, need_date: DAY, request_date: '2026-10-15' }),                              // due today: not overdue
];

test('8 stages mirror the backend apps-script-eight-stage-matrix', () => {
  assert.equal(P2P_STAGES.length, 8);
  assert.equal(P2P_STAGES[0][0], 'Requisición recibida');
  assert.equal(P2P_STAGES[7][0], 'Factura');
});

test('scope matches analytics filters (client public id + request date; undated excluded with range)', () => {
  assert.equal(scopeRows(rows, { client: 'c2' }).length, 1);
  assert.deepEqual(scopeRows(rows, { from: '2026-11-01' }).map(x => x.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(scopeRows(rows, { to: '2026-10-31' }).map(x => x.id), ['f']);
  assert.equal(scopeRows([r({ id: 'x', request_date: null })], { from: '2026-01-01' }).length, 0);
  assert.equal(scopeRows([r({ id: 'x', request_date: null })], {}).length, 1);
});

test('stage distribution and process status', () => {
  const d = stageDistribution(rows);
  assert.deepEqual(d.counts, [1, 1, 0, 0, 1, 0, 1, 1]);
  assert.equal(d.unknown, 1);
  const s = processStatus(rows, DAY);
  assert.deepEqual(s, { total: 6, open: 4, overdue: 2, onTime: 2, closed: 1, delivered: 2, unknown: 1 });
  assert.equal(isOverdue(rows[5], DAY), false, 'due today is not overdue');
});

test('priority, client activity, next actions', () => {
  assert.deepEqual(priorityDistribution(rows), { urgent: 1, high: 1, normal: 4, other: 0 });
  const act = clientActivity(rows);
  assert.deepEqual(act[0], { id: 'c1', name: 'Cliente Uno', total: 5, open: 3 }); // stage 6 (delivered, not invoiced) is still open
  const na = nextActions(rows, DAY);
  assert.equal(na.total, 2);
  assert.equal(na.items[0].id, 'a', 'overdue first');
});

test('alerts: overdue need dates and overdue provisional regularizations', () => {
  const extra = r({ id: 'p', stage_index: 1, is_provisional: true, regularization_status: 'Pendiente de requisición formal', regularization_due_date: '2026-11-01' });
  const done = r({ id: 'q', stage_index: 1, is_provisional: true, regularization_status: 'Regularizada · Requisición formal', regularization_due_date: '2026-11-01' });
  const a = alerts([...rows, extra, done], DAY);
  assert.equal(a.total, 3);
  assert.deepEqual(a.items.map(x => [x.kind, x.days]), [['regularization', 9], ['need', 5], ['need', 1]]);
});

test('recent moves, progress, history-based', () => {
  const mv = recentMoves(rows, 2);
  assert.equal(mv[0].id, 'd');
  assert.equal(mv[0].created, false);
  assert.equal(averageProgress(rows), 55); // (10+64+90+100+10)/5 = 54.8
  assert.equal(averageProgress([]), null);
  assert.equal(historyBased(rows).total, 1);
});

test('money per currency, documents, active catalogs, changes', () => {
  const fin = { requisition_budgets: [{ currency_code: 'USD', amount: '10.50', documents: 2 }, { currency_code: 'MXN', amount: '100', documents: 1 }],
    customer_quotes: [{ currency_code: 'MXN', amount: '80', documents: 3 }], purchase_orders: [] };
  const mm = moneyByCurrency(fin);
  assert.deepEqual(mm.currencies, ['MXN', 'USD']);
  assert.deepEqual(mm.byCurrency.MXN, { budgets: { amount: 100, documents: 1 }, quotes: { amount: 80, documents: 3 }, po: null, invoices: null, fee: null, services: null });
  assert.equal(documentsOf(fin, 'customer_quotes'), 3);
  assert.equal(activeCount({ statuses: [{ code: 'active', count: 8 }, { code: 'inactive', count: 3 }] }), 8);
  assert.equal(activeCount(null), null);
  // Proveedores: «Autorizado» cuenta como activo (más el «active» de registros anteriores); En evaluación, Suspendido e Inactivo no.
  const sup = { statuses: [{ code: 'authorized', count: 36 }, { code: 'active', count: 1 }, { code: 'under_evaluation', count: 10 }, { code: 'suspended', count: 15 }, { code: 'inactive', count: 2 }] };
  assert.equal(activeCount(sup, SUPPLIER_ACTIVE_CODES), 37);
  assert.equal(activeCount({ statuses: [{ code: 'under_evaluation', count: 4 }] }, SUPPLIER_ACTIVE_CODES), 0);
  assert.equal(activeCount(sup), 1);
  const cs = changeSummary({ items: [{ status_code: 'pending_review' }, { status_code: 'applied' }], truncated: false }, { items: [{}], truncated: true });
  assert.deepEqual(cs, { own: 2, ownTruncated: false, byStatus: { pending_review: 1, applied: 1 }, toReview: 1, toReviewTruncated: true });
  assert.equal(changeSummary(null, null), null);
});

test('helpers', () => {
  assert.equal(daysBetween('2026-11-05', DAY), 5);
  assert.equal(pct(1, 3), 33);
  assert.equal(pct(5, 0), 0);
});

test('indicadores ampliados: facturas y Service Fee por moneda, servicios, Service-to-Cash y proveedores', () => {
  const mm = moneyByCurrency({ customer_quotes: [{ currency_code: 'MXN', amount: '80', documents: 3 }] }, {
    invoices: [{ currency_code: 'MXN', amount: '5000.000000', documents: 1 }, { currency_code: 'EUR', amount: '10', documents: 1 }],
    service_fee: [{ currency_code: 'MXN', versions: 3, with_fee: 2, fee_amount: 350.5 }, { currency_code: 'USD', versions: 1, with_fee: 0, fee_amount: 0 }] });
  assert.deepEqual(mm.currencies, ['MXN', 'EUR'], 'una moneda sin Service Fee ni otros importes no se agrega');
  assert.deepEqual([mm.byCurrency.MXN.invoices, mm.byCurrency.MXN.fee, mm.byCurrency.EUR.invoices.amount], [{ amount: 5000, documents: 1 }, { amount: 350.5, documents: 2 }, 10]);
  const sv = servicesSummary({ total: 4, open: 2, executed: 1, invoiced: 1, cancelled: 1, authorized: 3, with_evidence: 2,
    money: [{ currency_code: 'USD', services: 1, price: 100, cost: 10 }, { currency_code: 'MXN', services: 3, price: 12430, cost: 3500 }] });
  assert.deepEqual([sv.total, sv.open, sv.authorized, sv.currency, sv.price, sv.cost, sv.margin, sv.marginPct, sv.otherCurrencies], [4, 2, 3, 'MXN', 12430, 3500, 8930, 71.8, ['USD']]);
  assert.equal(servicesSummary(null), null);
  assert.equal(servicesSummary({ total: 0, money: [] }).currency, '');
  assert.deepEqual(s2cStages({ stage_names: ['Requisición', 'Autorización'], stages: [2, '1'] }), [{ name: 'Requisición', n: 2 }, { name: 'Autorización', n: 1 }]);
  assert.deepEqual(s2cStages(null), []);
  assert.equal(supplierScore({ rfqs: 3, quotes: '2', awards: 1 }), 10); // RFQ + 2 × ofertas + 3 × adjudicaciones (22 dic 2026)
});

test('avance Service-to-Cash con la escala de 8 etapas de Procure-to-Pay', () => {
  // Regla del original (22 dic 2026): etapa / 7; 2 servicios en Autorización y 1 en Factura = 43 % (imagen del original).
  assert.deepEqual(S2C_PROGRESS.map(x => Math.round(x * 100) / 100), [0, 14.29, 28.57, 42.86, 57.14, 71.43, 85.71, 100]);
  assert.equal(s2cProgress({ stages: [0, 2, 0, 0, 0, 0, 0, 1] }), 43, '(2 × 14.29 + 100) / 3');
  assert.equal(s2cProgress({ stages: [1, 0, 0, 0, 0, 1, 0, 1] }), 57, '(0 + 71.43 + 100) / 3');
  assert.equal(s2cProgress({ stages: [0, 0, 0, 0, 0, 0, 0, 4] }), 100);
  assert.equal(s2cProgress({ stages: [0, 0, 0, 0, 0, 0, 0, 0] }), null);
  assert.equal(s2cProgress(null), null);
});

test('mapa del abastecimiento: 6 barras, ancho relativo al mayor y resumen (22 dic 2026)', async () => {
  const { sourcingMap, SOURCING_BARS } = await import('../../src/views/dashboard/model.mjs');
  assert.equal(sourcingMap(null), null);
  assert.deepEqual(SOURCING_BARS.map(b => b[1]), ['Partidas controladas', 'Lotes activos', 'Partidas con RFQ', 'Ruta directa', 'RFQ pendientes', 'Proveedores']);
  const m = sourcingMap({ controlled_items: 11, active_lots: 8, items_with_rfq: 11, direct_items: 0, pending_rfqs: 19, assigned_suppliers: 8, rfq_lines: 11, lots_without_supplier: 0 });
  assert.deepEqual(m.bars.map(b => [b.n, b.pct]), [[11, 57.9], [8, 42.1], [11, 57.9], [0, 0], [19, 100], [8, 42.1]], 'ejemplo de la imagen: la mayor (RFQ pendientes) llena la barra');
  assert.deepEqual([m.controlled, m.lots, m.rfqLines, m.direct, m.withoutSupplier, m.complete], [11, 8, 11, 0, 0, true]);
  const en = sourcingMap({ controlled_items: 1 }, true);
  assert.equal(en.bars[0].label, 'Controlled lines');
  assert.equal(en.complete, false, 'sin las cifras nuevas (servidor anterior) no se muestra el resumen');
  assert.deepEqual(en.bars.map(b => b.known), [true, false, false, false, false, false]);
  const zero = sourcingMap({ controlled_items: 0, active_lots: 0, items_with_rfq: 0, direct_items: 0, pending_rfqs: 0, assigned_suppliers: 0, rfq_lines: 0, lots_without_supplier: 0 });
  assert.equal(zero.max, 0); assert.ok(zero.bars.every(b => b.pct === 0));
  assert.deepEqual(sourcingMap({ controlled_items: -3, active_lots: '4', items_with_rfq: 'x' }).bars.slice(0, 3).map(b => b.n), [0, 4, 0], 'valores inválidos o negativos cuentan como 0');
});

test('distribución Procure-to-Pay de 15 etapas y estado (22 dic 2026)', async () => {
  const { P2P_FLOW_BARS, p2pFlowBars, p2pStatus } = await import('../../src/views/dashboard/model.mjs');
  assert.equal(P2P_FLOW_BARS.length, 15);
  const p2p = { total: 20, on_time: 9, overdue: 6, closed: 3, unmapped: 2, stage_count: 15,
    stage_names: Array.from({ length: 15 }, (_, i) => `Etapa ${i + 1}`), stages: [9, 0, 2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 4] };
  const bars = p2pFlowBars(p2p);
  assert.equal(bars.length, 15);
  assert.deepEqual(bars.map(b => b.n), p2p.stages);
  assert.equal(bars[0].height, 100);                 // la mayor llena la barra
  assert.equal(bars[1].height, 3);                   // etapa en cero: barra mínima
  assert.ok(bars[6].height >= 10 && bars[6].height < bars[2].height && bars[2].height < bars[14].height, JSON.stringify(bars.map(b => b.height)));
  assert.equal(bars[2].label.replace(/\u00AD/g, ''), 'Estrategia');  // la etapa 3 es «Estrategia y lotificación por partida»
  assert.equal(bars[14].name, 'Etapa 15');
  assert.equal(p2pFlowBars(p2p, true)[11].label, 'PO');
  assert.ok(p2pFlowBars(null).every(b => b.n === null && !b.known));
  const st = p2pStatus(p2p);
  assert.equal(st.total, 20); assert.equal(st.openStages, 14);
  assert.deepEqual(st.parts.map(x => [x.key, x.n]), [['on_time', 9], ['overdue', 6], ['closed', 3], ['unmapped', 2]]);
  assert.equal(Math.round(st.parts.reduce((a, x) => a + x.p, 0)), 100);
  assert.equal(st.parts[2].off, 75);                 // 45 % + 30 % antes de factura/cierre
  assert.deepEqual(p2pStatus(null).parts.map(x => x.p), [0, 0, 0, 0]);
});

test('embudo comercial, servicios en el valor económico y ranking top 5 (22 dic 2026)', async () => {
  const { FUNNEL_ROWS, funnelRows, supplierRanking, moneyByCurrency: mbc } = await import('../../src/views/dashboard/model.mjs');
  assert.deepEqual(FUNNEL_ROWS.map(r => r[1]), ['RFQ emitidas', 'Ofertas recibidas', 'Cotizaciones al cliente', 'Aprobadas', 'Service Fee aplicable', 'OC proveedor', 'Servicios facturados', 'Facturas']);
  const f = funnelRows({ rfqs: 56, supplier_quotes: '38', customer_quotes: 35, approved: 13, service_fee: 0, purchase_orders: 13, services_invoiced: 1, invoices: 1 });
  assert.equal(f.max, 56);
  assert.deepEqual(f.rows.map(r => r.n), [56, 38, 35, 13, 0, 13, 1, 1]);
  assert.equal(funnelRows(null).max, 0);
  assert.ok(funnelRows(null).rows.every(r => r.n === null));
  assert.equal(funnelRows({}, true).rows[5].label, 'Supplier PO');
  const mm = mbc({ customer_quotes: [{ currency_code: 'MXN', amount: '100', documents: 2 }] }, { services: [{ currency_code: 'MXN', amount: 12430, documents: 3 }, { currency_code: 'USD', amount: '50', documents: 1 }] });
  assert.deepEqual(mm.currencies, ['MXN', 'USD']);
  assert.deepEqual(mm.byCurrency.MXN.services, { amount: 12430, documents: 3 });
  assert.equal(mm.byCurrency.USD.quotes, null);
  const list = [{ name: 'A', rfqs: 6, quotes: 7, awards: 6, score: 38 }, { name: 'B', rfqs: 12, quotes: 5, awards: 4 }, { name: 'C', rfqs: 1, quotes: 0, awards: 0 },
    { name: 'D', rfqs: 1, quotes: 0, awards: 0 }, { name: 'E', rfqs: 1, quotes: 0, awards: 0 }, { name: 'F', rfqs: 1, quotes: 0, awards: 0 }];
  const r = supplierRanking(list);
  assert.equal(r.length, 5);
  assert.deepEqual(r.map(x => [x.rank, x.score]), [[1, 38], [2, 34], [3, 1], [4, 1], [5, 1]]);
  assert.deepEqual(supplierRanking(null), []);
});

test('Analítica ampliada: cuadros Service-to-Cash y servicios por tipo (22 dic 2026)', async () => {
  const { s2cBoxes, serviceTypes } = await import('../../src/views/dashboard/model.mjs');
  const sv = { stage_names: ['Requisición / solicitud del servicio', 'Autorización comercial del cliente'], stages: [0, '2', 0, 0, 0, 0, 0, 1],
    types: 7, by_type: [{ name: 'Transporte', services: 3 }, { name: null, services: '2' }, { name: 'A', services: 1 }, { name: 'B', services: 1 }, { name: 'C', services: 1 }, { name: 'D', services: 1 }] };
  const b = s2cBoxes(sv);
  assert.equal(b.length, 8);
  assert.deepEqual(b.map(x => x.n), [0, 2, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual([b[0].short, b[1].name, b[7].short, b[7].name], ['Solicitud', 'Autorización comercial del cliente', 'Factura', 'Factura']);
  assert.deepEqual(s2cBoxes(null), []);
  const ty = serviceTypes(sv);
  assert.deepEqual(ty.rows.map(x => [x.label, x.n]), [['Transporte', 3], ['Sin tipo', 2], ['A', 1], ['B', 1], ['C', 1]]);
  assert.equal(ty.max, 3);
  assert.equal(ty.more, 2);
  assert.deepEqual(serviceTypes(null), { rows: [], max: 0, more: 0 });
});

test('prioridad, conversión documental y estatus de facturación (23 dic 2026)', () => {
  // Prioridad: solo las que tienen requisiciones, en orden Crítica · Alta · Normal · Otra (como el original: Alta y Normal).
  assert.deepEqual(priorityBars({ urgent: 0, high: 3, normal: 344, other: 0 }).map(x => [x.key, x.label, x.n]), [['high', 'Alta', 3], ['normal', 'Normal', 344]]);
  assert.deepEqual(priorityBars({ urgent: 1, high: 0, normal: 0, other: 2 }, true).map(x => x.label), ['Critical', 'Other']);
  assert.deepEqual(priorityBars(null), []);
  // Conversión: validaciones internas + documentos del embudo, en el orden de la imagen.
  const c = conversionRows({ internal_validations: 34, funnel: { rfqs: 56, supplier_quotes: 38, customer_quotes: 35, purchase_orders: 13, invoices: 1, approved: 9 } });
  assert.deepEqual(c.rows.map(x => [x.key, x.label, x.n]), [['internal_validations', 'Validaciones internas', 34], ['rfqs', 'RFQ emitidas', 56], ['supplier_quotes', 'Ofertas de proveedor', 38],
    ['customer_quotes', 'Cotizaciones al cliente', 35], ['purchase_orders', 'Órdenes de compra', 13], ['invoices', 'Facturas', 1]]);
  assert.equal(c.max, 56);
  assert.deepEqual(conversionRows({}).rows.map(x => x.n), [null, null, null, null, null, null]);
  // Estatus de facturación: etiquetas del módulo Factura; estatus desconocidos con su texto; sin ceros.
  const s = invoiceStatusRows({ statuses: [{ code: 'registered', invoices: 53 }, { code: 'paid', invoices: 8 }, { code: 'other', label: 'En revisión', invoices: 2 }, { code: 'cancelled', invoices: 0 }] });
  assert.deepEqual(s.rows.map(x => [x.key, x.label, x.n]), [['registered', 'Registrada', 53], ['paid', 'Pagada', 8], ['other:En revisión', 'En revisión', 2]]);
  assert.equal(s.total, 63); assert.equal(s.max, 53);
  assert.equal(invoiceStatusRows({ statuses: [{ code: 'pending_payment', invoices: 1 }] }, true).rows[0].label, 'Pending payment');
  assert.deepEqual(invoiceStatusRows(null).rows, []);
});
