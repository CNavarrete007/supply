// Órdenes de Compra · cliente HTTP: consultas (GET con la sesión del servidor; sin datos de demostración) y, desde el 7 dic 2026,
// una sola escritura: registrar la «Solicitud de modificación de Orden de Compra» (cuenta powrite; CSRF + Idempotency-Key).
// Reintentar la MISMA operación con la misma clave no la duplica. Aprobar/rechazar, MODIFICAR OC, editar y eliminar siguen bloqueados.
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
export function listPurchaseOrders({ page = 1, pageSize = 25, q = '', status = 'all', state = 'all', buyer = 'all', sort = 'recent', scope = 'current' } = {}, signal) {
  const p = new URLSearchParams({ page: String(page), page_size: String(pageSize), q, status, buyer, sort, scope });
  if (state !== 'all') p.set('state', state);
  return getJson(`/api/v1/purchase-orders?${p}`, signal);
}
export const poIssuance = signal => getJson('/api/v1/purchase-orders/issuance', signal);
export const poTasks = signal => getJson('/api/v1/purchase-orders/tasks', signal);
export function poDetail(id, signal) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return Promise.reject(new Error('Identificador inválido.'));
  return getJson(`/api/v1/purchase-orders/${encodeURIComponent(id)}`, signal);
}

// Escritura: { ok, status, data } (no lanza por un 4xx/5xx; un fallo de red sí lanza y la pantalla conserva la clave para reintentar).
async function write(method, path, { data, key }) {
  const token = await getCsrf();
  const r = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-SF-CSRF': token, 'Idempotency-Key': key },
    body: JSON.stringify(data) });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}
/** Tarjeta 2 · «Solicitud de modificación de Orden de Compra»: queda pendiente para el autorizador; no modifica la OC. */
export function createModificationRequest(poId, { data, key }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(poId))) return Promise.reject(new Error('Identificador inválido.'));
  return write('POST', `/api/v1/purchase-orders/${encodeURIComponent(poId)}/modification-requests`, { data, key });
}
const SIGN_ROLES = ['buyer', 'preparer', 'authorizer'];
/**
 * Tarjeta 6 · firma «Compró / Comprador» (buyer), «Preparó» (preparer) o «Autorizó» (authorizer, solo OC ya autorizada) a nombre de
 * la persona asignada en la OC. Evidencia: no reemplaza una firma existente y la OC no cambia.
 */
export function recordSignature(poId, role, { data, key }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(poId)) || !SIGN_ROLES.includes(role)) return Promise.reject(new Error('Identificador inválido.'));
  return write('POST', `/api/v1/purchase-orders/${encodeURIComponent(poId)}/signatures/${role}`, { data, key });
}
/** Imagen privada de la firma de un rol registrada en SupplyFlow → { ok, status, data:{ role, image, signer, captured_by, signed_at, content_matches } }. */
export async function signatureImage(poId, role, signal) {
  if (!/^[0-9a-f-]{36}$/i.test(String(poId)) || !SIGN_ROLES.includes(role)) throw new Error('Identificador inválido.');
  const r = await fetch(`/api/v1/purchase-orders/${encodeURIComponent(poId)}/signatures/${role}`, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}
let statusCache = null;
/** Diagnóstico del guardado (una consulta por minuto); 401/403/red → null (sin aviso). */
export function poWriteStatus(now = Date.now()) {
  if (statusCache && now - statusCache.at < 60000) return statusCache.promise;
  const promise = fetch('/api/v1/purchase-orders/write-status', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
    .then(r => (r.ok ? r.json() : null)).catch(() => null);
  statusCache = { at: now, promise };
  return promise;
}
export const resetPoWriteStatus = () => { statusCache = null; };
