// Servicios Operativos · guardado en MariaDB (cuenta supplyflow_servicewrite_local): aviso cuando no está habilitado en este equipo
// (GET /api/v1/services/write-status) y traducción de las respuestas de los POST a mensajes y campos de la pantalla.
// Lógica pura (node --test). No habilita nada: explica qué falta.
import { forbiddenText, roleDenied } from '../../roleAccess.mjs';
export const SERVICE_GUIDE = 'docs/servicios/GUARDADO_SERVICIOS.md';
export const SERVICE_BLOCKING_CODES = ['SERVICE_WRITE_NOT_PROVISIONED', 'SERVICE_WRITE_ACCOUNT_REJECTED', 'SERVICE_WRITE_GRANTS_INCOMPLETE'];

/** null cuando el guardado está habilitado (o el estado es desconocido). */
export function serviceNotice(status, en = false) {
  if (!status || status.enabled) return null;
  const m = (es, e) => (en ? e : es);
  // Textos sin detalles técnicos (21 dic 2026, pedido del usuario); la causa (cuenta, permisos) queda en `code`.
  switch (status.code) {
    case 'SERVICE_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m('El guardado de Servicios Operativos no está disponible en este equipo', 'Saving Operational Services is not available on this computer'),
        text: m('Puedes capturar y validar, pero la requisición de servicio y el expediente no se guardarán.', 'You can fill in and check the data, but the service requisition and the file will not be saved.'),
        action: m('Para habilitarlo, contacta al administrador del sistema.', 'Contact the system administrator to enable it.') };
    case 'SERVICE_WRITE_ACCOUNT_REJECTED':
    case 'SERVICE_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m('El guardado de Servicios Operativos no está disponible por un problema de configuración', 'Saving Operational Services is not available due to a configuration problem'),
        text: m('No se guardará nada.', 'Nothing will be saved.'), action: m('Contacta al administrador del sistema.', 'Contact the system administrator.') };
    default:
      return { code: status.code || 'SERVICE_WRITE_UNAVAILABLE', title: m('No se pudo comprobar el guardado de Servicios Operativos', 'Could not check whether Operational Services can save'),
        text: m('No fue posible comprobar si el guardado está disponible. Si al guardar aparece un error, intenta de nuevo más tarde.', 'Could not check whether saving is available. If saving fails, please try again later.'), action: '' };
  }
}

/** Mensaje al guardar para un código de configuración; null para cualquier otro código. */
export function serviceConfigErrorText(code, en = false) {
  if (!SERVICE_BLOCKING_CODES.includes(code)) return null;
  const n = serviceNotice({ enabled: false, code, missing_grants: [] }, en);
  return `${n.title}. ${en ? 'Nothing was saved.' : 'No se guardó nada.'} ${n.action}`;
}

/**
 * Respuesta no exitosa de un POST de Servicios → { kind, text, field, retry }. status 0 = sin respuesta (red): se reintenta con
 * la MISMA clave (Idempotency-Key) y el servidor no duplica. `field` es el id del campo en la pantalla (el servidor ya usa esos ids).
 */
export function serviceSaveError(status, body, en = false) {
  const m = (es, e) => (en ? e : es);
  const code = body?.error?.code; const message = body?.error?.message; const field = body?.error?.field || null;
  if (!status) return { kind: 'error', text: m('No se confirmó el guardado (sin respuesta del sistema). Presiona el botón otra vez: se repite la misma operación sin duplicarla.', 'The save was not confirmed (no response from the system). Press the button again: the same operation is repeated without duplicating it.'), retry: true };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente; no se guardó nada.', 'Your session expired; nothing was saved.') };
  if (status === 403) return { kind: 'error', text: code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.') : forbiddenText(message, roleDenied('registrar servicios', 'record services'), en) };
  const cfg = serviceConfigErrorText(code, en); if (cfg) return { kind: 'warn', text: cfg };
  if (code === 'BUSY' || code === 'IDEMPOTENCY_PENDING') return { kind: 'warn', text: message || m('La operación está ocupada. Reintenta.', 'The operation is busy. Retry.'), retry: true };
  if (status === 422 || status === 404 || status === 409) return { kind: 'error', text: message || m('Revisa el campo marcado: el sistema no lo aceptó.', 'Check the highlighted field.'), field };
  return { kind: 'error', text: m(`No se confirmó el guardado (${message || 'error del sistema'}). Presiona el botón otra vez: se repite la misma operación sin duplicarla.`, 'The save was not confirmed. Press the button again.'), retry: true };
}

/** Clave nueva para una operación (Idempotency-Key). */
export const newKey = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
