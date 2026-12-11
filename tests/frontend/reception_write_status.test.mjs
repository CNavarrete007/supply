// Recepción y Entrega · aviso de habilitación del guardado y traducción de respuestas de los POST (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { receptionNotice, receptionConfigErrorText, receptionSaveError, fieldOf, newKey, RECEPTION_GUIDE } from '../../src/views/reception/writeStatus.mjs';

test('aviso: nada cuando está habilitado o se desconoce; explica cada código', () => {
  assert.equal(receptionNotice(null), null); assert.equal(receptionNotice({ enabled: true, code: 'OK' }), null);
  assert.match(receptionNotice({ enabled: false, code: 'RECEPTION_WRITE_NOT_PROVISIONED' }).text, /compose\.supply-receptionwrite\.yml/);
  assert.match(receptionNotice({ enabled: false, code: 'RECEPTION_WRITE_NOT_PROVISIONED' }).action, new RegExp(RECEPTION_GUIDE.replace(/\./g, '\\.')));
  assert.match(receptionNotice({ enabled: false, code: 'RECEPTION_WRITE_ACCOUNT_REJECTED' }).text, /supplyflow_receptionwrite_local/);
  assert.match(receptionNotice({ enabled: false, code: 'FORBIDDEN' }).text, /^Tu rol no permite consultar ni guardar en Recepción y Entrega: .*Roles y permisos/); assert.match(receptionNotice({ enabled: false, code: 'FORBIDDEN', message: 'Tu rol aún no tiene secciones configuradas: un Master Admin (Administrador) puede aplicar los 4 roles del diseño original o configurarlo en Usuarios y roles → Roles y permisos.' }).text, /aún no tiene secciones configuradas/); assert.equal(receptionNotice({ enabled: false, code: 'FORBIDDEN' }).action, '');
  assert.match(receptionNotice({ enabled: false, code: 'RECEPTION_WRITE_GRANTS_INCOMPLETE', expected_grants: 30, missing_grants: ['INSERT deliveries', 'INSERT files'] }).text, /Faltan 2 de 30 permisos/);
  assert.match(receptionNotice({ enabled: false, code: 'RECEPTION_STORAGE_UNAVAILABLE' }).title, /almacenamiento privado/);
  assert.match(receptionNotice({ enabled: false, code: 'X' }).title, /No se pudo comprobar/);
  assert.match(receptionConfigErrorText('RECEPTION_WRITE_NOT_PROVISIONED'), /No se guardó nada/); assert.equal(receptionConfigErrorText('INVALID_RECEIPT'), null);
});

test('errores del POST: red, sesión, CSRF, rol, tamaño, configuración, ocupado y validación por campo/partida', () => {
  assert.equal(receptionSaveError(0, {}).retry, true);
  assert.match(receptionSaveError(401, {}).text, /sesión expiró/);
  assert.match(receptionSaveError(403, { error: { code: 'CSRF_INVALID' } }).text, /sesión de seguridad/);
  assert.match(receptionSaveError(403, { error: { code: 'FORBIDDEN' } }).text, /^Tu rol no permite registrar recepciones/); assert.match(receptionSaveError(403, { error: { code: 'FORBIDDEN', message: 'Tu rol solo consulta esta sección: para guardar necesita «Puede editar registros» (Usuarios y roles → Roles y permisos).' } }).text, /solo consulta esta sección/);
  assert.match(receptionSaveError(403, { error: { code: 'FORBIDDEN' } }, false, 'delivery').text, /formatos de entrega/);
  assert.equal(receptionSaveError(413, { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Excede 12 MB' } }).field, 'photos');
  assert.equal(receptionSaveError(503, { error: { code: 'RECEPTION_WRITE_NOT_PROVISIONED' } }).kind, 'warn');
  assert.equal(receptionSaveError(409, { error: { code: 'BUSY', message: 'Ocupado' } }).retry, true);
  const e = receptionSaveError(409, { error: { code: 'LINE_EXCEEDS_OUTSTANDING', message: 'Partida 1: excede', field: 'line:1' } });
  assert.deepEqual([e.text, e.field, e.line, e.refresh], ['Partida 1: excede', 'lines', 1, true]);
  assert.deepEqual([receptionSaveError(422, { error: { code: 'INVALID_DELIVERY', message: 'x', field: 'receiver' } }).field, receptionSaveError(422, { error: { code: 'INVALID_DELIVERY', field: 'receiver' } }).refresh], ['receiver', false]);
  assert.equal(receptionSaveError(503, { error: { code: 'RECEPTION_WRITE_UNAVAILABLE' } }).retry, true);
  assert.deepEqual(fieldOf('line:12'), { field: 'lines', line: 12 }); assert.deepEqual(fieldOf('photos'), { field: 'photos', line: null });
  assert.match(newKey(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
