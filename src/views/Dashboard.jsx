import React, { useEffect, useMemo, useState } from 'react';
import { Plus, CheckCircle, ChevronRight, Target, Loader2, AlertCircle, ArrowRight } from 'lucide-react';
import { analyticsOverview, analyticsReport } from '../analyticsApi';
import { listCatalog } from '../catalogApi';
import { request as recoveryRequest } from './recovery/api';
import { regKpis } from './recovery/model.mjs';
import {
  P2P_STAGES, p2pFlowBars, p2pStatus, localToday, pct, scopeRows, stageDistribution, processStatus, priorityDistribution, clientActivity,
  nextActions, alerts, recentMoves, averageProgress, moneyByCurrency, documentsOf, activeCount, SUPPLIER_ACTIVE_CODES, priorityBars, conversionRows, invoiceStatusRows, changeSummary, historyBased,
  servicesSummary, s2cProgress, sourcingMap, funnelRows, supplierRanking, s2cBoxes, serviceTypes,
} from './dashboard/model.mjs';
import { PRICE_MODES, SOURCING_MODES } from './recovery/historyModel.mjs';
import { SALES_POLICIES, SOURCING_POLICIES, policyCode } from './clients/form.mjs';

// Inicio y Dashboard · diseño "Grupo Gerez · Control integral" con datos REALES de MariaDB.
// Regla: nunca datos de demostración. Si una métrica no tiene fuente en la API, la tarjeta conserva su
// diseño y muestra "Pendiente de integración" (hoy solo el estatus de pago: el esquema no registra pagos).
// Indicadores ampliados de analytics/overview (23 nov 2026): servicios, Service-to-Cash, Service Fee, proveedores con
// mayor actividad, abastecimiento por lotes, recompra, enmiendas de OC y facturación.
// 21 dic 2026 (pedido del usuario): sin las etiquetas «Centro de control inteligente» y «Fuente: MariaDB · Solo consulta», sin el
// botón «Reportes» del encabezado y sin la barra de filtros (cliente y periodo): el Dashboard muestra siempre todos los clientes y
// todas las fechas. El análisis por cliente o periodo sigue en Reportes y en la Matriz General.

const DASH = '—';
// Alcance fijo del Dashboard: todos los clientes, sin fecha inicial ni final (mismos parámetros que antes sin filtrar).
const ALL_SCOPE = Object.freeze({ from: '', to: '', client: 'all' });
// «Segregación de funciones · Órdenes de Compra» (23 dic 2026): tarjetas por función (clave, emoji, fondo del ícono, título,
// subtítulo, etiqueta y color de la función en la Matriz ejecutiva) y colores de sus columnas.
const PO_ROLE_CARDS = [
  ['buyer', '🛒', 'bg-violet-50', ['Comprador de la OC', 'PO buyer'], ['Órdenes y monto gestionado como comprador.', 'Orders and amount managed as buyer.'], ['Comprador', 'Buyer'], 'bg-blue-50 text-blue-700'],
  ['preparer', '✍️', 'bg-violet-50', ['Preparó / Revisó', 'Prepared / Reviewed'], ['Persona responsable de preparar/revisar la OC.', 'Person responsible for preparing/reviewing the PO.'], ['Preparó / Revisó', 'Prepared / Reviewed'], 'bg-orange-50 text-orange-700'],
  ['authorizer', '✅', 'bg-emerald-50', ['Autorizó', 'Authorized'], ['Persona registrada como autorizador de la OC.', 'Person recorded as the PO authorizer.'], ['Autorizó', 'Authorized'], 'bg-emerald-50 text-emerald-700'],
];
const PO_COLORS = ['bg-gradient-to-b from-blue-500 to-violet-600', 'bg-gradient-to-b from-emerald-500 to-cyan-600', 'bg-gradient-to-b from-orange-500 to-rose-500',
  'bg-gradient-to-b from-violet-500 to-fuchsia-500', 'bg-gradient-to-b from-teal-500 to-emerald-600', 'bg-gradient-to-b from-pink-500 to-rose-500', 'bg-gradient-to-b from-amber-500 to-orange-600'];
