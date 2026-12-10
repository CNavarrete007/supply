// Usuarios y roles · E2E «Empresa / contratista» (U1, 10 dic 2026) en la interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS.
// Recorre: catálogo de empresas registradas en Contratista en la ficha (select habilitado, contratista activo en «uso general»),
// alta de un usuario con empresa (panel de confirmación con motivo y contraseña), empresa en la matriz y en la búsqueda,
// «Personal / contactos» de la empresa en Contratista, exclusión en «Responsable de compras» de Gestión del Contratista,
// regreso a «uso general» (el cambio se lista como «empresa / contratista»), select bloqueado en la propia cuenta y vista móvil.
// Escrituras permitidas: POST /api/v1/users[/{id}] desde la UI; la empresa sintética y la baja lógica final se hacen por API
// (POST /api/v1/contractors y POST /api/v1/users/{id}/status). Cualquier otra escritura se aborta y hace fallar la prueba.
// Exige C1 y U1 aplicadas y useradmin en 46 permisos. Crea 1 empresa «Empresa UI U1 …» (no se elimina) y 1 usuario *.invalid
// que al final se elimina lógicamente.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 node tests/frontend/user_company_ui_e2e.cjs
const { chromium } = require('playwright');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1') {
  console.error('BLOCKED: solo UI local sintética, SF_QA_PASSWORD y SF_SYNTHETIC_WRITES=1.'); process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const STAMP = Date.now().toString(36).toUpperCase();
