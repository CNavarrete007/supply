// Factura · guardado en MariaDB (cuenta supplyflow_invoicewrite_local): aviso cuando no está habilitado en este equipo
// (GET /api/v1/invoices/write-status) y traducción de las respuestas de POST/PUT/PATCH/DELETE a mensajes y campos de la pantalla.
// Lógica pura (node --test). No habilita nada: explica qué falta.
export const INVOICE_GUIDE = 'docs/facturas/GUARDADO_FACTURAS.md';
export const INVOICE_BLOCKING_CODES = ['INVOICE_WRITE_NOT_PROVISIONED', 'INVOICE_WRITE_ACCOUNT_REJECTED', 'INVOICE_WRITE_GRANTS_INCOMPLETE', 'INVOICE_STORAGE_UNAVAILABLE'];

/** null cuando el guardado está habilitado (o el estado es desconocido). */
export function invoiceNotice(status, en = false) {
  if (!status || status.enabled) return null;
  const m = (es, e) => (en ? e : es);
  const missing = Array.isArray(status.missing_grants) ? status.missing_grants : [];
  switch (status.code) {
    case 'INVOICE_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m('El guardado de Factura no está habilitado en este equipo', 'Saving invoices is not enabled on this computer'),
        text: m('La API se inició sin la cuenta de escritura de Factura (overlay compose.supply-invoicewrite.yml y su secreto). Puedes consultar, capturar y validar, pero las facturas y sus archivos no se guardarán en MariaDB.',
          'The API was started without the Invoice write account (compose.supply-invoicewrite.yml overlay and its secret). You can view, fill in and check the data, but invoices and their files will not be saved to MariaDB.'),
        action: m(`Para habilitarlo, el administrador debe seguir «Activación en la PC» de ${INVOICE_GUIDE} (con respaldo previo y autorización).`, `To enable it, the administrator must follow "Activación en la PC" in ${INVOICE_GUIDE} (backup first, with authorization).`) };
    case 'INVOICE_WRITE_ACCOUNT_REJECTED':
      return { code: status.code, title: m('MariaDB rechazó la cuenta de escritura de Factura', 'MariaDB rejected the Invoice write account'),
        text: m('La cuenta supplyflow_invoicewrite_local no existe en esta base o su contraseña no coincide con el secreto. No se guardará nada.', 'The supplyflow_invoicewrite_local account does not exist in this database or its password does not match the secret. Nothing will be saved.'),
        action: m(`El administrador debe ejecutar provision y verify de la cuenta (${INVOICE_GUIDE}).`, `The administrator must run the account's provision and verify steps (${INVOICE_GUIDE}).`) };
    case 'INVOICE_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m('A la cuenta de escritura de Factura le faltan permisos', 'The Invoice write account is missing privileges'),
        text: m(`Faltan ${missing.length} de ${status.expected_grants || '?'} permisos (${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}). Algunos guardados fallarán.`, `${missing.length} of ${status.expected_grants || '?'} privileges are missing. Some saves will fail.`),
        action: m(`El administrador debe volver a ejecutar provision: agrega solo los permisos que faltan (${INVOICE_GUIDE}).`, `The administrator must run provision again (${INVOICE_GUIDE}).`) };
    case 'INVOICE_STORAGE_UNAVAILABLE':
      return { code: status.code, title: m('El almacenamiento privado de archivos de Factura no está disponible', 'The private invoice file storage is unavailable'),
        text: m('La API no puede escribir en su carpeta privada de archivos de facturas. No se guardará nada.', 'The API cannot write to its private invoice file folder. Nothing will be saved.'),
        action: m(`El administrador debe revisar el volumen writable de la API (${INVOICE_GUIDE}).`, `The administrator must check the API writable volume (${INVOICE_GUIDE}).`) };
    case 'FORBIDDEN':
      return { code: status.code, title: m('Tu usuario no puede guardar facturas', 'Your user cannot save invoices'),
        text: m('Solo un Master Admin consulta, registra, edita, cancela o elimina facturas y abre sus archivos.', 'Only a Master Admin views, records, edits, cancels or deletes invoices and opens their files.'), action: '' };
    default:
      return { code: status.code || 'INVOICE_WRITE_UNAVAILABLE', title: m('No se pudo comprobar el guardado de Factura', 'Could not check whether invoices can be saved'),
        text: m('No fue posible verificar la conexión de escritura con MariaDB. Si al guardar aparece un error, revisa que la base y la API estén en línea.', 'The write connection could not be verified.'), action: '' };
  }
}

