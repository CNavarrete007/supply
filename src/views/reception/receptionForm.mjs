// Recepción y Entrega · tarjeta 1 "Registro de recepción" · lógica pura (sin red).
// Desde el 8 dic 2026 la recepción se guarda en MariaDB POR PARTIDA (POST /api/v1/reception/receipts, cuenta receptionwrite):
// por cada partida de la OC se captura lo recibido, lo rechazado y una nota de calidad. El avance (% recibido) se calcula sobre lo
// ACEPTADO (recibido − rechazado) de la serie de la OC; lo rechazado vuelve a quedar pendiente para su reposición. El servidor
// repite todas estas reglas (estas funciones solo adelantan el aviso en pantalla). La OC no cambia.

export const RECEPTION_TYPES = [['total', 'Total', 'Total'], ['partial', 'Parcial', 'Partial']];
export const QUALITY = [['conforme', 'Conforme', 'Compliant'], ['observaciones', 'Con observaciones', 'With observations'], ['no_conforme', 'No conforme', 'Non-compliant']];
export const DOCUMENTATION = [['completa', 'Completa', 'Complete'], ['incompleta', 'Incompleta', 'Incomplete'], ['no_recibida', 'No recibida', 'Not received']];
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const PHOTO_MAX = 8;
export const PHOTO_INPUT_MAX = 15 * 1024 * 1024;
export const PHOTO_EDGE = 1600;
/** Tamaño objetivo de cada fotografía ya comprimida (el servidor acepta hasta 1.5 MB c/u y 7 MB en total). */
export const PHOTO_TARGET = 850 * 1024;
export const PHOTO_SERVER_MAX = 1572864;

const clean = v => String(v ?? '').trim();
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const QTY = /^\d{1,12}(\.\d{1,6})?$/;
const validDate = v => ISO.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const label = (list, v, en) => { const x = list.find(r => r[0] === v); return x ? (en ? x[2] : x[1]) : clean(v); };
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
// Cantidades en millonésimas enteras (igual que el servidor): sin errores de redondeo binario.
const micros = v => { const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(clean(v)); return m ? Number(m[1]) * 1e6 + Number((m[2] || '').padEnd(6, '0')) : null; };
const toMicros = n => Math.round((Number(n) || 0) * 1e6);
/** Millonésimas → texto decimal canónico («12.5», «3»). */
export const decimalText = m => { const s = `${Math.floor(m / 1e6)}.${String(m % 1e6).padStart(6, '0')}`; return s.replace(/\.?0+$/, ''); };

export const emptyReception = (today = '') => ({ po: '', date: today, type: 'total', quality: 'conforme', docs: 'completa', evidence: '', notes: '', lines: {}, photos: [] });

/** Changing the type keeps the captured per-line quantities (Total ignores them and receives every outstanding balance). */
export const withType = (f, type) => ({ ...f, type });

/** Partidas de la OC para recibir: lo aceptado de la serie y lo pendiente (ordenado − aceptado); las canceladas no admiten recepción. */
export function receptionLines(order) {
  return (order?.items || []).map(i => {
    const active = !i.line_status || i.line_status === 'active';
    const q = active ? toMicros(i.quantity) : 0; const acc = Math.min(q, Math.max(0, toMicros(i.received) - toMicros(i.rejected)));
    return { line_number: i.line_number, description: i.description, unit_label: i.unit_label, active, ordered: q, accepted: acc, outstanding: q - acc,
      quantity: Number(i.quantity) || 0, received: Number(i.received) || 0, rejected: Number(i.rejected) || 0 };
  });
}

/** Outstanding quantity per line (ordered − accepted = ordered − (received − rejected)), never negative. */
export const outstanding = line => Math.max(0, (Number(line?.quantity) || 0) - Math.max(0, (Number(line?.received) || 0) - (Number(line?.rejected) || 0)));

/** Valores capturados por partida; en Total, cada partida recibe todo su pendiente sin rechazo. → { [line]: { received, rejected, note } } */
export function lineValues(f, order) {
  const out = {};
  for (const l of receptionLines(order)) {
    if (!l.active || l.outstanding <= 0) continue;
    const c = f.lines?.[l.line_number] || {};
    out[l.line_number] = f.type === 'total' ? { received: decimalText(l.outstanding), rejected: '', note: clean(c.note) } : { received: clean(c.received), rejected: clean(c.rejected), note: clean(c.note) };
  }
  return out;
}

