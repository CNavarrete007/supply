// Factura · guardado en MariaDB: aviso de write-status, traducción de errores y clave de idempotencia (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceNotice, invoiceConfigErrorText, invoiceSaveError, keyKeeper, newKey, INVOICE_BLOCKING_CODES, INVOICE_GUIDE } from '../../src/views/invoices/writeStatus.mjs';
import { historyLabel } from '../../src/views/invoices/model.mjs';

test('aviso: nada cuando está habilitado o se desconoce; explica cada causa de bloqueo', () => {
  assert.equal(invoiceNotice(null), null);
  assert.equal(invoiceNotice({ enabled: true, code: 'OK', expected_grants: 43, missing_grants: [] }), null);
  for (const code of INVOICE_BLOCKING_CODES) {
    const n = invoiceNotice({ enabled: false, code, expected_grants: 43, missing_grants: ['SELECT invoices'] });
    assert.equal(n.code, code); assert.ok(n.title && n.text); assert.match(n.action, /administrador del sistema/, code);
    // Sin detalles técnicos (21 dic 2026): ni cuenta, overlay, secreto, permisos SQL, carpeta de la API ni ruta de la guía.
    assert.doesNotMatch(`${n.title} ${n.text} ${n.action}`, /MariaDB|\bAPI\b|overlay|compose\.|secreto|supplyflow_\w+_local|provision|volumen|writable|SELECT|docs\//, code);
    assert.ok(!`${n.title} ${n.text} ${n.action}`.includes(INVOICE_GUIDE), code);
  }
  assert.match(invoiceNotice({ enabled: false, code: 'INVOICE_WRITE_NOT_PROVISIONED' }).text, /Puedes consultar, capturar y validar, pero las facturas y sus archivos no se guardarán/);
  assert.match(invoiceNotice({ enabled: false, code: 'INVOICE_WRITE_GRANTS_INCOMPLETE', expected_grants: 43, missing_grants: ['a', 'b'] }).title, /problema de configuración/);
  assert.match(invoiceNotice({ enabled: false, code: 'FORBIDDEN' }).text, /Master Admin/);
  assert.match(invoiceNotice({ enabled: false, code: 'X' }).title, /No se pudo comprobar/);
  assert.match(invoiceNotice({ enabled: false, code: 'INVOICE_WRITE_NOT_PROVISIONED' }, true).title, /not available/);
  assert.doesNotMatch(invoiceNotice({ enabled: false, code: 'X' }).text, /MariaDB|\bAPI\b/);
});

test('errores de configuración al guardar: «No se guardó nada» + qué hacer', () => {
  assert.match(invoiceConfigErrorText('INVOICE_WRITE_ACCOUNT_REJECTED'), /No se guardó nada\. Contacta al administrador del sistema\./);
  assert.equal(invoiceConfigErrorText('DUPLICATE_NUMBER'), null);
  assert.equal(invoiceSaveError(503, { error: { code: 'INVOICE_WRITE_NOT_PROVISIONED' } }).kind, 'warn');
});

test('respuestas del servidor → mensaje, campo, reintento o recarga', () => {
  const net = invoiceSaveError(0, null);
  assert.equal(net.retry, true); assert.match(net.text, /misma operación sin duplicarla/);
  assert.match(invoiceSaveError(401, {}).text, /sesión expiró/);
  assert.match(invoiceSaveError(403, { error: { code: 'CSRF_INVALID' } }).text, /sesión de seguridad/);
  assert.match(invoiceSaveError(403, { error: { code: 'FORBIDDEN' } }).text, /Master Admin/);
  assert.equal(invoiceSaveError(413, { error: { message: 'grande' } }).field, 'file');
  const dup = invoiceSaveError(409, { error: { code: 'DUPLICATE_NUMBER', message: 'El número de factura A-1 ya está registrado en FAC-2026-0001.', field: 'number' } });
  assert.equal(dup.field, 'number'); assert.match(dup.text, /FAC-2026-0001/); assert.equal(dup.refresh, false);
  const stale = invoiceSaveError(412, { error: { code: 'STALE_VERSION', message: 'La factura FAC-2026-0001 cambió desde que la abriste.' } });
  assert.equal(stale.refresh, true); assert.match(stale.text, /cambió/);
  assert.equal(invoiceSaveError(428, {}).refresh, true);
  assert.equal(invoiceSaveError(409, { error: { code: 'INVOICE_PAID', message: 'pagada' } }).refresh, true);
  assert.equal(invoiceSaveError(422, { error: { code: 'INVALID_INVOICE', message: 'Campo no admitido', field: 'payload' } }).field, null, 'payload no es un campo de la pantalla');
  assert.equal(invoiceSaveError(422, { error: { code: 'UUID_XML_MISMATCH', message: 'x', field: 'uuid' } }).field, 'uuid');
  assert.equal(invoiceSaveError(409, { error: { code: 'BUSY' } }).retry, true);
  assert.equal(invoiceSaveError(503, { error: { code: 'INVOICES_UNAVAILABLE', message: 'caída' } }, false, 'cancel').retry, true);
  assert.match(invoiceSaveError(500, {}, false, 'delete').text, /la eliminación/);
});

test('clave de idempotencia: la misma operación la reutiliza (reintento tras corte); otra operación usa una nueva', () => {
  let n = 0; const k = keyKeeper(() => `k${++n}`);
  assert.equal(k.for('A'), 'k1'); assert.equal(k.for('A'), 'k1', 'reintento: misma clave');
  assert.equal(k.for('B'), 'k2', 'datos corregidos: clave nueva');
  k.done(); assert.equal(k.for('B'), 'k3', 'tras guardar: clave nueva aunque se repitan los datos');
  assert.match(newKey(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('historial: etiquetas de los movimientos', () => {
  assert.equal(historyLabel('invoice.recorded'), 'Registrada');
  assert.equal(historyLabel('invoice.cancelled', true), 'Cancelled');
  assert.equal(historyLabel('invoice.deleted'), 'Eliminada');
  assert.equal(historyLabel('otro'), 'otro'); assert.equal(historyLabel(null), '—');
});
