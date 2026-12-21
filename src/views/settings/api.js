// Configuración · cliente HTTP: lectura (GET con la sesión del servidor; sin datos de demostración) y, desde el 14 dic 2026,
// guardado por pestaña (POST /api/v1/settings/{recurso} con CSRF, If-Match = versión de la pestaña e Idempotency-Key).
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
export const getSettings = signal => getJson('/api/v1/settings', signal);
export const getEmailLog = ({ q = '', status = '', page = 1, page_size = 10 } = {}, signal) => getJson(`/api/v1/settings/email-log?${qs({ q, status, page, page_size })}`, signal);
export const SETTINGS_LOGO_URL = '/api/v1/settings/logo';
export const getWriteStatus = signal => getJson('/api/v1/settings/write-status', signal);
/** Destinatarios disponibles hoy: cuota diaria de referencia (MailApp de Google Workspace) menos los registrados hoy en MariaDB. */
export const getEmailQuota = signal => getJson('/api/v1/settings/email-quota', signal);

/** Identificador de la solicitud (Idempotency-Key): el mismo al reintentar la MISMA operación. */
export function newKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Guarda una pestaña. identity: multipart («payload» JSON + «logo» opcional); las demás: JSON. Lanza Error con status, code y
 * field (sin status si no hubo respuesta: se puede reintentar con la misma clave).
 */
export async function saveSettings({ section, version, key, payload, logo = null }) {
  const t = await fetch('/api/v1/auth/csrf', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).catch(() => ({}));
  const headers = { Accept: 'application/json', 'X-SF-CSRF': t.csrf_token || '', 'Idempotency-Key': key, 'If-Match': `"${version || ''}"` };
  let body;
  if (section === 'identity') {
    body = new FormData();
    body.append('payload', JSON.stringify(payload));
    if (logo) body.append('logo', logo, logo.name || 'logotipo');
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(payload);
  }
  let response;
  try {
    response = await fetch(`/api/v1/settings/${section}`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers, body });
  } catch {
    throw new Error('No fue posible conectar con el sistema. Reintenta: la misma solicitud no se guarda dos veces.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(response.status === 401 ? 'Tu sesión expiró. Inicia sesión nuevamente.' : data?.error?.message || 'No fue posible guardar los cambios. Intenta de nuevo.');
    error.status = response.status; error.code = data?.error?.code; error.field = data?.error?.field;
    throw error;
  }
  return data;
}
