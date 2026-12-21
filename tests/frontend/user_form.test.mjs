// Usuarios y roles · tarjeta 1 "Alta y actualización de usuarios": lógica pura (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { FUNCTIONS, STATUSES, emptyUser, fromUser, validateUser, passwordRequired, credentialActive, changedFields, PHOTO_MAX } from '../../src/views/usersRoles/userForm.mjs';

const ROLES = [{ code: 'master_admin', name: 'Master Admin', permissions: [] }, { code: 'buyer', name: 'Comprador', permissions: [{ code: 'purchase_order.prepare' }] }];
const A = { id: 'a', name: 'QA Admin A', email: 'qa.admin.a@x.invalid', status: 'active', access_enabled: true, credential_state: 'local_validated', role_codes: ['master_admin'], permission_overrides: [] };
const B = { id: 'b', name: 'QA Comprador', email: 'qa.buyer@x.invalid', position: 'Comprador', phone: '833 000 0000', status: 'active', access_enabled: true, credential_state: 'local_validated', role_codes: ['buyer'], permission_overrides: [{ code: 'customer_quote.review', effect: 'allow' }] };
const USERS = [A, B];
const ok = { ...emptyUser(), name: 'Nueva Persona', email: 'nueva@grupogerez.com', position: 'Compradora', role: 'buyer', password: 'SeguraCompra2026' }; // siempre definitiva

test('catálogos del diseño', () => {
  assert.deepEqual(FUNCTIONS.map(f => f[1]), ['🛒 Comprador', '✍️ Preparó / Revisó', '✅ Autorizó']);
  assert.deepEqual(STATUSES.map(s => s[0]), ['active', 'inactive', 'blocked']);
  const e = emptyUser();
  assert.equal(e.access, true); assert.equal(e.status, 'active'); assert.equal(Object.keys(e.perms).length, 6);
});

test('carga de un usuario registrado: rol, estatus, funciones observadas y permisos efectivos', () => {
  const f = fromUser(B, ROLES, { po_buyer: 3, po_authorizer: 0 });
  assert.equal(f.role, 'buyer'); assert.equal(f.status, 'active'); assert.equal(f.access, true); assert.equal(f.password, '');
  assert.deepEqual(f.functions, { buyer: true, preparer: false, authorizer: false });
  assert.equal(f.perms['purchase_order.prepare'], true); assert.equal(f.perms['customer_quote.review'], true); assert.equal(f.perms['purchase_order.authorize'], false);
  assert.equal(fromUser({ ...A, role_codes: ['buyer', 'master_admin'] }, ROLES).role, 'master_admin');
});

test('alta válida y obligatorios', () => {
  assert.equal(validateUser(ok, { users: USERS, roles: ROLES }).ok, true);
  const v = validateUser(emptyUser(), { users: USERS, roles: ROLES });
  assert.equal(v.ok, false);
  assert.deepEqual(Object.keys(v.errors), ['name', 'email', 'position', 'role', 'password']);
  assert.equal(v.first, 'Indica el nombre completo.');
});

test('correo, duplicados, teléfono y rol', () => {
  assert.match(validateUser({ ...ok, email: 'sin-arroba' }, { users: USERS, roles: ROLES }).errors.email, /inválido/);
  assert.match(validateUser({ ...ok, email: ' QA.BUYER@x.invalid ' }, { users: USERS, roles: ROLES }).errors.email, /Ya existe/);
  assert.equal(validateUser({ ...fromUser(B, ROLES), password: '' }, { users: USERS, editing: B, roles: ROLES }).errors.email, undefined, 'su propio correo no es duplicado');
  assert.match(validateUser({ ...ok, phone: '12ab' }, { users: USERS, roles: ROLES }).errors.phone, /Teléfono inválido/);
  assert.equal(validateUser({ ...ok, phone: '+52 (833) 000-0000' }, { users: USERS, roles: ROLES }).ok, true);
  assert.match(validateUser({ ...ok, role: 'ghost' }, { users: USERS, roles: ROLES }).errors.role, /no existe/);
});

