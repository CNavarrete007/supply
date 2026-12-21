// Cotizaciones › Registro de cotización · aviso cuando el guardado en MariaDB no está habilitado en este equipo
// (cuenta supplyflow_quotewrite_local). Traduce GET /api/v1/quotes/write-status a un aviso antes de capturar. No habilita nada.
// import { QUOTE_GUIDE } from './supplierQuote.mjs'; // sin uso: los avisos ya no muestran la ruta de la guía (21 dic 2026).

/** null when saving is enabled (or the status is unknown). */
export function quoteNotice(status, en = false) {
  if (!status || status.enabled) return null;
  const m = (es, e) => (en ? e : es);
  // Textos sin detalles técnicos (21 dic 2026, pedido del usuario): sin cuentas, overlays, secretos, permisos SQL ni rutas de docs.
  switch (status.code) {
    case 'QUOTE_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m('El guardado de Cotizaciones no está disponible en este equipo', 'Saving quotes is not available on this computer'),
        text: m('Puedes consultar la información y validar la captura, pero no se guardará. Para habilitarlo, contacta al administrador del sistema.',
          'You can browse the information and check the entry, but it will not be saved. Contact the system administrator to enable it.'),
        action: '' };
    case 'QUOTE_WRITE_ACCOUNT_REJECTED':
      return { code: status.code, title: m('El guardado de Cotizaciones no está disponible', 'Saving quotes is not available'),
        text: m('Hay un problema de configuración en este equipo; no se guardará nada. Contacta al administrador del sistema.', 'There is a configuration problem on this computer; nothing will be saved. Contact the system administrator.'),
        action: '' };
    case 'QUOTE_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m('El guardado de Cotizaciones no está disponible', 'Saving quotes is not available'),
        text: m('Hay un problema de configuración en este equipo; algunos guardados pueden fallar. Contacta al administrador del sistema.', 'There is a configuration problem on this computer; some saves may fail. Contact the system administrator.'),
        action: '' };
    default:
      return { code: status.code || 'QUOTE_WRITE_UNAVAILABLE', title: m('No se pudo comprobar el guardado de Cotizaciones', 'Could not check whether quotes can be saved'),
        text: m('No fue posible comprobar si el guardado está disponible. Si al guardar aparece un error, intenta de nuevo más tarde.', 'Could not check whether saving is available. If saving fails, please try again later.'), action: '' };
  }
}
