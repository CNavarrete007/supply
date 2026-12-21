// Gestión del Contratista · aviso cuando el guardado en MariaDB no está habilitado en este equipo (cuenta supplyflow_mgmtwrite_local).
// Traduce GET /api/v1/contractor-management/write-status a un aviso antes de capturar. No habilita nada: explica qué falta.
export const MGMT_GUIDE = 'docs/gestion-contratista/GUARDADO_VALIDACION_ESTRATEGIA.md';
export const MGMT_BLOCKING_CODES = ['MGMT_WRITE_NOT_PROVISIONED', 'MGMT_WRITE_ACCOUNT_REJECTED', 'MGMT_WRITE_GRANTS_INCOMPLETE'];

/** null when saving is enabled (or the status is unknown). */
export function mgmtNotice(status, en = false) {
  if (!status || status.enabled) return null;
  const m = (es, e) => (en ? e : es);
  switch (status.code) {
    // Textos sin detalles técnicos (21 dic 2026, pedido del usuario): la causa técnica queda en el código del aviso y en la guía
    // MGMT_GUIDE para el administrador; la persona solo ve qué puede hacer y a quién acudir.
    case 'MGMT_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m('El guardado de Gestión del Contratista no está habilitado en este equipo', 'Saving Contractor Management is not enabled on this computer'),
        text: m('Puedes consultar la información y validar la captura, pero la validación y la estrategia no se guardarán.',
          'You can browse the information and check the entry, but validations and strategies will not be saved.'),
        action: m('Para habilitarlo, contacta al administrador del sistema.', 'Contact the system administrator to enable it.') };
    case 'MGMT_WRITE_ACCOUNT_REJECTED':
    case 'MGMT_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m('El guardado de Gestión del Contratista no está disponible por un problema de configuración', 'Saving in Contractor Management is not available due to a configuration problem'),
        text: status.code === 'MGMT_WRITE_GRANTS_INCOMPLETE'
          ? m('Algunos guardados de la validación y la estrategia pueden fallar.', 'Some validation and strategy saves may fail.')
          : m('La validación y la estrategia no se guardarán.', 'Validations and strategies will not be saved.'),
        action: m('Contacta al administrador del sistema.', 'Contact the system administrator.') };
    default:
      return { code: status.code || 'MGMT_WRITE_UNAVAILABLE', title: m('No se pudo comprobar el guardado de Gestión del Contratista', 'Could not check whether Contractor Management can save'),
        text: m('No fue posible comprobar si el guardado está disponible. Si al guardar aparece un error, intenta de nuevo más tarde.', 'Could not check whether saving is available. If saving fails, please try again later.'), action: '' };
  }
}

/** Save-time message for a configuration code; null for any other code. */
export function mgmtConfigErrorText(code, en = false) {
  if (!MGMT_BLOCKING_CODES.includes(code)) return null;
  const n = mgmtNotice({ enabled: false, code, missing_grants: [] }, en);
  return `${n.title}. ${en ? 'Nothing was saved.' : 'No se guardó nada.'} ${n.action}`;
}
