// Órdenes de Compra · guardado en MariaDB (cuenta supplyflow_powrite_local): la «Solicitud de modificación de Orden de Compra»
// (7 dic 2026; queda pendiente para el autorizador; la OC no cambia) y las firmas «Compró / Comprador», «Preparó» y «Autorizó» de
// la tarjeta 6 (evidencia; sus mensajes viven en poFormat.mjs). Aviso cuando el guardado no está habilitado en este equipo
// (GET …/write-status) y traducción de las respuestas del POST de la solicitud a mensajes y campos del formulario. Lógica pura.
// No habilita nada más: aprobar/rechazar, MODIFICAR OC, autorizar, reemplazar o borrar firmas, editar y eliminar siguen bloqueados.
import { REQUEST_TYPES, URGENCIES } from './poMatrix.mjs';
import { forbiddenText, roleDenied } from '../../roleAccess.mjs';

export const PO_GUIDE = 'docs/ordenes-compra/SOLICITUD_MODIFICACION.md';
export const PO_SIGN_GUIDE = 'docs/ordenes-compra/FIRMA_COMPRADOR.md';
export const PO_BLOCKING_CODES = ['PO_WRITE_NOT_PROVISIONED', 'PO_WRITE_ACCOUNT_REJECTED', 'PO_WRITE_GRANTS_INCOMPLETE'];
/** Códigos que se reintentan con la MISMA Idempotency-Key (el servidor no duplica). */
export const RETRY_SAME_KEY = ['BUSY', 'IDEMPOTENCY_PENDING'];
/** Conflictos que indican que la matriz está desactualizada (otra persona u otra pestaña ya cambió la OC o sus solicitudes). */
export const STALE_CODES = ['REQUEST_EXISTS', 'NOT_CURRENT_VERSION', 'PO_CLOSED', 'PO_NOT_AUTHORIZED', 'PO_NOT_FOUND'];
const FIELDS = ['type', 'urgency', 'approver', 'reference', 'impact', 'reason'];
const label = (list, code, en) => { const t = list.find(x => x[0] === code); return t ? (en ? t[2] : t[1]) : (code || '—'); };

/**
 * null cuando el guardado está habilitado (o el estado es desconocido). scope 'sign' = aviso de la tarjeta 6 (firmas del formato).
 */
export function poWriteNotice(status, en = false, scope = 'request') {
  if (!status || status.enabled) return null;
  const m = (es, e) => (en ? e : es);
  const sign = scope === 'sign';
  const what = sign ? m('El registro de las firmas del Formato de OC', 'Recording the PO format signatures') : m('El registro de solicitudes de modificación de OC', 'Recording PO change requests');
  const item = sign ? m('la firma', 'the signature') : m('la solicitud', 'the request');
  const missing = Array.isArray(status.missing_grants) ? status.missing_grants : [];
  switch (status.code) {
    case 'PO_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m(`${what} no está habilitado en este equipo`, `${what} is not enabled on this computer`),
        text: m(`La API se inició sin la cuenta de escritura de Órdenes de Compra (overlay compose.supply-powrite.yml y su secreto). Puedes capturar y validar ${item}, pero no se guardará en MariaDB.`,
          `The API was started without the Purchase Orders write account (compose.supply-powrite.yml overlay and its secret). You can fill in and check ${item}, but it will not be saved to MariaDB.`),
        action: m(`Para habilitarlo, el administrador debe seguir «Activación en la PC» de ${sign ? PO_SIGN_GUIDE : PO_GUIDE} (con respaldo previo y autorización).`, `To enable it, the administrator must follow "Activación en la PC" in ${sign ? PO_SIGN_GUIDE : PO_GUIDE} (backup first, with authorization).`) };
    case 'PO_WRITE_ACCOUNT_REJECTED':
      return { code: status.code, title: m('MariaDB rechazó la cuenta de escritura de Órdenes de Compra', 'MariaDB rejected the Purchase Orders write account'),
        text: m('La cuenta supplyflow_powrite_local no existe en esta base o su contraseña no coincide con el secreto. No se guardará nada.', 'The supplyflow_powrite_local account does not exist in this database or its password does not match the secret. Nothing will be saved.'),
        action: m(`El administrador debe ejecutar provision y verify de la cuenta (${sign ? PO_SIGN_GUIDE : PO_GUIDE}).`, `The administrator must run the account's provision and verify steps (${sign ? PO_SIGN_GUIDE : PO_GUIDE}).`) };
    case 'PO_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m('A la cuenta de escritura de Órdenes de Compra le faltan permisos', 'The Purchase Orders write account is missing privileges'),
        text: m(`Faltan ${missing.length} de ${status.expected_grants || '?'} permisos (${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}). El registro fallará sin guardar nada.`, `${missing.length} of ${status.expected_grants || '?'} privileges are missing. Saving will fail without recording anything.`),
        action: m(`El administrador debe volver a ejecutar provision: agrega solo los permisos que faltan (${sign ? PO_SIGN_GUIDE : PO_GUIDE}).`, `The administrator must run provision again (${sign ? PO_SIGN_GUIDE : PO_GUIDE}).`) };
    default:
      return { code: status.code || 'PO_WRITE_UNAVAILABLE', title: m('No se pudo comprobar el guardado de Órdenes de Compra', 'Could not check whether Purchase Orders can save'),
        text: m('No fue posible verificar la conexión de escritura con MariaDB. Si al enviar aparece un error, revisa que la base y la API estén en línea.', 'The write connection could not be verified.'), action: '' };
  }
}

