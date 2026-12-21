// Recepción y Entrega · aviso de habilitación del guardado y traducción de respuestas de los POST (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { receptionNotice, receptionConfigErrorText, receptionSaveError, fieldOf, newKey, RECEPTION_GUIDE } from '../../src/views/reception/writeStatus.mjs';

test('aviso: nada cuando está habilitado o se desconoce; explica cada código', () => {
  assert.equal(receptionNotice(null), null); assert.equal(receptionNotice({ enabled: true, code: 'OK' }), null);
  // Sin detalles técnicos (21 dic 2026): ni cuenta, overlay, secreto, permisos SQL, carpeta de la API ni ruta de la guía.
  const tech = /MariaDB|\bAPI\b|overlay|compose\.|secreto|supplyflow_\w+_local|provision|volumen|writable|INSERT|docs\//;
  for (const code of ['RECEPTION_WRITE_NOT_PROVISIONED', 'RECEPTION_WRITE_ACCOUNT_REJECTED', 'RECEPTION_WRITE_GRANTS_INCOMPLETE', 'RECEPTION_STORAGE_UNAVAILABLE', 'X']) {
    for (const en of [false, true]) {
      const n = receptionNotice({ enabled: false, code, expected_grants: 30, missing_grants: ['INSERT deliveries'] }, en);
      assert.doesNotMatch(`${n.title} ${n.text} ${n.action}`, tech, code); assert.ok(!`${n.title} ${n.text} ${n.action}`.includes(RECEPTION_GUIDE), code);
    }
  }
  assert.match(receptionNotice({ enabled: false, code: 'RECEPTION_WRITE_NOT_PROVISIONED' }).text, /Puedes capturar y validar, pero las recepciones, los formatos de entrega y sus fotografías no se guardarán/);
  assert.match(receptionNotice({ enabled: false, code: 'RECEPTION_WRITE_NOT_PROVISIONED' }).action, /contacta al administrador del sistema/);
  assert.match(receptionNotice({ enabled: false, code: 'RECEPTION_WRITE_ACCOUNT_REJECTED' }).title, /problema de configuración/);
  assert.match(receptionNotice({ enabled: false, code: 'FORBIDDEN' }).text, /^Tu rol no permite consultar ni guardar en Recepción y Entrega: .*Roles y permisos/); assert.match(receptionNotice({ enabled: false, code: 'FORBIDDEN', message: 'Tu rol aún no tiene secciones configuradas: un Master Admin (Administrador) puede aplicar los 4 roles del diseño original o configurarlo en Usuarios y roles → Roles y permisos.' }).text, /aún no tiene secciones configuradas/); assert.equal(receptionNotice({ enabled: false, code: 'FORBIDDEN' }).action, '');
  assert.match(receptionNotice({ enabled: false, code: 'RECEPTION_WRITE_GRANTS_INCOMPLETE', expected_grants: 30, missing_grants: ['INSERT deliveries', 'INSERT files'] }).title, /problema de configuración/);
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
