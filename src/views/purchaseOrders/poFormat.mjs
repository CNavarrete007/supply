// Órdenes de Compra · tarjeta 6 "Formato de Orden de Compra" · lógica pura (sin red).
// Vista previa / impresión en HTML con el formato Grupo Gerez (el mismo del PDF de poPdf.mjs) y las firmas manuscritas.
// «Compró / Comprador», «Preparó» y «Autorizó» se guardan en MariaDB (cuenta powrite) como EVIDENCIA: un Master Admin las registra
// a nombre de la persona asignada en la OC, con su confirmación; una firma existente del mismo rol (también la importada) no se
// reemplaza y la OC no cambia. «Autorizó» solo en una OC ya autorizada (autorizar la OC sigue bloqueado).
// Por transparencia, el documento impreso indica las firmas capturadas y no registradas, y las registradas a nombre de cada persona.
import { escapeHtml as e } from '../generalMatrix/model.mjs';
import { revOf, revLabel } from './model.mjs';
import { PO_FORMAT } from './poPdf.mjs';

const clean = v => String(v ?? '').trim();
const dash = v => clean(v) || '—';
const num = v => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0);
const cash = v => (v === null || v === undefined || v === '' ? '—' : `$${num(v)}`);

/** Signature slots of the design (role key, title, description). */
export const SIGNATURE_SLOTS = [
  ['buyer', 'Compró / Comprador', 'Purchased by / Buyer', 'Firma del comprador seleccionado. Puede dibujarse o pegarse como imagen.', 'Signature of the selected buyer. It can be drawn or pasted as an image.'],
  ['preparer', 'Preparó', 'Prepared by', 'Firma de la persona que prepara el documento.', 'Signature of the person who prepares the document.'],
  ['authorizer', 'Autorizó', 'Authorized by', 'Firma de la persona seleccionada en el catálogo de autorizadores.', 'Signature of the person selected in the authorizers catalog.'],
];

/** Selector label: "OC-2026-0005 · GRAINGER INC. · $12,145.20" (Rev. N when it is not the original). */
export const poOptionLabel = po => [`${po.folio}${Number(revOf(po)) > 0 ? ` ${revLabel(po)}` : ''}`, clean(po.supplier_name).toUpperCase(), cash(po.total_amount)].filter(Boolean).join(' · ');

/**
 * Signatures of card 6 recorded in MariaDB (Master Admin on behalf of the person assigned in the PO): label, person and the
 * criterion that recognizes the recorded role in Spanish or English (also the imported «buyer», «prepared» and «approver»).
 */
export const SIGN_ROLES = {
  buyer: { es: 'Compró / Comprador', en: 'Purchased by / Buyer', re: /buy|compr/i, of: ['comprador(a) de la OC', 'buyer of PO'],
    missing: ['no tiene comprador asignado', 'has no assigned buyer'] },
  preparer: { es: 'Preparó', en: 'Prepared by', re: /prep|revis|review/i, of: ['quien preparó la OC', 'who prepared PO'],
    missing: ['no tiene asignada a la persona que preparó', 'has no assigned preparer'] },
  authorizer: { es: 'Autorizó', en: 'Authorized by', re: /auth|autori|approv|aprob/i, of: ['quien autorizó la OC', 'who authorized PO'],
    missing: ['no tiene asignada a la persona que autoriza', 'has no assigned authorizer'] },
};
const label = (role, en) => (en ? SIGN_ROLES[role].en : SIGN_ROLES[role].es);

/** Registered signature (signature_evidence) of a role, matching the recorded role code in Spanish or English. */
export function registeredSignature(detail, role) {
  const re = SIGN_ROLES[role]?.re;
  return (detail?.signatures || []).find(s => re && re.test(clean(s.role))) || null;
}

/** Authorization of the PO already granted (same rule as the server): approved, authorized in the previous system, dated or issued. */
export const poAuthorized = po => ['approved', 'authorized_legacy'].includes(clean(po?.approval_status)) || !!clean(po?.authorized_at)
  || ['issued', 'sent', 'accepted', 'partially_received', 'received'].includes(po?.state_key);

