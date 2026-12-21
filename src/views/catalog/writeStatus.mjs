// Catálogos · estado del guardado en MariaDB (GET /api/v1/catalogs/write-status, solo lectura, Master Admin).
// Traduce el diagnóstico del servidor a un aviso claro que se muestra al abrir Clientes, Proveedores, Suministros y Categorías,
// antes de capturar, en lugar de descubrirlo al final del formulario. No habilita nada: solo explica qué falta y quién lo resuelve.

export const WRITE_STATUS_URL = '/api/v1/catalogs/write-status';
export const WRITE_BLOCKING_CODES = ['CATALOG_WRITE_NOT_PROVISIONED', 'CATALOG_WRITE_ACCOUNT_REJECTED', 'CATALOG_WRITE_GRANTS_INCOMPLETE'];
// Ruta de la guía técnica: ya no se muestra en la interfaz (21 dic 2026, pedido del usuario: sin detalles técnicos); la conserva
// docs/ para el administrador. `entity.guide` se acepta por compatibilidad y se ignora.
// const DEFAULT_GUIDE = 'docs/clientes/ALTA_EDICION_CLIENTES.md';

// Tablas que usa el guardado de cada pantalla: un permiso faltante de OTRA tabla no afecta a esa pantalla (no se avisa ahí).
export const WRITE_TABLES = {
  clients: ['clients', 'business_entities', 'party_contacts', 'party_contact_channels', 'files', 'entity_files', 'audit_events', 'idempotency_keys'],
  suppliers: ['suppliers', 'business_entities', 'party_contacts', 'party_contact_channels', 'files', 'entity_files', 'categories', 'audit_events', 'idempotency_keys'],
  supplies: ['supplier_offerings', 'suppliers', 'business_entities', 'categories', 'audit_events', 'idempotency_keys'],
  categories: ['categories', 'requisition_items', 'suppliers', 'supplier_offerings', 'audit_events', 'idempotency_keys'],
  company: ['organizations', 'contractor_companies', 'files', 'audit_events', 'idempotency_keys'], // contractor_companies: alta de empresas (C1)
};

/** entity: { es: 'clientes', en: 'clients', tables? }. Returns null when saving is enabled for that screen (or the status is unknown). */
// Textos sin detalles técnicos (21 dic 2026, pedido del usuario): sin cuentas, overlays, secretos, permisos SQL ni rutas de docs/.
export function writeStatusNotice(status, entity, en = false) {
  if (!status || status.enabled) return null;
  const m = (es, e) => (en ? e : es);
  const ent = en ? entity.en : entity.es;
  const all = Array.isArray(status.missing_grants) ? status.missing_grants : [];
  const missing = Array.isArray(entity.tables) ? all.filter(g => entity.tables.includes(String(g).split(' ')[1])) : all;
  if (status.code === 'CATALOG_WRITE_GRANTS_INCOMPLETE' && all.length && !missing.length) return null; // faltan permisos de otras pantallas
  switch (status.code) {
    case 'CATALOG_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m(`El guardado de ${ent} no está disponible en este equipo`, `Saving ${ent} is not available on this computer`),
        text: m('Puedes consultar la información, pero los cambios no se guardarán.', 'You can browse the information, but changes will not be saved.'),
        action: m('Para habilitarlo, contacta al administrador del sistema.', 'Contact the system administrator to enable it.') };
    case 'CATALOG_WRITE_ACCOUNT_REJECTED':
      return { code: status.code, title: m(`El guardado de ${ent} no está disponible por un problema de configuración`, `Saving ${ent} is not available due to a configuration problem`),
        text: m(`Los cambios de ${ent} no se guardarán.`, `Changes to ${ent} will not be saved.`),
        action: m('Contacta al administrador del sistema.', 'Contact the system administrator.') };
    case 'CATALOG_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m(`El guardado de ${ent} no está disponible por un problema de configuración`, `Saving ${ent} is not available due to a configuration problem`),
        text: m(`Algunos guardados de ${ent} fallarán.`, `Some ${ent} saves will fail.`),
        action: m('Contacta al administrador del sistema.', 'Contact the system administrator.') };
    default:
      return { code: status.code || 'CATALOG_WRITE_UNAVAILABLE', title: m(`No se pudo comprobar el guardado de ${ent}`, `Could not check whether ${ent} can be saved`),
        text: m('No fue posible comprobar si el guardado está disponible. Si al guardar aparece un error, intenta de nuevo más tarde.',
          'Could not check whether saving is available. If saving fails, please try again later.'),
        action: '' };
  }
}

/** Save-time message for the configuration codes (shared by the catalog forms). Returns null for any other code. */
export function writeConfigErrorText(code, entity, en = false) {
  const n = writeStatusNotice({ enabled: false, code, missing_grants: [], expected_grants: null }, entity, en);
  if (!n || !WRITE_BLOCKING_CODES.includes(code)) return null;
  return `${n.title}. ${en ? 'Nothing was saved.' : 'No se guardó nada.'} ${n.action}`;
}

let cache = null; // { at, promise }
/** Fetches the status once per minute (shared by the catalog screens). 401/403/network → null (no notice). */
export function loadWriteStatus(fetchImpl = (...a) => fetch(...a), now = Date.now()) {
  if (cache && now - cache.at < 60000) return cache.promise;
  const promise = fetchImpl(WRITE_STATUS_URL, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
    .then(r => (r.ok ? r.json() : null)).catch(() => null);
  cache = { at: now, promise };
  return promise;
}
export function resetWriteStatusCache() { cache = null; }
