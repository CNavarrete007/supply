// Gestión del Contratista · aviso de guardado no habilitado (src/views/contractorMgmt/writeStatus.mjs). Lógica pura; node --test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mgmtNotice, mgmtConfigErrorText, MGMT_BLOCKING_CODES, MGMT_GUIDE } from '../../src/views/contractorMgmt/writeStatus.mjs';

test('sin aviso cuando el guardado está habilitado o el estado es desconocido', () => {
  assert.equal(mgmtNotice({ enabled: true, code: 'OK' }), null);
  assert.equal(mgmtNotice(null), null);
});

// Sin detalles técnicos (21 dic 2026, pedido del usuario): ni cuenta, ni overlay, ni secreto, ni tablas, ni la ruta de la guía.
const TECH = /MariaDB|overlay|compose|\.yml|secreto|secret|supplyflow_|mgmtwrite|requisition_reviews|sourcing_plans|INSERT|UPDATE|docs\/|\bAPI\b|provision/i;

test('cuenta sin aprovisionar, rechazada o con permisos incompletos: qué hacer, sin detalles técnicos', () => {
  const n = mgmtNotice({ enabled: false, code: 'MGMT_WRITE_NOT_PROVISIONED' });
  assert.equal(n.title, 'El guardado de Gestión del Contratista no está habilitado en este equipo');
  assert.match(n.text, /^Puedes consultar la información y validar la captura, pero la validación y la estrategia no se guardarán\.$/);
  assert.equal(n.action, 'Para habilitarlo, contacta al administrador del sistema.');
  assert.ok(!n.action.includes(MGMT_GUIDE));
  const r = mgmtNotice({ enabled: false, code: 'MGMT_WRITE_ACCOUNT_REJECTED' });
  assert.equal(r.title, 'El guardado de Gestión del Contratista no está disponible por un problema de configuración');
  assert.equal(r.action, 'Contacta al administrador del sistema.');
  const g = mgmtNotice({ enabled: false, code: 'MGMT_WRITE_GRANTS_INCOMPLETE', expected_grants: 33, missing_grants: ['INSERT sourcing_plans', 'UPDATE(notes) requisition_reviews'] });
  assert.equal(g.title, r.title);
  assert.match(g.text, /^Algunos guardados de la validación y la estrategia pueden fallar\.$/);
  const u = mgmtNotice({ enabled: false, code: 'MGMT_WRITE_UNAVAILABLE' });
  assert.equal(u.action, '');
  assert.match(u.text, /^No fue posible comprobar si el guardado está disponible\. Si al guardar aparece un error, intenta de nuevo más tarde\.$/);
  for (const code of ['MGMT_WRITE_NOT_PROVISIONED', 'MGMT_WRITE_ACCOUNT_REJECTED', 'MGMT_WRITE_GRANTS_INCOMPLETE', 'MGMT_WRITE_UNAVAILABLE']) {
    for (const en of [false, true]) {
      const x = mgmtNotice({ enabled: false, code, expected_grants: 33, missing_grants: ['INSERT sourcing_plans', 'UPDATE(notes) requisition_reviews'] }, en);
      assert.doesNotMatch(`${x.title} ${x.text} ${x.action}`, TECH, `${code} ${en ? 'en' : 'es'}`);
    }
  }
});

test('mensaje al guardar solo para códigos de configuración', () => {
  assert.deepEqual(MGMT_BLOCKING_CODES, ['MGMT_WRITE_NOT_PROVISIONED', 'MGMT_WRITE_ACCOUNT_REJECTED', 'MGMT_WRITE_GRANTS_INCOMPLETE']);
  assert.equal(mgmtConfigErrorText('MGMT_WRITE_NOT_PROVISIONED'), 'El guardado de Gestión del Contratista no está habilitado en este equipo. No se guardó nada. Para habilitarlo, contacta al administrador del sistema.');
  for (const c of MGMT_BLOCKING_CODES) assert.doesNotMatch(mgmtConfigErrorText(c), TECH);
  for (const c of ['MGMT_WRITE_UNAVAILABLE', 'INVALID_VALIDATION', undefined]) assert.equal(mgmtConfigErrorText(c), null);
});
