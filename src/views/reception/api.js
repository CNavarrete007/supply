// Recepción y Entrega · cliente HTTP: consultas (GET con la sesión del servidor; sin datos de demostración) y, desde el 8 dic 2026,
// dos escrituras con la cuenta receptionwrite (CSRF + Idempotency-Key): registrar una recepción por partida con sus fotografías
// (tarjeta 1) y guardar el formato de entrega al cliente firmado y bloqueado con sus firmas y fotografías (tarjeta 2).
// Reintentar la MISMA operación con la misma clave no la duplica. Editar, cancelar o eliminar registros guardados sigue bloqueado.
import { getCsrf } from '../../apiAuth';
async function getJson(path, signal) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(response.status === 401 ? 'Tu sesión expiró. Inicia sesión nuevamente.' : response.status === 403 ? 'No tienes acceso a este módulo.' : body?.error?.message || 'No fue posible cargar la información. Intenta de nuevo.');
    error.status = response.status; throw error;
  }
  return body;
}
const UUID = /^[0-9a-f-]{36}$/i;
const qs = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
const one = (path, id, signal) => (UUID.test(String(id)) ? getJson(`${path}/${encodeURIComponent(id)}`, signal) : Promise.reject(new Error('Identificador inválido.')));
export const receptionMatrix = (o = {}, s) => getJson(`/api/v1/reception/matrix?${qs({ page: 1, page_size: 25, ...o })}`, s);
export const receptionOrders = (o = {}, s) => getJson(`/api/v1/reception/orders?${qs({ page: 1, page_size: 50, ...o })}`, s);
/** Todas las OC para el selector de la tarjeta 1 (sin buscador, como el diseño): páginas de 50, hasta 2000 órdenes. */
export async function receptionOrdersAll(o = {}, s) {
  const first = await receptionOrders({ ...o, page: 1, page_size: 50 }, s);
  const pages = Math.min(40, Math.ceil((Number(first.total) || 0) / 50));
  const rest = [];
  for (let p = 2; p <= pages; p += 1) rest.push(await receptionOrders({ ...o, page: p, page_size: 50 }, s));
  const items = [first, ...rest].flatMap(r => r.items || []);
  return { ...first, items, page: 1, page_size: items.length };
}
export const receptionOrder = (id, s) => one('/api/v1/reception/orders', id, s);
export const receiptDetail = (id, s) => one('/api/v1/reception/receipts', id, s);
export const deliveryDetail = (id, s) => one('/api/v1/reception/deliveries', id, s);
export const receptionClosure = s => getJson('/api/v1/reception/closure', s);
export const receptionDeliverable = (client = 'all', s) => (client === 'all' || UUID.test(String(client)) ? getJson(`/api/v1/reception/deliverable?${qs({ client })}`, s) : Promise.reject(new Error('Identificador inválido.')));

/** Imagen privada (fotografía o firma) de una recepción o entrega → { name, mime, size_bytes, image (data URL) }. */
export function receptionFile(kind, entityId, fileId, signal) {
  if (!['receipts', 'deliveries'].includes(kind) || !UUID.test(String(entityId)) || !UUID.test(String(fileId))) return Promise.reject(new Error('Identificador inválido.'));
  return getJson(`/api/v1/reception/${kind}/${encodeURIComponent(entityId)}/files/${encodeURIComponent(fileId)}`, signal);
}

// Escritura: { ok, status, data } (no lanza por un 4xx/5xx; un fallo de red sí lanza y la pantalla conserva la clave para reintentar).
async function write(path, { data, key }) {
  const token = await getCsrf();
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-SF-CSRF': token, 'Idempotency-Key': key },
    body: JSON.stringify(data) });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}
/** Tarjeta 1 · «Registro de recepción» por partida con sus fotografías (JPG). No modifica la OC. */
export const createReceipt = ({ data, key }) => write('/api/v1/reception/receipts', { data, key });
/** Tarjeta 2 · «Formato de entrega al cliente» firmado por quien entrega y quien recibe, bloqueado al guardarse, con sus fotografías. */
export const createDelivery = ({ data, key }) => write('/api/v1/reception/deliveries', { data, key });

let statusCache = null;
/** Diagnóstico del guardado (una consulta por minuto); 401/403/red → null (sin aviso). */
export function receptionWriteStatus(now = Date.now()) {
  if (statusCache && now - statusCache.at < 60000) return statusCache.promise;
  const promise = fetch('/api/v1/reception/write-status', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
    .then(r => (r.ok ? r.json() : r.status === 403 ? r.json().catch(() => ({})).then(b => ({ enabled: false, code: 'FORBIDDEN', message: b?.error?.message || '' })) : null)).catch(() => null);
  statusCache = { at: now, promise };
  return promise;
}
export const resetReceptionWriteStatus = () => { statusCache = null; };
