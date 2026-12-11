// Usuarios y roles · tarjeta 1 "Alta y actualización de usuarios" · lógica pura (sin red).
// Guardado habilitado (autorizado el 9 dic 2026): POST /api/v1/users (alta) y POST /api/v1/users/{id} (actualización, If-Match),
// multipart «payload» + «photo», con la contraseña del administrador (reautenticación), motivo e Idempotency-Key.
// La contraseña que se escribe aquí es TEMPORAL: la persona la cambia en su primer inicio de sesión (vence a las 72 h).
// Nunca se guarda en el navegador ni se muestra en mensajes.
// Empresa / contratista (U1, 10 dic 2026): «uso general» ('') = sin empresa específica; una empresa registrada en Contratista se
// guarda en people.contractor_company_id. Con U2 la organización (contratista activo, p. ej. GRUPO GEREZ) es una opción propia: su
// valor es el public_id de la organización (people.contractor_is_organization). Solo se envía cuando cambia.
import { DOC_PERMISSIONS, functionsOf, effectivePermissions, isMaster, MASTER, statusKind } from './model.mjs';

export const FUNCTIONS = [
  ['buyer', '🛒 Comprador', '🛒 Buyer', 'Aparece en Comprador, responsables de compras y contacto de RFQ.', 'Appears as Buyer, purchasing owner and RFQ contact.'],
  ['preparer', '✍️ Preparó / Revisó', '✍️ Prepared / Reviewed', 'Aparece en Preparó de la OC y Revisó de cotizaciones.', 'Appears as PO "Prepared by" and quote "Reviewed by".'],
  ['authorizer', '✅ Autorizó', '✅ Authorized', 'Aparece en Autorizó de órdenes y cotizaciones.', 'Appears as "Authorized by" on orders and quotes.'],
];
export const STATUSES = [['active', 'Activo', 'Active'], ['inactive', 'Inactivo', 'Inactive'], ['blocked', 'Bloqueado', 'Blocked']];
export const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const PHOTO_MAX = 2 * 1024 * 1024;
export const PASSWORD_MIN = 8; // contraseña temporal
export const PERMANENT_PASSWORD_MIN = 12; // contraseña definitiva: la misma política que la que elige la persona
/** Tipo de la contraseña que escribe el Master Admin (11 dic 2026): definitiva (inicia sesión con ella) o temporal (72 h). */
export const PASSWORD_MODES = [
  ['permanent', 'Definitiva: la persona inicia sesión con ella', 'Permanent: the person signs in with it'],
  ['temporary', 'Temporal: deberá cambiarla al iniciar sesión (vence en 72 h)', 'Temporary: must be changed at sign-in (expires in 72 h)'],
];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const clean = v => String(v ?? '').trim();
const fold = v => clean(v).toLowerCase();
const squash = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const NO_FN = () => ({ buyer: false, preparer: false, authorizer: false });

export const emptyUser = () => ({
  id: '', name: '', email: '', position: '', phone: '', company: '', role: '', status: 'active', access: true, password: '', pwMode: 'permanent', photo: null,
  photoStored: false, removePhoto: false, distinct: false, observed: NO_FN(), declaredBase: NO_FN(),
  functions: NO_FN(), perms: Object.fromEntries(DOC_PERMISSIONS.map(d => [d[0], false])),
});

/**
 * Form loaded from a registered user. Functions = observed in documents (locked, they come from the documents) OR declared in
 * SupplyFlow (editable, stored as `function.*`); document permissions = effective (role ∪ allow − deny).
 */
export function fromUser(u, roles = [], fn = null) {
  if (!u) return emptyUser();
  const f = functionsOf(fn, u);
  const eff = new Set(effectivePermissions(u, roles));
  const codes = u.role_codes || [];
  return {
    ...emptyUser(), id: u.id, name: u.name || '', email: u.email || '', position: u.position || '', phone: u.phone || '', company: u.company?.id || '',
    role: codes.includes(MASTER) ? MASTER : codes[0] || '', status: statusKind(u), access: !!u.access_enabled,
    photoStored: !!u.photo, observed: { ...f.observed },
    declaredBase: { buyer: eff.has('function.buyer'), preparer: eff.has('function.preparer'), authorizer: eff.has('function.authorizer') },
    functions: { buyer: f.buyer || eff.has('function.buyer'), preparer: f.preparer || eff.has('function.preparer'), authorizer: f.authorizer || eff.has('function.authorizer') },
    perms: Object.fromEntries(DOC_PERMISSIONS.map(d => [d[0], eff.has(d[0])])),
  };
}

