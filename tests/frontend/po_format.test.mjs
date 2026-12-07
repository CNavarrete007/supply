// Órdenes de Compra · tarjeta 6 "Formato de Orden de Compra": documento HTML y firmas (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIGNATURE_SLOTS, poOptionLabel, registeredSignature, signatureStatus, signatureFileError, safeSignature, poFormatHtml, SIGNATURE_MAX, buyerSignBlock, buyerConsentText, buyerSignPayload, saveSignaturesPlan, buyerSavedText, buyerSignError } from '../../src/views/purchaseOrders/poFormat.mjs';
import { PO_FORMAT } from '../../src/views/purchaseOrders/poPdf.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
// Detalle sintético con la forma de GET /api/v1/purchase-orders/{id}.
const D = {
  item: { folio: 'OC-<5>', version_number: 1, order_date: '2026-08-05', currency: 'MXN', subtotal_amount: '10470', tax_amount: '1675.2', total_amount: '12145.2', tax_rate_pct: '16.000000',
    supplier_name: 'Grainger & Co', supplier_contact: null, requisitions: '19900001080', order_reference: '19900001080', internal_reference: 'TRS-0105', delivery_place: 'ESEASA',
    payment_method_label: 'PUE - Pago en una sola exhibición', payment_form_label: '03 - Transferencia', cfdi_use_label: 'G03 - Gastos en general', notes: null,
    buyer_name: 'Karla Barbosa', buyer_email: 'karla@qa.invalid', buyer_position: 'Administrative assistant', preparer_name: 'Katia Cespedez', preparer_position: null, authorizer_name: 'Monica Macias', authorizer_position: 'Administrative manager' },
  items: [{ line_number: 1, description: 'WRENCHES <b>10"</b>', quantity: '6', unit_label: 'Each', unit_price: '1745', line_subtotal: '10470' }],
  signatures: [{ role: 'authorizer', method: 'Firma autógrafa digitalizada', signed_at: '2026-08-06 10:00:00', signer: 'Monica', has_image: true }],
};

test('documento con el formato del diseño, valores escapados y totales', () => {
  const { html } = poFormatHtml(D, false);
  for (const x of ['ORDEN DE COMPRA', PO_FORMAT.code, `Fecha: ${PO_FORMAT.issued}`, PO_FORMAT.city, 'COMPRADOR:', 'karla@qa.invalid', 'Grainger &amp; Co', 'NÚMERO DE OC:', 'OC-&lt;5&gt;', 'REF. INTERNA:', 'TRS-0105',
    '1. WRENCHES &lt;b&gt;10&quot;&lt;/b&gt;', '6 Each', '$1,745.00', '$10,470.00', 'INFORMACIÓN ADICIONAL', 'PUE - Pago en una sola exhibición / 03 - Transferencia', PO_FORMAT.invoiceTo, PO_FORMAT.billTo,
    'IVA 16% $', '1,675.20', '12,145.20 MXN', 'COMPRÓ:', 'PREPARÓ:', 'AUTORIZÓ:', 'ADMINISTRATIVE MANAGER', '[ Firma ]', PO_FORMAT.address]) assert.ok(html.includes(x), x);
  assert.ok(!html.includes('<b>10'), 'sin HTML inyectado');
  assert.ok(!html.includes('<script'), 'sin scripts');
  assert.ok(!html.includes('no registradas en SupplyFlow'), 'sin firmas capturadas no hay nota');
});

test('firmas capturadas se insertan como imagen PNG y el documento lo indica; URL no segura se ignora', () => {
  const { html } = poFormatHtml(D, false, { signatures: { buyer: PNG, preparer: 'data:image/svg+xml;base64,PHN2Zz4=', authorizer: 'javascript:alert(1)' } });
  assert.equal(html.split('<img alt="Firma"').length - 1, 1, 'solo la firma PNG');
  assert.ok(html.includes(PNG)); assert.ok(!html.includes('svg+xml') && !html.includes('javascript:'));
  assert.ok(html.includes('Firmas manuscritas capturadas en este equipo; no registradas en SupplyFlow.'));
  assert.equal(safeSignature(PNG), PNG); assert.equal(safeSignature('data:image/png;base64,AA"><script>'), '');
});

test('inglés y sin partidas', () => {
  const { html } = poFormatHtml({ item: D.item, items: [] }, true);
  assert.ok(html.includes('PURCHASE ORDER') && html.includes('No line items recorded.') && html.includes('[ Signature ]') && html.includes('VAT 16% $'));
});