/** Status chip of a pad: captured in this session, registered in SupplyFlow or empty. */
export function signatureStatus(captured, registered, en = false) {
  const m = (es, x) => (en ? x : es);
  if (captured) return { key: 'captured', text: m('Firma capturada (sin guardar)', 'Signature captured (not saved)'), tone: 'text-emerald-700' };
  if (registered) {
    const date = registered.signed_at ? ` · ${clean(registered.signed_at).slice(0, 10)}` : '';
    const by = clean(registered.captured_by) ? m(` · capturó ${clean(registered.captured_by)}`, ` · captured by ${clean(registered.captured_by)}`) : '';
    return { key: 'registered', text: m(`Firma registrada en SupplyFlow${date}${by}`, `Signature recorded in SupplyFlow${date}${by}`), tone: 'text-blue-700' };
  }
  return { key: 'empty', text: m('Sin firma', 'No signature'), tone: 'text-slate-500' };
}

export const SIGNATURE_TYPES = ['image/png', 'image/jpeg'];
export const SIGNATURE_MAX = 2 * 1024 * 1024;
/** Uploaded/pasted signature image: PNG or JPG, not empty, ≤ 2 MB. '' = valid. */
export function signatureFileError(file, en = false) {
  const m = (es, x) => (en ? x : es);
  if (!file) return m('Selecciona una imagen.', 'Select an image.');
  if (!SIGNATURE_TYPES.includes(clean(file.type).toLowerCase())) return m('La firma debe ser una imagen PNG o JPG.', 'The signature must be a PNG or JPG image.');
  if (!file.size) return m('La imagen está vacía.', 'The image is empty.');
  if (file.size > SIGNATURE_MAX) return m('La imagen de la firma no debe exceder 2 MB.', 'The signature image must not exceed 2 MB.');
  return '';
}

/** Only PNG/JPEG data URLs are embedded in the document (never SVG/HTML). */
export const safeSignature = url => (/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(clean(url)) ? clean(url) : '');

/**
 * Why the signature of a role cannot be recorded on this PO (same rules as the server), or '' when it can.
 * detail = GET /purchase-orders/{id} ({ item, versions, signatures }).
 */
export function signBlock(detail, role, en = false) {
  const m = (es, x) => (en ? x : es);
  const po = detail?.item; const r = SIGN_ROLES[role];
  if (!r) return m('Firma no reconocida.', 'Unknown signature.');
  if (!po) return m('Selecciona una orden de compra.', 'Select a purchase order.');
  if (['cancelled', 'superseded'].includes(po.state_key)) return m(`La OC ${po.folio} está cancelada o sustituida: no admite firmas nuevas.`, `PO ${po.folio} is cancelled or superseded: it does not accept new signatures.`);
  if ((detail.versions || []).some(v => Number(v.version_number) > Number(po.version_number))) return m(`La OC ${po.folio} tiene una revisión más reciente: la firma se registra en la revisión vigente.`, `PO ${po.folio} has a newer revision: the signature is recorded on the current revision.`);
  if (!clean(po[`${role}_id`])) return m(`La OC ${po.folio} ${r.missing[0]}: no hay a nombre de quién registrar la firma «${r.es}».`, `PO ${po.folio} ${r.missing[1]}: there is no one on whose behalf to record the "${r.en}" signature.`);
  if (role === 'authorizer') {
    if (clean(po.preparer_id) && clean(po.preparer_id) === clean(po.authorizer_id)) return m(`En la OC ${po.folio} la misma persona preparó y autoriza: la firma «Autorizó» no se registra (sin autoaprobación).`, `In PO ${po.folio} the same person prepared and authorizes it: the "Authorized by" signature is not recorded (no self-approval).`);
    if (!poAuthorized(po)) return m(`La OC ${po.folio} aún no está autorizada: «Autorizó» se registra solo como evidencia de una autorización ya otorgada (autorizar la OC sigue bloqueado).`, `PO ${po.folio} is not authorized yet: "Authorized by" is only recorded as evidence of an authorization already granted (authorizing the PO remains blocked).`);
  }
  const reg = registeredSignature(detail, role);
  if (reg) return m(`La OC ${po.folio} ya tiene la firma «${r.es}»${reg.signed_at ? ` (${clean(reg.signed_at).slice(0, 10)})` : ''}: se conserva y no se reemplaza; un cambio requiere una nueva revisión de la OC.`,
    `PO ${po.folio} already has the "${r.en}" signature${reg.signed_at ? ` (${clean(reg.signed_at).slice(0, 10)})` : ''}: it is kept and not replaced; a change requires a new PO revision.`);
  return '';
}

