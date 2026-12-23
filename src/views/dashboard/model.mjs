// Inicio y Dashboard · cálculos puros sobre datos REALES de la API (sin datos de demostración).
// Fuentes: /api/v1/analytics/* (resumen por filtro) y /api/v1/recovery/matrix (filas con la etapa
// calculada por el servidor con la política 'apps-script-eight-stage-matrix').

export const P2P_STAGES = [
  ['Requisición recibida', 'Requisition received', 'bg-blue-600'],
  ['Validación interna', 'Internal validation', 'bg-teal-600'],
  ['Solicitud de cotización', 'Quotation request', 'bg-purple-600'],
  ['Comparativo y autorización', 'Comparison & approval', 'bg-pink-600'],
  ['Orden de compra', 'Purchase order', 'bg-amber-600'],
  ['Recepción', 'Receipt', 'bg-teal-500'],
  ['Entrega y aceptación', 'Delivery & acceptance', 'bg-emerald-600'],
  ['Factura', 'Invoice', 'bg-rose-600'],
];
/** «Distribución Procure-to-Pay · 15 etapas» (22 dic 2026, imagen del original): etiqueta corta y color de cada una de las 15
 *  etapas del Flujo del Proceso (los nombres completos y los conteos llegan del servidor en analytics → p2p). Las etiquetas
 *  llevan guion suave (\u00AD): en pantallas angostas se parten en dos renglones en vez de encimarse. */
export const P2P_FLOW_BARS = [
  ['Soli\u00ADcitud', 'Request', 'from-blue-500 to-blue-700'],
  ['Valida\u00ADción', 'Valida\u00ADtion', 'from-cyan-600 to-cyan-800'],
  ['Estra\u00ADtegia', 'Stra\u00ADtegy', 'from-indigo-500 to-indigo-700'],
  ['RFQ', 'RFQ', 'from-violet-500 to-purple-700'],
  ['Ofer\u00ADtas', 'Offers', 'from-blue-500 to-indigo-700'],
  ['Compa\u00ADrativo', 'Compa\u00ADrison', 'from-pink-500 to-rose-700'],
  ['Cotiza\u00ADción', 'Quote', 'from-fuchsia-500 to-purple-700'],
  ['Revi\u00ADsión', 'Review', 'from-violet-500 to-violet-700'],
  ['Autori\u00ADzación', 'Appro\u00ADval', 'from-purple-600 to-violet-800'],
  ['Envío', 'Sending', 'from-emerald-600 to-emerald-800'],
  ['Deci\u00ADsión', 'Deci\u00ADsion', 'from-emerald-500 to-emerald-700'],
  ['OC', 'PO', 'from-orange-500 to-orange-700'],
  ['Recep\u00ADción', 'Receipt', 'from-teal-500 to-teal-700'],
  ['Entre\u00ADga', 'Deli\u00ADvery', 'from-slate-600 to-slate-800'],
  ['Factu\u00ADra', 'Invoice', 'from-rose-600 to-rose-800'],
];

/** Barras de la distribución P2P: altura con escala de raíz cuadrada (como el original, para que las etapas pequeñas se lean
 *  junto a una muy grande; el número exacto va sobre cada barra); mínimo 10 % si hay procesos y 3 % si la etapa está en cero. */
export function p2pFlowBars(p2p, en = false) {
  const counts = Array.isArray(p2p?.stages) ? p2p.stages.map(n => Number(n) || 0) : [];
  const max = Math.max(0, ...counts);
  return P2P_FLOW_BARS.map(([es, eng, color], i) => {
    const n = counts[i] ?? null;
    return { i, label: en ? eng : es, name: p2p?.stage_names?.[i] || es.replace(/\u00AD/g, ''), color, n, known: n !== null,
      height: n ? Math.max(10, Math.round(Math.sqrt(n / max) * 100)) : 3 };
  });
}