test('espacios de firma, estado y firma registrada en SupplyFlow', () => {
  assert.deepEqual(SIGNATURE_SLOTS.map(s => s[1]), ['Compró / Comprador', 'Preparó', 'Autorizó']);
  assert.equal(registeredSignature(D, 'authorizer').signer, 'Monica'); assert.equal(registeredSignature(D, 'buyer'), null);
  assert.equal(signatureStatus(true, null).text, 'Firma capturada (sin guardar)');
  assert.equal(signatureStatus(false, registeredSignature(D, 'authorizer')).text, 'Firma registrada en SupplyFlow · 2026-08-06');
  assert.equal(signatureStatus(false, null).text, 'Sin firma');
  assert.equal(signatureStatus(false, { signed_at: '2026-12-08 15:00:00', captured_by: 'Admin' }).text, 'Firma registrada en SupplyFlow · 2026-12-08 · capturó Admin');
});

test('imagen de firma: PNG/JPG, no vacía, máximo 2 MB', () => {
  assert.equal(signatureFileError({ type: 'image/png', size: 100 }), '');
  assert.equal(signatureFileError({ type: 'image/jpeg', size: 100 }), '');
  assert.match(signatureFileError({ type: 'image/svg+xml', size: 100 }), /PNG o JPG/);
  assert.match(signatureFileError({ type: 'image/png', size: 0 }), /vacía/);
  assert.match(signatureFileError({ type: 'image/png', size: SIGNATURE_MAX + 1 }), /2 MB/);
});

