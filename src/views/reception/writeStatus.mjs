// Recepción y Entrega · guardado en MariaDB (cuenta supplyflow_receptionwrite_local): aviso cuando no está habilitado en este
// equipo (GET /api/v1/reception/write-status) y traducción de las respuestas de los POST a mensajes y campos de la pantalla.
// Lógica pura (node --test). No habilita nada: explica qué falta.
import { forbiddenText, roleDenied } from '../../roleAccess.mjs';

export const RECEPTION_GUIDE = 'docs/recepcion/GUARDADO_RECEPCION_ENTREGA.md';
export const RECEPTION_BLOCKING_CODES = ['RECEPTION_WRITE_NOT_PROVISIONED', 'RECEPTION_WRITE_ACCOUNT_REJECTED', 'RECEPTION_WRITE_GRANTS_INCOMPLETE', 'RECEPTION_STORAGE_UNAVAILABLE'];

/** null cuando el guardado está habilitado (o el estado es desconocido). */
export function receptionNotice(status, en = false) {
  if (!status || status.enabled) return null;
  const m = (es, e) => (en ? e : es);
  // Textos sin detalles técnicos (21 dic 2026, pedido del usuario); la causa (cuenta, permisos, carpeta) queda en `code`.
  const admin = m('Contacta al administrador del sistema.', 'Contact the system administrator.');
  switch (status.code) {
    case 'RECEPTION_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m('El guardado de Recepción y Entrega no está disponible en este equipo', 'Saving Reception and Delivery is not available on this computer'),
        text: m('Puedes capturar y validar, pero las recepciones, los formatos de entrega y sus fotografías no se guardarán.', 'You can fill in and check the data, but receipts, delivery formats and their photos will not be saved.'),
        action: m('Para habilitarlo, contacta al administrador del sistema.', 'Contact the system administrator to enable it.') };
    case 'RECEPTION_WRITE_ACCOUNT_REJECTED':
    case 'RECEPTION_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m('El guardado de Recepción y Entrega no está disponible por un problema de configuración', 'Saving Reception and Delivery is not available due to a configuration problem'),
        text: m('No se guardará nada.', 'Nothing will be saved.'), action: admin };
    case 'RECEPTION_STORAGE_UNAVAILABLE':
      return { code: status.code, title: m('El almacenamiento privado de imágenes de Recepción no está disponible', 'The private image storage for Reception is unavailable'),
        text: m('No se pueden guardar las fotografías ni las firmas. No se guardará nada.', 'Photos and signatures cannot be stored. Nothing will be saved.'), action: admin };
    case 'FORBIDDEN':
      return { code: status.code, title: m('Tu usuario no puede guardar en Recepción y Entrega', 'Your user cannot save in Reception and Delivery'),
        text: forbiddenText(status.message, roleDenied('consultar ni guardar en Recepción y Entrega', 'view or save in Reception and Delivery'), en), action: '' };
    default:
      return { code: status.code || 'RECEPTION_WRITE_UNAVAILABLE', title: m('No se pudo comprobar el guardado de Recepción y Entrega', 'Could not check whether Reception and Delivery can save'),
        text: m('No fue posible comprobar si el guardado está disponible. Si al guardar aparece un error, intenta de nuevo más tarde.', 'Could not check whether saving is available. If saving fails, please try again later.'), action: '' };
  }
}

/** Mensaje al guardar para un código de configuración; null para cualquier otro código. */
export function receptionConfigErrorText(code, en = false) {
  if (!RECEPTION_BLOCKING_CODES.includes(code)) return null;
  const n = receptionNotice({ enabled: false, code, missing_grants: [] }, en);
  return `${n.title}. ${en ? 'Nothing was saved.' : 'No se guardó nada.'} ${n.action}`;
}

/** `line:N` del servidor → { field: 'lines', line: N }; el resto de los campos ya usan los ids de la pantalla. */
export function fieldOf(field) {
  const m = /^line:(\d+)$/.exec(String(field || ''));
  return m ? { field: 'lines', line: Number(m[1]) } : { field: field || null, line: null };
}

/**
 * Respuesta no exitosa de un POST de Recepción/Entrega → { kind, text, field, line, retry, refresh }. status 0 = sin respuesta (red):
 * se reintenta con la MISMA clave (Idempotency-Key) y el servidor no duplica. `refresh` = los saldos cambiaron: recargar la OC/saldos.
 */
export function receptionSaveError(status, body, en = false, who = 'reception') {
  const m = (es, e) => (en ? e : es);
  const code = body?.error?.code; const message = body?.error?.message; const { field, line } = fieldOf(body?.error?.field);
  if (!status) return { kind: 'error', text: m('No se confirmó el guardado (sin respuesta del sistema). Presiona el botón otra vez: se repite la misma operación sin duplicarla.', 'The save was not confirmed (no response from the system). Press the button again: the same operation is repeated without duplicating it.'), retry: true };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente; no se guardó nada.', 'Your session expired; nothing was saved.') };
  if (status === 403) return { kind: 'error', text: code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.')
    : forbiddenText(message, who === 'delivery' ? roleDenied('registrar formatos de entrega', 'record delivery formats') : roleDenied('registrar recepciones', 'record receipts'), en) };
  if (status === 413) return { kind: 'error', text: message || m('La solicitud es demasiado grande: quita alguna fotografía.', 'The request is too large: remove a photo.'), field: 'photos' };
  const cfg = receptionConfigErrorText(code, en); if (cfg) return { kind: 'warn', text: cfg };
  if (code === 'BUSY' || code === 'IDEMPOTENCY_PENDING') return { kind: 'warn', text: message || m('La operación está ocupada. Reintenta.', 'The operation is busy. Retry.'), retry: true };
  const refresh = ['LINE_EXCEEDS_OUTSTANDING', 'PO_FULLY_RECEIVED', 'LINE_UNKNOWN', 'BALANCE_EXCEEDED', 'COMPLETE_MISMATCH', 'NOT_CURRENT_VERSION', 'PO_CLOSED'].includes(code);
  if ([404, 409, 422].includes(status)) return { kind: 'error', text: message || m('Revisa el campo marcado: el sistema no lo aceptó.', 'Check the highlighted field.'), field, line, refresh };
  return { kind: 'error', text: m(`No se confirmó el guardado (${message || 'error del sistema'}). Presiona el botón otra vez: se repite la misma operación sin duplicarla.`, 'The save was not confirmed. Press the button again.'), retry: true };
}

/** Clave nueva para una operación (Idempotency-Key). */
export const newKey = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
