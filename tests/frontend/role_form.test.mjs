// Usuarios y roles · tarjeta 3 "Roles y permisos": lógica pura (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SECTIONS, emptyRole, fromRole, roleSource, roleCodeOf, sectionCount, validateRole, changedRoleFields, roleCardInfo, roleDeleteBlock, roleReasonError, roleConfirmProblem, rolePayload, roleDeleteBody, roleDone, roleError, roleKeepKey } from '../../src/views/usersRoles/roleForm.mjs';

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
  assert.match(validateRole({ ...m, canManageUsers: false }, { roles: ROLES, editing: MASTER }).errors.master, /rol administrador \(Master Admin o Administrador\) debe conservar/);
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
  assert.match(roleDone({ action: 'create', name: 'Compras Norte', code: 'compras_norte', config: CONFIGURED.config, users_affected: 0 }), /registrado correctamente con el código compras_norte y 3 sección/);
  assert.match(roleDone({ action: 'update', name: 'Compras Norte', config: CONFIGURED.config, users_affected: 2 }), /actualizado .* Afecta a 2 usuario/);
  assert.match(roleDone({ action: 'delete', name: 'Consulta', code: 'consulta' }), /eliminado correctamente/);
  assert.doesNotMatch(['create', 'update', 'delete'].map(action => roleDone({ action, name: 'R', code: 'r', config: CONFIGURED.config })).join(' '), /MariaDB/);
  assert.equal(roleError({ status: 409, data: { error: { code: 'ROLE_IN_USE', message: 'Rol en uso por 1 usuario(s)' } } }), 'Rol en uso por 1 usuario(s)');
  assert.doesNotMatch(roleError({ status: 500, data: { error: { code: 'X', message: 'SQLSTATE secreto' } } }), /SQLSTATE/);
  assert.match(roleError({ status: 0, data: {} }), /No fue posible conectar con el sistema/); assert.doesNotMatch(roleError({ status: 0, data: {} }, true), /\bAPI\b/);
  assert.equal(roleKeepKey({ status: 403, data: { error: { code: 'REAUTH_FAILED' } } }), true);
  assert.equal(roleKeepKey({ status: 0 }), true);
  assert.equal(roleKeepKey({ status: 409, data: { error: { code: 'ROLE_IN_USE' } } }), false);
});

// ---------------------------------------------------------------- 14 dic 2026: roles del sistema original predeterminados
const S19 = ['inicioDashboard', 'flujoProceso', 'clientes', 'proveedores', 'suministrosProveedores', 'contratista', 'solicitudRequisicion', 'gestionContratista',
  'cotizacionesComparativo', 'ordenesCompra', 'recepcionEntrega', 'factura', 'serviciosOperativos', 'automatizacionIA', 'matrizGeneral', 'reportes', 'ayudaInstructivo',
  'usuariosRoles', 'configuracion'];
const cfg = (on, edit, manage = false) => ({ can_edit: edit, can_manage_users: manage, sections: Object.fromEntries(S19.map(k => [k, on.includes(k)])) });
const STAFF = S19.filter(k => !['usuariosRoles', 'configuracion'].includes(k));
const OPER = ['inicioDashboard', 'flujoProceso', 'clientes', 'solicitudRequisicion', 'gestionContratista', 'recepcionEntrega', 'factura', 'serviciosOperativos', 'matrizGeneral', 'reportes', 'ayudaInstructivo'];
const legacy = (code, name, def, users) => ({ code, name, description: '', is_system: false, imported: true, users, permissions: [], configured: false, config: cfg([], false), default_config: def });
const ADMINISTRADOR = { ...legacy('legacy_role_admin', 'Administrador', cfg(S19, true, true), 7), admin: true };
const COMPRAS = legacy('legacy_role_compras', 'Compras', cfg(STAFF, true), 11);
const OPERACIONES = legacy('legacy_role_operaciones', 'Operaciones', cfg(OPER, true), 3);
const CONSULTA = legacy('legacy_role_consulta', 'Consulta', cfg(STAFF, false), 2);

test('roles del sistema original: casillas predeterminadas sin configuración registrada (como en las capturas)', () => {
  const c = fromRole(COMPRAS), o = fromRole(OPERACIONES), q = fromRole(CONSULTA), a = fromRole(ADMINISTRADOR);
  assert.deepEqual([sectionCount(a), a.canEdit, a.canManageUsers], [19, true, true]);
  assert.deepEqual([sectionCount(c), c.canEdit, c.canManageUsers, c.sections.usuariosRoles, c.sections.configuracion], [17, true, false, false, false]);
  assert.deepEqual([sectionCount(o), o.canEdit, o.sections.proveedores, o.sections.cotizacionesComparativo, o.sections.ordenesCompra, o.sections.recepcionEntrega], [11, true, false, false, false, true]);
  assert.deepEqual([sectionCount(q), q.canEdit, q.canManageUsers], [17, false, false]);
  assert.deepEqual([roleSource(COMPRAS), roleSource(ADMINISTRADOR), roleSource(BUYER), roleSource(MASTER)], ['default', 'admin', 'none', 'admin']);
  assert.deepEqual(changedRoleFields(c, c), [], 'abrir y guardar sin cambios no tiene nada que guardar: la predeterminada ya se aplica');
});

test('tarjetas: predeterminada aplicada, Administrador con acceso total y los usuarios de Master Admin integrados', () => {
  const info = r => { const i = roleCardInfo(r); return [i.sections, i.modeText, i.source]; };
  assert.deepEqual(info(COMPRAS), [17, 'Edición', 'default']);
  assert.deepEqual(info(OPERACIONES), [11, 'Edición', 'default']);
  assert.deepEqual(info(CONSULTA), [17, 'Solo consulta', 'default']);
  assert.deepEqual(info(ADMINISTRADOR), [19, 'Edición', 'admin']);
  assert.equal(roleCardInfo({ ...ADMINISTRADOR, merged_users: 1 }).users, 8);
  const registered = { ...CONSULTA, configured: true, config: cfg(['reportes'], false) };
  assert.deepEqual(info(registered), [1, 'Solo consulta', 'registered'], 'la registrada manda sobre la predeterminada');
  assert.equal(sectionCount(fromRole(registered)), 1);
});

test('Administrador: rol del sistema (no se elimina) que conserva edición, administración y Usuarios y roles', () => {
  assert.match(roleDeleteBlock(ADMINISTRADOR), /rol del sistema/);
  const a = fromRole(ADMINISTRADOR);
  assert.equal(validateRole(a, { roles: [ADMINISTRADOR], editing: ADMINISTRADOR }).ok, true);
  assert.match(validateRole({ ...a, canEdit: false }, { roles: [ADMINISTRADOR], editing: ADMINISTRADOR }).errors.master, /Master Admin o Administrador/);
});