// Columnas de «Requisiciones por comprador» (23 dic 2026, colores de la imagen del original).
const BUYER_COLORS = ['bg-gradient-to-b from-blue-500 to-violet-600', 'bg-teal-600', 'bg-orange-500', 'bg-violet-600', 'bg-cyan-600', 'bg-pink-500', 'bg-amber-600', 'bg-emerald-600', 'bg-indigo-500', 'bg-rose-500'];
const formatCount = (value) => new Intl.NumberFormat('es-MX').format(Number(value) || 0);
const formatAmount = (value, currency, language) => {
  const n = Number(value);
  return Number.isFinite(n) ? new Intl.NumberFormat(language === 'en' ? 'en-US' : 'es-MX', { style: 'currency', currency: currency || 'MXN', maximumFractionDigits: 2 }).format(n) : `${value} ${currency}`;
};
const formatUtc = (value, en) => {
  if (!value) return DASH;
  const d = new Date(String(value).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString(en ? 'en-US' : 'es-MX', { dateStyle: 'short', timeStyle: 'short' });
};

/* ---------- Piezas visuales del diseño ---------- */
function Panel({ accent, title, subtitle, icon, iconBg = 'bg-purple-50 text-purple-600', className = '', children, right, bigIcon = false }) {
  return <div className={`bg-white rounded-3xl border border-slate-100 shadow-sm p-6 relative overflow-hidden flex flex-col ${className}`}>
    <div className={`absolute top-0 left-0 right-0 h-1 bg-gradient-to-r ${accent}`} />
    <div className="flex items-center justify-between gap-3 mb-4">
      <div className="min-w-0"><h3 className="text-base font-black text-slate-900">{title}</h3>{subtitle && <p className="text-[11px] text-slate-400 font-medium">{subtitle}</p>}</div>
      {right || (icon && <div className={`${bigIcon ? 'w-10 h-10 text-lg shadow-sm' : 'w-8 h-8 text-xs'} rounded-xl ${iconBg} flex items-center justify-center font-bold shrink-0`} aria-hidden={bigIcon || undefined}>{icon}</div>)}
    </div>
    <div className="flex-1">{children}</div>
  </div>;
}
function MiniStat({ value, label, tone = 'text-slate-900', size = 'text-xl', hint, ...rest }) {
  return <div {...rest} title={hint} className="bg-slate-50/80 p-3 rounded-2xl border border-slate-100 min-w-0">
    <p className={`${size} font-black ${tone} truncate`} title={String(value)}>{value}</p>
    <p className="text-[10px] font-bold text-slate-400 mt-1">{label}</p>
  </div>;
}
function Pending({ text, tall = false }) {
  return <div className={`flex items-center justify-center ${tall ? 'min-h-[180px]' : 'min-h-[90px]'} bg-slate-50/60 rounded-xl border border-dashed border-slate-200 p-3 text-center`}>
    <span className="text-[11px] font-medium text-slate-400">{text}</span>
  </div>;
}
function HBar({ label, count, max, color = 'bg-gradient-to-r from-purple-600 to-blue-500', wide = false }) {
  return <div className="flex items-center justify-between text-xs gap-3">
    <span className={`text-[11px] font-semibold text-slate-600 truncate ${wide ? 'w-44' : 'w-36'}`} title={label}>{label}</span>
    <div className="flex-1 bg-slate-100 h-2.5 rounded-full overflow-hidden flex items-center"><div className={`${color} h-full rounded-full transition-all duration-500`} style={{ width: `${max ? Math.min(100, count * 100 / max) : 0}%` }} /></div>
    <span className="text-xs font-black text-slate-800 w-8 text-right tabular-nums">{formatCount(count)}</span>
  </div>;
}
/* Sección 10 (23 dic 2026, imagen del original): colores de cada barra. */
const SECTION10_ACCENT = 'from-blue-500 via-purple-500 to-pink-500';
const PRIORITY_COLOR = { urgent: 'from-red-600 to-rose-400', high: 'from-rose-500 to-pink-300', normal: 'from-blue-600 to-blue-400', other: 'from-slate-500 to-slate-300' };
const CONVERSION_COLOR = { internal_validations: 'from-blue-600 to-blue-400', rfqs: 'from-purple-600 to-purple-400', supplier_quotes: 'from-blue-600 to-blue-400', customer_quotes: 'from-pink-600 to-pink-400', purchase_orders: 'from-orange-500 to-orange-400', invoices: 'from-rose-600 to-rose-500' };
const INVOICE_STATUS_COLOR = { registered: 'from-blue-600 to-blue-400', pending_payment: 'from-amber-500 to-amber-300', paid: 'from-emerald-600 to-emerald-400', cancelled: 'from-rose-600 to-rose-400', other: 'from-slate-500 to-slate-300' };
/** Columnas con el valor encima de cada barra (sección 10). items: [{ key, n, value, label, color, sub?, help? }]; alto = n / mayor. */
function ColChart({ items, testid }) {
  const max = Math.max(1, ...items.map(x => Number(x.n) || 0));
  return <div data-testid={testid} className="@container flex items-stretch justify-around gap-2 @[15rem]:gap-3 pt-2 w-full">
    {items.map(x => { const p = (Number(x.n) || 0) * 100 / max; return <div key={x.key} data-testid={`${testid}-bar`} data-key={x.key} data-value={x.n ?? ''} title={x.help} className="flex flex-col items-center flex-1 min-w-0 max-w-[8rem]">
      <div className="h-56 w-full flex flex-col items-center justify-end">
        <span className="text-[10px] @[15rem]:text-xs font-black text-slate-900 mb-1.5 max-w-full truncate tabular-nums" title={String(x.value)}>{x.value}</span>
        <div data-testid={`${testid}-fill`} className={`w-full max-w-[3.5rem] rounded-xl shadow-sm bg-gradient-to-b ${x.color} transition-all duration-500`} style={{ height: `${p > 0 ? Math.max(p * 0.82, 3) : 0}%` }} />
      </div>
      <span className="text-[11px] font-bold text-slate-600 mt-2.5 text-center leading-tight">{x.label}</span>
      {x.sub && <span className="text-[9px] font-bold text-slate-400 text-center mt-0.5">{x.sub}</span>}
    </div>; })}
  </div>;
}
/** Filas etiqueta · barra · cifra (sección 10). items: [{ key, label, n, color, help? }]; ancho = n / mayor. center: filas al centro. */
function HRows({ items, testid, center = false }) {
  const max = Math.max(1, ...items.map(x => Number(x.n) || 0));
  return <div data-testid={testid} className={`pt-2 ${center ? 'min-h-[15rem] flex flex-col justify-center gap-5' : 'space-y-6'}`}>
    {items.map(x => <div key={x.key} data-testid={`${testid}-row`} data-key={x.key} data-value={x.n ?? ''} className="grid grid-cols-[minmax(0,9.5rem)_1fr_2.5rem] items-center gap-3">
      <span className="text-[11px] font-black text-slate-800 leading-tight break-words" title={x.help}>{x.label}</span>
      <div className="bg-slate-100 h-2.5 rounded-full overflow-hidden"><div data-testid={`${testid}-fill`} className={`h-full rounded-full bg-gradient-to-r ${x.color} transition-all duration-500`} style={{ width: `${(Number(x.n) || 0) * 100 / max}%` }} /></div>
      <span className="text-xs font-black text-slate-900 text-right tabular-nums">{x.n === null || x.n === undefined ? DASH : formatCount(x.n)}</span>
    </div>)}
  </div>;
}
/** Lista ordenada con barras (compradores, funciones de OC, rutas y políticas). items: [{ label, n, sub? }]. */
// Columnas verticales por persona (23 dic 2026, imágenes del original: «Requisiciones por comprador» y las tres funciones de la
// OC): valor arriba, barra proporcional al mayor, nombre y un dato debajo. Con muchas personas la gráfica se desliza de lado.
function PersonColumns({ items, testid, colors, empty }) {
  const max = Math.max(1, ...items.map(x => Number(x.n) || 0));
  return items.length ? <div className="overflow-x-auto pt-5 pb-1"><div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(4.25rem, 1fr))` }}>
    {items.map((x, i) => <div key={x.key} data-testid={testid} {...x.attrs} className="flex flex-col items-center min-w-0 text-center">
      <span className="text-[11px] font-black text-slate-900 tabular-nums mb-1.5">{formatCount(x.n)}</span>
      <div className="relative w-full max-w-[2.75rem] h-44 rounded-2xl bg-slate-100 overflow-hidden">
        <div data-testid={`${testid}-fill`} className={`absolute bottom-0 inset-x-0 rounded-2xl ${colors[i % colors.length]}`} style={{ height: `${Math.max((Number(x.n) || 0) * 100 / max, 3)}%` }} /></div>
      <span className="mt-2 text-[9px] font-black text-slate-800 leading-tight break-words w-full">{x.name}</span>
      <span className="mt-1 text-[9px] text-slate-500 font-medium">{x.sub}</span></div>)}
  </div></div> : <p className="text-xs text-slate-500 pt-5">{empty}</p>;
}
// Montos por moneda («$1,234.00 · USD 50.00»), MXN primero.
const amountsText = (amounts, language) => (amounts || []).slice()
  .sort((a, b) => (a.currency_code === 'MXN' ? -1 : b.currency_code === 'MXN' ? 1 : String(a.currency_code).localeCompare(String(b.currency_code))))
  .map(x => formatAmount(x.amount, x.currency_code, language)).join(' · ');
function RankList({ items, empty, testid, color = 'bg-gradient-to-r from-blue-500 to-indigo-600' }) {
  const max = Math.max(1, ...items.map(x => x.n));
  return items.length ? <div data-testid={testid} className="space-y-2.5">{items.map(x => <div key={x.label}><HBar label={x.label} count={x.n} max={max} color={color} wide />{x.sub && <p className="text-[9px] text-slate-400 mt-0.5 pl-1">{x.sub}</p>}</div>)}</div>
    : <Pending text={empty} />;
}
function SourceState({ state, t }) {
  if (state.loading) return <p className="text-[11px] text-slate-400 flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" />{t('Cargando…', 'Loading…')}</p>;
  if (state.error) return <p role="alert" className="text-[11px] text-rose-700 flex items-center gap-1.5"><AlertCircle size={13} />{state.error}</p>;
  return null;
}

export const Dashboard = ({ onNavigate = () => {}, lang, language }) => {
  const activeLang = lang || language || 'es';
  const isEn = activeLang === 'en' || activeLang === 'English' || activeLang === 'EN';
  const t = (es, en) => (isEn ? en : es);
  const day = localToday();

  const [data, setData] = useState(null);
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [ops, setOps] = useState({ loading: true, error: '', rows: [] });
  const [cats, setCats] = useState({ clients: null, suppliers: null });
  const [chg, setChg] = useState({ loading: true, error: '', list: null, queue: null });
  const [currency, setCurrency] = useState('');

  // Núcleo: resumen de todos los clientes y fechas (analítica). Igual que antes: si falla, la página muestra el error.
  useEffect(() => {
    const c = new AbortController();
    setLoading(true); setData(null); setError('');
    Promise.all([
      analyticsOverview(ALL_SCOPE, c.signal),
      analyticsReport({ ...ALL_SCOPE, has: 'all', q: '', page: 1, page_size: 5 }, c.signal),
    ]).then(([overview, report]) => { if (!c.signal.aborted) { setData(overview); setRecent(report.items || []); } })
      .catch(e => { if (!c.signal.aborted) setError(e.message || t('No fue posible cargar la información. Intenta de nuevo.', 'The information could not be loaded. Please try again.')); })
      .finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
  }, [refresh]);

  // Fuentes complementarias (solo GET). Cada una informa su propio estado sin bloquear el resto.
  useEffect(() => {
    const c = new AbortController();
    const msg = e => e?.message || t('No fue posible cargar la información. Intenta de nuevo.', 'The information could not be loaded. Please try again.');
    setOps(o => ({ ...o, loading: true, error: '' }));
    recoveryRequest('/matrix', { signal: c.signal })
      .then(m => { if (!c.signal.aborted) setOps({ loading: false, error: '', rows: m.items || [] }); })
      .catch(e => { if (!c.signal.aborted) setOps({ loading: false, error: msg(e), rows: [] }); });
    Promise.allSettled([listCatalog('clients', { page: 1, pageSize: 1 }, c.signal), listCatalog('suppliers', { page: 1, pageSize: 1 }, c.signal)])
      .then(([a, b]) => { if (!c.signal.aborted) setCats({ clients: a.status === 'fulfilled' ? a.value.summary : null, suppliers: b.status === 'fulfilled' ? b.value.summary : null }); });
    setChg(o => ({ ...o, loading: true, error: '' }));
    Promise.allSettled([recoveryRequest('/changes', { signal: c.signal }), recoveryRequest('/changes/review-queue', { signal: c.signal })])
      .then(([l, q]) => {
        if (c.signal.aborted) return;
        const failed = [l, q].find(x => x.status === 'rejected');
        setChg({ loading: false, error: failed ? msg(failed.reason) : '', list: l.status === 'fulfilled' ? l.value : null, queue: q.status === 'fulfilled' ? q.value : null });
      });
    return () => c.abort();
  }, [refresh]);

  const summary = data?.summary || {};
  const total = Number(summary.total) || 0;
  const rows = useMemo(() => scopeRows(ops.rows, ALL_SCOPE), [ops.rows]);
  const status = useMemo(() => processStatus(rows, day), [rows, day]);
  const stages = useMemo(() => stageDistribution(rows), [rows]);
  const prio = useMemo(() => priorityDistribution(rows), [rows]);
  const activity = useMemo(() => clientActivity(rows, 5), [rows]);
  const actions = useMemo(() => nextActions(rows, day, 6), [rows, day]);
  const alertList = useMemo(() => alerts(rows, day, 40), [rows, day]);
  const moves = useMemo(() => recentMoves(rows, 7), [rows]);
  const avg = useMemo(() => averageProgress(rows), [rows]);
  const prov = useMemo(() => regKpis(rows, day), [rows, day]);
  const hist = useMemo(() => historyBased(rows, 8), [rows]);
  const money = useMemo(() => moneyByCurrency(data?.financial, { invoices: data?.invoices, service_fee: data?.service_fee?.by_currency, services: data?.services?.value }), [data]);
  const svc = useMemo(() => servicesSummary(data?.services), [data]);
  const s2cBox = useMemo(() => s2cBoxes(data?.services, isEn), [data, isEn]); // «Service-to-Cash · 8 etapas» (22 dic 2026)
  const svcTypes = useMemo(() => serviceTypes(data?.services, 5, isEn), [data, isEn]); // servicios por tipo (22 dic 2026)
  const fee = data?.service_fee || null;
  // «Compradores responsables de requisiciones» (23 dic 2026): detalle por comprador del servidor (buyers.detail).
  const buyerDetail = data?.buyers?.detail || [];
  // «Matriz ejecutiva de responsabilidades de OC» (23 dic 2026): una fila por persona asignada y función (sin «Sin asignar»),
  // ordenada por función, OC (mayor a menor) y nombre.
  const poMatrix = useMemo(() => PO_ROLE_CARDS.flatMap(([key, , , , , label, badge]) => (data?.po_roles?.[key] || []).filter(x => x.id)
    .map(x => ({ ...x, role: key, label: t(...label), badge })))
    .sort((a, b) => a.label.localeCompare(b.label, 'es') || b.orders - a.orders || a.name.localeCompare(b.name, 'es')), [data, isEn]);
  // «Dashboard de compradores» (23 dic 2026): seis tarjetas de la base (buyers.summary y po_roles.summary del servidor).
  const buyerKpis = useMemo(() => {
    const rq = data?.buyers?.summary || {}, po = data?.po_roles?.summary || {};
    const amounts = amountsText((po.amounts || []).filter(x => Number(x.documents) > 0), activeLang);
    return [
      { key: 'req_buyers', n: rq.buyers, color: 'border-t-blue-600', label: t('Compradores requisiciones', 'Requisition buyers'), sub: t(`${formatCount(rq.assigned)} requisición(es) asignada(s)`, `${formatCount(rq.assigned)} requisition(s) assigned`), help: t('Personas distintas registradas como comprador en la validación interna de las requisiciones.', 'Different people recorded as buyer in the internal validation of requisitions.') },
      { key: 'req_unassigned', n: rq.unassigned, color: 'border-t-rose-500', label: t('Requisiciones sin comprador', 'Requisitions without a buyer'), sub: t('Pendientes de asignación', 'Pending assignment'), help: t('Requisiciones sin comprador asignado en su validación interna, incluidas las que aún no se validan.', 'Requisitions without a buyer in their internal validation, including those not yet validated.') },
      { key: 'po_active', n: po.active, color: 'border-t-violet-600', label: t('OC activas', 'Active POs'), sub: amounts || t('Sin importes', 'No amounts'), help: t('Órdenes de compra vigentes (última versión, sin canceladas ni sustituidas) y su importe total.', 'Current purchase orders (latest version, not cancelled or superseded) and their total amount.') },
      { key: 'po_buyers', n: po.buyers, color: 'border-t-teal-600', label: t('Compradores de OC', 'PO buyers'), sub: t('Personas con función de compra', 'People with a buying role'), help: t('Personas distintas asignadas como comprador en las OC activas.', 'Different people assigned as buyer on active POs.') },
      { key: 'po_prepared', n: po.prepared, color: 'border-t-orange-500', label: t('Preparadas / revisadas', 'Prepared / reviewed'), sub: t(`${formatCount(po.preparers)} persona(s)`, `${formatCount(po.preparers)} person(s)`), help: t('OC activas con la persona de Preparó / Revisó asignada.', 'Active POs with the Prepared / Reviewed person assigned.') },
      { key: 'po_authorized', n: po.authorized, color: 'border-t-emerald-600', label: t('Autorizadas con responsable', 'Authorized with a responsible person'), sub: t(`${formatCount(po.authorizers)} autorizador(es)`, `${formatCount(po.authorizers)} authorizer(s)`), help: t('OC activas con la persona de Autorizó asignada.', 'Active POs with the Authorized person assigned.') },
    ];
  }, [data, activeLang, isEn]); // t depende solo de isEn
  const src = data?.sourcing || null;
  const p2p = data?.p2p || null; // tarjeta Procure-to-Pay (22 dic 2026)
  const s2cSrc = data?.services || null; // tarjeta Service-to-Cash (22 dic 2026)
  const p2pBars = p2pFlowBars(p2p, isEn); // «Distribución Procure-to-Pay · 15 etapas» (22 dic 2026)
  const p2pState = p2pStatus(p2p); // «Estado Procure-to-Pay» (22 dic 2026)
  const P2P_STATUS_STYLE = {
    on_time: ['text-blue-600', 'bg-blue-600', t('Abiertos en tiempo', 'Open on time'), t('Sin factura y con fecha requerida vigente o sin fecha.', 'Without an invoice and with a current or empty required date.')],
    overdue: ['text-rose-600', 'bg-rose-600', t('Vencidos', 'Overdue'), t('Fecha requerida anterior a hoy y sin entrega al cliente.', 'Required date before today and not delivered to the client.')],
    closed: ['text-emerald-500', 'bg-emerald-500', t('Factura/cierre', 'Invoice/closing'), t('Con factura registrada.', 'With a recorded invoice.')],
    unmapped: ['text-slate-300', 'bg-slate-300', t('Sin etapa', 'No stage'), t('Desde historial o con cambio controlado: etapa pendiente de equivalencia.', 'History-based or controlled change: stage equivalence pending.')],
  };
  const map = sourcingMap(src, isEn); // «Mapa del abastecimiento» con cifras reales (22 dic 2026)
  const funnel = funnelRows(data?.funnel, isEn); // «Embudo comercial» (22 dic 2026)
  const rep = data?.repeat || null;
  const poa = data?.po_amendments || null;
  const sup = data?.supplier_activity?.suppliers || [];
  const ranking = supplierRanking(sup, 5); // «Proveedores con mayor actividad», top 5 (22 dic 2026)
  const n0 = x => (x === null || x === undefined ? DASH : formatCount(x));
  const amountSize = v => (String(v).length > 12 ? 'text-sm' : String(v).length > 9 ? 'text-base' : 'text-lg'); // importes largos sin cortarse (22 dic 2026)
  const label3 = (list, code, none) => { if (!code) return none; const k = policyCode(code, list) || code; const f = list.find(p => p[0] === k); return f ? (isEn ? (f[2] || f[1]) : f[1]) : code; };
  const modeItems = (rows, list) => (rows || []).map(x => ({ label: x.code ? (list.find(p => p[0] === x.code)?.[1] || x.code) : t('Sin tratamiento definido', 'No treatment defined'), n: x.n }));
  const policyItems = (rows, list, kind) => (rows || []).map(x => ({ label: `${kind} · ${label3(list, x.code, t('Sin política definida', 'No policy defined'))}`, n: x.n }));
  const personItems = (rows, key) => (rows || []).map(x => ({ label: x.name || t('Sin asignar', 'Unassigned'), n: x[key] }));
  const chs = useMemo(() => changeSummary(chg.list, chg.queue), [chg.list, chg.queue]);
  const cur = money.currencies.includes(currency) ? currency : money.currencies[0] || '';
  const m = money.byCurrency[cur] || {};
  const prioBars = priorityBars(prio, isEn); // sección 10 (23 dic 2026): solo prioridades con requisiciones
  const conv = conversionRows(data, isEn); // «Conversión documental del proceso» (23 dic 2026)
  const invRows = invoiceStatusRows(data?.invoice_status, isEn); // «Estatus de facturación» (23 dic 2026)
  const topStage = stages.counts.reduce((best, n, i) => (n > best.n ? { n, i } : best), { n: 0, i: -1 });
  const stageName = i => (i >= 0 ? (isEn ? P2P_STAGES[i][1] : P2P_STAGES[i][0]) : DASH);
  const opsReady = !ops.loading && !ops.error;
  const v = (value, ready = opsReady) => (ready ? formatCount(value) : DASH);
  const cq = documentsOf(data?.financial, 'customer_quotes');
  const poDocs = documentsOf(data?.financial, 'purchase_orders');

  return <div className="space-y-6 pb-8">

    {/* 1. BANNER HERO PRINCIPAL (GRUPO GEREZ) */}
    <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-blue-700 via-indigo-600 to-purple-600 p-6 md:p-8 text-white shadow-xl shadow-indigo-500/10">
      <div className="absolute -top-24 -right-24 w-96 h-96 bg-white/10 rounded-full blur-3xl pointer-events-none" />
      <div className="relative z-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
        <div className="space-y-4 max-w-2xl">
          <h1 className="text-2xl md:text-3xl font-black tracking-tight text-white">{t('Grupo Gerez · Control integral de compras y servicios', 'Grupo Gerez · Comprehensive Procurement & Services Control')}</h1>
          <p className="text-xs md:text-sm text-blue-100 font-medium leading-relaxed">{t('Administra la operación desde la solicitud hasta el cierre con flujo guiado, estrategia por partida, lotes paralelos, múltiples proveedores, órdenes de compra, recepción, entrega y factura.', 'Manage operations from request to closure with guided workflow, line-item strategy, parallel batches, multiple suppliers, purchase orders, receipts, delivery, and invoices.')}</p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button onClick={() => onNavigate('requisition')} className="px-4 py-2 bg-white text-blue-900 font-extrabold text-xs rounded-xl shadow-md hover:bg-blue-50 transition-all duration-300 flex items-center gap-2 hover:scale-105 cursor-pointer"><Plus className="w-4 h-4 text-blue-600" />{t('Nueva solicitud', 'New Request')}</button>
            <button onClick={() => onNavigate('quotes')} className="px-4 py-2 bg-white/15 hover:bg-white/25 text-white border border-white/20 font-bold text-xs rounded-xl backdrop-blur-md transition-all duration-300 flex items-center gap-2 cursor-pointer"><span className="text-sm">📊</span>{t('Cotizaciones / Service Fee', 'Quotes / Service Fee')}</button>
            <button onClick={() => onNavigate('general_matrix')} className="px-4 py-2 bg-white/15 hover:bg-white/25 text-white border border-white/20 font-bold text-xs rounded-xl backdrop-blur-md transition-all duration-300 flex items-center gap-2 cursor-pointer"><span className="text-sm">🧭</span>{t('Trazabilidad integral', 'Comprehensive Traceability')}</button>
          </div>
        </div>
        <div className="w-full lg:w-80 bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl p-4 shrink-0 space-y-2">
          <h3 className="text-xs font-extrabold text-white tracking-wide">{t('Lectura ejecutiva en tiempo real', 'Real-time Executive Overview')}</h3>
          <p className="text-[11px] text-blue-100 leading-relaxed font-medium"><strong className="text-white font-bold">{v(status.open)}</strong> {t('compra(s) abierta(s)', 'open purchase(s)')} · <strong className="text-white font-bold">{svc ? formatCount(svc.open) : DASH}</strong> {t('servicio(s) activo(s)', 'active service(s)')} · <strong className="text-white font-bold">{v(status.overdue)}</strong> {t('vencido(s)', 'overdue')}.</p>
          <p className="text-[10px] text-blue-200/90 font-medium pt-1 border-t border-white/10">{t('Mayor concentración P2P:', 'Highest P2P concentration:')} <strong className="text-white">{opsReady && topStage.i >= 0 ? `${stageName(topStage.i)} (${formatCount(topStage.n)})` : DASH}</strong></p>
        </div>
      </div>
    </div>


    {loading && <div className="flex items-center justify-center gap-2 bg-white rounded-2xl p-10 text-slate-600"><Loader2 className="animate-spin" size={20} />{t('Consultando datos reales...', 'Loading actual records...')}</div>}
    {!loading && error && <div role="alert" className="flex items-center gap-2 border border-rose-200 bg-rose-50 text-rose-800 p-4 rounded-xl"><AlertCircle size={19} />{error}</div>}
    {!loading && data && <>

      {/* 2. MÉTRICAS / TARJETAS RESUMEN (GRID 4x2) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          [formatCount(total), t('Requisiciones', 'Requisitions'), 'Procure-to-Pay', 'border-t-blue-500', 'text-blue-600', 'bg-blue-100/50'],
          [svc ? formatCount(svc.total) : DASH, t('Servicios', 'Services'), svc ? t(`Service-to-Cash · ${formatCount(svc.open)} abierto(s)`, `Service-to-Cash · ${formatCount(svc.open)} open`) : 'Service-to-Cash', 'border-t-purple-500', 'text-purple-600', 'bg-purple-100/50'],
          [v(status.open), t('Procesos abiertos', 'Open processes'), t('Etapa anterior a Factura', 'Stage before Invoice'), 'border-t-teal-500', 'text-teal-600', 'bg-teal-100/50'],
          [v(status.overdue), t('Vencidos', 'Overdue'), t('Requieren atención', 'Require attention'), 'border-t-rose-500', 'text-rose-600', 'bg-rose-100/50'],
          [formatCount(summary.with_customer_quote), t('Cotizaciones cliente', 'Client quotes'), t(`${formatCount(cq)} versión(es) registradas`, `${formatCount(cq)} recorded version(s)`), 'border-t-pink-500', 'text-pink-600', 'bg-pink-100/50'],
          [fee ? formatAmount(m.fee?.amount || 0, cur || 'MXN', activeLang) : DASH, 'Service fee', fee ? t(`${formatCount(fee.with_fee)} de ${formatCount(fee.versions)} cotización(es)${cur ? ` · ${cur}` : ''}`, `${formatCount(fee.with_fee)} of ${formatCount(fee.versions)} quote(s)${cur ? ` · ${cur}` : ''}`) : DASH, 'border-t-indigo-500', 'text-indigo-600', 'bg-indigo-100/50'],
          [formatCount(summary.with_purchase_order), t('Órdenes de compra', 'Purchase orders'), m.po ? formatAmount(m.po.amount, cur, activeLang) : t('Sin importes', 'No amounts'), 'border-t-amber-500', 'text-amber-600', 'bg-amber-100/50'],
          [formatCount(summary.with_invoice), t('Facturación', 'Invoicing'), t('Requisiciones con factura', 'Requisitions with invoice'), 'border-t-emerald-500', 'text-emerald-600', 'bg-emerald-100/50'],
        ].map(([value, label, hint, border, tone, glow]) => <div key={label} className={`bg-white rounded-2xl p-4 border border-slate-100 shadow-xs relative overflow-hidden flex flex-col justify-between hover:shadow-md transition-shadow border-t-4 ${border}`}>
          <div className="space-y-1"><p className="text-2xl font-black text-slate-900 tabular-nums">{value}</p><p className="text-xs font-bold text-slate-500">{label}</p></div>
          <span className={`text-[10px] font-extrabold ${tone} mt-3 inline-block`}>{hint}</span>
          <div className={`absolute -bottom-4 -right-4 w-16 h-16 ${glow} rounded-full blur-md`} />
        </div>)}
      </div>

      {/* 3. PANEL: ABASTECIMIENTO POR LOTES Y RUTAS PARALELAS */}
      <div className="bg-slate-50/60 rounded-3xl p-6 border border-slate-200/80 shadow-xs relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div className="space-y-1"><h2 className="text-xl font-black text-slate-900 flex items-center gap-2 pt-1"><span>🧩</span> {t('Abastecimiento por lotes y rutas paralelas', 'Batch Sourcing & Parallel Routes')}</h2>
            <p className="text-xs text-slate-500 font-medium">{t('Controla requisiciones con múltiples categorías, proveedores y estrategias por partida sin dividir el expediente del cliente.', 'Control requisitions with multiple categories, suppliers, and line-item strategies without splitting the client file.')}</p></div>
          <button onClick={() => setRefresh(n => n + 1)} className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs shadow-sm transition-all active:scale-95 cursor-pointer self-start sm:self-auto"><span>↻</span><span>{t('Actualizar', 'Refresh')}</span></button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-3">
          {[[t('Por lotificar', 'To be batched'), 'border-l-amber-500', src?.to_batch, t('Validadas, sin plan ni OC', 'Validated, no plan or PO')], [t('Requisiciones lotificadas', 'Batched requisitions'), 'border-l-purple-500', src?.batched, t('Con lotes en su último plan', 'With lots in latest plan')], [t('Partidas con RFQ', 'Items with RFQ'), 'border-l-blue-500', src?.items_with_rfq, t('Partidas incluidas en RFQ', 'Items included in RFQs')], [t('Proveedores asignados', 'Assigned suppliers'), 'border-l-indigo-500', src?.assigned_suppliers, t('Seleccionados en lotes', 'Selected in lots')], [t('RFQ pendientes', 'Pending RFQs'), 'border-l-rose-500', src?.pending_rfqs, t('Sin oferta registrada', 'No offer recorded')], [t('Rutas paralelas', 'Parallel routes'), 'border-l-emerald-500', src?.parallel, t('Requisiciones con 2+ lotes', 'Requisitions with 2+ lots')]].map(([label, border, n, sub]) =>
            <div key={label} data-testid="dash-sourcing-card" className={`bg-white rounded-2xl p-3.5 border border-slate-100 shadow-xs border-l-4 ${border}`}><p className={`text-xl font-black ${src ? 'text-slate-900' : 'text-slate-300'}`}>{n0(n)}</p><p className="text-[11px] font-bold text-slate-700 leading-tight">{label}</p><p className="text-[9px] text-slate-400 mt-0.5">{sub}</p></div>)}
        </div>
        <p className="text-[10px] text-slate-400 mb-6">{t('Planes, lotes, proveedores seleccionados y RFQ por lote registrados en Gestión del Contratista y Cotizaciones (mismas reglas: última validación y criterio «puede cotizar»).', 'Plans, lots, selected suppliers and RFQs per lot recorded in Contractor Management and Quotes (same rules: latest validation and the "can quote" criterion).')}</p>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white rounded-2xl p-5 border border-slate-100 shadow-xs flex flex-col justify-between space-y-4">
            <div><h3 className="text-sm font-extrabold text-slate-900 mb-3">{t('Mapa del abastecimiento', 'Procurement Map')}</h3>
              <div className="flex flex-wrap items-center gap-2 p-2 bg-slate-50/80 rounded-2xl border border-slate-100 text-xs">
                {[[t('Validación', 'Validation'), 'done'], [t('Lotificación', 'Batching'), 'done'], [t('Rutas paralelas', 'Parallel Routes'), 'current'], [t('Consolidación', 'Consolidation'), 'next'], [t('Cotización cliente', 'Client Quote'), 'next']].map(([label, st], i) => <React.Fragment key={label}>
                  {i > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-300" />}
                  <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold text-[11px] ${st === 'done' ? 'bg-emerald-100/70 text-emerald-800' : st === 'current' ? 'bg-white text-blue-700 border border-blue-200 font-extrabold shadow-xs' : 'bg-slate-100 text-slate-400'}`}>{st === 'done' ? <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> : <span>{st === 'current' ? '⚙️' : '📄'}</span>}{label}</div>
                </React.Fragment>)}
              </div>
            </div>
            {/* Cifras reales del mapa (22 dic 2026, pedido del usuario): reemplazan la nota «Mapa de referencia del proceso…». */}
            <div data-testid="dash-sourcing-map" className="space-y-3">
              {map ? <>
                {map.complete && <p data-testid="dash-sourcing-summary" className="text-[11px] text-slate-600 leading-relaxed">
                  <b className="text-slate-800">{formatCount(map.controlled)} {t('partidas controladas', 'controlled lines')}</b> · {formatCount(map.lots)} {t('lotes', 'lots')} · {formatCount(map.rfqLines)} {t('requieren cotización de proveedor', 'need a supplier quote')} · {formatCount(map.direct)} {t('siguen precio histórico (ruta directa).', 'follow the historical price (direct route).')}{' '}
                  {!map.lots
                    ? <b data-testid="dash-sourcing-empty" className="text-slate-500">{t('Aún no hay lotes registrados.', 'No lots recorded yet.')}</b>
                    : map.withoutSupplier
                      ? <b data-testid="dash-sourcing-alert" className="text-amber-700">{formatCount(map.withoutSupplier)} {t('lote(s) sin proveedor seleccionado.', 'lot(s) without a selected supplier.')}</b>
                      : <b data-testid="dash-sourcing-ok" className="text-emerald-600">{t('Todos los lotes tienen proveedor seleccionado.', 'Every lot has a selected supplier.')}</b>}
                </p>}
                <div className="border-t border-dashed border-slate-200" />
                <div className="space-y-2.5">
                  {map.bars.map(b => <div key={b.key} data-testid="dash-sourcing-bar" data-key={b.key} data-value={b.n} title={b.help} className="flex items-center gap-3">
                    <span className="w-28 sm:w-36 shrink-0 text-[10px] font-bold text-slate-700 truncate">{b.label}</span>
                    <div className="flex-1 h-3 bg-slate-100 rounded-full overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-blue-600 via-purple-600 to-pink-600 transition-all duration-500" style={{ width: `${b.pct}%` }} /></div>
                    <span className="w-8 text-right text-[11px] font-black text-slate-800 tabular-nums">{b.known ? formatCount(b.n) : DASH}</span>
                  </div>)}
                </div>
              </> : <Pending text={loading ? t('Cargando…', 'Loading…') : DASH} />}
            </div>
          </div>
          <div className="lg:col-span-5 bg-white rounded-2xl p-5 border border-slate-100 shadow-xs space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100"><h3 className="text-sm font-extrabold text-slate-900">{t('Siguientes acciones guiadas', 'Next Guided Actions')}</h3><span className="px-2 py-0.5 bg-amber-100 text-amber-800 font-extrabold text-[10px] rounded-full">{v(actions.total)} {t('pendiente(s)', 'pending')}</span></div>
            <SourceState state={ops} t={t} />
            {opsReady && <div className="space-y-2.5 max-h-[220px] overflow-y-auto pr-1">
              {actions.items.map(r => <div key={r.id} className="flex items-center justify-between p-2.5 bg-slate-50 hover:bg-blue-50/50 rounded-xl border border-slate-100 transition-all duration-200">
                <div className="space-y-0.5 pr-2 min-w-0"><p className="font-extrabold text-slate-900 text-xs">{r.folio}</p><p className="text-[10px] font-bold text-slate-500 uppercase tracking-tight truncate">{r.client}</p>
                  <p className="text-[9px] text-slate-400 font-medium">{t('Etapa', 'Stage')}: {stageName(r.stage_index)} · {t('siguiente', 'next')}: {stageName(Number(r.stage_index) + 1)}{r.need_date ? ` · ${t('requerida', 'needed')} ${r.need_date}` : ''}</p></div>
                <button data-testid="dash-next-open" data-id={r.id} aria-label={`${t('Abrir', 'Open')} ${r.folio}`} onClick={() => onNavigate('requisition', null, false, { requisition: r.id })} className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-extrabold rounded-lg shadow-xs hover:scale-105 transition-all shrink-0 cursor-pointer">{t('Abrir →', 'Open →')}</button>
              </div>)}
              {!actions.items.length && <Pending text={t('Sin requisiciones en recepción o validación.', 'No requisitions in receipt or validation.')} />}
            </div>}
          </div>
        </div>
      </div>

      {/* 4. CUADROS PRINCIPALES · Procure-to-Pay y Service-to-Cash (22 dic 2026, pedido del usuario con la imagen del original):
          reemplazan «Gestión de Cotizaciones» y «Ahorro y Desempeño». P2P = reglas de la pestaña Procure-to-Pay del Flujo del
          Proceso (analytics → p2p); S2C = Servicios Operativos (analytics → services). */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {[
          { id: 'p2p', title: 'Procure-to-Pay', icon: '📦', iconBg: 'from-blue-500 to-sky-600 shadow-blue-500/25', top: 'from-blue-600 to-teal-500', pill: 'bg-blue-50 text-blue-700 border-blue-100', hover: 'hover:shadow-blue-500/10 hover:border-blue-100', bar: 'bg-gradient-to-r from-blue-600 to-sky-500', pctText: 'text-blue-700',
            subtitle: p2p ? t(`Compra / renta · ${p2p.stage_count} etapas`, `Purchase / rental · ${p2p.stage_count} stages`) : t('Compra / renta', 'Purchase / rental'),
            badge: p2p ? `${formatCount(p2p.total)} ${t('proceso(s)', 'process(es)')}` : DASH, progress: p2p ? p2p.progress : null,
            kpis: [['open', p2p?.open, t('Abiertos', 'Open'), t(`Requisiciones de compra o renta sin factura${p2p?.unmapped ? ` (incluye ${p2p.unmapped} desde historial o con cambio controlado, sin etapa)` : ''}.`, 'Purchase or rental requisitions without an invoice.')],
              ['overdue', p2p?.overdue, t('Vencidos', 'Overdue'), t('Fecha requerida anterior a hoy y sin entrega al cliente.', 'Required date before today and not delivered to the client.')],
              ['pending_client', p2p?.pending_client, t('Decisión cliente', 'Client decision'), t('Cotización enviada al cliente, en espera de su decisión.', 'Quote sent to the client, awaiting the decision.')],
              ['closed', p2p?.closed, t('Cerrados', 'Closed'), t('Con factura registrada (Factura y cierre).', 'With a recorded invoice (Invoice and closing).')]] },
          { id: 's2c', title: 'Service-to-Cash', icon: '🚛', iconBg: 'from-purple-600 to-pink-500 shadow-purple-500/25', top: 'from-purple-600 to-pink-500', pill: 'bg-purple-50 text-purple-700 border-purple-100', hover: 'hover:shadow-purple-500/10 hover:border-purple-100', bar: 'bg-gradient-to-r from-purple-600 to-pink-500', pctText: 'text-purple-700',
            subtitle: s2cSrc ? t(`Servicios Operativos · ${(s2cSrc.stage_names || []).length} etapas`, `Operational Services · ${(s2cSrc.stage_names || []).length} stages`) : t('Servicios Operativos', 'Operational Services'),
            badge: s2cSrc ? `${formatCount(s2cSrc.total)} ${t('servicio(s)', 'service(s)')}` : DASH, progress: s2cProgress(s2cSrc),
            kpis: [['open', s2cSrc?.open, t('Activos', 'Active'), t('Servicios sin completar, facturar ni cancelar.', 'Services not completed, invoiced or cancelled.')],
              ['pending_auth', s2cSrc?.pending_auth, t('Autorización pendiente', 'Pending authorization'), t('Servicios sin cancelar y sin autorización válida del cliente.', 'Non-cancelled services without a valid client authorization.')],
              ['overdue', s2cSrc?.overdue, t('Vencidos', 'Overdue'), t('Servicios activos con fecha requerida anterior a hoy.', 'Active services with a required date before today.')],
              ['invoiced', s2cSrc?.invoiced, t('Facturados', 'Invoiced'), t('Servicios con factura registrada.', 'Services with a recorded invoice.')]] },
        ].map(c => <div key={c.id} data-testid={`dash-${c.id}-card`} className={`bg-white rounded-2xl p-5 border border-slate-100 shadow-sm relative overflow-hidden flex flex-col justify-between space-y-4 hover:-translate-y-1.5 hover:shadow-xl ${c.hover} transition-all duration-300`}>
          <div className={`absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r ${c.top}`} />
          <div className="flex items-start justify-between gap-3 relative z-10"><div className="flex items-center gap-3 min-w-0"><div className={`w-11 h-11 shrink-0 rounded-2xl bg-gradient-to-br ${c.iconBg} text-white flex items-center justify-center shadow-md text-xl`} aria-hidden="true">{c.icon}</div>
            <div className="min-w-0"><h3 className="font-extrabold text-slate-900 text-base">{c.title}</h3><p data-testid={`dash-${c.id}-subtitle`} className="text-[11px] text-slate-500 font-medium">{c.subtitle}</p></div></div>
            <span data-testid={`dash-${c.id}-badge`} className={`${c.pill} font-extrabold text-[11px] px-3 py-1 rounded-full border shrink-0`}>{c.badge}</span></div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 relative z-10">
            {c.kpis.map(([key, n, label, help]) => <div key={key} data-testid={`dash-${c.id}-kpi`} data-key={key} data-value={n ?? ''} title={help} className="bg-slate-50/60 border border-slate-200/70 p-2.5 rounded-xl hover:bg-white transition-all">
              <p className="text-lg font-black text-slate-900 tabular-nums">{n0(n)}</p><p className="text-[10px] font-semibold text-slate-500 leading-tight">{label}</p></div>)}
          </div>
          <div className="relative z-10"><div className="flex justify-between items-center text-[11px] font-extrabold mb-1"><span className="text-slate-800">{t('Avance ponderado', 'Weighted progress')}</span><span data-testid={`dash-${c.id}-progress`} className={c.pctText}>{c.progress === null || c.progress === undefined ? DASH : `${c.progress}%`}</span></div>
            <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden"><div className={`${c.bar} h-full rounded-full transition-all duration-500`} style={{ width: `${c.progress || 0}%` }} /></div></div>
        </div>)}
      </div>

      {/* 5. SECCIÓN DE GRÁFICAS PROCURE-TO-PAY (22 dic 2026, imagen del original): 15 etapas del Flujo del Proceso y estado
          abiertos/vencidos/cerrados, con los conteos del servidor (analytics → p2p; mismo alcance que la tarjeta Procure-to-Pay).
          Lado a lado desde 1400 px; en pantallas menores «Estado» va debajo para que las 15 barras quepan sin desplazamiento. */}
      <div className="grid grid-cols-1 min-[87.5rem]:grid-cols-12 gap-6">
        <div data-testid="dash-p2p-distribution" className="min-[87.5rem]:col-span-8 bg-white rounded-3xl border border-slate-100 shadow-sm p-6 relative overflow-hidden flex flex-col justify-between">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-600 via-purple-600 to-rose-500" />
          <div className="flex items-center justify-between mb-2 gap-3"><div><h3 className="text-base font-black text-slate-900">{t(`Distribución Procure-to-Pay · ${p2p?.stage_count ?? 15} etapas`, `Procure-to-Pay Distribution · ${p2p?.stage_count ?? 15} stages`)}</h3>
            <p className="text-xs text-slate-500 font-medium mt-0.5">{t('Incluye estrategia y lotificación por partida antes de las RFQ a proveedores.', 'Includes strategy and lot planning by line item before supplier RFQs.')}</p></div>
            <span data-testid="dash-p2p-distribution-badge" className="px-3 py-1 bg-blue-50 text-blue-700 font-extrabold text-[11px] rounded-full border border-blue-100 shrink-0">{n0(p2p?.total)} {t('procesos P2P', 'P2P processes')}</span></div>
          <div className="pt-6 pb-2 flex items-end justify-between gap-1 sm:gap-1.5 overflow-x-auto">
            {p2pBars.map(b => <div key={b.i} data-testid="dash-p2p-stage" data-index={b.i} data-value={b.known ? b.n : ''} title={`${b.i + 1}. ${b.name}: ${b.known ? formatCount(b.n) : DASH}`} className="flex flex-col items-center group flex-1 basis-0 min-w-[30px]">
              <span className="text-xs font-black text-slate-900 mb-1.5 tabular-nums">{b.known ? formatCount(b.n) : DASH}</span>
              <div className="w-full h-40 flex items-end px-0.5"><div className={`w-full bg-gradient-to-b ${b.color} rounded-lg shadow-sm transition-all duration-500 group-hover:brightness-110`} style={{ height: `${b.height}%` }} /></div>
              <div className="mt-2.5 flex flex-col items-center gap-1 min-h-[44px] w-full"><div className={`w-6 h-6 rounded-full bg-gradient-to-b ${b.color} text-white text-[10px] font-extrabold flex items-center justify-center shadow-sm ring-2 ring-white`}>{b.i + 1}</div><span className="text-[9px] xl:text-[9.5px] font-bold text-slate-700 text-center leading-tight hyphens-manual break-normal w-full">{b.label}</span></div>
            </div>)}
          </div>
          {p2p?.unmapped > 0 && <p data-testid="dash-p2p-unmapped" className="text-[10px] text-slate-400">{t(`${formatCount(p2p.unmapped)} requisición(es) desde historial o con cambio controlado: etapa pendiente de equivalencia.`, `${formatCount(p2p.unmapped)} history-based or controlled-change requisition(s): stage equivalence pending.`)}</p>}
        </div>
        <div data-testid="dash-p2p-status" className="min-[87.5rem]:col-span-4 bg-white rounded-3xl border border-slate-100 shadow-sm p-6 relative overflow-hidden flex flex-col justify-between">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-600 via-purple-600 to-rose-500" />
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-3"><div><h3 className="text-base font-black text-slate-900">{t('Estado Procure-to-Pay', 'Procure-to-Pay Status')}</h3>
              <p data-testid="dash-p2p-status-subtitle" className="text-xs text-slate-500 font-medium mt-0.5" title={t(`Abiertos en tiempo y vencidos: requisiciones en las ${p2pState.openStages} etapas anteriores a «Factura y cierre». Factura/cierre: con factura registrada.`, `Open on time and overdue: requisitions in the ${p2pState.openStages} stages before «Invoice and closing». Invoice/closing: with a recorded invoice.`)}>{t(`Abiertos, vencidos y cerrados en las ${p2pState.openStages} etapas.`, `Open, overdue and closed across the ${p2pState.openStages} stages.`)}</p></div>
              <div className="w-10 h-10 rounded-xl bg-pink-50 text-pink-600 flex items-center justify-center shrink-0"><Target className="w-5 h-5" /></div></div>
            <div className="flex flex-col sm:flex-row min-[87.5rem]:flex-col 2xl:flex-row items-center justify-center 2xl:justify-between gap-6 min-[87.5rem]:gap-4 2xl:gap-6 py-2">
              <div className="relative w-32 h-32 2xl:w-36 2xl:h-36 flex items-center justify-center shrink-0">
                <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36" aria-hidden="true">
                  <circle cx="18" cy="18" r="15.9155" fill="none" strokeWidth="4.5" className="text-slate-100" stroke="currentColor" />
                  {p2pState.parts.map(s => s.p > 0 && <circle key={s.key} cx="18" cy="18" r="15.9155" fill="none" strokeWidth="4.5" className={P2P_STATUS_STYLE[s.key][0]} stroke="currentColor" strokeDasharray={`${s.p} ${100 - s.p}`} strokeDashoffset={-s.off} />)}
                </svg>
                <div className="absolute flex flex-col items-center justify-center text-center"><span data-testid="dash-p2p-status-total" className="text-2xl font-black text-slate-900 leading-none">{n0(p2p?.total)}</span><span className="text-[8px] font-extrabold text-slate-400 uppercase tracking-tight mt-0.5">PROCURE-TO-PAY</span></div>
              </div>
              <div className="w-full sm:max-w-sm 2xl:max-w-none space-y-2">
                {p2pState.parts.filter(s => s.key !== 'unmapped' || s.n > 0).map(s => <div key={s.key} data-testid="dash-p2p-status-row" data-key={s.key} data-value={p2p ? s.n : ''} title={P2P_STATUS_STYLE[s.key][3]} className="flex items-center justify-between gap-2 p-2.5 bg-slate-50/80 rounded-xl border border-slate-100"><div className="flex items-center gap-2"><span className={`w-2.5 h-2.5 rounded-full ${P2P_STATUS_STYLE[s.key][1]} inline-block`} /><span className="text-[11px] 2xl:text-xs font-bold text-slate-700 whitespace-nowrap">{P2P_STATUS_STYLE[s.key][2]}</span></div><span className="text-xs font-black text-slate-900 tabular-nums">{n0(p2p ? s.n : null)}</span></div>)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 6. EMBUDO, VALOR Y PROVEEDORES (22 dic 2026, imagen del original): documentos del abastecimiento (analytics → funnel),
          importes por moneda con el selector MXN/USD (cotizaciones, Service Fee, OC, servicios y facturación) y ranking top 5 de
          proveedores por puntaje de actividad (RFQ + 2 × ofertas + 3 × adjudicaciones). Tres columnas desde 1696 px (los importes
          completos caben); de 1280 a 1695 px Embudo y Valor lado a lado y Proveedores a lo ancho; en pantallas menores, una columna. */}
      <div className="grid grid-cols-1 xl:grid-cols-2 min-[106rem]:grid-cols-3 gap-6">
        <Panel accent="from-blue-600 via-purple-600 to-pink-500" title={t('Embudo comercial', 'Sales funnel')} subtitle={t('Documentos generados durante el abastecimiento.', 'Documents generated during procurement.')} icon="📈" bigIcon>
          {funnel.rows.some(r => r.n !== null) ? <div data-testid="dash-funnel" className="space-y-3.5 pt-3">
            {funnel.rows.map(r => <div key={r.key} data-testid="dash-funnel-row" data-key={r.key} data-value={r.n ?? ''} title={r.help} className="grid grid-cols-[minmax(0,42%)_1fr_2.5rem] items-center gap-3">
              <span className="text-[11px] font-semibold text-slate-600 truncate">{r.label}</span>
              <div className="bg-slate-100 h-2.5 rounded-full overflow-hidden"><div className="bg-gradient-to-r from-purple-600 to-blue-500 h-full rounded-full transition-all duration-500" style={{ width: `${funnel.max && r.n ? Math.max(2, r.n * 100 / funnel.max) : 0}%` }} /></div>
              <span className="text-xs font-black text-slate-800 text-right tabular-nums">{r.n === null ? DASH : formatCount(r.n)}</span></div>)}
          </div> : <Pending tall text={t('Sin documentos registrados.', 'No recorded documents.')} />}
        </Panel>
        <Panel accent="from-blue-600 via-purple-600 to-pink-500" title={t('Valor económico integral', 'Comprehensive economic value')} subtitle={t('Cotización, Service Fee, OC, servicios y facturación.', 'Quote, Service Fee, PO, services and invoicing.')}
          right={<div className="flex items-center gap-2 shrink-0">
            {money.currencies.length > 1 ? <select data-testid="dash-value-currency" aria-label={t('Moneda', 'Currency')} value={cur} onChange={e => setCurrency(e.target.value)} className="border border-slate-200 rounded-lg text-xs font-bold text-slate-700 px-2 py-1.5 bg-white">{money.currencies.map(c => <option key={c}>{c}</option>)}</select>
              : cur ? <span data-testid="dash-value-currency" className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-bold text-slate-600">{cur}</span> : null}
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold text-lg shadow-sm" aria-hidden="true">💰</div></div>}>
          {cur ? (() => {
            const bars = [['quotes', t('Cotizaciones', 'Quotes'), m.quotes, 'from-blue-500 to-slate-800', t('Última versión de cada cotización al cliente.', 'Latest version of each client quote.')],
              ['fee', t('Service Fee', 'Service Fee'), m.fee, 'from-purple-500 to-slate-800', t('Service Fee de la última versión de cada cotización al cliente.', 'Service Fee of the latest version of each client quote.')],
              ['po', t('OC', 'PO'), m.po, 'from-orange-500 to-slate-800', t('Última versión de cada orden de compra a proveedor.', 'Latest version of each supplier purchase order.')],
              ['services', t('Servicios', 'Services'), m.services, 'from-teal-500 to-slate-800', t('Precio de los Servicios Operativos no cancelados.', 'Price of non-cancelled operational services.')],
              ['invoices', t('Facturación', 'Invoicing'), m.invoices, 'from-rose-500 to-slate-800', t('Facturas no canceladas ni eliminadas.', 'Invoices not cancelled or deleted.')]];
            const max = Math.max(0, ...bars.map(b => b[2]?.amount || 0));
            return <div data-testid="dash-value" className="pt-6 pb-1 flex items-end justify-around gap-2">
              {bars.map(([key, label, x, color, help]) => { const amount = x?.amount || 0; return <div key={key} data-testid="dash-value-bar" data-key={key} data-value={amount} title={`${label}: ${help}${x ? ` ${t(`${formatCount(x.documents)} documento(s).`, `${formatCount(x.documents)} document(s).`)}` : ''}`} className="flex flex-col items-center flex-1 min-w-0">
                <span className={`${formatAmount(amount, cur, activeLang).length > 12 ? 'text-[10px]' : 'text-[11px]'} font-black text-slate-900 mb-1.5 truncate max-w-full tabular-nums`}>{formatAmount(amount, cur, activeLang)}</span>
                <div className="w-full h-36 flex items-end justify-center px-0.5"><div className={`w-full bg-gradient-to-b ${color} rounded-xl shadow-sm transition-all duration-500`} style={{ height: `${max && amount ? Math.max(4, amount * 100 / max) : 3}%` }} /></div>
                <span className="text-[11px] font-bold text-slate-700 mt-2.5 text-center w-full truncate">{label}</span></div>; })}
            </div>;
          })() : <Pending tall text={t('Sin importes registrados.', 'No recorded amounts.')} />}
          {data.services?.value_without_currency > 0 && <p data-testid="dash-value-nocurrency" className="text-[10px] text-slate-400 mt-2">{t(`${formatCount(data.services.value_without_currency)} servicio(s) sin moneda registrada no se suman en Servicios.`, `${formatCount(data.services.value_without_currency)} service(s) without a recorded currency are not added to Services.`)}</p>}
        </Panel>
        <Panel className="xl:col-span-2 min-[106rem]:col-span-1" accent="from-blue-600 via-purple-600 to-pink-500" title={t('Proveedores con mayor actividad', 'Most active suppliers')} subtitle={t('Participación por RFQ, ofertas y adjudicaciones.', 'Participation via RFQs, offers and awards.')} icon="🏆" iconBg="bg-amber-50 text-amber-600" bigIcon>
          {ranking.length ? <div data-testid="dash-suppliers" className="space-y-2.5">
            {ranking.map(x => <div key={x.id || x.name} data-testid="dash-supplier-row" data-rank={x.rank} data-score={x.score} className="flex items-center gap-3 p-3 rounded-2xl border border-slate-100 bg-gradient-to-r from-white to-slate-50/70 hover:shadow-sm transition-shadow">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white text-xs font-black flex items-center justify-center shadow-sm shrink-0">{x.rank}</div>
              <div className="min-w-0 flex-1"><p className="text-[12px] font-black text-slate-900 uppercase truncate" title={x.name}>{x.name}</p>
                <p className="text-[10px] font-medium text-slate-500 truncate">{t(`${formatCount(x.rfqs)} RFQ · ${formatCount(x.quotes)} oferta(s) · ${formatCount(x.awards)} adjudicación(es)`, `${formatCount(x.rfqs)} RFQ · ${formatCount(x.quotes)} offer(s) · ${formatCount(x.awards)} award(s)`)}</p></div>
              <span className="text-lg font-black text-blue-600 tabular-nums shrink-0" title={t('Puntaje de actividad: RFQ + 2 × ofertas + 3 × adjudicaciones.', 'Activity score: RFQs + 2 × offers + 3 × awards.')}>{formatCount(x.score)}</span>
            </div>)}
          </div> : <Pending tall text={t('Sin RFQ, ofertas ni adjudicaciones.', 'No RFQs, offers or awards.')} />}
        </Panel>
      </div>

      {/* 7. SECCIÓN: ANALÍTICA AMPLIADA (22 dic 2026, pedido del usuario con la imagen del original: seis tarjetas 🚛 🧭 💼 ✅ 🧾 🚨
          con cifras reales de analytics/overview → services, service_fee, financial, invoice_status y p2p). */}
      <div className="space-y-4 pt-4">
        <div className="flex items-center justify-between gap-3"><div><h2 className="text-xl font-black text-slate-900">{t('Analítica ampliada', 'Augmented analytics')}</h2><p className="text-xs text-slate-500 font-medium">{t('Compras, servicios, cotizaciones, Service Fee, autorizaciones, margen y cierre comercial.', 'Purchasing, services, quotes, service fee, authorizations, margin and commercial closing.')}</p></div>
          {/* Aviso técnico oculto (21 dic 2026, pedido del usuario: sin detalles técnicos en la interfaz). */}
          {/* <span className="px-3 py-1 bg-indigo-50 text-indigo-700 font-extrabold text-[11px] rounded-full border border-indigo-100 shrink-0">MariaDB</span> */}</div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          <Panel accent="from-purple-500 via-pink-500 to-rose-500" title={t('Servicios Operativos', 'Operational Services')} subtitle={t('Portafolio Service-to-Cash', 'Service-to-Cash Portfolio')} icon="🚛" iconBg="bg-purple-50 text-purple-600" bigIcon>
            {svc ? <>
              <div data-testid="dash-services" className="grid grid-cols-2 gap-3">
                <MiniStat data-testid="dash-ax-stat" data-key="services" data-value={svc.total} value={formatCount(svc.total)} label={t('Servicios', 'Services')} size="text-lg" />
                <MiniStat data-testid="dash-ax-stat" data-key="active" data-value={svc.open} value={formatCount(svc.open)} label={t('Activos', 'Active')} size="text-lg" hint={t('Servicios abiertos: sin completar, facturar ni cancelar.', 'Open services: not completed, invoiced or cancelled.')} />
                <MiniStat data-testid="dash-ax-stat" data-key="revenue" data-value={svc.price} value={svc.total ? formatAmount(svc.price, svc.currency || 'MXN', activeLang) : DASH} label={t('Ingresos', 'Revenue')} size={amountSize(svc.total ? formatAmount(svc.price, svc.currency || 'MXN', activeLang) : DASH)} hint={t('Precio de los servicios en la moneda principal (la de más servicios), como el Panel ejecutivo de Servicios Operativos.', 'Service price in the main currency (the one with the most services), as in the Operational Services executive panel.')} />
                <MiniStat data-testid="dash-ax-stat" data-key="margin" data-value={svc.marginPct} value={svc.total ? `${svc.marginPct}%` : DASH} label={t('Margen bruto', 'Gross margin')} tone={svc.margin < 0 ? 'text-rose-600' : 'text-slate-900'} size="text-lg" hint={t('(Ingresos − costo) / ingresos, en la moneda principal.', '(Revenue − cost) / revenue, in the main currency.')} />
              </div>
              {svcTypes.rows.length > 0 && <div data-testid="dash-service-types" className="space-y-2.5 mt-4">{svcTypes.rows.map(x => <div key={x.label} data-testid="dash-service-type" data-value={x.n} className="grid grid-cols-[minmax(0,42%)_1fr_2rem] items-center gap-3">
                  <span className="text-[11px] font-semibold text-slate-700 truncate" title={x.label}>{x.label}</span>
                  <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-purple-600 to-pink-500 transition-all duration-500" style={{ width: `${svcTypes.max ? Math.max(2, (x.n * 100) / svcTypes.max) : 0}%` }} /></div>
                  <span className="text-xs font-black text-slate-800 text-right tabular-nums">{formatCount(x.n)}</span>
                </div>)}
                {svcTypes.more > 0 && <p className="text-[10px] text-slate-400">{t(`y ${formatCount(svcTypes.more)} tipo(s) más.`, `and ${formatCount(svcTypes.more)} more type(s).`)}</p>}</div>}
              {svc.otherCurrencies?.length > 0 && <p className="text-[10px] text-slate-400 mt-2">{t(`Importes en ${svc.currency || 'moneda principal'}; también hay servicios en ${svc.otherCurrencies.join(', ')} (no se suman).`, `Amounts in ${svc.currency || 'main currency'}; there are also services in ${svc.otherCurrencies.join(', ')} (not added).`)}</p>}
            </> : <Pending tall text={t('Sin datos de servicios.', 'No service data.')} />}
          </Panel>
          <Panel accent="from-blue-500 via-indigo-500 to-purple-600" title={t('Service-to-Cash · 8 etapas', 'Service-to-Cash · 8 stages')} subtitle={t('Distribución operativa actual', 'Current operational distribution')} icon="🧭" iconBg="bg-sky-50 text-sky-600" bigIcon>
            {s2cBox.length ? <div className="@container">
              <div data-testid="dash-s2c" className="grid grid-cols-2 @[17rem]:grid-cols-4 @md:grid-cols-8 gap-1.5 @md:gap-1">
                {s2cBox.map(b => <div key={b.index} data-testid="dash-s2c-box" data-index={b.index} data-value={b.n} title={`${b.index + 1}. ${b.name}`} className="bg-white border border-slate-200 rounded-xl px-1 @md:px-0 py-2.5 text-center min-w-0 shadow-sm">
                  <p className={`text-base font-black tabular-nums ${b.color}`}>{formatCount(b.n)}</p>
                  <p data-testid="dash-s2c-box-label" className="text-[9px] @[17rem]:text-[8px] @md:text-[7px] leading-tight font-semibold text-slate-500 mt-1">{b.index + 1}. {b.short}</p>
                </div>)}
              </div>
              <div className="mt-5" data-testid="dash-s2c-weighted" data-value={s2cProgress(data?.services) ?? ''}>
                <div className="flex items-center justify-between text-[11px] font-extrabold text-slate-800"><span>{t('Avance ponderado', 'Weighted progress')}</span><span>{s2cProgress(data?.services) === null ? DASH : `${s2cProgress(data?.services)}%`}</span></div>
                <div className="h-2.5 bg-slate-100 rounded-full mt-1.5 overflow-hidden" title={t('Promedio de la etapa de cada servicio: 1. Solicitud = 0 % y 8. Factura = 100 %.', 'Average stage of each service: 1. Request = 0% and 8. Invoice = 100%.')}><div className="h-full rounded-full bg-gradient-to-r from-cyan-600 via-blue-500 to-purple-600 transition-all duration-500" style={{ width: `${s2cProgress(data?.services) || 0}%` }} /></div>
              </div>
              {svc?.cancelled > 0 && <p className="text-[10px] text-slate-400 mt-2">{t(`${formatCount(svc.cancelled)} servicio(s) cancelado(s) fuera de las etapas.`, `${formatCount(svc.cancelled)} cancelled service(s) outside the stages.`)}</p>}
            </div> : <Pending tall text={t('Sin datos de servicios.', 'No service data.')} />}
          </Panel>
          <Panel accent="from-purple-500 to-pink-500" title={t('Cotización + Service Fee', 'Quote + Service Fee')} subtitle={t('Seguimiento comercial al cliente', 'Commercial follow-up with the client')} icon="💼" iconBg="bg-pink-50 text-pink-600" bigIcon>
            <div data-testid="dash-quote-fee" className="grid grid-cols-2 gap-3">
              <MiniStat data-testid="dash-ax-stat" data-key="quotes" data-value={fee?.versions ?? ''} value={n0(fee?.versions)} label={t('Cotizaciones', 'Quotes')} size="text-lg" hint={t('Cotizaciones al cliente (su versión más reciente).', 'Client quotes (latest version).')} />
              <MiniStat data-testid="dash-ax-stat" data-key="approved" data-value={fee?.approved ?? ''} value={n0(fee?.approved)} label={t('Aprobadas', 'Approved')} size="text-lg" hint={t('Aprobadas por el cliente.', 'Approved by the client.')} />
              <MiniStat data-testid="dash-ax-stat" data-key="with_fee" data-value={fee?.with_fee ?? ''} value={n0(fee?.with_fee)} label={t('Con Service Fee', 'With Service Fee')} size="text-lg" />
              <MiniStat data-testid="dash-ax-stat" data-key="pending_client" data-value={fee?.pending_client ?? ''} value={n0(fee?.pending_client)} label={t('Pendiente cliente', 'Pending client')} size="text-lg" hint={t('Enviadas al cliente sin decisión (incluye vencidas sin decisión).', 'Sent to the client without a decision (includes expired ones).')} />
              <MiniStat data-testid="dash-ax-stat" data-key="fee_amount" data-value={m.fee?.amount ?? 0} value={fee && cur ? formatAmount(m.fee?.amount || 0, cur, activeLang) : DASH} label={t('Service Fee acumulado', 'Accrued service fee')} tone="text-purple-600" size={amountSize(fee && cur ? formatAmount(m.fee?.amount || 0, cur, activeLang) : DASH)} />
              <MiniStat data-testid="dash-ax-stat" data-key="quoted" data-value={m.quotes?.amount ?? 0} value={m.quotes ? formatAmount(m.quotes.amount, cur, activeLang) : DASH} label={t('Valor cotizado total', 'Total quoted value')} tone="text-purple-600" size={amountSize(m.quotes ? formatAmount(m.quotes.amount, cur, activeLang) : DASH)} />
            </div>
            {money.currencies.length > 1 && <p className="text-[10px] text-slate-400 mt-2">{t(`Importes en ${cur}; cambia la moneda en «Valor económico integral».`, `Amounts in ${cur}; change the currency in «Integrated economic value».`)}</p>}
          </Panel>
          <Panel accent="from-emerald-500 to-teal-600" title={t('Autorizaciones y controles', 'Authorizations and controls')} subtitle={t('Compuertas comerciales y documentales', 'Commercial and documentary gateways')} icon="✅" iconBg="bg-emerald-50 text-emerald-600" bigIcon>
            <div data-testid="dash-controls" className="grid grid-cols-2 gap-3">
              <MiniStat data-testid="dash-ax-stat" data-key="services_authorized" data-value={svc?.authorized ?? ''} value={svc ? formatCount(svc.authorized) : DASH} label={t('Servicios autorizados', 'Authorized services')} size="text-lg" hint={t('Servicios no cancelados con autorización comercial válida o de emergencia.', 'Non-cancelled services with a valid or emergency commercial authorization.')} />
              <MiniStat data-testid="dash-ax-stat" data-key="pending_auth" data-value={data?.services?.pending_auth ?? ''} value={n0(data?.services?.pending_auth)} label={t('Autorización pendiente', 'Pending authorization')} size="text-lg" hint={t('Servicios no cancelados sin autorización válida.', 'Non-cancelled services without a valid authorization.')} />
              <MiniStat data-testid="dash-ax-stat" data-key="in_review" data-value={fee?.in_review ?? ''} value={n0(fee?.in_review)} label={t('Cotizaciones en revisión', 'Quotes in review')} size="text-lg" hint={t('Cotizaciones al cliente en borrador o en revisión interna, aún sin autorizar.', 'Client quotes in draft or internal review, not yet authorized.')} />
              <MiniStat data-testid="dash-ax-stat" data-key="po" data-value={poDocs} value={formatCount(poDocs)} label={t('OC registradas', 'Registered PO')} size="text-lg" hint={t('Órdenes de compra ligadas a requisiciones (su versión más reciente).', 'Purchase orders linked to requisitions (latest version).')} />
            </div>
          </Panel>
          <Panel accent="from-amber-500 via-rose-500 to-red-600" title={t('Facturación y cierre', 'Invoicing and closing')} subtitle={t('Cierre comercial de ambas rutas', 'Commercial closure of both routes')} icon="🧾" iconBg="bg-orange-50 text-orange-600" bigIcon>
            <div data-testid="dash-closing" className="grid grid-cols-2 gap-3">
              <MiniStat data-testid="dash-ax-stat" data-key="invoices" data-value={data?.invoice_status?.documents ?? ''} value={n0(data?.invoice_status?.documents)} label={t('Facturas', 'Invoices')} size="text-lg" hint={t('Facturas registradas, sin canceladas ni eliminadas.', 'Recorded invoices, excluding cancelled or deleted ones.')} />
              <MiniStat data-testid="dash-ax-stat" data-key="paid" data-value={data?.invoice_status?.paid ?? ''} value={n0(data?.invoice_status?.paid)} label={t('Pagadas', 'Paid')} size="text-lg" hint={t('Facturas con estatus «Pagada».', 'Invoices with the «Paid» status.')} />
              <MiniStat data-testid="dash-ax-stat" data-key="pending" data-value={data?.invoice_status?.pending ?? ''} value={n0(data?.invoice_status?.pending)} label={t('Pendientes', 'Pending')} size="text-lg" hint={data?.invoice_status ? t(`Facturas sin pagar; ${formatCount(data.invoice_status.overdue)} vencida(s).`, `Unpaid invoices; ${formatCount(data.invoice_status.overdue)} overdue.`) : undefined} />
              <MiniStat data-testid="dash-ax-stat" data-key="services_invoiced" data-value={svc?.invoiced ?? ''} value={svc ? formatCount(svc.invoiced) : DASH} label={t('Servicios facturados', 'Invoiced services')} size="text-lg" hint={t('Servicios Operativos con factura registrada.', 'Operational services with a recorded invoice.')} />
            </div>
          </Panel>
          <Panel accent="from-rose-500 via-orange-500 to-amber-500" title={t('Riesgos transversales', 'Cross-cutting risks')} subtitle={t('Prioridades de compra y servicios', 'Purchasing priorities and services')} icon="🚨" iconBg="bg-rose-50 text-rose-600" bigIcon>
            {(() => {
              const risks = [
                ['p2p_overdue', p2p?.overdue, 'rose', t(`${formatCount(p2p?.overdue)} requisición(es) vencida(s) en Procure-to-Pay.`, `${formatCount(p2p?.overdue)} overdue requisition(s) in Procure-to-Pay.`)],
                ['services_overdue', data?.services?.overdue, 'rose', t(`${formatCount(data?.services?.overdue)} servicio(s) con fecha requerida vencida.`, `${formatCount(data?.services?.overdue)} service(s) past their required date.`)],
                ['pending_client', fee?.pending_client, 'purple', t(`${formatCount(fee?.pending_client)} cotización(es) pendientes de decisión del cliente.`, `${formatCount(fee?.pending_client)} quote(s) awaiting the client's decision.`)],
                ['provisional', opsReady ? prov.overdue : 0, 'amber', t(`${formatCount(prov.overdue)} solicitud(es) provisional(es) con regularización vencida.`, `${formatCount(prov.overdue)} provisional request(s) with overdue regularization.`)],
                ['critical', opsReady ? prio.urgent : 0, 'rose', t(`${formatCount(prio.urgent)} requisición(es) crítica(s).`, `${formatCount(prio.urgent)} critical requisition(s).`), t('Prioridad: ', 'Priority: ')],
              ].filter(r => Number(r[1]) > 0);
              const tone = { rose: 'bg-rose-50/70 border-l-rose-500', purple: 'bg-purple-50/70 border-l-purple-500', amber: 'bg-amber-50/70 border-l-amber-500' };
              return <div data-testid="dash-risks" className="space-y-3">
                {risks.map(([key, n, c, text, lead]) => <div key={key} data-testid="dash-risk" data-key={key} data-value={n} className={`p-3 ${tone[c]} border-l-4 rounded-r-2xl border border-slate-100 text-[11px] font-medium text-slate-700`}><strong className="text-slate-900 font-extrabold">{lead || t('Atención: ', 'Attention: ')}</strong>{text}</div>)}
                {!risks.length && data && <div className="p-3 bg-emerald-50/60 border border-emerald-100/80 rounded-xl text-[11px] font-medium text-emerald-800">{t('Sin riesgos detectados con las reglas actuales.', 'No risks detected with current rules.')}</div>}
                <SourceState state={ops} t={t} />
              </div>;
            })()}
          </Panel>
        </div>
      </div>

      {/* 8. SECCIÓN: ALERTAS, MOVIMIENTOS Y CICLO */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pt-4">
        <Panel accent="from-rose-500 to-pink-600" title={t('Alertas inteligentes', 'Smart alerts')} subtitle={t('Prioridades y desviaciones que requieren atención.', 'Priorities and deviations that require attention.')} icon="🚨" iconBg="bg-rose-50 text-rose-600" bigIcon>
          <SourceState state={ops} t={t} />
          {opsReady && <div className="space-y-2 max-h-[350px] overflow-y-auto pr-1">
            {alertList.items.map(a => <div key={a.id} className={`p-3 rounded-2xl border text-xs font-semibold leading-relaxed ${a.type === 'danger' ? 'bg-rose-50/50 border-rose-100/80 border-l-4 border-l-rose-500 text-slate-700' : 'bg-amber-50/50 border-amber-100/80 border-l-4 border-l-amber-500 text-slate-700'}`}>
              {a.kind === 'need' ? t(`${a.folio} venció hace ${a.days} día(s).`, `${a.folio} expired ${a.days} day(s) ago.`) : t(`${a.folio}: regularización vencida hace ${a.days} día(s).`, `${a.folio}: regularization overdue by ${a.days} day(s).`)}
              <span className="block text-[10px] font-medium text-slate-400 truncate">{a.client}</span>
            </div>)}
            {alertList.total > alertList.items.length && <p className="text-[10px] text-slate-400">{t(`Mostrando ${alertList.items.length} de ${alertList.total}.`, `Showing ${alertList.items.length} of ${alertList.total}.`)}</p>}
            {!alertList.total && <Pending text={t('Sin alertas con las reglas actuales.', 'No alerts with current rules.')} />}
          </div>}
        </Panel>
        <Panel accent="from-blue-500 to-indigo-600" title={t('Últimos movimientos', 'Latest moves')} subtitle={t('Trazabilidad reciente del sistema.', 'Recent system traceability.')} icon="🕒" iconBg="bg-blue-50 text-blue-600" bigIcon>
          <SourceState state={ops} t={t} />
          {opsReady && (moves.length ? <div className="max-h-[350px] overflow-y-auto pr-1 py-1">
            {moves.map(item => <div key={item.id} className="grid grid-cols-[64px_1fr] gap-3">
              <span className="text-[9px] font-bold text-slate-400 text-right leading-tight pt-0.5">{formatUtc(item.at, isEn)}</span>
              <div className="relative border-l-2 border-blue-600 pl-4 pb-4"><span className="absolute -left-[5px] top-1 w-2 h-2 rounded-full bg-blue-600" />
                <p className="text-xs font-black text-slate-900 leading-tight break-words">{item.created ? t('Alta / creación', 'Creation') : t('Actualización', 'Update')} · {item.folio}</p>
                <p className="text-[11px] font-medium text-slate-500 leading-snug mt-0.5">{item.client} · {stageName(item.stage ?? -1)}</p></div>
            </div>)}
          </div> : <Pending text={t('Sin movimientos.', 'No activity.')} />)}
        </Panel>
        <Panel accent="from-indigo-600 via-purple-600 to-pink-500" title={t('Avance del ciclo', 'Cycle progress')} subtitle={t('Promedio de avance de las requisiciones.', 'Average progress of requisitions.')} icon="🚀" iconBg="bg-purple-50 text-purple-600" bigIcon>
          <SourceState state={ops} t={t} />
          {opsReady && <>
            <div className="mb-6"><span className="text-4xl font-black text-blue-600 tracking-tight">{avg === null ? DASH : `${avg}%`}</span>
              <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden mt-2"><div className="bg-gradient-to-r from-blue-600 via-purple-600 to-pink-500 h-full rounded-full" style={{ width: `${avg || 0}%` }} /></div></div>
            <div className="space-y-2 pt-1 border-t border-slate-100">
              {[['Procure-to-Pay', (p2p?.progress ?? avg) === null ? DASH : `${p2p?.progress ?? avg}%`], ['Service-to-Cash', s2cProgress(data?.services) === null ? DASH : `${s2cProgress(data?.services)}%`], [t('Service fee aplicado', 'Applied service fee'), fee && fee.versions ? `${pct(fee.with_fee, fee.versions)}%` : DASH], [t('Cerradas (factura)', 'Closed (invoice)'), `${pct(status.closed, status.total)}%`]].map(([label, val]) =>
                <div key={label} className="flex items-center justify-between text-xs py-1 border-b border-slate-50"><span className="text-slate-500 font-medium">{label}</span><span className="font-black text-slate-900">{val}</span></div>)}
            </div>
          </>}
        </Panel>
      </div>

      {/* 9. RESUMEN OPERATIVO GENERAL (GRID 5x2) */}
      <div className="pt-4">
        <div className="mb-4"><h2 className="text-xl font-black text-slate-900">{t('Resumen operativo general', 'General operational summary')}</h2><p className="text-xs text-slate-500 font-medium">{t('Métricas globales de clientes, proveedores y flujo de abastecimiento.', 'Global metrics for customers, suppliers, and supply flow.')}</p></div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
          {[
            [t('Clientes activos', 'Active clients'), activeCount(cats.clients) ?? DASH, t(`${formatCount(data.catalogs?.clients)} registrados`, `${formatCount(data.catalogs?.clients)} registered`), '🏢', 'border-t-blue-500', 'bg-blue-100/60', 'bg-blue-100/40'],
            [t('Proveedores activos', 'Active suppliers'), activeCount(cats.suppliers, SUPPLIER_ACTIVE_CODES) ?? DASH, t(`${formatCount(data.catalogs?.suppliers)} registrados`, `${formatCount(data.catalogs?.suppliers)} registered`), '🚚', 'border-t-teal-500', 'bg-teal-100/60', 'bg-teal-100/40'],
            [t('Con RFQ', 'With RFQ'), formatCount(summary.with_rfq), t('Requisiciones con solicitud de cotización', 'Requisitions with quotation request'), '📨', 'border-t-purple-600', 'bg-purple-100/60', 'bg-purple-100/40'],
            [t('Con oferta', 'With offer'), formatCount(summary.with_supplier_quote), t('Cotizaciones de proveedores', 'Supplier quotes'), '📊', 'border-t-blue-500', 'bg-blue-100/60', 'bg-blue-100/40'],
            [t('Cotizaciones al cliente', 'Client quotes'), formatCount(summary.with_customer_quote), t(`${formatCount(cq)} versión(es)`, `${formatCount(cq)} version(s)`), '🧮', 'border-t-pink-500', 'bg-rose-100/60', 'bg-rose-100/40'],
            [t('Órdenes de compra', 'Purchase orders'), formatCount(summary.with_purchase_order), t(`${formatCount(poDocs)} OC registradas`, `${formatCount(poDocs)} recorded PO`), '🛒', 'border-t-orange-500', 'bg-orange-100/60', 'bg-orange-100/40'],
            [t('Recepciones', 'Receipts'), formatCount(summary.with_receipt), t(`${formatCount(summary.with_delivery)} con entrega`, `${formatCount(summary.with_delivery)} delivered`), '📦', 'border-t-emerald-600', 'bg-emerald-100/60', 'bg-emerald-100/40'],
            [t('Facturas', 'Invoices'), formatCount(summary.with_invoice), data?.invoice_status ? t(`${formatCount(data.invoice_status.documents)} factura(s) · ${formatCount(data.invoice_status.paid)} pagada(s)`, `${formatCount(data.invoice_status.documents)} invoice(s) · ${formatCount(data.invoice_status.paid)} paid`) : DASH, '📋', 'border-t-rose-600', 'bg-rose-100/60', 'bg-rose-100/40'],
            [t('Entregas aceptadas', 'Accepted deliveries'), v(status.delivered), t('Aceptación del cliente', 'Client acceptance'), '🤝', 'border-t-teal-700', 'bg-teal-100/60', 'bg-teal-100/40'],
            [t('Procesos vencidos', 'Overdue processes'), v(status.overdue), t('Requieren seguimiento', 'Require follow-up'), '⏰', 'border-t-red-600', 'bg-rose-100/60', 'bg-rose-100/40'],
          ].map(([title, value, subtitle, emoji, border, badge, circle]) => <div key={title} className={`bg-white rounded-2xl p-4 border border-slate-100 shadow-xs relative overflow-hidden flex flex-col justify-between border-t-4 ${border} hover:shadow-md transition-all duration-300 min-h-[125px]`}>
            <div className="flex items-start justify-between gap-2 z-10"><span className="text-xs font-bold text-slate-800 leading-tight">{title}</span><div className={`w-8 h-8 rounded-xl ${badge} flex items-center justify-center text-sm shrink-0 shadow-xs`}>{emoji}</div></div>
            <div className="space-y-0.5 mt-2 z-10"><p className="text-2xl font-black text-slate-900 tracking-tight leading-none tabular-nums">{typeof value === 'number' ? formatCount(value) : value}</p><p className="text-[10px] font-medium text-slate-400">{subtitle}</p></div>
            <div className={`absolute -bottom-5 -right-5 w-20 h-20 ${circle} rounded-full blur-sm pointer-events-none`} />
          </div>)}
        </div>
      </div>

      {/* 10. PRIORIDAD, ACTIVIDAD, CONVERSIÓN, CIERRES, PIPELINE Y ESTATUS DE FACTURACIÓN (23 dic 2026, pedido del usuario con la
          imagen del original; emojis ⚡ 👥 🧾 ✅ 💵 🧮). Cifras reales: prioridad y actividad de la matriz de requisiciones; conversión,
          cierres, pipeline y estatus de facturación de analytics/overview (internal_validations, funnel, summary.with_acceptance,
          financial e invoice_status.statuses). Se quitó «Requisiciones por mes». */}
      <div className="pt-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        <Panel accent={SECTION10_ACCENT} title={t('Prioridad de requisiciones', 'Requisition priority')} subtitle={t('Distribución actual por urgencia y criticidad.', 'Current distribution by urgency and criticality.')} icon="⚡" iconBg="bg-purple-50 text-purple-600" bigIcon>
          <SourceState state={ops} t={t} />
          {opsReady && (prioBars.length ? <ColChart testid="dash-priority" items={prioBars.map(x => ({ ...x, value: formatCount(x.n), color: PRIORITY_COLOR[x.key] }))} />
            : <Pending tall text={t('Sin requisiciones.', 'No requisitions.')} />)}
        </Panel>
        <Panel accent={SECTION10_ACCENT} title={t('Actividad por cliente', 'Activity by client')} subtitle={t('Clientes con mayor número de requisiciones registradas.', 'Clients with the highest number of registered requisitions.')} icon="👥" iconBg="bg-purple-50 text-purple-600" bigIcon>
          <div data-testid="dash-activity" className="space-y-2.5 pt-1">
            {(opsReady ? activity.map(a => ({ id: a.id, name: a.name, count: a.total, detail: t(`${formatCount(a.open)} proceso(s) abierto(s)`, `${formatCount(a.open)} open process(es)`) }))
              : (data.top_clients || []).slice(0, 5).map(c => ({ id: c.id, name: c.name, count: Number(c.requisitions) || 0, detail: t('requisiciones', 'requisitions') }))).map((item, i) =>
              <div key={item.id} data-testid="dash-activity-row" data-value={item.count} className="flex items-center justify-between gap-3 px-3 py-2.5 bg-slate-50/60 hover:bg-blue-50/40 rounded-2xl border border-slate-100 transition-all">
                <div className="flex items-center gap-3 min-w-0"><div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white font-black text-[11px] flex items-center justify-center shrink-0 shadow-sm">{i + 1}</div>
                  <div className="min-w-0"><p className="text-[11px] font-black text-slate-900 leading-tight break-words uppercase">{item.name}</p><p className="text-[9px] font-medium text-slate-400 leading-tight mt-0.5">{item.detail}</p></div></div>
                <span className="text-base font-black text-blue-600 tabular-nums shrink-0">{formatCount(item.count)}</span></div>)}
            {!(data.top_clients || []).length && <Pending text={t('Sin registros.', 'No records.')} />}
          </div>
        </Panel>
        <Panel accent={SECTION10_ACCENT} title={t('Conversión documental del proceso', 'Document conversion for the process')} subtitle={t('Volumen de registros generados a lo largo del flujo.', 'Volume of records generated along the flow.')} icon="🧾" iconBg="bg-purple-50 text-purple-600" bigIcon>
          <HRows testid="dash-conversion" items={conv.rows.map(r => ({ ...r, color: CONVERSION_COLOR[r.key] }))} />
        </Panel>
        <Panel accent={SECTION10_ACCENT} title={t('Seguimiento de cierres', 'Tracking of closures')} subtitle={t('Recepción, entrega, aceptación y facturación del suministro.', 'Receipt, delivery, acceptance, and invoicing of the supply.')} icon="✅" iconBg="bg-emerald-50 text-emerald-600" bigIcon>
          <ColChart testid="dash-closures" items={[['receipt', summary.with_receipt, t('Recepción', 'Receipt'), 'from-blue-600 to-blue-400', t('Requisiciones con recepción del proveedor.', 'Requisitions with a supplier receipt.')],
            ['delivery', summary.with_delivery, t('Entrega', 'Delivery'), 'from-cyan-700 to-cyan-400', t('Requisiciones con formato de entrega al cliente.', 'Requisitions with a client delivery form.')],
            ['acceptance', summary.with_acceptance, t('Aceptación', 'Acceptance'), 'from-emerald-600 to-emerald-400', t('Requisiciones con entrega aceptada por el cliente.', 'Requisitions with a delivery accepted by the client.')],
            ['invoice', summary.with_invoice, t('Factura', 'Invoice'), 'from-rose-700 to-rose-500', t('Requisiciones con factura registrada.', 'Requisitions with a recorded invoice.')]]
            .map(([key, n, label, color, help]) => ({ key, n: n === undefined ? null : Number(n) || 0, value: n === undefined ? DASH : formatCount(n), label, color, help }))} />
        </Panel>
        <Panel accent={SECTION10_ACCENT} title={t('Pipeline económico', 'Economic pipeline')} subtitle={t('Montos acumulados desde la cotización comercial hasta la factura.', 'Accumulated amounts from the commercial quote to the invoice.')} icon="💵" iconBg="bg-emerald-50 text-emerald-600" bigIcon>
          {cur ? <ColChart testid="dash-pipeline" items={[['quotes', m.quotes, t('Cotización cliente', 'Client quote'), 'from-purple-600 to-purple-400'], ['po', m.po, t('Órdenes de compra', 'Purchase orders'), 'from-orange-500 to-orange-300'], ['invoices', m.invoices, t('Facturación', 'Invoicing'), 'from-pink-600 to-pink-400']]
            .map(([key, x, label, color]) => ({ key, n: x ? Number(x.amount) || 0 : 0, value: x ? formatAmount(x.amount, cur, activeLang) : DASH, label, color, sub: cur }))} />
            : <Pending tall text={t('Sin importes registrados.', 'No recorded amounts.')} />}
        </Panel>
        <Panel accent={SECTION10_ACCENT} title={t('Estatus de facturación', 'Billing status')} subtitle={t('Situación actual de las facturas registradas en el sistema.', 'Current status of invoices recorded in the system.')} icon="🧮" iconBg="bg-rose-50 text-rose-600" bigIcon>
          {invRows.rows.length ? <HRows testid="dash-invoice-status" center items={invRows.rows.map(r => ({ ...r, color: INVOICE_STATUS_COLOR[r.code] || INVOICE_STATUS_COLOR.other }))} />
            : <div className="flex flex-col items-center justify-center h-64 rounded-2xl bg-slate-50/50 border border-dashed border-slate-200 p-4 text-center"><p className="text-xs font-medium text-slate-400">{t('No existen facturas registradas para analizar su estatus.', 'There are no recorded invoices to analyze their status.')}</p></div>}
        </Panel>
      </div>

      {/* 11. CONTROL DE SOLICITUDES SIN REQUISICIÓN (23 dic 2026, imagen del original): provisionales, pendientes, vencidas y
          regularizadas con la misma regla de la tarjeta Sin requisición / Regularización de Requisiciones (regKpis sobre la matriz;
          PENDIENTES = sin regularizar, incluidas las vencidas, como en la imagen y en «Pendientes de regularización»);
          «Abrir control →» abre esa tarjeta. */}
      <div className="pt-6"><div data-testid="dash-reg-control" className="bg-gradient-to-br from-white to-slate-50/80 rounded-2xl border border-slate-200/70 shadow-sm p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
          <div className="min-w-0"><div className="flex items-center gap-2"><span className="text-base" aria-hidden="true">🗒️</span><h3 className="text-base font-black text-slate-900">{t('Control de solicitudes sin requisición', 'Control of requests without a requisition')}</h3></div>
            <p className="text-[11px] text-slate-500 font-medium mt-0.5">{t('Expedientes provisionales y su regularización documental.', 'Provisional files and their documentary regularization.')}</p></div>
          <button data-testid="dash-reg-open" onClick={() => onNavigate('requisition', null, false, { panel: 'regularizacion' })} className="inline-flex items-center justify-center px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-900 transition-all shadow-sm active:scale-95 self-start sm:self-auto cursor-pointer">
            {/* El texto va en un span: la regla global «button { font: inherit }» anula el tamaño y el grosor puestos en el botón. */}
            <span className="text-[11px] font-black leading-none">{t('Abrir control →', 'Open control →')}</span></button>
        </div>
        <SourceState state={ops} t={t} />
        {opsReady && <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {[['total', t('PROVISIONALES', 'PROVISIONAL'), prov.total, t('Solicitudes registradas sin requisición del cliente.', 'Requests recorded without a client requisition.')],
            ['pending', t('PENDIENTES', 'PENDING'), prov.pending + prov.overdue, t('Provisionales aún sin regularizar, incluidas las vencidas (como «Pendientes de regularización» en Requisiciones).', 'Provisional requests not yet regularized, including overdue ones.')],
            ['overdue', t('VENCIDAS', 'OVERDUE'), prov.overdue, t('Provisionales con la fecha límite de regularización vencida.', 'Provisional requests past the regularization deadline.')],
            ['done', t('REGULARIZADAS', 'REGULARIZED'), prov.done, t('Provisionales con la regularización documental registrada.', 'Provisional requests with the documentary regularization recorded.')]].map(([key, label, n, help]) =>
            <div key={key} data-testid="dash-reg-card" data-key={key} data-value={n} title={help} className="bg-white rounded-2xl border border-slate-200/70 px-3 py-3 min-w-0 hover:border-slate-300 transition-all">
              <p className="text-lg font-black text-slate-900 leading-none tabular-nums">{formatCount(n)}</p>
              <p className="text-[9px] font-black tracking-wide text-slate-700 uppercase mt-2.5 truncate">{label}</p></div>)}
        </div>}
      </div></div>

      {/* 12. CONTROL DE RECOMPRA, PRECIOS, CAMBIOS Y REVISIONES */}
      <div className="pt-6"><div className="bg-slate-50/60 rounded-3xl border border-slate-200/80 p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div><div className="flex items-center gap-2"><span className="text-xl">🧭</span><h3 className="text-base font-black text-slate-900">{t('Control de recompra, precios, cambios y revisiones', 'Management of repurchases, pricing, changes, and revisions')}</h3></div>
            <p className="text-[11px] text-slate-400 font-medium mt-0.5">{t('Indicadores de las rutas agregadas: requisiciones desde historial, tratamiento por partida, políticas comerciales, Change Requests, revisiones de cotización y enmiendas de OC.', 'Indicators of the added routes: requisitions from history, treatment by item, commercial policies, Change Requests, quote revisions and PO amendments.')}</p></div>
          {/* Aviso técnico oculto (21 dic 2026, pedido del usuario: sin detalles técnicos en la interfaz). */}
          {/* <span className="self-start sm:self-auto px-3 py-1 rounded-full bg-blue-50 text-blue-600 font-bold text-[11px] border border-blue-100">R3 · MariaDB</span> */}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
          {[
            [v(hist.total), t('Requisiciones desde historial', 'Requisitions from history'), t('Marcadas como basadas en historial', 'Flagged as history-based'), 'from-blue-500 to-blue-600'],
            [n0(rep?.honored), t('Precios respetados', 'Prices honored'), rep ? t(`Precio fijo · de ${formatCount(rep.items)} partida(s) desde historial`, `Fixed price · of ${formatCount(rep.items)} history-based item(s)`) : DASH, 'from-purple-500 to-indigo-600'],
            [n0(rep?.requote), t('Partidas por recotizar', 'Items to re-quote'), rep ? t('Recotizar con proveedor', 'Re-quote with supplier') : DASH, 'from-amber-400 to-amber-500'],
            [n0(rep?.price_pending), t('Precio comercial pendiente', 'Pending commercial price'), rep ? t('Nuevo precio o validación', 'New price or validation') : DASH, 'from-rose-500 to-pink-600'],
            [chs?.own === null || chs?.own === undefined ? DASH : formatCount(chs.own), 'Change Requests', chs ? t(`${formatCount(chs.byStatus.pending_review || 0)} pendiente(s) de revisión · propias`, `${formatCount(chs.byStatus.pending_review || 0)} pending review · own`) : DASH, 'from-teal-400 to-teal-600'],
            [n0(poa?.amended_versions), t('Enmiendas de OC', 'PO amendments'), poa ? t(`Versiones enmendadas · ${formatCount(poa.requests_total)} solicitud(es) de modificación; escritura bloqueada`, `Amended versions · ${formatCount(poa.requests_total)} modification request(s); writes blocked`) : DASH, 'from-orange-500 to-red-500'],
          ].map(([n, title, sub, grad]) => <div key={title} className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 relative overflow-hidden flex flex-col justify-between">
            <div className={`absolute top-0 left-0 right-0 h-1 bg-gradient-to-r ${grad}`} />
            <div><span className={`text-2xl font-black ${n === DASH ? 'text-slate-300' : 'text-slate-900'} block mb-1`}>{n}</span><h4 className="text-xs font-black text-slate-800 leading-tight">{title}</h4></div>
            <p className="text-[10px] font-medium text-slate-400 mt-2 leading-tight">{sub}</p>
          </div>)}
        </div>
        <SourceState state={chg} t={t} />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {[[t('Rutas de precio al cliente', 'Customer pricing paths'), t('Tratamiento configurado por partida en requisiciones desde historial.', 'Configured treatment per line in history-based requisitions.'),
              rep ? <RankList testid="dash-price-routes" items={modeItems(rep.price_modes, PRICE_MODES)} empty={t('Sin partidas desde historial.', 'No history-based items.')} /> : <Pending text={DASH} />],
            [t('Rutas de abastecimiento', 'Supply routes'), t('Proveedor histórico, validación o nueva cotización.', 'Historical supplier, validation, or new quote.'),
              rep ? <RankList testid="dash-supply-routes" items={modeItems(rep.sourcing_modes, SOURCING_MODES)} empty={t('Sin partidas desde historial.', 'No history-based items.')} color="bg-gradient-to-r from-amber-400 to-orange-500" /> : <Pending text={DASH} />],
            [t('Políticas de clientes', 'Customer policies'), t('Configuración general que sirve como valor por defecto.', 'General configuration used as the default value.'),
              rep?.client_policies ? <RankList testid="dash-client-policies" items={[...policyItems(rep.client_policies.sales, SALES_POLICIES, t('Venta', 'Sales')), ...policyItems(rep.client_policies.sourcing, SOURCING_POLICIES, t('Abasto', 'Sourcing'))]} empty={t('Sin clientes.', 'No clients.')} color="bg-gradient-to-r from-purple-500 to-pink-500" /> : <Pending text={DASH} />]].map(([title, sub, body]) =>
            <div key={title} className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 flex flex-col justify-between"><div><h4 className="text-sm font-black text-slate-900">{title}</h4><p className="text-[10px] text-slate-400 font-medium">{sub}</p></div><div className="mt-4">{body}</div></div>)}
        </div>
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden"><div className="overflow-x-auto"><table className="w-full text-left border-collapse min-w-[640px]">
          <thead><tr className="bg-slate-100/70 text-[10px] font-black text-slate-600 tracking-wider uppercase border-b border-slate-100">{[t('Requisición', 'Requisition'), t('Cliente', 'Customer'), t('Partidas', 'Lines'), t('Revisión', 'Revision'), t('Etapa', 'Stage')].map(h => <th key={h} className="p-3">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 text-xs font-medium text-slate-700">
            {opsReady && hist.items.map(r => <tr key={r.id} className="hover:bg-slate-50/60"><td className="p-3 font-bold text-slate-900">{r.folio}</td><td className="p-3">{r.client}</td><td className="p-3 tabular-nums">{formatCount(r.line_count)}</td><td className="p-3 tabular-nums">Rev. {formatCount(r.current_revision_number)}</td><td className="p-3">{r.stage || DASH}</td></tr>)}
            {(!opsReady || !hist.items.length) && <tr><td colSpan={5} className="p-12 text-center bg-slate-50/30"><span className="text-xs font-medium text-slate-400">{opsReady ? t('Todavía no existen requisiciones creadas desde historial.', 'There are no requisitions created from history yet.') : DASH}</span></td></tr>}
          </tbody></table></div></div>
      </div></div>

      {/* 13. DASHBOARD DE COMPRADORES (23 dic 2026, imagen del original): encabezado con «↻ Actualizar», las dos fuentes de
          responsabilidad y seis tarjetas de la base (analytics → buyers.summary y po_roles.summary). Debajo se conservan los
          rankings de compradores de requisiciones y de OC. */}
      <div className="pt-6 space-y-3" data-testid="dash-buyers">
        <div className="bg-gradient-to-br from-white to-violet-50/50 rounded-2xl border border-slate-200/70 shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="inline-block px-2.5 py-1 rounded-full bg-violet-100 text-violet-700 font-black text-[10px]">{t('Responsabilidades y segregación de funciones', 'Responsibilities and segregation of duties')}</span>
            <h3 className="text-lg sm:text-xl font-black text-slate-900 mt-2">{t('Dashboard de compradores, preparación/revisión y autorización', 'Buyer dashboard, preparation/review, and authorization')}</h3>
            <p className="text-[11px] text-slate-500 font-medium mt-1">{t('Separa las responsabilidades de las requisiciones de las funciones propias de las Órdenes de Compra.', 'Separate requisition responsibilities from Purchase Order functions.')}</p></div>
          <button data-testid="dash-buyers-refresh" onClick={() => setRefresh(n => n + 1)} className="inline-flex items-center justify-center px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-900 transition-all shadow-sm active:scale-95 self-start shrink-0 cursor-pointer">
            {/* Texto en un span: la regla global «button { font: inherit }» anula el tamaño y el grosor puestos en el botón. */}
            <span className="text-sm font-black leading-none">{t('↻ Actualizar', '↻ Refresh')}</span></button>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {[['📝', 'border-l-blue-600', 'bg-blue-50', t('Requisiciones / Gestión del Contratista', 'Requisitions / Contractor Management'), t('El comprador/responsable se toma de la validación interna vinculada a cada requisición.', 'The buyer is taken from the internal validation linked to each requisition.')],
            ['🛒', 'border-l-violet-600', 'bg-violet-50', t('Órdenes de Compra', 'Purchase Orders'), t('Comprador, Preparó/Revisó y Autorizó se leen directamente de cada OC emitida.', 'Buyer, Prepared/Reviewed and Authorized are read directly from each issued PO.')]].map(([emoji, border, tone, title, sub]) =>
            <div key={title} data-testid="dash-buyers-source" className={`bg-white rounded-2xl border border-slate-200/70 border-l-4 ${border} shadow-sm px-4 py-3.5 flex items-center gap-3 min-w-0`}>
              <span className={`w-10 h-10 shrink-0 rounded-xl ${tone} flex items-center justify-center text-lg`} aria-hidden="true">{emoji}</span>
              <div className="min-w-0"><h4 className="text-sm font-black text-slate-900">{title}</h4><p className="text-[10px] text-slate-500 font-medium mt-0.5">{sub}</p></div></div>)}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {buyerKpis.map(k =>
            <div key={k.key} data-testid="dash-buyer-kpi" data-key={k.key} data-value={k.n} title={k.help} className={`bg-white rounded-2xl border border-slate-200/70 border-t-4 ${k.color} shadow-sm px-4 py-3 min-w-0`}>
              <p className="text-xl font-black text-slate-900 leading-none tabular-nums">{formatCount(k.n)}</p>
              <p className="text-[11px] font-black text-slate-800 mt-2.5 leading-tight">{k.label}</p>
              <p data-testid="dash-buyer-kpi-sub" className="text-[10px] text-slate-500 font-medium mt-1 leading-snug break-words">{k.sub}</p></div>)}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {[[t('Compradores de requisiciones', 'Requisition buyers'), <RankList testid="dash-req-buyers" items={(data.buyers?.items || []).map(x => ({ label: x.name || t('Sin comprador asignado', 'No buyer assigned'), n: x.requisitions, sub: t(`${formatCount(x.with_po)} con OC`, `${formatCount(x.with_po)} with PO`) }))} empty={t('Sin requisiciones validadas.', 'No validated requisitions.')} />],
            [t('Compradores de OC', 'PO buyers'), <RankList testid="dash-po-buyers" items={personItems(data.po_roles?.buyer, 'orders')} empty={t('Sin OC.', 'No POs.')} color="bg-gradient-to-r from-purple-500 to-indigo-600" />]].map(([title, body]) =>
            <div key={title} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-4"><h4 className="text-xs font-black text-slate-900 mb-3">{title}</h4>{body}</div>)}
        </div>
      </div>

      {/* 13b. COMPRADORES RESPONSABLES DE REQUISICIONES (23 dic 2026, imagen del original): por comprador de la última
          validación interna (Gestión del Contratista) o sin comprador asignado: requisiciones (columnas), activas, cerradas
          (etapa «Factura», regla de cerradas del Dashboard) y RFQ relacionadas (analytics → buyers.detail). */}
      <div className="pt-6 space-y-3" data-testid="dash-buyer-detail">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
          <div className="min-w-0"><div className="flex items-center gap-2"><span className="text-lg" aria-hidden="true">📝</span><h3 className="text-lg font-black text-slate-900">{t('Compradores responsables de requisiciones', 'Buyers responsible for requisitions')}</h3></div>
            <p className="text-[11px] text-slate-500 font-medium mt-0.5">{t('Asignación proveniente de Gestión del Contratista.', 'Assignment taken from Contractor Management.')}</p></div>
          <span data-testid="dash-buyer-count" className="self-start sm:self-auto px-3 py-1 rounded-full bg-blue-50 text-blue-900 font-black text-[10px] border border-blue-100">{t(`${formatCount(data.buyers?.summary?.buyers)} comprador(es)`, `${formatCount(data.buyers?.summary?.buyers)} buyer(s)`)}</span>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-3xl border border-slate-200/70 shadow-sm p-5 min-w-0">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="min-w-0"><h4 className="text-base font-black text-slate-900">{t('Requisiciones por comprador', 'Requisitions per buyer')}</h4><p className="text-[11px] text-slate-500 font-medium mt-0.5">{t('Carga actual de requisiciones asignadas.', 'Current load of assigned requisitions.')}</p></div>
              <span className="w-10 h-10 shrink-0 rounded-xl bg-violet-50 flex items-center justify-center text-lg" aria-hidden="true">👤</span></div>
            <PersonColumns testid="dash-buyer-col" colors={BUYER_COLORS} empty={t('Sin requisiciones.', 'No requisitions.')}
              items={buyerDetail.map(x => ({ key: x.name || '—', name: x.name || t('Sin comprador asignado', 'No buyer assigned'), n: x.requisitions, sub: t(`${formatCount(x.active)} activa(s)`, `${formatCount(x.active)} active`), attrs: { 'data-name': x.name, 'data-value': x.requisitions, 'data-active': x.active } }))} />
          </div>
          <div className="bg-white rounded-3xl border border-slate-200/70 shadow-sm p-5 min-w-0">
            <div className="flex items-start justify-between gap-3 pb-4">
              <div className="min-w-0"><h4 className="text-base font-black text-slate-900">{t('Detalle por comprador', 'Detail per buyer')}</h4><p className="text-[11px] text-slate-500 font-medium mt-0.5">{t('Requisiciones, activas, cerradas y RFQ relacionadas.', 'Requisitions, active, closed and related RFQs.')}</p></div>
              <span className="w-10 h-10 shrink-0 rounded-xl bg-violet-50 flex items-center justify-center text-lg" aria-hidden="true">📋</span></div>
            <div className="overflow-x-auto rounded-2xl border border-slate-200/70"><table className="w-full text-left text-xs min-w-[30rem]">
              <thead className="bg-slate-50 text-slate-800"><tr>{[t('COMPRADOR', 'BUYER'), t('REQUISICIONES', 'REQUISITIONS'), t('ACTIVAS', 'ACTIVE'), t('CERRADAS', 'CLOSED'), 'RFQ'].map(h => <th key={h} className="px-3 py-3 text-[10px] font-black tracking-wide">{h}</th>)}</tr></thead>
              <tbody>{buyerDetail.map(x => <tr key={x.name || '—'} data-testid="dash-buyer-row" data-name={x.name} className="border-t border-slate-100">
                <td className="px-3 py-3 font-black text-slate-900">{x.name || t('Sin comprador asignado', 'No buyer assigned')}</td>
                {[x.requisitions, x.active, x.closed, x.rfqs].map((n, j) => <td key={j} className="px-3 py-3 text-slate-700 tabular-nums">{formatCount(n)}</td>)}</tr>)}
                {!buyerDetail.length && <tr><td colSpan={5} className="px-3 py-4 text-slate-500">{t('Sin requisiciones.', 'No requisitions.')}</td></tr>}</tbody></table></div>
          </div>
        </div>
      </div>

      {/* 14. SEGREGACIÓN DE FUNCIONES · ÓRDENES DE COMPRA (23 dic 2026, imagen del original; 🛒 ✍️ ✅ 🔐): por persona de cada
          función sobre las OC activas (analytics → po_roles.buyer/preparer/authorizer): columnas con OC y monto, y la Matriz
          ejecutiva por persona y función con pendientes de autorización y emitidas / autorizadas. Solo consulta. */}
      <div className="pt-6 space-y-3" data-testid="dash-po-roles">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
          <div className="min-w-0"><div className="flex items-center gap-2"><span className="text-lg" aria-hidden="true">🛒</span><h3 className="text-lg font-black text-slate-900">{t('Segregación de funciones · Órdenes de Compra', 'Segregation of duties · Purchase Orders')}</h3></div>
            <p className="text-[11px] text-slate-500 font-medium mt-0.5">{t('Las tres funciones se muestran por separado para evitar confundir requisiciones con responsabilidades de la OC.', 'The three functions are shown separately to avoid confusing requisitions with PO responsibilities.')}</p></div>
          <span data-testid="dash-po-count" className="self-start sm:self-auto px-3 py-1 rounded-full bg-amber-100/80 text-amber-800 font-black text-[10px] border border-amber-200/60">{formatCount(data.po_roles?.summary?.active)} OC</span>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {PO_ROLE_CARDS.map(([key, emoji, tone, title, sub]) =>
            <div key={key} data-testid={`dash-po-${key}`} className="bg-white rounded-3xl border border-slate-200/70 shadow-sm p-5 min-w-0">
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="min-w-0"><h4 className="text-base font-black text-slate-900">{t(...title)}</h4><p className="text-[11px] text-slate-500 font-medium mt-0.5">{t(...sub)}</p></div>
                <span className={`w-10 h-10 shrink-0 rounded-xl ${tone} flex items-center justify-center text-lg`} aria-hidden="true">{emoji}</span></div>
              <PersonColumns testid="dash-po-col" colors={PO_COLORS} empty={t('Sin OC activas.', 'No active POs.')}
                items={(data.po_roles?.[key] || []).map(x => ({ key: x.id || '—', name: x.name || t('Sin asignar', 'Unassigned'), n: x.orders, sub: amountsText(x.amounts, activeLang) || DASH,
                  attrs: { 'data-role': key, 'data-name': x.name, 'data-value': x.orders } }))} />
            </div>)}
        </div>
        <div className="bg-white rounded-3xl border border-slate-200/70 shadow-sm p-5 min-w-0">
          <div className="flex items-start justify-between gap-3 pb-4">
            <div className="min-w-0"><h4 className="text-base font-black text-slate-900">{t('Matriz ejecutiva de responsabilidades de OC', 'Executive matrix of PO responsibilities')}</h4><p className="text-[11px] text-slate-500 font-medium mt-0.5">{t('Consolidado por persona y función, sin modificar las Órdenes de Compra originales.', 'Consolidated by person and function, without changing the original Purchase Orders.')}</p></div>
            <span className="w-10 h-10 shrink-0 rounded-xl bg-amber-50 flex items-center justify-center text-lg" aria-hidden="true">🔐</span></div>
          <div className="overflow-auto max-h-[24rem] rounded-2xl border border-slate-200/70"><table className="w-full text-left text-xs min-w-[44rem]">
            <thead className="bg-slate-50 text-slate-800 sticky top-0 z-10"><tr>{[t('PERSONA', 'PERSON'), t('FUNCIÓN', 'FUNCTION'), 'OC', t('MONTO GESTIONADO', 'MANAGED AMOUNT'), t('PENDIENTES DE AUTORIZACIÓN', 'PENDING AUTHORIZATION'), t('EMITIDAS / AUTORIZADAS', 'ISSUED / AUTHORIZED')].map(h => <th key={h} className="px-3 py-3 text-[10px] font-black tracking-wide bg-slate-50">{h}</th>)}</tr></thead>
            <tbody>{poMatrix.map(x => <tr key={`${x.role}-${x.id}`} data-testid="dash-po-matrix-row" data-role={x.role} data-id={x.id} className="border-t border-slate-100">
              <td className="px-3 py-3 font-black text-slate-900">{x.name}</td>
              <td className="px-3 py-3"><span className={`inline-block px-2.5 py-0.5 rounded-full font-black text-[10px] ${x.badge}`}>{x.label}</span></td>
              <td className="px-3 py-3 text-slate-700 tabular-nums">{formatCount(x.orders)}</td>
              <td className="px-3 py-3 text-slate-700 tabular-nums">{amountsText(x.amounts, activeLang) || DASH}</td>
              <td className="px-3 py-3 text-slate-700 tabular-nums">{formatCount(x.pending)}</td>
              <td className="px-3 py-3 text-slate-700 tabular-nums">{formatCount(x.authorized)}</td></tr>)}
              {!poMatrix.length && <tr><td colSpan={6} className="px-3 py-4 text-slate-500">{t('Sin personas asignadas en las OC activas.', 'No people assigned on active POs.')}</td></tr>}</tbody></table></div>
        </div>
      </div>

      {/* Últimas requisiciones (funcionalidad existente) */}
      <section className="bg-white border border-slate-100 rounded-3xl p-6 shadow-sm relative overflow-hidden">
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-600 to-indigo-600" />
        <div className="flex items-center justify-between gap-3"><div><h2 className="text-base font-black text-slate-900">{t('Últimas requisiciones', 'Recent requisitions')}</h2><p className="text-xs text-slate-500">{t('Registros reales, según fecha de solicitud.', 'Real records sorted by request date.')}</p></div>
          <button onClick={() => onNavigate('general_matrix')} className="text-xs font-bold text-blue-700 flex gap-1 items-center hover:underline">{t('Ver Matriz', 'View Matrix')}<ArrowRight size={15} /></button></div>
        <div className="overflow-x-auto mt-4"><table className="w-full text-left text-xs"><thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">{t('Folio', 'Folio')}</th><th className="p-3">{t('Cliente', 'Client')}</th><th className="p-3">{t('Solicitud', 'Date')}</th><th className="p-3">{t('OC', 'PO')}</th></tr></thead>
          <tbody>{recent.map(r => <tr key={r.id} className="border-b border-slate-100"><td className="p-3 font-bold text-slate-800">{r.folio}</td><td className="p-3 text-slate-700">{r.client_name}</td><td className="p-3 text-slate-600">{r.request_date || DASH}</td><td className="p-3 tabular-nums">{r.purchase_order_count}</td></tr>)}
            {!recent.length && <tr><td colSpan={4} className="p-5 text-slate-500">{t('Sin registros.', 'No records.')}</td></tr>}</tbody></table></div>
      </section>

      <div className="text-[11px] text-slate-500 bg-slate-100 rounded-xl p-3 space-y-1">
        <p>{data.definitions?.coverage} {data.definitions?.document_grain}</p>
        <p>{t('Reglas del tablero: etapas según la política de 8 etapas del proceso original; "abierto" = etapa anterior a Factura; "vencido" = fecha requerida anterior a hoy sin llegar a Entrega y aceptación; las secciones sin fuente se marcan como pendientes de integración y no muestran cifras.', 'Dashboard rules: stages follow the original process 8-stage policy; "open" = stage before Invoice; "overdue" = required date before today without reaching Delivery & acceptance; sections without a source are marked pending integration and show no figures.')}</p>
      </div>
    </>}
  </div>;
};