test('contraseña: obligatoria solo con acceso y sin credencial activada', () => {
  assert.equal(passwordRequired({ access: true }, null), true);
  assert.equal(passwordRequired({ access: false }, null), false);
  assert.equal(passwordRequired({ access: true }, B), false); assert.equal(credentialActive(B), true);
  assert.equal(passwordRequired({ access: true }, { ...B, credential_state: 'reset_required' }), true);
  assert.equal(validateUser({ ...ok, access: false, password: '' }, { users: USERS, roles: ROLES }).ok, true);
  assert.match(validateUser({ ...ok, password: '' }, { users: USERS, roles: ROLES }).errors.password, /obligatoria/);
  assert.equal(validateUser({ ...ok, password: 'corta' }, { users: USERS, roles: ROLES }).errors.password, undefined, 'sin mínimo');
  assert.equal(validateUser({ ...ok, password: 'nueva@grupogerez.com' }, { users: USERS, roles: ROLES }).errors.password, undefined, 'puede ser igual al correo');
  assert.equal(validateUser({ ...fromUser(B, ROLES), position: 'Comprador' }, { users: USERS, editing: B, roles: ROLES }).ok, true, 'conserva la contraseña actual');
});

test('fotografía: tipo y tamaño', () => {
  assert.match(validateUser({ ...ok, photo: { type: 'application/pdf', size: 10 } }, { users: USERS, roles: ROLES }).errors.photo, /PNG, JPG o WebP/);
  assert.match(validateUser({ ...ok, photo: { type: 'image/png', size: PHOTO_MAX + 1 } }, { users: USERS, roles: ROLES }).errors.photo, /2 MB/);
  assert.equal(validateUser({ ...ok, photo: { type: 'image/webp', size: 2048 } }, { users: USERS, roles: ROLES }).ok, true);
});

test('protección: sin autobloqueo y al menos un Master Admin activo', () => {
  const fa = fromUser(A, ROLES);
  const me = { public_id: 'a' };
  assert.match(validateUser({ ...fa, role: 'buyer' }, { users: USERS, editing: A, me, activeAdmins: 2, roles: ROLES }).errors.self, /a ti mismo/);
  assert.match(validateUser({ ...fa, access: false }, { users: USERS, editing: A, me: { public_id: 'z' }, activeAdmins: 1, roles: ROLES }).errors.self, /al menos un Master Admin/);
  assert.equal(validateUser({ ...fa, status: 'blocked' }, { users: USERS, editing: A, me: { public_id: 'z' }, activeAdmins: 2, roles: ROLES }).errors.self, undefined);
});

test('advertencias: elaborar y autorizar a la vez; Master Admin sin acceso', () => {
  const w = validateUser({ ...ok, perms: { ...ok.perms, 'purchase_order.prepare': true, 'purchase_order.authorize': true } }, { users: USERS, roles: ROLES }).warnings;
  assert.match(w[0], /alguien distinto/);
  assert.match(validateUser({ ...ok, role: 'master_admin', access: false }, { users: USERS, roles: ROLES }).warnings[0], /no podrá iniciar sesión/);
});

test('cambios de una actualización (la contraseña solo se nombra)', () => {
  const o = fromUser(B, ROLES);
  assert.deepEqual(changedFields(o, o), []);
  assert.deepEqual(changedFields({ ...o, phone: '833 111 1111', password: 'Secreta123', functions: { ...o.functions, authorizer: true } }, o), ['teléfono', 'contraseña', 'funciones operativas']);
  assert.ok(!JSON.stringify(changedFields({ ...o, password: 'Secreta123' }, o)).includes('Secreta123'));
  assert.deepEqual(changedFields(o, null), []);
});

// ---- Guardado habilitado (9 dic 2026): contraseña temporal, propia cuenta, carga útil y mensajes ----
import { grantsMasterAdmin, userPayload, saveError, saveDone, changedKeys } from '../../src/views/usersRoles/userForm.mjs';

test('contraseña temporal: misma regla que el servidor (credential_set)', () => {
  const pend = { ...B, credential_state: 'reset_required', credential_set: true, access_enabled: true };
  assert.equal(passwordRequired({ access: true }, pend), false, 'con acceso y temporal pendiente se conserva');
  assert.equal(passwordRequired({ access: true }, { ...pend, access_enabled: false }), true, 'reactivar acceso sin credencial activa exige otra');
  assert.equal(passwordRequired({ access: true }, { ...B, credential_set: false }), true, 'sin contraseña guardada');
  assert.equal(passwordRequired({ access: true }, { ...B, credential_set: true, access_enabled: false }), false, 'credencial activa: reactivar sin contraseña nueva');
  assert.equal(passwordRequired({ access: true }, { ...B, credential_state: 'external', credential_set: false }), false, 'proveedor externo');
  assert.match(validateUser({ ...fromUser({ ...B, credential_state: 'external' }, ROLES), password: 'Externa2026Clave' }, { users: USERS, editing: { ...B, credential_state: 'external' }, roles: ROLES }).errors.password, /proveedor externo/);
});

