// Usuarios y roles · cliente HTTP: consulta (GET, sesión del servidor; sin datos de demostración), gestión de acceso
// (POST /users/{id}/access con CSRF, If-Match e Idempotency-Key; 25 nov 2026) y alta/actualización (POST /users y /users/{id}; 9 dic 2026).
async function getJson(path, signal) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(response.status === 403 ? 'Tu sesión no tiene permiso para consultar usuarios.' : response.status === 401 ? 'Tu sesión expiró. Inicia sesión nuevamente.' : body?.error?.message || 'No se pudieron consultar los datos de MariaDB.');
    error.status = response.status; error.code = body?.error?.code;
    throw error;
  }
  return body;
}

/**
 * Every page of /users (fixed 50 per page on the server). `companies` = whether each user's company could be read
 * (U1_APPLIED, U1_PENDING, C1_PENDING or UNAVAILABLE; the worst state of all pages).
 */
export async function allUsers(signal, onProgress) {
  let page = 1, items = [], total = 0, companies = 'U1_APPLIED';
  do {
    const r = await getJson(`/api/v1/users?page=${page}`, signal);
    total = Number(r.total) || 0; items = items.concat(r.items || []); page += 1;
    if (r.companies !== 'U1_APPLIED') companies = r.companies || 'UNAVAILABLE';
    if (onProgress) onProgress(items, total);
  } while (items.length < total && page <= 200 && !signal?.aborted);
  return { items, total, companies };
}
/** «Empresa / contratista» (U1): active contractor, companies registered in Contratista and whether the assignment can be saved. */
export const userCompanies = signal => getJson('/api/v1/users/companies', signal);
export const listRoles = signal => getJson('/api/v1/roles', signal);
/** Session user (public id and roles), used to prevent self-lockout in the user form. */
export const authMe = signal => getJson('/api/v1/auth/me', signal);
export const userFunctions = signal => getJson('/api/v1/users/functions', signal);
export function auditEvents(filters = {}, signal) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== null && v !== '' && v !== 'all') params.set(k, String(v));
  return getJson(`/api/v1/audit-events?${params}`, signal);
}

// Alta y actualización de usuarios (9 dic 2026): multipart «payload» (JSON) + «photo» opcional, con CSRF, Idempotency-Key y,
// al actualizar, If-Match. La misma `key` al reintentar la MISMA operación (el servidor la repite sin duplicar).
export const writeStatus = signal => getJson('/api/v1/users/write-status', signal);
export async function saveUser({ id = '', version = null, key, payload, photo = null }) {
  const t = await fetch('/api/v1/auth/csrf', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).catch(() => ({}));
  const body = new FormData();
  body.append('payload', JSON.stringify(payload));
  if (photo) body.append('photo', photo, photo.name || 'fotografia');
  const headers = { Accept: 'application/json', 'X-SF-CSRF': t.csrf_token || '', 'Idempotency-Key': key };
  if (id) headers['If-Match'] = `"${version}"`;
  const r = await fetch(id ? `/api/v1/users/${encodeURIComponent(id)}` : '/api/v1/users', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers, body });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}
// BLOQUEAR / ACTIVAR / ELIMINAR desde la matriz (9 dic 2026): JSON {action, reason, actor_password, confirm_email}, con CSRF,
// Idempotency-Key (la misma al reintentar la misma acción) e If-Match (versión que muestra la matriz).
export async function userLifecycle({ id, version, key, data }) {
  const t = await fetch('/api/v1/auth/csrf', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).catch(() => ({}));
  const r = await fetch(`/api/v1/users/${encodeURIComponent(id)}/status`, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-SF-CSRF': t.csrf_token || '', 'Idempotency-Key': key, 'If-Match': `"${version}"` },
    body: JSON.stringify(data) });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data: body };
}
// Roles (10 dic 2026): crear (POST /roles), editar (POST /roles/{code}, If-Match) y eliminar (DELETE /roles/{code}, If-Match),
// JSON con motivo y la contraseña del administrador, CSRF e Idempotency-Key (la misma al reintentar la MISMA operación).
export const roleWriteStatus = signal => getJson('/api/v1/roles/write-status', signal);
async function roleRequest(method, path, { version = null, key, data }) {
  const t = await fetch('/api/v1/auth/csrf', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).catch(() => ({}));
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json', 'X-SF-CSRF': t.csrf_token || '', 'Idempotency-Key': key };
  if (version) headers['If-Match'] = `"${version}"`;
  const r = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store', headers, body: JSON.stringify(data) });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data: body };
}
export const saveRole = ({ code = '', version = null, key, data }) => roleRequest('POST', code ? `/api/v1/roles/${encodeURIComponent(code)}` : '/api/v1/roles', { version: code ? version : null, key, data });
export const deleteRole = ({ code, version, key, data }) => roleRequest('DELETE', `/api/v1/roles/${encodeURIComponent(code)}`, { version, key, data });
// Los 4 roles del diseño original (11 dic 2026): plan (GET) y aplicación (POST, If-Match = versión del plan revisado), JSON
// {reason, actor_password}, CSRF e Idempotency-Key.
export const standardRolesPlan = signal => getJson('/api/v1/roles/standard', signal);
export const applyStandardRoles = ({ version, key, data }) => roleRequest('POST', '/api/v1/roles/standard/apply', { version, key, data });
/** Fotografía privada (Master Admin o la propia persona); `version` evita mostrar una imagen anterior. */
export const photoUrl = (id, version) => `/api/v1/users/${encodeURIComponent(id)}/photo?v=${Number(version) || 0}`;
