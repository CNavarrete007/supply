// Usuarios y roles · tarjeta 3 "Roles y permisos": lógica pura (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SECTIONS, emptyRole, fromRole, roleCodeOf, sectionCount, validateRole, changedRoleFields, roleCardInfo, roleDeleteBlock, roleReasonError, roleConfirmProblem, rolePayload, roleDeleteBody, roleDone, roleError, roleKeepKey, STANDARD_REASON, standardLine, standardState, standardConflictText, standardDone, standardConfirmProblem, standardBody } from '../../src/views/usersRoles/roleForm.mjs';

const MASTER = { code: 'master_admin', name: 'Master Admin', description: 'Sintético QA', is_system: true, users: 2, permissions: [] };
const BUYER = { code: 'buyer', name: 'Comprador', description: 'Sintético', is_system: false, users: 1, permissions: [] };
const FREE = { code: 'consulta', name: 'Consulta', description: '', is_system: false, users: 0, permissions: [] };
const ROLES = [MASTER, BUYER, FREE];

test('nuevo rol: secciones del diseño marcadas por defecto', () => {
  const f = emptyRole();
  assert.deepEqual(DEFAULT_SECTIONS, ['inicioDashboard', 'ayudaInstructivo']);
  assert.equal(sectionCount(f), 2);
  assert.equal(sectionCount(emptyRole(false)), 0);
  assert.equal(Object.keys(f.sections).length, 19);
});

test('rol registrado: acceso efectivo del servidor', () => {
  const m = fromRole(MASTER);
  assert.equal(m.canEdit, true); assert.equal(m.canManageUsers, true); assert.equal(sectionCount(m), 19); assert.equal(m.sections.usuariosRoles, true);
  const b = fromRole(BUYER);
  assert.equal(b.canEdit, false); assert.equal(sectionCount(b), 0);
});

test('código del rol desde el nombre', () => {
  assert.equal(roleCodeOf('Compras Norte'), 'compras_norte');
  assert.equal(roleCodeOf('  Operación & Logística  '), 'operacion_logistica');
  assert.equal(roleCodeOf('!!!'), '');
});

test('validación: nombre, duplicados, código, secciones y Master Admin', () => {
  const ok = { ...emptyRole(), name: 'Operaciones', description: 'Gestiona requisiciones' };
  assert.equal(validateRole(ok, { roles: ROLES }).ok, true);
  assert.match(validateRole({ ...ok, name: '' }, { roles: ROLES }).errors.name, /Indica el nombre/);
  assert.match(validateRole({ ...ok, name: 'comprador' }, { roles: ROLES }).errors.name, /Ya existe un rol con ese nombre/);
  assert.match(validateRole({ ...ok, name: 'Master-Admin' }, { roles: ROLES }).errors.name, /código "master_admin" ya existe/);
  assert.match(validateRole({ ...ok, name: '¡¿!' }, { roles: ROLES }).errors.name, /entre 3 y 128|letras o números/);
  assert.match(validateRole({ ...emptyRole(false), name: 'Vacío' }, { roles: ROLES }).errors.sections, /al menos una sección/);
  assert.match(validateRole({ ...ok, canManageUsers: true }, { roles: ROLES }).errors.sections, /Usuarios y roles/);
  assert.match(validateRole({ ...ok, description: 'x'.repeat(501) }, { roles: ROLES }).errors.description, /500/);
  const m = fromRole(MASTER);
  assert.equal(validateRole(m, { roles: ROLES, editing: MASTER }).ok, true, 'su propio nombre no es duplicado');
  assert.match(validateRole({ ...m, canManageUsers: false }, { roles: ROLES, editing: MASTER }).errors.master, /Master Admin debe conservar/);
  assert.match(validateRole({ ...m, sections: { ...m.sections, usuariosRoles: false } }, { roles: ROLES, editing: MASTER }).errors.sections || '', /Usuarios y roles/);
});

test('advertencias: edición sin secciones operativas y usuarios afectados', () => {
  assert.match(validateRole({ ...emptyRole(), name: 'Editor', canEdit: true }, { roles: ROLES }).warnings[0], /no tiene ninguna sección operativa/);
  assert.match(validateRole(fromRole(BUYER), { roles: ROLES, editing: BUYER }).warnings.join(' '), /afectaría a 1 usuario/);
});

test('cambios de una edición', () => {
  const o = fromRole(BUYER);
  assert.deepEqual(changedRoleFields(o, o), []);
  assert.deepEqual(changedRoleFields({ ...o, description: 'Nueva', canEdit: true, sections: { ...o.sections, clientes: true, proveedores: true } }, o), ['descripción', 'edición de registros', '2 sección(es)']);
});

