// Catálogos · aviso de guardado no habilitado (src/views/catalog/writeStatus.mjs). Lógica pura; node --test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeStatusNotice, writeConfigErrorText, loadWriteStatus, resetWriteStatusCache, WRITE_BLOCKING_CODES, WRITE_STATUS_URL, WRITE_TABLES } from '../../src/views/catalog/writeStatus.mjs';

const CLI = { es: 'clientes', en: 'clients' };

test('sin aviso cuando el guardado está habilitado o el estado es desconocido', () => {
  assert.equal(writeStatusNotice({ enabled: true, code: 'OK' }, CLI), null);
  assert.equal(writeStatusNotice(null, CLI), null);
  assert.equal(writeStatusNotice(undefined, CLI), null);
});

// Textos sin detalles técnicos (21 dic 2026, pedido del usuario): ni cuentas, overlays, secretos, permisos SQL ni rutas de docs/.
const TECH = /MariaDB|\bSQL\b|\bAPI\b|overlay|compose|\.yml|secreto|secret\b|supplyflow_\w+_local|cuenta de escritura|write account|provision|docs\/|INSERT|UPDATE/i;
const noTech = n => { for (const k of ['title', 'text', 'action']) assert.doesNotMatch(String(n[k] || ''), TECH, `${k}: ${n[k]}`); };

test('guardado no disponible en este equipo: explica qué se puede hacer y a quién acudir', () => {
  const n = writeStatusNotice({ enabled: false, code: 'CATALOG_WRITE_NOT_PROVISIONED', missing_grants: [], expected_grants: 33 }, CLI);
  assert.equal(n.title, 'El guardado de clientes no está disponible en este equipo');
  assert.equal(n.text, 'Puedes consultar la información, pero los cambios no se guardarán.');
  assert.equal(n.action, 'Para habilitarlo, contacta al administrador del sistema.');
  noTech(n);
});

test('cuenta rechazada: problema de configuración, sin detalles técnicos', () => {
  const n = writeStatusNotice({ enabled: false, code: 'CATALOG_WRITE_ACCOUNT_REJECTED' }, { es: 'proveedores', en: 'suppliers' });
  assert.equal(n.title, 'El guardado de proveedores no está disponible por un problema de configuración');
  assert.match(n.text, /Los cambios de proveedores no se guardarán/);
  assert.equal(n.action, 'Contacta al administrador del sistema.');
  noTech(n);
});

test('permisos incompletos: problema de configuración sin listar permisos ni tablas', () => {
  const n = writeStatusNotice({ enabled: false, code: 'CATALOG_WRITE_GRANTS_INCOMPLETE', expected_grants: 33, missing_grants: ['INSERT clients', 'UPDATE clients'] }, CLI);
  assert.equal(n.title, 'El guardado de clientes no está disponible por un problema de configuración');
  assert.equal(n.text, 'Algunos guardados de clientes fallarán.');
  assert.equal(n.action, 'Contacta al administrador del sistema.');
  noTech(n);
});

test('otro error: aviso neutro sin acción', () => {
  const n = writeStatusNotice({ enabled: false, code: 'CATALOG_WRITE_UNAVAILABLE' }, CLI);
  assert.equal(n.title, 'No se pudo comprobar el guardado de clientes');
  assert.match(n.text, /^No fue posible comprobar si el guardado está disponible\./);
  assert.equal(n.action, '');
  noTech(n);
});

test('inglés', () => {
  const n = writeStatusNotice({ enabled: false, code: 'CATALOG_WRITE_NOT_PROVISIONED' }, CLI, true);
  assert.equal(n.title, 'Saving clients is not available on this computer');
  assert.equal(n.action, 'Contact the system administrator to enable it.');
  noTech(n);
  for (const code of ['CATALOG_WRITE_ACCOUNT_REJECTED', 'CATALOG_WRITE_GRANTS_INCOMPLETE', 'CATALOG_WRITE_UNAVAILABLE']) noTech(writeStatusNotice({ enabled: false, code, missing_grants: ['INSERT clients'] }, CLI, true));
});

