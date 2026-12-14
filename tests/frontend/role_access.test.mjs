// Acceso efectivo por rol en el menú (11 dic 2026, «Ver y guardar en sus secciones»): src/roleAccess.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TAB_SECTIONS, tabAllowed, filterMenu, firstAllowedTab, readOnlyTab, forbiddenText, roleDenied, unconfigured } from '../../src/roleAccess.mjs';

const MENU = [
  { category: 'CONTROL', items: [{ id: 'dashboard' }, { id: 'process' }, { id: 'portal' }] },
  { category: 'CATÁLOGOS', items: [{ id: 'clients' }, { id: 'suppliers' }, { id: 'supply' }, { id: 'contractors' }] },
  { category: 'OPERACIÓN', items: [{ id: 'requisition' }, { id: 'contractor_mgmt' }, { id: 'quotes' }, { id: 'purchase_orders' }, { id: 'reception' }, { id: 'invoice' }, { id: 'operational_services' }] },
  { category: 'SEGUIMIENTO', items: [{ id: 'general_matrix' }, { id: 'reports' }, { id: 'users_roles' }, { id: 'config' }] },
];
const MASTER = { master: true, sections: [], can_edit: true };
const READER = { master: false, sections: ['reportes', 'solicitudRequisicion', 'clientes'], can_edit: false, configured: true };
const EDITOR = { ...READER, can_edit: true };
const NONE = { master: false, sections: [], can_edit: false, configured: false };

test('cada pestaña del menú corresponde a una de las 19 secciones', () => {
  const ids = MENU.flatMap(g => g.items.map(i => i.id));
  assert.deepEqual(ids.filter(i => !TAB_SECTIONS[i]), []);
  assert.equal(TAB_SECTIONS.portal, 'clientes', 'el Portal del Cliente es la vista previa de Clientes');
});

test('Master Admin y un servidor sin «access» ven todo', () => {
  assert.equal(filterMenu(MENU, MASTER).flatMap(g => g.items).length, 18);
  assert.equal(filterMenu(MENU, undefined).flatMap(g => g.items).length, 18);
  assert.equal(tabAllowed(MASTER, 'users_roles'), true);
});

test('un rol ve solo sus secciones; los grupos vacíos desaparecen', () => {
  const m = filterMenu(MENU, READER);
  assert.deepEqual(filterMenu(MENU, { ...READER, sections: ['reportes'] }).map(g => g.category), ['SEGUIMIENTO']);
  assert.deepEqual(m.flatMap(g => g.items.map(i => i.id)), ['portal', 'clients', 'requisition', 'reports']);
  assert.equal(firstAllowedTab(MENU, READER), 'portal');
  assert.equal(tabAllowed(READER, 'purchase_orders'), false);
  assert.equal(tabAllowed(READER, 'pestaña_desconocida'), false);
});

test('rol SIN configuración: conserva el menú completo, como antes (respaldo elegido el 11 dic 2026)', () => {
  assert.equal(unconfigured(NONE), true);
  assert.equal(filterMenu(MENU, NONE).flatMap(g => g.items).length, 18);
  assert.equal(firstAllowedTab(MENU, NONE), 'dashboard');
  assert.equal(tabAllowed(NONE, 'purchase_orders'), true);
  assert.equal(readOnlyTab(NONE, 'clients'), false, 'sin el aviso «solo consulta»: el servidor responde «sin acceso»');
  assert.equal(unconfigured(MASTER), false);
  assert.equal(unconfigured(READER), false);
  assert.equal(unconfigured(undefined), false);
  assert.equal(unconfigured({ master: false, sections: [] }), false, 'sin «configured» (servidor anterior) no se asume nada');
});

test('rol configurado sin ninguna sección con pantalla: menú vacío y sin pestaña inicial', () => {
  const ONLY_AI = { master: false, sections: ['automatizacionIA'], can_edit: false, configured: true };
  assert.deepEqual(filterMenu(MENU, ONLY_AI), []);
  assert.equal(firstAllowedTab(MENU, ONLY_AI), null);
});

test('aviso «solo consulta» solo en pestañas con guardado del rol sin edición', () => {
  assert.equal(readOnlyTab(READER, 'clients'), true);
  assert.equal(readOnlyTab(READER, 'reports'), false, 'Reportes no guarda');
  assert.equal(readOnlyTab(READER, 'invoice'), false, 'sin la sección no aplica');
  assert.equal(readOnlyTab(EDITOR, 'clients'), false);
  assert.equal(readOnlyTab(MASTER, 'clients'), false);
  assert.equal(readOnlyTab(READER, null), false);
});

test('texto de 403: el del servidor (o su equivalente en inglés) y, sin él, el genérico por rol', () => {
  const fb = roleDenied('registrar RFQ', 'record RFQs');
  const ro = 'Tu rol solo consulta esta sección: para guardar necesita «Puede editar registros» (Usuarios y roles → Roles y permisos).';
  assert.equal(forbiddenText(ro, fb), ro);
  assert.match(forbiddenText(ro, fb, true), /only view this section/);
  assert.match(forbiddenText('Tu rol no tiene acceso a esta sección. Un Master Admin puede permitirla en Usuarios y roles → Roles y permisos.', fb, true), /no access to this section/);
  assert.equal(forbiddenText('El registro de firmas solo la realiza un Master Admin.', fb), 'El registro de firmas solo la realiza un Master Admin.');
  assert.equal(forbiddenText('El registro de firmas solo la realiza un Administrador (Master Admin).', fb), 'El registro de firmas solo la realiza un Administrador (Master Admin).');
  assert.match(forbiddenText('El registro de firmas solo la realiza un Administrador (Master Admin).', fb, true), /^Only an Administrador/);
  assert.match(forbiddenText('Acceso no autorizado.', fb), /^Tu rol no permite registrar RFQ: .*Puede editar registros.*Master Admin/);
  assert.match(forbiddenText(undefined, fb, true), /^Your role cannot record RFQs/);
  const nc = 'Tu rol aún no tiene secciones configuradas: un Master Admin puede configurarlo en Usuarios y roles → Roles y permisos.';
  assert.equal(forbiddenText(nc, fb), nc);
  assert.match(forbiddenText(nc, fb, true), /no sections configured yet/);
});