test('tarjetas del catálogo y eliminación', () => {
  assert.deepEqual([roleCardInfo(MASTER).sections, roleCardInfo(MASTER).modeText, roleCardInfo(MASTER).users], [19, 'Edición', 2]);
  // 11 dic 2026: la tarjeta muestra el acceso que aplica el servidor con la configuración registrada
  assert.deepEqual([roleCardInfo(CONFIGURED).sections, roleCardInfo(CONFIGURED).mode], [3, 'edit']);
  const ro = { ...CONFIGURED, config: { ...CONFIGURED.config, can_edit: false } };
  assert.deepEqual([roleCardInfo(ro).sections, roleCardInfo(ro).mode, roleCardInfo(ro).modeText], [3, 'read', 'Solo consulta']);
  assert.equal(roleCardInfo(BUYER).modeText, 'Sin acceso efectivo');
  assert.match(roleDeleteBlock(MASTER), /rol del sistema/);
  assert.match(roleDeleteBlock(BUYER), /en uso por 1 usuario/);
  assert.equal(roleDeleteBlock(FREE), null);
});

// ---------------------------------------------------------------- guardado en MariaDB (10 dic 2026)
const CONFIGURED = { code: 'compras_norte', name: 'Compras Norte', description: 'Registrado', is_system: false, imported: false, users: 0, version: 'abcdef0123456789', configured: true,
  config: { can_edit: true, can_manage_users: false, sections: { inicioDashboard: true, clientes: true, reportes: true } }, permissions: [{ code: 'section.clientes' }] };

test('rol con configuración registrada: se precarga lo guardado (no el acceso efectivo)', () => {
  const f = fromRole(CONFIGURED);
  assert.equal(f.canEdit, true); assert.equal(f.canManageUsers, false); assert.equal(sectionCount(f), 3);
  assert.equal(f.sections.clientes, true); assert.equal(f.sections.proveedores, false); assert.equal(Object.keys(f.sections).length, 19);
  assert.equal(roleCardInfo(CONFIGURED).registered, 3); assert.equal(roleCardInfo(BUYER).registered, null);
});

test('código del rol igual al del servidor (acentos, ñ y separadores)', () => {
  assert.equal(roleCodeOf('QA Roles 1210 Compras Ñandú'), 'qa_roles_1210_compras_nandu');
  assert.equal(roleCodeOf('Compras-Nandu'), roleCodeOf('compras  ñandú'));
  assert.equal(roleCodeOf('x'.repeat(80)).length, 64);
});

test('rol del sistema: el nombre no cambia; importado no se elimina', () => {
  const m = fromRole(MASTER);
  assert.match(validateRole({ ...m, name: 'Administrador General' }, { roles: ROLES, editing: MASTER }).errors.name, /rol del sistema/);
  assert.match(roleDeleteBlock({ ...FREE, imported: true }), /importado/);
});

test('confirmación: motivo, contraseña y nombre exacto al eliminar', () => {
  assert.match(roleReasonError('corto'), /10 a 500/); assert.equal(roleReasonError('  Motivo   suficiente  '), '');
  assert.match(roleConfirmProblem({ reason: 'corto', password: 'x' }), /motivo/);
  assert.match(roleConfirmProblem({ reason: 'Motivo suficiente', password: '' }), /contraseña/);
  assert.equal(roleConfirmProblem({ reason: 'Motivo suficiente', password: 'x' }), '');
  assert.match(roleConfirmProblem({ reason: 'Motivo suficiente', password: 'x', typed: 'consulta', role: FREE }), /nombre del rol/);
  assert.equal(roleConfirmProblem({ reason: 'Motivo suficiente', password: 'x', typed: ' Consulta ', role: FREE }), '');
});

test('cuerpos de la solicitud: 19 secciones, banderas, motivo y nombre limpios', () => {
  const p = rolePayload({ ...fromRole(CONFIGURED), name: '  Compras   Norte ', description: ' Área  norte ' }, { reason: ' Motivo   de prueba ', password: 'secreta' });
  assert.deepEqual(Object.keys(p), ['name', 'description', 'can_edit', 'can_manage_users', 'sections', 'reason', 'actor_password']);
  assert.equal(p.name, 'Compras Norte'); assert.equal(p.description, 'Área norte'); assert.equal(p.reason, 'Motivo de prueba'); assert.equal(p.can_edit, true);
  assert.equal(Object.keys(p.sections).length, 19); assert.equal(Object.values(p.sections).filter(Boolean).length, 3);
  assert.deepEqual(roleDeleteBody({ reason: ' Ya no se usa  el rol ', password: 'x', typed: ' Consulta ' }), { reason: 'Ya no se usa el rol', actor_password: 'x', confirm_name: 'Consulta' });
});