test('Master Admin nuevo: exige confirmar persona distinta solo al otorgarlo', () => {
  assert.equal(grantsMasterAdmin({ role: 'master_admin', access: true, status: 'active' }, null), true);
  assert.equal(grantsMasterAdmin({ role: 'master_admin', access: false, status: 'active' }, null), false);
  assert.equal(grantsMasterAdmin({ role: 'master_admin', access: true, status: 'active' }, B), true);
  assert.equal(grantsMasterAdmin({ role: 'master_admin', access: true, status: 'active' }, A), false, 'ya lo era');
  assert.equal(grantsMasterAdmin({ role: 'buyer', access: true, status: 'active' }, A), false);
});

test('propia cuenta: solo nombre, puesto, teléfono y fotografía', () => {
  const fa = { ...fromUser({ ...A, position: 'Dirección' }, ROLES) };
  const ctx = { users: USERS, editing: A, original: fa, me: { public_id: 'a' }, activeAdmins: 2, roles: ROLES };
  assert.equal(validateUser({ ...fa, phone: '833 555 1212', name: 'QA Admin A Editado' }, ctx).errors.self, undefined);
  assert.match(validateUser({ ...fa, perms: { ...fa.perms, 'purchase_order.review': true } }, ctx).errors.self, /solo puedes cambiar nombre/);
  assert.match(validateUser({ ...fa, password: 'Nueva12345' }, ctx).errors.self, /solo puedes cambiar nombre/);
  assert.match(validateUser({ ...fa, email: 'otro@x.invalid' }, ctx).errors.self, /solo puedes cambiar nombre/);
  assert.deepEqual(changedKeys({ ...fa, removePhoto: true, photoStored: true }, { ...fa, photoStored: true }), ['photo']);
  assert.equal(validateUser({ ...fa, password: 'NuevaDefinitiva2026' }, { ...ctx, me: { public_id: 'z' }, activeAdmins: 1 }).errors.self, undefined, 'la contraseña nueva (definitiva) no le quita el acceso al último Master Admin');
  assert.match(validateUser({ ...fa, status: 'blocked' }, { ...ctx, me: { public_id: 'z' }, activeAdmins: 1 }).errors.self, /al menos un Master Admin/, 'bloquear al último sí');
});

test('carga de foto y funciones declaradas; las observadas no se envían como declaradas', () => {
  const u = { ...B, photo: true, permission_overrides: [{ code: 'function.preparer', effect: 'allow' }] };
  const f = fromUser(u, ROLES, { po_buyer: 2 });
  assert.equal(f.photoStored, true);
  assert.deepEqual(f.functions, { buyer: true, preparer: true, authorizer: false });
  assert.deepEqual(f.observed, { buyer: true, preparer: false, authorizer: false });
  const p = userPayload({ ...f, password: 'NoDebeIr123', access: false, removePhoto: true, distinct: true }, false);
  assert.deepEqual(p.functions, { buyer: false, preparer: true, authorizer: false }, 'buyer observado: se conserva lo declarado (nada)');
  assert.equal(p.password, '', 'sin acceso no se envía contraseña');
  assert.equal(p.remove_photo, true); assert.equal(p.distinct_person, false, 'la casilla solo cuenta cuando se otorga Master Admin');
  assert.deepEqual(Object.keys(p).sort(), ['access', 'distinct_person', 'email', 'functions', 'name', 'password', 'perms', 'phone', 'position', 'remove_photo', 'role', 'status'],
    'guardado directo: sin contraseña del administrador ni motivo');
  assert.equal(userPayload({ ...f, photo: { type: 'image/png', size: 10 }, removePhoto: true }, true).remove_photo, false, 'una foto nueva reemplaza');
  assert.equal(userPayload({ ...f, distinct: true }, true).distinct_person, true);
});

