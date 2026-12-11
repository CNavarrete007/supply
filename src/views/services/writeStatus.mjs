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
  const missing = Array.isArray(status.missing_grants) ? status.missing_grants : [];
  switch (status.code) {
    case 'SERVICE_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m('El guardado de Servicios Operativos no está habilitado en este equipo', 'Saving Operational Services is not enabled on this computer'),
        text: m('La API se inició sin la cuenta de escritura de Servicios (overlay compose.supply-servicewrite.yml y su secreto). Puedes capturar y validar, pero la requisición de servicio y el expediente no se guardarán en MariaDB.',
          'The API was started without the Services write account (compose.supply-servicewrite.yml overlay and its secret). You can fill in and check the data, but nothing will be saved to MariaDB.'),
        action: m(`Para habilitarlo, el administrador debe seguir «Activación en la PC» de ${SERVICE_GUIDE} (con respaldo previo y autorización).`, `To enable it, the administrator must follow "Activación en la PC" in ${SERVICE_GUIDE} (backup first, with authorization).`) };
    case 'SERVICE_WRITE_ACCOUNT_REJECTED':
      return { code: status.code, title: m('MariaDB rechazó la cuenta de escritura de Servicios Operativos', 'MariaDB rejected the Operational Services write account'),
        text: m('La cuenta supplyflow_servicewrite_local no existe en esta base o su contraseña no coincide con el secreto. No se guardará nada.', 'The supplyflow_servicewrite_local account does not exist in this database or its password does not match the secret. Nothing will be saved.'),
        action: m(`El administrador debe ejecutar provision y verify de la cuenta (${SERVICE_GUIDE}).`, `The administrator must run the account's provision and verify steps (${SERVICE_GUIDE}).`) };
    case 'SERVICE_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m('A la cuenta de escritura de Servicios Operativos le faltan permisos', 'The Operational Services write account is missing privileges'),
        text: m(`Faltan ${missing.length} de ${status.expected_grants || '?'} permisos (${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}). Algunos guardados fallarán.`, `${missing.length} of ${status.expected_grants || '?'} privileges are missing. Some saves will fail.`),
        action: m(`El administrador debe volver a ejecutar provision: agrega solo los permisos que faltan (${SERVICE_GUIDE}).`, `The administrator must run provision again (${SERVICE_GUIDE}).`) };
    default:
      return { code: status.code || 'SERVICE_WRITE_UNAVAILABLE', title: m('No se pudo comprobar el guardado de Servicios Operativos', 'Could not check whether Operational Services can save'),
        text: m('No fue posible verificar la conexión de escritura con MariaDB. Si al guardar aparece un error, revisa que la base y la API estén en línea.', 'The write connection could not be verified.'), action: '' };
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
  if (!status) return { kind: 'error', text: m('No se confirmó el guardado (sin respuesta del servidor). Presiona el botón otra vez: se repite la misma operación sin duplicarla.', 'The save was not confirmed (no response from the server). Press the button again: the same operation is repeated without duplicating it.'), retry: true };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente; no se guardó nada.', 'Your session expired; nothing was saved.') };
  if (status === 403) return { kind: 'error', text: code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.') : forbiddenText(message, roleDenied('registrar servicios', 'record services'), en) };
  const cfg = serviceConfigErrorText(code, en); if (cfg) return { kind: 'warn', text: cfg };
  if (code === 'BUSY' || code === 'IDEMPOTENCY_PENDING') return { kind: 'warn', text: message || m('La operación está ocupada. Reintenta.', 'The operation is busy. Retry.'), retry: true };
  if (status === 422 || status === 404 || status === 409) return { kind: 'error', text: message || m('Revisa el campo marcado: el servidor no lo aceptó.', 'Check the highlighted field.'), field };
  return { kind: 'error', text: m(`No se confirmó el guardado (${message || 'error del servidor'}). Presiona el botón otra vez: se repite la misma operación sin duplicarla.`, 'The save was not confirmed. Press the button again.'), retry: true };
}

/** Clave nueva para una operación (Idempotency-Key). */
export const newKey = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
