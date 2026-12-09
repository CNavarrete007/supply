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
const NUMBER = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$/;
/** Ejemplo del formato del UUID del CFDI (también lo usa el placeholder del campo). */
export const UUID_EXAMPLE = '6F9619FF-8B86-D011-B42D-00C04FC964FF';
// Solo para reconocer un UUID del CFDI pegado del PDF (invisibles y guiones tipográficos); el texto libre se guarda tal cual.
const INVISIBLE = /[᠎​-‍⁠﻿]/g;
const UUID_DASHES = /[‐-―−⸺⸻﹘﹣－]/g;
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
/** UUID del CFDI (8-4-4-4-12, MAYÚSCULAS) si TODO el texto lo es, aunque traiga espacios, saltos de línea, minúsculas, guiones de más o de
 * menos, o «UUID:» / «Folio fiscal» delante (como se copia del PDF); null si es texto libre (p. ej. un UUID seguido de una nota).
 * Sirve para dar formato y para comparar (duplicados, timbre del XML). Mismo criterio que InvoiceWriteInput::uuidKey. */
export function uuidKey(raw) {
  const s = String(raw ?? '').replace(INVISIBLE, '').replace(UUID_DASHES, '-').replace(/[\s   -   　]+/g, '')
    .replace(/^(?:uuid|folio-?fiscal)[:.#-]?/i, '');
  const hex = /^[0-9A-Fa-f-]+$/.test(s) ? s.replace(/-/g, '') : '';
  return hex.length === 32 ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toUpperCase() : null;
}

/**
 * «UUID / Folio fiscal» de captura LIBRE y sin límite propio (9 dic 2026, a petición del usuario): se conserva lo que se escribe, con
 * cualquier carácter (acentos, ñ, símbolos) y cualquier longitud. Con format (al pegar, al salir del campo y al guardar), si TODO el
 * texto es un UUID del CFDI (también pegado del PDF con espacios o en minúsculas) queda como 8-4-4-4-12 en MAYÚSCULAS. Mientras se
 * teclea (format = false) no se le da formato, para no perder un espacio o una nota escrita después de un UUID completo.
 */
export function normalizeUuid(raw, format = true) {
  const s = String(raw ?? '');
  return (format && uuidKey(s)) || s;
}

/** Texto que se envía al servidor: el UUID con formato si lo es; si no, lo escrito, sin espacios al inicio o al final (los caracteres
 *  de control, como tabulador o salto de línea, se vuelven espacio). Mismo criterio que InvoiceWriteInput::uuid. */
export function uuidPayload(raw) {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/^[\s​﻿]+|[\s​﻿]+$/g, '');
  return uuidKey(s) || s;
}

/**
 * La aplicación no limita el campo. Solo si la base todavía no tiene la migración FU1 (write-status → fiscal_uuid: ascii y max_chars),
 * avisa de lo que esa columna no puede guardar. Sin capacidad conocida o con FU1 → null (se acepta).
 */
export function uuidProblem(value, en = false, cap = null) {
  const m = (es, e) => (en ? e : es);
  const u = uuidPayload(value);
  if (!u || !cap || cap.fu1) return null;
  const fu1 = m(' Para capturar cualquier carácter sin límite, el administrador debe aplicar la migración FU1 (docs/facturas/GUARDADO_FACTURAS.md).',
    ' To enter any character with no limit, the administrator must apply the FU1 migration (docs/facturas/GUARDADO_FACTURAS.md).');
  const bad = cap.ascii ? [...new Set(u.replace(/[ -~]/g, ''))] : [];
  if (bad.length) return m(`Esta base de datos todavía guarda «UUID / Folio fiscal» solo con letras sin acento, números y signos comunes; revisa: ${bad.slice(0, 6).map(c => `«${c}»`).join(', ')}.`,
    `This database still stores "UUID / Tax folio" only with letters without accents, digits and common symbols; check: ${bad.slice(0, 6).map(c => `"${c}"`).join(', ')}.`) + fu1;
  const n = [...u].length;
  if (cap.max_chars && n > cap.max_chars) return m(`Esta base de datos todavía guarda «UUID / Folio fiscal» con máximo ${cap.max_chars} caracteres; tiene ${n}.`,
    `This database still stores "UUID / Tax folio" with at most ${cap.max_chars} characters; it has ${n}.`) + fu1;
  return null;
}

/**
 * What keeps a requisition from being invoiced (stage 6 → 7), one phrase per purchase order — same wording as
 * ReceptionReadRepository::readinessIssues: «OC-2026-0031: sin recepción», «OC-2026-0032: recibida al 40 %, entrega sin aceptación del cliente».
 */
export function readinessIssues(readiness, en = false) {
  const m = (es, e) => (en ? e : es);
  if (!readiness) return [];
  const pct = n => `${Number(n.toFixed(2))} %`;
  const out = (readiness.orders || []).map(o => {
    const p = [];
    if (!o.received) p.push(o.receipts === 0 ? (o.authorized ? m('sin recepción', 'no receipt') : m('sin autorizar y sin recepción', 'not authorized and no receipt'))
      : o.received_percent === null || o.received_percent === undefined ? m('recepción sin porcentaje registrado', 'receipt without a recorded percentage')
        : m(`recibida al ${pct(o.received_percent)}`, `received ${pct(o.received_percent)}`));
    if (!o.accepted) p.push(m('entrega sin aceptación del cliente', 'delivery not accepted by the client'));
    return p.length ? `${o.folio}: ${p.join(', ')}` : '';
  }).filter(Boolean);
  if (!out.length && !readiness.ready) out.push([!readiness.received && m('recepción incompleta', 'incomplete receipt'), !readiness.accepted && m('entrega no aceptada', 'delivery not accepted')].filter(Boolean).join(m(' y ', ' and ')));
  return out;
}

/**
 * Can the requisition be invoiced? Minimum authorized by the user (9 Dec 2026): at least one delivery accepted by the client
 * (`invoiceable` from the API); a 100 % receipt is no longer required. An older API without the flag falls back to `ready`.
 */
export function canInvoice(r) {
  if (!r) return false;
  return r.invoiceable === undefined ? !!r.ready : !!r.invoiceable;
}

/** Invoiceable before stage 6 is complete: the invoice is recorded as «recepción parcial». */
export function partialReception(r) {
  return !!r && canInvoice(r) && !r.ready;
}

/** Short state for the requisition selector. */
export function readinessLabel(r, en = false) {
  const m = (es, e) => (en ? e : es);
  return r.invoiced ? m('facturada', 'invoiced') : r.ready ? m('lista para facturar', 'ready to invoice')
    : canInvoice(r) ? m('facturable (recepción parcial)', 'invoiceable (partial receipt)')
      : !r.received ? m('recepción pendiente', 'receipt pending') : m('aceptación del cliente pendiente', 'client acceptance pending');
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
export function validateInvoice(f, { readiness = null, invoices = [], editing = null, original = null, today = '', uuidCap = null } = {}, en = false) {
  const m = (es, e) => (en ? e : es);
  const errors = {}; const warnings = [];
  if (!f.requisition) errors.requisition = m('Selecciona la requisición entregada y aceptada.', 'Select the delivered and accepted requisition.');
  else if (readiness && !canInvoice(readiness) && !editing) errors.requisition = m(`La requisición aún no puede facturarse: no tiene ninguna entrega aceptada por el cliente (${readinessIssues(readiness).join('; ')}). Registra la recepción y el formato de entrega firmado y aceptado por el cliente en Recepción y Entrega.`, `The requisition cannot be invoiced yet: it has no delivery accepted by the client (${readinessIssues(readiness, true).join('; ')}). Record the receipt and the signed delivery form accepted by the client in Receiving and Delivery.`);
  else if (readiness && partialReception(readiness) && !editing) warnings.push(m(`Recepción parcial: ${readinessIssues(readiness).join('; ')}. La factura se guardará marcada como «recepción parcial» en su historial.`, `Partial receipt: ${readinessIssues(readiness, true).join('; ')}. The invoice will be recorded as "partial receipt" in its history.`));
  const number = clean(f.number);
  if (!number) errors.number = m('Indica el número de factura.', 'Enter the invoice number.');
  else if (!NUMBER.test(number)) errors.number = m('Número inválido (letras, números, espacio, punto, guion o diagonal; máximo 40).', 'Invalid number (letters, numbers, space, dot, dash or slash; max 40).');
  else if (invoices.some(v => clean(v.invoice_number).toLowerCase() === number.toLowerCase() && v.id !== editing?.id && v.state !== 'cancelled')) errors.number = m('Ya existe una factura vigente con ese número en esta requisición.', 'A current invoice with that number already exists for this requisition.');
  // «UUID / Folio fiscal» es de captura libre y sin límite: solo se revisa que un UUID real del CFDI no se repita (y, si la base aún no
  // tiene la migración FU1, lo que esa columna no puede guardar).
  const uuid = uuidPayload(f.uuid); const key = uuidKey(uuid);
  if (uuid && uuid !== clean(original?.uuid) && uuidProblem(uuid, en, uuidCap)) errors.uuid = uuidProblem(uuid, en, uuidCap);
  else if (key && invoices.some(v => uuidKey(v.fiscal_uuid) === key && v.id !== editing?.id)) errors.uuid = m('Ese UUID ya está registrado en otra factura.', 'That UUID is already recorded on another invoice.');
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
  const out = Object.keys(L).filter(k => (k === 'uuid' ? uuidPayload(f[k]) !== uuidPayload(original[k]) : clean(f[k]) !== clean(original[k]))).map(k => L[k]);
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
  const p = { invoice_number: clean(f.number), fiscal_uuid: uuidPayload(f.uuid), issue_date: clean(f.issue), due_date: clean(f.due), currency: f.currency, status: f.status,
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
