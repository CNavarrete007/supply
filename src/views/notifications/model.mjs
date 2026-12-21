// Campana · presentación de las notificaciones de MariaDB (sin reglas de negocio: el servidor filtra por destinatario).
// Desde el 17 dic 2026 los avisos de las pantallas se guardan como notificaciones propias (tipo session.<info|success|warning|error>).

/** Documento ligado → módulo de la barra lateral (id de pestaña de App.jsx) y etiqueta corta. */
const KINDS = {
  purchase_order: ['purchase_orders', 'OC', 'PO'],
  purchase_order_modification_request: ['purchase_orders', 'Modificación OC', 'PO change'],
  requisition: ['requisition', 'Requisición', 'Requisition'],
  requisition_change_request: ['requisition', 'Cambio', 'Change'],
  review: ['contractor_mgmt', 'Validación', 'Validation'],
  rfq: ['quotes', 'RFQ', 'RFQ'],
  supplier_quote: ['quotes', 'Oferta', 'Bid'],
  customer_quote: ['quotes', 'Cotización', 'Quote'],
  customer_quote_version: ['quotes', 'Cotización', 'Quote'],
  goods_receipt: ['reception', 'Recepción', 'Receipt'],
  delivery: ['reception', 'Entrega', 'Delivery'],
  invoice: ['invoice', 'Factura', 'Invoice'],
  service_order: ['operational_services', 'Servicio', 'Service'],
  client: ['clients', 'Cliente', 'Client'],
  supplier: ['suppliers', 'Proveedor', 'Supplier'],
};
export const entityModule = entity => (entity && KINDS[entity.kind] ? KINDS[entity.kind][0] : null);
export function entityLabel(entity, es = true) {
  if (!entity) return '';
  const k = KINDS[entity.kind];
  const name = k ? k[es ? 1 : 2] : entity.kind;
  return entity.folio ? `${name} ${entity.folio}` : name;
}

/** Fecha guardada en UTC (DATETIME sin zona) → hora local legible; "hace N min/h" si es de las últimas 24 h. */
export function whenText(value, es = true, now = new Date()) {
  if (!value) return '';
  const d = new Date(String(value).replace(' ', 'T').replace(/(\.\d{3})\d+$/, '$1') + (/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? '' : 'Z'));
  if (Number.isNaN(d.getTime())) return String(value);
  const min = Math.floor((now - d) / 60000);
  if (min >= 0 && min < 60) return es ? `hace ${Math.max(1, min)} min` : `${Math.max(1, min)} min ago`;
  if (min >= 60 && min < 1440) return es ? `hace ${Math.floor(min / 60)} h` : `${Math.floor(min / 60)} h ago`;
  return d.toLocaleString(es ? 'es-MX' : 'en-US', { dateStyle: 'short', timeStyle: 'short' });
}

/** Contador de la campana: no leídas en MariaDB + avisos de esta sesión sin leer que aún no están en MariaDB. */
export const badgeCount = (serverUnread, local = []) => (Number(serverUnread) || 0) + local.filter(n => !n.read).length;

/** Tipo de aviso que acepta el servidor: los alias de las pantallas (danger, error, ok…) se normalizan; lo demás es «info». */
const KIND_ALIASES = { success: 'success', ok: 'success', warning: 'warning', warn: 'warning', error: 'error', danger: 'error', info: 'info' };
export const noticeKind = kind => KIND_ALIASES[String(kind || '').toLowerCase()] || 'info';

/** Avisos de navegación (cambiar de pestaña): solo se muestran en la sesión, no se guardan. */
export const isNavigationNotice = kind => kind === 'navigation';

/** ¿Es un aviso propio guardado desde una pantalla? (tipo session.*) */
export const isSessionNotice = n => typeof n?.type === 'string' && n.type.startsWith('session.');

/** ¿Es la notificación propia de una petición que guardó el servidor? (tipo action.<área>, campana en tiempo real, 17 dic 2026) */
export const isActionNotice = n => typeof n?.type === 'string' && n.type.startsWith('action.');
const AREAS = {
  requisition: ['Requisiciones y cambios', 'Requisitions and changes'],
  customer_quote: ['Cotización al cliente', 'Customer quote'],
  purchase_order: ['Órdenes de compra', 'Purchase orders'],
  reception: ['Recepción y entrega', 'Receipt and delivery'],
  invoice: ['Factura', 'Invoice'],
  client: ['Clientes', 'Clients'],
  supplier: ['Proveedores', 'Suppliers'],
  offering: ['Suministros de proveedores', 'Supplier offerings'],
  category: ['Categorías', 'Categories'],
  contractor: ['Contratista', 'Contractor'],
  contractor_mgmt: ['Gestión del Contratista', 'Contractor management'],
  service: ['Servicios Operativos', 'Operational services'],
  rfq: ['Cotizaciones · RFQ y proveedor', 'Quotes · RFQ and supplier'],
  users: ['Usuarios y roles', 'Users and roles'],
  settings: ['Configuración', 'Settings'],
  account: ['Tu cuenta', 'Your account'],
};
/** Área (módulo) de una notificación de petición: tipo action.<área> o, desde el 21 dic 2026, action.<área>.<tipo>. */
export const actionArea = n => (isActionNotice(n) ? n.type.split('.')[1] || '' : '');