/** Purchase order selector: "OC-QA-0003 Rev. 1 · Proveedor · 66.67 % recibido"; complete, unauthorized and legacy-% orders are disabled. */
export function orderOptions(items = [], en = false) {
  return items.map(o => {
    const rev = Math.max(0, (Number(o.version_number) || 1) - 1);
    const pct = o.received_percent === null || o.received_percent === undefined ? (en ? 'no receipt' : 'sin recepción') : `${Number(o.received_percent)} % ${en ? 'received' : 'recibido'}`;
    const done = o.reception === 'complete' || Number(o.received_percent) >= 100;
    const why = done ? (en ? ' — complete' : ' — completa') : o.authorized === false ? (en ? ' — not authorized' : ' — sin autorizar')
      : Number(o.header_receipts) > 0 ? (en ? ' — historical % receipt' : ' — recepción histórica por %') : '';
    return { id: o.id, label: `${o.folio}${rev ? ` Rev. ${rev}` : ''} · ${clean(o.supplier_name)} · ${pct}${why}`, disabled: !!why };
  }).sort((a, b) => Number(a.disabled) - Number(b.disabled) || a.label.localeCompare(b.label));
}

/** Image to attach: JPG, PNG or WebP up to 15 MB before compression. '' = valid. */
export function photoError(file, en = false) {
  const m = (es, e) => (en ? e : es);
  if (!PHOTO_TYPES.includes(clean(file?.type).toLowerCase())) return m(`${clean(file?.name) || 'Archivo'}: solo se aceptan imágenes JPG, PNG o WebP.`, `${clean(file?.name) || 'File'}: only JPG, PNG or WebP images are accepted.`);
  if (!file.size) return m(`${file.name}: el archivo está vacío.`, `${file.name}: the file is empty.`);
  if (file.size > PHOTO_INPUT_MAX) return m(`${file.name}: excede 15 MB.`, `${file.name}: exceeds 15 MB.`);
  return '';
}

/** Compressed size keeping the aspect ratio: the longest edge becomes at most 1600 px (never upscaled). */
export function fitSize(w, h, edge = PHOTO_EDGE) {
  const k = Math.min(1, edge / Math.max(w || 1, h || 1));
  return { w: Math.max(1, Math.round((w || 1) * k)), h: Math.max(1, Math.round((h || 1) * k)) };
}

/**
 * { ok, errors, lineErrors, warnings, first, percentAfter, complete }. ctx.order = GET /reception/orders/{id} ({ item, items, receipts }),
 * ctx.today. "Cantidad / % recibido" is the cumulative accepted percentage of the order after this receipt (computed, read-only).
 */
