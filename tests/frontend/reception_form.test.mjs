// Recepción y Entrega · tarjeta 1 "Registro de recepción" por partida: lógica pura (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { RECEPTION_TYPES, QUALITY, DOCUMENTATION, PHOTO_MAX, PHOTO_TARGET, emptyReception, withType, orderOptions, photoError, fitSize, validateReception, receptionLines, lineValues,
  receiptPayload, receiptSavedText, outstanding, decimalText } from '../../src/views/reception/receptionForm.mjs';

const TODAY = '2026-11-19';
// Detalle sintético con la forma de GET /api/v1/reception/orders/{id}: 2 partidas (10 y 4) sin recepciones; una cancelada.
const ORDER = { item: { id: 'p3', folio: 'OC-QA-R001A', version_number: 1, commitment_date: '2026-11-05', supplier_name: 'Proveedor', received_percent: null, reception: 'pending', authorized: true, header_receipts: 0 },
  items: [{ line_number: 1, description: 'Tubería', unit_label: 'pza', quantity: 10, received: 0, rejected: 0, line_status: 'active' },
    { line_number: 2, description: 'Válvula', unit_label: 'pza', quantity: 4, received: 0, rejected: 0, line_status: 'active' },
    { line_number: 3, description: 'Cancelada', unit_label: 'pza', quantity: 5, received: 0, rejected: 0, line_status: 'cancelled' }], receipts: [] };
// Después de recibir 6 (1 rechazada) de la partida 1 y 4 de la partida 2: aceptado 9 de 14.
const AFTER = { ...ORDER, item: { ...ORDER.item, received_percent: 64.29, reception: 'partial' },
  items: [{ ...ORDER.items[0], received: 6, rejected: 1 }, { ...ORDER.items[1], received: 4, rejected: 0 }, ORDER.items[2]] };
const DONE = { ...ORDER, item: { ...ORDER.item, folio: 'OC-QA-0001', received_percent: 100, reception: 'complete' } };
const photo = n => ({ id: String(n), name: `f${n}.jpg`, size: 1000, data: 'data:image/jpeg;base64,AA' });
const good = (o = {}) => ({ ...emptyReception(TODAY), po: 'p3', evidence: 'REM-123', photos: [photo(1)], ...o });
const partial = (lines, o = {}) => good({ type: 'partial', lines, ...o });
const v = (f, order = ORDER) => validateReception(f, { order, today: TODAY });

test('valores del diseño: Total, Conforme, Completa y fecha de hoy; sin partidas capturadas', () => {
  const f = emptyReception(TODAY);
  assert.deepEqual([f.type, f.quality, f.docs, f.date, f.photos.length, Object.keys(f.lines).length], ['total', 'conforme', 'completa', TODAY, 0, 0]);
  assert.deepEqual(RECEPTION_TYPES.map(t => t[1]), ['Total', 'Parcial']);
  assert.deepEqual(QUALITY.map(t => t[1]), ['Conforme', 'Con observaciones', 'No conforme']);
  assert.deepEqual(DOCUMENTATION.map(t => t[1]), ['Completa', 'Incompleta', 'No recibida']);
  assert.equal(PHOTO_MAX, 8); assert.equal(PHOTO_TARGET, 870400);
  assert.equal(withType({ type: 'total', lines: { 1: { received: '3' } } }, 'partial').lines[1].received, '3');
});

test('partidas: pendiente = ordenado − (recibido − rechazado); las canceladas no admiten recepción', () => {
  const l = receptionLines(AFTER);
  assert.deepEqual(l.map(x => [x.line_number, decimalText(x.accepted), decimalText(x.outstanding), x.active]), [[1, '5', '5', true], [2, '4', '0', true], [3, '0', '0', false]]);
  assert.equal(outstanding(AFTER.items[0]), 5); assert.equal(outstanding({ quantity: 2, received: 3, rejected: 0 }), 0);
  assert.equal(decimalText(12500000), '12.5'); assert.equal(decimalText(3000000), '3'); assert.equal(decimalText(1), '0.000001');
});

