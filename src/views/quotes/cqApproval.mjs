// Cotizaciones › control interno de la cotización al cliente (30 nov 2026) · lógica pura (sin red).
// Borrador → «Validar comprador» (Comprador) → «Registrar revisión» (Revisó) → «Autorizar» (Autorizó); mientras está en revisión,
// cualquiera de los tres responsables puede «Devolver a borrador» con un motivo. Solo cotizaciones creadas en SupplyFlow.
// La pantalla solo ofrece el paso a la persona asignada; el servidor lo vuelve a comprobar (sesión, estado, versión y segregación).

import { money, RETRY_SAME_KEY } from './model.mjs';

const t = v => String(v ?? '').trim();

export const STEPS = {
  'validate-buyer': ['Validar comprador', 'Validate buyer', 'validación del comprador', 'buyer validation'],
  review: ['Registrar revisión', 'Record review', 'revisión', 'review'],
  authorize: ['Autorizar', 'Authorize', 'autorización', 'authorization'],
  return: ['Devolver a borrador', 'Return to draft', 'devolución a borrador', 'return to draft'],
};

/**
 * Situación de control interno de una fila (lista de cotizaciones al cliente) para quien inició sesión (`me` = public_id).
 * { stage: draft|under_review|reviewed|approved|none, pending: texto de quién sigue, actions: ['validate-buyer'|'review'|'authorize'|'return'] }.
 */
export function internalStep(row, me, en = false) {
  const m = (es, e) => (en ? e : es);
  if (!row?.supplyflow || t(row.document_status) && row.document_status !== 'draft' || t(row.client_decision_status) && row.client_decision_status !== 'not_recorded') {
    return { stage: 'none', pending: '', actions: [] };
  }
  const ias = t(row.internal_approval_status); const who = { prep: row.preparer_id, rev: row.reviewer_assigned_id, apr: row.approver_assigned_id };
  const mine = [who.prep, who.rev, who.apr].includes(me) && Boolean(me);
  if (!who.rev || !who.apr) return { stage: 'draft', pending: m('Asigna «Revisó» y «Autorizó» en la tarjeta 6 y guarda el borrador.', 'Assign "Reviewed by" and "Authorized by" in card 6 and save the draft.'), actions: [] };
  if (ias === 'not_requested') {
    return { stage: 'draft', pending: m(`Pendiente: validación del comprador (${t(row.prepared_by) || 'Comprador'}).`, `Pending: buyer validation (${t(row.prepared_by) || 'Buyer'}).`), actions: me && me === who.prep ? ['validate-buyer'] : [] };
  }
  if (ias === 'under_review') {
    return { stage: 'under_review', pending: m(`Pendiente: revisión de ${t(row.reviewer_assigned) || 'Revisó'}.`, `Pending: review by ${t(row.reviewer_assigned) || 'reviewer'}.`),
      actions: [...(me && me === who.rev ? ['review'] : []), ...(mine ? ['return'] : [])] };
  }
  if (ias === 'reviewed') {
    return { stage: 'reviewed', pending: m(`Revisada por ${t(row.reviewed_by) || 'Revisó'}. Pendiente: autorización de ${t(row.approver_assigned) || 'Autorizó'}.`, `Reviewed by ${t(row.reviewed_by) || 'reviewer'}. Pending: authorization by ${t(row.approver_assigned) || 'approver'}.`),
      actions: [...(me && me === who.apr ? ['authorize'] : []), ...(mine ? ['return'] : [])] };
  }
  if (ias === 'approved') return { stage: 'approved', pending: m(`Autorizada internamente por ${t(row.approved_by) || 'Autorizó'}. Siguiente: emitir el PDF oficial (tarjeta 7) y registrar el envío (tarjeta 9).`, `Internally authorized by ${t(row.approved_by) || 'approver'}. Next: issue the official PDF (card 7) and record the delivery (card 9).`), actions: [] };
  return { stage: 'none', pending: '', actions: [] };
}

/** Texto de la constancia que se muestra antes de firmar. */
export function stepStatement(step, row, signer, en = false) {
  const [es, e, nounEs, nounEn] = STEPS[step] || STEPS.review;
  if (step === 'return') return en ? `${row?.folio} returns to draft: the review and authorization recorded so far are cleared (signatures stay in the history).`
    : `${row?.folio} vuelve a borrador: se limpian la revisión y la autorización registradas (las firmas quedan en el historial).`;
  const amount = money(row?.total_amount, row?.currency, en);
  return en ? `${t(signer) || 'You'} electronically sign${t(signer) ? 's' : ''} the ${nounEn} of ${row?.folio} (Rev. ${row?.revision}) for ${amount}. The signature is bound to the exact content of the quote.`
    : `${t(signer) || 'Tú'} firma electrónicamente la ${nounEs} de ${row?.folio} (Rev. ${row?.revision}) por ${amount}. La firma queda ligada al contenido exacto de la cotización.`;
}

export const validReason = r => { const n = t(r).length; return n >= 5 && n <= 1000; };

/** Respuesta del servidor → { kind: ok|error|warn, text, retry }. */
export function stepResult(status, body, step, en = false) {
  const m = (es, e) => (en ? e : es);
  const err = body?.error || {}; const label = (STEPS[step] || STEPS.review)[en ? 1 : 0];
  if (status >= 200 && status < 300) {
    return { kind: 'ok', text: m(`${label}: ${body.folio} queda «${body.status}» (versión ${body.version}).`, `${label}: ${body.folio} is now "${body.status}" (version ${body.version}).`) };
  }
  if (!status) return { kind: 'error', retry: true, text: m('No se confirmó (sin respuesta del sistema). Vuelve a intentarlo: se repite la misma operación sin duplicarla.', 'Not confirmed (no response from the system). Try again: the same operation is repeated without duplicating it.') };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente.', 'Your session expired. Sign in again.') };
  if (status === 403) return { kind: 'error', text: err.code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'Your security session changed. Try again.') : m('Solo un Master Admin puede firmar.', 'Only a Master Admin can sign.') };
  if (status === 412) return { kind: 'warn', text: m('La cotización cambió desde que se abrió (otra persona ya hizo un paso). Se recargó la lista.', 'The quote changed since it was opened (someone already took a step). The list was reloaded.') };
  if (['QUOTE_WRITE_NOT_PROVISIONED', 'QUOTE_WRITE_ACCOUNT_REJECTED', 'QUOTE_WRITE_GRANTS_INCOMPLETE'].includes(err.code)) {
    return { kind: 'warn', text: err.message || m('El guardado de Cotizaciones no está disponible en este equipo. Contacta al administrador del sistema; no se registró este paso.', 'Saving quotes is not available on this computer. Contact the system administrator; this step was not recorded.') };
  }
  if (RETRY_SAME_KEY.includes(err.code)) return { kind: 'warn', retry: true, text: m('El sistema estaba ocupado con otra operación y no registró este paso. Vuelve a intentarlo: se repite la misma operación sin duplicarla.', 'The system was busy with another operation and did not record this step. Try again: the same operation is repeated without duplicating it.') };
  if (status >= 500) return { kind: 'error', retry: true, text: m(`No se confirmó (${err.message || 'error del sistema'}). Vuelve a intentarlo.`, `Not confirmed (${err.message || 'system error'}). Try again.`) };
  return { kind: 'error', text: err.message || m('No se pudo completar el paso.', 'The step could not be completed.') };
}