/**
 * «Empresa / contratista» control of the form, from GET /users/companies (catalog), the `companies` state of GET /users and the
 * user being edited. { enabled, reason, options:[{id,name,disabled,kind,reason?}], active, organization } — the first option is
 * the organization itself (active contractor, kind 'organization'; disabled with its reason until the U2 migration is applied),
 * then the companies registered in Contratista (inactive ones disabled unless it is the person's current company);
 * «Sin empresa específica / uso general» is always the '' option.
 */
export function companyControl(catalog, listState, editing = null, me = null, en = false) {
  const m = (es, e) => (en ? e : es);
  const current = editing?.company?.id || '';
  const org = catalog?.active_contractor || null;
  const opt = catalog?.organization_option || null;
  const orgReason = !org ? '' : opt?.enabled ? ''
    : opt?.code === 'U2_MIGRATION_REQUIRED' || !opt ? m(`Para elegir ${org.name} (la organización, contratista activo) como opción propia falta aplicar una sola vez la migración U2 en este equipo (docs/usuarios/EMPRESA_CONTRATISTA.md).`, `Choosing ${org.name} (the organization, active contractor) as its own option requires applying the U2 migration once on this computer.`)
      : m('La cuenta useradmin aún no tiene el permiso de la migración U2: ejecuta «useradmin-db-tools provision» una vez (docs/usuarios/EMPRESA_CONTRATISTA.md).', 'The useradmin account lacks the U2 permission: run «useradmin-db-tools provision» once.');
  const orgOption = org ? [{ id: org.id, kind: 'organization', disabled: !!orgReason && org.id !== current, reason: orgReason,
    name: `${org.name} ${opt?.enabled ? m('(contratista activo)', '(active contractor)') : m('(contratista activo · requiere U2)', '(active contractor · requires U2)')}` }] : [];
  const options = [...orgOption, ...(catalog?.items || []).map(c => ({ id: c.id, kind: 'company', name: c.status === 'active' ? c.name : `${c.name} ${m('(inactiva)', '(inactive)')}`, disabled: c.status !== 'active' && c.id !== current }))];
  const active = org?.name || '';
  const organization = org ? { id: org.id, name: org.name, enabled: !orgReason, reason: orgReason } : null;
  const off = reason => ({ enabled: false, reason, options, active, organization });
  if (!catalog) return off(m('No se pudo consultar el catálogo de empresas de Contratista; la empresa no se puede cambiar ahora.', 'The Contratista company catalog could not be read; the company cannot be changed now.'));
  if (catalog.code === 'C1_MIGRATION_REQUIRED') return off(m('Contratista aún no registra empresas en MariaDB (migración C1): solo aplica el uso general.', 'Contratista does not register companies in MariaDB yet (C1 migration): only general use applies.'));
  if (catalog.code === 'U1_MIGRATION_REQUIRED') return off(m('Para asignar una empresa registrada en Contratista falta aplicar una sola vez la migración U1 en este equipo (docs/usuarios/EMPRESA_CONTRATISTA.md). Mientras tanto la persona queda en uso general.', 'Assigning a company registered in Contratista requires applying the U1 migration once on this computer. Meanwhile the person stays in general use.'));
  if (!catalog.enabled) return off(m('La cuenta useradmin aún no tiene los 2 permisos de la migración U1: ejecuta «useradmin-db-tools provision» una vez (docs/usuarios/EMPRESA_CONTRATISTA.md).', 'The useradmin account lacks the 2 U1 permissions: run «useradmin-db-tools provision» once.'));
  if (listState && listState !== 'U1_APPLIED') return off(m('No se pudo leer la empresa registrada de cada usuario; recarga la página antes de cambiarla.', 'The registered company of each user could not be read; reload the page before changing it.'));
  if (editing && me && editing.id === me.public_id) return off(m('Tu propia empresa la cambia otro Master Admin.', 'Another Master Admin changes your own company.'));
  return { enabled: true, reason: '', options, active, organization };
}

