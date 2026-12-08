// Factura · tarjeta 1 "Registro de factura" · lógica pura (sin red).
// Desde el 8 dic 2026 el formulario guarda en MariaDB (POST/PUT /api/v1/invoices, cuenta invoicewrite): aquí se valida igual
// que el servidor (que vuelve a validar todo), se arma el cuerpo de la petición y se decide qué puede editarse.

export const CURRENCIES = ['MXN', 'USD', 'EUR'];
/** Estatus del registro (el estado de pago real lo calcula el servidor con el vencimiento y los pagos). */
export const STATUSES = [['registered', 'Registrada', 'Recorded'], ['pending_payment', 'Pendiente de pago', 'Pending payment'], ['paid', 'Pagada', 'Paid'], ['cancelled', 'Cancelada', 'Cancelled']];
/** Estatus que se registran o editan: «Cancelada» solo con la acción Cancelar factura (motivo obligatorio). */
export const FORM_STATUSES = STATUSES.filter(s => s[0] !== 'cancelled');
export const FILE_TYPES = ['application/pdf', 'application/xml', 'text/xml', 'image/png', 'image/jpeg'];
export const FILE_MAX = 8 * 1024 * 1024; // igual que el servidor (8 MiB)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMBER = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$/;
/** Ejemplo del formato del UUID del CFDI (también lo usa el placeholder del campo). */
export const UUID_EXAMPLE = '6F9619FF-8B86-D011-B42D-00C04FC964FF';
/** Caracteres que se aceptan al pegar en «UUID / Folio fiscal» antes de normalizar (prefijo, espacios o saltos del PDF). */
export const UUID_INPUT_MAX = 80;
// Espacios, saltos de línea y caracteres invisibles que agregan el PDF o el portapapeles; guiones tipográficos → «-».
const UUID_BLANKS = /[\s\u00A0\u180E\u200B-\u200D\u2060\uFEFF]/g;
const UUID_DASHES = /[\u2010-\u2015\u2212\u2E3A\u2E3B\uFE58\uFE63\uFF0D]/g;
const DEC = /^\d{1,15}(\.\d{1,2})?$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const clean = v => String(v ?? '').trim();
const num = v => (DEC.test(clean(v).replace(/,/g, '')) ? Number(clean(v).replace(/,/g, '')) : null);
const validDate = v => ISO.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export const emptyInvoice = (today = '') => ({
  id: '', requisition: '', number: '', uuid: '', issue: today, due: '', currency: 'MXN', status: 'registered',
  issuer: '', receiver: '', subtotal: '', taxes: '', total: '', terms: '', notes: '', file: null,
});

const STATUS_FROM_STATE = { pending: 'pending_payment', overdue: 'pending_payment', paid: 'paid', cancelled: 'cancelled' };
const amount = v => (v === null || v === undefined || v === '' ? '' : (Math.round(Number(v) * 100) / 100).toFixed(2));

/** Registered invoice (context endpoint) → form (update mode). */
export function fromInvoice(inv, requisition = '') {
  if (!inv) return emptyInvoice();
  return {
    ...emptyInvoice(), id: inv.id, requisition, number: inv.invoice_number || '', uuid: inv.fiscal_uuid || '', issue: clean(inv.issue_date).slice(0, 10), due: clean(inv.due_date).slice(0, 10),
    currency: inv.currency || 'MXN', status: STATUSES.some(s => s[0] === inv.status_code) ? inv.status_code : STATUS_FROM_STATE[inv.state] || 'registered', issuer: inv.issuer || '', receiver: inv.receiver || '',
    subtotal: amount(inv.subtotal_amount), taxes: amount(inv.tax_amount), total: amount(inv.total_amount), terms: inv.payment_terms || '', notes: inv.notes || '',
  };
}

/** Defaults from the requisition context: receiver = client; issuer and currency from its latest invoice when present. */
export function contextDefaults(ctx) {
  const last = (ctx?.invoices || []).filter(v => v.state !== 'cancelled').at(-1) || null;
  return { receiver: ctx?.requisition?.client_name || '', issuer: last?.issuer || '', currency: last?.currency || '' };
}