/** «Estado Procure-to-Pay»: segmentos de la dona (en tiempo, vencidos, factura/cierre y, si hay, sin etapa) sobre el total. */
export function p2pStatus(p2p) {
  const total = Number(p2p?.total) || 0;
  const parts = [['on_time', p2p?.on_time], ['overdue', p2p?.overdue], ['closed', p2p?.closed], ['unmapped', p2p?.unmapped]]
    .map(([key, n]) => ({ key, n: Number(n) || 0 }));
  let off = 0;
  for (const x of parts) { x.p = total ? x.n * 100 / total : 0; x.off = off; off += x.p; }
  return { total, parts, openStages: Math.max(0, (Number(p2p?.stage_count) || 15) - 1) };
}

export const DELIVERED_STAGE = 6; // 'Entrega y aceptación'
export const INVOICE_STAGE = 7;   // 'Factura'

export function localToday(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function daysBetween(fromYmd, toYmd) {
  const p = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(toYmd) - p(fromYmd)) / 86400000);
}
export const pct = (part, total) => (total > 0 ? Math.round((Number(part) || 0) * 100 / total) : 0);

/** Same scope as the analytics API: client public id and request_date range (undated rows excluded when a range is set). */
export function scopeRows(rows = [], { client = 'all', from = '', to = '' } = {}) {
  return rows.filter(r => (client === 'all' || !client || r.client_id === client)
    && (!from || (r.request_date && r.request_date >= from))
    && (!to || (r.request_date && r.request_date <= to)));
}

const stageOf = r => (r.stage_index === null || r.stage_index === undefined ? null : Number(r.stage_index));
export const isOverdue = (r, day) => { const s = stageOf(r); return s !== null && s < DELIVERED_STAGE && !!r.need_date && String(r.need_date).slice(0, 10) < day; };

export function stageDistribution(rows = []) {
  const counts = P2P_STAGES.map(() => 0);
  let unknown = 0;
  for (const r of rows) { const s = stageOf(r); if (s === null || s < 0 || s > 7) unknown++; else counts[s]++; }
  return { counts, unknown, total: rows.length };
}

export function processStatus(rows = [], day = localToday()) {
  let open = 0, overdue = 0, closed = 0, delivered = 0, unknown = 0;
  for (const r of rows) {
    const s = stageOf(r);
    if (s === null) { unknown++; continue; }
    if (s === INVOICE_STAGE) closed++; else open++;
    if (s >= DELIVERED_STAGE) delivered++;
    if (isOverdue(r, day)) overdue++;
  }
  return { total: rows.length, open, overdue, onTime: open - overdue, closed, delivered, unknown };
}

export function priorityDistribution(rows = []) {
  const out = { urgent: 0, high: 0, normal: 0, other: 0 };
  for (const r of rows) { const p = r.priority || 'normal'; if (p in out) out[p]++; else out.other++; }
  return out;
}

export function clientActivity(rows = [], limit = 5) {
  const map = new Map();
  for (const r of rows) {
    const k = r.client_id || r.client;
    const e = map.get(k) || { id: k, name: r.client || '—', total: 0, open: 0 };
    e.total++; const s = stageOf(r); if (s !== null && s < INVOICE_STAGE) e.open++;
    map.set(k, e);
  }
  return [...map.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'es')).slice(0, limit);
}

/** Requisitions still at 'received' or 'internal validation': the next operational step is pending. */
export function nextActions(rows = [], day = localToday(), limit = 6) {
  const list = rows.filter(r => [0, 1].includes(stageOf(r)));
  list.sort((a, b) => Number(isOverdue(b, day)) - Number(isOverdue(a, day)) || String(a.need_date || '9999').localeCompare(String(b.need_date || '9999')));
  return { total: list.length, items: list.slice(0, limit) };
}

export function alerts(rows = [], day = localToday(), limit = 40) {
  const out = [];
  for (const r of rows) {
    if (isOverdue(r, day)) out.push({ id: `n-${r.id}`, type: 'danger', kind: 'need', folio: r.folio, client: r.client, days: daysBetween(String(r.need_date).slice(0, 10), day) });
    if (r.is_provisional && !/^Regularizada/u.test(String(r.regularization_status || '')) && r.regularization_due_date && String(r.regularization_due_date).slice(0, 10) < day)
      out.push({ id: `r-${r.id}`, type: 'warning', kind: 'regularization', folio: r.folio, client: r.client, days: daysBetween(String(r.regularization_due_date).slice(0, 10), day) });
  }
  out.sort((a, b) => b.days - a.days || String(a.folio).localeCompare(String(b.folio)));
  return { total: out.length, items: out.slice(0, limit) };
}

