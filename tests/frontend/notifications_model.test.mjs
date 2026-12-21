// Campana de notificaciones: presentación de GET /api/v1/notifications (node --test; datos sintéticos).
import test from 'node:test';
import assert from 'node:assert/strict';
import { entityModule, entityLabel, whenText, badgeCount, badgeText, noticeKind, isNavigationNotice, isSessionNotice, noticeTone, applyRead,
  isActionNotice, originText, noticeOrigin, coveredByAction, ACTION_DEDUPE_MS, dayLabel, groupByDay, timeText, actionArea, actionKind, actionKindLabel,
  actionKindClass } from '../../src/views/notifications/model.mjs';

test('documento ligado → módulo de la barra lateral', () => {
  assert.equal(entityModule({ kind: 'purchase_order' }), 'purchase_orders');
  assert.equal(entityModule({ kind: 'customer_quote_version' }), 'quotes');
  assert.equal(entityModule({ kind: 'requisition' }), 'requisition');
  assert.equal(entityModule({ kind: 'service_order' }), 'operational_services');
  assert.equal(entityModule({ kind: 'goods_receipt' }), 'reception');
  assert.equal(entityModule({ kind: 'project' }), null);
  assert.equal(entityModule(null), null);
});

test('etiqueta del documento con folio (ES/EN)', () => {
  assert.equal(entityLabel({ kind: 'purchase_order', folio: 'OC-QA-1' }), 'OC OC-QA-1');
  assert.equal(entityLabel({ kind: 'purchase_order', folio: 'OC-QA-1' }, false), 'PO OC-QA-1');
  assert.equal(entityLabel({ kind: 'invoice', folio: null }), 'Factura');
  assert.equal(entityLabel({ kind: 'project', folio: 'P-1' }), 'project P-1');
  assert.equal(entityLabel(null), '');
});

