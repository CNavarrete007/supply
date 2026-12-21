// Cotizaciones › entrega al cliente (Fase 1): lógica pura (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deliveryStage, deliveryBlock, validateSend, emptySend, sendPayload, decisionPayload, clientResult, blobToBase64, blobSha256, sniffType, utcToLocalDate, FILE_MAX, SEND_CHANNELS } from '../../src/views/quotes/cqClient.mjs';

const sf = { supplyflow: true, is_current: true, folio: 'COT-1', document_status: 'draft', internal_approval_status: 'approved', client_decision_status: 'not_recorded' };

test('etapa de entrega: importada, sustituida, control interno, autorizada, emitida, enviada y decidida', () => {
  assert.equal(deliveryStage(null), 'none');
  assert.equal(deliveryStage({ ...sf, supplyflow: false }), 'imported');
  assert.equal(deliveryStage({ ...sf, is_current: false }), 'superseded');
  assert.equal(deliveryStage({ ...sf, document_status: 'superseded' }), 'superseded');
  assert.equal(deliveryStage({ ...sf, internal_approval_status: 'under_review' }), 'internal');
  assert.equal(deliveryStage(sf), 'authorized');
  assert.equal(deliveryStage({ ...sf, document_status: 'issued' }), 'issued');
  assert.equal(deliveryStage({ ...sf, document_status: 'sent', client_decision_status: 'pending' }), 'sent');
  for (const d of ['approved', 'change_requested', 'rejected']) assert.equal(deliveryStage({ ...sf, document_status: 'sent', client_decision_status: d }), 'decided');
});

test('bloqueos: qué procede en cada etapa y por qué', () => {
  assert.equal(deliveryBlock(sf, 'issue'), null);
  assert.match(deliveryBlock({ ...sf, supplyflow: false }, 'issue'), /se importó o es anterior a SupplyFlow/);
  assert.match(deliveryBlock({ ...sf, internal_approval_status: 'not_requested' }, 'issue'), /aún no está «Autorizada internamente»/);
  assert.match(deliveryBlock({ ...sf, document_status: 'issued' }, 'issue'), /ya tiene PDF oficial/);
  assert.match(deliveryBlock(sf, 'send'), /Primero emite el PDF oficial de COT-1 en la tarjeta 7/);
  assert.equal(deliveryBlock({ ...sf, document_status: 'issued' }, 'send'), null);
  assert.match(deliveryBlock({ ...sf, document_status: 'sent', client_decision_status: 'pending' }, 'send'), /ya está registrado/);
  assert.equal(deliveryBlock({ ...sf, document_status: 'sent', client_decision_status: 'pending' }, 'decide'), null);
  assert.match(deliveryBlock({ ...sf, document_status: 'issued' }, 'decide'), /Registra primero el envío/);
  assert.match(deliveryBlock({ ...sf, document_status: 'sent', client_decision_status: 'approved' }, 'decide'), /ya está registrada/);
  assert.match(deliveryBlock({ ...sf, is_current: false }, 'send'), /sustituida/);
  assert.match(deliveryBlock({ ...sf, supplyflow: false }, 'send', true), /was imported/);
});

test('formulario de envío: fecha (no futura, no antes de la emisión), hora, medio, destinatario y límites', () => {
  const f = emptySend('Compras del cliente', '2026-12-03');
  assert.deepEqual(f, { sent_date: '2026-12-03', sent_time: '', channel: 'email', recipient: 'Compras del cliente', recipient_contact: '', note: '' });
  assert.equal(validateSend(f, '2026-12-03', '2026-12-02').ok, true);
  assert.match(validateSend({ ...f, sent_date: '2026-12-04' }, '2026-12-03').errors.sent_date, /futura/);
  assert.match(validateSend({ ...f, sent_date: '2026-12-01' }, '2026-12-03', '2026-12-02').errors.sent_date, /anterior a la emisión del PDF oficial \(2026-12-02\)/);
  assert.match(validateSend({ ...f, sent_date: '2026-02-30' }, '2026-12-03').errors.sent_date, /inválida/);
  assert.match(validateSend({ ...f, sent_time: '24:00' }, '2026-12-03').errors.sent_time, /inválida/);
  assert.match(validateSend({ ...f, channel: 'fax' }, '2026-12-03').errors.channel, /medio/);
  assert.match(validateSend({ ...f, recipient: '  ' }, '2026-12-03').errors.recipient, /a quién/);
  assert.match(validateSend({ ...f, recipient: 'x'.repeat(121) }, '2026-12-03').errors.recipient, /120/);
  assert.match(validateSend({ ...f, recipient_contact: 'x'.repeat(255) }, '2026-12-03').errors.recipient_contact, /254/);
  assert.match(validateSend({ ...f, note: 'x'.repeat(1001) }, '2026-12-03').errors.note, /1000/);
  assert.deepEqual(SEND_CHANNELS.map(c => c[0]), ['email', 'messaging', 'in_person', 'other']); // = CustomerQuoteClientInput::SEND_CHANNELS
});

