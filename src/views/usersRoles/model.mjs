// Usuarios y roles · lógica pura (sin red). Refleja la autorización REAL del servidor: desde el 11 dic 2026 («Ver y guardar en sus
// secciones») la configuración de cada rol (role_permissions: section.<clave>, role.edit_records) SE APLICA en todos los módulos;
// Master Admin y, desde el 14 dic 2026, «Administrador» del sistema original conservan todo; Compras, Operaciones y Consulta traen su
// configuración predeterminada mientras no se registre otra. Los permisos por documento del usuario (user_permissions) siguen solo registrados.

/** The 19 sections of the original design. 4th value = the section has a screen in the menu (IA and Ayuda do not yet). */
export const SECTIONS = [
  ['inicioDashboard', 'Inicio y Dashboard', 'Home and Dashboard', true],
  ['flujoProceso', 'Flujo del Proceso', 'Process Flow', true],
  ['clientes', 'Clientes', 'Clients', true],
  ['proveedores', 'Proveedores', 'Suppliers', true],
  ['suministrosProveedores', 'Suministros de proveedores', 'Supplier Supplies', true],
  ['contratista', 'Contratista', 'Contractor', true],
  ['solicitudRequisicion', 'Solicitud / Requisición', 'Requisition Request', true],
  ['gestionContratista', 'Gestión del Contratista', 'Contractor Management', true],
  ['cotizacionesComparativo', 'Cotizaciones y Comparativo', 'Quotations & Comparison', true],
  ['ordenesCompra', 'Órdenes de Compra', 'Purchase Orders', true],
  ['recepcionEntrega', 'Recepción y Entrega', 'Reception & Delivery', true],
  ['factura', 'Factura', 'Invoice', true],
  ['serviciosOperativos', 'Servicios Operativos', 'Operational Services', true],
  ['automatizacionIA', 'Automatización con IA', 'AI Automation', false],
  ['matrizGeneral', 'Matriz General', 'General Matrix', true],
  ['reportes', 'Reportes', 'Reports', true],
  ['ayudaInstructivo', 'Ayuda e Instructivo', 'Help & Guide', false],
  ['usuariosRoles', 'Usuarios y roles', 'Users & Roles', true],
  ['configuracion', 'Configuración', 'Settings', true],
];
export const MASTER = 'master_admin';
/** «Administrador» del sistema original: desde el 14 dic 2026 es el mismo rol que Master Admin (acceso total; RoleWriteInput::ADMIN). */
export const ADMIN = 'legacy_role_admin';
export const ADMIN_ROLES = Object.freeze([MASTER, ADMIN]);
export const isAdminRole = code => ADMIN_ROLES.includes(code);
/** ¿Tiene algún rol administrador (Master Admin o Administrador)? */
export const isMaster = codes => (codes || []).some(isAdminRole);

/**
 * Configuración que aplica el servidor a un rol de GET /roles: la registrada y, sin ella, la predeterminada del sistema original
 * (`default_config`: Administrador, Compras, Operaciones, Consulta; 14 dic 2026). null = ninguna.
 */
export const roleConfig = r => (r?.configured ? r.config : r?.default_config) || null;

/**
 * Catálogo visible: con «Administrador» del sistema original, Master Admin se integra a él (`merged_into`, mismo rol) y no se muestra
 * aparte; sus usuarios se suman a la tarjeta de Administrador (`merged_users`).
 */
export function catalogRoles(items = []) {
  const merged = new Map();
  for (const r of items) if (r.merged_into) merged.set(r.merged_into, (merged.get(r.merged_into) || 0) + (Number(r.users) || 0));
  return items.filter(r => !r.merged_into).map(r => (merged.has(r.code) ? { ...r, merged_users: merged.get(r.code) } : r));
}

/**
 * Acceso efectivo que aplica el servidor (ModuleAccess): un rol administrador (Master Admin o Administrador), las 19 secciones con
 * edición y administración; cualquier otro rol, exactamente su configuración (`roleConfig`: registrada o predeterminada) y, sin
 * ella, ninguna sección. «Administrar usuarios y roles» de otros roles se registra; esas operaciones son de los administradores.
 */
export function roleAccess(roleCode, config = null) {
  const master = isAdminRole(roleCode);
  const on = k => (master ? true : !!config?.sections?.[k]);
  const sections = Object.fromEntries(SECTIONS.map(([k]) => [k, on(k)]));
  return {
    sections,
    sectionCount: Object.values(sections).filter(Boolean).length,
    canEdit: master || (!!config?.can_edit && Object.values(sections).some(Boolean)),
    canManageUsers: master,
  };
}

/** Document permissions of the design → permission codes looked up in MariaDB (none are registered today). */
export const DOC_PERMISSIONS = [
  ['customer_quote.prepare', 'Elaborar cotización', 'Prepare quotation', 'quote'],
  ['customer_quote.review', 'Revisar cotización comercial', 'Review commercial quotation', 'quote'],
  ['customer_quote.authorize', 'Autorizar cotización comercial', 'Authorize commercial quotation', 'quote'],
  ['purchase_order.prepare', 'Preparar / comprar', 'Prepare / Buy', 'po'],
  ['purchase_order.review', 'Revisar Orden de Compra', 'Review Purchase Order', 'po'],
  ['purchase_order.authorize', 'Autorizar Orden de Compra', 'Authorize Purchase Order', 'po'],
];

