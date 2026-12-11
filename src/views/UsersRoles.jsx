import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Lock, RefreshCw, Loader2, AlertCircle, ChevronLeft, ChevronRight, CheckCircle2, Save, ShieldCheck } from 'lucide-react';
import { allUsers, listRoles, userFunctions, userCompanies, auditEvents, authMe, writeStatus, saveUser as saveUserRequest, userLifecycle, photoUrl, roleWriteStatus, saveRole as saveRoleRequest, deleteRole as deleteRoleRequest, standardRolesPlan, applyStandardRoles } from './usersRoles/api';
import { FUNCTIONS, STATUSES, PHOTO_TYPES, emptyUser, fromUser, validateUser, passwordRequired, credentialActive, changedFields, grantsMasterAdmin, userPayload, saveError, saveDone, companyControl } from './usersRoles/userForm.mjs';
import { emptyRole, fromRole, roleCodeOf, sectionCount, validateRole, changedRoleFields, roleCardInfo, roleDeleteBlock, roleReasonError, roleConfirmProblem, rolePayload, roleDeleteBody, roleDone, roleError, roleKeepKey, STANDARD_REASON, standardLine, standardState, standardConflictText, standardDone, standardConfirmProblem, standardBody } from './usersRoles/roleForm.mjs';
import { lastAccessText, matrixBadge, companyLine, accessPill, toggleAction, toggleBlock, reasonError, deleteBlock as userDeleteBlock, emailConfirmed, lifecycleProblem, lifecycleBody, lifecycleDone, lifecycleError } from './usersRoles/userMatrix.mjs';
import {
  SECTIONS, MASTER, roleAccess, DOC_PERMISSIONS, effectivePermissions, isRoleConfigCode, statusKind, STATUS_LABEL, accessKind, functionsOf, accessSummary,
  filterUsers, initials, localDateTime, utcBounds, moduleLabel, actionLabel, isCritical, actorName, KPI_LABELS, applyKpiFilter, staleAccounts, adminLevel,
} from './usersRoles/model.mjs';

// Usuarios y roles · diseño Grupo Gerez (5 tarjetas) conectado a MariaDB.
// Fuentes (GET, solo Master Admin): /users (todas las páginas), /roles, /users/functions y /audit-events.
// Escritura con la cuenta dedicada useradmin (reautenticación, motivo, If-Match, Idempotency-Key y bitácora):
//  - 10 dic 2026: se retiró de la ficha el bloque «Acceso y rol Master Admin» (AccessPanel, 25 nov 2026) a petición del usuario: la
//    ficha ya asigna o retira el rol Master Admin, el acceso y la contraseña (definitiva desde el 11 dic 2026) con «Guardar usuario».
//  - 9 dic 2026 (autorizado): tarjeta 1 guarda el alta y la actualización — ficha, contraseña TEMPORAL, rol, estatus, acceso,
//    funciones declaradas, permisos por documento y fotografía privada (POST /users y /users/{id}).
//  - 9 dic 2026 (autorizado): BLOQUEAR, ACTIVAR y ELIMINAR (lógico, solo sin historial) desde la matriz (POST /users/{id}/status).
// Roles (10 dic 2026): crear, editar y eliminar con POST/DELETE /roles (motivo, contraseña, If-Match, bitácora); la configuración se
// registra en role_permissions y, desde el 11 dic 2026, el servidor la aplica en todos los módulos (ModuleAccess).
const DASH = '—';
const newKeyFallback = () => ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
const inputCls = 'w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all disabled:bg-slate-50 disabled:text-slate-600';
const filterCls = 'w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-slate-800 font-medium';
const AUDIT_EMPTY = { from: '', to: '', actor: 'all', role: 'all', module: 'all', action: 'all', q: '' };