test('cuerpos exactos que espera el servidor', () => {
  assert.deepEqual(Object.keys(sendPayload(emptySend('A', '2026-12-03'))), ['sent_date', 'sent_time', 'channel', 'recipient', 'recipient_contact', 'note']);
  assert.deepEqual(sendPayload({ sent_date: '2026-12-03', sent_time: '', channel: 'email', recipient: '  Ana  ', recipient_contact: ' a@b.mx ', note: ' ok ' }),
    { sent_date: '2026-12-03', sent_time: '', channel: 'email', recipient: 'Ana', recipient_contact: 'a@b.mx', note: 'ok' });
  const d = decisionPayload({ decision: 'approved', date: '2026-12-03', time: '', channel: 'email', actor: ' Gerente ', note: '', file: {} }, null);
  assert.deepEqual(d, { decision: 'approved', date: '2026-12-03', time: '', channel: 'email', actor: 'Gerente', note: '', evidence: null });
});

test('archivos: base64, SHA-256 y tipo por contenido (no por la extensión)', async () => {
  const pdf = new Blob([Buffer.from('%PDF-1.4\n%%EOF\n')]);
  assert.equal(await blobToBase64(pdf), Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64'));
  assert.equal(await blobSha256(pdf), createHash('sha256').update('%PDF-1.4\n%%EOF\n').digest('hex'));
  assert.equal(await sniffType(pdf), 'application/pdf');
  assert.equal(await sniffType(new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])])), 'image/png');
  assert.equal(await sniffType(new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0])])), 'image/jpeg');
  assert.equal(await sniffType(new Blob([Buffer.from('GIF89a')])), '');
  const big = new Uint8Array(200000).map((_, i) => i % 251);
  assert.equal(await blobToBase64(new Blob([big])), Buffer.from(big).toString('base64'));
  assert.equal(FILE_MAX, 8 * 1024 * 1024);
});

test('fecha local de un instante UTC del servidor', () => {
  assert.match(utcToLocalDate('2026-12-03 18:00:00'), /^2026-12-0[34]$/);
  assert.equal(utcToLocalDate('basura'), '');
});

test('mensajes del resultado: éxito, reintento, sesión, versión, campo, etapa y permisos', () => {
  assert.match(clientResult(200, { folio: 'COT-1', pdf_sha256: 'ab'.repeat(32) }, 'issue').text, /PDF oficial de COT-1 quedó guardado correctamente en SupplyFlow\. La revisión ya no se edita/);
  assert.doesNotMatch(clientResult(200, { folio: 'COT-1', pdf_sha256: 'ab'.repeat(32) }, 'issue').text, /SHA-256|abababababab/, 'sin la huella (21 dic 2026)');
  assert.match(clientResult(200, { folio: 'COT-1', status: 'Enviada al cliente', sent_at: '2026-12-03 10:30' }, 'send').text, /COT-1 queda «Enviada al cliente» desde 2026-12-03 10:30/);
  assert.match(clientResult(200, { folio: 'COT-1', status: 'Aprobada', evidence: true, valid_until_exceeded: true }, 'decision').text, /«Aprobada» con evidencia \(fuera de vigencia\)/);
  const net = clientResult(0, {}, 'send'); assert.equal(net.retry, true); assert.match(net.text, /sin duplicarla/);
  assert.equal(clientResult(503, { error: { message: 'x' } }, 'send').retry, true);
  assert.match(clientResult(401, {}, 'send').text, /sesión expiró/);
  assert.match(clientResult(403, { error: { code: 'CSRF_INVALID' } }, 'send').text, /sesión de seguridad/);
  assert.match(clientResult(403, { error: { code: 'FORBIDDEN' } }, 'send').text, /Master Admin/);
  const st = clientResult(412, {}, 'decision'); assert.equal(st.reload, true); assert.match(st.text, /cambió desde que se abrió/);
  const fe = clientResult(422, { error: { field: 'sent_date' } }, 'send'); assert.equal(fe.field, 'sent_date'); assert.match(fe.text, /anterior a la emisión/);
  assert.match(clientResult(422, { error: { field: 'evidence' } }, 'decision').text, /PDF, PNG o JPG de hasta 8 MB/);
  const done = clientResult(409, { error: { code: 'ALREADY_SENT', message: 'Ya registrado.' } }, 'send'); assert.equal(done.reload, true); assert.equal(done.text, 'Ya registrado.');
  assert.match(clientResult(409, { error: { code: 'QUOTE_WRITE_GRANTS_INCOMPLETE', message: 'Faltan permisos.' } }, 'issue').text, /^Faltan permisos\.$/, 'sin la ruta de la guía (21 dic 2026)');
  assert.match(clientResult(503, { error: { code: 'QUOTE_WRITE_NOT_PROVISIONED' } }, 'issue').text, /Contacta al administrador del sistema; no se registró nada/);
  assert.equal(clientResult(409, { error: { code: 'IMPORTED_READ_ONLY', message: 'Importada.' } }, 'issue').text, 'Importada.');
  assert.match(clientResult(0, {}, 'issue', true).text, /without duplicating/);
});