/** Códigos de la CONFIGURACIÓN de un rol (secciones y banderas, 10 dic 2026): no son permisos por documento del usuario. */
export const isRoleConfigCode = code => /^(section|role)\./.test(String(code || ''));

/** Effective permission codes = role permissions ∪ allow overrides − deny overrides. */
export function effectivePermissions(user, roles = []) {
  const byCode = new Map(roles.map(r => [r.code, r]));
  const set = new Set();
  for (const c of user?.role_codes || []) for (const p of byCode.get(c)?.permissions || []) set.add(p.code);
  for (const o of user?.permission_overrides || []) if (o.effect === 'allow') set.add(o.code);
  for (const o of user?.permission_overrides || []) if (o.effect === 'deny') set.delete(o.code);
  return [...set].sort();
}

const BLOCKED = ['blocked', 'locked', 'suspended'];
/** 'active' | 'blocked' | 'inactive' (any other server code is shown as-is but grouped as inactive). */
export const statusKind = u => (u?.status === 'active' ? 'active' : BLOCKED.includes(u?.status) ? 'blocked' : 'inactive');
export const STATUS_LABEL = { active: ['Activo', 'Active'], blocked: ['Bloqueado', 'Blocked'], inactive: ['Inactivo', 'Inactive'] };
/** 'enabled' (can sign in) | 'pending' (access on, credential not activated) | 'none'. */
export const accessKind = u => (!u?.access_enabled ? 'none' : u.credential_state === 'local_validated' && u.status === 'active' ? 'enabled' : 'pending');

/** Operational functions OBSERVED in documents (not configuration flags). */
/** Funciones declaradas en SupplyFlow (excepción allow `function.*` guardada desde la ficha, 9 dic 2026). */
export const declaredFunctions = u => {
  const allow = new Set((u?.permission_overrides || []).filter(o => o.effect === 'allow').map(o => o.code));
  return { buyer: allow.has('function.buyer'), preparer: allow.has('function.preparer'), authorizer: allow.has('function.authorizer') };
};

/**
 * Funciones operativas: observadas en documentos (contadores de /users/functions) o, si se da el usuario, también declaradas
 * en su ficha. `observed`/`declared` separan el origen (lo observado no se edita: proviene de los documentos).
 */
export function functionsOf(f, u = null) {
  const buyerDocs = (f?.po_buyer || 0) + (f?.review_buyer || 0) + (f?.rfq_contact || 0);
  const observed = { buyer: buyerDocs > 0, preparer: (f?.po_preparer || 0) > 0, authorizer: (f?.po_authorizer || 0) > 0 };
  const declared = u ? declaredFunctions(u) : { buyer: false, preparer: false, authorizer: false };
  return {
    buyer: observed.buyer || declared.buyer, buyerDocs,
    preparer: observed.preparer || declared.preparer, preparerDocs: f?.po_preparer || 0,
    authorizer: observed.authorizer || declared.authorizer, authorizerDocs: f?.po_authorizer || 0,
    observed, declared,
  };
}

export function accessSummary(users = [], fnById = new Map()) {
  const fns = users.map(u => functionsOf(fnById.get(u.id), u));
  return {
    people: users.length,
    withAccess: users.filter(u => accessKind(u) === 'enabled').length,
    buyers: fns.filter(f => f.buyer).length,
    preparers: fns.filter(f => f.preparer).length,
    authorizers: fns.filter(f => f.authorizer).length,
    inactiveBlocked: users.filter(u => statusKind(u) !== 'active').length, // "No aparecen en listas activas"
    noAccess: users.filter(u => statusKind(u) === 'active' && !u.access_enabled).length, // personal operativo sin inicio de sesión
    activeAdmins: users.filter(u => isMaster(u.role_codes) && accessKind(u) === 'enabled').length,
    pendingCredentials: users.filter(u => accessKind(u) === 'pending').length,
  };
}

export const fold = v => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function filterUsers(users = [], term = '', fnById = new Map(), en = false) {
  const t = fold(term).trim();
  if (!t) return users;
  return users.filter(u => {
    const f = functionsOf(fnById.get(u.id), u);
    const words = [u.name, u.email, u.position, u.phone, u.company?.name || (en ? 'general use' : 'uso general'), ...(u.roles || []), STATUS_LABEL[statusKind(u)][en ? 1 : 0],
      f.buyer && (en ? 'buyer' : 'comprador'), f.preparer && (en ? 'prepared reviewed' : 'preparo reviso'), f.authorizer && (en ? 'authorized' : 'autorizo')];
    return fold(words.filter(Boolean).join(' ')).includes(t);
  });
}

export const initials = (name = '') => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || 'US';