export function validateReception(f, { order = null, today = '' } = {}, en = false) {
  const m = (es, e) => (en ? e : es);
  const errors = {}; const lineErrors = {}; const warnings = [];
  const o = order?.item || null;
  const lines = receptionLines(order);
  const ordered = lines.reduce((n, l) => n + l.ordered, 0); const before = lines.reduce((n, l) => n + l.accepted, 0);
  if (!f.po) errors.po = m('Selecciona la orden de compra.', 'Select the purchase order.');
  else if (o && (o.reception === 'complete' || (order?.items && ordered > 0 && before >= ordered))) errors.po = m(`${o.folio} ya está recibida al 100 %: no admite otra recepción.`, `${o.folio} is already 100% received: it admits no further receipt.`);
  else if (o && o.authorized === false) errors.po = m(`${o.folio} no está autorizada: no se puede recibir material de una OC sin autorizar.`, `${o.folio} is not authorized: material cannot be received on an unauthorized PO.`);
  else if (o && Number(o.header_receipts) > 0) errors.po = m(`${o.folio} tiene recepciones históricas por porcentaje (sin partidas): una recepción por partida duplicaría lo ya recibido.`, `${o.folio} has historical percentage receipts (no line items): a per-line receipt would double count.`);
  if (!f.date) errors.date = m('Indica la fecha de recepción.', 'Enter the receipt date.');
  else if (!validDate(f.date)) errors.date = m('Fecha inválida.', 'Invalid date.');
  else if (today && f.date > today) errors.date = m('La fecha de recepción no puede ser futura.', 'The receipt date cannot be in the future.');
  if (!RECEPTION_TYPES.some(t => t[0] === f.type)) errors.type = m('Selecciona el tipo de recepción.', 'Select the receipt type.');
  if (!QUALITY.some(t => t[0] === f.quality)) errors.quality = m('Selecciona el resultado de la inspección.', 'Select the inspection result.');
  if (!DOCUMENTATION.some(t => t[0] === f.docs)) errors.docs = m('Selecciona la documentación recibida.', 'Select the documentation received.');

  let after = before; let anyRejected = false; let count = 0;
  const vals = lineValues(f, order);
  for (const l of lines) {
    const v = vals[l.line_number]; if (!v) continue;
    const rec = v.received === '' ? 0 : micros(v.received); const rej = v.rejected === '' ? 0 : micros(v.rejected);
    const unit = clean(l.unit_label);
    if (rec === null || rej === null) { lineErrors[l.line_number] = m('Cantidad inválida (hasta 6 decimales).', 'Invalid quantity (up to 6 decimals).'); continue; }
    if (v.note.length > 500) { lineErrors[l.line_number] = m('Nota de máximo 500 caracteres.', 'Note of up to 500 characters.'); continue; }
    if (rec === 0) { if (rej > 0 || v.note) lineErrors[l.line_number] = m('Captura la cantidad recibida.', 'Enter the received quantity.'); continue; }
    if (rej > rec) { lineErrors[l.line_number] = m('Lo rechazado no puede exceder lo recibido.', 'Rejected cannot exceed received.'); continue; }
    if (rec > l.outstanding) { lineErrors[l.line_number] = m(`Excede lo pendiente por recibir (${decimalText(l.outstanding)} ${unit}).`, `Exceeds the outstanding quantity (${decimalText(l.outstanding)} ${unit}).`); continue; }
    count += 1; after += rec - rej; anyRejected = anyRejected || rej > 0;
  }
  const complete = ordered > 0 && after >= ordered;
  if (f.po && order?.items && !errors.po) {
    if (!lines.some(l => l.active && l.outstanding > 0)) errors.lines = m('La OC no tiene partidas pendientes por recibir.', 'The PO has no outstanding lines.');
    else if (Object.keys(lineErrors).length) errors.lines = m('Revisa las cantidades marcadas en las partidas.', 'Check the quantities marked in the lines.');
    else if (!count) errors.lines = m('Captura lo recibido de al menos una partida.', 'Enter what was received for at least one line.');
    else if (f.quality === 'no_conforme' && !anyRejected) errors.lines = m('No conforme: indica la cantidad rechazada en las partidas afectadas.', 'Non-compliant: enter the rejected quantity on the affected lines.');
    if (!errors.lines && !errors.type) {
      if (f.type === 'partial' && complete) errors.type = m('Con esta recepción la OC queda recibida al 100 %: usa Total.', 'With this receipt the PO becomes 100% received: use Total.');
    }
  }
  if (anyRejected && f.quality === 'conforme') errors.quality = m('Hay piezas rechazadas: la inspección no puede ser «Conforme».', 'There are rejected units: the inspection cannot be "Compliant".');
  if (clean(f.evidence).length > 255) errors.evidence = m('Máximo 255 caracteres.', 'Maximum 255 characters.');
  if (clean(f.notes).length > 2000) errors.notes = m('Máximo 2000 caracteres.', 'Maximum 2000 characters.');
  else if (f.quality !== 'conforme' && clean(f.notes).length < 10) errors.notes = m('Describe las observaciones o la no conformidad (mínimo 10 caracteres).', 'Describe the observations or the non-compliance (minimum 10 characters).');
  if ((f.photos || []).length > PHOTO_MAX) errors.photos = m(`Máximo ${PHOTO_MAX} fotografías por recepción.`, `Maximum ${PHOTO_MAX} photos per receipt.`);
  else if ((f.photos || []).some(p => (Number(p.size) || 0) > PHOTO_SERVER_MAX)) errors.photos = m('Una fotografía comprimida excede 1.5 MB: quítala y vuelve a agregarla.', 'A compressed photo exceeds 1.5 MB: remove it and add it again.');
  if (f.docs !== 'completa') warnings.push(m(`Documentación ${label(DOCUMENTATION, f.docs, en).toLowerCase()}: la recepción quedará con pendiente documental.`, `Documentation ${label(DOCUMENTATION, f.docs, en).toLowerCase()}: the receipt will keep a documentation pending.`));
  if (anyRejected) warnings.push(m('Lo rechazado no cuenta como recibido: queda pendiente para su reposición y no se puede entregar al cliente.', 'Rejected units do not count as received: they stay outstanding for replacement and cannot be delivered to the client.'));
  if (f.type === 'partial' && count && !complete) warnings.push(m('Recepción parcial: quedará material pendiente por recibir en la OC.', 'Partial receipt: material will remain outstanding on the PO.'));
  if (!(f.photos || []).length) warnings.push(m('Sin evidencia fotográfica.', 'No photo evidence.'));
  if (!clean(f.evidence)) warnings.push(m('Sin número de remisión, factura o packing list.', 'No delivery note, invoice or packing list number.'));
  if (o?.commitment_date && f.date && validDate(f.date) && f.date > clean(o.commitment_date).slice(0, 10)) warnings.push(m(`Recepción ${days(clean(o.commitment_date).slice(0, 10), f.date)} día(s) después del compromiso de entrega (${clean(o.commitment_date).slice(0, 10)}).`, `Receipt ${days(clean(o.commitment_date).slice(0, 10), f.date)} day(s) after the delivery commitment (${clean(o.commitment_date).slice(0, 10)}).`));
  const keys = Object.keys(errors);
  const percentAfter = ordered > 0 ? Math.round((after / ordered) * 10000) / 100 : null;
  return { ok: !keys.length, errors, lineErrors, warnings, first: keys.length ? errors[keys[0]] : '', percentAfter, complete };
}

