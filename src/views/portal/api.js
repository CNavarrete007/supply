// Portal del Cliente · clientes HTTP:
//  - VISTA PREVIA INTERNA (Master Admin, solo lectura; sesión interna del servidor): /api/v1/portal/preview/...
//  - ACCESO DEL CLIENTE (número de cliente + clave generada por el sistema; cookie HttpOnly del portal): /api/v1/portal/client/...
//    La clave solo viaja en el POST de inicio de sesión; nunca se guarda en el navegador ni se escribe en la consola.
async function getJson(path, signal, client = false) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(response.status === 401 ? (client ? 'Tu sesión terminó. Inicia sesión con tu número de cliente y tu clave.' : 'Tu sesión expiró. Inicia sesión nuevamente.')
      : response.status === 403 ? 'No tienes acceso a este módulo.'
        : response.status === 404 ? (client ? 'El documento no existe o no está disponible para ti.' : 'El documento no existe o el cliente no puede verlo.')
          : body?.error?.message || (client ? 'No se pudo consultar tu información. Intenta más tarde.' : 'No fue posible consultar MariaDB.'));
    error.status = response.status; error.code = body?.error?.code || ''; throw error;
  }
  return body;
}
const seg = v => encodeURIComponent(String(v || ''));
export const previewClients = signal => getJson('/api/v1/portal/preview/clients', signal);
export const previewClient = (client, signal) => getJson(`/api/v1/portal/preview/clients/${seg(client)}`, signal);
export const previewRequisition = (client, requisition, signal) => getJson(`/api/v1/portal/preview/clients/${seg(client)}/requisitions/${seg(requisition)}`, signal);
export const previewQuote = (client, quote, signal) => getJson(`/api/v1/portal/preview/clients/${seg(client)}/quotes/${seg(quote)}`, signal);
export const clientLogoUrl = client => `/api/v1/catalogs/clients/${seg(client)}/logo`;

// ---- Acceso del cliente ----
export const PORTAL_PATH = '/portal';
async function csrf() {
  const response = await fetch('/api/v1/auth/csrf', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.csrf_token) { const e = new Error('El portal del cliente no está disponible por el momento. Intenta más tarde.'); e.status = response.status || 503; throw e; }
  return body.csrf_token;
}
async function postJson(path, payload) {
  const token = await csrf();
  const response = await fetch(path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-SF-CSRF': token }, body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body?.error?.message || 'El portal del cliente no está disponible por el momento. Intenta más tarde.');
    error.status = response.status; error.code = body?.error?.code || ''; throw error;
  }
  return body;
}
/** Sesión vigente del portal (null si no hay). */
export async function clientSession(signal) {
  try { return await getJson('/api/v1/portal/client/session', signal, true); } catch (e) { if (e.status === 401) return null; throw e; }
}
export const clientLogin = (client, key) => postJson('/api/v1/portal/client/login', { client: String(client || ''), key: String(key || '') });
export const clientLogout = () => postJson('/api/v1/portal/client/logout', {});
export const clientMe = signal => getJson('/api/v1/portal/client/me', signal, true);
export const clientRequisition = (requisition, signal) => getJson(`/api/v1/portal/client/requisitions/${seg(requisition)}`, signal, true);
export const clientQuote = (quote, signal) => getJson(`/api/v1/portal/client/quotes/${seg(quote)}`, signal, true);
export const clientOwnLogoUrl = () => '/api/v1/portal/client/logo';
