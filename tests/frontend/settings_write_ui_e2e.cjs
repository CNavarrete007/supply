// Configuración · GUARDADO desde la interfaz (14 dic 2026) · E2E (Chromium) contra Vite + API + MariaDB SINTÉTICAS.
// Exige SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD: siembra la configuración sintética con tests/tools/settings_seed.py (que se niega si
// encuentra configuración real) y la vuelve a sembrar al terminar. Guarda las cinco pestañas desde los botones «Guardar», comprueba
// cada valor con GET /api/v1/settings (no con el código de la pantalla), los encabezados del POST (CSRF, If-Match, Idempotency-Key),
// el logotipo servido por /settings/logo, la versión nueva de la política, el conflicto de versión (otra sesión guardó: 412 con
// «Recargar pestaña») y el reintento tras perder la respuesta (misma Idempotency-Key: el servidor no guarda dos veces).
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... SF_SYNTHETIC_WRITES=1 SF_ROOT_SQL_CMD=<cmd> [SF_SHOTS=<dir>] node tests/frontend/settings_write_ui_e2e.cjs
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const path = require('path');
const zlib = require('zlib');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
const ADMIN = process.env.SF_USER || 'qa.admin.a@supplyflow.invalid';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD || process.env.SF_SYNTHETIC_WRITES !== '1' || !process.env.SF_ROOT_SQL_CMD) {
  console.error('BLOCKED: solo UI local sintética con SF_QA_PASSWORD, SF_SYNTHETIC_WRITES=1 y SF_ROOT_SQL_CMD.'); process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const TABS = ['Identidad y formatos', 'Matriz de parámetros', 'Aprobaciones de cotización', 'Condiciones de cotización', 'Correos automáticos'];
const seed = () => {
  const out = execFileSync('python3', [path.join(__dirname, '..', 'tools', 'settings_seed.py'), 'seed'], { encoding: 'utf8', env: { ...process.env, SF_USER: ADMIN } });
  const r = JSON.parse(out.trim().split('\n').pop());
  if (!r.ok) { console.error('BLOCKED: settings_seed.py', out); process.exit(2); }
};
function png(w, h, rgb) {
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill(rgb).flat())])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  seed();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 2000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const posts = []; // {path, headers, status}
  let loseNextResponse = false;
  await context.route('**/api/v1/settings/**', async route => {
    const r = route.request();
    if (r.method() !== 'POST') return route.continue();
    const h = r.headers();
    const entry = { path: new URL(r.url()).pathname, csrf: /^[a-f0-9]{64}$/.test(h['x-sf-csrf'] || ''), ifMatch: h['if-match'] || '', key: h['idempotency-key'] || '', type: h['content-type'] || '' };
    posts.push(entry);
    if (loseNextResponse) { // el servidor guarda, pero la respuesta no llega al navegador
      loseNextResponse = false; const resp = await route.fetch(); entry.status = resp.status(); entry.lost = true; return route.abort('failed');
    }
    const resp = await route.fetch(); entry.status = resp.status(); return route.fulfill({ response: resp });
  });
  const T = id => page.getByTestId(id);
  const api = async p => (await page.request.get(UI + p)).json();
  const tab = async i => { await page.locator('button').filter({ hasText: TABS[i - 1] }).first().click(); await page.waitForTimeout(250); };
  const msg = async section => flat(await T(`cfg-msg-${section}`).innerText());
  const kind = section => T(`cfg-msg-${section}`).getAttribute('data-kind');
  const saved = async section => { await T(`cfg-msg-${section}`).and(page.locator('[data-kind=success],[data-kind=error],[data-kind=locked]')).waitFor({ timeout: 20000 }); return msg(section); };
  const shot = async name => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `settings_write_${name}.png`), fullPage: false }); };
  const val = n => page.locator(`[name=${n}]`).inputValue();
  const logoWidth = w => page.waitForFunction(w => { const i = document.querySelector('[data-testid=cfg-logo]'); return !!i && i.complete && i.naturalWidth === w; }, w, { timeout: 10000 }).then(() => true, () => false);
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill(ADMIN); await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click(); await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const ws = await api('/api/v1/settings/write-status');
    check('write-status habilitado en el entorno sintético', ws.enabled === true && ws.code === 'OK' && ws.can_write === true, JSON.stringify(ws));
    const s0 = await api('/api/v1/settings');
    await page.locator('nav button').filter({ hasText: /Configuración$/ }).click();
    await T('cfg-root').and(page.locator('[data-write-mode=enabled]')).waitFor({ timeout: 20000 });
    await T('cfg-save-identity').waitFor({ timeout: 20000 });
    check('sin aviso verde superior con el guardado habilitado', (await T('cfg-status').count()) === 0 && !/datos de mariadb/i.test(flat(await T('cfg-root').innerText())));
    await shot('banner');

    // ---- Pestaña 1: identidad predeterminada de Grupo Gerez (la sembrada es la «importada»: sin usuario en updated_by) ----
    const gerezPng = require('fs').readFileSync(path.join(__dirname, '..', '..', 'src', 'assets', 'grupo-gerez-logo.png'));
    check('identidad importada en MariaDB (sin usuario que la guardara)', !s0.meta.legacy_branding?.updated_by && s0.identity.system_name !== 'GRUPO GEREZ', JSON.stringify(s0.meta.legacy_branding));
    check('la pestaña 1 abre con Grupo Gerez (nombre, texto inferior y empresa) sin guardar nada', await val('nombreSistema') === 'GRUPO GEREZ' && await val('textoInferior') === 'Customs & Logistics Worldwide'
      && await val('empresaContratista') === 'Trámites Aduanales Gerez S.C.' && posts.length === 0);
    check('nota de identidad predeterminada con el nombre importado', (await T('cfg-identity-default').innerText()).includes(s0.identity.system_name)
      && await page.locator('img[alt="Logotipo Principal"]').evaluate(img => img.complete && img.naturalWidth === 512));
    await shot('tab1_default');
    await T('cfg-save-identity').click();
    const mg = await saved('identity'); const sg = await api('/api/v1/settings'); const pg = posts.at(-1);
    check('Guardar: Grupo Gerez queda en MariaDB (GET /settings) con su usuario', await kind('identity') === 'success' && mg.includes('Guardado correctamente: la identidad e idiomas')
      && sg.identity.system_name === 'GRUPO GEREZ' && sg.identity.slogan === 'Customs & Logistics Worldwide' && sg.identity.company === 'Trámites Aduanales Gerez S.C.' && !!sg.meta.legacy_branding?.updated_by, mg);
    check('identidad: POST multipart con CSRF, If-Match de su versión e Idempotency-Key', pg.path === '/api/v1/settings/identity' && pg.type.startsWith('multipart/form-data') && pg.csrf
      && pg.ifMatch === `"${s0.versions.identity}"` && /^[0-9a-f-]{36}$/.test(pg.key) && pg.status === 200, JSON.stringify(pg));
    const servedG = await page.request.get(UI + '/api/v1/settings/logo');
    check('Grupo Gerez: /settings/logo devuelve exactamente el PNG del globo', servedG.status() === 200 && Buffer.compare(await servedG.body(), gerezPng) === 0);
    check('tras guardar: muestra el globo guardado y ya no la nota de identidad predeterminada', await logoWidth(512) && (await T('cfg-identity-default').count()) === 0);
    await shot('tab1_gerez');

    // ---- Pestaña 1: nombre, idioma y logotipo (reemplazar el logotipo guardado) ----
    await page.locator('[name=nombreSistema]').fill('SupplyFlow QA Guardado');
    await page.locator('[name=idiomaProveedores]').selectOption(s0.identity.supplier_document_language === 'en' ? 'Español' : 'English');
    const logo = png(6, 4, [190, 30, 45]);
    await page.locator('input[type=file][accept^="image/"]').setInputFiles({ name: 'logo-qa.png', mimeType: 'image/png', buffer: logo });
    await T('cfg-save-identity').click();
    const m1 = await saved('identity');
    const s1 = await api('/api/v1/settings');
    const p1 = posts.at(-1);
    check('identidad: «Guardado correctamente» y GET /settings con el nombre y el idioma nuevos', await kind('identity') === 'success' && m1.includes('Guardado correctamente: la identidad e idiomas')
      && s1.identity.system_name === 'SupplyFlow QA Guardado' && s1.identity.slogan === 'Customs & Logistics Worldwide' && s1.identity.supplier_document_language !== s0.identity.supplier_document_language && s1.identity.logo.configured === true, m1);
    check('identidad: el segundo guardado lleva la versión nueva (If-Match)', p1.ifMatch === `"${sg.versions.identity}"` && p1.key !== pg.key && p1.status === 200, JSON.stringify(p1));
    const served = await page.request.get(UI + '/api/v1/settings/logo');
    check('logotipo: /settings/logo devuelve exactamente la imagen elegida', served.status() === 200 && Buffer.compare(await served.body(), logo) === 0);
    check('logotipo: la pantalla muestra el archivo nuevo (no el globo anterior)', await logoWidth(6));
    check('identidad: el formulario quedó con lo guardado', await val('nombreSistema') === 'SupplyFlow QA Guardado');
    await shot('tab1');
    await T('cfg-save-identity').click();
    check('identidad: volver a guardar sin cambios → «Sin cambios por guardar» sin llamar a la API', (await msg('identity')).includes('Sin cambios por guardar') && posts.length === 2);

    // Otra sesión guarda la pestaña 5 mientras aquí se trabaja en otras pestañas (el formulario 5 de esta pantalla queda atrasado).
    const csrf0 = (await (await page.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const e0 = s1.email;
    const otherMail = await page.request.post(UI + '/api/v1/settings/email', { headers: { 'X-SF-CSRF': csrf0, 'If-Match': `"${s1.versions.email}"`, 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' },
      data: { internal_enabled: e0.internal_enabled, cc_buyer: e0.cc_buyer, cc_admin: e0.cc_admin, client_enabled: e0.client_enabled, req_created: e0.req_created, process_updates: e0.process_updates,
        quote_client: e0.quote_client, delivery: e0.delivery, invoice: e0.invoice, sender_name: e0.sender_name, reply_to: e0.reply_to || '', client_language: e0.client_language || 'document', max_recipients: 33 } });
    check('otra sesión guarda correos (máximo 33)', otherMail.status() === 200);

    // ---- Pestaña 2: IVA y días de alerta; luego conflicto de versión ----
    await tab(2);
    await page.locator('[name=ivaDefecto]').fill('8.5'); await page.locator('[name=diasAlerta]').fill('7');
    await T('cfg-save-params').click();
    const m2 = await saved('params'); const s2 = await api('/api/v1/settings');
    check('parámetros: guardados (IVA 8.5, alerta 7)', await kind('params') === 'success' && Number(s2.parameters.tax_pct) === 8.5 && s2.parameters.alert_days === 7 && posts.at(-1).ifMatch === `"${s1.versions.parameters}"`, m2);
    await page.locator('[name=ivaDefecto]').fill('9');
    // Otra sesión guarda la misma pestaña antes que esta pantalla.
    const csrf = (await (await page.request.get(UI + '/api/v1/auth/csrf')).json()).csrf_token;
    const other = await page.request.post(UI + '/api/v1/settings/parameters', { headers: { 'X-SF-CSRF': csrf, 'If-Match': `"${s2.versions.parameters}"`, 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' },
      data: { currency: s2.parameters.currency, req_prefix: s2.parameters.req_prefix, po_prefix: s2.parameters.po_prefix, alert_days: 10, min_quotes: s2.parameters.min_quotes, tax_pct: String(s2.parameters.tax_pct) } });
    check('otra sesión guarda parámetros (alerta 10)', other.status() === 200);
    await T('cfg-save-params').click();
    const m2b = await saved('params');
    check('conflicto: 412 con la explicación y el botón «Recargar pestaña»', await kind('params') === 'error' && m2b.includes('La configuración cambió') && await T('cfg-reload-params').isVisible(), m2b);
    await shot('tab2_conflict');
    await T('cfg-reload-params').click(); await page.waitForTimeout(800);
    check('Recargar pestaña: trae lo que guardó la otra sesión', await val('diasAlerta') === '10' && await val('ivaDefecto') === '8.5');
    await page.locator('[name=ivaDefecto]').fill('9'); await T('cfg-save-params').click();
    const s2c = await (await saved('params'), api('/api/v1/settings'));
    check('tras recargar: se guarda sin perder lo de la otra sesión', await kind('params') === 'success' && Number(s2c.parameters.tax_pct) === 9 && s2c.parameters.alert_days === 10);

    // ---- Pestaña 3: límite por artículo → versión nueva de la política ----
    await tab(3);
    await page.locator('[name=limiteArticulo]').fill('65000');
    await T('cfg-save-approvals').click();
    const m3 = await saved('approvals'); const s3 = await api('/api/v1/settings');
    const setup = await api('/api/v1/quotes/customer-quote-setup');
    check('aprobaciones: guardadas con «Nueva versión v2» de la política', await kind('approvals') === 'success' && m3.includes('Nueva versión v2') && s3.approvals.policy.version_number === 2
      && Number(s3.approvals.policy.unit_price_limit) === 65000, m3);
    check('Cotizaciones aplica la versión 2', setup.policies.some(p => p.applies_to === 'customer_quote' && p.version_number === 2));
    await page.waitForTimeout(300);
    check('la pestaña muestra la política versionada v2', (await T('cfg-policy').innerText()).includes('Política versionada vigente v2'));
    await shot('tab3');

    // ---- Pestaña 4: editar la primera condición (multilínea) ----
    await tab(4);
    await page.locator('form textarea').first().fill('Precios en {CURRENCY}.\nVigencia: 15 días.');
    await T('cfg-save-conditions').click();
    const m4 = await saved('conditions'); const s4 = await api('/api/v1/settings');
    check('condiciones: guardadas con salto de línea', await kind('conditions') === 'success' && s4.conditions[0].es === 'Precios en {CURRENCY}.\nVigencia: 15 días.' && s4.conditions.length === s0.conditions.length, m4);

    // ---- Pestaña 5: un interruptor y el correo para responder; respuesta perdida y reintento ----
    await tab(5);
    await page.locator('input[name=avisarAvances]').click();
    await T('cfg-save-email').click();
    const m5s = await saved('email');
    check('pestaña con datos anteriores: 412 aunque otras pestañas se recargaron (no sobrescribe a la otra sesión)', await kind('email') === 'error' && posts.at(-1).status === 412
      && (await api('/api/v1/settings')).email.max_recipients === 33, m5s);
    await T('cfg-reload-email').click(); await page.waitForTimeout(800);
    check('Recargar pestaña 5: trae el máximo 33 de la otra sesión', await val('maxDestinatarios') === '33');
    await page.locator('input[name=avisarAvances]').click();
    await page.locator('[name=correoResponder]').fill('compras.qa@supplyflow.invalid');
    loseNextResponse = true;
    await T('cfg-save-email').click();
    const m5 = await saved('email');
    check('respuesta perdida: error de red, la pantalla permite reintentar', await kind('email') === 'error' && posts.at(-1).lost === true && posts.at(-1).status === 200, m5);
    await T('cfg-save-email').click();
    const m5b = await saved('email'); const s5 = await api('/api/v1/settings');
    const [lost, retry] = posts.slice(-2);
    check('reintento: misma Idempotency-Key y el servidor no guarda dos veces («solicitud repetida»)', retry.key === lost.key && retry.status === 200 && m5b.includes('solicitud repetida')
      && s5.email.process_updates === !s0.email.process_updates && s5.email.reply_to === 'compras.qa@supplyflow.invalid' && s5.email.max_recipients === 33, m5b);

    // ---- Pestaña 5: límite diario de destinatarios (se guarda en legacy_email y lo usa «Consultar cuota disponible») ----
    check('límite diario: sin guardar muestra el predeterminado 1,500', s5.email.daily_limit === null && await val('limiteDiario') === '1500', await val('limiteDiario'));
    const nPosts = posts.length;
    await T('cfg-email-daily-limit').fill('0'); await T('cfg-save-email').click();
    const m5z = await saved('email');
    check('límite diario 0: la pantalla lo rechaza sin llamar a la API', await kind('email') === 'error' && /entre 1 y 10,000/.test(m5z) && posts.length === nPosts, m5z);
    await T('cfg-email-daily-limit').fill('100'); await T('cfg-save-email').click();
    const m5l = await saved('email'); const s6 = await api('/api/v1/settings');
    check('límite diario 100: guardado en MariaDB', await kind('email') === 'success' && s6.email.daily_limit === 100 && s6.email.max_recipients === 33
      && posts.at(-1).status === 200 && posts.at(-1).path === '/api/v1/settings/email', m5l);
    await T('cfg-check-quota').click();
    await T('cfg-quota-toast').and(page.locator('[data-status=ready]')).waitFor({ timeout: 10000 });
    const q6 = await api('/api/v1/settings/email-quota'); const toast6 = flat(await T('cfg-quota-toast').innerText());
    check('aviso de la esquina: usa el límite guardado (100) y lo indica', q6.daily_limit === 100 && q6.limit_source === 'saved'
      && toast6.includes(`${q6.available.toLocaleString('es-MX')} destinatarios disponibles`) && toast6.includes('de 100') && toast6.includes('guardado en la pestaña 5'), toast6);
    await shot('tab5');
    await T('cfg-quota-close').click();
    await T('cfg-save-email').click();
    await T('cfg-msg-email').filter({ hasText: 'Sin cambios por guardar' }).waitFor({ timeout: 10000 });
    check('mismo límite otra vez: «Sin cambios por guardar» sin llamar a la API', (await msg('email')).includes('Sin cambios por guardar') && posts.length === nPosts + 1);

    // ---- Inglés ----
    await page.locator('header button').filter({ hasText: 'English' }).click(); await page.waitForTimeout(300);
    await T('cfg-root').locator('h2').filter({ hasText: /^Settings$/ }).waitFor({ timeout: 10000 });
    check('inglés: tampoco hay aviso superior con el guardado habilitado', (await T('cfg-status').count()) === 0 && !/mariadb data/i.test(flat(await T('cfg-root').innerText())));
    await page.locator('header button').filter({ hasText: 'Español' }).click();
    check('cada POST de la pantalla llevó CSRF, If-Match e Idempotency-Key', posts.every(p => p.csrf && /^"[a-f0-9]{32}"$/.test(p.ifMatch) && p.key));
  } catch (err) {
    check('ejecución sin excepciones', false, String(err).slice(0, 400));
  } finally {
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
    await browser.close();
    seed();
  }
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nConfiguración · guardado (UI): ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
