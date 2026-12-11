// Usuarios y roles · «Aplicar los 4 roles del diseño original» (tarjeta 3; 11 dic 2026, autorizado por el usuario: «Renombrar y crear»)
// E2E (Chromium) contra Vite + API + MariaDB SINTÉTICAS. ESCRIBE roles: renombra Master Admin → Administrador y Comprador → Compras,
// crea Operaciones y Consulta; comprueba el plan en pantalla, la confirmación (motivo propuesto y contraseña), el error de contraseña,
// el guardado real (If-Match = versión del plan, Idempotency-Key) y el menú resultante de un usuario de Compras (SF_NONADMIN_USER).
// Al terminar elimina Operaciones y Consulta y, con SF_ROOT_SQL_CMD, devuelve Master Admin y Comprador a su estado sintético anterior.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD='...' [SF_NONADMIN_USER=<correo>] [SF_SHOTS=<dir>] node tests/frontend/role_standard_ui_e2e.cjs
const { chromium } = require('playwright');
const { execSync } = require('node:child_process');
const crypto = require('node:crypto');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const NONADMIN = process.env.SF_NONADMIN_USER || '';
const ROOT_SQL = process.env.SF_ROOT_SQL_CMD || '';
const SHOTS = process.env.SF_SHOTS || '';
const REASON = 'Prueba sintética de la pantalla: aplicar los 4 roles del diseño original.';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1' || !ROOT_SQL) {
  console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD.'); process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };
const q = v => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`);
const managed = codes => codes.filter(c => c.startsWith('section.') || c === 'role.edit_records' || c === 'role.manage_users').sort();
const menuLabels = async page => (await page.locator('aside nav button').allInnerTexts()).map(s => s.trim().split('\n').pop().trim()).filter(Boolean);

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const sent = [];
  page.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/roles/standard/apply') sent.push({ headers: r.headers(), body: r.postDataJSON() }); });
  const json = async r => r.json().catch(() => ({}));
  const apiRoles = async () => Object.fromEntries((((await json(await page.request.get(UI + '/api/v1/roles'))).items) || []).map(r => [r.code, r]));
  const csrf = async () => (await json(await page.request.get(UI + '/api/v1/auth/csrf'))).csrf_token;
  const panel = page.getByTestId('standard-roles');
  const card = code => page.locator(`[data-testid="role-card"][data-code="${code}"]`);
  let snapshot = null; let N = null; let existed = null;
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const before = await apiRoles();
    snapshot = { master_admin: before.master_admin, buyer: before.buyer }; existed = new Set(Object.keys(before));
    check('punto de partida sintético: Master Admin y Comprador, sin Operaciones ni Consulta', snapshot.master_admin && snapshot.buyer && !before.operaciones && !before.consulta, Object.keys(before));

    await page.locator('nav button').filter({ hasText: /Usuarios y roles$/ }).click();
    await page.getByRole('button', { name: /Roles y permisos/ }).first().click();
    await card('master_admin').waitFor({ timeout: 20000 });
    await page.locator('[data-testid="standard-roles"][data-state="ready"]').waitFor({ timeout: 20000 });
    const lines = await panel.getByTestId('standard-line').allInnerTexts();
    check('plan en pantalla: 4 líneas (Administrador, Compras, Operaciones y Consulta)', lines.length === 4
      && /«Master Admin» pasa a «Administrador»/.test(lines[0]) && /«Comprador» pasa a «Compras»/.test(lines[1])
      && /^Se crea «Operaciones» \(código operaciones\): 11 sección\(es\), guarda\.$/.test(lines[2]) && /^Se crea «Consulta» \(código consulta\): 17 sección\(es\), solo consulta\.$/.test(lines[3]), lines);
    await shot(page, 'roles-originales-plan');

    await panel.getByTestId('standard-roles-open').click();
    const conf = panel.getByTestId('standard-roles-confirm');
    check('confirmación: motivo propuesto y contraseña vacía', /4 roles del diseño original/.test(await conf.getByLabel('Motivo de los roles del diseño original').inputValue())
      && await conf.getByLabel('Tu contraseña para aplicar los roles').inputValue() === '');
    await conf.getByTestId('standard-roles-apply').click();
    check('sin contraseña: aviso y nada enviado', /Escribe tu contraseña/.test(await panel.getByTestId('standard-roles-msg').innerText()) && sent.length === 0);

    await conf.getByLabel('Motivo de los roles del diseño original').fill(REASON);
    await conf.getByLabel('Tu contraseña para aplicar los roles').fill('contraseña-incorrecta-QA');
    let resp = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/roles/standard/apply', { timeout: 20000 });
    await conf.getByTestId('standard-roles-apply').click();
    const st1 = (await resp).status();
    await page.locator('[data-testid="standard-roles-msg"][data-kind="error"]').waitFor();
    check('contraseña incorrecta: 403 con mensaje y campo de contraseña vacío', st1 === 403 && /contraseña no es correcta/.test(await panel.getByTestId('standard-roles-msg').innerText())
      && await conf.getByLabel('Tu contraseña para aplicar los roles').inputValue() === '', st1);
    check('sin cambios tras el rechazo', (await apiRoles()).master_admin.name === snapshot.master_admin.name);

    await conf.getByLabel('Tu contraseña para aplicar los roles').fill(PASSWORD);
    resp = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/roles/standard/apply', { timeout: 20000 });
    await conf.getByTestId('standard-roles-apply').click();
    const st2 = (await resp).status();
    await page.locator('[data-testid="standard-roles-msg"][data-kind="ok"]').waitFor({ timeout: 20000 });
    const last = sent[sent.length - 1] || {};
    check('aplicar → 200 con If-Match (versión del plan), la misma Idempotency-Key al reintentar tras la contraseña incorrecta y solo motivo y contraseña', st2 === 200
      && /^"[a-f0-9]{16}"$/.test(last.headers?.['if-match'] || '') && /^[0-9a-f-]{36}$/.test(last.headers?.['idempotency-key'] || '')
      && sent.length === 2 && sent[0].headers['idempotency-key'] === sent[1].headers['idempotency-key'] && JSON.stringify(Object.keys(last.body || {}).sort()) === '["actor_password","reason"]', st2);
    check('mensaje de éxito en pantalla', /Roles del diseño original aplicados en MariaDB \(4 cambio\(s\)/.test(await panel.getByTestId('standard-roles-msg').innerText()));
    await page.locator('[data-testid="standard-roles"][data-state="applied"]').waitFor({ timeout: 20000 });
    check('el panel queda «Aplicados» y sin botón', await panel.getByTestId('standard-roles-applied').isVisible() && await panel.getByTestId('standard-roles-open').count() === 0);
    await card('operaciones').waitFor({ timeout: 20000 });
    const names = {};
    for (const c of ['master_admin', 'buyer', 'operaciones', 'consulta']) names[c] = (await card(c).locator('h4').innerText()).replace(/\s*(Sistema|System)\s*$/, '').trim();
    check('catálogo: Administrador, Compras, Operaciones y Consulta', names.master_admin === 'Administrador' && names.buyer === 'Compras' && names.operaciones === 'Operaciones' && names.consulta === 'Consulta', names);
    check('catálogo: descripciones del sistema original', /Acceso total al sistema, configuración, usuarios y roles\./.test(await card('master_admin').innerText())
      && /Consulta información y reportes sin modificar registros\./.test(await card('consulta').innerText()));
    await shot(page, 'roles-originales-aplicados');

    // «Editar» de cada rol en la tarjeta 3 debe quedar exactamente como las capturas del usuario (11 dic 2026: «administralos así como
    // se visualizan en las imágenes para la tarjeta 3»): nombre, descripción, las dos casillas y las 19 secciones, casilla por casilla.
    const ALL = ['Inicio y Dashboard', 'Flujo del Proceso', 'Clientes', 'Proveedores', 'Suministros de proveedores', 'Contratista', 'Solicitud / Requisición',
      'Gestión del Contratista', 'Cotizaciones y Comparativo', 'Órdenes de Compra', 'Recepción y Entrega', 'Factura', 'Servicios Operativos',
      'Automatización con IA', 'Matriz General', 'Reportes', 'Ayuda e Instructivo', 'Usuarios y roles', 'Configuración'];
    const noAdmin = ALL.filter(s => s !== 'Usuarios y roles' && s !== 'Configuración');
    const expected = {
      master_admin: { name: 'Administrador', description: 'Acceso total al sistema, configuración, usuarios y roles.', edit: true, manage: true, sections: ALL },
      buyer: { name: 'Compras', description: 'Gestiona clientes, proveedores, cotizaciones, órdenes y seguimiento de compras.', edit: true, manage: false, sections: noAdmin },
      operaciones: { name: 'Operaciones', description: 'Gestiona requisiciones, validación, recepción, entrega y trazabilidad operativa.', edit: true, manage: false,
        sections: ['Inicio y Dashboard', 'Flujo del Proceso', 'Clientes', 'Solicitud / Requisición', 'Gestión del Contratista', 'Recepción y Entrega', 'Factura',
          'Servicios Operativos', 'Matriz General', 'Reportes', 'Ayuda e Instructivo'] },
      consulta: { name: 'Consulta', description: 'Consulta información y reportes sin modificar registros.', edit: false, manage: false, sections: noAdmin },
    };
    const form = page.getByTestId('role-form');
    for (const [code, want] of Object.entries(expected)) {
      await card(code).getByRole('button', { name: 'Editar' }).click();
      await page.getByTestId('role-mode').filter({ hasText: `(${code})` }).waitFor({ timeout: 10000 });
      const got = {
        name: await form.getByLabel('Nombre del rol', { exact: true }).inputValue(),
        description: await form.getByLabel('Descripción', { exact: true }).inputValue(),
        edit: await form.getByLabel('Puede crear, editar, seleccionar, continuar y eliminar registros').isChecked(),
        manage: await form.getByLabel('Puede administrar usuarios y roles').isChecked(),
        sections: [],
      };
      for (const s of ALL) if (await form.getByLabel(s, { exact: true }).isChecked()) got.sections.push(s);
      check(`tarjeta 3 · Editar «${want.name}»: nombre, descripción, casillas y ${want.sections.length} secciones como en las capturas`,
        JSON.stringify(got) === JSON.stringify(want), { got: { ...got, sections: got.sections.length }, faltan: want.sections.filter(s => !got.sections.includes(s)), sobran: got.sections.filter(s => !want.sections.includes(s)) });
      if (SHOTS) await form.screenshot({ path: `${SHOTS}/rol-${code}.png` });
    }

    if (NONADMIN) { // Compras: 17 secciones (16 pestañas en el menú: sin Usuarios y roles ni Configuración) y guarda
      const c2 = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 }); const pn = await c2.newPage(); N = c2;
      pn.on('pageerror', e => jsErrors.push(String(e)));
      await pn.goto(UI + '/');
      await pn.locator('input[type=email]').fill(NONADMIN); await pn.locator('input[type=password]').fill(PASSWORD);
      await pn.locator('button[type=submit]').click(); await pn.locator('aside nav button').first().waitFor({ timeout: 20000 });
      const labels = await menuLabels(pn);
      check('Compras: 16 pestañas, sin Usuarios y roles ni Configuración', labels.length === 16 && !labels.some(l => /Usuarios y roles|Configuración/.test(l)), labels);
      check('Compras: sin aviso de rol sin configuración', await pn.getByTestId('role-unconfigured').count() === 0);
      await pn.locator('nav button').filter({ hasText: /Clientes$/ }).first().click();
      await pn.waitForTimeout(500);
      check('Compras: en Clientes no hay aviso «solo consulta» (puede guardar)', await pn.getByTestId('role-read-only').count() === 0);
      await shot(pn, 'menu-compras');
    }
  } catch (e) {
    check('ejecución sin excepciones', false, String(e && e.stack || e));
  } finally {
    try {
      const now = await apiRoles();
      for (const code of ['operaciones', 'consulta']) {
        const r = now[code];
        if (!r || !existed || existed.has(code)) continue; // solo los que creó esta prueba
        const d = await page.request.delete(UI + `/api/v1/roles/${code}`, { headers: { 'X-SF-CSRF': await csrf(), 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json', 'If-Match': `"${r.version}"` },
          data: { reason: REASON, actor_password: PASSWORD, confirm_name: r.name } });
        check(`limpieza: rol ${code} eliminado`, d.status() === 200, d.status() + ' ' + (await d.text()).slice(0, 200));
      }
      if (snapshot) {
        const sql = [];
        for (const [code, r] of Object.entries(snapshot)) {
          if (!r) continue;
          sql.push(`UPDATE roles SET name=${q(r.name)},description=${q(r.description)} WHERE code=${q(code)};`);
          sql.push(`DELETE rp FROM role_permissions rp JOIN roles r ON r.id=rp.role_id AND r.organization_id=rp.organization_id JOIN permissions p ON p.id=rp.permission_id WHERE r.code=${q(code)} AND (p.code LIKE 'section.%' OR p.code IN ('role.edit_records','role.manage_users'));`);
          const keep = managed((r.permissions || []).map(p => p.code));
          if (keep.length) sql.push(`INSERT INTO role_permissions (organization_id,role_id,permission_id) SELECT r.organization_id,r.id,p.id FROM roles r JOIN permissions p WHERE r.code=${q(code)} AND p.code IN (${keep.map(q).join(',')});`);
        }
        execSync(ROOT_SQL, { input: sql.join('\n'), stdio: ['pipe', 'ignore', 'pipe'] });
        const after = await apiRoles();
        check('base sintética restaurada (Master Admin y Comprador como antes)', Object.keys(snapshot).every(c => after[c]?.version === snapshot[c].version), Object.keys(snapshot).map(c => after[c]?.name));
      }
    } catch (e) { check('limpieza', false, String(e)); }
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
    if (N) await N.close();
    await browser.close();
  }
  const fails = results.filter(r => !r[1]);
  for (const [n, ok, d] of results) console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ` :: ${typeof d === 'string' ? d : JSON.stringify(d)}`));
  console.log(`${results.length - fails.length}/${results.length} PASS`);
  process.exit(fails.length ? 1 : 0);
})();