test('mensaje al guardar para los códigos de configuración; null para el resto', () => {
  assert.deepEqual(WRITE_BLOCKING_CODES, ['CATALOG_WRITE_NOT_PROVISIONED', 'CATALOG_WRITE_ACCOUNT_REJECTED', 'CATALOG_WRITE_GRANTS_INCOMPLETE']);
  assert.equal(writeConfigErrorText('CATALOG_WRITE_NOT_PROVISIONED', CLI), 'El guardado de clientes no está disponible en este equipo. No se guardó nada. Para habilitarlo, contacta al administrador del sistema.');
  assert.equal(writeConfigErrorText('CATALOG_WRITE_ACCOUNT_REJECTED', CLI), 'El guardado de clientes no está disponible por un problema de configuración. No se guardó nada. Contacta al administrador del sistema.');
  assert.equal(writeConfigErrorText('CATALOG_WRITE_GRANTS_INCOMPLETE', CLI), 'El guardado de clientes no está disponible por un problema de configuración. No se guardó nada. Contacta al administrador del sistema.');
  assert.equal(writeConfigErrorText('CATALOG_WRITE_NOT_PROVISIONED', CLI, true), 'Saving clients is not available on this computer. Nothing was saved. Contact the system administrator to enable it.');
  for (const c of ['CATALOG_WRITE_UNAVAILABLE', 'CLIENT_WRITE_UNAVAILABLE', 'CODE_TAKEN', undefined]) assert.equal(writeConfigErrorText(c, CLI), null);
});

test('loadWriteStatus: una consulta por minuto; 401/403 o red caída → sin aviso', async () => {
  resetWriteStatusCache();
  const calls = [];
  const ok = (url, opts) => { calls.push([url, opts]); return Promise.resolve({ ok: true, json: () => Promise.resolve({ enabled: true, code: 'OK' }) }); };
  assert.deepEqual(await loadWriteStatus(ok, 1000), { enabled: true, code: 'OK' });
  await loadWriteStatus(ok, 30000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], WRITE_STATUS_URL);
  assert.equal(calls[0][1].cache, 'no-store');
  await loadWriteStatus(ok, 62000);
  assert.equal(calls.length, 2);
  resetWriteStatusCache();
  assert.equal(await loadWriteStatus(() => Promise.resolve({ ok: false, status: 403 }), 1), null);
  resetWriteStatusCache();
  assert.equal(await loadWriteStatus(() => Promise.reject(new Error('red')), 1), null);
  resetWriteStatusCache();
});

test('permisos incompletos: cada pantalla solo avisa de los de sus propias tablas', () => {
  const st = { enabled: false, code: 'CATALOG_WRITE_GRANTS_INCOMPLETE', expected_grants: 35, missing_grants: ['SELECT organizations', 'UPDATE organizations'] };
  for (const k of ['clients', 'suppliers', 'supplies', 'categories']) assert.equal(writeStatusNotice(st, { es: k, en: k, tables: WRITE_TABLES[k] }), null, k);
  const n = writeStatusNotice(st, { es: 'los datos de la empresa', en: 'company data', tables: WRITE_TABLES.company });
  assert.equal(n.title, 'El guardado de los datos de la empresa no está disponible por un problema de configuración');
  noTech(n);
  // La guía técnica ya no se muestra (la consulta el administrador en docs/).
  noTech(writeStatusNotice(st, { es: 'x', en: 'x', tables: WRITE_TABLES.company, guide: 'docs/contratista/DATOS_EMPRESA.md' }));
  assert.doesNotMatch(writeConfigErrorText('CATALOG_WRITE_GRANTS_INCOMPLETE', { es: 'x', en: 'x', guide: 'docs/contratista/DATOS_EMPRESA.md' }), TECH);
  const mixed = { ...st, missing_grants: ['INSERT clients', 'UPDATE organizations'] };
  assert.equal(writeStatusNotice(mixed, { es: 'clientes', en: 'clients', tables: WRITE_TABLES.clients }).text, 'Algunos guardados de clientes fallarán.');
  assert.notEqual(writeStatusNotice({ enabled: false, code: 'CATALOG_WRITE_NOT_PROVISIONED' }, { es: 'clientes', en: 'clients', tables: WRITE_TABLES.clients }), null);
});
