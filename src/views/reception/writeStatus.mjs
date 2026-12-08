// Recepción y Entrega · guardado en MariaDB (cuenta supplyflow_receptionwrite_local): aviso cuando no está habilitado en este
// equipo (GET /api/v1/reception/write-status) y traducción de las respuestas de los POST a mensajes y campos de la pantalla.
// Lógica pura (node --test). No habilita nada: explica qué falta.
export const RECEPTION_GUIDE = 'docs/recepcion/GUARDADO_RECEPCION_ENTREGA.md';
export const RECEPTION_BLOCKING_CODES = ['RECEPTION_WRITE_NOT_PROVISIONED', 'RECEPTION_WRITE_ACCOUNT_REJECTED', 'RECEPTION_WRITE_GRANTS_INCOMPLETE', 'RECEPTION_STORAGE_UNAVAILABLE'];

/** null cuando el guardado está habilitado (o el estado es desconocido). */
export function receptionNotice(status, en = false) {
  if (!status || status.enabled) return null;
  const m = (es, e) => (en ? e : es);
  const missing = Array.isArray(status.missing_grants) ? status.missing_grants : [];
  switch (status.code) {
    case 'RECEPTION_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m('El guardado de Recepción y Entrega no está habilitado en este equipo', 'Saving Reception and Delivery is not enabled on this computer'),
        text: m('La API se inició sin la cuenta de escritura de Recepción (overlay compose.supply-receptionwrite.yml y su secreto). Puedes capturar y validar, pero las recepciones, los formatos de entrega y sus fotografías no se guardarán en MariaDB.',
          'The API was started without the Reception write account (compose.supply-receptionwrite.yml overlay and its secret). You can fill in and check the data, but receipts, delivery formats and their photos will not be saved to MariaDB.'),
        action: m(`Para habilitarlo, el administrador debe seguir «Activación en la PC» de ${RECEPTION_GUIDE} (con respaldo previo y autorización).`, `To enable it, the administrator must follow "Activación en la PC" in ${RECEPTION_GUIDE} (backup first, with authorization).`) };
    case 'RECEPTION_WRITE_ACCOUNT_REJECTED':
      return { code: status.code, title: m('MariaDB rechazó la cuenta de escritura de Recepción y Entrega', 'MariaDB rejected the Reception and Delivery write account'),
        text: m('La cuenta supplyflow_receptionwrite_local no existe en esta base o su contraseña no coincide con el secreto. No se guardará nada.', 'The supplyflow_receptionwrite_local account does not exist in this database or its password does not match the secret. Nothing will be saved.'),
        action: m(`El administrador debe ejecutar provision y verify de la cuenta (${RECEPTION_GUIDE}).`, `The administrator must run the account's provision and verify steps (${RECEPTION_GUIDE}).`) };
    case 'RECEPTION_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m('A la cuenta de escritura de Recepción y Entrega le faltan permisos', 'The Reception and Delivery write account is missing privileges'),
        text: m(`Faltan ${missing.length} de ${status.expected_grants || '?'} permisos (${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}). Algunos guardados fallarán.`, `${missing.length} of ${status.expected_grants || '?'} privileges are missing. Some saves will fail.`),
        action: m(`El administrador debe volver a ejecutar provision: agrega solo los permisos que faltan (${RECEPTION_GUIDE}).`, `The administrator must run provision again (${RECEPTION_GUIDE}).`) };
    case 'RECEPTION_STORAGE_UNAVAILABLE':
      return { code: status.code, title: m('El almacenamiento privado de imágenes de Recepción no está disponible', 'The private image storage for Reception is unavailable'),
        text: m('La API no puede escribir en su carpeta privada de fotografías y firmas. No se guardará nada.', 'The API cannot write to its private photo and signature folder. Nothing will be saved.'),
        action: m(`El administrador debe revisar el volumen writable de la API (${RECEPTION_GUIDE}).`, `The administrator must check the API writable volume (${RECEPTION_GUIDE}).`) };
    case 'FORBIDDEN':
      return { code: status.code, title: m('Tu usuario no puede guardar en Recepción y Entrega', 'Your user cannot save in Reception and Delivery'),
        text: m('Solo un Master Admin consulta y registra recepciones, formatos de entrega firmados y sus fotografías en MariaDB.', 'Only a Master Admin views and records receipts, signed delivery formats and their photos in MariaDB.'), action: '' };
    default:
      return { code: status.code || 'RECEPTION_WRITE_UNAVAILABLE', title: m('No se pudo comprobar el guardado de Recepción y Entrega', 'Could not check whether Reception and Delivery can save'),
        text: m('No fue posible verificar la conexión de escritura con MariaDB. Si al guardar aparece un error, revisa que la base y la API estén en línea.', 'The write connection could not be verified.'), action: '' };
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
  if (!status) return { kind: 'error', text: m('No se confirmó el guardado (sin respuesta del servidor). Presiona el botón otra vez: se repite la misma operación sin duplicarla.', 'The save was not confirmed (no response from the server). Press the button again: the same operation is repeated without duplicating it.'), retry: true };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente; no se guardó nada.', 'Your session expired; nothing was saved.') };
  if (status === 403) return { kind: 'error', text: code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.')
    : who === 'delivery' ? m('Solo un Master Admin puede registrar formatos de entrega.', 'Only a Master Admin can record delivery formats.') : m('Solo un Master Admin puede registrar recepciones.', 'Only a Master Admin can record receipts.') };
  if (status === 413) return { kind: 'error', text: message || m('La solicitud es demasiado grande: quita alguna fotografía.', 'The request is too large: remove a photo.'), field: 'photos' };
  const cfg = receptionConfigErrorText(code, en); if (cfg) return { kind: 'warn', text: cfg };
  if (code === 'BUSY' || code === 'IDEMPOTENCY_PENDING') return { kind: 'warn', text: message || m('La operación está ocupada. Reintenta.', 'The operation is busy. Retry.'), retry: true };
  const refresh = ['LINE_EXCEEDS_OUTSTANDING', 'PO_FULLY_RECEIVED', 'LINE_UNKNOWN', 'BALANCE_EXCEEDED', 'COMPLETE_MISMATCH', 'NOT_CURRENT_VERSION', 'PO_CLOSED'].includes(code);
  if ([404, 409, 422].includes(status)) return { kind: 'error', text: message || m('Revisa el campo marcado: el servidor no lo aceptó.', 'Check the highlighted field.'), field, line, refresh };
  return { kind: 'error', text: m(`No se confirmó el guardado (${message || 'error del servidor'}). Presiona el botón otra vez: se repite la misma operación sin duplicarla.`, 'The save was not confirmed. Press the button again.'), retry: true };
}

/** Clave nueva para una operación (Idempotency-Key). */
export const newKey = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
