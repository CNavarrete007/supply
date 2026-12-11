// Usuarios y roles · tarjeta 3 "Roles y permisos" (crear, editar o eliminar rol + catálogo) · lógica pura (sin red).
// Guardado en MariaDB (autorizado el 10 dic 2026): POST /api/v1/roles, POST /api/v1/roles/{code} (If-Match) y
// DELETE /api/v1/roles/{code}, con motivo y la contraseña del administrador. La configuración (secciones, edición, administración)
// se registra en role_permissions y el servidor la APLICA desde el 11 dic 2026 (ver sus secciones; guardar con «Puede editar
// registros»). Un rol sin configuración registrada se precarga con su acceso efectivo (Master Admin: todo; los demás: nada).
import { SECTIONS, MASTER, roleAccess } from './model.mjs';

const clean = v => String(v ?? '').trim();
const squash = v => clean(v).replace(/\s+/g, ' ');
const fold = v => clean(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Sections checked by default in a new role (as in the design). */
export const DEFAULT_SECTIONS = ['inicioDashboard', 'ayudaInstructivo'];

export const emptyRole = (withDefaults = true) => ({
  code: '', name: '', description: '', canEdit: false, canManageUsers: false,
  sections: Object.fromEntries(SECTIONS.map(([k]) => [k, withDefaults && DEFAULT_SECTIONS.includes(k)])),
});

/** Registered role → form: its configuration recorded in MariaDB or, if it has none yet, the effective server access. */
export function fromRole(r) {
  if (!r) return emptyRole();
  if (r.configured && r.config) {
    const s = r.config.sections || {};
    return { code: r.code, name: r.name || '', description: r.description || '', canEdit: !!r.config.can_edit, canManageUsers: !!r.config.can_manage_users,
      sections: Object.fromEntries(SECTIONS.map(([k]) => [k, !!s[k]])) };
  }
  const a = roleAccess(r.code);
  return { code: r.code, name: r.name || '', description: r.description || '', canEdit: a.canEdit, canManageUsers: r.code === MASTER, sections: { ...a.sections } };
}

/** Role code derived from the name: ascii, lowercase, underscores (e.g. "Compras Norte" → "compras_norte"). Same rule as the server. */
export const roleCodeOf = name => fold(name).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);

export const sectionCount = f => Object.values(f.sections || {}).filter(Boolean).length;

/** { ok, errors, warnings, first }. ctx: roles (catalog), editing (registered role or null). */
export function validateRole(f, { roles = [], editing = null } = {}, en = false) {
  const m = (es, e) => (en ? e : es);
  const errors = {}; const warnings = [];
  const name = squash(f.name);
  if (!name) errors.name = m('Indica el nombre del rol.', 'Enter the role name.');
  else if (name.length < 3 || name.length > 128) errors.name = m('El nombre debe tener entre 3 y 128 caracteres.', 'The name must be 3 to 128 characters.');
  else if (editing?.is_system && name !== squash(editing.name)) errors.name = m('Es un rol del sistema: su nombre no se cambia.', 'It is a system role: its name cannot change.');
  else if (roles.some(r => fold(r.name) === fold(name) && r.code !== editing?.code)) errors.name = m('Ya existe un rol con ese nombre.', 'A role with that name already exists.');
  else if (!editing) {
    const code = roleCodeOf(name);
    if (code.length < 3) errors.name = m('El nombre debe contener letras o números para generar el código del rol.', 'The name must contain letters or numbers to build the role code.');
    else if (roles.some(r => r.code === code)) errors.name = m(`El código "${code}" ya existe; usa otro nombre.`, `Code "${code}" already exists; use another name.`);
  }
  if (squash(f.description).length > 500) errors.description = m('Máximo 500 caracteres.', 'Maximum 500 characters.');
  if (!sectionCount(f)) errors.sections = m('Selecciona al menos una sección permitida.', 'Select at least one allowed section.');
  if (f.canManageUsers && !f.sections.usuariosRoles) errors.sections = m('Para administrar usuarios y roles, permite la sección "Usuarios y roles".', 'To manage users and roles, allow the "Users & Roles" section.');
  if (editing?.code === MASTER && (!f.canManageUsers || !f.canEdit || !f.sections.usuariosRoles)) errors.master = m('Master Admin debe conservar la edición, la administración de usuarios y roles y la sección "Usuarios y roles" (si no, nadie podría administrar el sistema).', 'Master Admin must keep editing, user and role administration and the "Users & Roles" section (otherwise no one could administer the system).');
  if (f.canEdit && !SECTIONS.some(([k, , , connected]) => connected && f.sections[k] && k !== 'inicioDashboard' && k !== 'ayudaInstructivo')) warnings.push(m('El rol puede editar, pero no tiene ninguna sección operativa permitida.', 'The role can edit, but has no operational section allowed.'));
  if (editing && editing.users > 0) warnings.push(m(`El cambio afectaría a ${editing.users} usuario(s) asignado(s).`, `The change would affect ${editing.users} assigned user(s).`));
  const keys = Object.keys(errors);
  return { ok: !keys.length, errors, warnings, first: keys.length ? errors[keys[0]] : '' };
}