test('nuevo Master Admin: la casilla «persona distinta» de la ficha es obligatoria (sin panel de confirmación)', () => {
  const nuevo = { ...emptyUser(), name: 'Admin Nuevo QA', email: 'admin.nuevo@supplyflow.invalid', position: 'Dirección', role: 'master_admin', password: 'Temporal-1234' };
  assert.match(validateUser(nuevo, { users: USERS, roles: ROLES }).errors.distinct, /persona es distinta de mí/);
  assert.equal(validateUser({ ...nuevo, distinct: true }, { users: USERS, roles: ROLES }).errors.distinct, undefined);
  assert.equal(validateUser({ ...nuevo, role: 'buyer' }, { users: USERS, roles: ROLES }).errors.distinct, undefined, 'otro rol: no aplica');
  assert.equal(validateUser({ ...nuevo, access: false, password: '' }, { users: USERS, roles: ROLES }).errors.distinct, undefined, 'sin acceso no otorga Master Admin');
});

test('mensajes del guardado sin contraseñas', () => {
  assert.match(saveError(0, null, 'Failed to fetch')[1], /MISMA operación/); assert.match(saveError(0, null, 'Failed to fetch')[1], /sin respuesta del sistema/); assert.doesNotMatch(saveError(0, null, 'Failed to fetch')[1], /Failed to fetch/);
  assert.match(saveError(403, 'REAUTH_FAILED', '')[1], /no es correcta/);
  assert.equal(saveError(412, 'STALE_VERSION', '')[0], 'warn');
  assert.equal(saveError(503, 'USERADMIN_GRANTS_INCOMPLETE', 'No disponible por un problema de configuración.')[1], 'No disponible por un problema de configuración.', 'sin rutas de documentación (21 dic 2026)');
  assert.match(saveError(503, 'USERADMIN_NOT_PROVISIONED', '')[1], /contacta al administrador del sistema/i);
  assert.equal(saveError(409, 'EMAIL_TAKEN', 'Ya existe un usuario con ese correo.')[1], 'Ya existe un usuario con ese correo.');
  const done = saveDone({ action: 'create', name: 'Valeria', email: 'v@x.invalid', access_enabled: true, temporary_password_set: true, temporary_password_expires_at: '2026-12-12T20:00:00Z', sessions_revoked: 0 });
  assert.match(done, /Usuario registrado correctamente/); assert.match(done, /Contraseña temporal registrada/);
  assert.match(saveDone({ action: 'update', name: 'V', version: 3, sessions_revoked: 2, replayed: true }), /versión 3.*2 sesión.*no se duplicó/);
  const perm = saveDone({ action: 'create', name: 'Valeria', email: 'v@x.invalid', access_enabled: true, credential_mode: 'permanent', temporary_password_set: false, sessions_revoked: 0 });
  assert.match(perm, /Contraseña definitiva registrada: la persona ya puede iniciar sesión con ella/); assert.doesNotMatch(perm, /temporal/);
  assert.match(saveDone({ action: 'update', name: 'V', version: 4 }, false, ['puesto', 'empresa / contratista']), /^Cambios guardados correctamente: V \(versión 4\): puesto, empresa \/ contratista\.$/, 'guardado directo: lista lo guardado');
});

// Empresa / contratista (U1, 10 dic 2026).
import { companyControl } from '../../src/views/usersRoles/userForm.mjs';
const CA = '11111111-1111-4111-8111-111111111111'; const CB = '22222222-2222-4222-8222-222222222222'; const CI = '33333333-3333-4333-8333-333333333333';
const CAT = { enabled: true, code: 'OK', active_contractor: { id: 'org', name: 'Grupo Gerez' }, items: [{ id: CA, name: 'Empresa A', status: 'active', people: 1 }, { id: CB, name: 'Empresa B', status: 'active', people: 0 }, { id: CI, name: 'Empresa I', status: 'inactive', people: 0 }] };

test('empresa: catálogo habilitado, opciones y empresa inactiva', () => {
  const c = companyControl(CAT, 'U1_APPLIED', B, A);
  assert.equal(c.enabled, true); assert.equal(c.active, 'Grupo Gerez');
  assert.deepEqual(c.options.map(o => [o.id, o.disabled]), [['org', true], [CA, false], [CB, false], [CI, true]], 'sin U2 la organización aparece bloqueada');
  assert.match(c.options[3].name, /\(inactiva\)$/);
  assert.equal(companyControl(CAT, 'U1_APPLIED', { ...B, company: { id: CI } }, A).options[3].disabled, false, 'la empresa actual inactiva se puede conservar');
});