/** Mensaje al guardar para un código de configuración; null para cualquier otro código. */
export function invoiceConfigErrorText(code, en = false) {
  if (!INVOICE_BLOCKING_CODES.includes(code)) return null;
  const n = invoiceNotice({ enabled: false, code, missing_grants: [] }, en);
  return `${n.title}. ${en ? 'Nothing was saved.' : 'No se guardó nada.'} ${n.action}`;
}

/**
 * Respuesta no exitosa de una escritura → { kind, text, field, retry, refresh }. status 0 = sin respuesta (red): se reintenta con la
 * MISMA clave (Idempotency-Key) y el servidor no duplica. `refresh` = la factura cambió (otra sesión): recargar antes de reintentar.
 * `who`: 'create' | 'update' | 'cancel' | 'delete'.
 */
export function invoiceSaveError(status, body, en = false, who = 'create') {
  const m = (es, e) => (en ? e : es);
  const code = body?.error?.code; const message = body?.error?.message; const field = body?.error?.field || null;
  if (!status) return { kind: 'error', text: m('No se confirmó el guardado (sin respuesta del servidor). Presiona el botón otra vez: se repite la misma operación sin duplicarla.', 'The save was not confirmed (no response from the server). Press the button again: the same operation is repeated without duplicating it.'), retry: true };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente; no se guardó nada.', 'Your session expired; nothing was saved.') };
  if (status === 403) return { kind: 'error', text: code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.')
    : m('Solo un Master Admin puede registrar, editar, cancelar o eliminar facturas.', 'Only a Master Admin can record, edit, cancel or delete invoices.') };
  if (status === 413) return { kind: 'error', text: message || m('El archivo es demasiado grande (máx. 8 MB).', 'The file is too large (max 8 MB).'), field: 'file' };
  const cfg = invoiceConfigErrorText(code, en); if (cfg) return { kind: 'warn', text: cfg };
  if (code === 'BUSY' || code === 'IDEMPOTENCY_PENDING') return { kind: 'warn', text: message || m('La operación está ocupada. Reintenta.', 'The operation is busy. Retry.'), retry: true };
  if (status === 412 || status === 428 || code === 'STALE_VERSION') return { kind: 'error', text: message || m('La factura cambió desde que la abriste. Actualiza la pantalla y vuelve a intentarlo.', 'The invoice changed since you opened it. Refresh and try again.'), refresh: true };
  const refresh = ['NOT_FOUND', 'ALREADY_CANCELLED', 'INVOICE_CANCELLED', 'INVOICE_PAID', 'ACKNOWLEDGED', 'ACKNOWLEDGED_LOCKED', 'REQUISITION_NOT_READY', 'IMPORTED_READ_ONLY'].includes(code);
  if ([404, 409, 415, 422].includes(status)) return { kind: 'error', text: message || m('Revisa el campo marcado: el servidor no lo aceptó.', 'Check the highlighted field.'), field: field === 'payload' ? null : field, refresh, code: code || '' };
  const what = { create: m('el registro', 'the record'), update: m('la edición', 'the edit'), cancel: m('la cancelación', 'the cancellation'), delete: m('la eliminación', 'the deletion') }[who] || m('el guardado', 'the save');
  return { kind: 'error', text: m(`No se confirmó ${what} (${message || 'error del servidor'}). Presiona el botón otra vez: se repite la misma operación sin duplicarla.`, `${what} was not confirmed. Press the button again.`), retry: true };
}

/** Clave nueva para una operación (Idempotency-Key). */
export const newKey = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

/**
 * Clave estable por contenido: la misma operación con los mismos datos reutiliza la clave (reintento seguro tras un corte de red);
 * datos distintos → clave nueva (nunca IDEMPOTENCY_CONFLICT por corregir un campo).
 */
export function keyKeeper(make = newKey) {
  let fp = ''; let key = '';
  return { for(next) { if (next !== fp || !key) { fp = next; key = make(); } return key; }, done() { fp = ''; key = ''; } };
}