/** Changed fields of an edit (labels). */
export function changedRoleFields(f, original, en = false) {
  if (!original) return [];
  const m = (es, e) => (en ? e : es);
  const out = [];
  if (squash(f.name) !== squash(original.name)) out.push(m('nombre', 'name'));
  if (squash(f.description) !== squash(original.description)) out.push(m('descripción', 'description'));
  if (!!f.canEdit !== !!original.canEdit) out.push(m('edición de registros', 'record editing'));
  if (!!f.canManageUsers !== !!original.canManageUsers) out.push(m('administración de usuarios y roles', 'user and role administration'));
  const diff = SECTIONS.filter(([k]) => !!f.sections[k] !== !!original.sections[k]).length;
  if (diff) out.push(m(`${diff} sección(es)`, `${diff} section(s)`));
  return out;
}

/** Catalog card pills: sections with effective access and mode, plus the configuration recorded in MariaDB. */
export function roleCardInfo(r, en = false) {
  const a = roleAccess(r.code, r.configured ? r.config : null);
  const mode = a.canEdit ? ['edit', en ? 'Editing' : 'Edición', 'bg-emerald-50 text-emerald-700 border-emerald-200']
    : a.sectionCount ? ['read', en ? 'Read only' : 'Solo consulta', 'bg-amber-50 text-amber-800 border-amber-200']
      : ['none', en ? 'No effective access' : 'Sin acceso efectivo', 'bg-slate-100 text-slate-600 border-slate-200'];
  const registered = r.configured && r.config ? Object.values(r.config.sections || {}).filter(Boolean).length : null;
  return { sections: a.sectionCount, mode: mode[0], modeText: mode[1], modeTone: mode[2], users: Number(r.users) || 0, registered };
}

/** Deletion: never a system role, an imported role nor a role in use (design rule + server). Null = deletable. */
export function roleDeleteBlock(r, en = false) {
  const m = (es, e) => (en ? e : es);
  if (r.is_system || r.code === MASTER) return m('Es un rol del sistema: no puede eliminarse.', 'It is a system role: it cannot be deleted.');
  if (r.imported) return m('Es un rol importado del sistema anterior: se conserva para la trazabilidad y no puede eliminarse.', 'It is a role imported from the previous system: it is kept for traceability and cannot be deleted.');
  if (Number(r.users) > 0) return m(`Rol en uso por ${r.users} usuario(s): los roles en uso no pueden eliminarse. Reasigna a esos usuarios primero.`, `Role in use by ${r.users} user(s): roles in use cannot be deleted. Reassign those users first.`);
  return null;
}

// ---------------------------------------------------------------- guardado en MariaDB (10 dic 2026)

/** Reason of the confirmation (10–500 characters, whitespace squashed as the server does). */
export function roleReasonError(reason, en = false) {
  const n = squash(reason).length;
  return n >= 10 && n <= 500 ? '' : en ? 'Write the reason (10 to 500 characters).' : 'Escribe el motivo (10 a 500 caracteres).';
}

/** First problem of the confirmation step (reason, administrator password and, to delete, the exact name). '' = ready. */
export function roleConfirmProblem({ reason = '', password = '', typed = null, role = null } = {}, en = false) {
  const m = (es, e) => (en ? e : es);
  const r = roleReasonError(reason, en);
  if (r) return r;
  if (!password) return m('Escribe tu contraseña para confirmar.', 'Type your password to confirm.');
  if (typed !== null && clean(typed) !== role?.name) return m('Escribe exactamente el nombre del rol para confirmar la eliminación.', 'Type the exact role name to confirm the deletion.');
  return '';
}

