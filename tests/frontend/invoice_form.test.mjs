// Factura · tarjeta 1 "Registro de factura": lógica pura (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CURRENCIES, STATUSES, FORM_STATUSES, FILE_MAX, ACK_LOCKED_FIELDS, emptyInvoice, fromInvoice, contextDefaults, computeTotal, validateInvoice, changedInvoiceFields, previewType, fileSize, invoicePayload, xmlUuid, normalizeUuid, uuidProblem, uuidKey, uuidPayload, UUID_EXAMPLE, invoiceEditState, operationPrint, readinessIssues, readinessLabel, canInvoice, partialReception } from '../../src/views/invoices/invoiceForm.mjs';

const TODAY = '2026-11-18';
const READY = { ready: true, received: true, accepted: true };
const NOT_READY = { ready: false, received: false, accepted: true };
// Facturas sintéticas con la forma del endpoint /invoices/requisitions/{id}/context.
const A1 = { id: 'i1', folio: 'FAC-QA-0001', invoice_number: 'A-0001', fiscal_uuid: '11111111-2222-4333-8444-555555555555', state: 'overdue', issue_date: '2026-10-01', due_date: '2026-10-31', currency: 'USD', issuer: 'Grupo Gerez QA', receiver: 'Cliente QA', subtotal_amount: '1000.00', tax_amount: '160.00', total_amount: '1160.00', payment_terms: 'Transferencia', notes: '' };
const A2 = { id: 'i2', folio: 'FAC-QA-0002', invoice_number: 'A-0002', fiscal_uuid: '', state: 'cancelled', issue_date: '2026-10-02', currency: 'USD', total_amount: '3480.00' };
const INVS = [A1, A2];
const file = (name, type, size = 2048) => ({ name, type, size });
const good = (o = {}) => ({ ...emptyInvoice(TODAY), requisition: 'r1', number: 'A-1058', uuid: 'abcdef01-2345-4678-9abc-def012345678', subtotal: '100', taxes: '16', total: '116.00', file: file('a.pdf', 'application/pdf'), ...o });
const v = (f, o = {}) => validateInvoice(f, { readiness: READY, invoices: INVS, today: TODAY, ...o });

test('nuevo registro: valores del diseño (hoy, MXN, Registrada)', () => {
  const f = emptyInvoice(TODAY);
  assert.equal(f.issue, TODAY); assert.equal(f.currency, 'MXN'); assert.equal(f.status, 'registered'); assert.equal(f.file, null);
  assert.deepEqual(CURRENCIES, ['MXN', 'USD', 'EUR']);
  assert.equal(STATUSES.find(s => s[0] === 'registered')[1], 'Registrada');
});

test('factura registrada → formulario de actualización (estatus desde el estado del servidor)', () => {
  const f = fromInvoice(A1, 'r1');
  assert.equal(f.number, 'A-0001'); assert.equal(f.uuid, A1.fiscal_uuid); assert.equal(f.status, 'pending_payment');
  assert.equal(f.subtotal, '1000.00'); assert.equal(f.total, '1160.00'); assert.equal(f.requisition, 'r1'); assert.equal(f.currency, 'USD');
  assert.equal(fromInvoice({ ...A1, state: 'paid' }).status, 'paid');
  assert.equal(fromInvoice(A2).status, 'cancelled');
});

test('contexto: receptor = cliente; emisor y moneda de la última factura vigente', () => {
  const d = contextDefaults({ requisition: { client_name: 'Cliente QA' }, invoices: [A1, { ...A2, issuer: 'Otro', currency: 'EUR' }] });
  assert.deepEqual(d, { receiver: 'Cliente QA', issuer: 'Grupo Gerez QA', currency: 'USD' });
  assert.deepEqual(contextDefaults({ requisition: { client_name: 'X' }, invoices: [] }), { receiver: 'X', issuer: '', currency: '' });
});

test('Calcular total: subtotal + impuestos a 2 decimales; null si falta subtotal o es inválido', () => {
  assert.equal(computeTotal({ subtotal: '1,000.10', taxes: '160.02' }), '1160.12');
  assert.equal(computeTotal({ subtotal: '100', taxes: '' }), '100.00');
  assert.equal(computeTotal({ subtotal: '', taxes: '16' }), null);
  assert.equal(computeTotal({ subtotal: '10.123', taxes: '1' }), null);
});

test('captura completa válida', () => {
  const r = v(good());
  assert.equal(r.ok, true, r.first); assert.deepEqual(r.warnings, []);
});

