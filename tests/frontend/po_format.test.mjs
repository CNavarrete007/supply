// Órdenes de Compra · tarjeta 6 "Formato de Orden de Compra": documento HTML y firmas (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIGNATURE_SLOTS, poOptionLabel, registeredSignature, signatureStatus, signatureFileError, safeSignature, poFormatHtml, SIGNATURE_MAX, SIGN_ROLES, poAuthorized, signBlock, signConsentText, signPayload, saveSignaturesPlan, signSavedText, signError } from '../../src/views/purchaseOrders/poFormat.mjs';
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

const B = { ...D, item: { ...D.item, id: '11111111-2222-4333-8444-555555555555', buyer_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', preparer_id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  authorizer_id: 'cccccccc-dddd-4eee-8fff-000000000000', state_key: 'issued', approval_status: 'approved' }, versions: [{ version_number: 1 }], signatures: [] };

test('roles registrados: español, inglés e importados («buyer», «prepared», «approver»)', () => {
  const det = role => ({ signatures: [{ role }] });
  for (const [role, codes] of Object.entries({ buyer: ['buyer', 'Compró', 'comprador'], preparer: ['preparer', 'prepared', 'Preparó', 'Revisó'], authorizer: ['authorizer', 'approver', 'Autorizó', 'aprobó'] })) {
    for (const c of codes) assert.ok(registeredSignature(det(c), role), `${role} ← ${c}`);
  }
  assert.equal(registeredSignature(det('approver'), 'preparer'), null); assert.equal(registeredSignature(det('prepared'), 'authorizer'), null);
  assert.equal(registeredSignature(det('buyer'), 'authorizer'), null);
  assert.deepEqual(Object.keys(SIGN_ROLES), SIGNATURE_SLOTS.map(s => s[0]));
});

test('OC ya autorizada (misma regla del servidor)', () => {
  assert.equal(poAuthorized({ approval_status: 'approved' }), true);
  assert.equal(poAuthorized({ approval_status: 'authorized_legacy' }), true);
  assert.equal(poAuthorized({ approval_status: 'pending', authorized_at: '2026-08-06 10:00:00' }), true);
  assert.equal(poAuthorized({ approval_status: 'pending', state_key: 'issued' }), true);
  for (const x of [{ approval_status: 'draft', state_key: 'draft' }, { approval_status: 'pending_review', state_key: 'other' }, { approval_status: 'pending_authorization', state_key: 'other' }, null]) assert.equal(poAuthorized(x), false, JSON.stringify(x));
});

test('firmas: motivos de bloqueo con las mismas reglas del servidor', () => {
  for (const role of ['buyer', 'preparer', 'authorizer']) assert.equal(signBlock(B, role), '', role);
  assert.match(signBlock(null, 'buyer'), /Selecciona una orden/);
  assert.match(signBlock({ ...B, item: { ...B.item, state_key: 'cancelled' } }, 'preparer'), /cancelada o sustituida/);
  assert.match(signBlock({ ...B, versions: [{ version_number: 1 }, { version_number: 2 }] }, 'authorizer'), /revisión más reciente/);
  assert.match(signBlock({ ...B, item: { ...B.item, buyer_id: null } }, 'buyer'), /no tiene comprador asignado: no hay a nombre de quién registrar la firma «Compró \/ Comprador»/);
  assert.match(signBlock({ ...B, item: { ...B.item, preparer_id: '' } }, 'preparer'), /no tiene asignada a la persona que preparó: .*«Preparó»/);
  assert.match(signBlock({ ...B, item: { ...B.item, authorizer_id: null } }, 'authorizer'), /no tiene asignada a la persona que autoriza/);
  const draft = { ...B, item: { ...B.item, state_key: 'draft', approval_status: 'pending' } };
  assert.equal(signBlock(draft, 'preparer'), '', 'Preparó se acepta en una OC aún no autorizada');
  assert.match(signBlock(draft, 'authorizer'), /aún no está autorizada: «Autorizó» se registra solo como evidencia .*autorizar la OC sigue bloqueado/);
  assert.match(signBlock(draft, 'authorizer', true), /not authorized yet/);
  const same = { ...B, item: { ...B.item, authorizer_id: B.item.preparer_id } };
  assert.match(signBlock(same, 'authorizer'), /misma persona preparó y autoriza.*sin autoaprobación/); assert.equal(signBlock(same, 'preparer'), '');
  const imported = { ...B, signatures: [{ role: 'buyer', signed_at: '2026-08-05 09:00:00', has_image: true, sf_image: false }, { role: 'prepared' }, { role: 'approver', signed_at: '2026-08-06 10:00:00' }] };
  assert.match(signBlock(imported, 'buyer'), /ya tiene la firma «Compró \/ Comprador» \(2026-08-05\): se conserva y no se reemplaza/);
  assert.match(signBlock(imported, 'preparer'), /ya tiene la firma «Preparó»: se conserva/);
  assert.match(signBlock(imported, 'authorizer'), /ya tiene la firma «Autorizó» \(2026-08-06\)/);
  assert.match(signBlock({ ...B, signatures: [{ role: 'Compró' }] }, 'buyer', true), /already has the "Purchased by \/ Buyer" signature/);
  assert.match(signBlock(B, 'otro'), /no reconocida/);
});

test('firmas: confirmación y cuerpo exacto del POST por rol', () => {
  assert.equal(signConsentText(B.item, 'buyer'), 'Confirmo que esta firma es de Karla Barbosa, comprador(a) de la OC OC-<5>, y que cuento con su autorización para registrarla a su nombre.');
  assert.equal(signConsentText(B.item, 'preparer'), 'Confirmo que esta firma es de Katia Cespedez, quien preparó la OC OC-<5>, y que cuento con su autorización para registrarla a su nombre.');
  assert.match(signConsentText(B.item, 'authorizer'), /^Confirmo que esta firma es de Monica Macias, quien autorizó la OC OC-<5>, .* Es evidencia de la autorización ya otorgada; no cambia el estatus de la OC\.$/);
  assert.match(signConsentText(B.item, 'buyer', true), /belongs to Karla Barbosa, buyer of PO OC-<5>/);
  assert.match(signConsentText(B.item, 'authorizer', true), /who authorized PO OC-<5>.*does not change the PO status/);
  assert.deepEqual(signPayload(B.item, 'buyer', PNG), { buyer_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', image: PNG, consent: true });
  assert.deepEqual(signPayload(B.item, 'preparer', PNG), { preparer_id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', image: PNG, consent: true });
  assert.deepEqual(signPayload(B.item, 'authorizer', PNG), { authorizer_id: 'cccccccc-dddd-4eee-8fff-000000000000', image: PNG, consent: true });
});

test('guardar firmas: cada firma capturada que se puede registrar, con su confirmación; las demás quedan en la sesión', () => {
  assert.match(saveSignaturesPlan(null, { buyer: PNG }).text, /Selecciona una orden/);
  const none = saveSignaturesPlan(B, {}); assert.equal(none.ok, false); assert.equal(none.field, 'image'); assert.match(none.text, /Captura al menos una firma/);
  assert.equal(saveSignaturesPlan(B, { buyer: 'data:image/svg+xml;base64,PHN2Zz4=' }, { buyer: true }).field, 'image');
  const all = saveSignaturesPlan(B, { authorizer: PNG, buyer: PNG, preparer: PNG }, { buyer: true, preparer: true, authorizer: true });
  assert.equal(all.ok, true); assert.deepEqual(all.roles, ['buyer', 'preparer', 'authorizer'], 'en el orden del formato'); assert.equal(all.skippedText, '');
  const noConsent = saveSignaturesPlan(B, { buyer: PNG, preparer: PNG }, { buyer: true });
  assert.equal(noConsent.ok, false); assert.equal(noConsent.field, 'consent'); assert.equal(noConsent.role, 'preparer'); assert.match(noConsent.text, /confirmación de «Preparó»: la firma es de Katia Cespedez/);
  assert.equal(saveSignaturesPlan(B, { buyer: PNG }, true).field, 'consent', 'la confirmación es por firma, no un sí general');
  const draft = { ...B, item: { ...B.item, state_key: 'draft', approval_status: 'pending' } };
  const partial = saveSignaturesPlan(draft, { preparer: PNG, authorizer: PNG }, { preparer: true });
  assert.equal(partial.ok, true); assert.deepEqual(partial.roles, ['preparer']); assert.match(partial.skippedText, /aún no está autorizada.*Esa firma capturada se usa solo en la vista previa/);
  const blocked = saveSignaturesPlan(draft, { authorizer: PNG }, { authorizer: true });
  assert.equal(blocked.ok, false); assert.match(blocked.text, /^No se guardó nada en OC-<5>\. La OC OC-<5> aún no está autorizada/);
  const two = saveSignaturesPlan({ ...B, item: { ...B.item, buyer_id: '', preparer_id: '' } }, { buyer: PNG, preparer: PNG }, {});
  assert.equal(two.ok, false); assert.match(two.text, /Esas firmas capturadas se usan solo/);
});

test('firmas: mensaje de éxito (una o varias) y repetición', () => {
  const out = { role: 'buyer', purchase_order_folio: 'OC-9', signer: { name: 'Karla' }, captured_by: 'Admin', signed_at: '2026-12-08T15:00:00Z', replayed: false };
  assert.equal(signSavedText(out), 'Firma «Compró / Comprador» de Karla registrada en OC-9 (2026-12-08), capturada por Admin a su nombre. La OC no se modificó y esta firma ya no se reemplaza.');
  assert.match(signSavedText([{ ...out, replayed: true }]), /no se duplicó/);
  assert.match(signSavedText(out, true), /Signature "Purchased by \/ Buyer" of Karla recorded in OC-9/);
  const three = [out, { ...out, role: 'preparer', signer: { name: 'Katia' } }, { ...out, role: 'authorizer', signer: { name: 'Monica' } }];
  assert.equal(signSavedText(three), 'Firmas «Compró / Comprador» de Karla, «Preparó» de Katia y «Autorizó» de Monica registradas en OC-9 (2026-12-08), capturadas por Admin a su nombre. La OC no se modificó y estas firmas ya no se reemplazan.');
  assert.match(signSavedText(three.slice(1), false, ' X.'), /«Preparó» de Katia y «Autorizó» de Monica .*reemplazan\. X\.$/);
  assert.equal(signSavedText([], false, ' Solo bloqueo.'), 'Solo bloqueo.');
});

test('firmas: errores del servidor → mensaje, campo, reintento y recarga', () => {
  const e0 = signError(0, {}); assert.equal(e0.retry, true); assert.match(e0.text, /sin respuesta del servidor/);
  assert.match(signError(401, {}).text, /sesión expiró/);
  assert.match(signError(403, { error: { code: 'FORBIDDEN' } }).text, /Solo un Master Admin puede registrar las firmas/);
  assert.match(signError(403, { error: { code: 'CSRF_INVALID' } }).text, /sesión de seguridad/);
  assert.equal(signError(413, { error: { code: 'PAYLOAD_TOO_LARGE' } }).field, 'image');
  const g = signError(503, { error: { code: 'PO_WRITE_GRANTS_INCOMPLETE', message: 'Faltan permisos.' } }); assert.equal(g.blocking, true); assert.match(g.text, /No se registró nada/);
  assert.equal(signError(409, { error: { code: 'BUSY', message: 'x' } }).retry, true);
  assert.equal(signError(409, { error: { code: 'IDEMPOTENCY_PENDING' } }).retry, true);
  assert.match(signError(409, { error: { code: 'IDEMPOTENCY_CONFLICT' } }).text, /otra firma/);
  for (const code of ['SIGNATURE_EXISTS', 'NOT_CURRENT_VERSION', 'PO_CLOSED', 'PO_NOT_FOUND', 'PO_NOT_AUTHORIZED', 'SIGNER_NOT_INDEPENDENT', 'BUYER_CHANGED', 'BUYER_REQUIRED',
    'PREPARER_CHANGED', 'PREPARER_REQUIRED', 'AUTHORIZER_CHANGED', 'AUTHORIZER_REQUIRED']) assert.equal(signError(409, { error: { code, message: 'm' } }).stale, true, code);
  for (const [code, field] of [['BUYER_INACTIVE', 'buyer'], ['PREPARER_INACTIVE', 'preparer'], ['AUTHORIZER_INACTIVE', 'authorizer']]) {
    const x = signError(409, { error: { code, message: 'inactivo', field } }); assert.equal(x.stale, undefined, code); assert.equal(x.field, field, code);
  }
  assert.equal(signError(422, { error: { code: 'INVALID_SIGNATURE', message: 'm', field: 'consent' } }).field, 'consent');
  assert.equal(signError(422, { error: { code: 'INVALID_SIGNATURE', message: 'm', field: 'otro' } }).field, null);
  assert.equal(signError(503, { error: { code: 'PO_STORAGE_UNAVAILABLE', message: 'Sin almacenamiento.' } }).retry, true);
  assert.equal(signError(500, {}).retry, true);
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

test('formato: firmas «Preparó» y «Autorizó» registradas se imprimen con su nota', () => {
  const reg = { preparer: { image: PNG, signed_at: '2026-12-09 10:00:00', captured_by: 'Admin', signer: 'Katia' }, authorizer: { image: PNG, signed_at: '2026-12-09 11:00:00', captured_by: 'Admin' } };
  const { html } = poFormatHtml(D, false, { registered: reg });
  assert.equal(html.split('<img alt="Firma"').length - 1, 2);
  assert.ok(html.includes('Firma «Preparó» de Katia registrada en SupplyFlow el 2026-12-09, capturada por Admin a su nombre. Firma «Autorizó» de Monica Macias registrada en SupplyFlow el 2026-12-09, capturada por Admin a su nombre.'));
  const cap = poFormatHtml(D, false, { registered: reg, signatures: { authorizer: PNG.replace('ElFTkSuQmCC', 'ElFTkSuQmCD') } }).html;
  assert.ok(cap.includes('Firma «Preparó» de Katia') && !cap.includes('Firma «Autorizó»') && cap.includes('no registradas en SupplyFlow'));
  assert.match(poFormatHtml(D, true, { registered: reg }).html, /&quot;Authorized by&quot; signature of Monica Macias recorded in SupplyFlow on 2026-12-09/);
});

test('etiqueta del selector', () => {
  assert.equal(poOptionLabel({ folio: 'OC-2026-0005', version_number: 1, supplier_name: 'Grainger Inc.', total_amount: '12145.2' }), 'OC-2026-0005 · GRAINGER INC. · $12,145.20');
  assert.equal(poOptionLabel({ folio: 'OC-1', version_number: 2, supplier_name: 'X', total_amount: '1' }), 'OC-1 Rev. 1 · X · $1.00');
});