test('Total: recibe todo lo pendiente de cada partida sin rechazo y completa la OC (100 %)', () => {
  const r = v(good());
  assert.equal(r.ok, true, r.first); assert.equal(r.percentAfter, 100); assert.equal(r.complete, true);
  assert.deepEqual(lineValues(good(), ORDER), { 1: { received: '10', rejected: '', note: '' }, 2: { received: '4', rejected: '', note: '' } });
  assert.match(r.warnings.join(' '), /14 día\(s\) después del compromiso/);
  assert.deepEqual(lineValues(good(), AFTER), { 1: { received: '5', rejected: '', note: '' } }); // solo lo pendiente
});

test('Parcial: % acumulado sobre lo aceptado; si completa la OC exige Total', () => {
  const r = v(partial({ 1: { received: '6', rejected: '1', note: 'Abollada' }, 2: { received: '4' } }, { quality: 'observaciones', notes: 'Una pieza llegó abollada.' }));
  assert.equal(r.ok, true, r.first); assert.equal(r.percentAfter, 64.29); assert.equal(r.complete, false);
  assert.match(r.warnings.join(' '), /rechazado no cuenta como recibido/); assert.match(r.warnings.join(' '), /quedará material pendiente/);
  assert.match(v(partial({ 1: { received: '10' }, 2: { received: '4' } })).errors.type, /usa Total/);
});

test('validación por partida: cantidad, rechazado ≤ recibido, pendiente y al menos una partida', () => {
  assert.match(v(partial({ 1: { received: '1.0000001' } })).lineErrors[1], /hasta 6 decimales/);
  assert.match(v(partial({ 1: { received: '2', rejected: '3' } }, { quality: 'observaciones', notes: 'Piezas dañadas en tránsito' })).lineErrors[1], /no puede exceder lo recibido/);
  assert.match(v(partial({ 1: { received: '11' } })).lineErrors[1], /Excede lo pendiente por recibir \(10 pza\)/);
  assert.match(v(partial({ 1: { received: '', rejected: '1' } })).lineErrors[1], /Captura la cantidad recibida/);
  assert.match(v(partial({ 1: { received: '0' } })).errors.lines, /al menos una partida/);
  assert.match(v(partial({ 1: { received: '11' } })).errors.lines, /Revisa las cantidades/);
  assert.equal(v(partial({ 1: { received: '6' } }, { lines: { 1: { received: '6' }, 3: { received: '1' } } })).ok, true); // la cancelada se ignora
});

test('calidad: rechazos no pueden ser Conforme; No conforme exige rechazo; observaciones ≥ 10', () => {
  assert.match(v(partial({ 1: { received: '2', rejected: '1' } })).errors.quality, /no puede ser «Conforme»/);
  assert.match(v(partial({ 1: { received: '2' } }, { quality: 'no_conforme', notes: 'Material fuera de especificación' })).errors.lines, /No conforme: indica la cantidad rechazada/);
  assert.match(v(partial({ 1: { received: '2' } }, { quality: 'observaciones', notes: 'corto' })).errors.notes, /mínimo 10/);
  assert.equal(v(partial({ 1: { received: '2', rejected: '2' } }, { quality: 'no_conforme', notes: 'Material fuera de especificación' })).ok, true);
});

test('OC: obligatoria, recibida al 100 %, sin autorizar o con recepción histórica por %', () => {
  const r = v({ ...emptyReception(''), type: 'partial' }, null);
  for (const k of ['po', 'date']) assert.ok(r.errors[k], k);
  assert.match(v(good({ po: 'p1' }), DONE).errors.po, /ya está recibida al 100 %/);
  assert.match(v(good(), { ...ORDER, item: { ...ORDER.item, authorized: false } }).errors.po, /no está autorizada/);
  assert.match(v(good(), { ...ORDER, item: { ...ORDER.item, header_receipts: 1 } }).errors.po, /recepciones históricas por porcentaje/);
  assert.match(v(good({ date: '2026-11-20' })).errors.date, /futura/); assert.match(v(good({ date: '2026-02-30' })).errors.date, /inválida/);
});

test('advertencias: documentación pendiente, sin fotografías ni remisión', () => {
  const w = v(good({ docs: 'incompleta', photos: [], evidence: '' })).warnings.join(' ');
  assert.match(w, /Documentación incompleta/); assert.match(w, /Sin evidencia fotográfica/); assert.match(w, /Sin número de remisión/);
});

