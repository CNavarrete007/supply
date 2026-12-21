// Cotizaciones › control interno (validar comprador → revisar → autorizar; devolver) · lógica pura y marca de borrador.
// node --test tests/frontend/cq_approval.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { internalStep, stepStatement, stepResult, validReason } from '../../src/views/quotes/cqApproval.mjs';
import { docModel, quoteDocHtml, isUnauthorizedDraft, signatures } from '../../src/views/quotes/quoteDocument.mjs';

const row = (x = {}) => ({ id: 'q', folio: 'COT-2026-0031', revision: 0, total_amount: '9000', currency: 'MXN', supplyflow: true, document_status: 'draft', client_decision_status: 'not_recorded',
  internal_approval_status: 'not_requested', preparer_id: 'P', prepared_by: 'Comprador A', reviewer_assigned_id: 'R', reviewer_assigned: 'Revisora B', approver_assigned_id: 'A', approver_assigned: 'Director E', ...x });

test('cada paso se ofrece solo a la persona asignada', () => {
  assert.deepEqual(internalStep(row(), 'P').actions, ['validate-buyer']);
  assert.deepEqual(internalStep(row(), 'R').actions, []);
  assert.match(internalStep(row(), 'R').pending, /validación del comprador \(Comprador A\)/);
  const ur = row({ internal_approval_status: 'under_review' });
  assert.deepEqual(internalStep(ur, 'R').actions, ['review', 'return']);
  assert.deepEqual(internalStep(ur, 'P').actions, ['return']);
  assert.deepEqual(internalStep(ur, 'X').actions, [], 'alguien sin asignación no ve botones');
  const rv = row({ internal_approval_status: 'reviewed', reviewed_by: 'Revisora B' });
  assert.deepEqual(internalStep(rv, 'A').actions, ['authorize', 'return']);
  assert.deepEqual(internalStep(rv, 'R').actions, ['return']);
  assert.match(internalStep(rv, 'P').pending, /Pendiente: autorización de Director E/);
  const ap = internalStep(row({ internal_approval_status: 'approved', approved_by: 'Director E' }), 'A');
  assert.deepEqual([ap.stage, ap.actions], ['approved', []]); assert.match(ap.pending, /emitir el PDF oficial \(tarjeta 7\) y registrar el envío \(tarjeta 9\)/);
});

test('importadas, enviadas o sin asignar: sin control interno en SupplyFlow', () => {
  assert.equal(internalStep(row({ supplyflow: false }), 'P').stage, 'none');
  assert.equal(internalStep(row({ document_status: 'sent' }), 'P').stage, 'none');
  const na = internalStep(row({ reviewer_assigned_id: null }), 'P');
  assert.deepEqual(na.actions, []); assert.match(na.pending, /Asigna «Revisó» y «Autorizó»/);
});

test('constancia, motivo y respuestas del servidor', () => {
  assert.match(stepStatement('review', row(), 'Revisora B'), /Revisora B firma electrónicamente la revisión de COT-2026-0031 \(Rev\. 0\)/);
  assert.match(stepStatement('review', row(), 'Revisora B'), /por \$9,000\.00 MXN\./, 'importe con formato de moneda');
  assert.match(stepStatement('review', row(), 'Revisora B'), /La firma queda ligada al contenido exacto de la cotización\.$/);
  assert.doesNotMatch(stepStatement('review', row(), 'Revisora B') + stepStatement('review', row(), 'B', true), /SHA-256|huella|fingerprint/, 'sin detalles técnicos (21 dic 2026)');
  assert.match(stepStatement('return', row()), /vuelve a borrador/);
  assert.equal(validReason('ok'), false); assert.equal(validReason('  Ajustar margen  '), true);
  assert.match(stepResult(200, { folio: 'COT-1', status: 'En revisión interna', version: 3 }, 'validate-buyer').text, /Validar comprador: COT-1 queda «En revisión interna» \(versión 3\)/);
  assert.equal(stepResult(0, {}, 'review').retry, true);
  assert.equal(stepResult(412, {}, 'review').kind, 'warn');
  assert.equal(stepResult(409, { error: { code: 'NOT_ASSIGNED_SIGNER', message: 'Solo X puede' } }, 'review').text, 'Solo X puede');
  assert.equal(stepResult(503, { error: { code: 'QUOTE_WRITE_GRANTS_INCOMPLETE', message: 'Faltan permisos.' } }, 'review').kind, 'warn');
  assert.equal(stepResult(503, { error: { code: 'QUOTE_WRITE_GRANTS_INCOMPLETE', message: 'Faltan permisos.' } }, 'review').text, 'Faltan permisos.', 'sin la ruta de la guía');
  assert.match(stepResult(503, { error: { code: 'QUOTE_WRITE_NOT_PROVISIONED' } }, 'review').text, /Contacta al administrador del sistema/);
});