test('obligatorios: requisición, número, emisión, total y archivo', () => {
  const r = v({ ...emptyInvoice(''), requisition: '' });
  for (const k of ['requisition', 'number', 'issue', 'total', 'file']) assert.ok(r.errors[k], k);
  assert.equal(r.ok, false); assert.equal(r.first, r.errors.requisition);
});

test('la requisición necesita al menos una entrega aceptada (salvo actualización de una existente)', () => {
  assert.match(v(good(), { readiness: NOT_READY }).errors.requisition, /no puede facturarse/);
  assert.match(v(good(), { readiness: { ...NOT_READY, invoiceable: false } }).errors.requisition, /no tiene ninguna entrega aceptada por el cliente/);
  assert.equal(v(good({ file: null }), { readiness: NOT_READY, editing: A1 }).errors.requisition, undefined);
});

test('recepción parcial: con una entrega aceptada se puede facturar y se avisa (sin bloquear)', () => {
  const P = { ready: false, invoiceable: true, received: false, accepted: false, accepted_deliveries: ['ENT-2026-0004'], orders: [
    { folio: 'OC-2026-0031', received_percent: 100, receipts: 1, received: true, accepted: true, authorized: true },
    { folio: 'OC-2026-0032', received_percent: 0, receipts: 0, received: false, accepted: false, authorized: true }] };
  assert.equal(canInvoice(P), true); assert.equal(partialReception(P), true);
  const r = v(good(), { readiness: P });
  assert.equal(r.errors.requisition, undefined); assert.equal(r.ok, true);
  assert.ok(r.warnings.includes('Recepción parcial: OC-2026-0032: sin recepción, entrega sin aceptación del cliente. La factura se guardará marcada como «recepción parcial» en su historial.'), r.warnings);
  assert.ok(validateInvoice(good(), { readiness: P, invoices: INVS, today: TODAY }, true).warnings.some(w => w.startsWith('Partial receipt: OC-2026-0032: no receipt')));
  assert.equal(v(good({ file: null }), { readiness: P, editing: A1 }).warnings.some(w => w.startsWith('Recepción parcial')), false); // la edición no lo repite
  assert.equal(readinessLabel(P), 'facturable (recepción parcial)'); assert.equal(readinessLabel(P, true), 'invoiceable (partial receipt)');
  assert.equal(readinessLabel({ ...P, invoiced: true }), 'facturada');
  // lista para facturar: sin aviso; API anterior sin «invoiceable»: se usa «ready»
  assert.equal(partialReception(READY), false); assert.equal(v(good()).warnings.some(w => w.startsWith('Recepción parcial')), false);
  assert.equal(canInvoice({ ready: true }), true); assert.equal(canInvoice({ ready: false }), false); assert.equal(canInvoice(null), false);
});