test('mensajes del servidor: solo los conocidos; clave de idempotencia', () => {
  assert.match(roleDone({ action: 'create', name: 'Compras Norte', code: 'compras_norte', config: CONFIGURED.config, users_affected: 0 }), /registrado en MariaDB con el código compras_norte y 3 sección/);
  assert.match(roleDone({ action: 'update', name: 'Compras Norte', config: CONFIGURED.config, users_affected: 2 }), /actualizado .* Afecta a 2 usuario/);
  assert.match(roleDone({ action: 'delete', name: 'Consulta', code: 'consulta' }), /eliminado de MariaDB/);
  assert.equal(roleError({ status: 409, data: { error: { code: 'ROLE_IN_USE', message: 'Rol en uso por 1 usuario(s)' } } }), 'Rol en uso por 1 usuario(s)');
  assert.doesNotMatch(roleError({ status: 500, data: { error: { code: 'X', message: 'SQLSTATE secreto' } } }), /SQLSTATE/);
  assert.match(roleError({ status: 0, data: {} }), /Sin conexión/);
  assert.equal(roleKeepKey({ status: 403, data: { error: { code: 'REAUTH_FAILED' } } }), true);
  assert.equal(roleKeepKey({ status: 0 }), true);
  assert.equal(roleKeepKey({ status: 409, data: { error: { code: 'ROLE_IN_USE' } } }), false);
});

// ---------------------------------------------------------------- los 4 roles del diseño original (11 dic 2026)
test('plan de los 4 roles: líneas legibles por acción', () => {
  const ALL = Array.from({ length: 19 }, (_, i) => `s${i}`);
  const upd = { key: 'administrador', code: 'master_admin', action: 'update', matched_by: 'code', name_before: 'Master Admin', name: 'Administrador', users: 4,
    config: { sections: ALL, can_edit: true, can_manage_users: true } };
  assert.equal(standardLine(upd), '«Master Admin» pasa a «Administrador» (código master_admin · 4 usuario(s)): 19 sección(es), guarda, administra usuarios y roles.');
  const create = { key: 'operaciones', code: 'operaciones', action: 'create', name: 'Operaciones', users: 0, config: { sections: ALL.slice(0, 11), can_edit: true, can_manage_users: false } };
  assert.equal(standardLine(create), 'Se crea «Operaciones» (código operaciones): 11 sección(es), guarda.');
  const byName = { key: 'consulta', code: 'consulta_x', action: 'update', matched_by: 'name', name_before: 'consulta', name: 'Consulta', users: 0, config: { sections: ALL.slice(0, 17), can_edit: false, can_manage_users: false } };
  assert.match(standardLine(byName), /^«consulta» pasa a «Consulta» \(código consulta_x \(localizado por su nombre\)\): 17 sección\(es\), solo consulta\.$/);
  assert.equal(standardLine({ ...byName, action: 'none', name_before: 'Consulta' }), '«Consulta» (consulta_x) ya está aplicado.');
  assert.match(standardLine(create, true), /^"Operations"|^"Operaciones" is created/);
});

test('estado del plan, conflictos, confirmación y cuerpo', () => {
  assert.equal(standardState(null), 'loading');
  assert.equal(standardState({ status: 'error' }), 'error');
  assert.equal(standardState({ status: 'ready', data: { applied: true, conflicts: [] } }), 'applied');
  assert.equal(standardState({ status: 'ready', data: { applied: false, conflicts: [{ type: 'name' }] } }), 'conflict');
  assert.equal(standardState({ status: 'ready', data: { applied: false, conflicts: [] } }), 'ready');
  assert.match(standardConflictText({ type: 'name', code: 'ops', name: 'OPERACIONES', target: 'Operaciones', users: 2 }), /«OPERACIONES» \(código ops, 2 usuario\(s\)\) ya usa el nombre «Operaciones»/);
  assert.match(standardConflictText({ type: 'code', code: 'consulta', target: 'Consulta' }), /El código consulta ya existe/);
  assert.equal(standardConfirmProblem({ reason: STANDARD_REASON[0], password: '' }), 'Escribe tu contraseña para confirmar.');
  assert.equal(standardConfirmProblem({ reason: 'corto', password: 'x' }), 'Escribe el motivo (10 a 500 caracteres).');
  assert.equal(standardConfirmProblem({ reason: STANDARD_REASON[0], password: 'x' }), '');
  assert.deepEqual(standardBody({ reason: '  Aplicar   roles  originales ', password: 'pw' }), { reason: 'Aplicar roles originales', actor_password: 'pw' });
  assert.match(standardDone({ changed: [1, 2, 3, 4], users_affected: 183 }), /^Roles del diseño original aplicados en MariaDB \(4 cambio\(s\); 183 usuario/);
  assert.equal(roleError({ status: 409, data: { error: { code: 'STANDARD_ROLE_CONFLICT', message: 'Otro rol ya usa uno de los 4 nombres.' } } }), 'Otro rol ya usa uno de los 4 nombres.');
});