export const credentialActive = u => u?.credential_state === 'local_validated';

/** Why a PERMANENT password is not acceptable (same rule as the server: UserAccessInput::passwordProblem), or ''. */
export function permanentPasswordProblem(pw, email, en = false) {
  const m = (es, e) => (en ? e : es);
  const chars = [...String(pw ?? '')];
  if (/[\u0000-\u001f\u007f]/.test(pw)) return m('La contraseña contiene caracteres no permitidos.', 'The password contains characters that are not allowed.');
  if (chars.length < PERMANENT_PASSWORD_MIN || new TextEncoder().encode(pw).length > 128) return m(`La contraseña definitiva debe tener entre ${PERMANENT_PASSWORD_MIN} y 128 caracteres.`, `The permanent password must have ${PERMANENT_PASSWORD_MIN} to 128 characters.`);
  if (!/\p{L}/u.test(pw) || !/\p{N}/u.test(pw)) return m('La contraseña definitiva debe combinar letras y números.', 'The permanent password must combine letters and numbers.');
  if (new Set(chars).size < 5) return m('La contraseña repite demasiados caracteres.', 'The password repeats too many characters.');
  const local = fold(String(email ?? '').split('@')[0]);
  if (local.length >= 4 && String(pw).toLowerCase().includes(local)) return m('La contraseña no puede contener el usuario (la parte del correo antes de @).', 'The password cannot contain the user name (the part of the email before @).');
  return '';
}

/**
 * Password required (same rule as the server): access enabled and the account has no password to keep — new users, no stored
 * hash, or access being turned on again for a credential that is not active. Editing a user whose access is already on keeps its
 * current (or pending temporary) password.
 */
export function passwordRequired(f, editing) {
  if (!f.access) return false;
  if (!editing) return true;
  if (editing.credential_state === 'external') return false;
  const noHash = editing.credential_set === undefined ? !credentialActive(editing) : !editing.credential_set;
  return noHash || (!editing.access_enabled && !credentialActive(editing));
}

/** The result is (or keeps being) a Master Admin with access; true when it was not one before (needs the distinct-person confirmation). */
export function grantsMasterAdmin(f, editing) {
  const after = f.role === MASTER && f.access && f.status === 'active';
  if (!after) return false;
  if (!editing) return true;
  return !(isMaster(editing.role_codes) && editing.access_enabled && statusKind(editing) === 'active');
}

const SELF_FIELDS = ['email', 'company', 'role', 'status', 'access', 'password', 'functions', 'perms'];
/** Changed keys of an update (machine names) — used for the own-account rule. */
export function changedKeys(f, original) {
  if (!original) return [];
  const out = [];
  for (const k of ['name', 'email', 'position', 'phone', 'company', 'role', 'status', 'access']) if (clean(f[k]) !== clean(original[k])) out.push(k);
  if (f.password) out.push('password');
  if (f.photo || (f.removePhoto && original.photoStored)) out.push('photo');
  if (FUNCTIONS.some(([k]) => !!f.functions[k] !== !!original.functions[k])) out.push('functions');
  if (DOC_PERMISSIONS.some(([k]) => !!f.perms[k] !== !!original.perms[k])) out.push('perms');
  return out;
}

/**
 * { ok, errors, warnings, first }.
 * ctx: users (registered), editing (registered user being updated or null), original (form loaded from it), me (session /auth/me
 * user), activeAdmins, roles.
 */
