// Acceso efectivo por rol (11 dic 2026, autorizado por el usuario: «Ver y guardar en sus secciones»).
// El servidor APLICA la configuración de «Roles y permisos» (Usuarios y roles, tarjeta 3) y la entrega en /auth/me → user.access:
// {master, sections, can_edit, can_manage_users, configured, enforced}. Aquí solo se decide qué mostrar; el servidor decide qué se
// permite (un módulo oculto también responde 403 si se llama directo).

/** Pestaña del menú → sección de «Roles y permisos» (claves de RoleWriteInput::SECTIONS). */
export const TAB_SECTIONS = Object.freeze({
  dashboard: 'inicioDashboard',
  process: 'flujoProceso',
  portal: 'clientes',
  clients: 'clientes',
  suppliers: 'proveedores',
  supply: 'suministrosProveedores',
  contractors: 'contratista',
  requisition: 'solicitudRequisicion',
  contractor_mgmt: 'gestionContratista',
  quotes: 'cotizacionesComparativo',
  purchase_orders: 'ordenesCompra',
  reception: 'recepcionEntrega',
  invoice: 'factura',
  operational_services: 'serviciosOperativos',
  general_matrix: 'matrizGeneral',
  reports: 'reportes',
  users_roles: 'usuariosRoles',
  config: 'configuracion',
});

/** Pestañas donde se registran datos (el aviso «solo consulta» se muestra en ellas). */
export const WRITE_TABS = Object.freeze(['clients', 'suppliers', 'supply', 'contractors', 'requisition', 'contractor_mgmt', 'quotes', 'purchase_orders', 'reception', 'invoice', 'operational_services']);

/** Rol sin configuración registrada (ni secciones ni «Puede editar registros»). */
export function unconfigured(access) {
  return !!access && !access.master && access.configured === false;
}

/**
 * Sin `access` (servidor anterior a esta versión) no se oculta nada: el servidor sigue decidiendo. Tampoco con un rol SIN
 * configuración (`configured: false`): conserva el comportamiento anterior (menú completo; el servidor responde 403 en los módulos
 * reservados) para que nadie se quede con la pantalla vacía. Solo un rol configurado ve únicamente sus secciones.
 */
export function tabAllowed(access, tab) {
  if (!access || access.master || unconfigured(access)) return true;
  const section = TAB_SECTIONS[tab];
  if (!section) return false;
  return Array.isArray(access.sections) && access.sections.includes(section);
}

/** Menú con solo las pestañas permitidas; los grupos vacíos desaparecen. */
export function filterMenu(menu, access) {
  return (menu || []).map(g => ({ ...g, items: g.items.filter(i => tabAllowed(access, i.id)) })).filter(g => g.items.length > 0);
}

/** Primera pestaña permitida (null si el rol no tiene ninguna sección con pantalla). */
export function firstAllowedTab(menu, access) {
  for (const g of menu || []) for (const i of g.items) if (tabAllowed(access, i.id)) return i.id;
  return null;
}

/** ¿El rol consulta esta pestaña sin poder guardar? */
export function readOnlyTab(access, tab) {
  return !!access && !access.master && !unconfigured(access) && !access.can_edit && WRITE_TABS.includes(tab) && tabAllowed(access, tab);
}

/**
 * Texto de un 403 de guardado. El servidor explica si al rol le falta la sección, «Puede editar registros» o si la operación es solo
 * de Master Admin; ese texto se muestra tal cual (en inglés, su equivalente). Sin él, `fallback` ([es, en]).
 */
export function forbiddenText(message, fallback, en = false) {
  const s = typeof message === 'string' ? message.trim() : '';
  if (/solo consulta esta sección/.test(s)) return en ? 'Your role can only view this section: saving requires "Can edit records" (Users & roles → Roles & permissions).' : s;
  if (/no tiene acceso a esta sección/.test(s)) return en ? 'Your role has no access to this section. A Master Admin can allow it in Users & roles → Roles & permissions.' : s;
  if (/solo la realiza un Master Admin/.test(s)) return en ? 'Only a Master Admin can perform this operation.' : s;
  if (/aún no tiene secciones configuradas/.test(s)) return en ? 'Your role has no sections configured yet: a Master Admin (Administrator) can apply the 4 original roles or configure it in Users & roles → Roles & permissions.' : s;
  return en ? fallback[1] : fallback[0];
}

/** Texto genérico (sin mensaje del servidor) para «tu rol no permite …». */
export function roleDenied(whatEs, whatEn) {
  return [`Tu rol no permite ${whatEs}: requiere la sección y «Puede editar registros» (un Master Admin lo configura en Usuarios y roles → Roles y permisos).`,
    `Your role cannot ${whatEn}: it needs the section and "Can edit records" (a Master Admin sets it in Users & roles → Roles & permissions).`];
}
