// Usuarios y roles · pruebas de la lógica pura. Uso: node --test tests/frontend/users_roles_model.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTIONS, roleAccess, roleConfig, catalogRoles, isMaster, isAdminRole, effectivePermissions, statusKind, accessKind, functionsOf, accessSummary, filterUsers, localDateTime, utcBounds, actionLabel, moduleLabel, isCritical, actorName, initials } from '../../src/views/usersRoles/model.mjs';

const users = [
  { id: 'a', name: 'Ana Admin', email: 'ana@x.invalid', position: 'Gerente', status: 'active', access_enabled: true, credential_state: 'local_validated', roles: ['Master Admin'], role_codes: ['master_admin'], permission_overrides: [] },
  { id: 'b', name: 'Beto Compras', email: 'beto@x.invalid', position: 'Comprador', status: 'active', access_enabled: true, credential_state: 'reset_required', roles: ['Compras'], role_codes: ['compras'], permission_overrides: [{ code: 'reports.read', effect: 'allow' }, { code: 'users.read', effect: 'deny' }] },
  { id: 'c', name: 'Carla Campo', email: 'carla@x.invalid', status: 'active', access_enabled: false, credential_state: 'reset_required', roles: [], role_codes: [], permission_overrides: [] },
  { id: 'd', name: 'Dora Bloq', email: 'dora@x.invalid', status: 'blocked', access_enabled: true, credential_state: 'local_validated', roles: ['Compras'], role_codes: ['compras'], permission_overrides: [] },
];
const roles = [{ code: 'master_admin', permissions: [{ code: 'users.read' }, { code: 'roles.read' }] }, { code: 'compras', permissions: [{ code: 'users.read' }, { code: 'catalogs.read' }] }];
const fn = new Map([['a', { po_authorizer: 2 }], ['b', { po_buyer: 1, rfq_contact: 3, po_preparer: 1 }]]);

test('acceso efectivo del servidor (11 dic 2026): Master Admin todo; los demás, su configuración registrada', () => {
  assert.equal(SECTIONS.length, 19);
  const m = roleAccess('master_admin'), c = roleAccess('compras');
  assert.equal(m.sectionCount, 19); assert.equal(m.sections.clientes, true); assert.equal(m.sections.flujoProceso, true); assert.equal(m.canEdit, true); assert.equal(m.canManageUsers, true);
  assert.equal(c.sectionCount, 0); assert.equal(c.canEdit, false, 'sin configuración no ve ni guarda'); assert.equal(c.canManageUsers, false);
  const r = roleAccess('compras', { can_edit: false, can_manage_users: true, sections: { clientes: true, reportes: true } });
  assert.equal(r.sectionCount, 2); assert.equal(r.canEdit, false); assert.equal(r.canManageUsers, false, 'administrar usuarios sigue siendo de Master Admin');
  assert.equal(roleAccess('compras', { can_edit: true, sections: { clientes: true } }).canEdit, true);
  assert.equal(roleAccess('compras', { can_edit: true, sections: {} }).canEdit, false, 'editar sin secciones no abre nada');
  assert.equal(SECTIONS.filter(s => !s[3]).map(s => s[0]).join(), 'automatizacionIA,ayudaInstructivo');
});

test('permisos efectivos: rol ∪ permitir − negar', () => {
  assert.deepEqual(effectivePermissions(users[0], roles), ['roles.read', 'users.read']);
  assert.deepEqual(effectivePermissions(users[1], roles), ['catalogs.read', 'reports.read']);
  assert.deepEqual(effectivePermissions(users[2], roles), []);
});

test('estatus, acceso y funciones observadas', () => {
  assert.deepEqual(users.map(statusKind), ['active', 'active', 'active', 'blocked']);
  assert.deepEqual(users.map(accessKind), ['enabled', 'pending', 'none', 'pending']);
  const { observed, declared, ...fb } = functionsOf(fn.get('b'));
  assert.deepEqual(fb, { buyer: true, buyerDocs: 4, preparer: true, preparerDocs: 1, authorizer: false, authorizerDocs: 0 });
  assert.deepEqual(observed, { buyer: true, preparer: true, authorizer: false });
  assert.deepEqual(declared, { buyer: false, preparer: false, authorizer: false });
  // Función declarada en la ficha (excepción allow function.*): cuenta junto con la observada.
  const decl = functionsOf(undefined, { permission_overrides: [{ code: 'function.authorizer', effect: 'allow' }, { code: 'function.buyer', effect: 'deny' }] });
  assert.equal(decl.authorizer, true); assert.equal(decl.buyer, false); assert.equal(decl.authorizerDocs, 0); assert.deepEqual(decl.declared, { buyer: false, preparer: false, authorizer: true });
  assert.equal(functionsOf(undefined).buyer, false);
  const s = accessSummary(users, fn);
  assert.deepEqual(s, { people: 4, withAccess: 1, buyers: 1, preparers: 1, authorizers: 1, inactiveBlocked: 1, noAccess: 1, activeAdmins: 1, pendingCredentials: 2 });
});