/** Cuerpo exacto del POST (claves que acepta el servidor; textos recortados, la referencia vacía se omite como null). */
export function requestPayload(f = {}) {
  const t = v => String(v ?? '').trim();
  return { type: f.type, urgency: f.urgency, approver_id: f.approver, reference: t(f.reference) || null, impact: f.impact, reason: t(f.reason) };
}

/** Mensaje de éxito (201 nuevo / 200 repetición de la misma clave). */
export function requestSavedText(out = {}, en = false) {
  const type = label(REQUEST_TYPES, out.change_type, en); const urg = label(URGENCIES, out.urgency, en);
  const who = out.approver?.name || '—';
  const base = en
    ? `Request ${out.folio} recorded for ${out.purchase_order_folio} (${type}, urgency ${urg}); to be decided by ${who}. The PO was not modified: it stays locked until the request is decided.`
    : `Solicitud ${out.folio} registrada para ${out.purchase_order_folio} (${type}, urgencia ${urg}); la decide ${who}. La OC no se modificó: queda bloqueada hasta que se resuelva la solicitud.`;
  const again = out.replayed ? (en ? ' (It had already been recorded with this same submission; nothing was duplicated.)' : ' (Ya se había registrado con este mismo envío; no se duplicó.)') : '';
  const access = out.approver_can_sign_in === false
    ? (en ? ` ${who} cannot sign in to SupplyFlow yet: they will be able to decide once access is enabled in Users & roles.` : ` ${who} aún no inicia sesión en SupplyFlow: podrá decidirla cuando se le habilite el acceso en Usuarios y roles.`)
    : '';
  return base + again + access;
}

/**
 * Respuesta no exitosa del POST → { kind, text, field, retry, stale }. status 0 = sin respuesta (red): se reintenta con la MISMA
 * clave (Idempotency-Key) y el servidor no duplica. `field` es la clave del formulario (el servidor ya usa esas claves).
 * `stale` = la matriz está desactualizada (se recarga). `retry` = conservar la clave.
 */
export function requestSaveError(status, body, en = false) {
  const m = (es, e) => (en ? e : es);
  const code = body?.error?.code; const message = body?.error?.message;
  const field = FIELDS.includes(body?.error?.field) ? body.error.field : null;
  if (!status) return { kind: 'error', text: m('No se confirmó el registro (sin respuesta del servidor). Presiona «Enviar para aprobación» otra vez: se repite el mismo envío sin duplicarlo.', 'The request was not confirmed (no response from the server). Press "Send for approval" again: the same submission is repeated without duplicating it.'), retry: true };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente; no se registró nada.', 'Your session expired; nothing was recorded.') };
  if (status === 403) return { kind: 'error', text: code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.') : forbiddenText(message, roleDenied('solicitar modificaciones de OC', 'request PO changes'), en) };
  if (PO_BLOCKING_CODES.includes(code)) {
    const n = poWriteNotice({ enabled: false, code, missing_grants: [] }, en);
    return { kind: 'warn', code, text: `${n.title}. ${m('No se registró nada.', 'Nothing was recorded.')} ${n.action}` };
  }
  if (RETRY_SAME_KEY.includes(code)) return { kind: 'warn', code, text: message || m('La operación está ocupada. Reintenta.', 'The operation is busy. Retry.'), retry: true };
  if (code === 'IDEMPOTENCY_CONFLICT') return { kind: 'error', code, text: m('Ese envío ya se usó con otros datos. Vuelve a presionar «Enviar para aprobación» para registrarlo como una solicitud nueva.', 'That submission was already used with other data. Press "Send for approval" again to record it as a new request.') };
  if (STALE_CODES.includes(code)) return { kind: 'error', code, text: message || m('La OC cambió mientras capturabas. Se actualizó la matriz.', 'The PO changed while you were typing. The matrix was refreshed.'), stale: true };
  if (status === 422 || status === 409 || status === 404) return { kind: 'error', code, text: message || m('Revisa el campo marcado: el servidor no lo aceptó.', 'Check the highlighted field.'), field };
  return { kind: 'error', code, text: m(`No se confirmó el registro (${message || 'error del servidor'}). Presiona «Enviar para aprobación» otra vez: se repite el mismo envío sin duplicarlo.`, 'The request was not confirmed. Press "Send for approval" again.'), retry: true };
}

/** Clave nueva para un envío (Idempotency-Key). */
export const newKey = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
