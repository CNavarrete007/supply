// Servicios Operativos · cliente HTTP: consultas (GET con la sesión del servidor; sin datos de demostración) y, desde el
// 2 dic 2026, las escrituras de la requisición maestra de servicio y del expediente (cuenta servicewrite; CSRF + Idempotency-Key,
// igual que Gestión del Contratista). Reintentar la MISMA operación con la misma clave no la duplica.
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
const qs = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
export const servicesMatrix = (o = {}, signal) => getJson(`/api/v1/services/matrix?${qs({ page: 1, page_size: 10, client: 'all', buyer: 'all', ...o })}`, signal);
export const serviceDetail = (id, signal) => (/^[0-9a-f-]{36}$/i.test(String(id)) ? getJson(`/api/v1/services/${encodeURIComponent(id)}`, signal) : Promise.reject(new Error('Identificador inválido.')));
// Sección 2 "Nueva solicitud" (solo lectura): catálogo de tipos, referencia interna sugerida y disponibilidad de folio.
// El folio del cliente se genera con la regla vigente de Solicitud / Requisición (GET /recovery/folio, sin escritura).
export const serviceRequestCatalog = signal => getJson('/api/v1/services/new-request', signal);
export const serviceRequestReference = ({ project = '', date }, signal) => getJson(`/api/v1/services/new-request/reference?${new URLSearchParams({ project, date })}`, signal);
export const serviceRequestAvailability = ({ folio = '', reference = '' }, signal) => getJson(`/api/v1/services/new-request/availability?${qs({ folio, reference })}`, signal);
export const requisitionClients = signal => getJson('/api/v1/recovery/catalogs', signal);
export const requisitionFolio = ({ client, date }, signal) => getJson(`/api/v1/recovery/folio?${new URLSearchParams({ client_id: client, date, mode: 'formal' })}`, signal);
// Formulario "Nuevo servicio" (solo lectura): proveedores y sus OC vigentes para "Contratación de proveedor".
export const serviceContracting = signal => getJson('/api/v1/services/new-request/contracting', signal);

// Escrituras: { ok, status, data } (nunca lanzan por un 4xx/5xx; un fallo de red sí lanza y la pantalla conserva la clave para reintentar).
async function write(method, path, { data, key }) {
  const token = await getCsrf();
  const r = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-SF-CSRF': token, 'Idempotency-Key': key },
    body: JSON.stringify(data) });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}
/** Sección 2 «+ Nueva solicitud», paso 3: requisición maestra de servicio (ruta Servicio, una partida «1 servicio»). */
export const createServiceRequisition = op => write('POST', '/api/v1/services/requisitions', op);
/** Formulario «Nuevo servicio»: expediente en service_orders (folio SRV-AÑO-00000) vinculado a su requisición maestra. */
export const createService = op => write('POST', '/api/v1/services', op);
let statusCache = null;
/** Diagnóstico del guardado (una consulta por minuto); 401/403/red → null (sin aviso). */
export function serviceWriteStatus(now = Date.now()) {
  if (statusCache && now - statusCache.at < 60000) return statusCache.promise;
  const promise = fetch('/api/v1/services/write-status', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
    .then(r => (r.ok ? r.json() : null)).catch(() => null);
  statusCache = { at: now, promise };
  return promise;
}
export const resetServiceWriteStatus = () => { statusCache = null; };