/** JSON body of POST /roles and POST /roles/{code}. */
export function rolePayload(f, { reason = '', password = '' } = {}) {
  return {
    name: squash(f.name), description: squash(f.description), can_edit: !!f.canEdit, can_manage_users: !!f.canManageUsers,
    sections: Object.fromEntries(SECTIONS.map(([k]) => [k, !!f.sections?.[k]])), reason: squash(reason), actor_password: password,
  };
}

/** JSON body of DELETE /roles/{code}. */
export const roleDeleteBody = ({ reason = '', password = '', typed = '' } = {}) => ({ reason: squash(reason), actor_password: password, confirm_name: clean(typed) });

/** Success message after create / update / delete. */
export function roleDone(out, en = false) {
  const m = (es, e) => (en ? e : es);
  if (out?.action === 'delete') return m(`Rol ${out.name} (${out.code}) eliminado de MariaDB. La bitácora conserva su configuración.`, `Role ${out.name} (${out.code}) deleted from MariaDB. The activity log keeps its configuration.`);
  const n = Object.values(out?.config?.sections || {}).filter(Boolean).length;
  const affected = out?.users_affected ? m(` Afecta a ${out.users_affected} usuario(s) asignado(s).`, ` It affects ${out.users_affected} assigned user(s).`) : '';
  const base = out?.action === 'create'
    ? m(`Rol ${out.name} registrado en MariaDB con el código ${out.code} y ${n} sección(es).`, `Role ${out.name} recorded in MariaDB with code ${out.code} and ${n} section(s).`)
    : m(`Rol ${out?.name} actualizado en MariaDB (${n} sección(es)).`, `Role ${out?.name} updated in MariaDB (${n} section(s)).`);
  return base + affected + m(' Se aplica de inmediato: quienes tienen este rol ven solo esas secciones desde su siguiente consulta.', ' It applies immediately: people with this role see only those sections from their next request.');
}

const KNOWN = ['STANDARD_ROLE_CONFLICT', 'MASTER_ROLE_MISSING', 'INVALID_ROLE', 'ROLE_NAME_TAKEN', 'ROLE_CODE_TAKEN', 'SYSTEM_ROLE_NAME', 'MASTER_ROLE_REQUIRED', 'NO_CHANGES', 'STALE_VERSION', 'SYSTEM_ROLE', 'ROLE_IMPORTED',
  'ROLE_IN_USE', 'NAME_CONFIRMATION_MISMATCH', 'REAUTH_FAILED', 'TOO_MANY_ATTEMPTS', 'IDEMPOTENCY_CONFLICT', 'IDEMPOTENCY_IN_PROGRESS', 'USERADMIN_NOT_PROVISIONED',
  'USERADMIN_ACCOUNT_REJECTED', 'USERADMIN_GRANTS_INCOMPLETE'];
/** Safe error message: the server text only for known codes. */
export function roleError(res, en = false) {
  const m = (es, e) => (en ? e : es);
  const er = res?.data?.error || {};
  if (KNOWN.includes(er.code) && er.message) return er.message;
  if (res?.status === 404) return m('El rol ya no existe (pudo eliminarse en otra sesión). Se actualizó el catálogo.', 'The role no longer exists. The catalog was refreshed.');
  if (res?.status === 401) return m('Tu sesión terminó. Inicia sesión de nuevo; no se aplicaron cambios.', 'Your session ended. Sign in again; no changes were applied.');
  if (res?.status === 403) return m('Solo un Master Admin guarda, edita o elimina roles. No se aplicaron cambios.', 'Only a Master Admin can save, edit or delete roles. No changes were applied.');
  if (!res?.status) return m('Sin conexión con la API. No se aplicaron cambios; puedes reintentar.', 'No connection with the API. No changes were applied; you can retry.');
  return m('No se pudo guardar el rol. No se confirmaron cambios; intenta de nuevo.', 'The role could not be saved. Nothing was saved; try again.');
}

