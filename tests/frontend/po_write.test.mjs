// Órdenes de Compra · guardado de la «Solicitud de modificación de Orden de Compra» (cuenta powrite): lógica pura (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { poWriteNotice, requestPayload, requestSavedText, requestSaveError, PO_BLOCKING_CODES, RETRY_SAME_KEY, STALE_CODES, PO_GUIDE, PO_SIGN_GUIDE, newKey } from '../../src/views/purchaseOrders/poWrite.mjs';
import { emptyRequest } from '../../src/views/purchaseOrders/poMatrix.mjs';

test('aviso de write-status: nada cuando está habilitado o se desconoce', () => {
  assert.equal(poWriteNotice(null), null);
  assert.equal(poWriteNotice({ enabled: true, code: 'OK' }), null);
});

test('aviso de write-status: cuenta no aprovisionada, rechazada, permisos incompletos y desconocido', () => {
  const n = poWriteNotice({ enabled: false, code: 'PO_WRITE_NOT_PROVISIONED' });
  assert.equal(n.code, 'PO_WRITE_NOT_PROVISIONED');
  // Sin detalles técnicos (21 dic 2026): ni cuenta, overlay, secreto, permisos SQL ni ruta de la guía; solo a quién acudir.
  const tech = /MariaDB|\bAPI\b|overlay|compose\.|secreto|supplyflow_\w+_local|provision|INSERT|SELECT|docs\//;
  assert.match(n.title, /no está disponible en este equipo/); assert.match(n.text, /Puedes capturar y validar la solicitud, pero no se guardará/);
  assert.match(n.action, /contacta al administrador del sistema/);
  const r = poWriteNotice({ enabled: false, code: 'PO_WRITE_ACCOUNT_REJECTED' });
  assert.match(r.title, /problema de configuración/); assert.match(r.text, /No se guardará nada/);
  const g = poWriteNotice({ enabled: false, code: 'PO_WRITE_GRANTS_INCOMPLETE', expected_grants: 14, missing_grants: ['INSERT notifications', 'INSERT audit_events'] });
  assert.equal(g.code, 'PO_WRITE_GRANTS_INCOMPLETE'); assert.match(g.title, /problema de configuración/);
  for (const x of [n, r, g, poWriteNotice({ enabled: false }), poWriteNotice({ enabled: false, code: 'PO_WRITE_NOT_PROVISIONED' }, true)]) {
    assert.doesNotMatch(`${x.title} ${x.text} ${x.action}`, tech); assert.ok(!`${x.title} ${x.text} ${x.action}`.includes(PO_GUIDE));
  }
  assert.equal(poWriteNotice({ enabled: false, code: 'X' }).code, 'X');
  assert.equal(poWriteNotice({ enabled: false }).code, 'PO_WRITE_UNAVAILABLE');
  assert.match(poWriteNotice({ enabled: false, code: 'PO_WRITE_NOT_PROVISIONED' }, true).title, /not available/);
  const sn = poWriteNotice({ enabled: false, code: 'PO_WRITE_NOT_PROVISIONED' }, false, 'sign');
  assert.match(sn.title, /El registro de las firmas del Formato de OC no está disponible/); assert.match(sn.text, /validar la firma/); assert.ok(!sn.action.includes(PO_SIGN_GUIDE));
  assert.match(poWriteNotice({ enabled: false, code: 'PO_WRITE_GRANTS_INCOMPLETE', expected_grants: 19, missing_grants: ['INSERT files'] }, false, 'sign').action, /administrador del sistema/);
});

test('cuerpo del POST: solo las claves que acepta el servidor, textos recortados y referencia vacía = null', () => {
  const f = { ...emptyRequest('11111111-2222-3333-4444-555555555555'), type: 'price', reference: '  ', reason: '  Cambio de precio pactado  ' };
  assert.deepEqual(requestPayload(f), { type: 'price', urgency: 'normal', approver_id: '11111111-2222-3333-4444-555555555555', reference: null, impact: 'none', reason: 'Cambio de precio pactado' });
  assert.equal(requestPayload({ ...f, reference: ' Correo 12 ' }).reference, 'Correo 12');
  assert.deepEqual(Object.keys(requestPayload({ ...f, extra: 1 })).sort(), ['approver_id', 'impact', 'reason', 'reference', 'type', 'urgency']);
});