/** Cuerpo del POST /api/v1/reception/receipts (solo partidas con cantidad recibida; fotografías JPG comprimidas). */
export function receiptPayload(f, order) {
  const vals = lineValues(f, order);
  const lines = Object.entries(vals).filter(([, v]) => v.received !== '' && micros(v.received) > 0).map(([n, v]) => {
    const line = { line_number: Number(n), received: decimalText(micros(v.received)), rejected: v.rejected === '' ? '0' : decimalText(micros(v.rejected) ?? 0) };
    if (v.note) line.note = v.note;
    return line;
  }).sort((a, b) => a.line_number - b.line_number);
  return { purchase_order_id: f.po, receipt_date: f.date, type: f.type, quality: f.quality, documentation: f.docs, evidence: clean(f.evidence) || null, notes: clean(f.notes) || null,
    lines, photos: (f.photos || []).map(p => ({ name: p.name, image: p.data })) };
}

/** Mensaje tras guardar la recepción (respuesta 201/200 del servidor). */
export function receiptSavedText(r, en = false) {
  const n = (r?.lines || []).length; const ph = (r?.photos || []).length;
  const rej = (r?.lines || []).some(l => Number(l.rejected) > 0);
  const pct = `${Number(r?.received_percent ?? 0).toLocaleString('es-MX', { maximumFractionDigits: 2 })} %`;
  return en
    ? `Receipt ${r.folio} ${r.replayed ? 'was already saved' : 'saved'} successfully: ${r.purchase_order_folio}, ${n} line(s), PO received ${pct}${r.complete ? ' (complete)' : ''}${rej ? ', with rejected units pending replacement' : ''}, ${ph} photo(s). The PO itself does not change.`
    : `Recepción ${r.folio} ${r.replayed ? 'ya estaba guardada' : 'guardada'} correctamente: ${r.purchase_order_folio}, ${n} partida(s), OC recibida al ${pct}${r.complete ? ' (completa)' : ''}${rej ? ', con piezas rechazadas pendientes de reposición' : ''}, ${ph} fotografía(s). La OC no cambia.`;
}
