// Cotizaciones › entrega al cliente (Fase 1, 3 dic 2026) · lógica pura (sin React).
// Tarjeta 7: emitir el PDF oficial (se genera en el navegador, se guarda en SupplyFlow con su SHA-256 y bloquea la revisión).
// Tarjeta 9: registrar el envío que hizo el usuario (SupplyFlow no envía correos) y la decisión del cliente, con evidencia opcional.
// Solo las cotizaciones creadas en SupplyFlow y en su revisión vigente; las importadas se consultan y no se modifican.
// El servidor vuelve a validar todo (permisos, orden, fechas, versión, idempotencia); aquí solo se guía al usuario.
import { RETRY_SAME_KEY } from './model.mjs';
import { forbiddenText, roleDenied } from '../../roleAccess.mjs';

/** Mismo límite que el servidor (CustomerQuoteClientInput::FILE_MAX_BYTES): 8 MB por archivo. */
export const FILE_MAX = 8 * 1024 * 1024;
export const SEND_CHANNELS = [
  ['email', 'Correo electrónico', 'Email'],
  ['messaging', 'Mensajería (WhatsApp, Teams…)', 'Messaging (WhatsApp, Teams…)'],
  ['in_person', 'Entrega en persona', 'Delivered in person'],
  ['other', 'Otro', 'Other'],
];
const DONE = ['approved', 'change_requested', 'rejected', 'approved_legacy'];
const low = v => String(v ?? '').toLowerCase();

/**
 * Etapa de entrega de una revisión (fila de la matriz o `item` del detalle):
 * imported | superseded | internal (aún sin autorización interna) | authorized (lista para emitir) | issued (lista para registrar el envío)
 * | sent (espera la decisión) | decided | none.
 */
export function deliveryStage(v) {
  if (!v) return 'none';
  if (v.supplyflow === false) return 'imported';
  if (v.is_current === false || ['superseded', 'cancelled'].includes(low(v.document_status))) return 'superseded';
  const ds = low(v.document_status); const cds = low(v.client_decision_status); const ias = low(v.internal_approval_status);
  if (DONE.includes(cds)) return 'decided';
  if (ds === 'sent' && cds === 'pending') return 'sent';
  if (ds === 'issued') return 'issued';
  if (ds === 'draft' && ias === 'approved') return 'authorized';
  return 'internal';
}