const CO = `Empresa UI U1 ${STAMP} S.A. de C.V.`;
const NEW = { name: `QA UI Empresa ${STAMP}`, email: `qa.ui.co.${STAMP.toLowerCase()}@supplyflow.invalid`, position: 'Comprador de empresa UI', temp: `Temporal-${STAMP}-9x` };
const REASON = 'Asignación sintética de empresa / contratista (prueba UI U1).';

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const writes = []; const blocked = [];
  await context.route('**/api/**', route => {
    const r = route.request(); const path = new URL(r.url()).pathname;
    if (r.method() === 'GET' || /\/api\/v1\/auth\/(login|logout)$/.test(path)) return route.continue();
    if (r.method() === 'POST' && /^\/api\/v1\/users(\/[0-9a-f-]{36})?$/.test(path)) { writes.push({ path, body: r.postDataBuffer() }); return route.continue(); }
    blocked.push(`${r.method()} ${path}`); return route.abort('blockedbyclient');
  });
  const api = async p => (await page.request.get(UI + p)).json();
  const apiWrite = async (path, data, ifMatch) => {
    const csrf = (await api('/api/v1/auth/csrf')).csrf_token;
    const headers = { 'Content-Type': 'application/json', 'X-SF-CSRF': csrf, 'Idempotency-Key': crypto.randomUUID() };
    if (ifMatch !== undefined) headers['If-Match'] = `"${ifMatch}"`;
    const r = await page.request.post(UI + path, { headers, data: JSON.stringify(data) });
    return { status: r.status(), body: await r.json().catch(() => ({})) };
  };
  const userBy = async email => { for (let p = 1; p < 50; p++) { const r = await api(`/api/v1/users?page=${p}`); const u = (r.items || []).find(x => x.email === email); if (u || !(r.items || []).length) return u; } return undefined; };
  const msg = page.getByTestId('user-save-msg');
  const waitMsg = async kind => { await page.locator(`[data-testid="user-save-msg"][data-kind="${kind}"]`).waitFor({ timeout: 20000 }); return msg.innerText(); };
  const confirmPanel = page.getByTestId('user-confirm');
  const confirmSave = async () => {
    await confirmPanel.getByLabel('Motivo del alta o cambio de usuario').fill(REASON);
    await confirmPanel.getByLabel('Tu contraseña para confirmar el guardado').fill(PASSWORD);
    const resp = page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/users/.test(r.url()), { timeout: 20000 });
    await confirmPanel.getByRole('button', { name: 'Confirmar y guardar' }).click();
    return (await resp).status();
  };
  const selectUser = async email => {
    const sel = page.getByLabel('Seleccionar usuario');
    const value = await sel.locator('option').filter({ hasText: email }).getAttribute('value');
    await sel.selectOption(value);
    await page.getByTestId('user-mode').filter({ hasText: email }).waitFor();
  };
  const goUsers = async () => { await page.locator('nav button').filter({ hasText: /Usuarios y roles$/ }).click(); };
  const openForm = async () => { await page.getByRole('button', { name: /^.{0,4}Usuarios\s*Alta y actualización/ }).first().click(); await page.getByTestId('user-form').waitFor(); };
  const openMatrix = async () => { await page.getByRole('button', { name: /Matriz de usuarios/ }).first().click(); await page.getByTestId('users-matrix').waitFor(); };
  let uid = null;

  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const cat0 = await api('/api/v1/users/companies');
    if (cat0.code !== 'OK') throw new Error(`BLOCKED: /users/companies ${cat0.code} (se requieren C1, U1 y useradmin 46)`);
    const U2 = cat0.organization_option?.enabled === true; const ORG = cat0.active_contractor;
    const co = await apiWrite('/api/v1/contractors', { legal_name: CO, tax_id: `QUI${STAMP.slice(-6)}`, phone: '+52 (81) 5555-0103', email: `ui.${STAMP.toLowerCase()}@supplyflow.invalid`, address: 'Av. Sintética 300' });
    check('empresa sintética registrada en Contratista (API, cuenta catalogwrite)', co.status === 201, `${co.status} ${co.body?.error?.code || ''}`);
    const CID = co.body.id;

    // ── Ficha: catálogo de empresas
    const compResp = page.waitForResponse(r => /\/api\/v1\/users\/companies$/.test(r.url()), { timeout: 20000 });
    await goUsers();
    check('la vista consulta /users/companies (200)', (await compResp).status() === 200);
    await openForm();
    const f = page.getByTestId('user-form');
    const select = f.getByTestId('company-select');
    await select.locator(`option[value="${CID}"]`).waitFor({ state: 'attached', timeout: 20000 });
    const opts = await select.locator('option').allInnerTexts();
    check('select habilitado: «Sin empresa específica / uso general» sola, la organización como opción propia y la empresa registrada', await select.isEnabled()
      && opts[0] === 'Sin empresa específica / uso general' && opts[1] === `${ORG.name} ${U2 ? '(contratista activo)' : '(contratista activo · requiere U2)'}` && opts.includes(CO)
      && await select.locator(`option[value="${ORG.id}"]`).evaluate(o => o.disabled) === !U2, opts.slice(0, 4).join(' | '));
    const help = await f.getByTestId('company-help').innerText();
    check(U2 ? 'ayuda (U2): la organización, uso general, Personal / contactos y Responsable de compras' : 'ayuda (sin U2): explica que falta la migración U2 para elegir la organización',
      U2 ? help.includes(ORG.name) && /Personal \/ contactos.*Sin empresa específica \/ uso general.*Responsable de compras/s.test(help) : /migración U2/.test(help), help.slice(0, 300));

    // ── Alta con empresa
    await f.getByLabel('Nombre completo').fill(NEW.name);
    await f.getByLabel('Usuario / correo').fill(NEW.email);
    await f.getByLabel('Puesto de trabajo').fill(NEW.position);
    await select.selectOption(CID);
    await f.getByLabel('Rol de acceso').selectOption('buyer');
    if (!(await f.getByLabel('Permitir acceso al sistema').isChecked())) await f.getByLabel('Permitir acceso al sistema').check();
    await f.getByLabel('Contraseña', { exact: true }).fill(NEW.temp);
    await page.getByRole('button', { name: 'Guardar usuario' }).click();
    await confirmPanel.waitFor();
    const st = await confirmSave();
    const okText = await waitMsg('ok');
    const sent = writes.length ? JSON.parse(String(writes[writes.length - 1].body).split('name="payload"')[1].split('\r\n\r\n')[1].split('\r\n--')[0]) : {};
    check('alta con empresa: 201, mensaje de éxito y el payload lleva company', st === 201 && /Usuario registrado en MariaDB/.test(okText) && sent.company === CID, `${st} ${JSON.stringify(sent.company)}`);
    const u = await userBy(NEW.email); uid = u?.id;
    check('API: el usuario queda con la empresa', u?.company?.id === CID && u.company.name === CO, JSON.stringify(u?.company));
    await shot(page, 'company-form');

    // ── Matriz
    await openMatrix();
    const row = page.locator(`[data-testid="user-row"][data-email="${NEW.email}"]`);
    await row.waitFor({ timeout: 20000 });
    check('matriz: «Puesto / Empresa» muestra la empresa', (await row.innerText()).toUpperCase().includes(CO.toUpperCase()));
    await page.getByLabel('Buscar usuarios').fill(`UI U1 ${STAMP}`);
    await page.waitForTimeout(300);
    check('matriz: la búsqueda encuentra por empresa', await page.locator('[data-testid="user-row"]').count() === 1 && await row.count() === 1);
    await page.getByLabel('Buscar usuarios').fill('');

    // ── Contratista: Personal / contactos de la empresa
    await page.locator('nav button').filter({ hasText: /^.{0,4}Contratista$/ }).click();
    await page.getByRole('button', { name: /Matriz de contratistas/ }).first().click();
    const crow = page.locator('[data-testid="contractor-row"]').filter({ hasText: CO });
    await crow.waitFor({ timeout: 20000 });
    await crow.getByRole('button', { name: 'Personal' }).click();
    const dlg = page.getByRole('dialog', { name: 'Personal del contratista' });
    await dlg.getByTestId('contractor-personnel').waitFor({ timeout: 20000 });
    const dt = await dlg.innerText();
    check('Contratista · Personal de la empresa: lista a la persona asignada y explica el origen', dt.includes(NEW.name) && /Personas asignadas a esta empresa en Usuarios y roles/.test(await dlg.getByTestId('contractor-personnel-note').innerText()), dt.slice(0, 200));
    await dlg.getByRole('button', { name: 'Cerrar personal' }).click();

    // ── Gestión del Contratista: Responsable de compras
    await page.locator('nav button').filter({ hasText: /Gestión del Contratista$/ }).click();
    const buyer = page.getByLabel('Responsable de compras');
    await buyer.waitFor({ timeout: 20000 });
    await page.waitForFunction(() => document.querySelector('select[aria-label="Responsable de compras"]')?.options.length > 1, null, { timeout: 20000 });
    const bopts = await buyer.locator('option').allInnerTexts();
    check('Responsable de compras: no ofrece a la persona asignada a otra empresa; la ayuda lo explica', !bopts.some(o => o.includes(NEW.name)) && (await page.locator('body').innerText()).includes('Quien está asignado a otra empresa (Usuarios y roles → Empresa / contratista) no aparece.'), bopts.length + ' opciones');

    // ── Regreso a «uso general»
    await goUsers(); await openForm();
    await selectUser(NEW.email);
    check('ficha: carga la empresa registrada', await select.inputValue() === CID);
    await select.selectOption('');
    await page.getByRole('button', { name: 'Guardar usuario' }).click();
    await confirmPanel.waitFor();
    check('confirmación: el cambio se lista como «empresa / contratista»', (await page.locator('body').innerText()).includes('Se guardará en MariaDB: empresa / contratista.'));
    const st2 = await confirmSave();
    const sent2 = JSON.parse(String(writes[writes.length - 1].body).split('name="payload"')[1].split('\r\n\r\n')[1].split('\r\n--')[0]);
    await waitMsg('ok');
    const u2 = await userBy(NEW.email);
    check('uso general: 200, company "" en el payload y la persona sin empresa', st2 === 200 && sent2.company === '' && u2?.company === null, `${st2} ${JSON.stringify(sent2.company)} ${JSON.stringify(u2?.company)}`);
    await page.locator('nav button').filter({ hasText: /Gestión del Contratista$/ }).click();
    await page.waitForFunction(n => [...(document.querySelector('select[aria-label="Responsable de compras"]')?.options || [])].some(o => o.text.includes(n)), NEW.name, { timeout: 20000 });
    check('Responsable de compras: vuelve a ofrecerla en uso general', true);

    // ── U2: la organización (contratista activo) como opción propia
    if (U2) {
      await goUsers(); await openForm();
      await selectUser(NEW.email);
      await select.selectOption(ORG.id);
      await page.getByRole('button', { name: 'Guardar usuario' }).click();
      await confirmPanel.waitFor();
      const st3 = await confirmSave();
      const sent3 = JSON.parse(String(writes[writes.length - 1].body).split('name="payload"')[1].split('\r\n\r\n')[1].split('\r\n--')[0]);
      await waitMsg('ok');
      const u3 = await userBy(NEW.email);
      check(`U2: elegir ${ORG.name}: 200, company = id de la organización y kind organization`, st3 === 200 && sent3.company === ORG.id && u3?.company?.kind === 'organization' && u3.company.id === ORG.id,
        `${st3} ${JSON.stringify(sent3.company)} ${JSON.stringify(u3?.company)}`);
      await openMatrix();
      const row3 = page.locator(`[data-testid="user-row"][data-email="${NEW.email}"]`);
      await row3.waitFor({ timeout: 20000 });
      check('U2: la matriz muestra la organización en «Puesto / Empresa»', (await row3.innerText()).toUpperCase().includes(ORG.name.toUpperCase()));
      await page.locator('nav button').filter({ hasText: /^.{0,4}Contratista$/ }).click();
      await page.getByRole('button', { name: /Matriz de contratistas/ }).first().click();
      const orow = page.locator('[data-testid="contractor-row"]').filter({ hasText: ORG.name }).first();
      await orow.waitFor({ timeout: 20000 });
      await orow.getByRole('button', { name: 'Personal' }).click();
      const odlg = page.getByRole('dialog', { name: 'Personal del contratista' });
      await odlg.getByTestId('contractor-personnel').waitFor({ timeout: 20000 });
      const onote = await odlg.getByTestId('contractor-personnel-note').innerText();
      check(`U2: Contratista · Personal de ${ORG.name} lista a la persona y explica el uso general`, (await odlg.innerText()).includes(NEW.name)
        && /^Personas asignadas a .+ en Usuarios y roles .*Sin empresa específica \/ uso general/s.test(onote), onote.slice(0, 250));
      await shot(page, 'company-organization');
      await odlg.getByRole('button', { name: 'Cerrar personal' }).click();
      await page.locator('nav button').filter({ hasText: /Gestión del Contratista$/ }).click();
      await page.waitForFunction(n => [...(document.querySelector('select[aria-label="Responsable de compras"]')?.options || [])].some(o => o.text.includes(n)), NEW.name, { timeout: 20000 });
      check(`U2: Responsable de compras ofrece a la persona asignada a ${ORG.name}`, true);
    }

    // ── Propia cuenta: select bloqueado
    await goUsers(); await openForm();
    await selectUser('qa.admin.a@supplyflow.invalid');
    check('propia cuenta: select bloqueado con la explicación', await select.isDisabled() && /otro Master Admin/.test(await f.getByTestId('company-help').innerText()));

    // ── Móvil
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const box = await select.boundingBox();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check('móvil (390 px): select visible dentro de la pantalla y sin desplazamiento horizontal', box && box.x >= 0 && box.x + box.width <= 391 && !overflow, JSON.stringify(box));
    await shot(page, 'company-mobile');
    await page.setViewportSize({ width: 1440, height: 1000 });

    check('solo se escribió con POST /api/v1/users[/{id}] desde la UI', writes.length === (U2 ? 3 : 2) && blocked.length === 0, `${writes.map(w => w.path).join(', ')} | bloqueadas: ${blocked.join(', ')}`);
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 300));
  } catch (e) {
    check('la prueba terminó sin excepción', false, String(e && e.stack || e).slice(0, 600));
  } finally {
    try {
      const u = uid && await userBy(NEW.email);
      if (u) {
        await context.unroute('**/api/**');
        const r = await apiWrite(`/api/v1/users/${u.id}/status`, { action: 'delete', reason: REASON, actor_password: PASSWORD, confirm_email: NEW.email }, u.version);
        check('limpieza: usuario sintético eliminado (lógico)', r.status === 200, `${r.status} ${r.body?.error?.code || ''}`);
      }
    } catch (e) { check('limpieza', false, String(e)); }
    await browser.close();
  }
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nUsuarios · empresa / contratista (UI): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
