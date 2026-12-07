// Cotizaciones › auditoría de guardado (7 dic 2026): reintentos sin duplicar, borrador con su oferta, tipos de cambio y comentarios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rfqSaveError } from '../../src/views/quotes/rfq.mjs';
import { quoteSaveError } from '../../src/views/quotes/supplierQuote.mjs';
import { cqSaveError, cqFromDraft, linesFromComparison, validateCq, rate, emptyCq } from '../../src/views/quotes/customerQuoteBuilder.mjs';
import { stepResult } from '../../src/views/quotes/cqApproval.mjs';
import { clientResult } from '../../src/views/quotes/cqClient.mjs';
import { supplierQuoteHtml } from '../../src/views/quotes/supplierMatrix.mjs';
import { RETRY_SAME_KEY } from '../../src/views/quotes/model.mjs';

test('409 BUSY / IDEMPOTENCY_PENDING: se reintenta con la MISMA Idempotency-Key (sin duplicar) en todas las escrituras', () => {
  assert.deepEqual(RETRY_SAME_KEY, ['BUSY', 'IDEMPOTENCY_PENDING']);
  for (const code of RETRY_SAME_KEY) {
    const body = { error: { code, message: 'La operación está ocupada. Reintenta el mismo guardado.' } };
    for (const r of [rfqSaveError(409, body), quoteSaveError(409, body), cqSaveError(409, body), stepResult(409, body, 'review'), clientResult(409, body, 'send')]) {
      assert.equal(r.retry, true, `${code}: conserva la clave`);
      assert.equal(r.kind, 'warn');
      assert.match(r.text, /sin duplicarla/);
    }
  }
  // Otros 409 (regla de negocio) siguen sin reintento: la siguiente acción es otra operación.
  for (const r of [rfqSaveError(409, { error: { code: 'LINES_CHANGED', message: 'x' } }), quoteSaveError(409, { error: { code: 'RFQ_ALREADY_QUOTED', message: 'x' } }), cqSaveError(409, { error: { code: 'DRAFT_EXISTS', message: 'x' } })]) {
    assert.equal(r.retry, undefined);
  }
});

const cmp = [{ id: 'l1', line_number: 1, description: 'Válvula', quantity: '2', unit_label: 'pza', offers: [
  { quote_id: 'qa', quote_folio: 'CP-A', supplier_name: 'Proveedor A', currency: 'MXN', offered: true, unit_price: '100.000000' },
  { quote_id: 'qb', quote_folio: 'CP-B', supplier_name: 'Proveedor B', currency: 'MXN', offered: true, unit_price: '90.000000' }] }];
const draftWith = text => ({ item: { id: 'v1', version: 2, revision: 0, currency: 'MXN', quote_date: '2026-12-01', valid_until: '2026-12-31' },
  items: [{ line_id: 'l1', quantity: '2.000000', handling: '0.00', margin: '10.0000', cost_source_text: text, cost_amount: '100.000000', original_cost_amount: '100.000000', original_cost_currency: 'MXN' }] });

test('reabrir el borrador conserva la oferta con que se guardó aunque después llegue una más barata', () => {
  const out = cqFromDraft(draftWith('Mejor oferta (sin adjudicar) · Proveedor A (CP-A)'), linesFromComparison(cmp), {}, cmp);
  assert.deepEqual([out.lines[0].quote_id, out.lines[0].cost_unit, out.lines[0].supplier, out.lines[0].source], ['qa', '100', 'Proveedor A', 'offer']);
  assert.deepEqual(out.changed, [], 'el costo es el guardado: sin aviso');
  // Sin el comparativo crudo (compatibilidad) se comporta como antes: mejor oferta vigente.
  assert.equal(cqFromDraft(draftWith('Mejor oferta (sin adjudicar) · Proveedor A (CP-A)'), linesFromComparison(cmp)).lines[0].quote_id, 'qb');
});

test('si la oferta guardada ya no está o hay adjudicación, se usa el costo vigente y se avisa la diferencia', () => {
  const gone = cqFromDraft(draftWith('Mejor oferta (sin adjudicar) · Proveedor C (CP-C)'), linesFromComparison(cmp), {}, cmp);
  assert.equal(gone.lines[0].quote_id, 'qb');
  assert.deepEqual(gone.changed, [{ line_number: 1, before: '100 MXN', after: '90 MXN', source: 'Proveedor B' }]);
  const awarded = [{ ...cmp[0], award: { quote_id: 'qb', supplier_name: 'Proveedor B', quantity: '2', unit_price: '95', currency: 'MXN' } }];
  const aw = cqFromDraft(draftWith('Mejor oferta (sin adjudicar) · Proveedor A (CP-A)'), linesFromComparison(awarded), {}, awarded);
  assert.deepEqual([aw.lines[0].source, aw.lines[0].quote_id, aw.changed[0].after], ['award', 'qb', '95 MXN'], 'la adjudicación vigente manda (el servidor la exige)');
});

test('tipo de cambio con hasta 10 decimales (como el servidor y la columna DECIMAL(24,10))', () => {
  const f = { ...emptyCq('2026-12-07'), currency: 'MXN', usd_mxn: '17.1234567891' };
  assert.equal(rate('USD', f), 17.1234567891);
  const lines = [{ key: 'l1', qty: '1', cost_unit: '10', cost_currency: 'USD', margin: '10', handling: '0', source: 'offer', quote_id: 'q' }];
  assert.equal(validateCq({ ...f, buyer: 'b', requisition: 'r', preparer: 'p', reviewer: 'r2', approver: 'a' }, lines).errors.usd_mxn, undefined);
  assert.equal(rate('USD', { usd_mxn: '17.12345678912' }), null, 'más de 10 decimales sigue rechazándose');
});

test('el detalle de la cotización del proveedor muestra los comentarios registrados (escapados)', () => {
  const d = supplierQuoteHtml({ item: { folio: 'CP-1', currency: 'MXN', status: 'received', notes: 'Flete <incluido>' }, items: [] });
  assert.match(d.html, /Comentarios<\/td><td>Flete &lt;incluido&gt;<\/td>/);
  assert.match(supplierQuoteHtml({ item: { folio: 'CP-2' }, items: [] }).html, /Comentarios<\/td><td>—<\/td>/);
});