/** "Calcular total": subtotal + impuestos (2 decimales); null cuando falta o es inválido alguno. */
/**
 * Normaliza lo que se escribe o pega en «UUID / Folio fiscal»: quita espacios, saltos de línea e invisibles, cambia los guiones
 * tipográficos (–, —, −) por «-», toma el UUID aunque venga con texto alrededor («UUID: …», «Folio fiscal …») y da formato
 * 8-4-4-4-12 a 32 dígitos hexadecimales sin guiones o con los guiones fuera de lugar. Un UUID completo queda en MAYÚSCULAS (como
 * en el timbre del SAT); una captura incompleta conserva lo escrito para no mover el cursor. Mismo criterio que el servidor.
 */
export function normalizeUuid(raw) {
  const s = String(raw ?? '').replace(UUID_BLANKS, '').replace(UUID_DASHES, '-');
  const found = /[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}/.exec(s);
  if (found && (found[0].length === s.length || !/[0-9A-Fa-f]/.test(s.slice(0, found.index).slice(-1) + s.slice(found.index + 36, found.index + 37)))) return found[0].toUpperCase();
  const hex = s.replace(/-/g, '');
  if (/^[0-9A-Fa-f]{32}$/.test(hex)) return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toUpperCase();
  return s.slice(0, UUID_INPUT_MAX);
}

/** Motivo concreto por el que un UUID no es válido (null si es válido o está vacío). */
export function uuidProblem(value, en = false) {
  const m = (es, e) => (en ? e : es);
  const u = normalizeUuid(value);
  if (!u || UUID.test(u)) return null;
  const bad = [...new Set(u.replace(/[0-9A-Fa-f-]/g, ''))];
  if (bad.length) {
    const hint = bad.some(c => c === 'O' || c === 'o') ? m(' ¿Escribiste la letra O en lugar del número 0?', ' Did you type the letter O instead of the digit 0?')
      : bad.some(c => /[IiLl]/.test(c)) ? m(' ¿Escribiste la letra I o L en lugar del número 1?', ' Did you type the letter I or L instead of the digit 1?') : '';
    return m(`El UUID solo admite números 0-9, letras A-F y guiones; revisa: ${bad.slice(0, 6).map(c => `«${c}»`).join(', ')}.${hint}`,
      `The UUID only allows digits 0-9, letters A-F and dashes; check: ${bad.slice(0, 6).map(c => `"${c}"`).join(', ')}.${hint}`);
  }
  const digits = u.replace(/-/g, '').length;
  return m(`El UUID tiene ${digits} de 32 dígitos: debe quedar como 8-4-4-4-12 (36 caracteres con guiones), p. ej. ${UUID_EXAMPLE}.`,
    `The UUID has ${digits} of 32 digits: it must look like 8-4-4-4-12 (36 characters with dashes), e.g. ${UUID_EXAMPLE}.`);
}

export function computeTotal(f) {
  const s = num(f.subtotal); const t = clean(f.taxes) === '' ? 0 : num(f.taxes);
  if (s === null || t === null) return null;
  return (Math.round((s + t) * 100) / 100).toFixed(2);
}

/**
 * { ok, errors, warnings, first }.
 * ctx: readiness (requisition context), invoices (registered for the requisition), editing (invoice being updated), today.
 */