/** DB DATETIME in UTC ('YYYY-MM-DD HH:MM:SS[.ffffff]') → local 'YYYY-MM-DD HH:MM'. */
export function localDateTime(utc) {
  if (!utc) return '';
  const d = new Date(String(utc).replace(' ', 'T').replace(/(\.\d{3})\d*$/, '$1') + 'Z');
  if (Number.isNaN(d.getTime())) return String(utc);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** Local calendar dates → UTC bounds accepted by /audit-events ('YYYY-MM-DD HH:MM:SS'). */
export function utcBounds(fromYmd = '', toYmd = '') {
  const fmt = d => d.toISOString().slice(0, 19).replace('T', ' ');
  const at = (ymd, end) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d, end ? 23 : 0, end ? 59 : 0, end ? 59 : 0); };
  return { from: fromYmd ? fmt(at(fromYmd, false)) : '', to: toYmd ? fmt(at(toYmd, true)) : '' };
}

export const MODULE_LABELS = { auth: ['Autenticación', 'Authentication'], requisitions: ['Requisiciones', 'Requisitions'], users: ['Usuarios', 'Users'], roles: ['Roles', 'Roles'], clients: ['Clientes', 'Clients'], suppliers: ['Proveedores', 'Suppliers'], purchase_orders: ['Órdenes de compra', 'Purchase orders'] };
const ACTION_LABELS = {
  'auth.login': ['Inicio de sesión', 'Sign in'], 'auth.logout': ['Cierre de sesión', 'Sign out'], 'master.activation': ['Activación de Master Admin', 'Master Admin activation'],
  'requisition.rf1.create': ['Alta de requisición', 'Requisition created'], 'requisition.rf1.update': ['Edición de requisición', 'Requisition updated'],
  'requisition.rf1.regularize': ['Regularización de requisición', 'Requisition regularized'],
  'requisition.draft.create': ['Alta de borrador', 'Draft created'], 'requisition.draft.update': ['Edición de borrador', 'Draft updated'],
  'users.create': ['Alta de usuario', 'User created'], 'users.update': ['Actualización de usuario', 'User updated'],
  'roles.create': ['Alta de rol', 'Role created'], 'roles.update': ['Edición de rol', 'Role updated'], 'roles.delete': ['Eliminación de rol', 'Role deleted'],
  'users.block': ['Bloqueo de usuario', 'User blocked'], 'users.activate': ['Activación de usuario', 'User activated'], 'users.delete': ['Eliminación de usuario', 'User deleted'],
  'users.access.grant_master_admin': ['Habilitar Master Admin', 'Master Admin granted'], 'users.access.reset_password': ['Restablecer contraseña temporal', 'Temporary password reset'],
  'users.access.revoke_master_admin': ['Retirar Master Admin', 'Master Admin revoked'], 'auth.password.change': ['Cambio de contraseña', 'Password change'],
};
export const moduleLabel = (code, en = false) => (code ? MODULE_LABELS[code]?.[en ? 1 : 0] || code : '—');
export const actionLabel = (code, en = false) => ACTION_LABELS[code]?.[en ? 1 : 0] || code;
const CRITICAL = /delete|elimin|block|bloque|cancel|revok|reject|rechaz|deny|deneg|disable|suspend/i;
export const isCritical = e => CRITICAL.test(e?.action || '') || (e?.result && !['success', 'ok'].includes(e.result));
/** Actor shown in the log: current user record, else the legacy snapshot name, else "Sistema". */
export const actorName = (e, en = false) => e?.actor_name || e?.actor_snapshot_name || (en ? 'System' : 'Sistema');

/** Tarjeta 4 → matriz: filtros exactos de cada indicador (mismos criterios que accessSummary). */
export const KPI_FILTERS = {
  access: u => accessKind(u) === 'enabled',
  buyer: (u, f) => functionsOf(f, u).buyer,
  preparer: (u, f) => functionsOf(f, u).preparer,
  authorizer: (u, f) => functionsOf(f, u).authorizer,
  inactive: u => statusKind(u) !== 'active',
};
export const KPI_LABELS = { access: ['Con acceso', 'With access'], buyer: ['Compradores', 'Buyers'], preparer: ['Preparó / Revisó', 'Prepared / Reviewed'], authorizer: ['Autorizadores', 'Authorizers'], inactive: ['Inactivos / bloqueados', 'Inactive / blocked'] };
export const applyKpiFilter = (users = [], key = '', fnById = new Map()) => (KPI_FILTERS[key] ? users.filter(u => KPI_FILTERS[key](u, fnById.get(u.id))) : users);

/** Cuentas que pueden iniciar sesión y no lo han hecho en `days` días (o nunca): candidatas a revisar o bloquear. */
export function staleAccounts(users = [], now = new Date(), days = 90) {
  const limit = now.getTime() - days * 86400000;
  return users.filter(u => accessKind(u) === 'enabled' && (!u.last_login_at || new Date(String(u.last_login_at).replace(' ', 'T').replace(/(\.\d{3})\d*$/, '$1') + 'Z').getTime() < limit));
}

/** Estado de la recomendación de administradores: 'ok' (≥ 2), 'warn' (1) o 'danger' (0). */
export const adminLevel = n => (n >= 2 ? 'ok' : n === 1 ? 'warn' : 'danger');