test('marca BORRADOR en el formato mientras no esté autorizada internamente', () => {
  assert.equal(isUnauthorizedDraft({ document_status: 'draft', internal_approval_status: 'not_requested' }), true);
  assert.equal(isUnauthorizedDraft({ document_status: 'draft', internal_approval_status: 'under_review' }), true);
  assert.equal(isUnauthorizedDraft({ document_status: 'draft', internal_approval_status: 'not_recorded' }), true, 'importada en Borrador');
  assert.equal(isUnauthorizedDraft({ document_status: 'draft', internal_approval_status: 'approved' }), false);
  assert.equal(isUnauthorizedDraft({ document_status: 'legacy_unresolved', internal_approval_status: 'approved_legacy' }), false);
  assert.equal(isUnauthorizedDraft({ document_status: 'sent', internal_approval_status: 'legacy_unresolved' }), false);
  const d = { item: { folio: 'COT-9', document_status: 'draft', internal_approval_status: 'reviewed', currency: 'MXN' }, items: [] };
  assert.match(quoteDocHtml(docModel(d), false).html, /BORRADOR · NO VÁLIDA PARA EL CLIENTE/);
  const ok = { item: { ...d.item, internal_approval_status: 'approved' }, items: [] };
  assert.doesNotMatch(quoteDocHtml(docModel(ok), false).html, /NO VÁLIDA PARA EL CLIENTE/);
  assert.doesNotMatch(quoteDocHtml(docModel(d), false, { preview: true }).html, /NO VÁLIDA PARA EL CLIENTE/, 'la vista previa de la tarjeta 6 conserva su propia marca');
});

test('firmas: el comprador firma al validar; revisión y autorización al registrarse', () => {
  const s0 = signatures({ prepared_by: 'A', reviewer_assigned: 'B', approver_assigned: 'E', document_status: 'draft', internal_approval_status: 'not_requested' });
  assert.deepEqual(s0.map(x => x.signed), [false, false, false]);
  const s1 = signatures({ prepared_by: 'A', reviewer_assigned: 'B', document_status: 'draft', internal_approval_status: 'under_review' });
  assert.deepEqual(s1.map(x => x.signed), [true, false, false]);
  const s2 = signatures({ prepared_by: 'A', reviewed_by: 'B', document_status: 'draft', internal_approval_status: 'reviewed' });
  assert.deepEqual(s2.map(x => x.signed), [true, true, false]);
  const s3 = signatures({ prepared_by: 'A', reviewed_by: 'B', approved_by: 'E', document_status: 'draft', internal_approval_status: 'approved' });
  assert.deepEqual(s3.map(x => [x.name, x.signed]), [['A', true], ['B', true], ['E', true]]);
  assert.equal(signatures({ prepared_by: 'A', document_status: 'legacy_unresolved', internal_approval_status: 'approved_legacy' })[0].signed, true, 'importadas autorizadas conservan su firma');
});