export function validateInvoice(f, { readiness = null, invoices = [], editing = null, original = null, today = '' } = {}, en = false) {
  const m = (es, e) => (en ? e : es);
  const errors = {}; const warnings = [];
  if (!f.requisition) errors.requisition = m('Selecciona la requisición entregada y aceptada.', 'Select the delivered and accepted requisition.');
  else if (readiness && !readiness.ready && !editing) errors.requisition = m('La requisición aún no está recibida al 100 % y aceptada por el cliente: no puede facturarse.', 'The requisition is not yet 100% received and accepted by the client: it cannot be invoiced.');
  const number = clean(f.number);
  if (!number) errors.number = m('Indica el número de factura.', 'Enter the invoice number.');
  else if (!NUMBER.test(number)) errors.number = m('Número inválido (letras, números, espacio, punto, guion o diagonal; máximo 40).', 'Invalid number (letters, numbers, space, dot, dash or slash; max 40).');
  else if (invoices.some(v => clean(v.invoice_number).toLowerCase() === number.toLowerCase() && v.id !== editing?.id && v.state !== 'cancelled')) errors.number = m('Ya existe una factura vigente con ese número en esta requisición.', 'A current invoice with that number already exists for this requisition.');
  const uuid = clean(f.uuid) === clean(original?.uuid) ? clean(f.uuid) : normalizeUuid(f.uuid);
  if (uuid && !UUID.test(uuid) && uuid !== clean(original?.uuid)) errors.uuid = uuidProblem(uuid, en);
  else if (uuid && invoices.some(v => clean(v.fiscal_uuid).toLowerCase() === uuid.toLowerCase() && v.id !== editing?.id)) errors.uuid = m('Ese UUID ya está registrado en otra factura.', 'That UUID is already recorded on another invoice.');
  if (!f.issue) errors.issue = m('Indica la fecha de emisión.', 'Enter the issue date.');
  else if (!validDate(f.issue)) errors.issue = m('Fecha inválida.', 'Invalid date.');
  else if (today && f.issue > today) errors.issue = m('La fecha de emisión no puede ser futura.', 'The issue date cannot be in the future.');
  if (f.due && !validDate(f.due)) errors.due = m('Fecha inválida.', 'Invalid date.');
  else if (f.due && f.issue && validDate(f.issue) && f.due < f.issue) errors.due = m('El vencimiento no puede ser anterior a la emisión.', 'The due date cannot precede the issue date.');
  if (!CURRENCIES.includes(f.currency)) errors.currency = m('Selecciona la moneda.', 'Select the currency.');
  if (!STATUSES.some(s => s[0] === f.status)) errors.status = m('Selecciona el estatus.', 'Select the status.');
  else if (f.status === 'cancelled' && editing?.state !== 'cancelled') errors.status = m('Para cancelar la factura usa «Cancelar factura» (requiere el motivo).', 'To cancel the invoice use "Cancel invoice" (a reason is required).');
  for (const k of ['issuer', 'receiver']) if (clean(f[k]).length > 255) errors[k] = m('Máximo 255 caracteres.', 'Maximum 255 characters.');
  for (const k of ['subtotal', 'taxes']) if (clean(f[k]) && num(f[k]) === null) errors[k] = m('Importe inválido (hasta 2 decimales).', 'Invalid amount (up to 2 decimals).');
  const total = num(f.total);
  if (!clean(f.total)) errors.total = m('Indica el total de la factura.', 'Enter the invoice total.');
  else if (total === null) errors.total = m('Importe inválido (hasta 2 decimales).', 'Invalid amount (up to 2 decimals).');
  else if (total <= 0) errors.total = m('El total debe ser mayor a cero.', 'The total must be greater than zero.');
  else if (clean(f.subtotal) && !errors.subtotal && !errors.taxes) {
    const calc = computeTotal(f); // tolerancia ±1 centavo por redondeo
    if (calc !== null && Math.abs(Math.round(Number(calc) * 100) - Math.round(total * 100)) > 1) errors.total = m(`El total no coincide con subtotal + impuestos (${calc}); usa Calcular total.`, `The total does not match subtotal + taxes (${calc}); use Calculate total.`);
  }
  if (clean(f.terms).length > 255) errors.terms = m('Máximo 255 caracteres.', 'Maximum 255 characters.');
  if (clean(f.notes).length > 2000) errors.notes = m('Máximo 2000 caracteres.', 'Maximum 2000 characters.');
  if (f.file) {
    if (!previewType(f.file)) errors.file = m('El archivo debe ser PDF, XML o imagen (PNG/JPG).', 'The file must be PDF, XML or an image (PNG/JPG).');
    else if (!f.file.size) errors.file = m('El archivo está vacío.', 'The file is empty.');
    else if (f.file.size > FILE_MAX) errors.file = m('El archivo no debe exceder 8 MB.', 'The file must not exceed 8 MB.');
  } else if (!editing) errors.file = m('Adjunta el archivo de la factura (PDF, XML o imagen).', 'Attach the invoice file (PDF, XML or image).');
  if (!uuid && f.status !== 'cancelled') warnings.push(m('Sin UUID: la factura no podrá conciliarse con el CFDI del SAT.', 'Without UUID the invoice cannot be reconciled with the SAT CFDI.'));
  if (f.status === 'paid' && f.due && today && f.due > today) warnings.push(m('Marcada como pagada antes de su vencimiento: confirma el comprobante de pago.', 'Marked as paid before its due date: confirm the payment proof.'));
  const keys = Object.keys(errors);
  return { ok: !keys.length, errors, warnings, first: keys.length ? errors[keys[0]] : '' };
}

