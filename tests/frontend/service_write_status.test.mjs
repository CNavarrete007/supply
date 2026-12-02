// Servicios Operativos · aviso de la cuenta de escritura y traducción de las respuestas de los POST (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { serviceNotice, serviceConfigErrorText, serviceSaveError, SERVICE_BLOCKING_CODES, SERVICE_GUIDE, newKey } from '../../src/views/services/writeStatus.mjs';

test('aviso según GET /services/write-status', () => {
  assert.equal(serviceNotice(null), null, 'sin respuesta (401/403/red) no avisa');
  assert.equal(serviceNotice({ enabled: true, code: 'OK' }), null);
  assert.match(serviceNotice({ enabled: false, code: 'SERVICE_WRITE_NOT_PROVISIONED' }).text, /compose\.supply-servicewrite\.yml/);
  assert.match(serviceNotice({ enabled: false, code: 'SERVICE_WRITE_ACCOUNT_REJECTED' }).text, /supplyflow_servicewrite_local/);
  const g = serviceNotice({ enabled: false, code: 'SERVICE_WRITE_GRANTS_INCOMPLETE', expected_grants: 18, missing_grants: ['INSERT service_orders', 'SELECT clients'] });
  assert.match(g.text, /^Faltan 2 de 18 permisos \(INSERT service_orders, SELECT clients\)/);
  assert.ok(g.action.includes(SERVICE_GUIDE));
  assert.match(serviceNotice({ enabled: false, code: 'X' }).title, /No se pudo comprobar/);
  assert.deepEqual(SERVICE_BLOCKING_CODES, ['SERVICE_WRITE_NOT_PROVISIONED', 'SERVICE_WRITE_ACCOUNT_REJECTED', 'SERVICE_WRITE_GRANTS_INCOMPLETE']);
  assert.equal(serviceConfigErrorText('DUPLICATE_FOLIO'), null);
  assert.match(serviceConfigErrorText('SERVICE_WRITE_NOT_PROVISIONED'), /No se guardó nada\./);
});

test('respuesta de los POST → mensaje, campo y reintento con la misma clave', () => {
  assert.deepEqual([serviceSaveError(0, {}).retry, serviceSaveError(0, {}).kind], [true, 'error'], 'sin respuesta: reintentar con la MISMA clave');
  assert.match(serviceSaveError(401, {}).text, /sesión expiró/);
  assert.match(serviceSaveError(403, { error: { code: 'CSRF_INVALID' } }).text, /sesión de seguridad/);
  assert.match(serviceSaveError(403, { error: { code: 'FORBIDDEN' } }).text, /Master Admin/);
  assert.equal(serviceSaveError(503, { error: { code: 'SERVICE_WRITE_NOT_PROVISIONED' } }).kind, 'warn');
  const dup = serviceSaveError(409, { error: { code: 'DUPLICATE_FOLIO', message: 'El folio X ya existe…', field: 'folio' } });
  assert.deepEqual([dup.text, dup.field, dup.retry], ['El folio X ya existe…', 'folio', undefined]);
  assert.deepEqual([serviceSaveError(422, { error: { code: 'INVALID_SERVICE', message: 'M', field: 'quantity' } }).field, serviceSaveError(404, { error: { code: 'REQUISITION_NOT_FOUND', message: 'N', field: 'requisition' } }).field], ['quantity', 'requisition']);
  assert.equal(serviceSaveError(409, { error: { code: 'BUSY', message: 'ocupada' } }).retry, true);
  assert.equal(serviceSaveError(503, { error: { code: 'SERVICE_WRITE_UNAVAILABLE', message: 'x' } }).retry, true);
  assert.match(newKey(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
