// Factura · cliente HTTP: consultas (GET con la sesión del servidor; sin datos de demostración) y, desde el 8 dic 2026, las
// escrituras con la cuenta invoicewrite (Master Admin + X-SF-CSRF + Idempotency-Key):
//   POST   /api/v1/invoices               registrar (multipart/form-data: «payload» JSON + «file» PDF/XML/PNG/JPG ≤ 8 MB)
//   PUT    /api/v1/invoices/{id}          editar (JSON + If-Match; archivo nuevo opcional en base64 = revisión N+1)
//   PATCH  /api/v1/invoices/{id}/cancel   cancelar con motivo (If-Match)
//   DELETE /api/v1/invoices/{id}          eliminar (lógica) con el número escrito y motivo (If-Match)
//   GET    /api/v1/invoices/{id}/file     archivo privado vigente (verificado por SHA-256 en el servidor)
// Reintentar la MISMA operación con la misma clave no la duplica. Solo se escriben facturas registradas en SupplyFlow; las
// importadas son de consulta.
import { getCsrf } from '../../apiAuth';
import { forbiddenText } from '../../roleAccess.mjs';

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
export const listInvoices = (o = {}, s) => getJson(`/api/v1/invoices?${qs({ page: 1, page_size: 25, ...o })}`, s);
export const invoiceDetail = (id, s) => one('/api/v1/invoices', id, s);
export const invoiceRequisitions = s => getJson('/api/v1/invoices/requisitions', s);
export const invoiceContext = (id, s) => one('/api/v1/invoices/requisitions', id, s);
export const invoiceControl = s => getJson('/api/v1/invoices/control', s);

// ---------- Escrituras: { ok, status, data } (no lanza por un 4xx/5xx; un fallo de red sí lanza y la pantalla conserva la clave) ----------
async function send(method, path, { body, key, version, json = true }) {
  const token = await getCsrf();
  const headers = { Accept: 'application/json', 'X-SF-CSRF': token, 'Idempotency-Key': key };
  if (json) headers['Content-Type'] = 'application/json'; // FormData: el navegador fija multipart/form-data con su boundary
  if (version !== undefined && version !== null) headers['If-Match'] = `"${version}"`;
  const r = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store', headers, body: json ? JSON.stringify(body) : body });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}
const target = (id, suffix = '') => (UUID.test(String(id)) ? `/api/v1/invoices/${encodeURIComponent(id)}${suffix}` : null);
const invalid = () => Promise.resolve({ ok: false, status: 404, data: { error: { code: 'NOT_FOUND', message: 'Identificador inválido.' } } });

/** Tarjeta 1 · registrar la factura con su archivo (FormData: «payload» + «file»). */
export function createInvoice({ data, file, key }) {
  const form = new FormData();
  form.append('payload', JSON.stringify(data));
  if (file) form.append('file', file, file.name);
  return send('POST', '/api/v1/invoices', { body: form, key, json: false });
}
/** Tarjeta 1 (modo actualización) · editar; `data.file` = { name, type, data (base64) } opcional para reemplazar el archivo. */
export const updateInvoice = ({ id, version, data, key }) => (target(id) ? send('PUT', target(id), { body: data, key, version }) : invalid());
/** Cancelar con motivo (≥ 10 caracteres). La factura se conserva con estatus Cancelada. */
export const cancelInvoice = ({ id, version, reason, key }) => (target(id, '/cancel') ? send('PATCH', target(id, '/cancel'), { body: { reason }, key, version }) : invalid());
/** Eliminar (lógica: se conserva para la auditoría y deja de consultarse) con el número de factura escrito y motivo. */
export const deleteInvoice = ({ id, version, confirm, reason, key }) => (target(id) ? send('DELETE', target(id), { body: { confirm_number: confirm, reason }, key, version }) : invalid());

/** Archivo del navegador → base64 (sin el prefijo data:). */
export const fileToBase64 = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
  reader.onerror = () => reject(reader.error || new Error('No fue posible leer el archivo.'));
  reader.readAsDataURL(file);
});

/** Archivo privado vigente de una factura → { blob, mime, name, revision }. Lanza un Error con status/code si no está disponible. */
export async function invoiceFile(id, signal) {
  const path = target(id, '/file');
  if (!path) throw new Error('Identificador inválido.');
  const r = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal });
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    const error = new Error(r.status === 401 ? 'Tu sesión expiró. Inicia sesión nuevamente.' : r.status === 403 ? forbiddenText(body?.error?.message, ['Tu rol no tiene la sección Factura para abrir sus archivos (Usuarios y roles → Roles y permisos).', 'Your role lacks the Invoice section to open its files.']) : body?.error?.message || 'No fue posible abrir el archivo.');
    error.status = r.status; error.code = body?.error?.code || ''; throw error;
  }
  const disposition = r.headers.get('Content-Disposition') || '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition); const plain = /filename="([^"]+)"/i.exec(disposition);
  let name = plain ? plain[1] : 'factura';
  try { if (star) name = decodeURIComponent(star[1]); } catch { /* nombre ASCII */ }
  return { blob: await r.blob(), mime: (r.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase(), name, revision: Number(r.headers.get('X-SF-Document-Revision')) || null };
}

let statusCache = null;
/** Diagnóstico del guardado (una consulta por minuto); 401/red → null (sin aviso). */
export function invoiceWriteStatus(now = Date.now()) {
  if (statusCache && now - statusCache.at < 60000) return statusCache.promise;
  const promise = fetch('/api/v1/invoices/write-status', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
    .then(r => (r.ok ? r.json() : r.status === 403 ? r.json().catch(() => ({})).then(b => ({ enabled: false, code: 'FORBIDDEN', message: b?.error?.message || '' })) : null)).catch(() => null);
  statusCache = { at: now, promise };
  return promise;
}
export const resetInvoiceWriteStatus = () => { statusCache = null; };