export function recentMoves(rows = [], limit = 7) {
  return [...rows].filter(r => r.updated_at || r.created_at)
    .sort((a, b) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at)))
    .slice(0, limit)
    .map(r => ({ id: r.id, at: r.updated_at || r.created_at, created: !r.updated_at || r.updated_at === r.created_at, folio: r.folio, client: r.client, stage: stageOf(r) }));
}

export function averageProgress(rows = []) {
  const v = rows.map(r => r.progress).filter(x => x !== null && x !== undefined && Number.isFinite(Number(x))).map(Number);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

/** analytics.financial (+ facturas y Service Fee de los indicadores ampliados) → por moneda { budgets, quotes, po, invoices, fee }. */
export function moneyByCurrency(financial = {}, extra = {}) {
  const out = {};
  const blank = () => ({ budgets: null, quotes: null, po: null, invoices: null, fee: null, services: null });
  for (const [key, field] of [['requisition_budgets', 'budgets'], ['customer_quotes', 'quotes'], ['purchase_orders', 'po']]) {
    for (const x of financial?.[key] || []) {
      const c = x.currency_code || '—';
      out[c] = out[c] || blank();
      out[c][field] = { amount: Number(x.amount) || 0, documents: Number(x.documents) || 0 };
    }
  }
  for (const x of extra?.invoices || []) {
    const c = x.currency_code || '—';
    out[c] = out[c] || blank();
    out[c].invoices = { amount: Number(x.amount) || 0, documents: Number(x.documents) || 0 };
  }
  for (const x of extra?.service_fee || []) {
    if (!(Number(x.with_fee) > 0)) continue;
    const c = x.currency_code || '—';
    out[c] = out[c] || blank();
    out[c].fee = { amount: Number(x.fee_amount) || 0, documents: Number(x.with_fee) || 0 };
  }
  // Servicios Operativos no cancelados con moneda comercial (analytics → services.value; 22 dic 2026).
  for (const x of extra?.services || []) {
    const c = x.currency_code || '—';
    out[c] = out[c] || blank();
    out[c].services = { amount: Number(x.amount) || 0, documents: Number(x.documents) || 0 };
  }
  const currencies = Object.keys(out).sort((a, b) => (a === 'MXN' ? -1 : b === 'MXN' ? 1 : a.localeCompare(b)));
  return { currencies, byCurrency: out };
}
export const documentsOf = (financial, key) => (financial?.[key] || []).reduce((n, x) => n + (Number(x.documents) || 0), 0);

/** Suma los estatus vigentes del resumen del catálogo. Clientes: «active». Proveedores: «authorized» (Autorizado) y el «active»
 *  de registros anteriores (23 dic 2026: la tarjeta «Proveedores activos» marcaba 0 porque la ficha solo ofrece «Autorizado»). */
export const SUPPLIER_ACTIVE_CODES = Object.freeze(['authorized', 'active']);
export function activeCount(summary, codes = ['active']) {
  if (!summary) return null;
  return (summary.statuses || []).filter(x => codes.includes(x.code)).reduce((n, x) => n + (Number(x.count) || 0), 0);
}

export function changeSummary(list, queue) {
  if (!list && !queue) return null;
  const by = {};
  for (const c of list?.items || []) by[c.status_code] = (by[c.status_code] || 0) + 1;
  return { own: list?.items?.length ?? null, ownTruncated: !!list?.truncated, byStatus: by,
    toReview: queue?.items?.length ?? null, toReviewTruncated: !!queue?.truncated };
}

export function historyBased(rows = [], limit = 8) {
  const list = rows.filter(r => r.history_based);
  return { total: list.length, items: list.slice(0, limit) };
}

/* ---------- Indicadores ampliados de analytics/overview (23 nov 2026) ---------- */

/** Servicios Operativos: portafolio y moneda principal (la de más servicios; MXN en empate). */
export function servicesSummary(sv) {
  if (!sv) return null;
  const money = [...(sv.money || [])].sort((a, b) => (Number(b.services) || 0) - (Number(a.services) || 0) || (a.currency_code === 'MXN' ? -1 : b.currency_code === 'MXN' ? 1 : 0));
  const main = money[0] || null;
  const price = Number(main?.price) || 0; const cost = Number(main?.cost) || 0;
  return { total: Number(sv.total) || 0, open: Number(sv.open) || 0, executed: Number(sv.executed) || 0, invoiced: Number(sv.invoiced) || 0, cancelled: Number(sv.cancelled) || 0, authorized: Number(sv.authorized) || 0,
    withEvidence: Number(sv.with_evidence) || 0, currency: main?.currency_code || '', price, cost, margin: price - cost, marginPct: price > 0 ? Math.round(((price - cost) / price) * 1000) / 10 : 0, otherCurrencies: money.slice(1).map(x => x.currency_code || '—') };
}

/** Service-to-Cash · 8 etapas: [{ name, n }] en el orden del Flujo del Proceso. */
export const s2cStages = sv => (sv?.stage_names || []).map((name, i) => ({ name, n: Number(sv.stages?.[i]) || 0 }));

/** Proveedores con mayor actividad: máximo para escalar barras (RFQ + ofertas + adjudicadas). */
/** Puntaje de actividad del proveedor (ranking «Proveedores con mayor actividad», 22 dic 2026, igual que el original):
 *  RFQ + 2 × ofertas + 3 × adjudicaciones. El servidor ya ordena por este puntaje (supplier_activity.suppliers[].score). */
export const supplierScore = x => (Number(x.rfqs) || 0) + 2 * (Number(x.quotes) || 0) + 3 * (Number(x.awards) || 0);

/** «Embudo comercial» (22 dic 2026): documentos generados durante el abastecimiento (analytics → funnel). */
export const FUNNEL_ROWS = [
  ['rfqs', 'RFQ emitidas', 'Issued RFQs', 'Solicitudes de cotización a proveedores (sin borradores).', 'Quotation requests to suppliers (drafts excluded).'],
  ['supplier_quotes', 'Ofertas recibidas', 'Offers received', 'Ofertas registradas de los proveedores.', 'Recorded supplier offers.'],
  ['customer_quotes', 'Cotizaciones al cliente', 'Client quotes', 'Cotizaciones al cliente (su versión más reciente).', 'Client quotes (latest version).'],
  ['approved', 'Aprobadas', 'Approved', 'Cotizaciones al cliente aprobadas por el cliente.', 'Client quotes approved by the client.'],
  ['service_fee', 'Service Fee aplicable', 'Applicable Service Fee', 'Cotizaciones al cliente con Service Fee.', 'Client quotes with a Service Fee.'],
  ['purchase_orders', 'OC proveedor', 'Supplier PO', 'Órdenes de compra a proveedores (su versión más reciente).', 'Supplier purchase orders (latest version).'],
  ['services_invoiced', 'Servicios facturados', 'Invoiced services', 'Servicios Operativos con factura registrada.', 'Operational services with a recorded invoice.'],
  ['invoices', 'Facturas', 'Invoices', 'Facturas registradas, sin canceladas ni eliminadas.', 'Recorded invoices, excluding cancelled or deleted ones.'],
];
export function funnelRows(funnel, en = false) {
  const rows = FUNNEL_ROWS.map(([key, es, eng, hes, hen]) => {
    const raw = funnel?.[key];
    return { key, label: en ? eng : es, help: en ? hen : hes, n: raw === null || raw === undefined ? null : Number(raw) || 0 };
  });
  return { rows, max: Math.max(0, ...rows.map(r => r.n || 0)) };
}

/** Ranking «Proveedores con mayor actividad»: top 5 por puntaje (el orden lo da el servidor). */
export function supplierRanking(list = [], limit = 5) {
  return (list || []).slice(0, limit).map((x, i) => ({ ...x, rank: i + 1, score: x.score ?? supplierScore(x) }));
}

/** Avance ponderado Service-to-Cash (regla del sistema original, 22 dic 2026): cada servicio vale su etapa / 7
 *  (1. Solicitud = 0 %, 8. Factura = 100 %) y se promedia; con 2 servicios en «Autorización» y 1 en «Factura» da 43 %, como las
 *  tarjetas «Service-to-Cash» y «Service-to-Cash · 8 etapas» del original. null sin servicios en etapa (cancelados fuera). */
export const S2C_PROGRESS = [0, 1, 2, 3, 4, 5, 6, 7].map(i => (i * 100) / 7);
export function s2cProgress(sv) {
  const counts = (sv?.stages || []).map(n => Number(n) || 0);
  const total = counts.reduce((a, b) => a + b, 0);
  return total ? Math.round(counts.reduce((a, n, i) => a + n * (S2C_PROGRESS[i] || 0), 0) / total) : null;
}

// «Mapa del abastecimiento» (22 dic 2026): barras con las cifras reales de analytics/overview → sourcing.
// Partidas controladas, lotes activos y ruta directa vienen del último plan de cada requisición (reglas de «Estrategia y
// lotificación»); Partidas con RFQ, RFQ pendientes y Proveedores son las mismas cifras de las tarjetas de arriba.
export const SOURCING_BARS = [
  ['controlled_items', 'Partidas controladas', 'Controlled lines', 'Partidas vigentes del último plan de abastecimiento (en un lote o por precio histórico).', 'Active lines in the latest sourcing plan (in a lot or by historical price).'],
  ['active_lots', 'Lotes activos', 'Active lots', 'Lotes del último plan de cada requisición.', 'Lots in the latest plan of each requisition.'],
  ['items_with_rfq', 'Partidas con RFQ', 'Items with RFQ', 'Partidas incluidas en RFQ (igual que la tarjeta).', 'Lines included in RFQs (same as the card).'],
  ['direct_items', 'Ruta directa', 'Direct route', 'Partidas del último plan con «Precio histórico auto»: no requieren RFQ.', 'Lines in the latest plan with "Automatic historical price": no RFQ needed.'],
  ['pending_rfqs', 'RFQ pendientes', 'Pending RFQs', 'RFQ sin oferta registrada ni cancelación (igual que la tarjeta).', 'RFQs without a recorded offer or cancellation (same as the card).'],
  ['assigned_suppliers', 'Proveedores', 'Suppliers', 'Proveedores seleccionados en los lotes del último plan (igual que la tarjeta).', 'Suppliers selected in the lots of the latest plan (same as the card).'],
];
const count = x => { const n = Number(x); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
/** Bars and summary of the procurement map; null while analytics has not loaded. Bar width = value / largest value. */
export function sourcingMap(src, en = false) {
  if (!src || typeof src !== 'object') return null;
  const bars = SOURCING_BARS.map(([key, es, eng, help, helpEn]) => ({ key, label: en ? eng : es, help: en ? helpEn : help, n: count(src[key]), known: src[key] !== undefined && src[key] !== null }));
  const max = Math.max(0, ...bars.map(b => b.n));
  for (const b of bars) b.pct = max ? Math.round(b.n * 1000 / max) / 10 : 0;
  return {
    bars, max,
    controlled: count(src.controlled_items), lots: count(src.active_lots), rfqLines: count(src.rfq_lines), direct: count(src.direct_items),
    withoutSupplier: count(src.lots_without_supplier),
    complete: ['controlled_items', 'active_lots', 'rfq_lines', 'direct_items', 'lots_without_supplier'].every(k => src[k] !== undefined && src[k] !== null),
  };
}

// «Analítica ampliada» (22 dic 2026, imagen del original): cuadros de «Service-to-Cash · 8 etapas» y servicios por tipo.
/** Rótulo corto y color de cada etapa Service-to-Cash (nombre completo en services.stage_names). */
export const S2C_BOXES = [
  ['Solicitud', 'Request', 'text-blue-600'], ['Autorización', 'Authorization', 'text-purple-600'], ['Programación', 'Scheduling', 'text-cyan-700'],
  ['OC proveedor', 'Supplier PO', 'text-orange-500'], ['Ejecución', 'Execution', 'text-teal-500'], ['Evidencia', 'Evidence', 'text-green-600'],
  ['Validación', 'Validation', 'text-violet-600'], ['Factura', 'Invoice', 'text-rose-600'],
];
export function s2cBoxes(sv, en = false) {
  if (!sv) return [];
  return S2C_BOXES.map(([es, eng, color], i) => ({ index: i, short: en ? eng : es, name: sv.stage_names?.[i] || (en ? eng : es), n: Number(sv.stages?.[i]) || 0, color }));
}
/** Servicios por tipo (services.by_type, ya ordenado por el servidor): top `limit`; `more` = tipos que no se muestran. */
export function serviceTypes(sv, limit = 5, en = false) {
  const list = (sv?.by_type || []).slice(0, limit).map(x => ({ name: x.name, label: x.name || (en ? 'No type' : 'Sin tipo'), n: Number(x.services) || 0 }));
  return { rows: list, max: Math.max(0, ...list.map(x => x.n)), more: Math.max(0, (Number(sv?.types) || 0) - list.length) };
}

/* ---------- Sección «Prioridad · Actividad · Conversión · Cierres · Pipeline · Estatus de facturación» (23 dic 2026,
   pedido del usuario con la imagen del original). Solo dan forma a cifras reales; los colores viven en Dashboard.jsx. ---------- */

const PRIORITY_BARS = [['urgent', 'Crítica', 'Critical'], ['high', 'Alta', 'High'], ['normal', 'Normal', 'Normal'], ['other', 'Otra', 'Other']];
/** priorityDistribution → barras solo de las prioridades con requisiciones (como el original: Alta y Normal si no hay críticas). */
export function priorityBars(prio, en = false) {
  return PRIORITY_BARS.map(([key, es, eng]) => ({ key, label: en ? eng : es, n: Number(prio?.[key]) || 0 })).filter(x => x.n > 0);
}

const CONVERSION_ROWS = [
  ['internal_validations', 'Validaciones internas', 'Internal validations', 'Validaciones internas registradas en Gestión del Contratista.', 'Internal validations recorded in Contractor Management.'],
  ['rfqs', 'RFQ emitidas', 'RFQs issued', 'Solicitudes de cotización emitidas (sin borradores).', 'Requests for quotation issued (no drafts).'],
  ['supplier_quotes', 'Ofertas de proveedor', 'Supplier offers', 'Ofertas recibidas de proveedores.', 'Offers received from suppliers.'],
  ['customer_quotes', 'Cotizaciones al cliente', 'Client quotes', 'Cotizaciones al cliente (versión vigente de cada una).', 'Client quotes (current version of each).'],
  ['purchase_orders', 'Órdenes de compra', 'Purchase orders', 'Órdenes de compra registradas (versión vigente).', 'Recorded purchase orders (current version).'],
  ['invoices', 'Facturas', 'Invoices', 'Facturas registradas, sin canceladas ni eliminadas.', 'Recorded invoices, excluding cancelled or deleted ones.'],
];
/** «Conversión documental del proceso»: volumen de documentos generados a lo largo del flujo (analytics/overview). */
export function conversionRows(o, en = false) {
  const src = { internal_validations: o?.internal_validations, ...(o?.funnel || {}) };
  const rows = CONVERSION_ROWS.map(([key, es, eng, hes, hen]) => {
    const raw = src[key];
    return { key, label: en ? eng : es, help: en ? hen : hes, n: raw === null || raw === undefined ? null : Number(raw) || 0 };
  });
  return { rows, max: Math.max(0, ...rows.map(r => r.n || 0)) };
}

const INVOICE_STATUS = { registered: ['Registrada', 'Recorded'], pending_payment: ['Pendiente de pago', 'Pending payment'], paid: ['Pagada', 'Paid'], cancelled: ['Cancelada', 'Cancelled'] };
/** «Estatus de facturación»: facturas por estatus (invoice_status.statuses), en el orden que entrega el servidor. */
export function invoiceStatusRows(invoiceStatus, en = false) {
  const rows = (invoiceStatus?.statuses || []).map(s => {
    const known = INVOICE_STATUS[s.code];
    const label = known ? known[en ? 1 : 0] : (s.label || (en ? 'Other' : 'Otro'));
    return { key: s.code === 'other' ? `other:${label}` : s.code, code: s.code, label, n: Number(s.invoices) || 0 };
  }).filter(r => r.n > 0);
  return { rows, total: rows.reduce((a, r) => a + r.n, 0), max: Math.max(0, ...rows.map(r => r.n)) };
}
