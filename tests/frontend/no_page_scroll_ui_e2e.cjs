// Interfaz · la ventana nunca se desplaza fuera del contenedor de la aplicación (regresión de la «pantalla en blanco» al elegir un
// archivo en la tarjeta 4 de Cotizaciones). SOLO LECTURA: no guarda nada (falla si el navegador envía una escritura a la API).
//
// Causa original: los campos ocultos con la clase «sr-only» (position:absolute) no tenían un contenedor posicionado; se ubicaban
// respecto del <body>, fuera del <main> con su propio scroll, y alargaban la página. Al elegir el archivo el navegador enfocaba el
// campo y desplazaba la ventana completa: la aplicación subía y quedaba una franja vacía. Comprueba:
//   1. En cada módulo del menú (con el <main> desplazado al final y la rueda del ratón de más) la ventana sigue en 0 y ningún
//      elemento «sr-only» queda colgado del <body> o del contenedor raíz.
//   2. El selector de archivos real (clic en «Elegir archivo») de la tarjeta 4 y del logotipo de Clientes y Proveedores, y el
//      selector de acción de Usuarios y roles, no desplazan la ventana.
//   3. Refuerzo del contenedor raíz: un campo «sr-only» suelto tampoco alarga la página; en impresión vuelve a «static».
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... [SF_SHOTS=<dir>] node tests/frontend/no_page_scroll_ui_e2e.cjs
const { chromium } = require('playwright');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD) { console.error('BLOCKED: solo UI local y SF_QA_PASSWORD.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const PDF = Buffer.from('%PDF-1.4\n%SupplyFlow prueba de desplazamiento\n%%EOF\n');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const writes = []; page.on('request', r => { const p = new URL(r.url()).pathname; if (r.method() !== 'GET' && p.startsWith('/api/') && !p.startsWith('/api/v1/auth/')) writes.push(`${r.method()} ${p}`); });
  // Estado de la ventana: desplazamiento, alto del documento y elementos «sr-only» colgados del <body> o del contenedor raíz.
  const state = () => page.evaluate(() => {
    const root = document.getElementById('root')?.firstElementChild; const d = document.scrollingElement;
    const loose = [...document.querySelectorAll('.sr-only')].filter(e => e.offsetParent && [document.body, root].includes(e.offsetParent)).map(e => e.outerHTML.slice(0, 90));
    return { y: window.scrollY, h: d.scrollHeight, vh: window.innerHeight, loose };
  });
  const still = s => s.y === 0 && s.h <= s.vh && !s.loose.length;
  const show = s => `scrollY=${s.y} alto=${s.h}/${s.vh}${s.loose.length ? ` sueltos=${s.loose.join(' | ')}` : ''}`;
  const toBottom = async () => {
    await page.evaluate(() => { const m = document.querySelector('main'); m.scrollTop = m.scrollHeight; });
    await page.mouse.move(900, 500); await page.mouse.wheel(0, 4000); await page.waitForTimeout(250);
  };
  const choose = async (trigger, file) => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), trigger.click()]);
    await fc.setFiles(file); await page.waitForTimeout(400);
  };
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });

    // 1. Todos los módulos del menú.
    const mods = (await page.locator('nav button').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
    const bad = [];
    for (const [i, name] of mods.entries()) {
      await page.locator('nav button').nth(i).click();
      await page.waitForTimeout(700); await toBottom();
      const s = await state(); if (!still(s)) bad.push(`${name}: ${show(s)}`);
    }
    check(`${mods.length} módulos del menú: la ventana no se desplaza ni con la rueda al final del contenido`, mods.length >= 10 && !bad.length, bad.join(' ; '));

    // 2a. Tarjeta 4 de Cotizaciones: «Elegir archivo» con el selector real.
    await page.locator('nav button').filter({ hasText: /Cotizaciones y Comparativo$/ }).click();
    await page.getByRole('button', { name: /Cotizaciones recibidas/ }).click();
    await page.getByTestId('quote-card').waitFor();
    const pick = page.getByTestId('quote-card').getByText('Elegir archivo', { exact: true });
    await pick.scrollIntoViewIfNeeded();
    await choose(pick, { name: 'oferta.pdf', mimeType: 'application/pdf', buffer: PDF });
    let s = await state();
    const holder = await page.locator('input[type=file][aria-label="PDF de la cotización"]').evaluate(i => i.offsetParent?.tagName);
    check('tarjeta 4: elegir el PDF no desplaza la ventana (antes: pantalla en blanco)', still(s), show(s));
    check('tarjeta 4: el campo de archivo queda dentro de su etiqueta (contenedor posicionado)', holder === 'LABEL', holder);
    check('tarjeta 4: el PDF elegido se muestra', (await page.getByTestId('quote-card').innerText()).includes('oferta.pdf'));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/tarjeta4-pdf-elegido.png` });
    await page.getByRole('button', { name: 'Quitar PDF' }).click();

    // 2b. Logotipo de Clientes y Proveedores (ficha nueva vacía: no se guarda nada sin pulsar el botón).
    for (const [mod, btn, id] of [['Clientes', /Nuevo cliente/, 'client-logo-file'], ['Proveedores', /Nuevo proveedor/, 'supplier-logo-file']]) {
      await page.locator('nav button').filter({ hasText: new RegExp(`${mod}$`) }).click();
      await page.getByRole('button', { name: btn }).first().click();
      const lab = page.locator(`label[for="${id}"]`); await lab.waitFor(); await lab.scrollIntoViewIfNeeded();
      await choose(lab, { name: 'logo.png', mimeType: 'image/png', buffer: PNG });
      s = await state();
      check(`${mod}: elegir el logotipo no desplaza la ventana`, still(s), show(s));
      // El logotipo elegido es un cambio sin guardar: salir de la sección pide confirmar; aquí se descarta.
      page.once('dialog', d => d.accept().catch(() => {}));
    }

    // 2c. Usuarios y roles: el selector de acción (radio «sr-only») de otra cuenta.
    await page.locator('nav button').filter({ hasText: /Usuarios y roles$/ }).click();
    await page.getByRole('button', { name: /Alta y actualización: ficha/ }).click();
    const me = (await (await page.request.get(UI + '/api/v1/auth/me')).json()).user.public_id;
    const other = (await page.getByLabel('Seleccionar usuario').locator('option').evaluateAll((o, mine) => o.map(x => x.value).filter(v => v && v !== mine), me))[0];
    await page.getByLabel('Seleccionar usuario').selectOption(other);
    const radios = page.getByRole('radiogroup', { name: 'Acción de acceso' }).locator('label');
    if (await radios.count()) {
      await radios.first().scrollIntoViewIfNeeded(); await radios.first().click(); await page.waitForTimeout(250);
      s = await state();
      check('Usuarios y roles: elegir la acción de acceso no desplaza la ventana', still(s), show(s));
    } else check('Usuarios y roles: la cuenta elegida no ofrece acciones (sin radios que probar)', true);

    // 3. Refuerzo del contenedor raíz: un «sr-only» suelto al final de un contenido largo tampoco alarga la página.
    await page.evaluate(() => {
      const m = document.querySelector('main'); const w = document.createElement('div'); w.id = 'probe-wrap';
      w.innerHTML = '<div style="height:3000px"></div><input id="probe-input" class="sr-only" aria-label="sonda">'; m.appendChild(w);
      document.getElementById('probe-input').focus();
    });
    await page.waitForTimeout(250); s = await state();
    const probe = await page.evaluate(() => { const r = { y: window.scrollY, h: document.scrollingElement.scrollHeight, vh: innerHeight }; document.getElementById('probe-wrap').remove(); return r; });
    check('refuerzo: un campo «sr-only» suelto y enfocado no alarga ni desplaza la página', probe.y === 0 && probe.h <= probe.vh, JSON.stringify(probe));
    const pos = async () => page.evaluate(() => { const c = getComputedStyle(document.getElementById('root').firstElementChild); return `${c.position}/${c.overflowY}`; });
    const screen = await pos(); await page.emulateMedia({ media: 'print' }); const print = await pos(); await page.emulateMedia({ media: 'screen' });
    check('contenedor raíz: relative/clip en pantalla y static en impresión (reportes sin recorte)', screen === 'relative/clip' && print.startsWith('static/'), `${screen} · ${print}`);

    check('ninguna escritura a la API', writes.length === 0, writes.join(', '));
    check('sin errores de JavaScript', jsErrors.length === 0, jsErrors.join(' | '));
  } catch (e) {
    check('ejecución completa', false, String(e && e.stack || e));
  } finally {
    await browser.close();
  }
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d && !ok ? `  → ${d}` : ''}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