/** Explicit confirmation shown for each captured signature (the server stores its own wording with the same meaning). */
export function signConsentText(po, role, en = false) {
  const r = SIGN_ROLES[role] || SIGN_ROLES.buyer; const name = dash(po?.[`${role}_name`]); const folio = dash(po?.folio);
  const extra = role === 'authorizer' ? (en ? ' It is evidence of the authorization already granted; it does not change the PO status.' : ' Es evidencia de la autorización ya otorgada; no cambia el estatus de la OC.') : '';
  return (en ? `I confirm that this signature belongs to ${name}, ${r.of[1]} ${folio}, and that I have their authorization to record it on their behalf.`
    : `Confirmo que esta firma es de ${name}, ${r.of[0]} ${folio}, y que cuento con su autorización para registrarla a su nombre.`) + extra;
}

/** Exact POST body of a role (keys the server accepts: {role}_id, image, consent). */
export const signPayload = (po, role, image) => ({ [`${role}_id`]: clean(po?.[`${role}_id`]), image: clean(image), consent: true });

/**
 * "Guardar firmas digitales" → { ok, kind, text, field, role, roles, skippedText }. Every captured signature whose role can be
 * recorded is saved (roles, in the order of the format); a captured one that cannot (signBlock) stays only in this session's
 * preview and is explained in skippedText. consent = { buyer, preparer, authorizer } (explicit confirmation of each one).
 */
export function saveSignaturesPlan(detail, captured = {}, consent = {}, en = false) {
  const m = (es, x) => (en ? x : es);
  const po = detail?.item;
  if (!po) return { ok: false, kind: 'error', text: m('Selecciona una orden de compra.', 'Select a purchase order.') };
  const caps = SIGNATURE_SLOTS.map(([k]) => k).filter(k => safeSignature(captured[k]));
  if (!caps.length) return { ok: false, kind: 'error', field: 'image', text: m('Captura al menos una firma (dibujada, pegada o cargada).', 'Capture at least one signature (drawn, pasted or uploaded).') };
  const blocked = caps.map(k => signBlock(detail, k, en)).filter(Boolean);
  const roles = caps.filter(k => !signBlock(detail, k, en));
  const skippedText = blocked.length ? ` ${blocked.join(' ')} ${blocked.length > 1 ? m('Esas firmas capturadas se usan solo en la vista previa e impresión de esta sesión.', 'Those captured signatures are only used in this session\'s preview and print.')
    : m('Esa firma capturada se usa solo en la vista previa e impresión de esta sesión.', 'That captured signature is only used in this session\'s preview and print.')}` : '';
  if (!roles.length) return { ok: false, kind: 'error', text: m(`No se guardó nada en ${po.folio}.`, `Nothing was saved in ${po.folio}.`) + skippedText };
  const missing = roles.find(k => consent?.[k] !== true);
  if (missing) return { ok: false, kind: 'error', field: 'consent', role: missing, text: m(`Marca la confirmación de «${label(missing, false)}»: la firma es de ${dash(po[`${missing}_name`])} y cuentas con su autorización para registrarla a su nombre.`,
    `Tick the "${label(missing, true)}" confirmation: the signature belongs to ${dash(po[`${missing}_name`])} and you are authorized to record it on their behalf.`) };
  return { ok: true, kind: 'success', roles, skippedText, text: '' };
}