test('búsqueda por nombre, correo, rol, estatus y función (sin acentos)', () => {
  assert.deepEqual(filterUsers(users, 'compras', fn).map(u => u.id), ['b', 'd']);
  assert.deepEqual(filterUsers(users, 'comprador', fn).map(u => u.id), ['b']);
  assert.deepEqual(filterUsers(users, 'autorizo', fn).map(u => u.id), ['a']);
  assert.deepEqual(filterUsers(users, 'bloqueado', fn).map(u => u.id), ['d']);
  assert.deepEqual(filterUsers(users, 'CARLA@', fn).map(u => u.id), ['c']);
  assert.equal(filterUsers(users, '', fn).length, 4);
  const withCo = users.map(u => (u.id === 'c' ? { ...u, company: { id: 'x', name: 'Constructora Norte S.A.', status: 'active' } } : u));
  assert.deepEqual(filterUsers(withCo, 'constructora norte', fn).map(u => u.id), ['c'], 'empresa / contratista (U1)');
  assert.deepEqual(filterUsers(withCo, 'uso general', fn).map(u => u.id), ['a', 'b', 'd']);
});

test('fechas UTC ↔ local, etiquetas y eventos críticos', () => {
  const local = localDateTime('2026-11-11 17:27:07.194477');
  const d = new Date(Date.UTC(2026, 10, 11, 17, 27, 7));
  const p = n => String(n).padStart(2, '0');
  assert.equal(local, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`);
  assert.equal(localDateTime(null), '');
  const b = utcBounds('2026-11-01', '2026-11-02');
  assert.match(b.from, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/); assert.ok(b.from < b.to);
  assert.equal(new Date(b.from.replace(' ', 'T') + 'Z').getTime(), new Date(2026, 10, 1).getTime(), 'medianoche local en UTC');
  assert.deepEqual(utcBounds('', ''), { from: '', to: '' });
  assert.equal(actionLabel('auth.login'), 'Inicio de sesión'); assert.equal(actionLabel('x.y'), 'x.y'); assert.equal(moduleLabel('requisitions', true), 'Requisitions');
  assert.equal(isCritical({ action: 'user.block', result: 'success' }), true); assert.equal(isCritical({ action: 'auth.login', result: 'error' }), true); assert.equal(isCritical({ action: 'auth.login', result: 'success' }), false);
  assert.equal(actorName({ actor_snapshot_name: 'Legado' }), 'Legado'); assert.equal(actorName({}), 'Sistema');
  assert.equal(initials('Ana María López'), 'AM');
});

test('Administrador = Master Admin (14 dic 2026): acceso total, catálogo integrado y configuración predeterminada', () => {
  assert.deepEqual([isAdminRole('master_admin'), isAdminRole('legacy_role_admin'), isAdminRole('legacy_role_compras'), isAdminRole('buyer')], [true, true, false, false]);
  assert.deepEqual([isMaster(['legacy_role_admin']), isMaster(['buyer', 'master_admin']), isMaster(['legacy_role_consulta']), isMaster([])], [true, true, false, false]);
  const a = roleAccess('legacy_role_admin');
  assert.deepEqual([a.sectionCount, a.canEdit, a.canManageUsers], [19, true, true]);
  const def = { can_edit: false, can_manage_users: false, sections: { reportes: true } };
  assert.equal(roleConfig({ configured: false, config: { sections: {} }, default_config: def }), def);
  assert.equal(roleConfig({ configured: true, config: { sections: { clientes: true } }, default_config: null }).sections.clientes, true);
  assert.equal(roleConfig({ configured: false, default_config: null }), null);
  const items = [{ code: 'legacy_role_admin', users: 7 }, { code: 'master_admin', users: 1, merged_into: 'legacy_role_admin' }, { code: 'legacy_role_compras', users: 11 }];
  assert.deepEqual(catalogRoles(items).map(r => [r.code, r.merged_users ?? null]), [['legacy_role_admin', 1], ['legacy_role_compras', null]]);
  assert.deepEqual(catalogRoles([{ code: 'master_admin', users: 4, merged_into: null }, { code: 'buyer', users: 2 }]).map(r => r.code), ['master_admin', 'buyer'], 'sin Administrador importado, Master Admin sigue en el catálogo');
});