export function validateUser(f, { users = [], editing = null, original = null, me = null, activeAdmins = 0, roles = [], company = null } = {}, en = false) {
  const m = (es, e) => (en ? e : es);
  const errors = {}; const warnings = [];
  const name = squash(f.name);
  if (!name) errors.name = m('Indica el nombre completo.', 'Enter the full name.');
  else if (name.length < 3 || name.length > 255) errors.name = m('El nombre debe tener entre 3 y 255 caracteres.', 'The name must be 3 to 255 characters.');
  const email = clean(f.email);
  if (!email) errors.email = m('Indica el usuario / correo.', 'Enter the username / email.');
  else if (email.length > 254 || !EMAIL.test(email)) errors.email = m('Correo inválido (ej. nombre@grupogerez.com).', 'Invalid email (e.g. name@company.com).');
  else if (users.some(u => fold(u.email) === fold(email) && u.id !== editing?.id)) errors.email = m('Ya existe un usuario con ese correo.', 'A user with that email already exists.');
  const position = squash(f.position);
  if (!position) errors.position = m('Indica el puesto de trabajo.', 'Enter the job title.');
  else if (position.length > 255) errors.position = m('Máximo 255 caracteres.', 'Maximum 255 characters.');
  const phone = clean(f.phone);
  if (phone) {
    const digits = phone.replace(/\D/g, '').length;
    if (phone.length > 80 || !/^[+()\d\s.-]+$/.test(phone) || digits < 7 || digits > 15) errors.phone = m('Teléfono inválido (7 a 15 dígitos; se permiten +, espacios, guiones y paréntesis).', 'Invalid phone (7 to 15 digits; +, spaces, dashes and parentheses allowed).');
  }
  if (company && clean(f.company) !== clean(original?.company)) {
    const opt = company.options.find(o => o.id === f.company);
    if (!company.enabled) errors.company = company.reason;
    else if (f.company && !opt) errors.company = m('La empresa elegida ya no está registrada en Contratista. Recarga la página.', 'The chosen company is no longer registered in Contratista. Reload the page.');
    else if (opt?.disabled) errors.company = opt.reason || m('La empresa elegida está inactiva en Contratista: elige otra o «uso general».', 'The chosen company is inactive in Contratista: choose another or general use.');
  }
  if (!f.role) errors.role = m('Selecciona el rol de acceso.', 'Select the access role.');
  else if (roles.length && !roles.some(r => r.code === f.role)) errors.role = m('El rol seleccionado no existe en MariaDB.', 'The selected role does not exist in MariaDB.');
  if (!STATUSES.some(s => s[0] === f.status)) errors.status = m('Selecciona el estatus.', 'Select the status.');
  const pw = String(f.password ?? '');
  if (f.access) {
    const temporary = f.pwMode === 'temporary';
    const strong = pw && !temporary ? permanentPasswordProblem(pw, email, en) : '';
    if (passwordRequired(f, editing) && !pw) errors.password = m('La contraseña es obligatoria al habilitar el acceso al sistema.', 'The password is required when system access is enabled.');
    else if (strong) errors.password = strong;
    else if (pw && pw.length < PASSWORD_MIN) errors.password = m(`La contraseña debe tener mínimo ${PASSWORD_MIN} caracteres.`, `The password must have at least ${PASSWORD_MIN} characters.`);
    else if (pw.length > 128) errors.password = m('Máximo 128 caracteres.', 'Maximum 128 characters.');
    else if (pw && /[\u0000-\u001f\u007f]/.test(pw)) errors.password = m('La contraseña contiene caracteres no permitidos.', 'The password contains characters that are not allowed.');
    else if (pw && fold(pw) === fold(email)) errors.password = m('La contraseña no puede ser igual al correo.', 'The password cannot equal the email.');
    else if (pw && editing?.credential_state === 'external') errors.password = m('Se autentica con un proveedor externo: su contraseña no se administra aquí.', 'Authenticates with an external provider: its password is not managed here.');
  }
  if (f.photo) {
    if (!PHOTO_TYPES.includes(f.photo.type)) errors.photo = m('La fotografía debe ser PNG, JPG o WebP.', 'The photo must be PNG, JPG or WebP.');
    else if (!f.photo.size) errors.photo = m('El archivo está vacío.', 'The file is empty.');
    else if (f.photo.size > PHOTO_MAX) errors.photo = m('La fotografía no debe exceder 2 MB.', 'The photo must not exceed 2 MB.');
  }
  if (editing) {
    const self = me && editing.id === me.public_id;
    const losesRole = f.role !== MASTER || !f.access || f.status !== 'active';
    const losesAdmin = losesRole || (!!pw && f.pwMode === 'temporary'); // una contraseña TEMPORAL nueva deja de contar como Master Admin activo
    if (self && original && changedKeys(f, original).some(k => SELF_FIELDS.includes(k))) errors.self = m('En tu propia cuenta solo puedes cambiar nombre, puesto, teléfono y fotografía: rol, estatus, acceso, correo, contraseña, funciones y permisos los cambia otro Master Admin.', 'On your own account you can only change name, job title, phone and photo; another Master Admin changes role, status, access, email, password, functions and permissions.');
    else if (self && isMaster(editing.role_codes) && losesRole) errors.self = m('No puedes quitarte el rol de Master Admin, desactivarte ni retirarte el acceso a ti mismo.', 'You cannot remove your own Master Admin role, deactivate yourself or remove your own access.');
    else if (isMaster(editing.role_codes) && editing.access_enabled && credentialActive(editing) && statusKind(editing) === 'active' && activeAdmins <= 1 && losesAdmin) errors.self = m('Debe quedar al menos un Master Admin activo con acceso al sistema.', 'At least one active Master Admin with system access must remain.');
  }
  if ((f.perms['customer_quote.prepare'] && f.perms['customer_quote.authorize']) || (f.perms['purchase_order.prepare'] && f.perms['purchase_order.authorize'])) {
    warnings.push(m('La misma persona podrá elaborar y autorizar: en cada documento la autorización debe hacerla alguien distinto a quien lo elaboró.', 'The same person could prepare and authorize: on each document the authorization must be done by someone other than the preparer.'));
  }
  // A new Master Admin (or one granted again) must be a different person: confirmed with a checkbox of the form (no self-approval).
  if (grantsMasterAdmin(f, editing) && !f.distinct) errors.distinct = m('Marca «Confirmo que esta persona es distinta de mí»: un nuevo Master Admin debe ser otra persona.', 'Check «I confirm this person is different from me»: a new Master Admin must be another person.');
  if (!f.access && f.role === MASTER) warnings.push(m('Un Master Admin sin acceso al sistema no podrá iniciar sesión.', 'A Master Admin without system access will not be able to sign in.'));
  const keys = Object.keys(errors);
  return { ok: !keys.length, errors, warnings, first: keys.length ? errors[keys[0]] : '' };
}