/** Success message for one or several recorded signatures (201 new / 200 replay of the same key). */
export function signSavedText(outs = [], en = false, skippedText = '') {
  const list = (Array.isArray(outs) ? outs : [outs]).filter(Boolean);
  if (!list.length) return skippedText.trim();
  const first = list[0]; const when = clean(first.signed_at).slice(0, 10);
  const who = list.map(o => (en ? `"${label(SIGN_ROLES[o.role] ? o.role : 'buyer', true)}" of ${dash(o.signer?.name)}` : `«${label(SIGN_ROLES[o.role] ? o.role : 'buyer', false)}» de ${dash(o.signer?.name)}`));
  const join = (xs, and) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} ${and} ${xs[xs.length - 1]}` : xs[0]);
  const base = list.length === 1
    ? (en ? `Signature ${who[0]} recorded in ${dash(first.purchase_order_folio)}${when ? ` (${when})` : ''}, captured by ${dash(first.captured_by)} on their behalf. The PO was not modified and this signature cannot be replaced.`
      : `Firma ${who[0]} registrada en ${dash(first.purchase_order_folio)}${when ? ` (${when})` : ''}, capturada por ${dash(first.captured_by)} a su nombre. La OC no se modificó y esta firma ya no se reemplaza.`)
    : (en ? `Signatures ${join(who, 'and')} recorded in ${dash(first.purchase_order_folio)}${when ? ` (${when})` : ''}, captured by ${dash(first.captured_by)} on their behalf. The PO was not modified and these signatures cannot be replaced.`
      : `Firmas ${join(who, 'y')} registradas en ${dash(first.purchase_order_folio)}${when ? ` (${when})` : ''}, capturadas por ${dash(first.captured_by)} a su nombre. La OC no se modificó y estas firmas ya no se reemplazan.`);
  const again = list.some(o => o.replayed) ? (en ? ' (Already recorded with this same submission; nothing was duplicated.)' : ' (Ya se había registrado con este mismo envío; no se duplicó.)') : '';
  return base + again + skippedText;
}

const SIGN_FIELDS = ['buyer', 'preparer', 'authorizer', 'image', 'consent', 'form'];
const SIGN_STALE = ['SIGNATURE_EXISTS', 'NOT_CURRENT_VERSION', 'PO_CLOSED', 'PO_NOT_FOUND', 'PO_NOT_AUTHORIZED', 'SIGNER_NOT_INDEPENDENT',
  'BUYER_CHANGED', 'BUYER_REQUIRED', 'PREPARER_CHANGED', 'PREPARER_REQUIRED', 'AUTHORIZER_CHANGED', 'AUTHORIZER_REQUIRED'];
const SIGN_BLOCKING = ['PO_WRITE_NOT_PROVISIONED', 'PO_WRITE_ACCOUNT_REJECTED', 'PO_WRITE_GRANTS_INCOMPLETE'];
/** Non-success POST → { kind, code, text, field, retry, stale, blocking }; status 0 = no response (retry with the SAME key). */
export function signError(status, body, en = false) {
  const m = (es, x) => (en ? x : es);
  const code = body?.error?.code; const message = body?.error?.message;
  const field = SIGN_FIELDS.includes(body?.error?.field) ? body.error.field : null;
  const again = m('Presiona «Guardar firmas digitales» otra vez: se repite el mismo envío sin duplicarlo.', 'Press "Save digital signatures" again: the same submission is repeated without duplicating it.');
  if (!status) return { kind: 'error', text: m(`No se confirmó el registro de la firma (sin respuesta del servidor). ${again}`, `The signature was not confirmed (no response from the server). ${again}`), retry: true };
  if (status === 401) return { kind: 'error', code, text: m('Tu sesión expiró. Inicia sesión nuevamente; no se registró nada.', 'Your session expired; nothing was recorded.') };
  if (status === 403) return { kind: 'error', code, text: code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.') : m('Solo un Master Admin puede registrar las firmas del formato.', 'Only a Master Admin can record the format signatures.') };
  if (status === 413) return { kind: 'error', code, field: 'image', text: m('La imagen de la firma es demasiado grande (máximo 2 MB).', 'The signature image is too large (2 MB maximum).') };
  if (SIGN_BLOCKING.includes(code)) return { kind: 'warn', code, blocking: true, text: `${message || m('El guardado de Órdenes de Compra no está habilitado en este equipo.', 'Purchase Orders saving is not enabled on this computer.')} ${m('No se registró nada.', 'Nothing was recorded.')}` };
  if (['BUSY', 'IDEMPOTENCY_PENDING'].includes(code)) return { kind: 'warn', code, text: message || m('La operación está ocupada. Reintenta.', 'The operation is busy. Retry.'), retry: true };
  if (code === 'IDEMPOTENCY_CONFLICT') return { kind: 'error', code, text: m('Ese envío ya se usó con otra firma. Vuelve a presionar «Guardar firmas digitales» para registrarla como un envío nuevo.', 'That submission was already used with another signature. Press "Save digital signatures" again to send it as a new submission.') };
  if (SIGN_STALE.includes(code)) return { kind: 'error', code, field, text: message || m('La OC cambió. Se actualizó el formato.', 'The PO changed. The format was refreshed.'), stale: true };
  if (status === 422 || status === 409 || status === 404) return { kind: 'error', code, field, text: message || m('El servidor no aceptó la firma.', 'The server did not accept the signature.') };
  if (code === 'PO_STORAGE_UNAVAILABLE') return { kind: 'error', code, text: `${message} ${again}`, retry: true };
  return { kind: 'error', code, text: m(`No se confirmó el registro de la firma (${message || 'error del servidor'}). ${again}`, `The signature was not confirmed (${message || 'server error'}). ${again}`), retry: true };
}

/**
 * Formal PO document (HTML) in the Grupo Gerez format of the design; every value is escaped.
 * opts: { logoUrl, signatures: { buyer, preparer, authorizer } (PNG/JPEG data URLs captured in this session, not saved),
 *         registered: { buyer|preparer|authorizer: { image, signed_at, captured_by, signer } } (signatures recorded in SupplyFlow) }.
 * A captured signature replaces the registered one only in this preview (and the note says it is not saved).
 */
export function poFormatHtml(d, en = false, { logoUrl = '/image_923273.svg', signatures = {}, registered = {} } = {}) {
  const L = (es, x) => (en ? x : es);
  const po = d?.item || {};
  const rev = Number(revOf(po)) || 0;
  const rate = po.tax_rate_pct === null || po.tax_rate_pct === undefined || po.tax_rate_pct === '' ? null : Math.round(Number(po.tax_rate_pct) * 100) / 100;
  const contact = [clean(po.supplier_contact), clean(po.supplier_contact_email) || clean(po.supplier_contact_phone)].filter(Boolean).join(' · ');
  const rows = (d?.items || []).map(it => `<tr><td class="c">${e(it.line_number)}</td><td class="c b">${e(dash(po.requisitions))}</td><td class="c">${e(dash(po.internal_reference))}</td><td>${e(`${clean(it.line_number)}. ${clean(it.description)}`)}</td><td class="c">${e(`${Number(it.quantity)} ${clean(it.unit_label)}`.trim())}</td><td class="r">${e(cash(it.unit_price))}</td><td class="r b">${e(cash(it.line_subtotal))}</td></tr>`).join('')
    || `<tr><td colspan="7" class="c muted">${L('Sin partidas registradas.', 'No line items recorded.')}</td></tr>`;
  const info = [
    [L('Lugar de entrega', 'Delivery place'), `${dash(po.delivery_place)}${po.incoterm_code ? ` · ${po.incoterm_code}` : ''}`], [L('Orden', 'Order'), dash(po.order_reference)],
    [L('Requisiciones relacionadas', 'Related requisitions'), dash(po.requisitions)], [L('Referencias internas', 'Internal references'), dash(po.internal_reference)],
    [L('Moneda', 'Currency'), dash(po.currency), true], [L('Método y forma de pago', 'Payment method and form'), [clean(po.payment_method_label), clean(po.payment_form_label)].filter(Boolean).join(' / ') || '—'],
    [L('USO DE CFDI', 'CFDI USE'), dash(po.cfdi_use_label)], [L('NOTAS', 'NOTES'), dash(po.notes)], ...(clean(po.terms_text) ? [[L('Condiciones', 'Terms'), clean(po.terms_text)]] : []),
    [L('Enviar la factura a', 'Send the invoice to'), clean(po.invoice_to) || PO_FORMAT.invoiceTo], [L('Facturar a', 'Bill to'), clean(po.bill_to) || PO_FORMAT.billTo],
  ].map(([k, v, bold]) => `<div class="ir"><span class="arrow">➔</span><span class="ik">${e(k)}:</span><span class="${bold ? 'b' : ''}">${e(v)}</span></div>`).join('');
  const sig = (role, label, name, pos) => { const img = safeSignature(signatures[role]) || safeSignature(registered[role]?.image); return `<div class="sig"><div class="sigimg">${img ? `<img alt="${e(L('Firma', 'Signature'))}" src="${img}">` : `<span>${L('[ Firma ]', '[ Signature ]')}</span>`}</div><div class="line"></div><strong>${e(label)}</strong><strong>${e(dash(name))}</strong><span class="pos">${e(clean(pos).toUpperCase() || '—')}</span></div>`; };
  const captured = SIGNATURE_SLOTS.some(([k]) => safeSignature(signatures[k]));
  const short = { buyer: ['Compró', 'Purchased by'], preparer: ['Preparó', 'Prepared by'], authorizer: ['Autorizó', 'Authorized by'] };
  const regNote = SIGNATURE_SLOTS.map(([k]) => k).filter(k => !safeSignature(signatures[k]) && safeSignature(registered[k]?.image)).map(k => {
    const reg = registered[k]; const who = dash(reg.signer || po[`${k}_name`]); const when = clean(reg.signed_at).slice(0, 10); const by = clean(reg.captured_by);
    return L(`Firma «${short[k][0]}» de ${who} registrada en SupplyFlow${when ? ` el ${when}` : ''}${by ? `, capturada por ${by} a su nombre` : ''}.`,
      `"${short[k][1]}" signature of ${who} recorded in SupplyFlow${when ? ` on ${when}` : ''}${by ? `, captured by ${by} on their behalf` : ''}.`);
  }).join(' ');
  const css = `@page{size:letter;margin:12mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0;font-family:Arial,Helvetica,sans-serif;font-size:10.5px;color:#0f172a;background:#fff}
.doc{max-width:860px;margin:0 auto;padding:22px 26px}.head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:14px;border-bottom:1px solid #e2e8f0}
.logo{display:flex;align-items:center;gap:10px;border:1px solid #cbd5e1;border-radius:9px;padding:8px 14px 8px 8px}.logo img{width:46px;height:46px;object-fit:contain}.logo b{display:block;color:#ea580c;font-size:15px}.logo small{display:block;color:#64748b;font-size:7.5px;font-weight:bold;line-height:1.2}
.title{text-align:center}.title h1{margin:0;font-size:22px;letter-spacing:.3px}.title span{color:#64748b;font-weight:bold;font-size:9.5px}.ctl{text-align:right;color:#64748b;font-size:9.5px;line-height:1.55}.ctl a{color:#2563eb;text-decoration:none}
.info{display:flex;justify-content:space-between;gap:24px;margin:16px 0 14px}.who{flex:0 0 58%}.who div{display:flex;padding:7px 8px;background:#f1f5f9;margin-bottom:3px}.who div:nth-child(even){background:#f8fafc}.who b{width:100px;flex:none}
.ref{text-align:right;line-height:1.95}.ref .city{color:#94a3b8}.ref b{display:inline-block;margin-right:6px}
table{width:100%;border-collapse:collapse;border-top:2px solid #0f172a;border-bottom:2px solid #0f172a}th{background:#1e385c;color:#fff;font-size:9px;padding:9px 6px;text-transform:uppercase;border-left:1px solid #fff}th:first-child{border-left:0}
td{padding:9px 6px;background:#f8fafc;border-bottom:1px solid #e2e8f0;vertical-align:top}.c{text-align:center}.r{text-align:right}.b{font-weight:bold}.muted{color:#64748b}
.bottom{display:flex;justify-content:space-between;gap:28px;margin-top:20px;padding-bottom:18px;border-bottom:1px solid #e2e8f0}.add{flex:0 0 54%}.add h3{text-align:center;font-size:10px;margin:0 0 6px;padding-bottom:5px;border-bottom:1px solid #cbd5e1}
.ir{display:flex;gap:6px;padding:3px 0}.arrow{color:#ea7c22;font-weight:bold}.ik{font-weight:bold;width:150px;flex:none}.tot{flex:1}.tot div{display:flex;justify-content:space-between;font-size:12.5px;padding:5px 0}.tot div b{font-size:12.5px}
.grand{margin-top:8px;background:#ea7c22;color:#fff;border-radius:6px;padding:12px 14px!important;font-weight:bold;font-size:15px!important}
.sigs{display:flex;gap:24px;margin-top:56px}.sig{flex:1;display:flex;flex-direction:column;align-items:center;text-align:center;gap:2px}.sigimg{height:54px;display:flex;align-items:flex-end;justify-content:center;width:100%}.sigimg img{max-height:54px;max-width:100%}.sigimg span{color:#94a3b8;font-style:italic;font-size:9px}
.line{width:100%;border-top:1px solid #0f172a;margin:2px 0 4px}.pos{color:#64748b;font-size:9px}.note{margin-top:12px;color:#b45309;font-size:9px;text-align:center}.note.reg{color:#1e3a8a}.foot{margin-top:28px;text-align:center;color:#94a3b8;font-size:9px}`;
  const body = `<div class="doc">
<div class="head"><div class="logo"><img alt="${e(PO_FORMAT.company)}" src="${e(logoUrl)}"><div><b>${e(PO_FORMAT.company)}</b><small>${PO_FORMAT.tagline.map(e).join('<br>')}</small></div></div>
<div class="title"><h1>${L('ORDEN DE COMPRA', 'PURCHASE ORDER')}</h1><span>${e(PO_FORMAT.company)}</span></div>
<div class="ctl"><a>${e(PO_FORMAT.site)}</a><br>${e(PO_FORMAT.code)}<br>${L('Fecha', 'Date')}: ${e(PO_FORMAT.issued)}<br>${L('Revisión', 'Revision')}: ${e(PO_FORMAT.revision)}</div></div>
<div class="info"><div class="who"><div><b>${L('COMPRADOR:', 'BUYER:')}</b>${e(dash(po.buyer_name))}</div><div><b>${L('CONTACTO:', 'CONTACT:')}</b>${e(dash(po.buyer_email))}</div><div><b>${L('PROVEEDOR:', 'SUPPLIER:')}</b>${e(dash(po.supplier_name))}</div><div><b>${L('CONTACTO:', 'CONTACT:')}</b>${e(dash(contact))}</div></div>
<div class="ref"><div class="city">${e(PO_FORMAT.city)}</div><div><b>${L('FECHA DE OC:', 'PO DATE:')}</b>${e(dash(clean(po.order_date).slice(0, 10)))}</div><div><b>${L('NÚMERO DE OC:', 'PO NUMBER:')}</b>${e(`${dash(po.folio)}${rev > 0 ? ` · ${revLabel(po)}` : ''}`)}</div><div><b>${L('REFERENCIA:', 'REFERENCE:')}</b>${e(dash(po.order_reference))}</div><div><b>${L('REF. INTERNA:', 'INTERNAL REF.:')}</b>${e(dash(po.internal_reference))}</div></div></div>
<table><thead><tr><th>${L('Partida', 'Item')}</th><th>${L('Requisición / Solicitud', 'Requisition / Request')}</th><th>${L('Referencia interna', 'Internal reference')}</th><th>${L('Descripción', 'Description')}</th><th>${L('Cantidad', 'Quantity')}</th><th>${L('Precio unitario', 'Unit price')}</th><th>Subtotal</th></tr></thead><tbody>${rows}</tbody></table>
<div class="bottom"><div class="add"><h3>${L('INFORMACIÓN ADICIONAL', 'ADDITIONAL INFORMATION')}</h3>${info}</div>
<div class="tot"><div><b>SUBTOTAL $</b><span>${e(num(po.subtotal_amount))}</span></div><div><b>${rate === null ? L('IMPUESTOS $', 'TAXES $') : `${L('IVA', 'VAT')} ${e(rate)}% $`}</b><span>${e(num(po.tax_amount))}</span></div><div class="grand"><span>TOTAL $</span><span>${e(`${num(po.total_amount)} ${clean(po.currency)}`.trim())}</span></div></div></div>
<div class="sigs">${sig('buyer', L('COMPRÓ:', 'PURCHASED BY:'), po.buyer_name, po.buyer_position)}${sig('preparer', L('PREPARÓ:', 'PREPARED BY:'), po.preparer_name, po.preparer_position)}${sig('authorizer', L('AUTORIZÓ:', 'AUTHORIZED BY:'), po.authorizer_name, po.authorizer_position)}</div>
${regNote ? `<div class="note reg">${e(regNote)}</div>` : ''}
${captured ? `<div class="note">${L('Firmas manuscritas capturadas en este equipo; no registradas en SupplyFlow.', 'Handwritten signatures captured on this device; not recorded in SupplyFlow.')}</div>` : ''}
<div class="foot">${e(PO_FORMAT.address)}</div></div>`;
  const html = `<!DOCTYPE html><html lang="${en ? 'en' : 'es'}"><head><meta charset="utf-8"><title>${e(`${dash(po.folio)}-${revLabel(po).replace(/\s+/g, '').replace('.', '')}`)}</title><style>${css}</style></head><body>${body}</body></html>`;
  return { css, body, html };
}