// U2 (10 dic 2026): la organización (contratista activo) como opción propia.
const CATU2 = { ...CAT, organization_option: { enabled: true, code: 'OK', migration: 'U2_APPLIED' } };
test('empresa U2: la organización es la primera opción, con su nombre, y se puede elegir', () => {
  const c = companyControl(CATU2, 'U1_APPLIED', B, A);
  assert.deepEqual(c.options[0], { id: 'org', kind: 'organization', disabled: false, reason: '', name: 'Grupo Gerez (contratista activo)' });
  assert.deepEqual(c.organization, { id: 'org', name: 'Grupo Gerez', enabled: true, reason: '' });
  assert.deepEqual(c.options.slice(1).map(o => o.kind), ['company', 'company', 'company']);
  const o = fromUser({ ...B, company: { id: 'org', name: 'Grupo Gerez', status: 'active', kind: 'organization' } }, ROLES);
  assert.equal(o.company, 'org', 'asignada a la organización');
  assert.equal(validateUser({ ...fromUser(B, ROLES), company: 'org' }, { users: USERS, editing: B, original: fromUser(B, ROLES), roles: ROLES, company: c }).ok, true);
  assert.equal(userPayload({ ...fromUser(B, ROLES), company: 'org' }, false, fromUser(B, ROLES)).company, 'org');
  assert.equal(userPayload({ ...o, company: '' }, false, o).company, '', 'de la organización a uso general');
});

