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
  // Textos sin detalles técnicos (21 dic 2026, pedido del usuario); el detalle de la causa (cuenta, permisos) queda en `code`.
  const admin = m('Contacta al administrador del sistema.', 'Contact the system administrator.');
  switch (status.code) {
    case 'PO_WRITE_NOT_PROVISIONED':
      return { code: status.code, title: m(`${what} no está disponible en este equipo`, `${what} is not available on this computer`),
        text: m(`Puedes capturar y validar ${item}, pero no se guardará.`, `You can fill in and check ${item}, but it will not be saved.`),
        action: m('Para habilitarlo, contacta al administrador del sistema.', 'Contact the system administrator to enable it.') };
    case 'PO_WRITE_ACCOUNT_REJECTED':
    case 'PO_WRITE_GRANTS_INCOMPLETE':
      return { code: status.code, title: m(`${what} no está disponible por un problema de configuración`, `${what} is not available due to a configuration problem`),
        text: m('No se guardará nada.', 'Nothing will be saved.'), action: admin };
    default:
      return { code: status.code || 'PO_WRITE_UNAVAILABLE', title: m('No se pudo comprobar el guardado de Órdenes de Compra', 'Could not check whether Purchase Orders can save'),
        text: m('No fue posible comprobar si el guardado está disponible. Si al enviar aparece un error, intenta de nuevo más tarde.', 'Could not check whether saving is available. If sending fails, please try again later.'), action: '' };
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
  if (!status) return { kind: 'error', text: m('No se confirmó el registro (sin respuesta del sistema). Presiona «Enviar para aprobación» otra vez: se repite el mismo envío sin duplicarlo.', 'The request was not confirmed (no response from the system). Press "Send for approval" again: the same submission is repeated without duplicating it.'), retry: true };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente; no se registró nada.', 'Your session expired; nothing was recorded.') };
  if (status === 403) return { kind: 'error', text: code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.') : forbiddenText(message, roleDenied('solicitar modificaciones de OC', 'request PO changes'), en) };
  if (PO_BLOCKING_CODES.includes(code)) {
    const n = poWriteNotice({ enabled: false, code, missing_grants: [] }, en);
    return { kind: 'warn', code, text: `${n.title}. ${m('No se registró nada.', 'Nothing was recorded.')} ${n.action}` };
  }
  if (RETRY_SAME_KEY.includes(code)) return { kind: 'warn', code, text: message || m('La operación está ocupada. Reintenta.', 'The operation is busy. Retry.'), retry: true };
  if (code === 'IDEMPOTENCY_CONFLICT') return { kind: 'error', code, text: m('Ese envío ya se usó con otros datos. Vuelve a presionar «Enviar para aprobación» para registrarlo como una solicitud nueva.', 'That submission was already used with other data. Press "Send for approval" again to record it as a new request.') };
  if (STALE_CODES.includes(code)) return { kind: 'error', code, text: message || m('La OC cambió mientras capturabas. Se actualizó la matriz.', 'The PO changed while you were typing. The matrix was refreshed.'), stale: true };
  if (status === 422 || status === 409 || status === 404) return { kind: 'error', code, text: message || m('Revisa el campo marcado: el sistema no lo aceptó.', 'Check the highlighted field.'), field };
  return { kind: 'error', code, text: m(`No se confirmó el registro (${message || 'error del sistema'}). Presiona «Enviar para aprobación» otra vez: se repite el mismo envío sin duplicarlo.`, 'The request was not confirmed. Press "Send for approval" again.'), retry: true };
}

/** Clave nueva para un envío (Idempotency-Key). */
export const newKey = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