test('fotografías: tipo, tamaño, máximo 8, 1.5 MB por foto comprimida y compresión proporcional', () => {
  assert.equal(photoError({ name: 'a.jpg', type: 'image/jpeg', size: 10 }), '');
  assert.match(photoError({ name: 'a.gif', type: 'image/gif', size: 10 }), /JPG, PNG o WebP/);
  assert.match(photoError({ name: 'a.png', type: 'image/png', size: 0 }), /vacío/);
  assert.match(photoError({ name: 'a.png', type: 'image/png', size: 16 * 1024 * 1024 }), /15 MB/);
  assert.match(v(good({ photos: Array.from({ length: 9 }, (_, i) => photo(i)) })).errors.photos, /Máximo 8/);
  assert.match(v(good({ photos: [{ ...photo(1), size: 1600000 }] })).errors.photos, /excede 1\.5 MB/);
  assert.deepEqual(fitSize(4000, 3000), { w: 1600, h: 1200 }); assert.deepEqual(fitSize(800, 600), { w: 800, h: 600 }); assert.deepEqual(fitSize(1000, 5000), { w: 320, h: 1600 });
});

test('selector de OC: completas, sin autorizar y con recepción histórica por % al final y deshabilitadas', () => {
  const o = orderOptions([{ id: 'a', folio: 'OC-1', version_number: 1, supplier_name: 'A', received_percent: 100, reception: 'complete', authorized: true },
    { id: 'b', folio: 'OC-3', version_number: 2, supplier_name: 'B', received_percent: 66.67, reception: 'partial', authorized: true, header_receipts: 0 },
    { id: 'c', folio: 'OC-5', version_number: 1, supplier_name: 'C', received_percent: null, reception: 'pending', authorized: true },
    { id: 'd', folio: 'OC-D', version_number: 1, supplier_name: 'D', received_percent: null, reception: 'pending', authorized: false },
    { id: 'e', folio: 'OC-E', version_number: 1, supplier_name: 'E', received_percent: 50, reception: 'partial', authorized: true, header_receipts: 1 }]);
  assert.deepEqual(o.map(x => [x.id, x.disabled]), [['b', false], ['c', false], ['a', true], ['d', true], ['e', true]]);
  assert.equal(o[0].label, 'OC-3 Rev. 1 · B · 66.67 % recibido'); assert.equal(o[1].label, 'OC-5 · C · sin recepción');
  assert.match(o[2].label, /completa$/); assert.match(o[3].label, /sin autorizar$/); assert.match(o[4].label, /recepción histórica por %$/);
});

test('cuerpo del POST: solo partidas con cantidad, decimales canónicos, nota opcional y fotografías JPG', () => {
  const f = partial({ 1: { received: '6.50', rejected: '1', note: ' Abollada ' }, 2: { received: '' } }, { quality: 'observaciones', notes: ' Una pieza abollada. ', evidence: '', photos: [photo(1)] });
  assert.deepEqual(receiptPayload(f, ORDER), { purchase_order_id: 'p3', receipt_date: TODAY, type: 'partial', quality: 'observaciones', documentation: 'completa', evidence: null,
    notes: 'Una pieza abollada.', lines: [{ line_number: 1, received: '6.5', rejected: '1', note: 'Abollada' }], photos: [{ name: 'f1.jpg', image: 'data:image/jpeg;base64,AA' }] });
  assert.deepEqual(receiptPayload(good(), ORDER).lines, [{ line_number: 1, received: '10', rejected: '0' }, { line_number: 2, received: '4', rejected: '0' }]);
});

test('mensaje de guardado (201 y reintento con la misma clave)', () => {
  const r = { folio: 'REC-2026-0005', purchase_order_folio: 'OC-QA-R001A', received_percent: 64.29, complete: false, replayed: false, lines: [{ rejected: '1' }, { rejected: '0' }], photos: [{}, {}] };
  assert.equal(receiptSavedText(r), 'Recepción REC-2026-0005 guardada correctamente: OC-QA-R001A, 2 partida(s), OC recibida al 64.29 %, con piezas rechazadas pendientes de reposición, 2 fotografía(s). La OC no cambia.');
  assert.match(receiptSavedText({ ...r, replayed: true, complete: true, received_percent: 100, lines: [{ rejected: '0' }] }), /ya estaba guardada correctamente: OC-QA-R001A, 1 partida\(s\), OC recibida al 100 % \(completa\)/);
  assert.match(receiptSavedText(r, true), /^Receipt REC-2026-0005 saved successfully/);
  assert.equal(validateReception(emptyReception(''), {}, true).errors.po, 'Select the purchase order.');
});