/** Changed fields of an update (labels). */
export function changedInvoiceFields(f, original, en = false) {
  if (!original) return [];
  const m = (es, e) => (en ? e : es);
  const L = { number: m('número', 'number'), uuid: 'UUID', issue: m('emisión', 'issue date'), due: m('vencimiento', 'due date'), currency: m('moneda', 'currency'), status: m('estatus', 'status'), issuer: m('emisor', 'issuer'), receiver: m('receptor', 'receiver'), subtotal: 'subtotal', taxes: m('impuestos', 'taxes'), total: 'total', terms: m('condiciones', 'terms'), notes: m('observaciones', 'notes') };
  const out = Object.keys(L).filter(k => clean(f[k]) !== clean(original[k])).map(k => L[k]);
  if (f.file) out.push(m('archivo', 'file'));
  return out;
}

/**
 * Safe MIME type to preview a local file in a new tab (blob URLs share the app origin, so HTML/SVG/XHTML must never
 * render): PDF and images keep their type, XML is shown as plain text. Null when the file is not an allowed type.
 */
export function previewType(file) {
  if (!file) return null;
  const ext = String(file.name || '').toLowerCase().split('.').pop();
  const t = String(file.type || '').toLowerCase();
  if (ext === 'pdf' && (!t || t === 'application/pdf')) return 'application/pdf';
  if (ext === 'xml' && (!t || t === 'application/xml' || t === 'text/xml')) return 'text/plain';
  if (ext === 'png' && (!t || t === 'image/png')) return 'image/png';
  if ((ext === 'jpg' || ext === 'jpeg') && (!t || t === 'image/jpeg')) return 'image/jpeg';
  return null;
}

export const fileSize = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

const amountText = v => clean(v).replace(/,/g, '');
/** Formulario → cuerpo de POST (con requisition_id) o de PUT (sin él). Importes sin separador de miles; el servidor vuelve a validar. */
export function invoicePayload(f, create = true) {
  const p = { invoice_number: clean(f.number), fiscal_uuid: normalizeUuid(f.uuid), issue_date: clean(f.issue), due_date: clean(f.due), currency: f.currency, status: f.status,
    issuer: clean(f.issuer), receiver: clean(f.receiver), subtotal: amountText(f.subtotal), taxes: amountText(f.taxes), total: amountText(f.total),
    payment_terms: clean(f.terms), notes: clean(f.notes) };
  return create ? { requisition_id: f.requisition, ...p } : p;
}

/** UUID del TimbreFiscalDigital de un XML de CFDI (texto), en mayúsculas; '' cuando no lo trae. */
export function xmlUuid(text) {
  const m = /<(?:[A-Za-z0-9_]+:)?TimbreFiscalDigital\b[^>]*?\sUUID\s*=\s*["']([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})["']/.exec(String(text ?? ''));
  return m ? m[1].toUpperCase() : '';
}

/**
 * Qué se puede hacer con una factura guardada → { readOnly, reason, ackLocked }.
 * readOnly: importada/histórica (no registrada en SupplyFlow) o cancelada. ackLocked: con acuses del cliente, su número, UUID,
 * emisión, moneda, importes y archivo ya no cambian (el servidor lo exige igual).
 */
export function invoiceEditState(inv, en = false) {
  const m = (es, e) => (en ? e : es);
  if (!inv) return { readOnly: false, reason: '', ackLocked: false };
  if (inv.editable === false) return { readOnly: true, ackLocked: false, reason: m(`${inv.folio} proviene del sistema anterior (importada): es de consulta y no se edita, cancela ni elimina.`, `${inv.folio} comes from the previous system (imported): it is read-only and is not edited, cancelled or deleted.`) };
  if (inv.state === 'cancelled' || inv.status_code === 'cancelled') return { readOnly: true, ackLocked: false, reason: m(`${inv.folio} está cancelada: se conserva para la auditoría y ya no se edita.`, `${inv.folio} is cancelled: it is kept for audit and is no longer edited.`) };
  return { readOnly: false, reason: '', ackLocked: Number(inv.acknowledgments) > 0 };
}
/** Campos bloqueados por acuses del cliente (ids del formulario). */
export const ACK_LOCKED_FIELDS = ['number', 'uuid', 'issue', 'currency', 'subtotal', 'taxes', 'total', 'file'];

/** Huella de una operación para la clave de idempotencia (datos + archivo elegido). */
export const operationPrint = (op, id, version, payload, file) => JSON.stringify([op, id || '', version ?? '', payload, file ? [file.name, file.size, file.type, file.lastModified] : null]);