/** Changed fields of an update (labels), to report what will be saved. The password is listed only as "contraseña". */
export function changedFields(f, original, en = false) {
  const m = (es, e) => (en ? e : es);
  const label = { name: m('nombre', 'name'), email: m('correo', 'email'), position: m('puesto', 'job title'), phone: m('teléfono', 'phone'), company: m('empresa / contratista', 'company / contractor'), role: m('rol', 'role'), status: m('estatus', 'status'),
    access: m('acceso', 'access'), password: m('contraseña', 'password'), photo: m('fotografía', 'photo'), functions: m('funciones operativas', 'operational functions'), perms: m('permisos por documento', 'document permissions') };
  return changedKeys(f, original).map(k => label[k]);
}

/**
 * JSON «payload» of the multipart request. Functions observed in documents are not sent as declared (they are locked in the form):
 * only what the administrator declares is stored. Without access no password is sent. `company` is sent only when it changes
 * (alta: only when a company is chosen; '' = back to «uso general»): absent means «no change» for the server. Direct save (10 dic 2026): no administrator password nor reason is sent;
 * the server records an automatic reason in the activity log.
 */
export function userPayload(f, needDistinct, original = null) {
  const company = clean(f.company);
  const sendCompany = original ? company !== clean(original.company) : company !== '';
  return {
    name: squash(f.name), email: clean(f.email), position: squash(f.position), phone: clean(f.phone), ...(sendCompany ? { company } : {}), role: f.role, status: f.status, access: !!f.access,
    password: f.access ? String(f.password || '') : '',
    ...(f.access && f.password ? { password_mode: f.pwMode === 'temporary' ? 'temporary' : 'permanent' } : {}),
    functions: Object.fromEntries(FUNCTIONS.map(([k]) => [k, f.observed?.[k] ? !!f.declaredBase?.[k] : !!f.functions[k]])),
    perms: Object.fromEntries(DOC_PERMISSIONS.map(d => [d[0], !!f.perms[d[0]]])),
    remove_photo: !f.photo && !!f.removePhoto, distinct_person: !!(needDistinct && f.distinct),
  };
}

