// Usuarios y roles · tarjeta 2 "Matriz de usuarios" · lógica pura (sin red).
// BLOQUEAR, ACTIVAR y ELIMINAR (9 dic 2026) se guardan con POST /api/v1/users/{id}/status: aquí se validan (motivo,
// contraseña del administrador, correo exacto al eliminar y protecciones visibles) y se arma el cuerpo y los mensajes.
// El servidor decide en último término (propia cuenta, último Master Admin, versión e historial completo).
// Editar abre la tarjeta 1 en modo actualización.
import { statusKind, isMaster, accessKind, functionsOf } from './model.mjs';

const clean = v => String(v ?? '').trim();

/** "13/10/2026, 5:26:06 p.m." (es-MX) from a UTC DATETIME; '' when missing. */
export function lastAccessText(utc, en = false) {
  if (!utc) return '';
  const d = new Date(String(utc).replace(' ', 'T').replace(/(\.\d{3})\d*$/, '$1') + 'Z');
  if (Number.isNaN(d.getTime())) return String(utc);
  return d.toLocaleString(en ? 'en-US' : 'es-MX');
}

/** Header badge: active accounts and registered people. */
export function matrixBadge(users = [], en = false) {
  const active = users.filter(u => statusKind(u) === 'active').length;
  return en ? `${active} active · ${users.length} staff` : `${active} activos · ${users.length} operativos`;
}

/**
 * Second line of "Puesto / Empresa": the person's company (U1, 10 dic 2026: a company registered in Contratista; with U2 also the
 * organization itself, e.g. GRUPO GEREZ; null = «uso general») and phone. An inactive company is marked.
 */
export function companyLine(u, en = false) {
  const c = u?.company;
  const name = c?.name ? `${clean(c.name)}${c.status && c.status !== 'active' ? (en ? ' (inactive)' : ' (inactiva)') : ''}` : (en ? 'General use' : 'Uso general');
  return [name, clean(u?.phone)].filter(Boolean).join(' · ');
}