test('fecha en UTC → relativa en las últimas 24 h, completa después', () => {
  const now = new Date('2026-11-23T18:00:00Z');
  assert.equal(whenText('2026-11-23 17:30:00.000000', true, now), 'hace 30 min');
  assert.equal(whenText('2026-11-23 15:00:00', false, now), '3 h ago');
  assert.equal(whenText('2026-11-23 17:59:59', true, now), 'hace 1 min');
  assert.equal(whenText('2026-11-20 10:30:00', true, now), new Date(Date.UTC(2026, 10, 20, 10, 30)).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' }));
  assert.equal(whenText(null), '');
  assert.equal(whenText('no-es-fecha'), 'no-es-fecha');
});

test('contador de la campana: no leídas de MariaDB + avisos de la sesión sin leer', () => {
  assert.equal(badgeCount(4, [{ read: false }, { read: true }]), 5);
  assert.equal(badgeCount(undefined, []), 0);
  assert.equal(badgeText(7), '7');
  assert.equal(badgeText(120), '99+');
});

test('avisos propios (17 dic 2026): tipo que acepta el servidor y navegación que no se guarda', () => {
  assert.equal(noticeKind('success'), 'success');
  assert.equal(noticeKind('danger'), 'error');
  assert.equal(noticeKind('WARNING'), 'warning');
  assert.equal(noticeKind(undefined), 'info');
  assert.equal(noticeKind('navigation'), 'info');
  assert.equal(isNavigationNotice('navigation'), true);
  assert.equal(isNavigationNotice('success'), false);
  assert.equal(isSessionNotice({ type: 'session.warning' }), true);
  assert.equal(isSessionNotice({ type: 'workflow' }), false);
  assert.equal(noticeTone({ type: 'session.error' }), 'bg-rose-500');
  assert.equal(noticeTone({ type: 'workflow' }), 'bg-blue-500');
});

test('marcar como leídas en la lista cargada: solo las indicadas o todas, sin tocar las ya leídas', () => {
  const items = [{ id: 'a', is_read: false, read_at: null }, { id: 'b', is_read: false, read_at: null }, { id: 'c', is_read: true, read_at: 'x' }];
  const one = applyRead(items, ['b'], 't');
  assert.deepEqual(one.map(n => [n.id, n.is_read, n.read_at]), [['a', false, null], ['b', true, 't'], ['c', true, 'x']]);
  const all = applyRead(items, 'all', 't');
  assert.deepEqual(all.map(n => n.is_read), [true, true, true]);
  assert.equal(all[2].read_at, 'x');
  assert.equal(items[0].is_read, false, 'no muta la lista original');
});

test('campana en tiempo real (17 dic 2026): origen «Tu petición» con su área y punto verde', () => {
  const n = { type: 'action.purchase_order', sender_name: 'QA' };
  assert.equal(isActionNotice(n), true);
  assert.equal(isActionNotice({ type: 'session.info' }), false);
  assert.equal(originText(n), 'Tu petición · Órdenes de compra');
  assert.equal(originText({ type: 'action.reception' }, false), 'Your request · Receipt and delivery');
  assert.equal(originText({ type: 'action.desconocida' }), 'Tu petición');
  assert.equal(originText({ type: 'session.success' }), 'Aviso de tu sesión');
  assert.equal(originText({ type: 'workflow', sender_name: 'AIME VEGA' }), 'De: AIME VEGA');
  assert.equal(originText({ type: 'workflow', sender_name: null }), '');
  assert.deepEqual([n, { type: 'session.info' }, { type: 'workflow' }].map(noticeOrigin), ['action', 'session', 'workflow']);
  assert.equal(noticeTone(n), 'bg-emerald-500');
});

test('solo registrar, actualizar y eliminar (21 dic 2026): tipo y módulo de cada notificación', () => {
  const created = { type: 'action.client.create', kind: 'create' };
  const updated = { type: 'action.contractor_mgmt.update' };
  const deleted = { type: 'action.invoice.delete', kind: 'delete' };
  assert.deepEqual([created, updated, deleted].map(actionArea), ['client', 'contractor_mgmt', 'invoice']);
  assert.deepEqual([created, updated, deleted].map(actionKind), ['create', 'update', 'delete'], 'del campo kind o del tipo');
  assert.deepEqual([created, updated, deleted].map(n => actionKindLabel(n)), ['Registro', 'Actualización', 'Eliminación']);
  assert.deepEqual([created, updated, deleted].map(n => actionKindLabel(n, false)), ['Created', 'Updated', 'Deleted']);
  assert.equal(originText(created), 'Tu petición · Clientes');
  assert.equal(originText(updated, false), 'Your request · Contractor management');
  assert.deepEqual([created, updated, deleted].map(noticeTone), ['bg-emerald-500', 'bg-blue-500', 'bg-rose-500']);
  assert.match(actionKindClass(deleted), /rose/);
  // Anteriores al 21 dic (action.<área>): el servidor manda el tipo deducido del título; sin él, sin etiqueta.
  assert.equal(actionKind({ type: 'action.supplier', kind: 'update' }), 'update');
  assert.equal(actionKind({ type: 'action.supplier', kind: null }), null);
  assert.equal(actionKind({ type: 'workflow', kind: 'create' }), null, 'los avisos de flujo no llevan tipo');
  assert.equal(actionKind({ type: 'action.client.approve' }), null, 'tipo desconocido');
  assert.equal(actionKindLabel({ type: 'session.info' }), '');
});

test('sin duplicados: el aviso de éxito de la pantalla se omite si el servidor acaba de guardar la petición', () => {
  const now = 1_000_000;
  assert.equal(coveredByAction('success', now - 500, now), true);
  assert.equal(coveredByAction('info', now - ACTION_DEDUPE_MS, now), true);
  assert.equal(coveredByAction('ok', now - 10, now), true);
  assert.equal(coveredByAction('success', now - ACTION_DEDUPE_MS - 1, now), false, 'fuera de la ventana');
  assert.equal(coveredByAction('success', 0, now), false, 'sin petición reciente');
  assert.equal(coveredByAction('error', now - 10, now), false, 'los errores se guardan siempre');
  assert.equal(coveredByAction('warning', now - 10, now), false, 'las advertencias se guardan siempre');
  assert.equal(coveredByAction('success', now + 5000, now), false, 'reloj hacia atrás');
});

test('por fecha: encabezados Hoy / Ayer / fecha completa y orden conservado', () => {
  const now = new Date(2026, 11, 17, 12, 0, 0); // 17 dic 2026, mediodía local
  const utc = d => d.toISOString().replace('T', ' ').replace('Z', '000');
  const today = utc(new Date(2026, 11, 17, 9, 30));
  const today2 = utc(new Date(2026, 11, 17, 8, 0));
  const yesterday = utc(new Date(2026, 11, 16, 18, 0));
  const old = utc(new Date(2026, 9, 14, 9, 8));
  assert.equal(dayLabel(today, true, now), 'Hoy');
  assert.equal(dayLabel(yesterday, true, now), 'Ayer');
  assert.equal(dayLabel(yesterday, false, now), 'Yesterday');
  const label = dayLabel(old, true, now);
  assert.match(label, /^[A-ZÁÉÍÓÚ]/, 'empieza con mayúscula');
  assert.match(label, /14 de octubre de 2026/);
  assert.equal(dayLabel(null), 'Sin fecha');
  const groups = groupByDay([{ id: 1, created_at: today }, { id: 2, created_at: today2 }, { id: 3, created_at: yesterday }, { id: 4, created_at: old }, { id: 5, created_at: old }], true, now);
  assert.deepEqual(groups.map(g => [g.label === 'Hoy' || g.label === 'Ayer' ? g.label : 'fecha', g.items.map(n => n.id)]), [['Hoy', [1, 2]], ['Ayer', [3]], ['fecha', [4, 5]]]);
  assert.deepEqual(groupByDay([]), []);
  assert.equal(timeText(today, true, now), 'hace 2 h');
  assert.equal(timeText(old, true, now), new Date(2026, 9, 14, 9, 8).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }), 'solo la hora: la fecha ya está en el encabezado');
});