const B = { ...D, item: { ...D.item, id: '11111111-2222-4333-8444-555555555555', buyer_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', state_key: 'issued' }, versions: [{ version_number: 1 }] };

test('firma del comprador: motivos de bloqueo con las mismas reglas del servidor', () => {
  assert.equal(buyerSignBlock(B), '');
  assert.match(buyerSignBlock(null), /Selecciona una orden/);
  assert.match(buyerSignBlock({ ...B, item: { ...B.item, state_key: 'cancelled' } }), /cancelada o sustituida/);
  assert.match(buyerSignBlock({ ...B, versions: [{ version_number: 1 }, { version_number: 2 }] }), /revisión más reciente/);
  assert.match(buyerSignBlock({ ...B, item: { ...B.item, buyer_id: null } }), /no tiene comprador asignado/);
  const imported = { ...B, signatures: [{ role: 'buyer', signed_at: '2026-08-05 09:00:00', has_image: true, sf_image: false }] };
  assert.match(buyerSignBlock(imported), /ya tiene la firma «Compró \/ Comprador» \(2026-08-05\): se conserva y no se reemplaza/);
  assert.match(buyerSignBlock({ ...B, signatures: [{ role: 'Compró' }] }, true), /already has the buyer signature/);
});

test('firma del comprador: confirmación y cuerpo exacto del POST', () => {
  assert.equal(buyerConsentText(B.item), 'Confirmo que esta firma es de Karla Barbosa, comprador(a) de la OC OC-<5>, y que cuento con su autorización para registrarla a su nombre.');
  assert.match(buyerConsentText(B.item, true), /belongs to Karla Barbosa, buyer of PO OC-<5>/);
  assert.deepEqual(buyerSignPayload(B.item, PNG), { buyer_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', image: PNG, consent: true });
});

test('guardar firmas: solo la del comprador se registra; Preparó/Autorizó quedan en la sesión', () => {
  assert.match(saveSignaturesPlan(null, { buyer: PNG }).text, /Selecciona una orden/);
  const none = saveSignaturesPlan(B, {}); assert.equal(none.ok, false); assert.equal(none.field, 'image'); assert.match(none.text, /Captura la firma «Compró \/ Comprador»/);
  const others = saveSignaturesPlan(B, { authorizer: PNG, preparer: PNG }, true);
  assert.equal(others.ok, false); assert.equal(others.kind, 'locked'); assert.match(others.text, /No se guardó nada en OC-<5>: solo la firma «Compró \/ Comprador» se registra en MariaDB\. Preparó y Autorizó: firmas de autorización/);
  const noConsent = saveSignaturesPlan(B, { buyer: PNG }, false); assert.equal(noConsent.ok, false); assert.equal(noConsent.field, 'consent'); assert.match(noConsent.text, /Karla Barbosa/);
  const blocked = saveSignaturesPlan({ ...B, item: { ...B.item, buyer_id: '' } }, { buyer: PNG }, true); assert.equal(blocked.ok, false); assert.match(blocked.text, /no tiene comprador asignado/);
  const ok = saveSignaturesPlan(B, { buyer: PNG, authorizer: PNG }, true);
  assert.equal(ok.ok, true); assert.equal(ok.buyer, true); assert.match(ok.othersText, /Autorizó: firma de autorización; se incorpora solo a la vista previa/);
  assert.equal(saveSignaturesPlan(B, { buyer: 'data:image/svg+xml;base64,PHN2Zz4=' }, true).field, 'image');
});

test('firma del comprador: mensaje de éxito y repetición', () => {
  const out = { purchase_order_folio: 'OC-9', signer: { name: 'Karla' }, captured_by: 'Admin', signed_at: '2026-12-08T15:00:00Z', replayed: false };
  assert.equal(buyerSavedText(out), 'Firma «Compró / Comprador» de Karla registrada en OC-9 (2026-12-08), capturada por Admin a su nombre. La OC no se modificó y esta firma ya no se reemplaza.');
  assert.match(buyerSavedText({ ...out, replayed: true }), /no se duplicó/);
  assert.match(buyerSavedText(out, true), /Buyer signature of Karla recorded in OC-9/);
  assert.match(buyerSavedText(out, false, ' Autorizó: firma de autorización.'), /reemplaza\. Autorizó/);
});

test('firma del comprador: errores del servidor → mensaje, campo, reintento y recarga', () => {
  const e0 = buyerSignError(0, {}); assert.equal(e0.retry, true); assert.match(e0.text, /sin respuesta del servidor/);
  assert.match(buyerSignError(401, {}).text, /sesión expiró/);
  assert.match(buyerSignError(403, { error: { code: 'FORBIDDEN' } }).text, /Solo un Master Admin/);
  assert.match(buyerSignError(403, { error: { code: 'CSRF_INVALID' } }).text, /sesión de seguridad/);
  assert.equal(buyerSignError(413, { error: { code: 'PAYLOAD_TOO_LARGE' } }).field, 'image');
  const g = buyerSignError(503, { error: { code: 'PO_WRITE_GRANTS_INCOMPLETE', message: 'Faltan permisos.' } }); assert.equal(g.blocking, true); assert.match(g.text, /No se registró nada/);
  assert.equal(buyerSignError(409, { error: { code: 'BUSY', message: 'x' } }).retry, true);
  assert.equal(buyerSignError(409, { error: { code: 'IDEMPOTENCY_PENDING' } }).retry, true);
  assert.match(buyerSignError(409, { error: { code: 'IDEMPOTENCY_CONFLICT' } }).text, /otra firma/);
  for (const code of ['SIGNATURE_EXISTS', 'NOT_CURRENT_VERSION', 'PO_CLOSED', 'PO_NOT_FOUND', 'BUYER_CHANGED', 'BUYER_REQUIRED']) assert.equal(buyerSignError(409, { error: { code, message: 'm' } }).stale, true, code);
  const inactive = buyerSignError(409, { error: { code: 'BUYER_INACTIVE', message: 'El comprador X está inactivo', field: 'buyer' } });
  assert.equal(inactive.stale, undefined); assert.equal(inactive.field, 'buyer');
  assert.equal(buyerSignError(422, { error: { code: 'INVALID_SIGNATURE', message: 'm', field: 'consent' } }).field, 'consent');
  assert.equal(buyerSignError(422, { error: { code: 'INVALID_SIGNATURE', message: 'm', field: 'otro' } }).field, null);
  assert.equal(buyerSignError(503, { error: { code: 'PO_STORAGE_UNAVAILABLE', message: 'Sin almacenamiento.' } }).retry, true);
  assert.equal(buyerSignError(500, {}).retry, true);
});

test('formato: la firma del comprador registrada en SupplyFlow se imprime con su nota; una captura nueva la sustituye solo en la vista previa', () => {
  const reg = { buyer: { image: PNG, signed_at: '2026-12-08 15:00:00', captured_by: 'QA <Admin>', signer: 'Karla' } };
  const { html } = poFormatHtml(D, false, { registered: reg });
  assert.equal(html.split('<img alt="Firma"').length - 1, 1); assert.ok(html.includes(PNG));
  assert.ok(html.includes('Firma «Compró» de Karla registrada en SupplyFlow el 2026-12-08, capturada por QA &lt;Admin&gt; a su nombre.'));
  assert.ok(!html.includes('no registradas en SupplyFlow'), 'la registrada no se marca como no registrada');
  const OTHER = PNG.replace('ElFTkSuQmCC', 'ElFTkSuQmCD');
  const cap = poFormatHtml(D, false, { registered: reg, signatures: { buyer: OTHER } }).html;
  assert.ok(cap.includes(OTHER) && !cap.includes('registrada en SupplyFlow el') && cap.includes('no registradas en SupplyFlow'));
  assert.ok(!poFormatHtml(D, false, { registered: { buyer: { image: 'data:image/svg+xml;base64,PHN2Zz4=' } } }).html.includes('svg+xml'));
  assert.match(poFormatHtml(D, true, { registered: reg }).html, /&quot;Purchased by&quot; signature of Karla recorded in SupplyFlow on 2026-12-08/);
});

test('etiqueta del selector', () => {
  assert.equal(poOptionLabel({ folio: 'OC-2026-0005', version_number: 1, supplier_name: 'Grainger Inc.', total_amount: '12145.2' }), 'OC-2026-0005 · GRAINGER INC. · $12,145.20');
  assert.equal(poOptionLabel({ folio: 'OC-1', version_number: 2, supplier_name: 'X', total_amount: '1' }), 'OC-1 Rev. 1 · X · $1.00');
});
