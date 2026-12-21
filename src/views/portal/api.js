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
// Origen de la pestaña del portal (se recuerda en esa pestaña con sessionStorage, solo una marca sin datos del cliente, y la
// dirección se limpia para que quede /portal). Al «Cerrar sesión» la pestaña regresa a donde empezó:
//  - /portal?origen=sistema: abierta desde el módulo interno «Portal del Cliente» → inicio del sistema (SYSTEM_HOME; 17 dic 2026).
//  - /portal?origen=login: el cliente entró desde la pestaña «Portal del cliente» de la pantalla de inicio de sesión del sistema →
//    regresa a esa pantalla con la pestaña del cliente abierta (LOGIN_CLIENT_PATH; 21 dic 2026, pedido del usuario).
// Un cliente que entra directo a /portal no tiene marca y se queda en su pantalla de acceso (no se le manda al acceso interno).
const ORIGIN_PARAM = 'origen';
const ORIGIN_SYSTEM = 'sistema';
const ORIGIN_LOGIN = 'login';
const ORIGINS = [ORIGIN_SYSTEM, ORIGIN_LOGIN];
const ORIGIN_KEY = 'sf_portal_origin';
export const PORTAL_FROM_SYSTEM_PATH = `${PORTAL_PATH}?${ORIGIN_PARAM}=${ORIGIN_SYSTEM}`;
export const PORTAL_FROM_LOGIN_PATH = `${PORTAL_PATH}?${ORIGIN_PARAM}=${ORIGIN_LOGIN}`;
export const SYSTEM_HOME = '/';
// Pantalla de inicio de sesión con la pestaña «Portal del cliente» abierta y el aviso «Cerraste tu sesión del portal».
const LOGIN_TAB_PARAM = 'acceso';
const LOGIN_TAB_CLIENT = 'cliente';
export const LOGIN_CLIENT_PATH = `${SYSTEM_HOME}?${LOGIN_TAB_PARAM}=${LOGIN_TAB_CLIENT}`;
/** Origen de esta pestaña del portal: 'sistema' | 'login' | null (entró directo). */
export function takeSystemOrigin() {
  let origin = null;
  try {
    const params = new URLSearchParams(window.location.search);
    const asked = params.get(ORIGIN_PARAM);
    if (ORIGINS.includes(asked)) {
      origin = asked;
      try { window.sessionStorage.setItem(ORIGIN_KEY, asked); } catch { /* sin almacenamiento: vale para esta carga */ }
    } else {
      const kept = window.sessionStorage.getItem(ORIGIN_KEY);
      origin = ORIGINS.includes(kept) ? kept : null;
    }
    if (params.has(ORIGIN_PARAM)) {
      params.delete(ORIGIN_PARAM);
      const query = params.toString();
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
    }
  } catch { /* navegador sin acceso a la dirección o al almacenamiento */ }
  return origin;
}
/** A dónde regresa la pestaña al cerrar la sesión del cliente según su origen (null = se queda en /portal). */
export const portalReturnPath = origin => (origin === ORIGIN_LOGIN ? LOGIN_CLIENT_PATH : origin === ORIGIN_SYSTEM ? SYSTEM_HOME : null);
export function forgetSystemOrigin() {
  try { window.sessionStorage.removeItem(ORIGIN_KEY); } catch { /* */ }
}
/** Pantalla de inicio de sesión: ¿llegó del cierre de sesión del portal (/?acceso=cliente)? Solo lee la dirección. */
export const loginOpensClientTab = () => {
  try { return new URLSearchParams(window.location.search).get(LOGIN_TAB_PARAM) === LOGIN_TAB_CLIENT; } catch { return false; }
};
/** Quita «?acceso=cliente» de la dirección (sin recargar ni agregar historial). */
export function clearLoginTabParam() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (!params.has(LOGIN_TAB_PARAM)) return;
    params.delete(LOGIN_TAB_PARAM);
    const query = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  } catch { /* */ }
}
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