/** Texto que explica por qué no procede una acción de entrega en esta etapa (null si procede). */
export function deliveryBlock(v, action, en = false) {
  const m = (es, e) => (en ? e : es); const st = deliveryStage(v); const f = v?.folio || m('La cotización', 'The quote');
  if (st === 'imported') return m(`${f} se importó o es anterior a SupplyFlow: se consulta y descarga como copia, pero su emisión, envío y decisión no se registran aquí (se conserva el expediente original).`,
    `${f} was imported or predates SupplyFlow: it can be viewed and downloaded as a copy, but its issue, delivery and decision are not recorded here (the original record is kept).`);
  if (st === 'superseded') return m(`${f} fue sustituida por una revisión más reciente: trabaja sobre la revisión vigente.`, `${f} was superseded by a newer revision: work on the current revision.`);
  if (action === 'issue') {
    if (st === 'internal') return m(`${f} aún no está «Autorizada internamente»: completa validación del comprador, revisión y autorización (tarjetas 8 y 9) antes de emitir el PDF oficial.`,
      `${f} is not "Internally authorized" yet: complete buyer validation, review and authorization (cards 8 and 9) before issuing the official PDF.`);
    if (st !== 'authorized') return m(`${f} ya tiene PDF oficial emitido: descárgalo; los cambios se hacen con EDITAR (nueva revisión).`, `${f} already has an issued official PDF: download it; changes are made with EDIT (new revision).`);
  }
  if (action === 'send') {
    if (st === 'internal') return m(`${f} aún no está «Autorizada internamente».`, `${f} is not "Internally authorized" yet.`);
    if (st === 'authorized') return m(`Primero emite el PDF oficial de ${f} en la tarjeta 7 «Formato para el cliente»: el envío se registra sobre ese archivo.`,
      `First issue the official PDF of ${f} in card 7 "Client format": the delivery is recorded against that file.`);
    if (st !== 'issued') return m(`El envío de ${f} ya está registrado.`, `The delivery of ${f} is already recorded.`);
  }
  if (action === 'decide') {
    if (st === 'decided') return m(`La decisión del cliente sobre ${f} ya está registrada; un cambio posterior se atiende con EDITAR (nueva revisión).`, `The client decision on ${f} is already recorded; a later change is handled with EDIT (new revision).`);
    if (st !== 'sent') return m(`Registra primero el envío de ${f} al cliente.`, `First record the delivery of ${f} to the client.`);
  }
  return null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = v => ISO.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const pad = n => String(n).padStart(2, '0');
/** Fecha local (AAAA-MM-DD) de un instante UTC 'AAAA-MM-DD HH:MM:SS' del servidor. */
export function utcToLocalDate(utc) {
  const d = new Date(`${String(utc || '').replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** Fecha y hora local legible de un instante UTC del servidor. */
export function utcToLocalText(utc, en = false) {
  const d = new Date(`${String(utc || '').replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(en ? 'en-US' : 'es-MX', { dateStyle: 'medium', timeStyle: 'short' });
}

export const emptySend = (contact = '', today = '') => ({ sent_date: today, sent_time: '', channel: 'email', recipient: contact || '', recipient_contact: '', note: '' });

/** { ok, errors, first } del formulario de envío; `issuedDate` = fecha local de emisión del PDF oficial. */
export function validateSend(f, today, issuedDate = '', en = false) {
  const m = (es, e) => (en ? e : es); const errors = {};
  if (!f.sent_date) errors.sent_date = m('Indica la fecha del envío.', 'Enter the delivery date.');
  else if (!validDate(f.sent_date)) errors.sent_date = m('Fecha inválida (AAAA-MM-DD).', 'Invalid date (YYYY-MM-DD).');
  else if (f.sent_date > today) errors.sent_date = m('El envío no puede tener fecha futura.', 'The delivery cannot be dated in the future.');
  else if (issuedDate && f.sent_date < issuedDate) errors.sent_date = m(`El envío no puede ser anterior a la emisión del PDF oficial (${issuedDate}).`, `The delivery cannot precede the official PDF issue (${issuedDate}).`);
  if (f.sent_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(f.sent_time)) errors.sent_time = m('Hora inválida (HH:MM).', 'Invalid time (HH:MM).');
  if (!SEND_CHANNELS.some(c => c[0] === f.channel)) errors.channel = m('Selecciona el medio de envío.', 'Select how it was delivered.');
  const r = String(f.recipient || '').trim();
  if (!r) errors.recipient = m('Indica a quién se envió.', 'Enter who received it.');
  else if (r.length > 120) errors.recipient = m('Máximo 120 caracteres.', 'Maximum 120 characters.');
  if (String(f.recipient_contact || '').trim().length > 254) errors.recipient_contact = m('Máximo 254 caracteres.', 'Maximum 254 characters.');
  if (String(f.note || '').trim().length > 1000) errors.note = m('Máximo 1000 caracteres.', 'Maximum 1000 characters.');
  const keys = Object.keys(errors);
  return { ok: !keys.length, errors, first: keys.length ? errors[keys[0]] : '' };
}

/** Cuerpo exacto de POST …/send. */
export const sendPayload = f => ({ sent_date: f.sent_date, sent_time: f.sent_time || '', channel: f.channel, recipient: String(f.recipient || '').trim(),
  recipient_contact: String(f.recipient_contact || '').trim(), note: String(f.note || '').trim() });

/** Cuerpo exacto de POST …/decision (`evidence` = {name, data} ya en base64, o null). */
export const decisionPayload = (f, evidence = null) => ({ decision: f.decision, date: f.date, time: f.time || '', channel: f.channel, actor: String(f.actor || '').trim(),
  note: String(f.note || '').trim(), evidence });

/** Blob/File → base64 (sin el prefijo data:), por bloques para no exceder la pila. */
export async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer()); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
/** SHA-256 (hex) de un Blob, para confirmar que el servidor guardó exactamente el mismo archivo. */
export async function blobSha256(blob) {
  const h = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** Tipo real por contenido (igual que el servidor): pdf | png | jpeg | ''. */
export async function sniffType(blob) {
  const b = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf';
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return '';
}

const FIELD = {
  document: ['El PDF oficial no es válido (debe ser un PDF de hasta 8 MB).', 'The official PDF is not valid (it must be a PDF up to 8 MB).'],
  sent_date: ['Fecha de envío inválida: no puede ser futura ni anterior a la emisión del PDF oficial.', 'Invalid delivery date: it cannot be in the future or before the official PDF was issued.'],
  sent_time: ['Hora del envío inválida (HH:MM).', 'Invalid delivery time (HH:MM).'],
  channel: ['Medio o canal inválido.', 'Invalid channel.'],
  recipient: ['Indica a quién se envió (máximo 120 caracteres).', 'Enter who received it (maximum 120 characters).'],
  recipient_contact: ['Contacto del destinatario inválido (máximo 254 caracteres).', 'Invalid recipient contact (maximum 254 characters).'],
  decision: ['Decisión inválida.', 'Invalid decision.'],
  date: ['Fecha de la decisión inválida: no puede ser futura ni anterior al envío.', 'Invalid decision date: it cannot be in the future or before the delivery.'],
  time: ['Hora de la decisión inválida (HH:MM).', 'Invalid decision time (HH:MM).'],
  actor: ['Indica quién decide por el cliente (máximo 120 caracteres).', 'Enter who decides for the client (maximum 120 characters).'],
  note: ['Comentario inválido: el rechazo o la solicitud de cambios necesitan un motivo de al menos 10 caracteres (máximo 1000).', 'Invalid comment: a rejection or change request needs a reason of at least 10 characters (maximum 1000).'],
  evidence: ['La evidencia debe ser PDF, PNG o JPG de hasta 8 MB (se revisa el contenido, no la extensión).', 'Evidence must be a PDF, PNG or JPG up to 8 MB (the content is checked, not the extension).'],
};
export const ACTION_LABEL = { issue: ['Emitir PDF oficial', 'Issue official PDF'], send: ['Registrar envío', 'Record delivery'], decision: ['Registrar decisión', 'Record decision'] };

/**
 * Resultado legible de POST …/issue | send | decision: { kind: ok|warn|error, text, retry?, reload? }.
 * `retry` = repetir con la MISMA Idempotency-Key (sin respuesta o 5xx); `reload` = la cotización cambió y debe recargarse.
 */
export function clientResult(status, body, action, en = false) {
  const m = (es, e) => (en ? e : es); const err = body?.error || {}; const label = (ACTION_LABEL[action] || ACTION_LABEL.issue)[en ? 1 : 0];
  if (status >= 200 && status < 300) {
    const f = body?.folio || '';
    if (action === 'issue') return { kind: 'ok', text: m(`${label}: el PDF oficial de ${f} quedó guardado en SupplyFlow (SHA-256 ${String(body.pdf_sha256 || '').slice(0, 12)}…). La revisión ya no se edita; registra el envío en la tarjeta 9.`, `${label}: the official PDF of ${f} was stored in SupplyFlow (SHA-256 ${String(body.pdf_sha256 || '').slice(0, 12)}…). The revision is no longer edited; record the delivery in card 9.`) };
    if (action === 'send') return { kind: 'ok', text: m(`${label}: ${f} queda «${body.status}» desde ${body.sent_at}; ahora espera la decisión del cliente.`, `${label}: ${f} is now "${body.status}" since ${body.sent_at}; it now awaits the client decision.`) };
    return { kind: 'ok', text: m(`${label}: ${f} queda «${body.status}»${body.evidence ? ' con evidencia' : ''}${body.valid_until_exceeded ? ' (fuera de vigencia)' : ''}.`, `${label}: ${f} is now "${body.status}"${body.evidence ? ' with evidence' : ''}${body.valid_until_exceeded ? ' (past validity)' : ''}.`) };
  }
  if (!status) return { kind: 'error', retry: true, text: m('No se confirmó (sin respuesta del servidor). Vuelve a intentarlo: se repite la misma operación sin duplicarla.', 'Not confirmed (no server response). Try again: the same operation is repeated without duplicating it.') };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente.', 'Your session expired. Sign in again.') };
  if (status === 403) return { kind: 'error', text: err.code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.') : forbiddenText(err.message, roleDenied('registrar la entrega al cliente', 'record client delivery'), en) };
  if (status === 412) return { kind: 'warn', reload: true, text: m('La cotización cambió desde que se abrió (otra persona registró un paso). Se recargó; revisa y vuelve a intentarlo.', 'The quote changed since it was opened (someone recorded a step). It was reloaded; review and try again.') };
  if (status === 413) return { kind: 'error', text: m('El archivo es demasiado grande para enviarlo (máximo 8 MB).', 'The file is too large to upload (maximum 8 MB).') };
  if (status === 422 && FIELD[err.field]) return { kind: 'error', field: err.field, text: FIELD[err.field][en ? 1 : 0] };
  if (['QUOTE_WRITE_NOT_PROVISIONED', 'QUOTE_WRITE_ACCOUNT_REJECTED', 'QUOTE_WRITE_GRANTS_INCOMPLETE'].includes(err.code)) {
    return { kind: 'warn', text: `${err.message || ''} ${m('Consulta «Activación en la PC» en docs/cotizaciones/ENTREGA_CLIENTE.md.', 'See "Activación en la PC" in docs/cotizaciones/ENTREGA_CLIENTE.md.')}`.trim() };
  }
  if (RETRY_SAME_KEY.includes(err.code)) return { kind: 'warn', retry: true, text: m('El servidor estaba ocupado con otra operación y no registró esta. Vuelve a intentarlo: se repite la misma operación sin duplicarla.', 'The server was busy with another operation and did not record this one. Try again: the same operation is repeated without duplicating it.') };
  if (['ALREADY_ISSUED', 'ALREADY_SENT', 'ALREADY_DECIDED', 'SUPERSEDED', 'NOT_ISSUED', 'NOT_SENT'].includes(err.code)) return { kind: 'warn', reload: true, text: err.message || m('La cotización ya cambió de etapa.', 'The quote already changed stage.') };
  if (status >= 500) return { kind: 'error', retry: true, text: m(`No se confirmó (${err.message || 'error del servidor'}). Vuelve a intentarlo.`, `Not confirmed (${err.message || 'server error'}). Try again.`) };
  return { kind: 'error', text: err.message || m('No se pudo completar la operación.', 'The operation could not be completed.') };
}