/** Access pill of "Rol / Acceso". */
export function accessPill(u, en = false) {
  const k = accessKind(u);
  if (k === 'enabled') return { text: en ? 'Access enabled' : 'Acceso habilitado', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  // Bloqueado o inactivo con su contraseña ya definida: el acceso está suspendido por el estatus, no falta la credencial.
  if (k === 'pending' && statusKind(u) !== 'active' && u.credential_state === 'local_validated') return { text: en ? 'Access suspended' : 'Acceso suspendido', tone: 'bg-rose-50 text-rose-700 border-rose-200' };
  if (k === 'pending') return { text: en ? 'Credential pending' : 'Credencial pendiente', tone: 'bg-amber-50 text-amber-800 border-amber-200' };
  return { text: en ? 'No system access' : 'Sin acceso al sistema', tone: 'bg-slate-100 text-slate-600 border-slate-200' };
}

/** BLOQUEAR for active users, ACTIVAR for blocked/inactive ones. */
export const toggleAction = u => (statusKind(u) === 'active' ? 'block' : 'activate');

/** Why the block/activate action cannot proceed (protections), or null. */
export function toggleBlock(u, { me = null, activeAdmins = 0 } = {}, en = false) {
  if (toggleAction(u) !== 'block') return null;
  const m = (es, e) => (en ? e : es);
  if (me && u.id === me.public_id) return m('No puedes bloquear tu propia cuenta.', 'You cannot block your own account.');
  if (isMaster(u.role_codes) && accessKind(u) === 'enabled' && activeAdmins <= 1) return m('Es el único Master Admin activo: debe quedar al menos uno con acceso.', 'It is the only active Master Admin: at least one with access must remain.');
  return null;
}

/** Reason required to block or activate (traceability): 10–500 characters. */
export function reasonError(reason, en = false) {
  const r = clean(reason);
  if (r.length < 10) return en ? 'Describe the reason (minimum 10 characters).' : 'Describe el motivo (mínimo 10 caracteres).';
  if (r.length > 500) return en ? 'Maximum 500 characters.' : 'Máximo 500 caracteres.';
  return '';
}

/** Deletion: never yourself, never with history (documents or sign-ins) — those are blocked instead. Null = deletable. */
export function deleteBlock(u, fn, { me = null } = {}, en = false) {
  const m = (es, e) => (en ? e : es);
  if (me && u.id === me.public_id) return m('No puedes eliminar tu propia cuenta.', 'You cannot delete your own account.');
  const f = functionsOf(fn);
  const docs = f.buyerDocs + f.preparerDocs + f.authorizerDocs;
  if (docs > 0 || u.last_login_at) {
    const parts = [docs > 0 && m(`${docs} documento(s)`, `${docs} document(s)`), u.last_login_at && m('accesos registrados', 'recorded sign-ins')].filter(Boolean).join(m(' y ', ' and '));
    return m(`No se elimina: tiene historial (${parts}) que debe conservarse para auditoría. Para retirarle el acceso usa BLOQUEAR.`, `Not deleted: it has history (${parts}) that must be kept for audit. To remove its access use BLOCK.`);
  }
  return null;
}

/** Exact email confirmation for deletion (case-insensitive, trimmed). */
export const emailConfirmed = (u, typed) => !!clean(u?.email) && clean(typed).toLowerCase() === clean(u.email).toLowerCase();

/** Acción que se envía al servidor: block | activate (según el estatus) o delete. */
export const lifecycleAction = (kind, u) => (kind === 'delete' ? 'delete' : toggleAction(u));

/** Problema de la confirmación (motivo, contraseña y, al eliminar, correo exacto), o ''. */
export function lifecycleProblem(kind, u, { reason = '', password = '', typed = '' } = {}, en = false) {
  const m = (es, e) => (en ? e : es);
  const r = reasonError(reason, en);
  if (r) return r;
  if (kind === 'delete' && !emailConfirmed(u, typed)) return m('Escribe el correo exacto del usuario para confirmar.', 'Type the exact email of the user to confirm.');
  if (!password) return m('Escribe tu contraseña para confirmar.', 'Type your password to confirm.');
  return '';
}

/** Cuerpo JSON de POST /api/v1/users/{id}/status. */
export function lifecycleBody(kind, u, { reason = '', password = '', typed = '' } = {}) {
  const body = { action: lifecycleAction(kind, u), reason: clean(reason).replace(/\s+/g, ' '), actor_password: password };
  if (kind === 'delete') body.confirm_email = clean(typed);
  return body;
}

/** Mensaje de éxito con lo que hizo el servidor. */
export function lifecycleDone(out, en = false) {
  const m = (es, e) => (en ? e : es);
  const who = `${out?.name || ''} (${out?.email || ''})`;
  const closed = out?.sessions_revoked > 0 ? m(` Se cerraron ${out.sessions_revoked} sesión(es) abierta(s).`, ` ${out.sessions_revoked} open session(s) were closed.`) : '';
  if (out?.action === 'block') return m(`Usuario bloqueado correctamente: ${who}. No podrá iniciar sesión; sus documentos e historial se conservan.${closed}`, `User blocked successfully: ${who}. They cannot sign in; documents and history are kept.${closed}`);
  if (out?.action === 'activate') return m(`Usuario activado correctamente: ${who}.${out?.access_enabled ? '' : ' Aún no tiene acceso al sistema: habilítalo en su ficha si lo necesita.'}`, `User activated successfully: ${who}.${out?.access_enabled ? '' : ' They still have no system access: enable it in their record if needed.'}`);
  return m(`Usuario eliminado: ${who}. Ya no aparece en las listas, su correo quedó libre y la bitácora conserva su alta y su eliminación.${closed}`, `User deleted: ${who}. It no longer appears in lists, its email was released and the log keeps its creation and deletion.${closed}`);
}

/** Mensaje de error seguro para la respuesta del servidor (nunca expone datos internos). */
export function lifecycleError(res, en = false) {
  const m = (es, e) => (en ? e : es);
  const er = res?.data?.error || {};
  const known = ['USER_HAS_HISTORY', 'SELF_NOT_ALLOWED', 'LAST_ADMIN', 'INVALID_TRANSITION', 'EMAIL_CONFIRMATION_MISMATCH', 'REAUTH_FAILED', 'TOO_MANY_ATTEMPTS', 'STALE_VERSION', 'INVALID_USER',
    'USERADMIN_NOT_PROVISIONED', 'USERADMIN_ACCOUNT_REJECTED', 'USERADMIN_GRANTS_INCOMPLETE', 'USER_HISTORY_UNAVAILABLE', 'IDEMPOTENCY_CONFLICT', 'IDEMPOTENCY_IN_PROGRESS'];
  if (known.includes(er.code) && er.message) return er.message;
  if (res?.status === 404) return m('El usuario ya no existe (pudo eliminarse en otra sesión). Se actualizó la matriz.', 'The user no longer exists. The matrix was refreshed.');
  if (res?.status === 401) return m('Tu sesión terminó. Inicia sesión de nuevo; no se aplicaron cambios.', 'Your session ended. Sign in again; no changes were applied.');
  if (res?.status === 403) return m('Solo un Master Admin bloquea, activa o elimina usuarios. No se aplicaron cambios.', 'Only a Master Admin can block, activate or delete users. No changes were applied.');
  if (!res?.status) return m('No fue posible conectar con el sistema. No se aplicaron cambios; puedes reintentar.', 'Could not connect to the system. No changes were applied; you can retry.');
  return m('No se pudo aplicar el cambio. No se confirmaron cambios; intenta de nuevo.', 'The change could not be applied. Nothing was saved; try again.');
}