/** Server error → [tone, message] (Spanish first). */
export function saveError(status, code, message, en = false) {
  const m = (es, e) => (en ? e : es);
  if (!status) return ['danger', m(`No se confirmó el resultado (${message || 'sin respuesta'}). Pulsa «Guardar usuario» para reintentar la MISMA operación: no se duplicará.`, 'The result was not confirmed. Press "Save user" to retry the SAME operation; it will not be duplicated.')];
  if (status === 401) return ['danger', m('Tu sesión expiró. Inicia sesión nuevamente; no se guardó nada.', 'Your session expired; nothing was saved.')];
  if (code === 'REAUTH_FAILED') return ['danger', m('Tu contraseña no es correcta. No se guardó nada.', 'Your password is not correct. Nothing was saved.')];
  if (code === 'TOO_MANY_ATTEMPTS') return ['danger', m('Demasiados intentos de confirmación. Espera 15 minutos.', 'Too many confirmation attempts. Wait 15 minutes.')];
  if (status === 403) return ['danger', message || m('Solo un Master Admin registra usuarios.', 'Only a Master Admin records users.')];
  if (code === 'STALE_VERSION') return ['warn', m('El usuario cambió desde que se abrió (otra persona lo guardó). Se recargó la ficha: revisa y vuelve a guardar.', 'The user changed since it was opened. The record was reloaded: review and save again.')];
  if (code === 'IDEMPOTENCY_CONFLICT') return ['warn', m('La solicitud anterior se envió con otros datos. Vuelve a pulsar «Guardar usuario».', 'The previous request had other data. Press "Save user" again.')];
  if (['USERADMIN_NOT_PROVISIONED', 'USERADMIN_ACCOUNT_REJECTED', 'USERADMIN_GRANTS_INCOMPLETE'].includes(code)) return ['danger', `${message} ${m('Pasos: docs/usuarios/ALTA_USUARIOS.md.', 'Steps: docs/usuarios/ALTA_USUARIOS.md.')}`];
  return [status >= 500 ? 'danger' : 'warn', message || m('No se pudo guardar el usuario.', 'The user could not be saved.')];
}

/** Success message of a save (never includes a password); for an update, `fields` lists what was saved (changedFields). */
export function saveDone(out, en = false, fields = []) {
  const m = (es, e) => (en ? e : es);
  const what = fields.length ? `: ${fields.join(', ')}` : '';
  const parts = [out.action === 'create' ? m(`Usuario registrado en MariaDB: ${out.name} (${out.email}).`, `User recorded in MariaDB: ${out.name} (${out.email}).`)
    : m(`Cambios guardados en MariaDB: ${out.name} (versión ${out.version})${what}.`, `Changes saved in MariaDB: ${out.name} (version ${out.version})${what}.`)];
  if (out.credential_mode === 'permanent') parts.push(m('Contraseña definitiva registrada: la persona ya puede iniciar sesión con ella. Entrégala por un canal seguro.', 'Permanent password recorded: the person can now sign in with it. Deliver it securely.'));
  if (out.temporary_password_set) parts.push(m(`Contraseña temporal registrada: entrégala por un canal seguro; al iniciar sesión deberá cambiarla${out.temporary_password_expires_at ? ` (vence ${new Date(out.temporary_password_expires_at).toLocaleString('es-MX')})` : ''}.`, 'Temporary password recorded: deliver it securely; it must be changed at sign-in.'));
  if (out.action === 'create' && !out.access_enabled) parts.push(m('Sin acceso al sistema (personal operativo).', 'No system access (operational staff).'));
  if (out.sessions_revoked) parts.push(m(`Se cerraron ${out.sessions_revoked} sesión(es) abiertas de la persona.`, `${out.sessions_revoked} open session(s) were closed.`));
  if (out.replayed) parts.push(m('(Ya se había guardado: no se duplicó.)', '(It had already been saved: not duplicated.)'));
  return parts.join(' ');
}