/**
 * Solo registrar, actualizar y eliminar (21 dic 2026, pedido del usuario): tipo de la notificación de una petición. El servidor lo
 * manda en «kind» (también para las anteriores, deducido del título); si falta, se toma del tipo action.<área>.<tipo>.
 */
export const ACTION_KINDS = {
  create: ['Registro', 'Created', 'bg-emerald-50 text-emerald-700 border-emerald-200', 'bg-emerald-500'],
  update: ['Actualización', 'Updated', 'bg-blue-50 text-blue-700 border-blue-200', 'bg-blue-500'],
  delete: ['Eliminación', 'Deleted', 'bg-rose-50 text-rose-700 border-rose-200', 'bg-rose-500'],
};
export function actionKind(n) {
  if (!isActionNotice(n)) return null;
  const k = n.kind || n.type.split('.')[2];
  return ACTION_KINDS[k] ? k : null;
}
export const actionKindLabel = (n, es = true) => { const k = actionKind(n); return k ? ACTION_KINDS[k][es ? 0 : 1] : ''; };
export const actionKindClass = n => { const k = actionKind(n); return k ? ACTION_KINDS[k][2] : ''; };

/** Origen que muestra la campana: «Tu petición · área», «Aviso de tu sesión» o «De: remitente». */
export function originText(n, es = true) {
  if (isActionNotice(n)) {
    const area = AREAS[actionArea(n)];
    return `${es ? 'Tu petición' : 'Your request'}${area ? ` · ${area[es ? 0 : 1]}` : ''}`;
  }
  if (isSessionNotice(n)) return es ? 'Aviso de tu sesión' : 'Your session notice';
  return n?.sender_name ? `${es ? 'De' : 'From'}: ${n.sender_name}` : '';
}
export const noticeOrigin = n => (isActionNotice(n) ? 'action' : isSessionNotice(n) ? 'session' : 'workflow');

/** Color del punto de un aviso propio según su tipo (registro en verde, actualización en azul y eliminación en rojo). */
const TONES = { success: 'bg-emerald-500', warning: 'bg-amber-500', error: 'bg-rose-500', info: 'bg-blue-500' };
export const noticeTone = n => (actionKind(n) ? ACTION_KINDS[actionKind(n)][3] : TONES[isSessionNotice(n) ? n.type.slice(8) : isActionNotice(n) ? 'success' : 'info'] || TONES.info);

/**
 * ¿Se omite guardar el aviso de la pantalla? Sí cuando es de éxito o informativo y el servidor acaba de guardar la notificación de la
 * petición (así no se duplica); los errores y advertencias se guardan siempre.
 */
export const ACTION_DEDUPE_MS = 8000;
export function coveredByAction(kind, lastActionAt, now = Date.now()) {
  const k = noticeKind(kind);
  return (k === 'success' || k === 'info') && lastActionAt > 0 && now - lastActionAt >= 0 && now - lastActionAt <= ACTION_DEDUPE_MS;
}

/** Fecha guardada en UTC (DATETIME sin zona) → Date. */
export function parseUtc(value) {
  if (!value) return null;
  const d = new Date(String(value).replace(' ', 'T').replace(/(\.\d{3})\d+$/, '$1') + (/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? null : d;
}
const dayStamp = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Encabezado del día (hora local): «Hoy», «Ayer» o la fecha completa («lunes, 14 de octubre de 2026»). */
export function dayLabel(value, es = true, now = new Date()) {
  const d = parseUtc(value);
  if (!d) return es ? 'Sin fecha' : 'No date';
  const today = dayStamp(now);
  const yesterday = dayStamp(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  if (dayStamp(d) === today) return es ? 'Hoy' : 'Today';
  if (dayStamp(d) === yesterday) return es ? 'Ayer' : 'Yesterday';
  const text = d.toLocaleDateString(es ? 'es-MX' : 'en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return text.charAt(0).toUpperCase() + text.slice(1);
}
/** Hora dentro del grupo del día: «hace N min/h» en las últimas 24 h; si no, solo la hora (la fecha ya está en el encabezado). */
export function timeText(value, es = true, now = new Date()) {
  const d = parseUtc(value);
  if (!d) return value ? String(value) : '';
  const min = Math.floor((now - d) / 60000);
  if (min >= 0 && min < 1440) return whenText(value, es, now);
  return d.toLocaleTimeString(es ? 'es-MX' : 'en-US', { hour: '2-digit', minute: '2-digit' });
}

/** Agrupa por día (hora local) conservando el orden del servidor (más recientes primero). */
export function groupByDay(items, es = true, now = new Date()) {
  const groups = [];
  for (const n of items || []) {
    const d = parseUtc(n.created_at);
    const key = d ? dayStamp(d) : 'none';
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) { g = { key, label: dayLabel(n.created_at, es, now), items: [] }; groups.push(g); }
    g.items.push(n);
  }
  return groups;
}

/** Marca como leídas, en la lista ya cargada, las notificaciones indicadas (o todas) sin volver a consultar. */
export function applyRead(items, ids, at = new Date().toISOString()) {
  const set = ids === 'all' ? null : new Set(ids || []);
  return items.map(n => (!n.is_read && (set === null || set.has(n.id)) ? { ...n, is_read: true, read_at: at } : n));
}
export const badgeText = n => (n > 99 ? '99+' : String(n));
