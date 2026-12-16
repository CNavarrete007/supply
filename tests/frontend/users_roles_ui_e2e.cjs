// Usuarios y roles · E2E de interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS. Solo lectura: toda petición
// /api que no sea GET (salvo login/logout) se aborta y hace fallar la prueba. Requiere los usuarios sintéticos QA y los
// datos de prueba del sandbox (OC-QA-0001 con comprador/preparó/autorizó, RFQ-QA-0001 y el evento sintético user.block).
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... [SF_SHOTS=<dir>] node tests/frontend/users_roles_ui_e2e.cjs
const { chromium } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD) { console.error('BLOCKED: solo UI local sintética y SF_QA_PASSWORD.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const writes = []; const auditCalls = []; const directAborted = []; // POST de «Guardar usuario» que la prueba aborta en el navegador
  page.on('request', r => { if (/\/api\/v1\/audit-events/.test(r.url())) auditCalls.push(new URL(r.url()).search); });
  await context.route('**/api/**', route => {
    const r = route.request();
    if (r.method() === 'GET' || /\/api\/v1\/auth\/(login|logout)$/.test(r.url())) return route.continue();
    writes.push(`${r.method()} ${new URL(r.url()).pathname}`); return route.abort('blockedbyclient');
  });
  await stubBell(context); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await page.request.get(UI + p)).json();
    let users = []; // todas las páginas (50 por página)
    for (let n = 1; n <= 100; n++) { const p = await api(`/api/v1/users?page=${n}`); users = users.concat(p.items || []); if (!(p.items || []).length || users.length >= (p.total || 0)) break; }
    const roles = (await api('/api/v1/roles')).items;
    const buyer = users.find(u => u.email === 'qa.buyer@supplyflow.invalid');

    const waits = ['users\\?page=1', 'roles$', 'users/functions$'].map(ep => page.waitForResponse(r => new RegExp('/api/v1/' + ep).test(r.url()), { timeout: 20000 }).then(r => r.status()).catch(() => 'sin respuesta'));
    await page.locator('nav button').filter({ hasText: /Usuarios y roles$/ }).click();
    const st = await Promise.all(waits);
    check('consulta usuarios, roles y funciones observadas (200)', st.every(s => s === 200), st.join(','));
    for (const t of ['Usuarios', 'Matriz de usuarios', 'Roles y permisos', 'Resumen de acceso', 'Bitácora de actividad'])
      check(`tarjeta "${t}" visible`, await page.getByRole('button', { name: new RegExp(`^.{0,4}${t}`) }).first().isVisible());

    // Matriz (pestaña inicial)
    await page.getByText(`${users.length} mostrados`).waitFor();
    const row = name => page.getByRole('row').filter({ hasText: name });
    const rb = (await row(buyer.name).innerText()).replace(/\s+/g, ' ');
    let allShown = true; for (const u of users) allShown = allShown && await row(u.email).count() === 1;
    check('matriz con todos los usuarios reales, rol y acceso', allShown && rb.includes(buyer.email) && rb.includes('Comprador') && rb.includes('Acceso habilitado'), rb);
    check('funciones observadas en documentos', rb.includes('🛒 Comprador') && (await row('QA Admin A').innerText()).includes('✅ Autorizó') && (await row('QA Admin B').innerText()).includes('✍️ Preparó / Revisó'));
    const active = users.filter(u => u.status === 'active').length;
    check('encabezado: "N activos · M operativos" y columnas del diseño', (await page.getByTestId('users-badge').innerText()) === `${active} activos · ${users.length} operativos`
      && JSON.stringify((await page.getByTestId('users-matrix').locator('thead th').allInnerTexts()).map(x => x.trim().toUpperCase())) === JSON.stringify(['USUARIO', 'PUESTO / EMPRESA', 'FUNCIONES OPERATIVAS', 'ROL / ACCESO', 'ESTATUS', 'ÚLTIMO ACCESO', 'ACCIONES']));
    const la = buyer.last_login_at ? new Date(String(buyer.last_login_at).replace(' ', 'T').replace(/(\.\d{3})\d*$/, '$1') + 'Z').toLocaleString('es-MX') : 'Sin accesos registrados';
    check('último acceso en formato local (dd/mm/aaaa, h:mm:ss)', rb.includes(la), `${la} | ${rb}`);
    check('acciones EDITAR, BLOQUEAR y ELIMINAR habilitadas', await row(buyer.name).getByRole('button', { name: 'Editar' }).isEnabled() && await row(buyer.name).getByRole('button', { name: 'Bloquear' }).isEnabled() && await row(buyer.name).getByRole('button', { name: 'Eliminar' }).isEnabled());
    // BLOQUEAR: motivo y contraseña obligatorios; aquí solo se valida (el guardado real lo prueba user_lifecycle_ui_e2e.cjs)
    await row(buyer.name).getByRole('button', { name: 'Bloquear' }).click();
    const dlg = page.getByTestId('user-action'); await dlg.waitFor();
    await dlg.getByRole('button', { name: 'Sí, bloquear' }).click();
    check('bloquear exige motivo (mínimo 10)', await dlg.getByText('Describe el motivo (mínimo 10 caracteres).').count() === 1);
    await dlg.getByRole('textbox', { name: 'Motivo' }).fill('Baja temporal sintética de prueba');
    await dlg.getByRole('button', { name: 'Sí, bloquear' }).click();
    check('bloquear exige tu contraseña: error local sin enviar nada', (await dlg.getByTestId('user-action-msg').innerText()).includes('Escribe tu contraseña para confirmar.') && writes.length === 0);
    await dlg.getByRole('button', { name: 'Cancelar' }).click();
    // Protección: no bloquear la propia cuenta
    await row('QA Admin A').getByRole('button', { name: 'Bloquear' }).click();
    check('no puedes bloquear tu propia cuenta', (await page.getByTestId('user-action').innerText()).includes('No puedes bloquear tu propia cuenta.'));
    await page.getByTestId('user-action').getByRole('button', { name: 'Entendido' }).click();
    // ELIMINAR: con historial no se elimina
    await row(buyer.name).getByRole('button', { name: 'Eliminar' }).click();
    check('eliminar usuario con historial: no se elimina, usar Bloquear', /No se elimina: tiene historial .* usa BLOQUEAR/.test(await page.getByTestId('user-action').innerText()) && await page.getByTestId('user-action').getByRole('button', { name: 'Sí, eliminar' }).count() === 0);
    await page.getByTestId('user-action').getByRole('button', { name: 'Entendido' }).click();
    await page.getByLabel('Buscar usuarios').fill('autorizo');
    check('búsqueda por función', await page.getByText('1 mostrados').isVisible() && await row('QA Admin A').count() === 1);
    await page.getByLabel('Buscar usuarios').fill('');
    await shot(page, 'usuarios_1_matriz');

    // Usuarios · alta y actualización (formulario del diseño). Esta prueba es de solo lectura: «Guardar usuario» guarda directo (sin
    // panel, 10 dic 2026), así que su POST se intercepta y se aborta en el navegador: nunca llega a la API (el guardado real lo cubre user_write_ui_e2e.cjs).
    await row(buyer.name).getByRole('button', { name: 'Editar' }).click();
    await page.getByTestId('user-form').waitFor();
    await page.getByLabel('Nombre completo').waitFor();
    const val = async l => page.getByLabel(l, { exact: true }).inputValue();
    const form = page.getByTestId('user-form');
    check('formulario del diseño: encabezado, modo actualización y botón Guardar habilitado', (await form.innerText()).includes('Alta y actualización de usuarios') && /Modo actualización: QA/.test(await page.getByTestId('user-mode').innerText()) && await page.getByRole('button', { name: /Guardar usuario/ }).isEnabled());
    check('ficha con datos reales (editable)', await val('Nombre completo') === buyer.name && await val('Usuario / correo') === buyer.email && await val('Rol de acceso') === buyer.role_codes[0] && await val('Estatus') === 'active'
      && (await page.getByLabel('Contraseña', { exact: true }).getAttribute('placeholder')) === 'Déjala vacía para conservar la contraseña actual');
    const bf = ((await (await page.request.get(UI + '/api/v1/users/functions')).json()).items || []).find(x => x.id === buyer.id) || {};
    const buyerDocs = (bf.po_buyer || 0) + (bf.review_buyer || 0) + (bf.rfq_contact || 0); // misma suma que usersRoles/model.mjs
    check('función comprador marcada con sus documentos', await page.getByLabel('🛒 Comprador', { exact: true }).isChecked() && await page.getByText(`${buyerDocs} documento(s)`).isVisible() && !(await page.getByLabel('✅ Autorizó', { exact: true }).isChecked()));
    check('permisos de documento: estado registrado en MariaDB', !(await page.getByLabel('Autorizar Orden de Compra').isChecked()));
    await page.getByRole('button', { name: /Guardar usuario/ }).click();
    check('actualización sin cambios: "No hay cambios que guardar"', (await page.getByTestId('user-save-msg').innerText()).includes('No hay cambios que guardar'));
    await page.getByLabel('Teléfono', { exact: true }).fill('833 555 0101');
    await page.getByRole('button', { name: /Guardar usuario/ }).click();
    check('datos obligatorios faltantes en el registro (puesto) se exigen al guardar', buyer.position ? true : await form.getByText('Indica el puesto de trabajo.').count() >= 1);
    await page.getByLabel('Puesto de trabajo').fill(buyer.position || 'Comprador');
    await page.getByLabel('Autorizar Orden de Compra').check();
    await page.getByRole('button', { name: /Guardar usuario/ }).click();
    await page.locator('[data-testid="user-save-msg"]').filter({ hasText: 'No se confirmó el resultado' }).waitFor({ timeout: 10000 }).catch(() => {});
    const upMsg = await page.getByTestId('user-save-msg').innerText();
    check('actualización válida: «Guardar usuario» envía directo, sin panel ni motivo (POST interceptado y abortado: no se guarda nada)', writes.length === 1
      && /^POST \/api\/v1\/users\/[0-9a-f-]{36}$/.test(writes[0]) && await page.getByTestId('user-confirm').count() === 0 && /No se confirmó el resultado.*Guardar usuario/.test(upMsg), `${writes.join(',')} ${upMsg}`);
    directAborted.push(...writes.splice(0));
    await page.getByLabel('Usuario / correo', { exact: true }).fill('qa.admin.a@supplyflow.invalid');
    await page.getByRole('button', { name: /Guardar usuario/ }).click();
    check('correo duplicado rechazado', await form.getByText('Ya existe un usuario con ese correo.').count() >= 1);
    await shot(page, 'usuarios_2_ficha');
    // Protección: el usuario de la sesión no puede quitarse Master Admin
    await page.getByLabel('Seleccionar usuario').selectOption(users.find(u => u.email === 'qa.admin.a@supplyflow.invalid').id);
    await page.getByLabel('Rol de acceso', { exact: true }).selectOption('buyer');
    await page.getByRole('button', { name: /Guardar usuario/ }).click();
    check('sin autobloqueo: en tu propia cuenta no cambias el rol', await form.getByText(/propia cuenta solo puedes|a ti mismo/).count() >= 1);
    // Nueva captura
    await page.getByRole('button', { name: 'Limpiar' }).click();
    check('Limpiar: modo nueva captura con formulario vacío', /Modo nueva captura activo/.test(await page.getByTestId('user-mode').innerText()) && await val('Nombre completo') === '' && await val('Seleccionar usuario') === '');
    await page.getByRole('button', { name: /Guardar usuario/ }).click();
    const req = await Promise.all(['Indica el nombre completo.', 'Indica el usuario / correo.', 'Indica el puesto de trabajo.', 'Selecciona el rol de acceso.', 'La contraseña es obligatoria al habilitar el acceso al sistema.'].map(t => form.getByText(t, { exact: true }).count()));
    check('obligatorios: nombre, correo, puesto, rol y contraseña', req.every(n => n >= 1), req.join(','));
    await page.getByLabel('Nombre completo').fill('Persona Sintética QA');
    await page.getByLabel('Usuario / correo', { exact: true }).fill('persona.qa@supplyflow.invalid');
    await page.getByLabel('Puesto de trabajo').fill('Analista de compras');
    await page.getByLabel('Rol de acceso', { exact: true }).selectOption('buyer');
    await page.getByLabel('Contraseña', { exact: true }).fill('corta');
    check('contraseña sin restricciones (11 dic 2026): «corta» no muestra error y la ficha lo explica', await form.getByText(/entre 12 y 128|letras y números|La contraseña es obligatoria/).count() === 0
      && (await form.innerText()).includes('Sin requisitos de longitud ni de caracteres'));
    check('sin opción de contraseña temporal en la ficha', await page.getByTestId('password-mode').count() === 0 && await form.getByText(/Temporal:/).count() === 0);
    check('hasta aquí no se envió nada', writes.length === 0, writes.join(','));
    await page.getByLabel('Permitir acceso al sistema').uncheck();
    check('sin acceso: la contraseña se deshabilita y deja de ser obligatoria', await page.getByLabel('Contraseña', { exact: true }).isDisabled());
    await page.getByLabel('Fotografía del personal').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082', 'hex') });
    check('fotografía: vista previa y "Eliminar fotografía" habilitado', await form.getByRole('img', { name: 'Vista previa de la fotografía' }).count() === 1 && await page.getByRole('button', { name: 'Eliminar fotografía' }).isEnabled());
    await page.getByRole('button', { name: /Guardar usuario/ }).click();
    await page.locator('[data-testid="user-save-msg"]').filter({ hasText: 'No se confirmó el resultado' }).waitFor({ timeout: 10000 }).catch(() => {});
    check('alta válida: «Guardar usuario» envía directo, sin panel ni motivo (POST interceptado y abortado: no se guarda nada)', writes.length === 1
      && writes[0] === 'POST /api/v1/users' && await page.getByTestId('user-confirm').count() === 0, writes.join(','));
    directAborted.push(...writes.splice(0));
    await page.getByRole('button', { name: 'Eliminar fotografía' }).click();
    await form.getByRole('img', { name: 'Vista previa de la fotografía' }).waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    check('Eliminar fotografía vuelve a las iniciales', await form.getByRole('img', { name: 'Vista previa de la fotografía' }).count() === 0);
    await shot(page, 'usuarios_3_alta');

    // Roles · crear o editar rol + catálogo (solo lectura: guardar y eliminar piden confirmación y aquí nunca se envían; el guardado real lo cubre role_write_ui_e2e.cjs)
    await page.getByRole('button', { name: /Roles y permisos/ }).first().click();
    const master = roles.find(r => r.code === 'master_admin');
    const card = code => page.locator(`[data-testid="role-card"][data-code="${code}"]`);
    await card('master_admin').waitFor();
    // Desde que el servidor aplica los permisos por rol (11 dic 2026), Master Admin sin configuración registrada tiene acceso
    // efectivo a las 19 secciones (antes la tarjeta contaba solo las 12 pantallas conectadas que exigían Master Admin).
    check('catálogo con roles reales, conteo de usuarios, secciones y modo', (await card('master_admin').innerText()).includes(`${master.users} usuario(s)`) && (await card('master_admin').innerText()).includes('19 secciones') && (await card('master_admin').innerText()).includes('Edición')
      && (await card('buyer').innerText()).includes('0 secciones') && (await page.getByTestId('roles-badge').innerText()) === `${roles.length} roles`);
    check('tarjeta 3 sin el panel «Roles del diseño original» (quitado a petición del usuario, 11 dic 2026)', await page.getByTestId('standard-roles').count() === 0
      && await page.getByText(/Aplicar los 4 roles/).count() === 0);
    check('nuevo rol: modo nueva captura con Inicio y Ayuda marcados', /Modo nueva captura activo/.test(await page.getByTestId('role-mode').innerText()) && await page.getByLabel('Inicio y Dashboard', { exact: true }).isChecked() && await page.getByLabel('Ayuda e Instructivo', { exact: true }).isChecked() && !(await page.getByLabel('Clientes', { exact: true }).isChecked()));
    await card('master_admin').getByRole('button', { name: 'Editar' }).click();
    await page.getByTestId('role-mode').filter({ hasText: 'Modo edición' }).waitFor({ timeout: 5000 }).catch(() => {});
    for (let i = 0; i < 25 && !(await val('Nombre del rol') === master.name && await page.getByLabel('Clientes', { exact: true }).isChecked()); i++) await page.waitForTimeout(200); // el formulario se precarga en un efecto
    check('editar rol: acceso efectivo por sección precargado', await val('Nombre del rol') === master.name && /Modo edición: Master Admin \(master_admin\)/.test(await page.getByTestId('role-mode').innerText()) && await page.getByLabel('Clientes', { exact: true }).isChecked() && await page.getByLabel('Flujo del Proceso', { exact: true }).isChecked() && await page.getByLabel('Configuración', { exact: true }).isChecked());
    await page.getByRole('button', { name: /Guardar rol/ }).click();
    check('editar sin cambios: "No hay cambios que guardar"', (await page.getByTestId('role-save-msg').innerText()).includes('No hay cambios'));
    // 14 dic 2026: Master Admin y Administrador son roles administradores (acceso total): sus casillas se muestran marcadas y no se
    // modifican (el servidor además responde 422 MASTER_ROLE_REQUIRED; ver role_write_http_check y role_defaults_http_check).
    await page.getByLabel('Puede administrar usuarios y roles').click({ force: true });
    check('Master Admin no puede perder la administración (casilla de solo lectura, sigue marcada)', await page.getByLabel('Puede administrar usuarios y roles').isChecked()
      && await page.getByLabel('Puede administrar usuarios y roles').getAttribute('aria-disabled') === 'true' && /Administrador y Master Admin son el mismo rol/.test(await page.getByTestId('role-flags-note').innerText()));
    await page.getByRole('button', { name: /Nuevo rol/ }).click();
    await page.getByRole('button', { name: /Guardar rol/ }).click();
    check('nuevo rol: nombre obligatorio', await page.getByTestId('role-form').getByText('Indica el nombre del rol.', { exact: true }).count() >= 1);
    await page.getByLabel('Nombre del rol').fill('Comprador');
    await page.getByRole('button', { name: /Guardar rol/ }).click();
    check('nuevo rol: nombre duplicado rechazado', await page.getByTestId('role-form').getByText('Ya existe un rol con ese nombre.').count() >= 1);
    await page.getByLabel('Nombre del rol').fill('Operaciones QA');
    await page.getByLabel('Descripción').fill('Gestiona requisiciones y recepción (sintético)');
    await page.getByLabel('Puede crear, editar, seleccionar, continuar y eliminar registros').check();
    await page.getByLabel('Solicitud / Requisición', { exact: true }).check();
    await page.getByRole('button', { name: /Guardar rol/ }).click();
    const rm = await page.getByTestId('role-confirm').innerText();
    check('nuevo rol válido: pide confirmación con código y secciones, y no envía nada sin confirmar', rm.includes('Confirmar el alta del rol') && rm.includes('código operaciones_qa') && rm.includes('3 sección(es)') && writes.length === 0, rm);
    await page.getByTestId('role-confirm').getByRole('button', { name: 'Confirmar y guardar rol' }).click();
    check('confirmar sin motivo: error local, sin enviar nada', (await page.getByTestId('role-save-msg').innerText()).includes('Escribe el motivo') && writes.length === 0);
    await page.getByTestId('role-confirm').getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('button', { name: 'Limpiar' }).click();
    check('Limpiar deja el formulario vacío', await val('Nombre del rol') === '' && !(await page.getByLabel('Inicio y Dashboard', { exact: true }).isChecked()));
    await card('buyer').getByRole('button', { name: 'Eliminar' }).click();
    check('eliminar rol en uso: no puede eliminarse', (await page.getByTestId('role-delete').innerText()).includes('los roles en uso no pueden eliminarse') && await page.getByTestId('role-delete').getByRole('button', { name: 'Sí, eliminar' }).count() === 0);
    await page.getByTestId('role-delete').getByRole('button', { name: 'Entendido' }).click();
    await card('master_admin').getByRole('button', { name: 'Eliminar' }).click();
    check('eliminar rol del sistema: no puede eliminarse', (await page.getByTestId('role-delete').innerText()).includes('rol del sistema'));
    await page.getByTestId('role-delete').getByRole('button', { name: 'Entendido' }).click();
    await shot(page, 'usuarios_3_roles');

    // Resumen de seguridad y acceso: indicadores, filtro exacto en la matriz y recomendaciones con datos reales
    await page.getByRole('button', { name: /Resumen de acceso/ }).first().click();
    await page.getByTestId('access-summary').waitFor();
    const kpis = (await page.getByTestId('access-kpi').allInnerTexts()).map(x => x.replace(/\s+/g, ' ').trim());
    const withAccess = users.filter(u => u.access_enabled && u.credential_state === 'local_validated' && u.status === 'active').length;
    const inactive = users.filter(u => u.status !== 'active').length;
    // Compradores = usuarios con documentos de comprador (OC, validaciones internas o contacto de RFQ). Las pruebas de escritura de
    // Gestión del Contratista registran validaciones con un responsable sintético: el conteo se toma de la API, no fijo.
    // Desde el 9 dic 2026 también cuentan las funciones DECLARADAS en la ficha (excepción allow function.*).
    const fns = ((await (await page.request.get(UI + '/api/v1/users/functions')).json()).items || []);
    const fnOf = id => fns.find(f => f.id === id) || {};
    const declared = (u, k) => (u.permission_overrides || []).some(o => o.code === `function.${k}` && o.effect === 'allow');
    const buyersN = users.filter(u => { const f = fnOf(u.id); return (f.po_buyer || 0) + (f.review_buyer || 0) + (f.rfq_contact || 0) > 0 || declared(u, 'buyer'); }).length;
    const preparersN = users.filter(u => (fnOf(u.id).po_preparer || 0) > 0 || declared(u, 'preparer')).length;
    const authorizersN = users.filter(u => (fnOf(u.id).po_authorizer || 0) > 0 || declared(u, 'authorizer')).length;
    check('resumen: 6 indicadores del diseño con conteos reales', JSON.stringify(kpis) === JSON.stringify([`${users.length} Personas Usuarios y perfiles operativos`, `${withAccess} Con acceso Pueden iniciar sesión`, `${buyersN} Compradores Listas de compras y RFQ`, `${preparersN} Preparó / Revisó Órdenes y cotizaciones`, `${authorizersN} Autorizadores Aprobación de documentos`, `${inactive} Inactivos / bloqueados No aparecen en listas activas`]), kpis.join(' | '));
    // Conteo real de Master Admin activos con acceso (el sandbox puede tener más de 2: p. ej. el tercer firmante del control interno).
    const adminsN = users.filter(u => (u.role_codes || []).includes('master_admin') && u.access_enabled && u.credential_state === 'local_validated' && u.status === 'active').length;
    check('recomendación de administradores con el conteo real', await page.getByText(new RegExp(`Hay ${adminsN} cuenta\\(s\\) Master Admin activa\\(s\\)`)).isVisible() && (await page.getByTestId('rec-admin').getAttribute('data-level')) === (adminsN >= 2 ? 'ok' : 'warn'), `${adminsN}`);
    check('recomendación de contraseñas con credenciales pendientes y cuentas sin uso', /credencial pendiente de activación · \d+ cuenta\(s\) con acceso no han iniciado sesión en 90 días/.test(await page.getByTestId('rec-passwords').innerText()));
    await shot(page, 'usuarios_4_resumen');
    await page.getByRole('button', { name: /^Compradores: / }).click();
    await page.getByTestId('kpi-filter').waitFor();
    check('indicador "Compradores" abre la matriz filtrada (mismo conteo)', await page.getByText(`${buyersN} mostrados`).isVisible() && await row(buyer.name).count() === 1 && (await page.getByTestId('kpi-filter').innerText()).includes('Compradores'));
    await page.getByRole('button', { name: 'Quitar filtro Compradores' }).click();
    check('quitar el filtro vuelve a mostrar a todos', await page.getByText(`${users.length} mostrados`).isVisible() && await page.getByTestId('kpi-filter').count() === 0);

    // Bitácora
    const first = page.waitForResponse(r => /\/api\/v1\/audit-events\?page=1&page_size=25$/.test(r.url()));
    await page.getByRole('button', { name: /Bitácora de actividad/ }).first().click();
    check('bitácora consulta el servidor (200)', (await first).status() === 200);
    const log = page.getByTestId('audit-log');
    await log.locator('tbody tr').first().waitFor();
    const sum = (await api('/api/v1/audit-events?page_size=1')).summary;
    check('KPI movimientos totales = MariaDB', Number((await page.getByText('Movimientos totales', { exact: true }).locator('xpath=preceding-sibling::div[1]').innerText()).trim()) === sum.total, String(sum.total));
    check('25 movimientos por página', await log.locator('tbody tr').count() === 25);
    const blockResp = page.waitForResponse(r => /action=user\.block/.test(r.url()));
    await page.getByLabel('Bitácora acción').selectOption('user.block');
    check('filtro de acción en el servidor (200)', (await blockResp).status() === 200);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="audit-log"] tbody tr').length === 1);
    const ev = await log.locator('tbody tr').first().innerText();
    check('cambios con valores sensibles protegidos', ev.includes('password_hash: [protegido]') && ev.includes('status: active → blocked') && !ev.includes('no-debe-verse'), ev);
    await page.getByLabel('Bitácora acción').selectOption('all');
    const actorResp = page.waitForResponse(r => new RegExp(`actor=${buyer.id}`).test(r.url()));
    await page.getByLabel('Bitácora usuario').selectOption(buyer.id);
    check('filtro por usuario en el servidor', (await actorResp).status() === 200);
    await page.getByLabel('Bitácora usuario').selectOption('all');
    const qResp = page.waitForResponse(r => /q=regulariz/.test(r.url()));
    await page.getByLabel('Buscar en bitácora').fill('regulariz');
    check('búsqueda con espera (debounce) en el servidor', (await qResp).status() === 200);
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    await page.getByLabel('Bitácora desde').fill('2026-11-10');
    await page.getByLabel('Bitácora hasta').fill('2026-11-01');
    check('rango de fechas inválido no consulta', await page.getByText('La fecha inicial es mayor que la final.').isVisible());
    await page.getByLabel('Bitácora hasta').fill('2026-11-30');
    await page.waitForResponse(r => /from=2026-11-\d\d\+\d\d%3A\d\d%3A\d\d.*to=2026-12-0[01]|from=2026-11-\d\d\+\d\d%3A\d\d%3A\d\d&to=/.test(r.url())).catch(() => null);
    check('filtro de fechas enviado como límites UTC', auditCalls.some(s => /from=2026-11-(09|10)\+\d\d%3A\d\d%3A\d\d/.test(s)), auditCalls.slice(-3).join(' | '));
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    await log.locator('tbody tr').nth(1).waitFor();
    await shot(page, 'usuarios_5_bitacora');

    check('sin escrituras a la API (solo los 2 guardados directos, abortados en el navegador)', writes.length === 0 && directAborted.length === 2, `${writes.join(', ')} | ${directAborted.join(', ')}`);
    check('sin errores JavaScript', jsErrors.length === 0, jsErrors.join(' | '));
  } catch (e) {
    check('flujo sin excepción', false, e.stack || String(e));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/usuarios_zz_error.png` }).catch(() => {});
  } finally { await browser.close(); }
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nUsuarios y roles UI: ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