test('empresa U2: sin la migración o sin su permiso la organización no se puede elegir (y se explica)', () => {
  const pre = companyControl({ ...CAT, organization_option: { enabled: false, code: 'U2_MIGRATION_REQUIRED', migration: 'U2_PENDING' } }, 'U1_APPLIED', B, A);
  assert.equal(pre.enabled, true, 'las empresas registradas siguen disponibles');
  assert.equal(pre.options[0].disabled, true); assert.match(pre.options[0].name, /requiere actualización/); assert.match(pre.organization.reason, /actualización del sistema/);
  assert.doesNotMatch(pre.options[0].name + pre.organization.reason, /U2|migraci|docs\//);
  const r = validateUser({ ...fromUser(B, ROLES), company: 'org' }, { users: USERS, editing: B, original: fromUser(B, ROLES), roles: ROLES, company: pre });
  assert.match(r.errors.company, /actualización del sistema/);
  const grants = companyControl({ ...CAT, organization_option: { enabled: false, code: 'USERADMIN_GRANTS_INCOMPLETE', migration: 'U2_APPLIED' } }, 'U1_APPLIED', B, A);
  assert.match(grants.options[0].reason, /problema de configuración/); assert.doesNotMatch(grants.options[0].reason, /useradmin|provision/);
  assert.equal(companyControl(CAT, 'U1_APPLIED', { ...B, company: { id: 'org', kind: 'organization' } }, A).options[0].disabled, false, 'la asignación actual se conserva');
});

test('empresa: estados que impiden cambiarla', () => {
  assert.match(companyControl({ ...CAT, enabled: false, code: 'U1_MIGRATION_REQUIRED' }, 'U1_PENDING', B, A).reason, /actualización del sistema/);
  assert.match(companyControl({ ...CAT, enabled: false, code: 'C1_MIGRATION_REQUIRED', items: [] }, 'C1_PENDING', B, A).reason, /actualización del sistema.*uso general/);
  assert.match(companyControl({ ...CAT, enabled: false, code: 'USERADMIN_GRANTS_INCOMPLETE' }, 'U1_APPLIED', B, A).reason, /problema de configuración/);
  for (const code of ['U1_MIGRATION_REQUIRED', 'C1_MIGRATION_REQUIRED', 'USERADMIN_GRANTS_INCOMPLETE']) assert.doesNotMatch(companyControl({ ...CAT, enabled: false, code }, 'U1_APPLIED', B, A).reason, /MariaDB|migraci|U1|C1|useradmin|docs\//);
  assert.equal(companyControl(null, 'U1_APPLIED', B, A).enabled, false, 'sin catálogo');
  assert.match(companyControl(CAT, 'UNAVAILABLE', B, A).reason, /recarga/, 'no se leyó la empresa de cada usuario');
  assert.match(companyControl(CAT, 'U1_APPLIED', { ...A, id: 'me' }, { public_id: 'me' }).reason, /otro Master Admin/, 'propia cuenta');
  assert.equal(companyControl(CAT, 'U1_APPLIED', null, A).enabled, true, 'alta');
});

test('empresa: carga, cambios, validación y payload (solo se envía si cambia)', () => {
  const o = fromUser({ ...B, company: { id: CA, name: 'Empresa A', status: 'active' } }, ROLES);
  assert.equal(o.company, CA); assert.equal(fromUser(B, ROLES).company, '', 'sin empresa = uso general');
  assert.deepEqual(changedFields({ ...o, company: CB }, o), ['empresa / contratista']);
  assert.deepEqual(changedFields({ ...o, company: '' }, o), ['empresa / contratista']);
  const ctl = companyControl(CAT, 'U1_APPLIED', B, A);
  assert.equal(validateUser({ ...o, company: CB }, { users: USERS, editing: B, original: o, roles: ROLES, company: ctl }).ok, true);
  assert.match(validateUser({ ...o, company: CI }, { users: USERS, editing: B, original: o, roles: ROLES, company: ctl }).errors.company, /inactiva/);
  assert.match(validateUser({ ...o, company: '44444444-4444-4444-8444-444444444444' }, { users: USERS, editing: B, original: o, roles: ROLES, company: ctl }).errors.company, /ya no está registrada/);
  const off = companyControl({ ...CAT, enabled: false, code: 'U1_MIGRATION_REQUIRED' }, 'U1_PENDING', B, A);
  assert.match(validateUser({ ...o, company: CB }, { users: USERS, editing: B, original: o, roles: ROLES, company: off }).errors.company, /actualización del sistema/);
  assert.equal(validateUser(o, { users: USERS, editing: B, original: o, roles: ROLES, company: off }).errors.company, undefined, 'sin cambio no se valida');
  const me = { public_id: 'b' };
  assert.match(validateUser({ ...o, company: CB }, { users: USERS, editing: B, original: o, me, roles: ROLES }).errors.self, /solo puedes cambiar nombre/, 'propia cuenta');
  assert.equal('company' in userPayload(o, false, o), false, 'sin cambio no se envía');
  assert.equal(userPayload({ ...o, company: CB }, false, o).company, CB);
  assert.equal(userPayload({ ...o, company: '' }, false, o).company, '', 'volver a uso general');
  assert.equal('company' in userPayload({ ...ok }, false, null), false, 'alta en uso general: no se envía');
  assert.equal(userPayload({ ...ok, company: CA }, false, null).company, CA);
});

// Contraseña definitiva (11 dic 2026): ya no hay contraseña temporal en la ficha.
import { PERMANENT_PASSWORD_MIN, PASSWORD_MIN as PW_MIN, permanentPasswordProblem, userPayload as payloadOf } from '../../src/views/usersRoles/userForm.mjs';
test('contraseña: siempre definitiva y sin restricciones de complejidad (11 dic 2026)', () => {
  assert.equal(PERMANENT_PASSWORD_MIN, 1); assert.equal(PW_MIN, 1); assert.equal('pwMode' in emptyUser(), false, 'sin selector de tipo');
  const v = (password, extra = {}) => validateUser({ ...ok, password, ...extra }, { users: USERS, roles: ROLES }).errors.password;
  for (const pw of ['SeguraCompra2026', '1', 'abc', 'Segura123', 'sololetrasaqui', '123456', 'aaaaaaaaaaa1', 'nueva-clave-2026', '   ']) assert.equal(v(pw), undefined, pw);
  assert.match(v('x'.repeat(129)), /máximo 128/);
  assert.match(v('a\u0007b'), /no permitidos/);
  assert.equal(permanentPasswordProblem('juanperez', 'juanperez@x.com'), '', 'puede contener el usuario');
  assert.equal(permanentPasswordProblem('1', 'x@x.com', true), '');
});
test('payload: «permanent» viaja solo si se escribe una contraseña', () => {
  assert.equal(payloadOf({ ...ok }, false).password_mode, 'permanent');
  assert.equal(payloadOf({ ...ok, pwMode: 'temporary' }, false).password_mode, 'permanent', 'nunca se envía «temporary»');
  assert.equal('password_mode' in payloadOf({ ...ok, password: '' }, false), false, 'sin contraseña nueva no se envía');
  assert.equal('password_mode' in payloadOf({ ...ok, access: false }, false), false, 'sin acceso no hay contraseña');
});