/** Retry with the same Idempotency-Key only after a wrong password, the rate limit, an in-flight request or a lost answer. */
export const roleKeepKey = res => !res?.status || res.status >= 500 || ['REAUTH_FAILED', 'TOO_MANY_ATTEMPTS', 'IDEMPOTENCY_IN_PROGRESS'].includes(res?.data?.error?.code);

// ---------------------------------------------------------------- los 4 roles del diseño original (11 dic 2026)

/** Motivo propuesto (el administrador puede cambiarlo; queda en la bitácora). */
export const STANDARD_REASON = ['Aplicar los 4 roles del diseño original: Administrador, Compras, Operaciones y Consulta.',
  'Apply the 4 original roles: Administrator, Purchasing, Operations and Read-only.'];

/** Una línea legible por rol del plan (GET /roles/standard). */
export function standardLine(t, en = false) {
  const m = (es, e) => (en ? e : es);
  const n = t?.config?.sections?.length || 0;
  const what = [m(`${n} sección(es)`, `${n} section(s)`), t?.config?.can_edit ? m('guarda', 'saves') : m('solo consulta', 'view only')];
  if (t?.config?.can_manage_users) what.push(m('administra usuarios y roles', 'manages users and roles'));
  const users = t?.users ? m(` · ${t.users} usuario(s)`, ` · ${t.users} user(s)`) : '';
  if (t?.action === 'create') return m(`Se crea «${t.name}» (código ${t.code}): ${what.join(', ')}.`, `"${t.name}" is created (code ${t.code}): ${what.join(', ')}.`);
  if (t?.action === 'none') return m(`«${t.name}» (${t.code}) ya está aplicado${users}.`, `"${t.name}" (${t.code}) is already applied${users}.`);
  const from = t?.name_before && t.name_before !== t.name ? m(`«${t.name_before}» pasa a «${t.name}»`, `"${t.name_before}" becomes "${t.name}"`) : m(`«${t?.name}» se actualiza`, `"${t?.name}" is updated`);
  const by = t?.matched_by === 'name' ? m(' (localizado por su nombre)', ' (found by its name)') : '';
  return `${from} (${m('código', 'code')} ${t?.code}${by}${users}): ${what.join(', ')}.`;
}

/** Estado del plan para la tarjeta: 'applied' | 'conflict' | 'ready' | 'loading' | 'error'. */
export function standardState(plan) {
  if (!plan || plan.status === 'loading') return 'loading';
  if (plan.status === 'error') return 'error';
  if (plan.data?.applied) return 'applied';
  if (plan.data?.conflicts?.length) return 'conflict';
  return 'ready';
}

/** Conflictos (otro rol ya usa uno de los 4 nombres o códigos). */
export function standardConflictText(c, en = false) {
  const m = (es, e) => (en ? e : es);
  return c?.type === 'code'
    ? m(`El código ${c.code} ya existe en otro rol: «${c.target}» no puede crearse.`, `Code ${c.code} already exists in another role: "${c.target}" cannot be created.`)
    : m(`El rol «${c?.name}» (código ${c?.code}${c?.users ? `, ${c.users} usuario(s)` : ''}) ya usa el nombre «${c?.target}». Renómbralo con «Editar» o elimínalo y vuelve a revisar.`,
      `Role "${c?.name}" (code ${c?.code}) already uses the name "${c?.target}". Rename it with "Edit" or delete it and review again.`);
}

/** Mensaje tras aplicar. */
export function standardDone(out, en = false) {
  const m = (es, e) => (en ? e : es);
  const n = out?.changed?.length || 0;
  return m(`Roles del diseño original aplicados en MariaDB (${n} cambio(s); ${out?.users_affected || 0} usuario(s) con Administrador o Compras). Se aplican de inmediato en el servidor; quien tenga la sesión abierta ve su menú nuevo al recargar la página.`,
    `Original roles applied in MariaDB (${n} change(s)). They apply immediately on the server; people already signed in see their new menu after reloading the page.`);
}

/** Primer problema de la confirmación (motivo y contraseña). '' = listo. */
export const standardConfirmProblem = ({ reason = '', password = '' } = {}, en = false) => roleConfirmProblem({ reason, password }, en);

/** Cuerpo JSON de POST /roles/standard/apply. */
export const standardBody = ({ reason = '', password = '' } = {}) => ({ reason: squash(reason), actor_password: password });