test('motivo por OC cuando la requisición no puede facturarse (mismo texto que el 409 del servidor)', () => {
  const R = { ready: false, invoiceable: false, received: false, accepted: false, orders: [
    { folio: 'OC-2026-0031', received_percent: 0, receipts: 0, received: false, accepted: false, authorized: true },
    { folio: 'OC-2026-0032', received_percent: 100, receipts: 1, received: true, accepted: false, authorized: true },
    { folio: 'OC-2026-0033', received_percent: 40.5, receipts: 1, received: false, accepted: true, authorized: true },
    { folio: 'OC-2026-0034', received_percent: 0, receipts: 0, received: false, accepted: false, authorized: false },
    { folio: 'OC-2026-0035', received_percent: null, receipts: 2, received: false, accepted: true, authorized: true },
    { folio: 'OC-2026-0036', received_percent: 100, receipts: 1, received: true, accepted: true, authorized: true }] };
  assert.deepEqual(readinessIssues(R), ['OC-2026-0031: sin recepción, entrega sin aceptación del cliente', 'OC-2026-0032: entrega sin aceptación del cliente',
    'OC-2026-0033: recibida al 40.5 %', 'OC-2026-0034: sin autorizar y sin recepción, entrega sin aceptación del cliente', 'OC-2026-0035: recepción sin porcentaje registrado']);
  const e = v(good(), { readiness: R }).errors.requisition;
  assert.match(e, /^La requisición aún no puede facturarse: no tiene ninguna entrega aceptada por el cliente \(OC-2026-0031: sin recepción, entrega sin aceptación del cliente; OC-2026-0032: /);
  assert.match(e, /\)\. Registra la recepción y el formato de entrega firmado y aceptado por el cliente en Recepción y Entrega\.$/);
  assert.ok(!e.includes('OC-2026-0036'));
  assert.match(validateInvoice(good(), { readiness: R, invoices: INVS, today: TODAY }, true).errors.requisition, /cannot be invoiced yet: it has no delivery accepted by the client \(OC-2026-0031: no receipt, delivery not accepted by the client/);
  assert.deepEqual(readinessIssues({ ready: false, received: true, accepted: false }), ['entrega no aceptada']); // respuesta sin detalle por OC
  assert.deepEqual(readinessIssues({ ready: true, received: true, accepted: true, orders: [] }), []);
  assert.equal(readinessLabel({ ready: false, received: false, accepted: false }), 'recepción pendiente');
  assert.equal(readinessLabel({ ready: false, received: true, accepted: false }), 'aceptación del cliente pendiente');
  assert.equal(readinessLabel({ ready: true, received: true, accepted: true }), 'lista para facturar');
  assert.equal(readinessLabel({ ready: true, invoiced: true }), 'facturada');
});

test('número: formato y único entre facturas vigentes (las canceladas no bloquean)', () => {
  assert.match(v(good({ number: '#A' })).errors.number, /inválido/);
  assert.match(v(good({ number: 'a-0001' })).errors.number, /Ya existe/);
  assert.equal(v(good({ number: 'A-0002' })).errors.number, undefined);
  assert.equal(v(good({ number: 'A-0001' }), { editing: A1 }).errors.number, undefined);
});

test('UUID: captura libre, un UUID real no se repite; sin UUID solo advierte', () => {
  assert.equal(v(good({ uuid: '123' })).errors.uuid, undefined, 'texto libre aceptado');
  assert.match(v(good({ uuid: A1.fiscal_uuid.toUpperCase() })).errors.uuid, /ya está registrado/);
  assert.equal(v(good({ uuid: A1.fiscal_uuid }), { editing: A1 }).errors.uuid, undefined);
  const r = v(good({ uuid: '' }));
  assert.equal(r.ok, true); assert.match(r.warnings[0], /Sin UUID/);
  // un UUID histórico fuera de formato no impide actualizar otros campos
  assert.equal(v(good({ uuid: 'LEGACY-1' }), { editing: A1, original: { uuid: 'LEGACY-1' } }).errors.uuid, undefined);
});

test('fechas: emisión no futura y vencimiento no anterior', () => {
  assert.match(v(good({ issue: '2026-11-19' })).errors.issue, /futura/);
  assert.match(v(good({ issue: '2026-02-30' })).errors.issue, /inválida/);
  assert.match(v(good({ due: '2026-11-01', issue: '2026-11-10' })).errors.due, /anterior/);
  assert.equal(v(good({ due: '2026-12-10' })).errors.due, undefined);
});

test('importes: decimales, total > 0 y total = subtotal + impuestos', () => {
  assert.match(v(good({ subtotal: 'abc' })).errors.subtotal, /inválido/);
  assert.match(v(good({ total: '0' })).errors.total, /mayor a cero/);
  assert.match(v(good({ total: '120' })).errors.total, /116\.00/);
  assert.equal(v(good({ total: '116.01' })).errors.total, undefined);
  assert.equal(v(good({ subtotal: '', taxes: '', total: '500' })).ok, true);
});

test('archivo: PDF/XML/imagen, coherente con su extensión, no vacío y ≤ 8 MB (igual que el servidor)', () => {
  assert.equal(FILE_MAX, 8 * 1024 * 1024);
  assert.equal(v(good({ file: file('cfdi.xml', 'text/xml') })).ok, true);
  assert.equal(v(good({ file: file('scan.JPG', 'image/jpeg') })).ok, true);
  assert.match(v(good({ file: file('a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') })).errors.file, /PDF, XML o imagen/);
  assert.match(v(good({ file: file('x.pdf', 'text/html') })).errors.file, /PDF, XML o imagen/, 'HTML renombrado');
  assert.match(v(good({ file: file('a.pdf', 'application/pdf', 0) })).errors.file, /vacío/);
  assert.match(v(good({ file: file('a.pdf', 'application/pdf', FILE_MAX + 1) })).errors.file, /8 MB/);
  assert.equal(v(good({ file: file('a.pdf', 'application/pdf', FILE_MAX) })).ok, true, 'exactamente 8 MiB se acepta');
  assert.equal(v(good({ file: null }), { editing: A1 }).errors.file, undefined, 'la actualización conserva el archivo registrado');
});

test('vista previa: tipo seguro forzado (XML como texto; nunca HTML/SVG)', () => {
  assert.equal(previewType(file('a.pdf', 'application/pdf')), 'application/pdf');
  assert.equal(previewType(file('a.xml', 'application/xml')), 'text/plain');
  assert.equal(previewType(file('a.png', '')), 'image/png');
  assert.equal(previewType(file('a.svg', 'image/svg+xml')), null);
  assert.equal(previewType(file('a.pdf', 'text/html')), null);
  assert.equal(previewType(null), null);
});

test('advertencia: pagada antes del vencimiento', () => {
  assert.match(v(good({ status: 'paid', due: '2026-12-31' })).warnings.join(' '), /pagada antes/);
});

test('cambios de una actualización', () => {
  const o = fromInvoice(A1, 'r1');
  assert.deepEqual(changedInvoiceFields(o, o), []);
  assert.deepEqual(changedInvoiceFields({ ...o, notes: 'x', total: '1160.00 ' }, o), ['observaciones']);
  assert.deepEqual(changedInvoiceFields({ ...o, due: '2026-11-30', file: file('n.pdf', 'application/pdf') }, o), ['vencimiento', 'archivo']);
  assert.deepEqual(changedInvoiceFields({ ...o, status: 'paid' }, o, true), ['status']);
  assert.deepEqual(changedInvoiceFields(o, null), []);
});

test('inglés y tamaño de archivo', () => {
  assert.equal(validateInvoice(emptyInvoice(''), {}, true).errors.number, 'Enter the invoice number.');
  assert.equal(fileSize(500), '500 B'); assert.equal(fileSize(2048), '2.0 KB'); assert.equal(fileSize(3 * 1048576), '3.0 MB');
});

test('estatus: «Cancelada» solo con la acción Cancelar factura (motivo); el estatus del servidor manda en la edición', () => {
  assert.deepEqual(FORM_STATUSES.map(x => x[0]), ['registered', 'pending_payment', 'paid']);
  assert.equal(STATUSES.length, 4);
  assert.match(v(good({ status: 'cancelled' })).errors.status, /Cancelar factura/);
  assert.equal(v(good({ status: 'cancelled' }), { editing: { ...A2 } }).errors.status, undefined, 'una cancelada se muestra (solo consulta)');
  assert.equal(fromInvoice({ ...A1, status_code: 'registered', state: 'overdue' }).status, 'registered', 'status_code del servidor antes que el estado derivado');
  assert.equal(fromInvoice({ ...A1, status_code: 'paid' }).status, 'paid');
  assert.equal(fromInvoice({ ...A1, status_code: null, state: 'overdue' }).status, 'pending_payment', 'importada sin status_code: se deriva del estado');
});

test('cuerpo de la petición: POST con requisition_id, PUT sin él; importes sin separador de miles', () => {
  const f = good({ number: '  A-1058 ', subtotal: '1,000.50', taxes: '160.08', total: '1,160.58', terms: ' Transferencia ', notes: ' nota ', due: '' });
  const post = invoicePayload(f, true);
  assert.deepEqual(post, { requisition_id: 'r1', invoice_number: 'A-1058', fiscal_uuid: 'ABCDEF01-2345-4678-9ABC-DEF012345678', issue_date: TODAY, due_date: '', currency: 'MXN', status: 'registered',
    issuer: '', receiver: '', subtotal: '1000.50', taxes: '160.08', total: '1160.58', payment_terms: 'Transferencia', notes: 'nota' });
  const put = invoicePayload(f, false);
  assert.equal('requisition_id' in put, false); assert.equal(put.total, '1160.58');
  assert.equal('file' in post, false, 'el archivo viaja aparte (FormData en el registro, base64 en la edición)');
});

test('UUID del timbre del XML del CFDI (se llena solo si el campo está vacío)', () => {
  const xml = '<?xml version="1.0"?><cfdi:Comprobante xmlns:cfdi="x" xmlns:tfd="y"><cfdi:Complemento><tfd:TimbreFiscalDigital Version="1.1" UUID="ad6b0c4e-1f2a-4b3c-8d9e-0123456789ab" FechaTimbrado="2026-12-01T10:00:00"/></cfdi:Complemento></cfdi:Comprobante>';
  assert.equal(xmlUuid(xml), 'AD6B0C4E-1F2A-4B3C-8D9E-0123456789AB');
  assert.equal(xmlUuid("<TimbreFiscalDigital UUID='11111111-2222-4333-8444-555555555555'/>"), '11111111-2222-4333-8444-555555555555');
  assert.equal(xmlUuid('<cfdi:Comprobante Total="1"/>'), '', 'sin timbre');
  assert.equal(xmlUuid('<x UUID="11111111-2222-4333-8444-555555555555"/>'), '', 'solo el UUID del TimbreFiscalDigital');
  assert.equal(xmlUuid(null), '');
});

test('qué se puede editar: importadas y canceladas son de consulta; con acuses se bloquean los datos fiscales', () => {
  assert.deepEqual(invoiceEditState(null), { readOnly: false, reason: '', ackLocked: false });
  const imported = invoiceEditState({ folio: 'FAC-QA-0001', editable: false, state: 'pending' });
  assert.equal(imported.readOnly, true); assert.match(imported.reason, /importada/);
  const cancelled = invoiceEditState({ folio: 'FAC-2026-0001', editable: true, state: 'cancelled', status_code: 'cancelled' });
  assert.equal(cancelled.readOnly, true); assert.match(cancelled.reason, /cancelada/);
  assert.deepEqual(invoiceEditState({ folio: 'FAC-2026-0002', editable: true, state: 'pending', acknowledgments: 0 }), { readOnly: false, reason: '', ackLocked: false });
  assert.equal(invoiceEditState({ folio: 'FAC-2026-0003', editable: true, state: 'paid', acknowledgments: 2 }).ackLocked, true);
  assert.deepEqual(ACK_LOCKED_FIELDS, ['number', 'uuid', 'issue', 'currency', 'subtotal', 'taxes', 'total', 'file']);
});

test('huella de la operación (clave de idempotencia): mismos datos y archivo → misma huella', () => {
  const a = operationPrint('create', '', '', { total: '1' }, { name: 'a.pdf', size: 10, type: 'application/pdf', lastModified: 1 });
  assert.equal(a, operationPrint('create', '', '', { total: '1' }, { name: 'a.pdf', size: 10, type: 'application/pdf', lastModified: 1 }));
  assert.notEqual(a, operationPrint('create', '', '', { total: '2' }, { name: 'a.pdf', size: 10, type: 'application/pdf', lastModified: 1 }));
  assert.notEqual(a, operationPrint('create', '', '', { total: '1' }, { name: 'b.pdf', size: 10, type: 'application/pdf', lastModified: 1 }));
  assert.notEqual(operationPrint('update', 'i1', 1, {}, null), operationPrint('update', 'i1', 2, {}, null), 'otra versión → otra clave');
});

test('UUID / Folio fiscal: captura libre y sin límite; un UUID del CFDI pegado del PDF toma su formato', () => {
  const U = '6F9619FF-8B86-D011-B42D-00C04FC964FF';
  const PRE = { fu1: false, ascii: true, max_chars: 64, max_bytes: 64 }; const FU1 = { fu1: true, ascii: false, max_chars: null, max_bytes: 16777215 };
  assert.equal(UUID_EXAMPLE, U);
  for (const raw of [U, U.toLowerCase(), ` ${U}`, `${U} `, '6F9619FF-8B86-D011-\nB42D-00C04FC964FF', '6F9619FF-8B86-D011-\r\n B42D-00C04FC964FF',
    '6F9619FF8B86D011B42D00C04FC964FF', '6f9619ff8b86d011b42d00c04fc964ff', '6F9619FF–8B86—D011−B42D‐00C04FC964FF', '​6F9619FF-8B86-D011-B42D-00C04FC964FF ',
    `UUID: ${U}`, `Folio fiscal ${U}`, '6F9619FF8-B86D-011B-42D0-0C04FC964FF', '6F96 19FF 8B86 D011 B42D 00C0 4FC9 64FF']) {
    assert.equal(normalizeUuid(raw), U, JSON.stringify(raw)); assert.equal(uuidKey(raw), U, JSON.stringify(raw));
    assert.equal(uuidProblem(raw, false, PRE), null, JSON.stringify(raw)); assert.equal(uuidPayload(raw), U, JSON.stringify(raw));
  }
  // Texto libre: cualquier carácter y longitud; se conserva tal cual (acentos, ñ, símbolos, emojis, guiones tipográficos), sin recortarse.
  const LONG = 'Folio ñ €—✓ 😀 '.repeat(2000);
  for (const raw of ['6f9619ff-8b', '1234', 'A-1058', 'Pendiente de timbrar', '6F9619FF-8B86-DO11-B42D-00C04FC964FF', `A${U}`, 'folio  con  dos  espacios ',
    `${U} sustituye a la anterior`, `${U}.`, `Ref ${U}`, 'Recepción en trámite – año', 'Folio 100 € «ñ» 😀', 'X'.repeat(65), LONG]) {
    assert.equal(normalizeUuid(raw), raw, JSON.stringify(raw).slice(0, 60)); assert.equal(uuidKey(raw), null, JSON.stringify(raw).slice(0, 60));
    assert.equal(uuidProblem(raw), null, 'sin capacidad conocida no hay límite'); assert.equal(uuidProblem(raw, false, FU1), null, 'con FU1 no hay límite');
    assert.equal(uuidPayload(raw), raw.trim(), JSON.stringify(raw).slice(0, 60));
  }
  assert.equal(uuidPayload('a\tb\nc'), 'a b c', 'tabulador y salto de línea → espacio'); assert.equal(normalizeUuid(''), ''); assert.equal(normalizeUuid(null), '');
  // Se puede seguir escribiendo después de un UUID completo: el espacio y la nota no se pierden.
  let typed = ''; for (const ch of `${U.toLowerCase()} nota`) typed = normalizeUuid(typed + ch, false);
  assert.equal(typed, `${U.toLowerCase()} nota`); assert.equal(normalizeUuid(`${U.toLowerCase()} `, false), `${U.toLowerCase()} `, 'al teclear no se le da formato');
  assert.equal(normalizeUuid(`${U.toLowerCase()} `), U, 'al pegar o salir del campo, sí');
  // Antes de la migración FU1 (columna VARCHAR(64) ASCII), se avisa lo que esa columna no guarda y cómo quitar el límite.
  // Sin detalles técnicos (21 dic 2026): ni la migración ni la columna; indica acudir al administrador.
  assert.match(uuidProblem('X'.repeat(65), false, PRE), /más largo de lo que admite el sistema \(máximo 64 caracteres; tiene 65\)\. Contacta al administrador para ampliarlo\./); assert.match(uuidProblem('X'.repeat(65), true, PRE), /at most 64 characters.*administrator/);
  assert.match(uuidProblem('Folio en trámite', false, PRE), /revisa: «á».*administrador/); assert.equal(uuidProblem('X'.repeat(64), false, PRE), null);
  for (const t of [uuidProblem('X'.repeat(65), false, PRE), uuidProblem('X'.repeat(65), true, PRE), uuidProblem('Folio en trámite', false, PRE)]) assert.doesNotMatch(t, /FU1|migraci|docs\/|base de datos|database|columna/);
  // El formulario acepta todo y solo avisa duplicados de un UUID real (o, sin FU1, lo que la columna no guarda).
  const v = (f, o = {}) => validateInvoice(f, { readiness: READY, invoices: INVS, today: TODAY, ...o });
  for (const raw of [` ${U.toLowerCase()}\n`, '1234', 'DO11 con letra O', 'Recepción en trámite 😀', 'X'.repeat(70), LONG]) {
    assert.equal(v(good({ uuid: raw })).errors.uuid, undefined, raw.slice(0, 30)); assert.equal(v(good({ uuid: raw }), { uuidCap: FU1 }).errors.uuid, undefined, raw.slice(0, 30));
  }
  assert.match(v(good({ uuid: 'X'.repeat(70) }), { uuidCap: PRE }).errors.uuid, /máximo 64/);
  assert.equal(invoicePayload(good({ uuid: '6f9619ff8b86d011b42d00c04fc964ff' })).fiscal_uuid, U);
  assert.equal(invoicePayload(good({ uuid: '  Folio libre ñ 01 ' })).fiscal_uuid, 'Folio libre ñ 01');
  assert.equal(invoicePayload(good({ uuid: LONG })).fiscal_uuid, LONG.trim());
  assert.match(v(good({ uuid: ` ${A1.fiscal_uuid.toUpperCase()} ` })).errors.uuid, /ya está registrado/);
  assert.match(v(good({ uuid: A1.fiscal_uuid.replace(/-/g, '').toLowerCase() })).errors.uuid, /ya está registrado/);
  // Capturar el mismo UUID en minúsculas no cuenta como cambio en la edición.
  assert.deepEqual(changedInvoiceFields({ ...fromInvoice(A1), uuid: ` ${A1.fiscal_uuid.toLowerCase()} ` }, fromInvoice(A1)), []);
});