const OUT = { id: 'x', folio: 'MOD-2026-0007', status: 'pending', purchase_order_folio: 'OC-2026-0030', change_type: 'price', urgency: 'alta', impact: 'increase', approver: { id: 'a', name: 'Aime Vega Ibáñez', email: 'a@x' }, approver_can_sign_in: true, replayed: false };

test('mensaje de éxito: folio, OC, tipo, urgencia y quién decide; la OC no se modificó', () => {
  const t = requestSavedText(OUT);
  assert.equal(t, 'Solicitud MOD-2026-0007 registrada para OC-2026-0030 (Precio, urgencia Alta); la decide Aime Vega Ibáñez. La OC no se modificó: queda bloqueada hasta que se resuelva la solicitud.');
  assert.match(requestSavedText({ ...OUT, replayed: true }), /no se duplicó/);
  assert.match(requestSavedText({ ...OUT, approver_can_sign_in: false }), /aún no inicia sesión en SupplyFlow/);
  assert.match(requestSavedText(OUT, true), /^Request MOD-2026-0007 recorded for OC-2026-0030 \(Price, urgency High\)/);
});

test('errores: red, sesión, CSRF, rol y configuración', () => {
  const net = requestSaveError(0, {});
  assert.equal(net.retry, true); assert.match(net.text, /sin duplicarlo/);
  assert.match(requestSaveError(401, {}).text, /sesión expiró/);
  assert.match(requestSaveError(403, { error: { code: 'CSRF_INVALID' } }).text, /seguridad/);
  assert.match(requestSaveError(403, { error: { code: 'FORBIDDEN' } }).text, /Master Admin/);
  for (const code of PO_BLOCKING_CODES) {
    const e = requestSaveError(503, { error: { code, message: 'x' } });
    assert.equal(e.kind, 'warn'); assert.equal(e.code, code); assert.match(e.text, /No se registró nada/); assert.ok(!e.retry);
  }
});

test('errores: BUSY / IDEMPOTENCY_PENDING conservan la clave; IDEMPOTENCY_CONFLICT la descarta', () => {
  for (const code of RETRY_SAME_KEY) assert.equal(requestSaveError(409, { error: { code, message: 'ocupado' } }).retry, true);
  const c = requestSaveError(409, { error: { code: 'IDEMPOTENCY_CONFLICT', message: 'x' } });
  assert.ok(!c.retry); assert.match(c.text, /solicitud nueva/);
});

test('errores: conflictos de la OC recargan la matriz; 422 marca el campo del formulario', () => {
  for (const code of STALE_CODES) {
    const e = requestSaveError(code === 'PO_NOT_FOUND' ? 404 : 409, { error: { code, message: `m ${code}` } });
    assert.equal(e.stale, true); assert.equal(e.text, `m ${code}`);
  }
  const f = requestSaveError(422, { error: { code: 'SELF_APPROVAL', message: 'Quien solicita no puede autorizar su propia modificación.', field: 'approver' } });
  assert.equal(f.field, 'approver'); assert.ok(!f.stale);
  assert.equal(requestSaveError(422, { error: { code: 'INVALID_MODIFICATION_REQUEST', message: 'x', field: 'form' } }).field, null);
  assert.equal(requestSaveError(422, { error: { code: 'INVALID_MODIFICATION_REQUEST', message: 'x', field: 'reason' } }).field, 'reason');
});

test('errores: 5xx genérico permite reintentar con la misma clave', () => {
  const e = requestSaveError(503, { error: { code: 'PO_WRITE_UNAVAILABLE', message: 'No se pudo completar el guardado.' } });
  assert.equal(e.retry, true); assert.match(e.text, /No se pudo completar el guardado/);
});

test('Idempotency-Key: uuid v4 distinto en cada envío', () => {
  const a = newKey(); const b = newKey();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, b);
});
