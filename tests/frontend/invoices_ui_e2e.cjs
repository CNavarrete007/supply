// Factura · E2E de interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS. Esta prueba NO escribe: toda petición /api que no
// sea GET (salvo login/logout) se aborta y se registra (el guardado real lo cubre invoice_write_ui_e2e.cjs). Valores esperados
// calculados desde la API (FAC-QA-0001 vencida con acuse, FAC-QA-0002 cancelada y FAC-QA-0003 pagada en MXN; las tres son
// importadas: de consulta).
// «UUID / Folio fiscal» depende de la migración FU1 (write-status.fiscal_uuid): la prueba sigue la rama que reporta la base. Con
// SF_SIMULATE_PRE_FU1=1 la respuesta de write-status se reescribe EN EL NAVEGADOR como una base sin FU1 (64 caracteres ASCII) para
// probar esa rama de la pantalla sin tocar la columna.
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... [SF_SHOTS=<dir>] [SF_SIMULATE_PRE_FU1=1] node tests/frontend/invoices_ui_e2e.cjs
const { chromium } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD) { console.error('BLOCKED: solo UI local sintética y SF_QA_PASSWORD.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const flat = s => String(s).replace(/\s+/g, ' ');
const money = (v, c) => `$${new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))} ${c}`;

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: UI });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  if (process.env.SF_SIMULATE_PRE_FU1 === '1') await page.route('**/api/v1/invoices/write-status', async route => {
    const res = await route.fetch(); const j = await res.json(); j.fiscal_uuid = { fu1: false, ascii: true, max_chars: 64, max_bytes: 64 };
    await route.fulfill({ response: res, json: j });
  });
  const writes = []; let postTried = false;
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
    const list = await api('/api/v1/invoices?page=1&page_size=50');
    const ctrl = await api('/api/v1/invoices/control');
    const inv = f => list.items.find(x => x.folio === f);

    // 2 · Matriz (tarjeta por defecto): Facturas por cliente → matriz de un cliente
    const first = page.waitForResponse(r => /\/api\/v1\/invoices\?page=1/.test(r.url()));
    await page.locator('nav button').filter({ hasText: /^.{0,3}Factura$/ }).click();
    check('matriz consulta MariaDB (200)', (await first).status() === 200);
    check('sin aviso de "módulo en preparación"', await page.getByText('Módulo en preparación').count() === 0);
    for (const t of ['Registro de factura', 'Matriz de facturas', 'Control de facturación']) check(`tarjeta "${t}" visible`, await page.getByRole('button', { name: new RegExp(t) }).first().isVisible());
    check('sin aviso de modo consulta (guardado habilitado: write-status OK)', await page.getByText(/Modo consulta MariaDB/).count() === 0 && await page.getByTestId('invoice-write-notice').count() === 0);
    const f1 = inv('FAC-QA-0001');
    const mx = page.getByTestId('invoice-matrix');
    await mx.getByTestId('invoice-client-card').first().waitFor();
    const mt = flat(await mx.innerText());
    check('diseño: título, Facturas por cliente e instrucción', ['Matriz de facturas', 'Concentrado de facturas relacionadas con requisiciones, órdenes de compra y entregas aceptadas.', 'Facturas por cliente', 'Selecciona un cliente para abrir únicamente la matriz de facturas de ese cliente.'].every(x => mt.includes(x)), mt.slice(0, 300));
    check('"+ Nueva factura" y "← Volver a clientes" habilitados', await mx.getByRole('button', { name: /Nueva factura/ }).isEnabled() && await mx.getByRole('button', { name: /Volver a clientes/ }).isEnabled());
    check('buscador del diseño', await mx.getByRole('searchbox', { name: 'Buscar cliente' }).getAttribute('placeholder') === 'Buscar cliente, factura, proyecto o RFC...');
    const cc = list.summary.client_cards;
    const plural = n => (n === 1 ? 'cliente' : 'clientes');
    check(`contador "${cc.items.length} de ${cc.clients_total} ${plural(cc.clients_total)}"`, (await page.getByTestId('invoice-client-badge').innerText()).trim() === `${cc.items.length} de ${cc.clients_total} ${plural(cc.clients_total)}`);
    check('tarjeta "Todas las facturas" + una por cliente', await mx.getByTestId('invoice-client-card').count() === cc.items.length + 1 && await mx.getByTestId('invoice-client-card').first().getAttribute('data-client') === 'Todas las facturas');
    const c1 = cc.items.find(x => x.name === f1.client_name);
    const card1 = mx.locator(`[data-testid="invoice-client-card"][data-client="${c1.name}"]`);
    const ct1 = flat(await card1.innerText());
    check('tarjeta del cliente: RFC, facturas, pendientes, vencidas, pagadas', ct1.includes(`RFC ${c1.tax_id || 'sin registrar'}`) && [`${c1.invoices} FACTURAS`, `${c1.pending} PENDIENTES`, `${c1.overdue} VENCIDAS`, `${c1.paid} PAGADAS`].every(x => ct1.toUpperCase().includes(x)), ct1);
    check('tarjeta: facturado y por cobrar por moneda (sin mezclar)', c1.money.every(m => ct1.includes(money(m.invoiced, m.currency)) && (Number(m.outstanding) > 0 ? ct1.includes(`Por cobrar ${money(m.outstanding, m.currency)}`) : true)), ct1);
    check('tarjeta: requisiciones, canceladas y proyecto', ct1.includes(`${c1.requisitions} requisición(es)`) && (!c1.cancelled || ct1.includes(`${c1.cancelled} cancelada(s)`)) && (!c1.projects || ct1.includes(c1.projects)));
    const cs = page.waitForResponse(r => /\/invoices\?.*q=B-0003/.test(r.url()) && /page_size=1/.test(r.url()));
    await mx.getByRole('searchbox', { name: 'Buscar cliente' }).fill('B-0003');
    check('búsqueda de clientes en el servidor (200)', (await cs).status() === 200);
    await page.getByTestId('invoice-client-badge').filter({ hasText: /^1 de/ }).waitFor();
    check('búsqueda por número de factura encuentra al cliente', await card1.count() === 1);
    await mx.getByRole('searchbox', { name: 'Buscar cliente' }).fill('zz-no-existe-qa');
    await mx.getByTestId('invoice-cards-empty').waitFor();
    check('sin coincidencias: mensaje y "0 de N"', (await mx.getByTestId('invoice-cards-empty').innerText()).includes('Ningún cliente coincide con "zz-no-existe-qa".') && (await page.getByTestId('invoice-client-badge').innerText()).startsWith('0 de'));
    await mx.getByRole('button', { name: /Volver a clientes/ }).click();
    await card1.waitFor();
    check('"Volver a clientes" limpia la búsqueda', await mx.getByRole('searchbox', { name: 'Buscar cliente' }).inputValue() === '');

    const byClient = page.waitForResponse(r => new RegExp(`/invoices\\?.*client=${c1.id}`).test(r.url()));
    await card1.getByRole('button', { name: /Abrir matriz/ }).click();
    check('matriz del cliente filtrada en el servidor (200)', (await byClient).status() === 200);
    await page.getByRole('row').filter({ hasText: 'FAC-QA-0001' }).waitFor();
    const hd = flat(await page.getByTestId('invoice-client-head').innerText());
    check('encabezado del cliente con conteos y RFC', hd.includes(`${c1.name} · Matriz de facturas`) && hd.includes(`${c1.invoices} factura(s) · RFC ${c1.tax_id || 'sin registrar'} · ${c1.requisitions} requisición(es)`), hd);
    check('solo facturas de ese cliente', (await page.getByRole('row').count()) - 1 === list.items.filter(x => x.client_name === c1.name).length);
    const r1 = flat(await page.getByRole('row').filter({ hasText: 'FAC-QA-0001' }).innerText());
    check('fila: número, UUID, requisición, OC, cliente/proyecto, emisor, total, estatus original y acuse', [f1.invoice_number, f1.fiscal_uuid, f1.requisition, 'OC-QA-0001', f1.client_name, 'PRY-QA01', 'Grupo Gerez QA', money(f1.total_amount, 'USD'), 'Pendiente de pago', '1 acuse(s)'].every(x => r1.includes(x)), r1);
    check('vencida en rojo con días de atraso', (await page.getByRole('row').filter({ hasText: 'FAC-QA-0001' }).locator('td.text-rose-600').count()) === 1 && /\d+ días/.test(r1));
    check('cancelada muestra su estatus original', flat(await page.getByRole('row').filter({ hasText: 'FAC-QA-0002' }).innerText()).includes('Cancelada'));
    const sumTxt = flat(await page.getByText(/^Facturado vigente/).innerText());
    check('facturado vigente por moneda (sin canceladas, sin mezclar)', list.summary.money.every(m => sumTxt.includes(money(m.amount, m.currency))) && !sumTxt.includes(money(3480, 'USD')), sumTxt);
    const row1 = page.getByRole('row').filter({ hasText: 'FAC-QA-0001' });
    check('VER ARCHIVO, EDITAR, CANCELAR y ELIMINAR habilitados', await row1.getByRole('button', { name: 'VER ARCHIVO' }).isEnabled() && await row1.getByRole('button', { name: 'EDITAR' }).isEnabled() && await row1.getByRole('button', { name: 'CANCELAR' }).isEnabled() && await row1.getByRole('button', { name: 'ELIMINAR' }).isEnabled());
    const fileRes = page.waitForResponse(r => r.url().endsWith(`/api/v1/invoices/${f1.id}/file`));
    await row1.getByRole('button', { name: 'VER ARCHIVO' }).click();
    check('VER ARCHIVO consulta el servidor: importada sin contenido en SupplyFlow → 409', (await fileRes).status() === 409);
    await page.getByTestId('invoice-file-view').filter({ hasText: 'proviene del sistema anterior' }).waitFor();
    check('VER ARCHIVO de importada: explica que solo se conservan sus datos (sin descarga)', await page.getByTestId('invoice-file-view').locator('a[href]').count() === 0);
    await page.getByTestId('invoice-file-view').getByRole('button', { name: 'Cerrar' }).click();
    const byState = page.waitForResponse(r => /\/invoices\?.*state=overdue/.test(r.url()) && /client=/.test(r.url()));
    await page.getByRole('combobox', { name: 'Estatus' }).selectOption('overdue');
    check('filtro por estatus en el servidor (200)', (await byState).status() === 200);
    await page.getByText(`${list.items.filter(x => x.client_name === c1.name && x.state === 'overdue').length} facturas`).waitFor();
    check('solo vencidas', await page.getByRole('row').filter({ hasText: 'FAC-QA-0003' }).count() === 0);
    await page.getByRole('combobox', { name: 'Estatus' }).selectOption('all');
    const searched = page.waitForResponse(r => /\/invoices\?.*q=B-0003/.test(r.url()) && /client=/.test(r.url()));
    await page.getByRole('searchbox', { name: 'Buscar', exact: true }).fill('B-0003');
    check('búsqueda dentro del cliente en el servidor (200)', (await searched).status() === 200);
    await page.getByText('1 facturas').waitFor();
    await page.getByRole('searchbox', { name: 'Buscar', exact: true }).fill('');
    await page.getByRole('row').filter({ hasText: 'FAC-QA-0001' }).waitFor();
    await shot(page, 'fac_2_matriz');

    // CANCELAR / ELIMINAR de facturas importadas: el diálogo explica por qué no procede (las de SupplyFlow las cubre la prueba de escritura)
    for (const [f, btn, id] of [['FAC-QA-0001', 'ELIMINAR', 'invoice-delete'], ['FAC-QA-0003', 'ELIMINAR', 'invoice-delete'], ['FAC-QA-0002', 'ELIMINAR', 'invoice-delete'], ['FAC-QA-0001', 'CANCELAR', 'invoice-cancel'], ['FAC-QA-0002', 'CANCELAR', 'invoice-cancel']]) {
      await page.getByRole('row').filter({ hasText: f }).getByRole('button', { name: btn }).click();
      const dg = page.getByTestId(id);
      check(`${btn} ${f} (importada): de consulta, sin botón de confirmar`, (await dg.innerText()).includes('Proviene del sistema anterior (importada)') && await dg.getByRole('button', { name: /^(Eliminar|Cancelar factura)$/ }).count() === 0);
      await dg.getByRole('button', { name: 'Cerrar' }).last().click();
    }
    check('las facturas siguen en la matriz', await page.getByRole('row').filter({ hasText: 'FAC-QA-0002' }).count() === 1);

    // EDITAR abre la tarjeta 1: una importada se muestra en solo consulta
    await row1.getByRole('button', { name: 'EDITAR' }).click();
    await page.getByTestId('invoice-mode').filter({ hasText: 'Solo consulta: FAC-QA-0001 proviene del sistema anterior' }).waitFor();
    check('EDITAR abre Registro de factura (importada: solo consulta)', await page.getByTestId('invoice-form').getByLabel('Número de factura', { exact: true }).inputValue() === f1.invoice_number && await page.getByLabel('Requisición entregada y aceptada').inputValue() === f1.requisition_id);
    await page.getByRole('button', { name: /Matriz de facturas/ }).first().click();
    await page.getByRole('row').filter({ hasText: 'FAC-QA-0001' }).waitFor();
    check('al volver, conserva el cliente abierto', (await page.getByTestId('invoice-client-head').innerText()).includes(c1.name));
    await mx.getByRole('button', { name: /Volver a clientes/ }).click();
    await card1.waitFor();
    const allRes = page.waitForResponse(r => /\/invoices\?.*client=all/.test(r.url()));
    await mx.getByRole('button', { name: 'Abrir matriz: Todas las facturas' }).click();
    check('"Todas las facturas" consulta todas (200)', (await allRes).status() === 200);
    await page.getByText(`${list.total} facturas`).waitFor();
    check('vista general con todas las facturas', (await page.getByRole('row').count()) - 1 === Math.min(25, list.total));
    await mx.getByRole('button', { name: /Nueva factura/ }).click();
    await page.getByTestId('invoice-mode').filter({ hasText: 'Modo nueva captura activo' }).waitFor();
    check('"+ Nueva factura" abre Registro de factura en nueva captura', await page.getByLabel('Requisición entregada y aceptada').inputValue() === '');
    await page.getByRole('button', { name: /Matriz de facturas/ }).first().click();
    await page.getByRole('row').filter({ hasText: 'FAC-QA-0001' }).waitFor();

    // Detalle
    await page.getByRole('row').filter({ hasText: 'FAC-QA-0001' }).getByRole('button', { name: /Ver$/ }).click();
    await page.getByTestId('invoice-detail').waitFor();
    const dt = flat(await page.getByTestId('invoice-detail').innerText());
    check('detalle: OC principal, acuse con firmante, rol, método e integridad', ['OC-QA-0001 (principal)', 'Aceros Sintéticos del Norte', 'Receptor Sintético', 'Cuentas por pagar', 'Acuse de recibo de factura', 'verified', 'proviene del sistema anterior: solo se conservan sus datos'].every(x => dt.includes(x)), dt.slice(0, 500));
    check('detalle: historial (importada sin movimientos en SupplyFlow)', (await page.getByTestId('invoice-history').innerText()).includes('Sin movimientos registrados en SupplyFlow'));
    check('sin enlaces de descarga', await page.getByTestId('invoice-detail').locator('a[href]').count() === 0);
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();

    // 1 · Registro de factura (formulario del diseño; guardar valida y NO escribe)
    await page.getByRole('button', { name: /Registro de factura/ }).click();
    const reqs = await api('/api/v1/invoices/requisitions');
    const r = reqs.items.find(x => x.folio === 'QA01-REQ-2026-SF4EA4');
    const form = page.getByTestId('invoice-form');
    await form.waitFor();
    const ft = flat(await form.innerText());
    check('encabezado del diseño: datos, etapa 8 y paso', ['Datos de la factura', 'La factura corresponde a la etapa 8', 'Paso 8 · Factura'].every(x => ft.includes(x)), ft.slice(0, 300));
    check('modo nueva captura activo', (await page.getByTestId('invoice-mode').innerText()).includes('Modo nueva captura activo'));
    check('aviso para seleccionar requisición', await page.getByText('Selecciona una requisición entregada y aceptada para cargar su contexto.').isVisible());
    const iv = l => form.getByLabel(l, { exact: true }).inputValue();
    const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    check('valores iniciales: emisión hoy, MXN, Registrada', await iv('Fecha de emisión') === today && await iv('Moneda') === 'MXN' && await iv('Estatus') === 'registered');
    for (const [l, ph] of [['Número de factura', 'Ej. A-1058'], ['UUID / Folio fiscal', 'Ej. 6F9619FF-8B86-D011-B42D-00C04FC964FF'], ['Condiciones / método de pago', 'Ej. Transferencia · Crédito 30 días']]) check(`placeholder "${ph}"`, await form.getByLabel(l, { exact: true }).getAttribute('placeholder') === ph);
    check('sin archivo cargado', (await page.getByTestId('invoice-file').innerText()).includes('No se ha cargado ningún archivo de factura.'));
    // UUID / Folio fiscal: captura LIBRE y sin límite (8-9 dic 2026). Un UUID del CFDI pegado del PDF toma su formato; lo demás se guarda como se escribe.
    const uuidIn = form.getByLabel('UUID / Folio fiscal', { exact: true }); const uuidHint = form.getByTestId('invoice-uuid-hint');
    const EX = '6F9619FF-8B86-D011-B42D-00C04FC964FF'; const leave = () => form.getByLabel('Número de factura', { exact: true }).focus();
    await page.waitForFunction(() => document.querySelector('[data-testid="invoice-uuid-hint"]')?.dataset.fu1 !== '', null, { timeout: 10000 }).catch(() => {});
    const FU1 = await uuidHint.getAttribute('data-fu1') === '1'; console.log(`  · base ${FU1 ? 'CON' : 'SIN'} la migración FU1`);
    check('UUID: ayuda de captura libre con el campo vacío (sin maxlength)', (await uuidHint.innerText()).includes(FU1 ? 'Captura libre: cualquier carácter, sin límite' : 'por ahora el sistema admite hasta 64 caracteres') && await uuidIn.getAttribute('maxlength') === null);
    const paste = async t => { await uuidIn.fill(''); await page.evaluate(x => navigator.clipboard.writeText(x), t); await uuidIn.focus(); await page.keyboard.press('Control+V'); return uuidIn.inputValue(); };
    const pasted = [];
    for (const t of [' 6F9619FF-8B86-D011-B42D-00C04FC964FF', '6f9619ff-8b86-d011-\nb42d-00c04fc964ff ', '6F9619FF–8B86–D011–B42D–00C04FC964FF', 'UUID: 6F9619FF-8B86-D011-B42D-00C04FC964FF', '6F9619FF8B86D011B42D00C04FC964FF']) pasted.push(await paste(t));
    check('UUID pegado del PDF (espacios, salto de línea, guion –, prefijo «UUID:», sin guiones) → 36 caracteres en mayúsculas', pasted.every(v => v === EX), pasted.join(' | '));
    check('UUID del CFDI: «✓ Formato de UUID del CFDI» con los 36 caracteres visibles bajo el campo', await uuidHint.getAttribute('data-kind') === 'uuid' && (await uuidHint.innerText()).includes(`Formato de UUID del CFDI: ${EX}`) && await uuidIn.getAttribute('title') === EX);
    await page.keyboard.type('7'); await leave();
    check('un carácter de más se conserva como texto libre, sin alerta (37 caracteres)', await uuidIn.inputValue() === `${EX}7` && await uuidHint.getAttribute('data-kind') === 'text' && (await uuidHint.innerText()).includes(FU1 ? 'Texto libre · 37 caracteres' : 'Texto libre · 37 de 64 caracteres') && await form.getByRole('alert').count() === 0);
    await uuidIn.fill(''); await uuidIn.focus(); await page.keyboard.type('Folio DO11 sin timbrar', { delay: 5 }); await leave();
    check('texto libre tecleado (letra O, espacios): se conserva tal cual y sin alerta', await uuidIn.inputValue() === 'Folio DO11 sin timbrar' && await form.getByRole('alert').count() === 0 && await uuidHint.getAttribute('data-ok') === '1');
    await uuidIn.fill('6f9619ff-8b86-d011-b42d-00c04fc964'); await leave();
    check('UUID incompleto o en minúsculas: se acepta como texto libre (sin alerta)', await uuidIn.inputValue() === '6f9619ff-8b86-d011-b42d-00c04fc964' && await form.getByRole('alert').count() === 0);
    if (FU1) {
      await uuidIn.fill('Recepción en trámite · Folio № 7 «ñ» € 😀'); await leave();
      check('FU1 · cualquier carácter (acentos, ñ, №, «», €, emoji): se conserva tal cual y sin alerta', await uuidIn.inputValue() === 'Recepción en trámite · Folio № 7 «ñ» € 😀' && await form.getByRole('alert').count() === 0);
      const LONG = 'Folio ñ € '.repeat(1500); await uuidIn.fill(LONG); await leave();
      check('FU1 · texto de 15 000 caracteres: no se recorta ni alerta y la ayuda cuenta los caracteres', (await uuidIn.inputValue()).length === LONG.length && await form.getByRole('alert').count() === 0
        && (await uuidHint.innerText()).includes('Texto libre · 14,999 caracteres'), await uuidHint.innerText());
    } else {
      await uuidIn.fill('X'.repeat(70)); await leave();
      check('sin FU1 · más de 64 caracteres: no se recorta; al salir del campo explica el límite de esta base y la migración FU1', (await uuidIn.inputValue()).length === 70 && await form.getByRole('alert').filter({ hasText: /máximo 64 caracteres; tiene 70.*Contacta al administrador/ }).count() === 1);
      await uuidIn.fill('Folio en trámite'); await leave();
      check('sin FU1 · acento: señala el carácter y la migración FU1', await form.getByRole('alert').filter({ hasText: /revisa: «á».*Contacta al administrador/ }).count() === 1);
    }
    await uuidIn.fill(''); await leave();
    check('UUID vacío: sin error (es opcional) y vuelve la ayuda', await form.getByRole('alert').count() === 0 && (await uuidHint.innerText()).includes('Captura libre'));
    check('"Ver archivo" y "Quitar archivo" deshabilitados sin archivo', await form.getByRole('button', { name: /Ver archivo/ }).isDisabled() && await form.getByRole('button', { name: /Quitar archivo/ }).isDisabled());
    for (const t of ['Guardar factura', 'Limpiar', 'Calcular total', 'Ver matriz']) check(`botón "${t}" habilitado`, await form.getByRole('button', { name: new RegExp(t) }).isEnabled());
    await form.getByRole('button', { name: /Guardar factura/ }).click();
    check('guardar vacío: exige la requisición (validación)', (await page.getByTestId('invoice-save-msg').innerText()).includes('Selecciona la requisición entregada y aceptada.'));
    check('errores por campo visibles', await form.getByRole('alert').filter({ hasText: 'Indica el número de factura.' }).count() === 1 && await form.getByRole('alert').filter({ hasText: /Adjunta el archivo de la factura/ }).count() === 1);

    const ctxRes = page.waitForResponse(x => x.url().endsWith(`/api/v1/invoices/requisitions/${r.id}`));
    await page.getByLabel('Requisición entregada y aceptada').selectOption(r.id);
    check('contexto de la requisición desde MariaDB (200)', (await ctxRes).status() === 200);
    await page.getByTestId('invoice-context').waitFor();
    const cx = await api(`/api/v1/invoices/requisitions/${r.id}`);
    const lastActive = cx.invoices.filter(x => x.state !== 'cancelled').at(-1);
    check('nueva captura: receptor = cliente; emisor y moneda de la última factura vigente', await iv('Receptor / razón social') === cx.requisition.client_name && await iv('Emisor / razón social') === (lastActive?.issuer || '') && await iv('Moneda') === (lastActive?.currency || 'MXN'));
    const chips = flat(await page.getByTestId('invoice-context').innerText());
    check('requisición con varias facturas permite elegir (FAC-QA-0001/0002/0003)', ['FAC-QA-0001', 'FAC-QA-0002', 'FAC-QA-0003'].every(x => chips.includes(x)), chips.slice(0, 300));
    const rNow = (await api(`/api/v1/invoices/requisitions/${r.id}`)).readiness;
    check('contexto: estado de recepción/aceptación del servidor y entrega con aceptación traducida', (rNow.ready ? chips.includes('Recibida al 100 % y aceptada por el cliente.') : /Recepción incompleta|Entrega no aceptada/.test(chips)) && chips.includes('ENT-QA-0001 (2026-10-22 · Aceptada)'), chips.slice(0, 400));
    await page.getByTestId('invoice-context').getByRole('button', { name: /FAC-QA-0001/ }).click();
    await page.getByTestId('invoice-mode').filter({ hasText: 'Solo consulta: FAC-QA-0001' }).waitFor();
    check('importada: muestra los datos registrados', await iv('Número de factura') === f1.invoice_number && await iv('UUID / Folio fiscal') === f1.fiscal_uuid && await iv('Emisor / razón social') === 'Grupo Gerez QA' && Number(await iv('Total')) === Number(f1.total_amount) && await iv('Moneda') === 'USD' && await iv('Condiciones / método de pago') === 'Transferencia · Crédito 30 días' && await iv('Estatus') === 'pending_payment');
    check('archivo registrado privado (sin enlaces públicos)', (await page.getByTestId('invoice-file').innerText()).includes('Archivo registrado (privado)') && await form.locator('a[href]').count() === 0);
    check('importada: campos, archivo y Guardar deshabilitados; sin «Cancelar factura»', await form.getByLabel('Observaciones', { exact: true }).isDisabled() && await form.getByLabel('Total', { exact: true }).isDisabled() && await form.getByLabel('Archivo de la factura').isDisabled() && await form.getByRole('button', { name: /Guardar factura/ }).isDisabled() && await form.getByRole('button', { name: /Cancelar factura/ }).count() === 0);

    await page.getByRole('button', { name: /Nueva factura/ }).first().click();
    await page.getByTestId('invoice-mode').filter({ hasText: 'Modo nueva captura activo' }).waitFor();
    check('nueva factura: formulario limpio en la misma requisición', await iv('Número de factura') === '' && await iv('Observaciones') === '' && await page.getByLabel('Requisición entregada y aceptada').inputValue() === r.id);
    check('nueva factura: vuelve a tomar receptor/emisor/moneda del contexto', await iv('Receptor / razón social') === cx.requisition.client_name && await iv('Emisor / razón social') === (lastActive?.issuer || '') && await iv('Moneda') === (lastActive?.currency || 'MXN'));
    await form.getByLabel('Número de factura', { exact: true }).fill(f1.invoice_number);
    await form.getByLabel('Subtotal', { exact: true }).fill('100');
    await form.getByLabel('Impuestos', { exact: true }).fill('16');
    await form.getByRole('button', { name: /Calcular total/ }).click();
    check('Calcular total = subtotal + impuestos', await iv('Total') === '116.00');
    await form.getByRole('button', { name: /Guardar factura/ }).click();
    check('número duplicado entre facturas vigentes', await form.getByRole('alert').filter({ hasText: 'Ya existe una factura vigente con ese número' }).count() === 1);
    await form.getByLabel('Número de factura', { exact: true }).fill('QA-E2E-1058');
    await form.getByLabel('Total', { exact: true }).fill('120');
    await form.getByRole('button', { name: /Guardar factura/ }).click();
    check('total incongruente con subtotal + impuestos', await form.getByRole('alert').filter({ hasText: 'no coincide con subtotal + impuestos (116.00)' }).count() === 1);
    await form.getByLabel('Total', { exact: true }).fill('116');
    await form.getByLabel('Archivo de la factura').setInputFiles({ name: 'falsa.pdf', mimeType: 'text/html', buffer: Buffer.from('<script>alert(1)</script>') });
    check('archivo HTML disfrazado: "Ver archivo" deshabilitado', await form.getByRole('button', { name: /Ver archivo/ }).isDisabled());
    await form.getByRole('button', { name: /Guardar factura/ }).click();
    check('archivo HTML disfrazado: rechazado', await form.getByRole('alert').filter({ hasText: 'El archivo debe ser PDF, XML o imagen' }).count() === 1);
    await form.getByLabel('Archivo de la factura').setInputFiles({ name: 'factura-qa.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%sintetico QA\n%%EOF\n') });
    check('archivo mostrado (nombre, tipo, tamaño)', /factura-qa\.pdf · application\/pdf · \d+ B/.test(await page.getByTestId('invoice-file').innerText()));
    // Chromium sin interfaz descarga los PDF en lugar de mostrarlos: la vista previa se comprueba con una imagen PNG.
    await form.getByLabel('Archivo de la factura').setInputFiles({ name: 'factura-qa.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64') });
    const pop = context.waitForEvent('page', { timeout: 8000 });
    await form.getByRole('button', { name: /Ver archivo/ }).click();
    const pv = await pop; await pv.waitForURL(/^blob:/, { timeout: 8000 }).catch(() => {});
    check('"Ver archivo" abre vista previa local (blob:, mismo archivo, sin red)', pv.url().startsWith('blob:') && await pv.locator('img').count() === 1, pv.url()); await pv.close();
    await form.getByLabel('Archivo de la factura').setInputFiles({ name: 'factura-qa.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%sintetico QA\n%%EOF\n') });
    // El intento de POST requiere una requisición lista (recibida al 100 % y aceptada): la del expediente QA01 u otra sintética.
    const ready = rNow.ready ? r : reqs.items.find(x => x.ready);
    if (ready && ready.id !== r.id) { await page.getByLabel('Requisición entregada y aceptada').selectOption(ready.id); await page.getByTestId('invoice-context').getByText(ready.folio).first().waitFor(); }
    if (ready) {
    await form.getByRole('button', { name: /Guardar factura/ }).click();
    await page.getByTestId('invoice-save-msg').filter({ hasText: 'No se confirmó el guardado' }).waitFor();
    const nm = flat(await page.getByTestId('invoice-save-msg').innerText());
    check('Guardar envía el POST real (aquí abortado por la prueba): sin respuesta → reintentar sin duplicar', nm.includes('No se confirmó el guardado (sin respuesta del sistema)') && writes.includes('POST /api/v1/invoices'), nm);
    check('tras el corte el formulario conserva lo capturado (no se bloquea)', await iv('Número de factura') === 'QA-E2E-1058' && await form.getByRole('button', { name: /Guardar factura/ }).isEnabled());
    } else check('sin requisiciones listas en la base sintética: no se intenta el POST', true);
    postTried = !!ready;
    await shot(page, 'fac_1_registro');
    await form.getByRole('button', { name: /Quitar archivo/ }).click();
    check('"Quitar archivo" limpia la selección', (await page.getByTestId('invoice-file').innerText()).includes('No se ha cargado ningún archivo de factura.') && await form.getByLabel('Archivo de la factura').inputValue() === '');
    // Facturable con recepción parcial (al menos una entrega aceptada, autorizado 9 dic 2026): etiqueta propia en el selector.
    const rp = reqs.items.find(x => x.invoiceable && !x.ready && !x.invoiced);
    if (rp) {
      const op = await page.getByLabel('Requisición entregada y aceptada').locator(`option[value="${rp.id}"]`).innerText();
      check('selector: «facturable (recepción parcial)» cuando tiene una entrega aceptada', op.endsWith('facturable (recepción parcial)'), op);
    }
    const blocked = x => x.invoiceable === undefined ? !x.ready : !x.invoiceable;
    const r2 = reqs.items.find(x => blocked(x) && x.id !== r.id) || reqs.items.find(blocked);
    if (r2) {
      await page.getByLabel('Requisición entregada y aceptada').selectOption(r2.id); await page.getByTestId('invoice-context').getByText(r2.folio).first().waitFor();
      check('requisición no lista: advierte recepción/aceptación pendiente', flat(await page.getByTestId('invoice-context').innerText()).match(/Recepción incompleta|Entrega no aceptada/));
      const issues = flat(await page.getByTestId('invoice-readiness-issues').innerText());
      check('requisición no lista: motivo por OC (cada OC pendiente con su estado) y qué hacer', (r2.orders || []).filter(o => !o.received || !o.accepted).every(o => issues.includes(`${o.folio}:`))
        && (r2.orders || []).length > 0 && issues.includes('Recepción y Entrega · tarjeta 1'), issues);
      const opt = await page.getByLabel('Requisición entregada y aceptada').locator(`option[value="${r2.id}"]`).innerText();
      check('selector: estado de la requisición (recepción o aceptación pendiente)', opt.endsWith(r2.received ? 'aceptación del cliente pendiente' : 'recepción pendiente'), opt);
      check('al cambiar de requisición conserva lo capturado y toma el receptor nuevo', await iv('Número de factura') === 'QA-E2E-1058' && await iv('Receptor / razón social') === r2.client_name);
      await form.getByRole('button', { name: /Guardar factura/ }).click();
      const nr = await page.getByTestId('invoice-save-msg').innerText();
      check('requisición sin entrega aceptada: no puede facturarse y dice qué OC y qué falta', nr.includes('no puede facturarse') && (r2.orders || []).filter(o => !o.received || !o.accepted).every(o => nr.includes(`${o.folio}:`)) && nr.includes('no tiene ninguna entrega aceptada por el cliente'), nr);
    }
    await form.getByRole('button', { name: /Limpiar/ }).click();
    check('Limpiar: requisición y campos vacíos', await page.getByLabel('Requisición entregada y aceptada').inputValue() === '' && await iv('Número de factura') === '' && await iv('Subtotal') === '' && await page.getByText('Selecciona una requisición entregada y aceptada para cargar su contexto.').isVisible());
    await page.setViewportSize({ width: 390, height: 900 });
    check('registro sin desbordamiento horizontal en móvil', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await form.getByRole('button', { name: /Ver matriz/ }).click();
    await page.getByTestId('invoice-matrix').waitFor();
    check('"Ver matriz" abre la Matriz de facturas', await page.getByText('Concentrado de facturas relacionadas').isVisible());

    // 3 · Control de facturación y cierre (diseño): métricas, entregas aceptadas pendientes de factura y FACTURAR
    const cl = page.waitForResponse(r => /\/invoices\/control$/.test(r.url()));
    await page.getByRole('button', { name: /Control de facturación/ }).click();
    check('control consulta MariaDB (200)', (await cl).status() === 200);
    await page.waitForFunction(() => { const t = document.querySelector('[data-testid="metric-ready_to_invoice"]')?.innerText || ''; return t && !t.startsWith('…'); });
    const cv = page.getByTestId('invoice-control');
    const cvt = flat(await cv.innerText());
    check('diseño: título, regla del 100% y "Ver facturas"', cvt.includes('Control de facturación y cierre') && cvt.includes('El proceso llega al 100% cuando la factura está registrada y no se encuentra cancelada.') && await cv.getByRole('button', { name: /Ver facturas/ }).isEnabled());
    for (const [k, t, sub] of [['ready_to_invoice', 'Listos para facturar', 'Entregas aceptadas sin factura'], ['active', 'Facturas vigentes', 'Registros no cancelados'], ['pending_payment', 'Pendientes de pago', 'Seguimiento administrativo'], ['overdue', 'Vencidas', 'Fecha de vencimiento superada'], ['paid', 'Pagadas', 'Facturas liquidadas']]) {
      const mt = flat(await page.getByTestId(`metric-${k}`).innerText());
      check(`métrica ${t} = ${ctrl.counters[k]} con leyenda "${sub}"`, mt.startsWith(String(ctrl.counters[k])) && mt.includes(t) && mt.includes(sub), mt);
    }
    const tot = flat(await page.getByTestId('metric-total').innerText());
    check('total facturado por moneda y "Suma nominal registrada"', (ctrl.money.length ? ctrl.money.every(m => tot.includes(money(m.invoiced, m.currency))) : tot.includes('$0.00')) && tot.includes('Suma nominal registrada'), tot);
    check('sección "Entregas aceptadas pendientes de factura"', cvt.includes('Entregas aceptadas pendientes de factura') && cvt.includes('Selecciona FACTURAR para abrir el registro con el expediente relacionado.'));
    check('una fila por requisición lista para facturar', await cv.locator('tbody tr[data-folio]').count() === ctrl.ready_to_invoice.length);
    for (const r of ctrl.ready_to_invoice) {
      const rt = await cv.locator(`tr[data-folio="${r.folio}"]`).innerText();
      check(`fila ${r.folio}: cliente, proyecto, OC (una por línea) y entrega aceptada`, [r.client_name, r.project || '—', r.accepted_on || 'Aceptada (sin fecha'].every(x => rt.includes(x)) && r.purchase_orders.split(',').map(x => x.trim()).every(x => rt.includes(`${x}\n`) || rt.includes(x)), rt);
    }
    for (const v of ctrl.overdue) check(`lista de vencidas incluye ${v.folio}`, (await page.getByRole('row').filter({ hasText: v.folio }).count()) === 1);
    await shot(page, 'fac_3_control');
    const rr = ctrl.ready_to_invoice[0];
    if (rr) {
      const ctxR = page.waitForResponse(x => x.url().endsWith(`/api/v1/invoices/requisitions/${rr.id}`));
      await cv.getByRole('button', { name: `Facturar ${rr.folio}` }).click();
      check('FACTURAR carga el expediente de la requisición (200)', (await ctxR).status() === 200);
      await page.getByTestId('invoice-context').waitFor();
      const fx = flat(await page.getByTestId('invoice-context').innerText());
      check('FACTURAR abre Registro de factura en nueva captura con la requisición', await page.getByLabel('Requisición entregada y aceptada').inputValue() === rr.id && (await page.getByTestId('invoice-mode').innerText()).includes('Modo nueva captura activo') && fx.includes('Recibida al 100 % y aceptada por el cliente.') && fx.includes(rr.folio), fx.slice(0, 300));
      check('FACTURAR: receptor = cliente de la requisición', await page.getByTestId('invoice-form').getByLabel('Receptor / razón social', { exact: true }).inputValue() === rr.client_name);
      await page.getByTestId('invoice-form').getByRole('button', { name: /Guardar factura/ }).click();
      check('FACTURAR: la requisición lista no se rechaza por estar sin aceptar', !(await page.getByTestId('invoice-save-msg').innerText()).includes('no puede facturarse'));
      await page.getByRole('button', { name: /Control de facturación/ }).click();
      await page.getByTestId('metric-ready_to_invoice').waitFor();
    } else check('sin requisiciones listas: mensaje vacío', cvt.includes('No hay entregas aceptadas pendientes de factura.'));
    await page.getByTestId('invoice-control').getByRole('button', { name: /Ver facturas/ }).click();
    await page.getByTestId('invoice-matrix').waitFor();
    check('"Ver facturas" abre la Matriz de facturas', await page.getByText('Facturas por cliente').isVisible());


    await page.setViewportSize({ width: 390, height: 900 });
    check('sin desbordamiento horizontal en móvil', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  } catch (e) {
    check('flujo E2E sin excepciones', false, String(e).slice(0, 400));
  }
  check('la única escritura intentada fue el POST de registro (abortado; nada se guardó)', postTried ? writes.length === 1 && writes[0] === 'POST /api/v1/invoices' : writes.length === 0, writes.join(', '));
  check('sin errores JS', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 400));
  await browser.close();
  const failed = results.filter(r => !r[1]);
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${!ok && d ? `  → ${d}` : ''}`);
  console.log(`\nFactura UI: ${results.length - failed.length}/${results.length} PASS`);
  process.exit(failed.length ? 1 : 0);
})();