export function UsersRoles({ onNotify, lang = 'es', language, isEnglish }) {
  const en = Boolean(isEnglish || lang === 'en' || language === 'en');
  const tx = (es, e) => (en ? e : es);
  const notify = (title, message, type = 'info') => { if (typeof onNotify === 'function') onNotify(title, message, type); };
  const LOCK = tx('Guardado en MariaDB habilitado para el alta y la actualización de usuarios (tarjeta 1: ficha, contraseña definitiva, rol, estatus, acceso, funciones, permisos por documento y fotografía), para BLOQUEAR, ACTIVAR y ELIMINAR desde la matriz (eliminar solo procede sin historial) y para crear, editar y eliminar roles (tarjeta 3; eliminar solo roles sin usuarios, que no sean del sistema ni importados), con tu contraseña como confirmación, motivo y bitácora. La configuración de los roles SE APLICA: cada persona ve solo las secciones de su rol y guarda en ellas si el rol tiene «Puede editar registros» (Master Admin conserva todo; un rol sin configuración conserva el menú completo, como antes). «Aplicar los 4 roles del diseño original» (tarjeta 3) deja Administrador, Compras, Operaciones y Consulta como en el sistema original. Los permisos por documento quedan registrados, pero los módulos aún no los evalúan.', 'MariaDB saving is enabled for creating and updating users (card 1), for BLOCK, ACTIVATE and DELETE from the matrix (delete only without history) and for creating, editing and deleting roles (card 3). Role configuration and document permissions are recorded, but other modules do not evaluate them yet.');
  const tabs = [
    { id: 1, emoji: '👥', title: tx('Usuarios', 'Users'), desc: tx('Alta y actualización: ficha, funciones operativas, acceso y rol.', 'Create and update: record, operational functions, access and role.') },
    { id: 2, emoji: '📋', title: tx('Matriz de usuarios', 'Users Matrix'), desc: tx('Consulta y busca las cuentas registradas y su último acceso.', 'View and search registered accounts and their last access.') },
    { id: 3, emoji: '🛡️', title: tx('Roles y permisos', 'Roles and Permissions'), desc: tx('Secciones con acceso efectivo y permisos registrados.', 'Sections with effective access and registered permissions.') },
    { id: 4, emoji: '🔐', title: tx('Resumen de acceso', 'Access Summary'), desc: tx('Estado de cuentas, roles y recomendaciones de seguridad.', 'Account status, roles, and security recommendations.') },
    { id: 5, emoji: '🧾', title: tx('Bitácora de actividad', 'Activity Log'), desc: tx('Quién hizo qué, cuándo, en qué módulo y qué información cambió.', 'Who did what, when, in which module, and what changed.') },
  ];
  const [tab, setTab] = useState(2);
  const [revision, setRevision] = useState(0);

  // ---------- Datos (solo GET) ----------
  const [users, setUsers] = useState({ status: 'loading', error: null, items: [], total: 0 });
  const [roles, setRoles] = useState({ status: 'loading', error: null, items: [] });
  const [fns, setFns] = useState({ status: 'loading', error: null, items: [] });
  const [companies, setCompanies] = useState({ status: 'loading', data: null }); // GET /users/companies (U1)
  useEffect(() => {
    const c = new AbortController();
    setUsers(x => ({ ...x, status: 'loading', error: null }));
    // Avance página por página solo en la primera carga: al recargar (después de guardar) se conserva la lista anterior
    // hasta tener la nueva completa, para que el usuario seleccionado no desaparezca y la ficha no se vacíe a medio camino.
    allUsers(c.signal, (items, total) => { if (!c.signal.aborted) setUsers(x => (x.items.length ? x : { ...x, items, total })); })
      .then(r => { if (!c.signal.aborted) setUsers({ status: 'ready', error: null, ...r }); })
      .catch(e => { if (!c.signal.aborted) setUsers(x => ({ ...x, status: 'error', error: e })); });
    setRoles(x => ({ ...x, status: 'loading', error: null }));
    listRoles(c.signal).then(r => { if (!c.signal.aborted) setRoles({ status: 'ready', error: null, items: r.items || [] }); })
      .catch(e => { if (!c.signal.aborted) setRoles({ status: 'error', error: e, items: [] }); });
    setFns(x => ({ ...x, status: 'loading', error: null }));
    userFunctions(c.signal).then(r => { if (!c.signal.aborted) setFns({ status: 'ready', error: null, items: r.items || [] }); })
      .catch(e => { if (!c.signal.aborted) setFns({ status: 'error', error: e, items: [] }); });
    userCompanies(c.signal).then(r => { if (!c.signal.aborted) setCompanies({ status: 'ready', data: r }); })
      .catch(() => { if (!c.signal.aborted) setCompanies({ status: 'error', data: null }); });
    return () => c.abort();
  }, [revision]);
  const fnById = useMemo(() => new Map(fns.items.map(f => [f.id, f])), [fns.items]);
  const summary = useMemo(() => accessSummary(users.items, fnById), [users.items, fnById]);
  const ready = users.status === 'ready';

  // ---------- Tab 1: ficha ----------
  const [selectedId, setSelectedId] = useState('');
  const sel = users.items.find(u => u.id === selectedId) || null;
  const selFn = functionsOf(fnById.get(selectedId));
  const selPerms = sel ? effectivePermissions(sel, roles.items).filter(c => !isRoleConfigCode(c)) : [];
  const sortedUsers = useMemo(() => [...users.items].sort((a, b) => String(a.name).localeCompare(String(b.name), 'es')), [users.items]);
  const openRecord = id => { setSelectedId(id); setTab(1); };
  const [me, setMe] = useState(null);
  useEffect(() => { const c = new AbortController(); authMe(c.signal).then(r => { if (!c.signal.aborted) setMe(r.user || null); }).catch(() => {}); return () => c.abort(); }, []);
  const [form, setForm] = useState(emptyUser);
  const [original, setOriginal] = useState(null);
  const [tried, setTried] = useState(false);
  const [saveMsg, setSaveMsg] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const photoRef = useRef(null);
  const [ws, setWs] = useState(null); // GET /users/write-status (cuenta useradmin con sus 38 permisos)
  useEffect(() => { const c = new AbortController(); writeStatus(c.signal).then(r => { if (!c.signal.aborted) setWs(r); }).catch(() => {}); return () => c.abort(); }, [revision]);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false); // tras un alta: formulario limpio y bloqueado hasta «Limpiar» o elegir un usuario
  const pending = useRef(null); // { sig, key } — misma clave al reintentar la misma operación
  const savedVersion = useRef(null); // { id, version } tras actualizar: la ficha conserva lo guardado hasta que la lista traiga esa versión
  useEffect(() => { // load the selected user (update mode) or a clean form (new capture)
    const w = savedVersion.current;
    if (w && sel && w.id === sel.id && Number(sel.version) < Number(w.version)) return; // la lista aún trae la versión anterior
    savedVersion.current = null;
    const next = sel ? fromUser(sel, roles.items, fnById.get(sel.id)) : emptyUser();
    if (!sel && !next.role) next.role = '';
    setForm(next); setOriginal(sel ? next : null); setTried(false); pending.current = null;
    if (sel) setLocked(false);
    if (photoRef.current) photoRef.current.value = '';
  }, [selectedId, sel?.id, sel?.version, roles.items, fnById]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSaveMsg(null); }, [selectedId]);
  useEffect(() => { if (!form.photo) { setPhotoPreview(''); return undefined; } const u = URL.createObjectURL(form.photo); setPhotoPreview(u); return () => URL.revokeObjectURL(u); }, [form.photo]);
  const storedPhoto = sel?.photo && form.photoStored && !form.removePhoto && !form.photo ? photoUrl(sel.id, sel.version) : '';
  const company = useMemo(() => (companies.status === 'loading' ? null : companyControl(companies.data, users.status === 'ready' ? users.companies : null, sel, me, en)), [companies, users.status, users.companies, sel, me, en]);
  const fv = useMemo(() => validateUser(form, { users: users.items, editing: sel, original, me, activeAdmins: summary.activeAdmins, roles: roles.items, company }, en), [form, users.items, sel, original, me, summary.activeAdmins, roles.items, company, en]);
  const needDistinct = grantsMasterAdmin(form, sel);
  const setF = (k, v) => { setForm(f => ({ ...f, [k]: v })); setSaveMsg(null); };
  const setNested = (group, k, v) => { setForm(f => ({ ...f, [group]: { ...f[group], [k]: v } })); setSaveMsg(null); };
  const newCapture = () => { setSelectedId(''); setForm(emptyUser()); setOriginal(null); setTried(false); setSaveMsg(null); setLocked(false); pending.current = null; if (photoRef.current) photoRef.current.value = ''; };
  const pickPhoto = file => { setForm(f => ({ ...f, photo: file || null, removePhoto: false })); setSaveMsg(null); };
  const removePhoto = () => { setForm(f => (f.photo ? { ...f, photo: null } : { ...f, removePhoto: f.photoStored })); setSaveMsg(null); if (photoRef.current) photoRef.current.value = ''; };
  // «Guardar usuario» saves directly (10 dic 2026, authorized by the user): no confirmation panel, no administrator password and no
  // reason. The server still requires the Master Admin session, CSRF, If-Match (updates) and Idempotency-Key, and records the save
  // in the activity log with an automatic reason. A new Master Admin still needs the «different person» checkbox of the form.
  const saveUser = async () => {
    if (locked || busy) return;
    if (sel && !changedFields(form, original, en).length) { setTried(false); setSaveMsg({ kind: 'info', text: tx('No hay cambios que guardar.', 'There are no changes to save.') }); return; }
    setTried(true);
    if (!fv.ok) { setSaveMsg({ kind: 'error', text: fv.first }); notify(tx('Usuario incompleto', 'Incomplete user'), fv.first, 'warning'); return; }
    if (ws && !ws.enabled) { setSaveMsg({ kind: 'error', text: tx('El guardado de usuarios no está habilitado en este equipo (ver el aviso de arriba). No se envió nada.', 'User saving is not enabled on this computer. Nothing was sent.') }); return; }
    const payload = userPayload(form, needDistinct, original);
    const fields = sel ? changedFields(form, original, en) : [];
    const photo = form.photo || null;
    const sig = JSON.stringify([sel?.id || '', sel?.version || 0, payload, photo ? [photo.name, photo.size, photo.lastModified] : null, form.password]);
    if (!pending.current || pending.current.sig !== sig) pending.current = { sig, key: crypto.randomUUID ? crypto.randomUUID() : newKeyFallback() };
    setBusy(true); setSaveMsg({ kind: 'info', text: tx('Guardando en MariaDB…', 'Saving in MariaDB…') });
    let res;
    try { res = await saveUserRequest({ id: sel?.id || '', version: sel?.version, key: pending.current.key, payload, photo }); }
    catch (e) { res = { ok: false, status: 0, data: { error: { message: e.message } } }; }
    finally { setBusy(false); }
    if (res.ok) {
      pending.current = null;
      const out = res.data; const text = saveDone(out, en, fields);
      notify(out.action === 'create' ? tx('Usuario registrado', 'User recorded') : tx('Usuario actualizado', 'User updated'), text, 'success');
      setTried(false);
      if (out.action === 'create') { setSelectedId(''); setForm(emptyUser()); setOriginal(null); setLocked(true); if (photoRef.current) photoRef.current.value = ''; }
      else if (sel && out.version) { savedVersion.current = { id: sel.id, version: out.version }; setOriginal(form); } // sin parpadeo con datos anteriores
      setSaveMsg({ kind: 'ok', text });
      setRevision(r => r + 1);
      if (out.id && out.id === me?.public_id) window.dispatchEvent(new Event('sf-session-user-changed')); // barra lateral: nombre y fotografía
      return;
    }
    const er = res.data?.error || {};
    if (res.status && !['IDEMPOTENCY_IN_PROGRESS'].includes(er.code)) pending.current = null; // sin respuesta: misma clave al reintentar
    if (er.code === 'STALE_VERSION') setRevision(r => r + 1);
    const [tone, text] = saveError(res.status, er.code, er.message, en);
    setSaveMsg({ kind: tone === 'danger' ? 'error' : 'warn', text, field: er.field });
    notify(tx('No se guardó el usuario', 'User not saved'), text, 'warning');
  };

  const saveMsgEl = saveMsg ? <p role={saveMsg.kind === 'error' ? 'alert' : 'status'} data-testid="user-save-msg" data-kind={saveMsg.kind} className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${saveMsg.kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : saveMsg.kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : saveMsg.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>{saveMsg.kind === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}<span>{saveMsg.text}</span></p> : null;

  // ---------- Tab 2: matriz ----------
  const [term, setTerm] = useState('');
  const [kpi, setKpi] = useState(''); // filtro exacto abierto desde la tarjeta 4
  const openKpi = key => { setKpi(key); setTerm(''); setTab(2); };
  const [act, setAct] = useState(null); // { kind: 'toggle' | 'delete', user }
  const [actReason, setActReason] = useState(''); const [actTyped, setActTyped] = useState(''); const [actPw, setActPw] = useState(''); const [actTried, setActTried] = useState(false);
  const [actMsg, setActMsg] = useState(null); const [actBusy, setActBusy] = useState(false); const [matrixMsg, setMatrixMsg] = useState(null);
  const actPending = useRef(null); // misma Idempotency-Key al reintentar la MISMA acción
  const openAct = (kind, user) => { setAct({ kind, user }); setActReason(''); setActTyped(''); setActPw(''); setActTried(false); setActMsg(null); actPending.current = null; };
  const closeAct = () => { if (!actBusy) { setAct(null); setActPw(''); actPending.current = null; } };
  const confirmAct = async () => {
    if (!act || actBusy) return;
    setActTried(true);
    const u = act.user;
    if (act.kind === 'toggle' ? toggleBlock(u, { me, activeAdmins: summary.activeAdmins }, en) : userDeleteBlock(u, fnById.get(u.id), { me }, en)) return;
    const problem = lifecycleProblem(act.kind, u, { reason: actReason, password: actPw, typed: actTyped }, en);
    if (problem) { setActMsg(problem === reasonError(actReason, en) ? null : { kind: 'error', text: problem }); return; } // el motivo se señala bajo su campo
    if (ws && !ws.enabled) { setActMsg({ kind: 'error', text: tx('La administración de usuarios no está habilitada en este equipo (ver el aviso de la tarjeta Usuarios). No se envió nada.', 'User administration is not enabled on this computer. Nothing was sent.') }); return; }
    const data = lifecycleBody(act.kind, u, { reason: actReason, password: actPw, typed: actTyped });
    const sig = JSON.stringify([u.id, u.version, { ...data, actor_password: '' }]);
    if (!actPending.current || actPending.current.sig !== sig) actPending.current = { sig, key: crypto.randomUUID ? crypto.randomUUID() : newKeyFallback() };
    setActBusy(true); setActMsg({ kind: 'info', text: tx('Guardando en MariaDB…', 'Saving in MariaDB…') });
    let res;
    try { res = await userLifecycle({ id: u.id, version: u.version, key: actPending.current.key, data }); }
    catch (e) { res = { ok: false, status: 0, data: { error: { message: e.message } } }; }
    finally { setActBusy(false); setActPw(''); } // la contraseña del administrador nunca se conserva
    if (res.ok) {
      const text = lifecycleDone(res.data, en);
      actPending.current = null; setAct(null);
      if (res.data.action === 'delete' && selectedId === u.id) setSelectedId('');
      setMatrixMsg({ kind: 'ok', text });
      notify({ block: tx('Usuario bloqueado', 'User blocked'), activate: tx('Usuario activado', 'User activated'), delete: tx('Usuario eliminado', 'User deleted') }[res.data.action], text, 'success');
      setRevision(r => r + 1);
      return;
    }
    const code = res.data?.error?.code;
    if (res.status === 404 || code === 'STALE_VERSION') setRevision(r => r + 1);
    if (!['REAUTH_FAILED', 'TOO_MANY_ATTEMPTS', 'IDEMPOTENCY_IN_PROGRESS'].includes(code) && res.status !== 0 && res.status < 500) actPending.current = null;
    setActMsg({ kind: 'error', text: lifecycleError(res, en), history: res.data?.error?.history });
  };
  const shown = useMemo(() => applyKpiFilter(filterUsers(users.items, term, fnById, en), kpi, fnById), [users.items, term, fnById, en, kpi]);
  const stale = useMemo(() => staleAccounts(users.items), [users.items]);

  // ---------- Tab 3: roles (crear, editar o eliminar; guardado en MariaDB desde el 10 dic 2026) ----------
  const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : newKeyFallback());
  const [roleCode, setRoleCode] = useState('');
  const role = roles.items.find(r => r.code === roleCode) || null;
  const [rf, setRf] = useState(() => emptyRole());
  const [rOrig, setROrig] = useState(null);
  const [rTried, setRTried] = useState(false); const [rMsg, setRMsg] = useState(null);
  const [rConfirm, setRConfirm] = useState(null); // { reason, password } — la contraseña solo vive en memoria
  const [rBusy, setRBusy] = useState(false);
  const [rLocked, setRLocked] = useState(false); // tras un alta: formulario limpio y bloqueado hasta «Nuevo rol», «Limpiar» o «Editar»
  const rPending = useRef(null); // { sig, key } — misma Idempotency-Key al reintentar la MISMA operación
  const rPrev = useRef('');
  const [rws, setRws] = useState(null); // GET /roles/write-status (cuenta useradmin con sus 44 permisos)
  useEffect(() => { const c = new AbortController(); roleWriteStatus(c.signal).then(r => { if (!c.signal.aborted) setRws(r); }).catch(() => {}); return () => c.abort(); }, [revision]);
  // Los 4 roles del diseño original (11 dic 2026): plan del servidor (qué rol corresponde a cada uno y qué cambia) y aplicación con
  // motivo y contraseña; If-Match = versión del plan mostrado, la misma Idempotency-Key al reintentar la MISMA aplicación.
  const [std, setStd] = useState({ status: 'loading', data: null, error: null });
  useEffect(() => {
    if (tab !== 3) return undefined;
    const c = new AbortController();
    standardRolesPlan(c.signal).then(d => { if (!c.signal.aborted) setStd({ status: 'ready', data: d, error: null }); })
      .catch(e => { if (!c.signal.aborted) setStd({ status: 'error', data: null, error: e }); });
    return () => c.abort();
  }, [tab, revision]);
  const [stdC, setStdC] = useState(null); // { reason, password } — la contraseña solo vive en memoria
  const [stdMsg, setStdMsg] = useState(null); const [stdBusy, setStdBusy] = useState(false); const stdPending = useRef(null);
  useEffect(() => { // rol elegido (o recargado tras guardar) → formulario; el aviso solo se limpia al cambiar de rol
    const changed = rPrev.current !== roleCode; rPrev.current = roleCode;
    const next = role ? fromRole(role) : emptyRole(); setRf(next); setROrig(role ? next : null); setRTried(false); setRConfirm(null); rPending.current = null;
    if (changed) setRMsg(null);
  }, [roleCode, role?.code, role?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const rv = useMemo(() => validateRole(rf, { roles: roles.items, editing: role }, en), [rf, roles.items, role, en]);
  const setR = (k, v) => { setRf(f => ({ ...f, [k]: v })); setRMsg(null); };
  const setSection = (k, v) => { setRf(f => ({ ...f, sections: { ...f.sections, [k]: v } })); setRMsg(null); };
  const resetRole = withDefaults => { setRoleCode(''); setRf(emptyRole(withDefaults)); setROrig(null); setRTried(false); setRMsg(null); setRConfirm(null); setRLocked(false); rPending.current = null; };
  const newRole = () => resetRole(true);
  const clearRole = () => resetRole(false);
  const editRole = code => { setRoleCode(code); setRLocked(false); setCatalogMsg(null); };
  const roleWritesOff = tx('El guardado de roles no está habilitado en este equipo (ver el aviso de la tarjeta). No se envió nada.', 'Role saving is not enabled on this computer. Nothing was sent.');
  const saveRole = () => {
    if (rLocked || rBusy) return;
    if (role && !changedRoleFields(rf, rOrig, en).length) { setRTried(false); setRConfirm(null); setRMsg({ kind: 'info', text: tx('No hay cambios que guardar.', 'There are no changes to save.') }); return; }
    setRTried(true);
    if (!rv.ok) { setRConfirm(null); setRMsg({ kind: 'error', text: rv.first }); notify(tx('Rol incompleto', 'Incomplete role'), rv.first, 'warning'); return; }
    if (rws && !rws.enabled) { setRMsg({ kind: 'error', text: roleWritesOff }); return; }
    setRMsg(null); setRConfirm(c => c || { reason: '', password: '' });
  };
  const setRC = (k, v) => { setRConfirm(c => ({ ...c, [k]: v })); setRMsg(null); };
  const doSaveRole = async () => {
    if (rBusy || !rConfirm) return;
    const problem = roleConfirmProblem(rConfirm, en);
    if (problem) { setRMsg({ kind: 'error', text: problem }); return; }
    const data = rolePayload(rf, rConfirm);
    const sig = JSON.stringify([role?.code || '', role?.version || '', { ...data, actor_password: '' }]);
    if (!rPending.current || rPending.current.sig !== sig) rPending.current = { sig, key: newKey() };
    setRBusy(true); setRMsg({ kind: 'info', text: tx('Guardando en MariaDB…', 'Saving in MariaDB…') });
    let res;
    try { res = await saveRoleRequest({ code: role?.code || '', version: role?.version, key: rPending.current.key, data }); }
    catch (e) { res = { ok: false, status: 0, data: { error: { message: e.message } } }; }
    finally { setRBusy(false); }
    setRConfirm(c => (c ? { ...c, password: '' } : c)); // la contraseña del administrador nunca se conserva
    if (res.ok) {
      rPending.current = null;
      const out = res.data; const text = roleDone(out, en);
      notify(out.action === 'create' ? tx('Rol registrado', 'Role recorded') : tx('Rol actualizado', 'Role updated'), text, 'success');
      setRConfirm(null); setRTried(false);
      if (out.action === 'create') { setRf(emptyRole(false)); setROrig(null); setRLocked(true); }
      setRMsg({ kind: 'ok', text });
      setRevision(r => r + 1);
      return;
    }
    const code = res.data?.error?.code;
    if (!roleKeepKey(res)) rPending.current = null;
    if (res.status === 404 || code === 'STALE_VERSION') setRevision(r => r + 1);
    const text = roleError(res, en);
    setRMsg({ kind: 'error', text }); notify(tx('No se guardó el rol', 'Role not saved'), text, 'warning');
  };
  const openStd = () => { setStdMsg(null); setStdC({ reason: tx(STANDARD_REASON[0], STANDARD_REASON[1]), password: '' }); stdPending.current = null; };
  const doStd = async () => {
    if (stdBusy || !stdC || !std.data) return;
    const problem = standardConfirmProblem(stdC, en);
    if (problem) { setStdMsg({ kind: 'error', text: problem }); return; }
    if (rws && !rws.enabled) { setStdMsg({ kind: 'error', text: roleWritesOff }); return; }
    const data = standardBody(stdC);
    const sig = JSON.stringify([std.data.version, { ...data, actor_password: '' }]);
    if (!stdPending.current || stdPending.current.sig !== sig) stdPending.current = { sig, key: newKey() };
    setStdBusy(true); setStdMsg({ kind: 'info', text: tx('Aplicando en MariaDB…', 'Applying in MariaDB…') });
    let res;
    try { res = await applyStandardRoles({ version: std.data.version, key: stdPending.current.key, data }); }
    catch (e) { res = { ok: false, status: 0, data: { error: { message: e.message } } }; }
    finally { setStdBusy(false); }
    setStdC(c => (c ? { ...c, password: '' } : c)); // la contraseña del administrador nunca se conserva
    if (res.ok) {
      stdPending.current = null; setStdC(null);
      const text = standardDone(res.data, en);
      setStdMsg({ kind: 'ok', text }); notify(tx('Roles aplicados', 'Roles applied'), text, 'success');
      setRevision(r => r + 1);
      return;
    }
    const code = res.data?.error?.code;
    if (!roleKeepKey(res)) stdPending.current = null;
    if (['STALE_VERSION', 'STANDARD_ROLE_CONFLICT', 'NO_CHANGES'].includes(code)) { setStdC(null); setRevision(r => r + 1); }
    const text = roleError(res, en);
    setStdMsg({ kind: 'error', text }); notify(tx('No se aplicaron los roles', 'Roles not applied'), text, 'warning');
  };
  // Eliminar (catálogo): motivo, contraseña y nombre exacto; el servidor vuelve a comprobar sistema, importado y usuarios asignados.
  const [rDel, setRDel] = useState(null); const [rTyped, setRTyped] = useState(''); const [rDelMsg, setRDelMsg] = useState(null);
  const [rDelReason, setRDelReason] = useState(''); const [rDelPw, setRDelPw] = useState(''); const [rDelTried, setRDelTried] = useState(false); const [rDelBusy, setRDelBusy] = useState(false);
  const rDelPending = useRef(null);
  const [catalogMsg, setCatalogMsg] = useState(null);
  const [rDelInUse, setRDelInUse] = useState(null); // usuarios que informó el servidor (409 ROLE_IN_USE) mientras se recarga el catálogo
  useEffect(() => { setRDelInUse(null); }, [roles.items]);
  const rDelFound = rDel ? roles.items.find(r => r.code === rDel.code) || rDel : null; // versión y usuarios vigentes tras recargar
  const rDelLive = rDelFound && rDelInUse && rDelInUse.code === rDelFound.code ? { ...rDelFound, users: Math.max(Number(rDelFound.users) || 0, rDelInUse.users) } : rDelFound;
  const openRoleDel = r => { setRDel(r); setRTyped(''); setRDelReason(''); setRDelPw(''); setRDelTried(false); setRDelMsg(null); setRDelInUse(null); rDelPending.current = null; };
  const closeRoleDel = () => { if (!rDelBusy) { setRDel(null); setRDelPw(''); rDelPending.current = null; } };
  const confirmRoleDel = async () => {
    const r = rDelLive;
    if (!r || rDelBusy || roleDeleteBlock(r, en)) return;
    setRDelTried(true);
    const problem = roleConfirmProblem({ reason: rDelReason, password: rDelPw, typed: rTyped, role: r }, en);
    if (problem) { setRDelMsg(problem === roleReasonError(rDelReason, en) ? null : { kind: 'error', text: problem }); return; } // el motivo se señala bajo su campo
    if (rws && !rws.enabled) { setRDelMsg({ kind: 'error', text: roleWritesOff }); return; }
    const data = roleDeleteBody({ reason: rDelReason, password: rDelPw, typed: rTyped });
    const sig = JSON.stringify([r.code, r.version, { ...data, actor_password: '' }]);
    if (!rDelPending.current || rDelPending.current.sig !== sig) rDelPending.current = { sig, key: newKey() };
    setRDelBusy(true); setRDelMsg({ kind: 'info', text: tx('Eliminando en MariaDB…', 'Deleting in MariaDB…') });
    let res;
    try { res = await deleteRoleRequest({ code: r.code, version: r.version, key: rDelPending.current.key, data }); }
    catch (e) { res = { ok: false, status: 0, data: { error: { message: e.message } } }; }
    finally { setRDelBusy(false); setRDelPw(''); } // la contraseña del administrador nunca se conserva
    if (res.ok) {
      const text = roleDone(res.data, en);
      rDelPending.current = null; setRDel(null);
      if (roleCode === r.code) resetRole(true);
      setCatalogMsg({ kind: 'ok', text });
      notify(tx('Rol eliminado', 'Role deleted'), text, 'success');
      setRevision(x => x + 1);
      return;
    }
    const code = res.data?.error?.code;
    if (code === 'ROLE_IN_USE' && Number(res.data?.error?.users) > 0) setRDelInUse({ code: r.code, users: Number(res.data.error.users) });
    if (res.status === 404 || ['STALE_VERSION', 'ROLE_IN_USE', 'SYSTEM_ROLE', 'ROLE_IMPORTED'].includes(code)) setRevision(x => x + 1);
    if (!roleKeepKey(res)) rDelPending.current = null;
    setRDelMsg({ kind: 'error', text: roleError(res, en) });
  };

  // ---------- Tab 5: bitácora (paginada en el servidor) ----------
  const [af, setAf] = useState(AUDIT_EMPTY);
  const [aq, setAq] = useState('');
  const [apage, setApage] = useState(1);
  const [audit, setAudit] = useState({ status: 'idle', error: null, data: null });
  useEffect(() => { const t = setTimeout(() => { if (af.q.trim() !== aq) { setAq(af.q.trim()); setApage(1); } }, 350); return () => clearTimeout(t); }, [af.q]); // eslint-disable-line react-hooks/exhaustive-deps
  const auditRangeInvalid = !!(af.from && af.to && af.from > af.to);
  useEffect(() => {
    if (tab !== 5 || auditRangeInvalid) return undefined;
    const c = new AbortController();
    const b = utcBounds(af.from, af.to);
    setAudit(x => ({ ...x, status: 'loading', error: null }));
    auditEvents({ page: apage, page_size: 25, from: b.from, to: b.to, actor: af.actor, role: af.role, module: af.module, action: af.action, q: aq }, c.signal)
      .then(d => { if (!c.signal.aborted) setAudit({ status: 'ready', error: null, data: d }); })
      .catch(e => { if (!c.signal.aborted) setAudit(x => ({ ...x, status: 'error', error: e })); });
    return () => c.abort();
  }, [tab, apage, af.from, af.to, af.actor, af.role, af.module, af.action, aq, revision, auditRangeInvalid]);
  const setFilter = (k, v) => { setAf(x => ({ ...x, [k]: v })); if (k !== 'q') setApage(1); };
  const ad = audit.data;
  const aLast = Math.max(1, Math.ceil((ad?.total || 0) / 25));
  const roleByUser = useMemo(() => new Map(users.items.map(u => [u.id, (u.roles || []).join(', ')])), [users.items]);

  const Err = ({ e }) => (e ? <p role="alert" className="text-xs text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4 shrink-0" />{e.message}</p> : null);
  const statusPill = u => { const k = statusKind(u); return <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-black ${k === 'blocked' ? 'bg-rose-50 text-rose-700 border border-rose-200' : k === 'active' ? 'bg-blue-50 text-blue-800 border border-blue-200' : 'bg-slate-100 text-slate-600 border border-slate-200'}`} title={u.status}>{STATUS_LABEL[k][en ? 1 : 0]}</span>; };
  const accessText = u => ({ enabled: [tx('Acceso habilitado', 'Access enabled'), 'text-emerald-600'], pending: [tx('Acceso habilitado · credencial pendiente de activación', 'Access enabled · credential pending activation'), 'text-amber-600'], none: [tx('Sin acceso al sistema', 'No system access'), 'text-slate-400'] }[accessKind(u)]);
  const fnBadges = id => { const f = functionsOf(fnById.get(id), users.items.find(u => u.id === id)); const list = [f.buyer && [tx('🛒 Comprador', '🛒 Buyer'), 'bg-blue-50 text-blue-700 border-blue-200/60', f.buyerDocs], f.preparer && [tx('✍️ Preparó / Revisó', '✍️ Prepared / Reviewed'), 'bg-purple-50 text-purple-700 border-purple-200/60', f.preparerDocs], f.authorizer && [tx('✅ Autorizó', '✅ Authorized'), 'bg-emerald-50 text-emerald-700 border-emerald-200/60', f.authorizerDocs]].filter(Boolean);
    return list.length ? list.map(([label, cls, n]) => <span key={label} title={n ? tx(`Observado en ${n} documento(s)`, `Observed in ${n} document(s)`) : tx('Declarada en la ficha del usuario', 'Declared in the user record')} className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black border whitespace-nowrap ${cls}`}>{label}</span>) : <span className="text-[10px] text-slate-400 italic">{tx('Sin funciones observadas', 'No observed functions')}</span>; };

  return <div className="space-y-6">
    {/* CABECERA */}
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div><h2 className="text-xl font-extrabold text-slate-900 tracking-tight">{tx('Usuarios y Roles', 'Users and Roles')}</h2><p className="text-xs text-slate-500 mt-0.5">{tx('Trámites Aduanales Gerez S.C. · Administración de usuarios, asignación de permisos y control de acceso.', 'Trámites Aduanales Gerez S.C. · User management, permission assignment, and access control.')}</p></div>
      <div className="flex items-center gap-2">
        <span className="px-3 py-1 bg-emerald-50 text-emerald-700 font-bold text-[10px] rounded-full border border-emerald-200">{tx('Fuente: MariaDB', 'Source: MariaDB')}</span>
        <button type="button" onClick={() => setRevision(n => n + 1)} className="px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-2"><RefreshCw className="w-3.5 h-3.5" />{tx('Actualizar', 'Refresh')}</button>
      </div>
    </div>

    {/* GRID DE TARJETAS */}
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {tabs.map(c => { const active = tab === c.id; return <button key={c.id} type="button" aria-pressed={active} onClick={() => setTab(c.id)}
        className={`text-left p-6 rounded-2xl cursor-pointer transition-all duration-300 transform ${active ? 'bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 text-white shadow-lg shadow-indigo-500/20 scale-[1.01]' : 'bg-white text-slate-900 border border-slate-200/80 hover:border-blue-400 hover:shadow-[0_0_15px_rgba(59,130,246,0.25)] hover:-translate-y-1'}`}>
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-lg mb-4 transition-colors ${active ? 'bg-white/20 backdrop-blur-md' : 'bg-blue-50/80'}`}>{c.emoji}</div>
        <h3 className={`text-sm font-extrabold tracking-tight ${active ? 'text-white' : 'text-slate-900'}`}>{c.title}</h3>
        <p className={`text-xs mt-1 leading-relaxed ${active ? 'text-blue-100' : 'text-slate-500'}`}>{c.desc}</p>
      </button>; })}
    </div>

    <div data-testid="users-lock" className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 flex items-start gap-2 text-[11px] text-blue-900"><ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" /><span>{LOCK}</span></div>
    {ws && !ws.enabled && <p role="alert" data-testid="users-write-status" data-code={ws.code} className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[11px] text-amber-900">⚠️ {ws.code === 'USERADMIN_GRANTS_INCOMPLETE'
      ? tx(`El guardado de usuarios aún no está habilitado: a la cuenta supplyflow_useradmin_local le faltan ${ws.missing_grants.length} de ${ws.expected_grants} permisos. Vuelve a ejecutar «provision» de useradmin-db-tools (docs/usuarios/ALTA_USUARIOS.md). Mientras tanto la ficha solo valida.`, `User saving is not enabled yet: the useradmin account is missing ${ws.missing_grants.length} of ${ws.expected_grants} privileges.`)
      : ws.code === 'USER_PHOTO_STORAGE_UNAVAILABLE' ? tx('El almacenamiento privado de fotografías de la API no admite escritura. Revisa el volumen supplyflow_api_writable.', 'The API private photo storage is not writable.')
        : tx('El guardado de usuarios no está habilitado en este equipo: la API se inició sin la cuenta supplyflow_useradmin_local (overlay compose.supply-useradmin.yml y su secreto). Pasos: docs/usuarios/ALTA_USUARIOS.md.', 'User saving is not enabled on this computer.')}</p>}
    <Err e={users.error} /><Err e={roles.error} /><Err e={fns.error} />
    {users.status === 'loading' && <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />{tx(`Consultando usuarios en MariaDB… ${users.items.length}${users.total ? ` de ${users.total}` : ''}`, `Loading users from MariaDB… ${users.items.length}${users.total ? ` of ${users.total}` : ''}`)}</p>}

    {/* 1. USUARIOS · alta y actualización (se valida; guardar requiere endpoint de escritura autorizado) */}
    {tab === 1 && <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5" data-testid="user-form">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
        <div><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Alta y actualización de usuarios', 'Create and update users')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Registra usuarios y personal operativo en MariaDB. La contraseña (definitiva) solo es obligatoria cuando se habilita el acceso al sistema.', 'Register users and operational staff in MariaDB. The (permanent) password is only required when system access is enabled.')}</p></div>
        <span className={`px-3 py-1 text-[10.5px] font-black rounded-full border shrink-0 ${sel ? 'bg-purple-50 text-purple-800 border-purple-200' : 'bg-blue-50 text-blue-900 border-blue-100'}`}>{sel ? tx('Actualizar usuario', 'Update user') : tx('Nuevo usuario', 'New user')}</span>
      </div>
      {sel ? <div data-testid="user-mode" className="flex items-center gap-3 p-4 rounded-2xl border border-purple-200 bg-purple-50/60 text-xs font-black text-purple-900"><span className="w-5 h-5 rounded-full bg-gradient-to-br from-purple-400 to-purple-600 shadow-inner shrink-0" />{tx(`Modo actualización: ${sel.name} (${sel.email}). Modifica la información y presiona Guardar.`, `Update mode: ${sel.name} (${sel.email}). Edit the information and press Save.`)}</div>
        : locked ? <div data-testid="user-mode" data-locked="true" className="flex items-center gap-3 p-4 rounded-2xl border border-slate-200 bg-slate-50 text-xs font-black text-slate-700"><Lock className="w-4 h-4 shrink-0" />{tx('Alta guardada. El formulario quedó limpio y bloqueado: pulsa «Limpiar» para una nueva captura o elige un usuario para actualizarlo.', 'Record saved. The form was cleared and locked: press "Clear" for a new capture or pick a user to update.')}</div>
        : <div data-testid="user-mode" className="flex items-center gap-3 p-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 text-xs font-black text-emerald-900"><span className="w-5 h-5 rounded-full bg-gradient-to-br from-emerald-300 to-emerald-600 shadow-inner shrink-0" />{tx('Modo nueva captura activo. Completa la información y presiona Guardar. Al terminar, el formulario se limpiará y bloqueará.', 'New capture mode active. Fill in the information and press Save. When finished, the form will be cleared and locked.')}</div>}
      <label className="block"><span className="block text-[11px] font-bold text-slate-600 mb-1">{tx('Actualizar un usuario registrado (opcional)', 'Update a registered user (optional)')}</span>
        <select aria-label={tx('Seleccionar usuario', 'Select user')} value={selectedId} onChange={e => setSelectedId(e.target.value)} disabled={!ready} className={inputCls}><option value="">{ready ? tx('— Nueva captura —', '— New capture —') : tx('Cargando…', 'Loading…')}</option>{sortedUsers.map(u => <option key={u.id} value={u.id}>{u.name} · {u.email}</option>)}</select></label>

      <fieldset disabled={locked || busy} className="space-y-5 min-w-0 disabled:opacity-60">
      <div className="p-4 sm:p-5 border border-dashed border-slate-300 rounded-2xl bg-slate-50/40 flex flex-col sm:flex-row items-start gap-4">
        <div data-testid="user-photo" data-source={photoPreview ? 'new' : storedPhoto ? 'stored' : 'none'} className="w-24 h-24 bg-white border border-slate-200 rounded-2xl flex items-center justify-center text-xs font-black text-slate-500 shrink-0 overflow-hidden shadow-2xs">{photoPreview || storedPhoto ? <img src={photoPreview || storedPhoto} alt={photoPreview ? tx('Vista previa de la fotografía', 'Photo preview') : tx('Fotografía registrada', 'Recorded photo')} className="w-full h-full object-cover" /> : (form.name ? initials(form.name) : 'SF')}</div>
        <div className="space-y-2 flex-1 min-w-0 w-full">
          <span className="block text-xs font-black text-slate-900">{tx('Fotografía del personal', 'Staff photo')}</span>
          <input ref={photoRef} type="file" aria-label={tx('Fotografía del personal', 'Staff photo')} accept={PHOTO_TYPES.join(',')} onChange={e => pickPhoto(e.target.files?.[0])} className="block w-full text-sm text-slate-700 bg-white border border-slate-200 rounded-xl px-2 py-2 file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border file:border-slate-300 file:bg-slate-50 file:text-slate-700 file:font-semibold" />
          <p className="text-[10px] text-slate-500">{tx('Se mostrará en la matriz y, para el usuario que inició sesión, debajo del logotipo y nombre del sistema. PNG, JPG o WebP, máximo 2 MB; se guarda en el almacenamiento privado de la API.', 'It will be shown in the matrix and, for the signed-in user, below the system logo and name. PNG, JPG or WebP, maximum 2 MB; stored in the API private storage.')}</p>
          {form.removePhoto && <p data-testid="photo-remove-note" className="text-[10.5px] text-rose-700 font-semibold">{tx('La fotografía registrada se quitará al guardar (el archivo se conserva en el historial).', 'The recorded photo will be removed on save (the file is kept in the history).')}</p>}
          {tried && fv.errors.photo && <p role="alert" className="text-[10.5px] text-rose-600 font-semibold">{fv.errors.photo}</p>}
          <span className="inline-block text-xs font-black"><button type="button" onClick={removePhoto} disabled={!form.photo && !(form.photoStored && !form.removePhoto)} className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl shadow-md shadow-rose-600/20 disabled:opacity-40 disabled:cursor-not-allowed">{tx('Eliminar fotografía', 'Remove photo')}</button></span>
        </div>
      </div>

      {(() => { const lbl = (t, req, k, child, help) => <label className="block"><span className="block text-xs font-black text-slate-900 mb-1.5">{t}{req ? ' *' : ''}</span>{child}{help && <span className="block text-[10px] text-slate-500 mt-1">{help}</span>}{tried && fv.errors[k] && <span role="alert" className="block text-[10.5px] text-rose-600 font-semibold mt-1">{fv.errors[k]}</span>}</label>;
        const ctl = k => `w-full px-3.5 py-3 bg-white border rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all disabled:bg-slate-50 disabled:text-slate-400 ${tried && fv.errors[k] ? 'border-rose-400' : 'border-slate-300'}`;
        const pwReq = passwordRequired(form, sel);
        return <div className="space-y-4">
          {lbl(tx('Nombre completo', 'Full name'), true, 'name', <input type="text" aria-label={tx('Nombre completo', 'Full name')} value={form.name} maxLength={255} onChange={e => setF('name', e.target.value)} autoComplete="off" className={ctl('name')} />)}
          {lbl(tx('Usuario / correo', 'Username / email'), true, 'email', <input type="email" aria-label={tx('Usuario / correo', 'Username / email')} value={form.email} maxLength={254} onChange={e => setF('email', e.target.value)} autoComplete="off" className={ctl('email')} />)}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {lbl(tx('Puesto de trabajo', 'Job title'), true, 'position', <input type="text" aria-label={tx('Puesto de trabajo', 'Job title')} value={form.position} maxLength={255} placeholder={tx('Ej. Gerente de Compras', 'E.g. Purchasing Manager')} onChange={e => setF('position', e.target.value)} className={ctl('position')} />)}
            {lbl(tx('Teléfono', 'Phone'), false, 'phone', <input type="tel" aria-label={tx('Teléfono', 'Phone')} value={form.phone} maxLength={80} placeholder={tx('Ej. +52 833 000 0000', 'E.g. +52 833 000 0000')} onChange={e => setF('phone', e.target.value)} className={ctl('phone')} />)}
          </div>
          {lbl(tx('Empresa / contratista', 'Company / contractor'), false, 'company', <select aria-label={tx('Empresa / contratista', 'Company / contractor')} data-testid="company-select" value={form.company} disabled={locked || !company?.enabled} onChange={e => setF('company', e.target.value)} className={ctl('company')}>
              <option value="">{tx('Sin empresa específica / uso general', 'No specific company / general use')}</option>
              {(company?.options || []).map(o => <option key={o.id} value={o.id} disabled={o.disabled}>{o.name}</option>)}
              {sel?.company?.id && !(company?.options || []).some(o => o.id === sel.company.id) && <option value={sel.company.id}>{sel.company.name || tx('Empresa registrada', 'Registered company')}</option>}
            </select>,
            <span data-testid="company-help">{company === null ? tx('Consultando las empresas registradas en Contratista…', 'Loading the companies registered in Contratista…')
              : !company.enabled ? company.reason
              : company.organization?.enabled ? tx(`Con ${company.active} (contratista activo) o una empresa registrada en Contratista, la persona aparece en el «Personal / contactos» de esa empresa. «Sin empresa específica / uso general» no la lista en ninguna. ${company.active} y uso general pueden ser «Responsable de compras» del contratista activo; asignada a otra empresa deja de ofrecerse.`,
                `With ${company.active} (active contractor) or a company registered in Contratista, the person appears in that company's staff. «No specific company / general use» lists them in none. ${company.active} and general use can be purchasing manager of the active contractor; assigned to another company they are no longer offered.`)
              : tx(`Con una empresa registrada en Contratista, la persona aparece en su «Personal / contactos» y deja de ofrecerse como «Responsable de compras» del contratista activo. «Uso general» todavía agrupa al personal de ${company.active || 'la organización'}: ${company.organization?.reason || ''}`,
                `With a company registered in Contratista, the person appears in its staff and is no longer offered as purchasing manager of the active contractor. General use still groups the staff of ${company.active || 'the organization'}: ${company.organization?.reason || ''}`)}</span>)}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {lbl(tx('Rol de acceso', 'Access role'), true, 'role', <select aria-label={tx('Rol de acceso', 'Access role')} value={form.role} onChange={e => setF('role', e.target.value)} className={ctl('role')}><option value="">{tx('Selecciona un rol', 'Select a role')}</option>{roles.items.map(r => <option key={r.code} value={r.code}>{r.name}</option>)}</select>)}
            {lbl(tx('Estatus', 'Status'), false, 'status', <select aria-label={tx('Estatus', 'Status')} value={form.status} onChange={e => setF('status', e.target.value)} className={ctl('status')}>{STATUSES.map(([v, es, e2]) => <option key={v} value={v}>{en ? e2 : es}</option>)}</select>)}
          </div>
          <div className="p-4 bg-emerald-50/60 border border-emerald-100 rounded-2xl space-y-1">
            <label className="flex items-center gap-2.5 text-xs font-black text-slate-900"><input type="checkbox" checked={form.access} onChange={e => setF('access', e.target.checked)} aria-label={tx('Permitir acceso al sistema', 'Allow system access')} className="w-4 h-4 rounded border-slate-300 text-blue-600" />{tx('Permitir acceso al sistema', 'Allow system access')}</label>
            <p className="text-[10px] text-slate-500 pl-6">{tx('Desmárcalo para registrar a una persona operativa que no necesita iniciar sesión.', 'Uncheck it to register operational staff who do not need to sign in.')}{sel ? ` · ${accessText(sel)[0]}` : ''}</p>
          </div>
          {needDistinct && <label data-testid="distinct-person" className={`flex items-start gap-2.5 p-4 rounded-2xl border text-xs text-slate-800 ${tried && fv.errors.distinct ? 'bg-rose-50 border-rose-300' : 'bg-purple-50/50 border-purple-200'}`}>
            <input type="checkbox" checked={!!form.distinct} onChange={e => setF('distinct', e.target.checked)} aria-label={tx('Confirmo que esta persona es distinta de mí', 'I confirm this person is different from me')} className="mt-0.5 w-4 h-4 rounded border-slate-300 text-purple-600" />
            <span><b>{tx('Confirmo que esta persona es distinta de mí', 'I confirm this person is different from me')}</b> {tx('y revisará los cambios de forma independiente: un nuevo Master Admin nunca es una segunda cuenta mía.', 'and will review changes independently: a new Master Admin is never a second account of mine.')}
              {tried && fv.errors.distinct && <span role="alert" className="block mt-1 text-[10.5px] text-rose-600 font-semibold">{fv.errors.distinct}</span>}</span>
          </label>}
          {lbl(tx('Contraseña', 'Password'), form.access && pwReq, 'password', <input type="password" aria-label={tx('Contraseña', 'Password')} value={form.password} maxLength={128} disabled={!form.access} autoComplete="new-password"
            placeholder={!form.access ? tx('Sin acceso al sistema: no requiere contraseña', 'No system access: no password required') : !pwReq ? tx('Déjala vacía para conservar la contraseña actual', 'Leave empty to keep the current password') : tx('Contraseña con la que entrará la persona', 'Password the person will sign in with')} onChange={e => setF('password', e.target.value)} className={ctl('password')} />,
            <>{form.access && tx('Es la contraseña definitiva: la persona inicia sesión con ella desde ahora, sin cambiarla ni vencimiento. Sin requisitos de longitud ni de caracteres (hasta 128). Entrégala por un canal seguro.', 'It is the permanent password: the person signs in with it right away, with no change or expiry. No length or character requirements (up to 128). Deliver it securely.')}{sel && <span className="block">{`${tx('Último acceso', 'Last access')}: ${localDateTime(sel.last_login_at) || tx('sin accesos registrados', 'no access recorded')}`}{sel.credential_state === 'reset_required' && sel.credential_set ? tx(' · tiene una contraseña temporal anterior pendiente de cambio: escribe aquí una definitiva para que entre con ella', ' · has an earlier temporary password pending: type a permanent one here so the person can sign in with it') : ''}</span>}</>)}
        </div>; })()}

      <div className="p-4 sm:p-5 border border-dashed border-blue-200 rounded-2xl bg-blue-50/20 space-y-4">
        <div className="space-y-2.5"><h4 className="text-xs font-black text-slate-900">{tx('Funciones operativas', 'Operational functions')}</h4>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {FUNCTIONS.map(([k, es, e2, des, den]) => { const n = sel ? functionsOf(fnById.get(sel.id))[`${k}Docs`] : 0; const obs = !!form.observed?.[k]; return <label key={k} className={`p-3.5 bg-white border border-slate-200/80 rounded-xl flex items-start gap-3 ${obs ? 'cursor-default' : 'cursor-pointer hover:border-blue-300'}`}>
              <input type="checkbox" checked={!!form.functions[k]} disabled={obs} onChange={e => setNested('functions', k, e.target.checked)} aria-label={en ? e2 : es} className="mt-0.5 w-5 h-5 rounded border-slate-300 text-blue-600" />
              <span><span className="block text-xs font-black text-slate-900">{en ? e2 : es}</span><span className="block text-[10px] text-slate-500 font-semibold mt-0.5">{en ? den : des}</span>{sel && n > 0 && <span className="block text-[10px] text-blue-700 font-bold mt-0.5">{tx(`Observado en ${n} documento(s): proviene de los documentos y no se quita aquí`, `Observed in ${n} document(s): it comes from the documents`)}</span>}</span>
            </label>; })}
          </div>
        </div>
        <div className="p-4 sm:p-5 bg-white border border-slate-200/80 rounded-2xl space-y-3">
          <h4 className="text-sm font-black text-slate-900">{tx('Permisos específicos por documento', 'Document-specific permissions')}</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[['quote', tx('Cotización al cliente', 'Client quotation')], ['po', tx('Orden de Compra', 'Purchase Order')]].map(([g, title]) => <div key={g} className="space-y-2"><h5 className="text-sm font-black text-slate-900">{title}</h5>
              {DOC_PERMISSIONS.filter(d => d[3] === g).map(([code, es, e2]) => <label key={code} className="p-3 border border-slate-200 rounded-xl flex items-center gap-3 cursor-pointer hover:border-blue-300"><input type="checkbox" checked={!!form.perms[code]} onChange={e => setNested('perms', code, e.target.checked)} aria-label={en ? e2 : es} className="w-5 h-5 rounded border-slate-300 text-blue-600" /><span className="text-xs font-black text-slate-900">{en ? e2 : es}</span></label>)}
            </div>)}
          </div>
          <div className="p-3 bg-amber-50/70 border-l-4 border-amber-400 rounded-r-xl text-xs text-amber-900">{tx('El revisor comercial y el revisor de la Orden de Compra son permisos independientes. Se registran en MariaDB (excepciones del usuario frente a su rol); los módulos aún no los evalúan: hoy siguen exigiendo Master Admin.', 'The commercial reviewer and the Purchase Order reviewer are independent permissions. They are recorded in MariaDB; modules do not evaluate them yet.')}</div>
          {sel && <p className="text-[10.5px] text-slate-500">{tx('Permisos registrados hoy para este usuario', 'Permissions recorded today for this user')}: {selPerms.length ? selPerms.map(p => <code key={p} className="mx-0.5 px-1.5 py-0.5 bg-slate-100 rounded text-[10px]">{p}</code>) : tx('ninguno', 'none')}</p>}
        </div>
      </div>

      </fieldset>

      {fv.warnings.map(w => <p key={w} className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">{w}</p>)}
      {tried && fv.errors.self && <p role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">{fv.errors.self}</p>}
      {saveMsgEl}
      <div className="flex flex-wrap items-center gap-3 pt-1 text-xs font-black">
        <button type="button" onClick={saveUser} disabled={locked || busy} aria-label={tx('Guardar usuario', 'Save user')} className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white rounded-xl shadow-md disabled:opacity-50 disabled:cursor-not-allowed">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}{busy ? tx('Guardando…', 'Saving…') : tx('Guardar usuario', 'Save user')}</button>
        <button type="button" onClick={newCapture} className="inline-flex items-center gap-2 px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl"><span>🧹</span>{tx('Limpiar', 'Clear')}</button>
        <button type="button" onClick={() => setTab(2)} className="inline-flex items-center gap-2 px-5 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl"><span>📋</span>{tx('Ver matriz', 'View matrix')}</button>
      </div>
    </div>}

    {/* 2. MATRIZ DE USUARIOS */}
    {tab === 2 && <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5" data-testid="users-matrix">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
        <div><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Matriz de usuarios', 'Users matrix')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Consulta las cuentas registradas y su último acceso.', 'View registered accounts and their last access.')}</p></div>
        <span data-testid="users-badge" className="px-3 py-1 bg-purple-50 text-purple-800 font-black text-[10.5px] rounded-full border border-purple-100 shrink-0">{matrixBadge(users.items, en)}</span>
      </div>
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 text-sm"><Search className="w-4 h-4 text-blue-500 absolute left-4 top-1/2 -translate-y-1/2" />
          <input type="text" aria-label={tx('Buscar usuarios', 'Search users')} placeholder={tx('Buscar por nombre, correo, puesto, empresa, función o rol...', 'Search by name, email, title, company, function or role...')} value={term} onChange={e => setTerm(e.target.value)} className="w-full pl-11 pr-12 py-3 bg-white border border-slate-300 rounded-2xl text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all" />
          {term && <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold"><button type="button" aria-label={tx('Limpiar búsqueda', 'Clear search')} onClick={() => setTerm('')} className="w-8 h-8 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700">✕</button></span>}</div>
        <span className="px-3 py-1.5 bg-blue-50 border border-blue-100 rounded-full text-[10.5px] font-black text-blue-900 whitespace-nowrap self-start sm:self-auto">{shown.length} {tx('mostrados', 'shown')}</span>
      </div>
      {matrixMsg && <p role="status" data-testid="matrix-msg" data-kind={matrixMsg.kind} className="flex items-start gap-2 p-3 rounded-xl border bg-emerald-50 border-emerald-200 text-emerald-900 text-xs"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /><span className="flex-1">{matrixMsg.text}</span><button type="button" aria-label={tx('Cerrar aviso', 'Close notice')} onClick={() => setMatrixMsg(null)} className="text-emerald-800 font-black px-1">✕</button></p>}
      {kpi && <div className="flex items-center gap-2 text-[11px]" data-testid="kpi-filter"><span className="text-slate-500">{tx('Filtro del resumen de acceso:', 'Access summary filter:')}</span><span className="text-xs font-bold"><button type="button" onClick={() => setKpi('')} aria-label={tx(`Quitar filtro ${KPI_LABELS[kpi][0]}`, `Remove filter ${KPI_LABELS[kpi][1]}`)} className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-50 border border-purple-200 text-purple-800 hover:bg-purple-100">{KPI_LABELS[kpi][en ? 1 : 0]} ✕</button></span></div>}
      <div className="overflow-auto max-h-[660px] rounded-2xl border border-slate-200/80 shadow-2xs"><table className="w-full text-left border-collapse min-w-[1000px]">
        <thead className="sticky top-0 z-10"><tr className="bg-blue-50/70 text-[10.5px] font-black text-slate-700 uppercase tracking-wider border-b border-slate-200">
          {[tx('Usuario', 'User'), tx('Puesto / empresa', 'Title / company'), tx('Funciones operativas', 'Operational functions'), tx('Rol / acceso', 'Role / access'), tx('Estatus', 'Status'), tx('Último acceso', 'Last access'), tx('Acciones', 'Actions')].map(h => <th key={h} className="py-3.5 px-3 bg-blue-50">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
          {shown.map(u => { const ap = accessPill(u, en); const tg = toggleAction(u); return <tr key={u.id} data-testid="user-row" data-email={u.email} className="hover:bg-slate-50/80 transition-colors align-top">
            <td className="py-4 px-3"><div className="flex items-center gap-3"><div className="w-11 h-11 rounded-full bg-blue-50 border-2 border-white ring-1 ring-slate-200 shadow-sm flex items-center justify-center text-xs font-black text-blue-900 shrink-0 overflow-hidden">{u.photo ? <img src={photoUrl(u.id, u.version)} alt={tx(`Fotografía de ${u.name}`, `Photo of ${u.name}`)} loading="lazy" className="w-full h-full object-cover" /> : initials(u.name)}</div><div className="min-w-0"><div className="font-black text-slate-900 leading-tight uppercase">{u.name}</div><div className="text-[11px] text-slate-500 mt-0.5 truncate">{u.email}</div></div></div></td>
            <td className="py-4 px-3 min-w-[170px]"><div className="font-black text-slate-800 uppercase text-[11px] leading-tight">{u.position || tx('Sin puesto definido', 'No title defined')}</div><div className="text-[10px] text-slate-500 mt-1 uppercase">{companyLine(u, en)}</div></td>
            <td className="py-4 px-3"><div className="flex flex-wrap items-center gap-1.5">{fnBadges(u.id)}</div></td>
            <td className="py-4 px-3"><div className="font-black text-slate-900 text-xs">{(u.roles || []).join(', ') || tx('Sin rol', 'No role')}</div><span className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-black border whitespace-nowrap ${ap.tone}`}>{ap.text}</span></td>
            <td className="py-4 px-3">{statusPill(u)}</td>
            <td className="py-4 px-3 text-[11px] text-slate-700 whitespace-nowrap">{lastAccessText(u.last_login_at, en) || tx('Sin accesos registrados', 'No access recorded')}</td>
            <td className="py-4 px-3"><div className="flex flex-col gap-1.5 w-28 text-[11px] font-black uppercase tracking-wide">
              <button type="button" onClick={() => openRecord(u.id)} className="w-full py-2 uppercase bg-slate-50 hover:bg-slate-100 text-slate-800 rounded-xl shadow-sm">{tx('Editar', 'Edit')}</button>
              <button type="button" onClick={() => openAct('toggle', u)} className={`w-full py-2 uppercase text-white rounded-xl shadow-sm ${tg === 'block' ? 'bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700' : 'bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700'}`}>{tg === 'block' ? tx('Bloquear', 'Block') : tx('Activar', 'Activate')}</button>
              <button type="button" onClick={() => openAct('delete', u)} className="w-full py-2 uppercase bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-700 hover:to-pink-700 text-white rounded-xl shadow-sm">{tx('Eliminar', 'Delete')}</button>
            </div></td>
          </tr>; })}
          {!shown.length && <tr><td colSpan={7} className="py-12 text-center text-slate-400"><div className="flex flex-col items-center gap-2"><span className="text-2xl">📋</span><p className="text-xs font-semibold">{ready ? (term ? tx('Ningún usuario coincide con la búsqueda.', 'No user matches the search.') : tx('No hay usuarios registrados en el sistema.', 'No users registered in the system.')) : tx('Consultando usuarios…', 'Loading users…')}</p></div></td></tr>}
        </tbody></table></div>
      <p className="text-[11px] text-slate-400">{tx('Las funciones operativas se observan en documentos (OC, revisiones y RFQ). Último acceso en tu hora local. Bloquear, activar y eliminar se guardan en MariaDB con tu contraseña y un motivo (quedan en la bitácora); eliminar solo procede sin historial.', 'Operational functions are observed in documents (POs, reviews and RFQs). Last access in your local time. Block, activate and delete are saved in MariaDB with your password and a reason (recorded in the log); delete only applies without history.')}</p>
    </div>}

    {act && (() => { const u = act.user; const isToggle = act.kind === 'toggle'; const block = isToggle ? toggleBlock(u, { me, activeAdmins: summary.activeAdmins }, en) : userDeleteBlock(u, fnById.get(u.id), { me }, en); const rErr = reasonError(actReason, en); const blocking = isToggle && toggleAction(u) === 'block';
      const fieldCls = bad => `w-full px-3 py-2 border rounded-lg outline-none focus:ring-2 ${isToggle ? 'focus:ring-orange-400' : 'focus:ring-rose-500'} ${bad ? 'border-rose-400' : 'border-slate-300'}`;
      const reset = setter => e => { setter(e.target.value); if (actMsg?.kind !== 'info') setActMsg(null); };
      return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onMouseDown={e => { if (e.target === e.currentTarget) closeAct(); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="sf-user-act" data-testid="user-action" className="bg-white w-full max-w-md rounded-xl shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
          <div className={`px-5 py-3 ${isToggle ? 'bg-gradient-to-r from-amber-500 to-orange-600' : 'bg-rose-600'}`}><h2 id="sf-user-act" className="text-white font-black text-sm">{isToggle ? (blocking ? tx('Bloquear usuario', 'Block user') : tx('Activar usuario', 'Activate user')) : tx('Eliminar usuario', 'Delete user')}</h2></div>
          <div className="p-5 space-y-3 text-xs text-slate-700">
            <p className="font-bold text-slate-900">{u.name} · {u.email}</p>
            {block ? <p className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900"><Lock className="w-4 h-4 shrink-0 mt-0.5" /><span>{block}</span></p> : <>
              <p className="text-slate-600">{isToggle ? (blocking ? tx('No podrá iniciar sesión y se cerrarán sus sesiones abiertas; sus documentos y su historial se conservan.', 'They will not be able to sign in and their open sessions will be closed; documents and history are kept.') : tx('Vuelve a estar activo. Podrá iniciar sesión si tiene acceso habilitado y credencial activada.', 'Active again. They can sign in if access is enabled and the credential is activated.'))
                : tx('Solo se elimina una cuenta sin historial (documentos, accesos ni acciones registradas); el servidor lo comprueba. Desaparece de las listas, su correo queda libre y la bitácora conserva su alta y su eliminación.', 'Only an account without history (documents, sign-ins or recorded actions) is deleted; the server checks it. It disappears from lists, its email is released and the log keeps its creation and deletion.')}</p>
              <fieldset disabled={actBusy} className="space-y-3">
                <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Motivo (queda en la bitácora)', 'Reason (recorded in the log)')} *</span><textarea aria-label={tx('Motivo', 'Reason')} rows={3} maxLength={500} value={actReason} onChange={reset(setActReason)} className={fieldCls(actTried && rErr)} />{actTried && rErr && <span role="alert" className="block text-[10.5px] text-rose-600 font-semibold mt-1">{rErr}</span>}</label>
                {!isToggle && <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Correo a confirmar', 'Email to confirm')} *</span><input aria-label={tx('Correo a confirmar', 'Email to confirm')} value={actTyped} onChange={reset(setActTyped)} autoComplete="off" placeholder={u.email} className={fieldCls(actTried && !emailConfirmed(u, actTyped))} /></label>}
                <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Tu contraseña (confirmación)', 'Your password (confirmation)')} *</span><input type="password" autoComplete="current-password" aria-label={tx('Tu contraseña para confirmar la acción', 'Your password to confirm the action')} value={actPw} maxLength={1024} onChange={reset(setActPw)} className={fieldCls(actTried && !actPw)} /></label>
              </fieldset>
              {actMsg && <div role={actMsg.kind === 'error' ? 'alert' : 'status'} data-testid="user-action-msg" data-kind={actMsg.kind} className={`flex items-start gap-2 p-3 rounded-lg border ${actMsg.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>{actMsg.kind === 'info' ? <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}<div><p>{actMsg.text}</p>
                {actMsg.history?.length > 0 && <ul data-testid="user-history" className="mt-1.5 list-disc pl-4 text-[10.5px]">{actMsg.history.map(h => <li key={h.source}>{h.label}: {h.count}</li>)}</ul>}</div></div>}
            </>}
            <div className="flex justify-end gap-2 text-xs font-bold">
              <button type="button" onClick={closeAct} disabled={actBusy} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg border border-slate-200 disabled:opacity-50">{block ? tx('Entendido', 'Got it') : tx('Cancelar', 'Cancel')}</button>
              {!block && <button type="button" onClick={confirmAct} disabled={actBusy || (!isToggle && !emailConfirmed(u, actTyped))} className={`inline-flex items-center gap-1.5 px-4 py-2 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed ${isToggle ? 'bg-orange-600 hover:bg-orange-700' : 'bg-rose-600 hover:bg-rose-700'}`}>{actBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{isToggle ? (blocking ? tx('Sí, bloquear', 'Yes, block') : tx('Sí, activar', 'Yes, activate')) : tx('Sí, eliminar', 'Yes, delete')}</button>}
            </div>
          </div>
        </div>
      </div>; })()}

    {/* 3. ROLES Y PERMISOS */}
    {tab === 3 && <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
      <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4" data-testid="role-form">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
          <div><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Crear o editar rol', 'Create or edit role')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Selecciona las secciones que podrán abrir los usuarios asignados.', 'Select the sections assigned users will be able to open.')}</p></div>
          <span className={`px-3 py-1 text-[10.5px] font-black rounded-full border shrink-0 ${role ? 'bg-purple-50 text-purple-800 border-purple-200' : 'bg-blue-50 text-blue-900 border-blue-100'}`}>{role ? tx('Editar rol', 'Edit role') : tx('Nuevo rol', 'New role')}</span>
        </div>
        {role ? <div data-testid="role-mode" className="flex items-center gap-3 p-4 rounded-2xl border border-purple-200 bg-purple-50/60 text-xs font-black text-purple-900"><span className="w-5 h-5 rounded-full bg-gradient-to-br from-purple-400 to-purple-600 shadow-inner shrink-0" />{tx(`Modo edición: ${role.name} (${role.code}). Modifica la información y presiona Guardar.`, `Edit mode: ${role.name} (${role.code}). Edit the information and press Save.`)}</div>
          : rLocked ? <div data-testid="role-mode" data-locked="true" className="flex items-center gap-3 p-4 rounded-2xl border border-slate-200 bg-slate-50 text-xs font-black text-slate-700"><Lock className="w-4 h-4 shrink-0" />{tx('Rol registrado. Formulario limpio y bloqueado: presiona «Nuevo rol» o «Limpiar» para capturar otro, o «Editar» en el catálogo.', 'Role recorded. The form is cleared and locked: press "New role" or "Clear" to capture another, or "Edit" in the catalog.')}</div>
          : <div data-testid="role-mode" className="flex items-center gap-3 p-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 text-xs font-black text-emerald-900"><span className="w-5 h-5 rounded-full bg-gradient-to-br from-emerald-300 to-emerald-600 shadow-inner shrink-0" />{tx('Modo nueva captura activo. Completa la información y presiona Guardar. Al terminar, el formulario se limpiará y bloqueará.', 'New capture mode active. Fill in the information and press Save. When finished, the form will be cleared and locked.')}</div>}
        {rws && !rws.enabled && <p role="alert" data-testid="role-write-status" data-code={rws.code} className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[11px] text-amber-900">⚠️ {rws.code === 'USERADMIN_GRANTS_INCOMPLETE'
          ? tx(`El guardado de roles aún no está habilitado: a la cuenta supplyflow_useradmin_local le faltan ${rws.missing_grants.length} de ${rws.expected_grants} permisos. Vuelve a ejecutar «provision» de useradmin-db-tools una vez (docs/usuarios/ROLES.md). Mientras tanto el formulario solo valida.`, `Role saving is not enabled yet: the useradmin account is missing ${rws.missing_grants.length} of ${rws.expected_grants} privileges.`)
          : tx('El guardado de roles no está habilitado en este equipo: la API se inició sin la cuenta supplyflow_useradmin_local (overlay compose.supply-useradmin.yml y su secreto). Pasos: docs/usuarios/ROLES.md.', 'Role saving is not enabled on this computer.')}</p>}
        <fieldset disabled={rLocked || rBusy} className="space-y-4 min-w-0">
        <label className="block"><span className="block text-xs font-black text-slate-900 mb-1.5">{tx('Nombre del rol', 'Role name')} *</span>
          <input type="text" aria-label={tx('Nombre del rol', 'Role name')} value={rf.name} maxLength={128} onChange={e => setR('name', e.target.value)} className={`w-full px-3.5 py-3 bg-white border rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 ${rTried && rv.errors.name ? 'border-rose-400' : 'border-slate-300'}`} />
          <span className="block text-[10px] text-slate-500 mt-1">{role ? `${tx('Código', 'Code')}: ${role.code}${role.is_system ? tx(' · rol del sistema', ' · system role') : ''}` : rf.name.trim() ? `${tx('Código que se asignará', 'Code to be assigned')}: ${roleCodeOf(rf.name) || '—'}` : tx('El código del rol se genera a partir del nombre.', 'The role code is generated from the name.')}</span>
          {rTried && rv.errors.name && <span role="alert" className="block text-[10.5px] text-rose-600 font-semibold mt-1">{rv.errors.name}</span>}</label>
        <label className="block"><span className="block text-xs font-black text-slate-900 mb-1.5">{tx('Descripción', 'Description')}</span>
          <textarea rows={3} aria-label={tx('Descripción', 'Description')} value={rf.description} maxLength={600} onChange={e => setR('description', e.target.value)} className={`w-full px-3.5 py-3 bg-white border rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 ${rTried && rv.errors.description ? 'border-rose-400' : 'border-slate-300'}`} />
          {rTried && rv.errors.description && <span role="alert" className="block text-[10.5px] text-rose-600 font-semibold mt-1">{rv.errors.description}</span>}</label>
        <div className="space-y-2.5">
          <label className="flex items-center gap-2.5 text-xs font-black text-slate-900 cursor-pointer"><input type="checkbox" checked={rf.canEdit} onChange={e => setR('canEdit', e.target.checked)} aria-label={tx('Puede crear, editar, seleccionar, continuar y eliminar registros', 'Can create, edit, select, continue and delete records')} className="w-4 h-4 rounded border-slate-300 text-blue-600" />{tx('Puede crear, editar, seleccionar, continuar y eliminar registros', 'Can create, edit, select, continue and delete records')}</label>
          <label className="flex items-center gap-2.5 text-xs font-black text-slate-900 cursor-pointer"><input type="checkbox" checked={rf.canManageUsers} onChange={e => setR('canManageUsers', e.target.checked)} aria-label={tx('Puede administrar usuarios y roles', 'Can manage users and roles')} className="w-4 h-4 rounded border-slate-300 text-blue-600" />{tx('Puede administrar usuarios y roles', 'Can manage users and roles')}</label>
          <p className="text-[10px] text-slate-500 pl-6">{role?.code === MASTER ? tx('Master Admin conserva todas las secciones, guarda en todas y administra usuarios y roles. Su configuración se registra, pero su acceso no depende de ella.', 'Master Admin keeps every section, saves in all of them and manages users and roles. Its configuration is recorded, but its access does not depend on it.') : tx('Se aplica en el servidor: el menú muestra solo las secciones marcadas y las demás responden «sin acceso»; con «Puede crear, editar…» guarda en esas secciones. Siguen siendo de Master Admin: Usuarios y roles (altas, accesos y roles), las firmas a nombre de otra persona, las revisiones independientes y el control interno de la cotización; «administrar usuarios y roles» queda registrado.', 'Applied by the server: the menu shows only the checked sections and the others answer «no access»; with «Can create, edit…» it saves in those sections. Master Admin only: Users & roles, signatures on behalf of another person, independent reviews and the quote internal control; «manage users and roles» is recorded.')}</p>
        </div>
        <div>
          <span className="block text-xs font-black text-slate-900 mb-2">{tx('Secciones permitidas', 'Allowed sections')}{role ? <span data-testid="role-sections-source" className="font-semibold text-slate-400"> · {role.configured ? tx('configuración registrada en MariaDB', 'configuration recorded in MariaDB') : tx('sin configuración registrada: precargadas con el acceso efectivo (Master Admin: todas; los demás: ninguna)', 'no configuration recorded: preloaded with effective access (Master Admin: all; others: none)')}</span> : ''}</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5" role="group" aria-label={tx('Secciones permitidas', 'Allowed sections')}>
            {SECTIONS.map(([k, es, e, connected]) => <label key={k} title={connected ? tx('Pantalla en el menú', 'Screen in the menu') : tx('Aún sin pantalla en el menú', 'No screen in the menu yet')} className={`flex items-center gap-3 p-3.5 rounded-xl border text-xs font-black cursor-pointer transition-all ${rf.sections[k] ? 'bg-blue-50/40 border-blue-300 text-slate-900' : 'bg-slate-50/40 border-slate-200 text-slate-800 hover:border-slate-300'}`}>
              <input type="checkbox" checked={!!rf.sections[k]} onChange={ev => setSection(k, ev.target.checked)} aria-label={en ? e : es} className="w-4 h-4 rounded border-slate-300 text-blue-600 shrink-0" /><span className="leading-tight">{en ? e : es}{!connected && <sup className="text-slate-400 font-bold ml-0.5" aria-hidden="true">*</sup>}</span></label>)}
          </div>
          <p className="text-[10px] text-slate-400 mt-1.5">{tx('* Aún sin pantalla en el menú (Automatización con IA y Ayuda e Instructivo): la sección se registra, pero no muestra nada todavía.', '* No screen in the menu yet (AI Automation and Help & Guide): the section is recorded but shows nothing yet.')}</p>
          {rTried && rv.errors.sections && <p role="alert" className="text-[10.5px] text-rose-600 font-semibold mt-1.5">{rv.errors.sections}</p>}
        </div>
        </fieldset>
        {!rLocked && rv.warnings.map(w => <p key={w} className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">{w}</p>)}
        {rTried && rv.errors.master && <p role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">{rv.errors.master}</p>}
        {rConfirm && !rLocked && <div data-testid="role-confirm" className="p-4 sm:p-5 border-2 border-purple-300 rounded-2xl bg-purple-50/40 space-y-3">
          <div><h4 className="text-sm font-black text-slate-900 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-purple-700" />{role ? tx('Confirmar la actualización del rol', 'Confirm the role update') : tx('Confirmar el alta del rol', 'Confirm the role creation')}</h4>
            <p className="text-[11px] text-slate-600 mt-0.5">{role ? tx(`Se guardará en MariaDB: ${changedRoleFields(rf, rOrig, en).join(', ')}${role.users ? ` (rol asignado a ${role.users} usuario(s))` : ''}.`, `Will be saved in MariaDB: ${changedRoleFields(rf, rOrig, en).join(', ')}.`) : tx(`Se registrará el rol ${rf.name.trim()} con el código ${roleCodeOf(rf.name)} y ${sectionCount(rf)} sección(es).`, `Role ${rf.name.trim()} will be recorded with code ${roleCodeOf(rf.name)} and ${sectionCount(rf)} section(s).`)}</p></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="block md:col-span-2"><span className="block text-[11px] font-black text-slate-800 mb-1">{tx('Motivo (queda en la bitácora)', 'Reason (recorded in the activity log)')} *</span>
              <textarea aria-label={tx('Motivo del cambio de rol', 'Reason for the role change')} value={rConfirm.reason} maxLength={500} rows={2} onChange={e => setRC('reason', e.target.value)} placeholder={tx('Ej. Rol de consulta para el área de Compras Norte autorizado por Dirección.', 'E.g. Read-only role for the North purchasing area approved by management.')} className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl" /></label>
            <label className="block"><span className="block text-[11px] font-black text-slate-800 mb-1">{tx('Tu contraseña (confirmación)', 'Your password (confirmation)')} *</span>
              <input type="password" autoComplete="current-password" aria-label={tx('Tu contraseña para confirmar el rol', 'Your password to confirm the role')} value={rConfirm.password} maxLength={1024} onChange={e => setRC('password', e.target.value)} className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl" /></label>
          </div>
          <div className="flex flex-wrap gap-2 text-xs font-black">
            <button type="button" onClick={doSaveRole} disabled={rBusy} className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-blue-600 to-purple-600 text-white rounded-xl shadow-md disabled:opacity-60">{rBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}{tx('Confirmar y guardar rol', 'Confirm and save role')}</button>
            <button type="button" onClick={() => { setRConfirm(null); rPending.current = null; }} disabled={rBusy} className="px-4 py-2.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl">{tx('Cancelar', 'Cancel')}</button>
          </div>
        </div>}
        {rMsg && <p role={rMsg.kind === 'error' ? 'alert' : 'status'} data-testid="role-save-msg" data-kind={rMsg.kind} className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${rMsg.kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : rMsg.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>{rMsg.kind === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}{rMsg.kind === 'info' && rBusy && <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin" />}<span>{rMsg.text}</span></p>}
        {role && <div className="text-[10.5px] text-slate-500">{tx('Permisos registrados en MariaDB', 'Permissions recorded in MariaDB')}: {role.permissions?.length ? role.permissions.map(p => <code key={p.code} className="mx-0.5 px-1.5 py-0.5 bg-slate-100 rounded text-[10px]">{p.code}</code>) : tx('ninguno', 'none')}</div>}
        <div className="flex flex-wrap items-center gap-3 pt-1 text-sm font-black">
          <button type="button" onClick={newRole} className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-md flex items-center gap-1.5"><span>+</span>{tx('Nuevo rol', 'New role')}</button>
          <button type="button" onClick={saveRole} disabled={rLocked || rBusy} className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-md flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"><span aria-hidden="true">💾</span>{tx('Guardar rol', 'Save role')}</button>
          <button type="button" onClick={clearRole} className="px-5 py-2.5 bg-slate-50 hover:bg-slate-100 text-slate-800 rounded-xl shadow-sm flex items-center gap-1.5"><span aria-hidden="true">🧹</span>{tx('Limpiar', 'Clear')}</button>
        </div>
      </div>

      <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4" data-testid="role-catalog">
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100"><div><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Catálogo de roles', 'Roles catalog')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Los roles del sistema, importados o en uso no pueden eliminarse.', 'System, imported or in-use roles cannot be deleted.')}</p></div><span data-testid="roles-badge" className="px-3 py-1 bg-purple-50 text-purple-800 border border-purple-100 rounded-full text-[10.5px] font-black shrink-0">{roles.items.length} {tx('roles', 'roles')}</span></div>
        {(() => { const st = standardState(std); const d = std.data || {}; const others = d.others || [];
          return <div data-testid="standard-roles" data-state={st} className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50/40 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1"><h4 className="text-sm font-black text-slate-900 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-indigo-700 shrink-0" />{tx('Roles del diseño original', 'Original design roles')}</h4>
                <p className="text-[11px] text-slate-600 mt-0.5">{tx('Administrador, Compras, Operaciones y Consulta, con las secciones y casillas del sistema original. Conserva los códigos y los usuarios de cada rol y no elimina otros roles.', 'Administrator, Purchasing, Operations and Read-only, with the sections and checkboxes of the original system. Keeps each role\'s code and users and deletes no other role.')}</p></div>
              {st === 'applied' && <span data-testid="standard-roles-applied" className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-black shrink-0">✓ {tx('Aplicados', 'Applied')}</span>}
            </div>
            {st === 'loading' && <p className="text-[11px] text-slate-500 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />{tx('Revisando los roles en MariaDB…', 'Checking roles in MariaDB…')}</p>}
            {st === 'error' && <p role="alert" className="text-[11px] text-rose-700">{std.error?.message || tx('No se pudo revisar el plan de roles.', 'The roles plan could not be checked.')}</p>}
            {(st === 'ready' || st === 'conflict') && <ul className="list-disc pl-5 space-y-1 text-[11px] text-slate-700">{(d.targets || []).map(t => <li key={t.key} data-testid="standard-line" data-action={t.action}>{standardLine(t, en)}</li>)}</ul>}
            {st === 'conflict' && <div role="alert" data-testid="standard-roles-conflict" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-1">{d.conflicts.map(c => <p key={`${c.type}-${c.code}`}>{standardConflictText(c, en)}</p>)}</div>}
            {others.length > 0 && <p data-testid="standard-roles-others" className="text-[10.5px] text-slate-500">{tx(`Otros roles que se conservan sin cambios: ${others.map(o => `${o.name} (${o.users} usuario(s)${o.configured ? '' : ', sin configuración'})`).join(', ')}. Si ya no los usas, reasigna a sus usuarios y elimínalos con «Eliminar».`, `Other roles kept unchanged: ${others.map(o => `${o.name} (${o.users} user(s))`).join(', ')}. If you no longer use them, reassign their users and delete them.`)}</p>}
            {st === 'ready' && !stdC && <button type="button" data-testid="standard-roles-open" onClick={openStd} className="w-full sm:w-auto px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm text-xs font-black">{tx('Aplicar los 4 roles del diseño original', 'Apply the 4 original roles')}</button>}
            {stdC && st === 'ready' && <div data-testid="standard-roles-confirm" className="p-3 sm:p-4 border-2 border-indigo-300 rounded-2xl bg-white space-y-3">
              <p className="text-[11px] text-slate-700">{tx(`Se aplicarán ${d.changes} cambio(s) en una sola operación${d.users_affected ? `; ${d.users_affected} usuario(s) con Administrador o Compras verán su menú según su rol` : ''}. Queda en la bitácora.`, `${d.changes} change(s) will be applied in one operation. It is recorded in the activity log.`)}</p>
              <label className="block"><span className="block text-[11px] font-black text-slate-800 mb-1">{tx('Motivo (queda en la bitácora)', 'Reason (recorded in the activity log)')} *</span>
                <textarea aria-label={tx('Motivo de los roles del diseño original', 'Reason for the original roles')} value={stdC.reason} maxLength={500} rows={2} onChange={e => { setStdC(c => ({ ...c, reason: e.target.value })); setStdMsg(null); }} className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl" /></label>
              <label className="block"><span className="block text-[11px] font-black text-slate-800 mb-1">{tx('Tu contraseña (confirmación)', 'Your password (confirmation)')} *</span>
                <input type="password" autoComplete="current-password" aria-label={tx('Tu contraseña para aplicar los roles', 'Your password to apply the roles')} value={stdC.password} maxLength={1024} onChange={e => { setStdC(c => ({ ...c, password: e.target.value })); setStdMsg(null); }} className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl" /></label>
              <div className="flex flex-wrap gap-2 text-xs font-black">
                <button type="button" data-testid="standard-roles-apply" onClick={doStd} disabled={stdBusy} className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-md disabled:opacity-60">{stdBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}{tx('Confirmar y aplicar', 'Confirm and apply')}</button>
                <button type="button" onClick={() => { setStdC(null); setStdMsg(null); stdPending.current = null; }} disabled={stdBusy} className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl">{tx('Cancelar', 'Cancel')}</button>
              </div>
            </div>}
            {stdMsg && <p role={stdMsg.kind === 'error' ? 'alert' : 'status'} data-testid="standard-roles-msg" data-kind={stdMsg.kind} className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${stdMsg.kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : stdMsg.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>{stdMsg.kind === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}{stdMsg.kind === 'info' && stdBusy && <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin" />}<span>{stdMsg.text}</span></p>}
          </div>; })()}
        {catalogMsg && <p role="status" data-testid="catalog-msg" data-kind={catalogMsg.kind} className="flex items-start gap-2 p-3 rounded-xl border bg-emerald-50 border-emerald-200 text-emerald-900 text-xs"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /><span className="flex-1">{catalogMsg.text}</span><button type="button" aria-label={tx('Cerrar aviso', 'Close notice')} onClick={() => setCatalogMsg(null)} className="text-emerald-800 font-black px-1">✕</button></p>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-h-[860px] overflow-y-auto pr-1">
          {roles.items.map(r => { const c = roleCardInfo(r, en); return <div key={r.code} data-testid="role-card" data-code={r.code} className={`p-4 rounded-2xl border space-y-3 transition-all ${roleCode === r.code ? 'border-blue-400 ring-2 ring-blue-100 bg-blue-50/20' : 'border-slate-200/80 bg-white hover:border-slate-300'} shadow-2xs`}>
            <div><h4 className="text-base font-black text-slate-900">{r.name}{r.is_system && <span className="ml-2 align-middle text-[9px] font-bold text-slate-500 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">{tx('Sistema', 'System')}</span>}</h4><p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{r.description || tx('Sin descripción registrada.', 'No description recorded.')}</p></div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-black">
              <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-800 border border-blue-100">{c.sections} {tx('secciones', 'sections')}</span>
              <span className={`px-2.5 py-1 rounded-full border ${c.modeTone}`}>{c.modeText}</span>
              <span className="px-2.5 py-1 rounded-full bg-purple-50 text-purple-800 border border-purple-100">{c.users} {tx('usuario(s)', 'user(s)')}</span>
              <span data-testid="role-registered" className={`px-2.5 py-1 rounded-full border ${c.registered === null ? 'bg-slate-50 text-slate-500 border-slate-200' : 'bg-indigo-50 text-indigo-800 border-indigo-100'}`}>{c.registered === null ? tx('Sin configuración registrada', 'No configuration recorded') : tx(`${c.registered} registradas`, `${c.registered} recorded`)}</span>
              {r.imported && <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200">{tx('Importado', 'Imported')}</span>}
            </div>
            <div className="flex items-center gap-2 pt-2 text-xs font-black">
              <button type="button" onClick={() => editRole(r.code)} className="px-4 py-2 bg-slate-50 hover:bg-slate-100 text-slate-800 rounded-xl shadow-sm uppercase">{tx('Editar', 'Edit')}</button>
              <button type="button" onClick={() => openRoleDel(r)} className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl shadow-sm uppercase">{tx('Eliminar', 'Delete')}</button>
            </div>
          </div>; })}
          {roles.status === 'ready' && !roles.items.length && <p className="text-xs text-slate-400">{tx('No hay roles registrados.', 'No roles registered.')}</p>}
        </div>
        <p className="text-[10.5px] text-slate-400">{tx('Secciones y modo muestran el acceso que aplica el servidor con la configuración registrada (Master Admin siempre tiene todo; un rol sin configuración conserva el menú completo, como antes, pero los módulos le responden «sin acceso»); «registradas» es esa configuración en MariaDB.', 'Sections and mode show the access the server applies with the recorded configuration (Master Admin always has everything; a role without configuration keeps the full menu, as before, but modules answer "no access"); "recorded" is that configuration in MariaDB.')}</p>
      </div>
    </div>}

    {rDel && (() => { const r = rDelLive; const b = roleDeleteBlock(r, en); const okName = rTyped.trim() === r.name; const rErr = rDelTried ? roleReasonError(rDelReason, en) : '';
      const fieldCls = bad => `w-full px-3 py-2 border rounded-lg outline-none focus:ring-2 focus:ring-rose-500 ${bad ? 'border-rose-400' : 'border-slate-300'}`;
      return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onMouseDown={e => { if (e.target === e.currentTarget) closeRoleDel(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="sf-role-del" data-testid="role-delete" className="bg-white w-full max-w-md rounded-xl shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="bg-rose-600 px-5 py-3"><h2 id="sf-role-del" className="text-white font-black text-sm">{tx('Eliminar rol', 'Delete role')} · {r.name}</h2></div>
        <div className="p-5 space-y-3 text-xs text-slate-700">
          {b ? <p className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900"><Lock className="w-4 h-4 shrink-0 mt-0.5" /><span>{b}</span></p> : <>
            <p>{tx(`El rol no tiene usuarios asignados. Se eliminará de MariaDB junto con su configuración (${r.permissions?.length || 0} permiso(s) registrado(s)); la bitácora la conserva. Escribe exactamente su nombre para confirmar.`, `The role has no assigned users. It will be deleted from MariaDB with its configuration; the activity log keeps it. Type its exact name to confirm.`)}</p>
            <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Nombre a confirmar', 'Name to confirm')}</span><input aria-label={tx('Nombre a confirmar', 'Name to confirm')} value={rTyped} onChange={e => { setRTyped(e.target.value); setRDelMsg(null); }} autoComplete="off" placeholder={r.name} className={fieldCls(false)} /></label>
            <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Motivo (queda en la bitácora)', 'Reason (recorded in the log)')} *</span><textarea aria-label={tx('Motivo de la eliminación del rol', 'Reason for deleting the role')} rows={3} maxLength={500} value={rDelReason} onChange={e => { setRDelReason(e.target.value); setRDelMsg(null); }} className={fieldCls(rErr)} />{rErr && <span role="alert" className="block text-[10.5px] text-rose-600 font-semibold mt-1">{rErr}</span>}</label>
            <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Tu contraseña (confirmación)', 'Your password (confirmation)')} *</span><input type="password" autoComplete="current-password" aria-label={tx('Tu contraseña para eliminar el rol', 'Your password to delete the role')} value={rDelPw} maxLength={1024} onChange={e => { setRDelPw(e.target.value); setRDelMsg(null); }} className={fieldCls(false)} /></label>
          </>}
          {rDelMsg && !(b && rDelMsg.text === b) && <p role={rDelMsg.kind === 'error' ? 'alert' : 'status'} data-testid="role-delete-msg" data-kind={rDelMsg.kind} className={`flex items-start gap-2 p-3 rounded-lg border ${rDelMsg.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>{rDelMsg.kind === 'info' ? <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}<span>{rDelMsg.text}</span></p>}
          <div className="flex justify-end gap-2 text-xs font-bold">
            <button type="button" onClick={closeRoleDel} disabled={rDelBusy} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg border border-slate-200 disabled:opacity-60">{b ? tx('Entendido', 'Got it') : tx('Cancelar', 'Cancel')}</button>
            {!b && <button type="button" disabled={!okName || rDelBusy} onClick={confirmRoleDel} className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5">{rDelBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{tx('Sí, eliminar', 'Yes, delete')}</button>}
          </div>
        </div>
      </div>
    </div>; })()}

    {/* 4. RESUMEN DE ACCESO */}
    {tab === 4 && <div className="space-y-5" data-testid="access-summary">
      <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100"><div><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Resumen de seguridad y acceso', 'Security and access summary')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Lectura rápida de la configuración actual.', 'Quick read of the current configuration.')}</p></div><span className="px-3 py-1 bg-blue-50 text-blue-900 rounded-full text-[10.5px] font-black border border-blue-100 shrink-0">{tx('Control compartido', 'Shared control')}</span></div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          {[['', summary.people, tx('Personas', 'People'), tx('Usuarios y perfiles operativos', 'Users and operational profiles'), 'border-t-blue-600', 'text-blue-700'],
            ['access', summary.withAccess, tx('Con acceso', 'With access'), tx('Pueden iniciar sesión', 'Can sign in'), 'border-t-emerald-600', 'text-emerald-700'],
            ['buyer', summary.buyers, tx('Compradores', 'Buyers'), tx('Listas de compras y RFQ', 'Purchasing lists and RFQs'), 'border-t-cyan-600', 'text-cyan-700'],
            ['preparer', summary.preparers, tx('Preparó / Revisó', 'Prepared / Reviewed'), tx('Órdenes y cotizaciones', 'Orders and quotes'), 'border-t-purple-600', 'text-purple-700'],
            ['authorizer', summary.authorizers, tx('Autorizadores', 'Authorizers'), tx('Aprobación de documentos', 'Document approval'), 'border-t-amber-500', 'text-amber-600'],
            ['inactive', summary.inactiveBlocked, tx('Inactivos / bloqueados', 'Inactive / blocked'), tx('No aparecen en listas activas', 'Not shown in active lists'), 'border-t-rose-600', 'text-rose-600']].map(([key, n, label, sub, border, color]) =>
            <button key={label} type="button" data-testid="access-kpi" onClick={() => openKpi(key)} title={tx('Ver en la matriz de usuarios', 'View in the users matrix')} aria-label={`${label}: ${ready ? n : '…'} · ${tx('ver en la matriz', 'view in matrix')}`}
              className={`text-left p-4 sm:p-5 bg-white rounded-2xl border border-slate-200/80 border-t-4 ${border} shadow-2xs hover:shadow-md hover:-translate-y-0.5 transition-all cursor-pointer`}>
              <span className="block text-2xl font-black text-slate-900 tabular-nums">{ready ? n : '…'}</span><span className="block text-xs text-slate-500 mt-1">{label}</span><span className={`block text-[11px] font-black mt-1.5 ${color}`}>{sub}</span></button>)}
        </div>
        <p className="text-[10.5px] text-slate-400">{tx('Haz clic en un indicador para ver esas personas en la matriz. Compradores, Preparó / Revisó y Autorizadores se observan en documentos (OC, revisiones y RFQ).', 'Click an indicator to see those people in the matrix. Buyers, Prepared / Reviewed and Authorizers are observed in documents (POs, reviews and RFQs).')}{summary.noAccess ? tx(` ${summary.noAccess} persona(s) activa(s) sin acceso al sistema (personal operativo).`, ` ${summary.noAccess} active person(s) without system access (operational staff).`) : ''}</p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {(() => { const lvl = adminLevel(summary.activeAdmins); const tone = { ok: 'bg-emerald-50/70 border-l-emerald-600', warn: 'bg-amber-50/70 border-l-amber-500', danger: 'bg-rose-50/70 border-l-rose-600' }[lvl];
          return <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-xs space-y-3" data-testid="rec-admin" data-level={lvl}><h4 className="text-base font-black text-slate-900">{tx('Administrador', 'Administrator')}</h4><div className={`p-3.5 border-l-4 rounded-xl ${tone}`}><p className="text-xs text-slate-700 leading-relaxed">{tx('Conserva al menos una cuenta activa con permiso para administrar usuarios y roles.', 'Keep at least one active account allowed to manage users and roles.')} {ready ? (lvl === 'danger' ? tx('No hay ninguna cuenta Master Admin activa con acceso: nadie puede administrar el sistema.', 'There is no active Master Admin account with access: no one can administer the system.') : tx(`Hay ${summary.activeAdmins} cuenta(s) Master Admin activa(s)${lvl === 'warn' ? '; considera una segunda cuenta de respaldo' : ''}.`, `There are ${summary.activeAdmins} active Master Admin account(s)${lvl === 'warn' ? '; consider a second backup account' : ''}.`)) : ''}</p></div></div>; })()}
        <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-xs space-y-3" data-testid="rec-passwords"><h4 className="text-base font-black text-slate-900">{tx('Contraseñas', 'Passwords')}</h4><div className="p-3.5 bg-amber-50/70 border-l-4 border-l-amber-500 rounded-xl space-y-1.5"><p className="text-xs text-slate-700 leading-relaxed">{tx('Utiliza contraseñas únicas de al menos 8 caracteres y bloquea las cuentas que ya no deban acceder.', 'Use unique passwords of at least 8 characters and block accounts that should no longer have access.')}</p>
          {ready && <p className="text-[11px] text-amber-900 font-semibold">{tx(`${summary.pendingCredentials} cuenta(s) con acceso tienen la credencial pendiente de activación · ${stale.length} cuenta(s) con acceso no han iniciado sesión en 90 días.`, `${summary.pendingCredentials} account(s) with access have a credential pending activation · ${stale.length} account(s) with access have not signed in for 90 days.`)}</p>}</div></div>
        <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-xs space-y-3"><h4 className="text-base font-black text-slate-900">{tx('Implementación multiusuario', 'Multi-user implementation')}</h4><div className="p-3.5 bg-emerald-50/70 border-l-4 border-l-emerald-600 rounded-xl"><p className="text-xs text-slate-700 leading-relaxed">{tx('Los usuarios, roles y registros se guardan en la base compartida MariaDB (ya no en Google Sheets). Las sesiones son del servidor y cada módulo valida el rol en el backend; publica el sistema solo en la red local hasta su liberación formal.', 'Users, roles and records are stored in the shared MariaDB database (no longer Google Sheets). Sessions are server-side and each module validates the role in the backend; keep the system on the local network until formal release.')}</p></div></div>
      </div>
    </div>}

    {/* 5. BITÁCORA DE ACTIVIDAD */}
    {tab === 5 && <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[[ad?.summary?.total, tx('Movimientos totales', 'Total Movements'), tx('Trazabilidad conservada', 'Traceability maintained'), 'border-t-blue-600', 'text-blue-600'], [ad?.summary?.last_24h, tx('Actividad de hoy', "Today's Activity"), tx('Últimas 24 horas', 'Last 24 hours'), 'border-t-emerald-500', 'text-emerald-600'], [users.total, tx('Usuarios registrados', 'Registered Users'), tx(`${ad?.summary?.actors ?? '…'} con actividad registrada`, `${ad?.summary?.actors ?? '…'} with recorded activity`), 'border-t-purple-600', 'text-purple-600'], [ad?.summary?.critical, tx('Acciones críticas', 'Critical Actions'), tx('Eliminaciones, bloqueos, rechazos o errores', 'Deletions, blocks, rejections or errors'), 'border-t-rose-600', 'text-rose-600']].map(([n, label, sub, cls, color]) =>
          <div key={label} className={`p-4 bg-white rounded-2xl border border-slate-200/80 border-t-4 ${cls} space-y-1 shadow-2xs`}><div className="text-2xl font-black text-slate-900 tabular-nums">{n ?? '…'}</div><div className="text-xs font-bold text-slate-600">{label}</div><div className={`text-[10px] font-extrabold pt-1 ${color}`}>{sub}</div></div>)}
      </div>
      <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5" data-testid="audit-log">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100"><div><h3 className="text-base font-extrabold text-slate-900">{tx('Bitácora de actividad y auditoría', 'Activity & Audit Log')}</h3><p className="text-xs text-slate-500 mt-0.5">{tx('Registro automático de altas, modificaciones, cambios de estatus e inicios de sesión. Las cuentas de la aplicación solo pueden agregar eventos, no modificarlos.', 'Automatic record of creations, changes, status updates and sign-ins. Application accounts can only append events, not modify them.')}</p></div><span className="px-3 py-1 bg-purple-50 text-purple-700 rounded-full text-xs font-bold border border-purple-100 whitespace-nowrap">{ad?.total ?? '…'} {tx('movimientos', 'movements')}</span></div>
        <div className="space-y-3 bg-slate-50/50 p-4 rounded-xl border border-slate-100">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6 gap-3">
            <label><span className="block text-xs font-extrabold text-slate-700 mb-1">{tx('Desde', 'From')}</span><input type="date" aria-label={tx('Bitácora desde', 'Log from')} value={af.from} onChange={e => setFilter('from', e.target.value)} className={filterCls} /></label>
            <label><span className="block text-xs font-extrabold text-slate-700 mb-1">{tx('Hasta', 'To')}</span><input type="date" aria-label={tx('Bitácora hasta', 'Log to')} value={af.to} onChange={e => setFilter('to', e.target.value)} className={filterCls} /></label>
            <label><span className="block text-xs font-extrabold text-slate-700 mb-1">{tx('Usuario', 'User')}</span><select aria-label={tx('Bitácora usuario', 'Log user')} value={af.actor} onChange={e => setFilter('actor', e.target.value)} className={filterCls}><option value="all">{tx('Todos los usuarios', 'All users')}</option>{sortedUsers.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
            <label><span className="block text-xs font-extrabold text-slate-700 mb-1">{tx('Rol', 'Role')}</span><select aria-label={tx('Bitácora rol', 'Log role')} value={af.role} onChange={e => setFilter('role', e.target.value)} className={filterCls}><option value="all">{tx('Todos los roles', 'All roles')}</option>{roles.items.map(r => <option key={r.code} value={r.code}>{r.name}</option>)}</select></label>
            <label><span className="block text-xs font-extrabold text-slate-700 mb-1">{tx('Módulo', 'Module')}</span><select aria-label={tx('Bitácora módulo', 'Log module')} value={af.module} onChange={e => setFilter('module', e.target.value)} className={filterCls}><option value="all">{tx('Todos los módulos', 'All modules')}</option>{(ad?.facets?.modules || []).map(m => <option key={m.code} value={m.code}>{moduleLabel(m.code, en)} ({m.count})</option>)}</select></label>
            <label><span className="block text-xs font-extrabold text-slate-700 mb-1">{tx('Acción', 'Action')}</span><select aria-label={tx('Bitácora acción', 'Log action')} value={af.action} onChange={e => setFilter('action', e.target.value)} className={filterCls}><option value="all">{tx('Todas las acciones', 'All actions')}</option>{(ad?.facets?.actions || []).map(a => <option key={a.code} value={a.code}>{actionLabel(a.code, en)} ({a.count})</option>)}</select></label>
          </div>
          <div className="flex flex-col sm:flex-row gap-3"><div className="relative flex-1"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input type="text" aria-label={tx('Buscar en bitácora', 'Search log')} value={af.q} onChange={e => setFilter('q', e.target.value)} maxLength={120} placeholder={tx('Buscar usuario, acción, módulo o detalle...', 'Search user, action, module or detail...')} className={`${filterCls} pl-9 py-2`} /></div>
            <button type="button" onClick={() => { setAf(AUDIT_EMPTY); setAq(''); setApage(1); }} className="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold rounded-lg">{tx('Limpiar filtros', 'Clear filters')}</button></div>
          {auditRangeInvalid && <p role="alert" className="text-xs font-semibold text-rose-700">{tx('La fecha inicial es mayor que la final.', 'Start date exceeds end date.')}</p>}
          <p className="text-[10px] text-slate-400">{tx('Las fechas se filtran y muestran en tu hora local (el servidor guarda UTC).', 'Dates are filtered and shown in your local time (the server stores UTC).')}</p>
        </div>
        <Err e={audit.error} />
        {audit.status === 'loading' && <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />{tx('Consultando bitácora…', 'Loading log…')}</p>}
        <div className="overflow-x-auto rounded-2xl border border-slate-200/80 shadow-2xs"><table className="w-full text-left border-collapse min-w-[1000px]">
          <thead><tr className="bg-slate-50 text-[10px] font-extrabold text-slate-500 uppercase tracking-wider border-b border-slate-200">{[tx('Fecha y hora', 'Date & time'), tx('Usuario', 'User'), tx('Módulo', 'Module'), tx('Acción', 'Action'), tx('Registro', 'Record'), tx('Cambios', 'Changes'), tx('Resultado', 'Result')].map(h => <th key={h} className="py-3 px-4">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
            {(ad?.items || []).map(ev => <tr key={ev.id} className={`align-top ${isCritical(ev) ? 'bg-rose-50/30' : 'hover:bg-slate-50/70'}`}>
              <td className="py-3 px-4 whitespace-nowrap text-[11px] font-semibold text-slate-600">{localDateTime(ev.occurred_at || ev.recorded_at) || ev.legacy_date_text || DASH}{ev.source_kind && ev.source_kind !== 'system' && <div className="text-[10px] text-slate-400 font-medium">{ev.source_kind === 'legacy_import' ? tx('Importado', 'Imported') : ev.source_kind}</div>}</td>
              <td className="py-3 px-4 min-w-[180px]"><div className="font-bold text-slate-900">{actorName(ev, en)}</div>{ev.actor_email && <div className="text-[10px] text-slate-400">{ev.actor_email}</div>}{ev.actor_id && roleByUser.get(ev.actor_id) && <div className="text-[10px] text-purple-600 font-semibold">{roleByUser.get(ev.actor_id)}</div>}</td>
              <td className="py-3 px-4 whitespace-nowrap">{moduleLabel(ev.module, en)}</td>
              <td className="py-3 px-4 min-w-[170px]"><div className="font-semibold text-slate-800">{actionLabel(ev.action, en)}</div><code className="text-[10px] text-slate-400">{ev.action}</code>{ev.detail && <div className="text-[10px] text-slate-500 mt-0.5">{ev.detail}</div>}</td>
              <td className="py-3 px-4 text-[11px]">{ev.subject_label || ev.subject_user_name || ev.legacy_record_reference || DASH}{ev.subject_kind && <div className="text-[10px] text-slate-400">{ev.subject_kind}</div>}</td>
              <td className="py-3 px-4 min-w-[220px] text-[10px] text-slate-600">{ev.changes?.length ? <ul className="space-y-0.5">{ev.changes.map(c => <li key={c.field}><span className="font-bold text-slate-700">{c.field}:</span> {c.value !== null ? c.value : `${c.before ?? DASH} → ${c.after ?? DASH}`}</li>)}</ul> : DASH}</td>
              <td className="py-3 px-4"><span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${isCritical(ev) ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>{ev.result === 'success' ? tx('Éxito', 'Success') : ev.result || DASH}</span></td>
            </tr>)}
            {audit.status === 'ready' && !ad?.items?.length && <tr><td colSpan={7} className="py-10 text-center text-xs text-slate-400 font-semibold">{tx('No hay movimientos para los filtros seleccionados.', 'No movements for the selected filters.')}</td></tr>}
          </tbody></table></div>
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600"><span>{tx('Página', 'Page')} {apage} / {aLast} · {ad?.total ?? 0} {tx('movimientos', 'movements')}</span>
          <div className="flex gap-2"><button type="button" aria-label={tx('Página anterior', 'Previous page')} disabled={apage <= 1 || audit.status === 'loading'} onClick={() => setApage(n => Math.max(1, n - 1))} className="p-2 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft size={16} /></button><button type="button" aria-label={tx('Página siguiente', 'Next page')} disabled={apage >= aLast || audit.status === 'loading'} onClick={() => setApage(n => n + 1)} className="p-2 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight size={16} /></button></div></div>
        <p className="text-[11px] text-slate-400 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" />{tx('Los valores de campos sensibles (contraseñas, hashes, tokens) nunca se envían al navegador.', 'Sensitive field values (passwords, hashes, tokens) are never sent to the browser.')}</p>
      </div>
    </div>}
  </div>;
}
