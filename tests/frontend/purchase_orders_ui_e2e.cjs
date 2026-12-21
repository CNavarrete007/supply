// Órdenes de Compra · E2E de interfaz (Chromium) contra Vite + API + MariaDB SINTÉTICAS. Solo lectura: toda petición /api
// que no sea GET (salvo login/logout) se aborta; el único POST esperado (registrar la solicitud de modificación de OC-QA-0001)
// también se aborta y se comprueba que la pantalla lo reintenta con la MISMA Idempotency-Key (el guardado real lo cubre
// po_modification_write_ui_e2e.cjs sobre OC sintéticas OC-QA-W###). Valores esperados calculados desde la API (OC-QA-0001, OC-QA-0003 Rev. 1 = versión 2,
// OC-QA-0009 cancelada, solicitud MOD-QA-0001 asignada a QA Admin A y la adjudicación sintética sin OC).
// Uso: SF_UI=http://127.0.0.1:5173 SF_QA_PASSWORD=... [SF_SHOTS=<dir>] node tests/frontend/purchase_orders_ui_e2e.cjs
const { chromium } = require('playwright');
const { stubBell } = require('./_bell_stub.cjs');

const UI = (process.env.SF_UI || 'http://127.0.0.1:5173').replace(/\/$/, '');
const PASSWORD = process.env.SF_QA_PASSWORD || '';
const SHOTS = process.env.SF_SHOTS || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(UI) || !PASSWORD) { console.error('BLOCKED: solo UI local sintética y SF_QA_PASSWORD.'); process.exit(2); }
const results = [];
const check = (name, ok, detail = '') => results.push([name, !!ok, detail]);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const money = (v, c) => `$${new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))} ${c}`;

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await context.addInitScript(() => { window.print = () => {}; window.close = () => {}; });
  const page = await context.newPage();
  const jsErrors = []; page.on('pageerror', e => jsErrors.push(String(e)));
  const writes = []; const keys = [];
  await context.route('**/api/**', route => {
    const r = route.request();
    if (r.method() === 'GET' || /\/api\/v1\/auth\/(login|logout)$/.test(r.url())) return route.continue();
    writes.push(`${r.method()} ${new URL(r.url()).pathname}`); keys.push(r.headers()['idempotency-key'] || ''); return route.abort('blockedbyclient');
  });
  await stubBell(context); // POST de la campana: 503 simulado, no escribe ni cuenta como escritura
  try {
    await page.goto(UI + '/');
    await page.locator('input[type=email]').fill('qa.admin.a@supplyflow.invalid');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.locator('nav button').first().waitFor({ timeout: 20000 });
    const api = async p => (await page.request.get(UI + p)).json();
    const head = await api('/api/v1/purchase-orders?page=1&page_size=50');
    const ctr = head.summary.counters;

    const first = page.waitForResponse(r => /\/api\/v1\/purchase-orders\?page=1&page_size=1&/.test(r.url()));
    await page.locator('nav button').filter({ hasText: /Órdenes de Compra$/ }).click();
    check('matriz consulta OC (200)', (await first).status() === 200);
    check('sin aviso de "módulo en preparación"', await page.getByText('Módulo en preparación').count() === 0);
    check('sin detalles técnicos (21 dic 2026): sin la pastilla «Fuente: MariaDB»', await page.getByText('Fuente: MariaDB').count() === 0);
    for (const t of ['Emisión de orden de compra', 'Matriz de órdenes', 'Control de autorización', 'Modificaciones / Enmiendas', 'Revisión y autorización', 'Formato de Orden de Compra'])
      check(`tarjeta "${t}" visible`, await page.getByRole('button', { name: new RegExp(t) }).first().isVisible());
    // 2 · Matriz (diseño): compradores → matriz paginada del comprador elegido
    const mx = page.getByTestId('po-matrix');
    await mx.getByTestId('po-buyer-card').first().waitFor();
    const mxt = (await mx.innerText()).replace(/\s+/g, ' ');
    check('matriz: textos del diseño', ['Matriz de órdenes de compra', 'Organiza las órdenes primero por comprador', 'Órdenes de compra por comprador', 'Selecciona un comprador para consultar únicamente sus órdenes de compra.'].every(x => mxt.includes(x)), mxt.slice(0, 300));
    check('sin selector de idioma de la OC (el PDF usa el idioma de la aplicación)', !mxt.includes('Idioma de Orden de Compra') && await page.locator('#po-pdf-lang').count() === 0);
    check('matriz: "+ Nueva orden" y "← Volver a compradores" habilitados', await mx.getByRole('button', { name: /Nueva orden/ }).isEnabled() && await mx.getByRole('button', { name: /Volver a compradores/ }).isEnabled());
    check('matriz: buscador de compradores del diseño', await mx.getByRole('searchbox', { name: 'Buscar comprador' }).getAttribute('placeholder') === 'Buscar comprador, correo, teléfono o puesto...');
    const nB = head.summary.buyers.length; const comp = n => `${n} comprador${n === 1 ? '' : 'es'}`;
    check(`matriz: contador "${comp(nB)} · ${ctr.total} OC"`, (await page.getByTestId('po-buyer-badge').innerText()).trim() === `${comp(nB)} · ${ctr.total} OC`);
    const allCard = mx.locator('[data-testid="po-buyer-card"][data-buyer="Todas las órdenes de compra"]');
    const at = (await allCard.innerText()).replace(/\s+/g, ' ');
    check('tarjeta "Todas": OC, pendientes, recibidas y vista general', at.includes(`${ctr.total} OC ${ctr.total - ctr.received} Pendientes ${ctr.received} Recibidas`) && at.includes('Vista general'), at);
    const b = head.summary.buyers[0];
    const buyerCard = mx.locator(`[data-testid="po-buyer-card"][data-buyer="${b.name}"]`);
    const bt = (await buyerCard.innerText()).replace(/\s+/g, ' ');
    const bAmount = b.money.length === 1 ? money(b.money[0].amount, b.money[0].currency) : `${b.money.length} monedas`;
    check('tarjeta por comprador: correo, OC/pendientes/recibidas, proveedores, requisiciones, monto y % recibido', [b.email, `${b.count} OC ${b.count - b.received} Pendientes ${b.received} Recibidas`, `${b.suppliers} proveedores · ${b.requisitions} requisiciones`, bAmount, `${Math.round(b.received / b.count * 100)}% recibido`].every(x => bt.includes(x)), bt);
    check('tarjeta "Sin comprador asignado" cuando aplica', !ctr.without_buyer || await mx.locator('[data-testid="po-buyer-card"][data-buyer="Sin comprador asignado"]').count() === 1);
    await mx.getByRole('searchbox', { name: 'Buscar comprador' }).fill('zz-no-existe');
    check('búsqueda de compradores sin coincidencias', await mx.getByText('Ningún comprador coincide con "zz-no-existe".').isVisible() && await mx.getByTestId('po-buyer-card').count() === 1 + (ctr.without_buyer ? 1 : 0));
    await mx.getByRole('searchbox', { name: 'Buscar comprador' }).fill(b.email.slice(0, 6));
    check('búsqueda de compradores por correo', await buyerCard.count() === 1);
    await mx.getByRole('button', { name: /Volver a compradores/ }).click();
    check('"Volver a compradores" limpia la búsqueda', await mx.getByRole('searchbox', { name: 'Buscar comprador' }).inputValue() === '');
    await shot(page, 'oc_2_compradores');

    const allResp = page.waitForResponse(r => /\/purchase-orders\?page=1&page_size=15&.*buyer=all/.test(r.url()));
    await allCard.click();
    check('"Todas" abre la matriz paginada (15 filas) en el servidor (200)', (await allResp).status() === 200);
    await page.getByTestId('po-range').filter({ hasText: `de ${head.total} órdenes de compra` }).waitFor();
    check('encabezado: "Todas las órdenes de compra" con registros y compradores', (await page.getByTestId('po-buyer-head').innerText()).replace(/\s+/g, ' ').includes(`${head.total} registros de ${comp(nB)}`));
    check('rango "Mostrando 1–N de N órdenes de compra"', (await page.getByTestId('po-range').innerText()).trim() === `Mostrando 1–${Math.min(15, head.total)} de ${head.total} órdenes de compra`);
    check('aviso de acciones del diseño', (await mx.innerText()).includes('SOLICITAR MODIFICACIÓN registra una solicitud pendiente para quien autoriza (la OC no cambia) y requiere su aprobación previa. Solo después se habilita MODIFICAR OC'));
    // Las OC sintéticas de escritura (OC-QA-W###) se agregan al inicio: con más de 15 OC se muestran 50 filas para ver las fijas.
    const rows50 = async () => { const r = page.waitForResponse(x => /page_size=50/.test(x.url())); await mx.getByRole('combobox', { name: 'Filas por página' }).selectOption('50'); await r; };
    if (head.total > 15) await rows50();
    const row3 = mx.locator('tr[data-folio="OC-QA-0003"]');
    const p3 = head.items.find(x => x.folio === 'OC-QA-0003');
    const t3 = (await row3.innerText()).replace(/\s+/g, ' ');
    check('fila: Rev. N (Rev. 0 = original), requisición, proveedor, comprador, partidas, monto, avance y solicitud pendiente', [`Rev. ${p3.version_number - 1}`, 'QA02-REQ-2026-SCF210', 'INSTRUMENTOS EUROPA SINTÉTICA', 'QA Comprador', `${p3.item_count}`, 'INSTRUMENTO SINTÉTICO', '$3,900.00 USD', '50% recibido', 'Emitida', 'MOD-QA-0001'].every(x => t3.toUpperCase().includes(x.toUpperCase())), t3);
    check('solo la versión vigente de cada OC', await mx.locator('tr[data-folio="OC-QA-0003"]').count() === 1);
    check('OC cancelada (estatus original) con su pill', (await mx.locator('tr[data-folio="OC-QA-0009"]').innerText()).includes('Cancelada'));
    const byState = page.waitForResponse(r => /\/purchase-orders\?.*state=cancelled/.test(r.url()));
    await mx.getByRole('combobox', { name: 'Estatus' }).selectOption('cancelled');
    check('filtro de estatus del diseño en el servidor (200)', (await byState).status() === 200);
    await page.getByTestId('po-range').filter({ hasText: /de 1 órdenes de compra|No hay/ }).waitFor();
    check('solo canceladas', await mx.locator('tr[data-folio]').count() === head.summary.states.find(x => x.code === 'cancelled').count && await mx.locator('tr[data-folio="OC-QA-0009"]').count() === 1);
    const optLabels = await mx.getByRole('combobox', { name: 'Estatus' }).locator('option').allInnerTexts();
    check('estatus del diseño en el filtro', ['Emitida', 'Enviada al proveedor', 'Aceptada', 'Parcialmente recibida', 'Cancelada', 'Borrador', 'Recibida', 'Sustituida'].every(x => optLabels.some(o => o.startsWith(x))), optLabels.join('|'));
    await mx.getByRole('combobox', { name: 'Estatus' }).selectOption('all');
    const qResp = page.waitForResponse(r => /q=SCF210/.test(r.url()));
    await page.getByLabel('Buscar órdenes').fill('SCF210');
    check('búsqueda por folio de requisición en el servidor', (await qResp).status() === 200);
    await page.getByTestId('po-range').filter({ hasText: 'de 1 órdenes de compra' }).waitFor();
    await page.getByLabel('Buscar órdenes').fill('');
    await page.getByTestId('po-range').filter({ hasText: `de ${head.total} órdenes de compra` }).waitFor();
    const rowsResp = page.waitForResponse(r => /page_size=25/.test(r.url()));
    await mx.getByRole('combobox', { name: 'Filas por página' }).selectOption('25');
    check('filas por página en el servidor (25)', (await rowsResp).status() === 200);
    if (head.total > 25) await rows50();
    await shot(page, 'oc_2_matriz');

    // Acciones: SOLICITAR MODIFICACIÓN con solicitud pendiente, EDITAR emitida, MODIFICAR sin aprobación, ELIMINAR protegido
    await row3.getByRole('button', { name: /Solicitar modificación/i }).click();
    check('solicitar modificación con otra pendiente: no procede', (await page.getByTestId('po-action-msg').innerText()).includes('Ya existe una solicitud pendiente (MOD-QA-0001)'));
    const row1 = mx.locator('tr[data-folio="OC-QA-0001"]');
    const acts1 = row1.getByTestId('po-row-actions');
    const actNames = await acts1.getByRole('button').evaluateAll(bs => bs.map(b => b.textContent.replace(/\s+/g, ' ').trim()));
    check('acciones del diseño: Solo consulta · 🗑 ELIMINAR OC · 🔐 SOLICITAR MODIFICACIÓN', JSON.stringify(actNames) === JSON.stringify(['Solo consulta', '🗑Eliminar OC', '🔐Solicitar modificación']), JSON.stringify(actNames));
    check('acciones: sin EDITAR ni MODIFICAR OC en una OC autorizada sin solicitud aprobada', await acts1.getByRole('button', { name: /^Editar$/i }).count() === 0 && await acts1.getByRole('button', { name: /Modificar OC/i }).count() === 0);
    await acts1.getByRole('button', { name: /^Solo consulta$/i }).click();
    check('«Solo consulta» explica el motivo y remite a SOLICITAR MODIFICACIÓN', (await page.getByTestId('po-action-msg').innerText()).includes('ya fue autorizada/emitida'));
    await row1.getByRole('button', { name: /Solicitar modificación/i }).click();
    const rq = page.getByTestId('po-request'); await rq.waitFor();
    const po1 = head.items.find(x => x.folio === 'OC-QA-0001');
    const rqt = (await rq.innerText()).replace(/\s+/g, ' ');
    check('solicitud: encabezado y control obligatorio del diseño', ['Solicitud de modificación de Orden de Compra', 'La OC permanece bloqueada hasta que la solicitud sea aprobada.', 'Control obligatorio:', 'no modifica', 'la nueva Rev. N deberá pasar nuevamente por el flujo normal de revisión y autorización'].every(x => rqt.includes(x)), rqt.slice(0, 400));
    const rctx = (await page.getByTestId('po-request-context').innerText()).replace(/\s+/g, ' ');
    check('solicitud: contexto (OC y Rev., requisición, proveedor y monto, autorizador actual)', ['OC-QA-0001', 'Rev. 0', po1.requisitions, String(po1.supplier_name).toUpperCase(), money(po1.total_amount, po1.currency), String(po1.authorizer_name || '—').toUpperCase(), 'Autorizador actual de la OC'].every(x => rctx.includes(x)), rctx);
    const apSel = rq.getByRole('combobox', { name: 'Autoriza la modificación' });
    await page.waitForFunction(() => { const s = document.querySelector('[data-testid="po-request"] select[aria-label="Autoriza la modificación"]'); return s && !s.disabled && s.options.length > 1; });
    const users = []; for (let p = 1; ; p++) { const r = await api(`/api/v1/users?page=${p}`); users.push(...r.items); if (users.length >= r.total || !r.items.length) break; }
    const me = (await api('/api/v1/auth/me')).user;
    const eligible = users.filter(u => u.status === 'active' && u.access_enabled && u.id !== me.public_id);
    const apOpts = await apSel.locator('option').evaluateAll(os => os.map(o => o.value).filter(Boolean));
    const optText = async name => rq.getByRole('combobox', { name }).locator('option').evaluateAll(os => os.map(o => o.textContent.trim()));
    check('tipo de modificación: catálogo del formulario original (11)', JSON.stringify(await optText('Tipo de modificación')) === JSON.stringify(['Cantidad', 'Precio', 'Partidas / alcance', 'Cancelación de partida', 'Proveedor', 'Fecha de entrega', 'Condiciones comerciales', 'Moneda / impuestos', 'Especificación', 'Cancelación total', 'Otro']));
    check('urgencia: Normal, Alta, Crítica', JSON.stringify(await optText('Urgencia')) === JSON.stringify(['Normal', 'Alta', 'Crítica']));
    check('impacto estimado: catálogo del formulario original (8)', JSON.stringify(await optText('Impacto estimado')) === JSON.stringify(['Sin impacto económico confirmado', 'Disminución de monto', 'Aumento de monto', 'Cambio de plazo', 'Cambio de alcance', 'Cancelación parcial', 'Cancelación total', 'Por determinar']));
    const apLabels = await apSel.locator('option').evaluateAll(os => os.filter(o => o.value).map(o => o.textContent.trim()));
    check('autoriza la modificación: «NOMBRE · correo», una vez cada persona', apLabels.length === new Set(apLabels).size && eligible.every(u => apLabels.includes(`${u.name.toUpperCase()} · ${u.email}`)), JSON.stringify(apLabels));
    check('autoriza la modificación: usuarios activos con acceso (como el original), sin quien solicita', apOpts.length === eligible.length && eligible.every(u => apOpts.includes(u.id)) && !apOpts.includes(me.public_id), JSON.stringify(apOpts));
    check('solicitud: valores iniciales del diseño (Cantidad, Normal, sin impacto)', await rq.getByRole('combobox', { name: 'Tipo de modificación' }).inputValue() === 'quantity' && await rq.getByRole('combobox', { name: 'Urgencia' }).inputValue() === 'normal' && await rq.getByRole('combobox', { name: 'Impacto estimado' }).inputValue() === 'none');
    check('placeholders del diseño', await rq.getByRole('textbox', { name: 'Referencia / evidencia' }).getAttribute('placeholder') === 'Correo, Change Request, PO cliente, minuta, ticket...' && /Explica por qué se solicita autorización/.test(await rq.getByRole('textbox', { name: 'Motivo / justificación' }).getAttribute('placeholder')));
    const curAuth = eligible.find(u => u.name.toLowerCase() === String(po1.authorizer_name || '').toLowerCase());
    check('autorizador actual preseleccionado cuando está en la lista', await apSel.inputValue() === (curAuth ? curAuth.id : ''));
    await apSel.selectOption('');
    await rq.getByRole('button', { name: /Enviar para aprobación/ }).click();
    check('solicitud: exige autorizador', (await page.getByTestId('po-request-msg').innerText()).includes('Selecciona quién autoriza la modificación.'));
    const ap = eligible[0];
    await apSel.selectOption(ap.id);
    await rq.getByRole('textbox', { name: 'Referencia / evidencia' }).fill('Correo del proveedor 18/11 (prueba E2E sintética)');
    await rq.getByRole('combobox', { name: 'Impacto estimado' }).selectOption('schedule');
    await rq.getByRole('combobox', { name: 'Tipo de modificación' }).selectOption('date');
    await rq.getByRole('textbox', { name: 'Motivo / justificación' }).fill('corto');
    await rq.getByRole('button', { name: /Enviar para aprobación/ }).click();
    check('solicitud: exige justificación (mín. 10)', (await page.getByTestId('po-request-msg').innerText()).includes('mínimo 10 caracteres'));
    await rq.getByRole('textbox', { name: 'Motivo / justificación' }).fill('Proveedor solicita nueva fecha de entrega (prueba E2E sintética)');
    await rq.getByRole('button', { name: /Enviar para aprobación/ }).click();
    const wst = await api('/api/v1/purchase-orders/write-status');
    check('aviso de guardado según write-status', (await page.getByTestId('po-write-status').count()) === (wst.enabled ? 0 : 1), JSON.stringify(wst.code));
    await page.getByTestId('po-request-msg').waitFor();
    check('envío válido: sin respuesta (POST abortado por la prueba) → reintento sin duplicar', (await page.getByTestId('po-request-msg').innerText()).includes('No se confirmó el registro (sin respuesta del sistema)'));
    await rq.getByRole('button', { name: /Enviar para aprobación/ }).click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="po-request"] button[aria-busy="true"]'));
    check('reintento: misma Idempotency-Key en ambos envíos', keys.length === 2 && keys[0] && keys[0] === keys[1], JSON.stringify(keys));
    check('el diálogo sigue abierto con los datos capturados', (await rq.getByRole('textbox', { name: 'Motivo / justificación' }).inputValue()).startsWith('Proveedor solicita nueva fecha'));
    await shot(page, 'oc_2_solicitud');
    await rq.getByRole('button', { name: 'Cancelar' }).click();
    await row1.getByRole('button', { name: /^Eliminar OC$/i }).click();
    const p1 = head.items.find(x => x.folio === 'OC-QA-0001');
    check('ELIMINAR con recepciones/facturas: no procede', (await page.getByTestId('po-delete').innerText()).includes(`${p1.receipt_count} recepción(es)`) && await page.getByTestId('po-delete').getByRole('button', { name: 'Eliminar', exact: true }).count() === 0);
    await page.getByTestId('po-delete').getByRole('button', { name: 'Cancelar' }).click();

    // PDF real (jsPDF) en el idioma de la aplicación
    const dl = page.waitForEvent('download');
    await row3.getByRole('button', { name: /Descargar PDF/i }).click();
    const file = await dl; const pdfPath = await file.path(); const pdfRaw = require('fs').readFileSync(pdfPath).toString('latin1');
    check('DESCARGAR PDF: archivo con folio, revisión, partidas y total', file.suggestedFilename() === `OC-QA-0003-Rev${p3.version_number - 1}.pdf` && pdfRaw.startsWith('%PDF') && ['ORDEN DE COMPRA', 'P-COP-01-01', `OC-QA-0003 · Rev. ${p3.version_number - 1}`, 'Instrumento sint', '3,900.00 USD', 'INFORMACI', 'AUTORIZ'].every(x => pdfRaw.includes(x)), file.suggestedFilename());
    const pop = context.waitForEvent('page');
    await row3.getByRole('button', { name: /Ver PDF/i }).click();
    const pv = await pop; await pv.waitForURL(/^blob:|about:blank/, { timeout: 8000 }).catch(() => {});
    check('VER PDF abre el PDF generado en otra pestaña', !!pv); await pv.close().catch(() => {});

    // Cambiar comprador → tarjeta del comprador filtra en el servidor
    await mx.getByRole('button', { name: /Cambiar comprador/ }).click();
    const byBuyer = page.waitForResponse(r => new RegExp(`buyer=${b.id}`).test(r.url()));
    await buyerCard.click();
    check('filtro por comprador en el servidor (200)', (await byBuyer).status() === 200);
    await page.getByTestId('po-range').filter({ hasText: `de ${b.count} órdenes de compra` }).waitFor();
    check('sin la OC que no tiene comprador', await mx.locator('tr[data-folio="OC-QA-0009"]').count() === 0);

    // 6 · Formato de Orden de Compra (diseño) desde "Formato PDF": vista previa Grupo Gerez + firmas manuscritas (POST abortados: no guarda)
    await mx.locator('tr[data-folio="OC-QA-0003"]').getByRole('button', { name: 'Formato PDF' }).click();
    const fc = page.getByTestId('po-format-card'); await page.getByTestId('po-format').waitFor();
    const fct = (await fc.innerText()).replace(/\s+/g, ' ');
    check('formato: título, explicación, Imprimir / PDF y Actualizar formato', fct.includes('Formato de Orden de Compra') && fct.includes('Documento formal con información del contratista, cliente, proveedor, requisición y partidas.')
      && await fc.getByRole('button', { name: /Imprimir \/ PDF/ }).isEnabled() && await fc.getByRole('button', { name: /Actualizar formato/ }).isEnabled());
    const fsel = fc.getByRole('combobox', { name: 'Orden de compra' });
    await fsel.locator('option', { hasText: 'OC-QA-0001' }).first().waitFor({ state: 'attached' });
    check('formato: selector con la OC elegida en la matriz ("OC · PROVEEDOR · $monto")', await fsel.inputValue() === p3.id && (await fsel.locator('option:checked').innerText()).startsWith(`OC-QA-0003 Rev. ${p3.version_number - 1} · ${p3.supplier_name.toUpperCase()} · $`));
    const frame = page.frameLocator('iframe[title="Formato de OC"]');
    await frame.getByText('ORDEN DE COMPRA', { exact: true }).waitFor();
    const ftxt = (await frame.locator('body').innerText()).replace(/\s+/g, ' ');
    check('formato: vista previa con el formato Grupo Gerez (encabezado, comprador, partidas, total y firmas)', ['P-COP-01-01', 'Tampico, Tamaulipas', `OC-QA-0003 · Rev. ${p3.version_number - 1}`, 'Instrumento sint', '3,900.00 USD', 'QA Comprador', 'QA02-REQ-2026-SCF210', 'INFORMACIÓN ADICIONAL', '[ Firma ]', 'COMPRÓ:', 'AUTORIZÓ:'].every(x => ftxt.includes(x)), ftxt.slice(0, 400));
    check('formato: tres recuadros de firma del diseño, sin firma registrada', (await fc.getByTestId('po-signatures').innerText()).includes('Firmas digitales manuscritas') && ['buyer', 'preparer', 'authorizer'].every(Boolean) && (await page.getByTestId('po-sign-status-buyer').innerText()) === 'Sin firma' && (await page.getByTestId('po-sign-status-authorizer').innerText()) === 'Sin firma');
    const cv = page.getByTestId('po-sign-buyer').locator('canvas'); const bb = await cv.boundingBox();
    await page.mouse.move(bb.x + 30, bb.y + 90); await page.mouse.down(); for (const [dx, dy] of [[60, 40], [90, 70], [130, 30], [170, 80], [220, 50]]) await page.mouse.move(bb.x + dx, bb.y + dy, { steps: 4 }); await page.mouse.up();
    await page.getByTestId('po-sign-status-buyer').filter({ hasText: 'Firma capturada' }).waitFor();
    check('formato: firma dibujada con mouse → "Firma capturada (sin guardar)" y aparece en la vista previa', (await page.getByTestId('po-sign-status-buyer').innerText()) === 'Firma capturada (sin guardar)' && await frame.locator('img[alt="Firma"]').count() === 1);
    check('formato: el documento indica que las firmas no están registradas', (await frame.locator('body').innerText()).includes('no registradas en SupplyFlow'));
    await page.getByLabel('Imagen de firma: Autorizó').setInputFiles({ name: 'firma.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64') });
    await page.getByTestId('po-sign-status-authorizer').filter({ hasText: 'Firma capturada' }).waitFor();
    check('formato: "Cargar imagen" incorpora la firma (PNG)', await frame.locator('img[alt="Firma"]').count() === 2);
    await page.getByLabel('Imagen de firma: Preparó').setInputFiles({ name: 'firma.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>') });
    check('formato: imagen no permitida (SVG) se rechaza', (await page.getByTestId('po-sign-msg').innerText()).includes('PNG o JPG') && (await page.getByTestId('po-sign-status-preparer').innerText()) === 'Sin firma');
    const prevWrites = writes.splice(0); const prevKeys = keys.splice(0); // la tarjeta 6 cuenta aparte sus POST abortados
    const consent = page.getByTestId('po-sign-consent');
    check('formato: confirmación a nombre del comprador de la OC bajo las firmas (solo la del comprador)', await consent.count() === 1 && await consent.getAttribute('data-role') === 'buyer'
      && (await consent.innerText()).includes('Confirmo que esta firma es de QA Comprador, comprador(a) de la OC OC-QA-0003') && !(await consent.locator('input[type=checkbox]').isChecked()));
    check('formato: «Autorizó» capturada en una OC sin autorizador asignado → aviso, sin casilla', (await page.locator('[data-testid="po-sign-block"][data-role="authorizer"]').innerText()).includes('no tiene asignada a la persona que autoriza'));
    await fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
    check('formato: sin confirmación no se envía nada (campo marcado)', (await page.getByTestId('po-sign-msg').innerText()).includes('Marca la confirmación de «Compró / Comprador»: la firma es de QA Comprador') && writes.length === 0, writes.join(', '));
    await consent.locator('input[type=checkbox]').check();
    await fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
    await page.getByTestId('po-sign-msg').filter({ hasText: 'sin respuesta del sistema' }).waitFor();
    check('formato: POST de la firma del comprador abortado → «sin respuesta», reintento con la misma clave', writes.length === 1 && writes[0] === `POST /api/v1/purchase-orders/${p3.id}/signatures/buyer` && /^[0-9a-f-]{36}$/.test(keys[0]), writes.join(', '));
    await fc.getByRole('button', { name: /Guardar firmas digitales/ }).click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="po-sign-save"]')?.getAttribute('aria-busy'));
    await page.getByTestId('po-sign-msg').filter({ hasText: 'sin respuesta del sistema' }).waitFor();
    check('formato: el reintento repite la misma Idempotency-Key (no duplica)', writes.length === 2 && keys[1] === keys[0], keys.join(', '));
    writes.splice(0, writes.length, ...prevWrites); keys.splice(0, keys.length, ...prevKeys); // el total final cuenta solo la solicitud de modificación
    await shot(page, 'oc_6_formato');
    await page.getByTestId('po-sign-buyer').getByRole('button', { name: 'Limpiar' }).click();
    await page.getByTestId('po-sign-status-buyer').filter({ hasText: 'Sin firma' }).waitFor();
    check('formato: "Limpiar" quita la firma del documento', await frame.locator('img[alt="Firma"]').count() === 1);
    await fc.getByRole('button', { name: /Limpiar todas las firmas/ }).click();
    await page.getByTestId('po-sign-status-authorizer').filter({ hasText: 'Sin firma' }).waitFor();
    check('formato: "Limpiar todas las firmas"', await frame.locator('img[alt="Firma"]').count() === 0 && !(await frame.locator('body').innerText()).includes('no registradas en SupplyFlow'));
    await fc.getByRole('button', { name: /Imprimir \/ PDF/ }).click();
    const p1id = head.items.find(x => x.folio === 'OC-QA-0001').id;
    await fsel.selectOption(p1id);
    await frame.getByText('OC-QA-0001', { exact: false }).first().waitFor();
    check('formato: cambiar de OC actualiza la vista previa', (await frame.locator('body').innerText()).includes('OC-QA-0001') && (await frame.locator('body').innerText()).includes('Material sint'));


    // 1 · Emisión de orden de compra (diseño): requisición aprobada → proveedores ganadores; crear OC valida y no escribe
    await page.getByRole('button', { name: /Emisión de orden de compra/ }).first().click();
    const iss = await api('/api/v1/purchase-orders/issuance');
    const ib = page.getByTestId('po-issuance');
    await ib.waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-testid="po-issuance"]')?.innerText.includes('Cargando…'));
    const ibt = (await ib.innerText()).replace(/\s+/g, ' ');
    check('emisión: textos del diseño', ['Orden de compra', 'Las nuevas OC se generan desde la adjudicación definitiva', 'Paso 5 · Orden de compra', 'Órdenes de Compra por proveedor adjudicado', 'Las cotizaciones perdedoras no aparecen aquí.', '1 requisición → 1 OC por proveedor', 'La requisición debe tener aprobación del cliente y adjudicación definitiva por partida.', 'No se seleccionan cotizaciones individuales. Se utiliza el proveedor ganador de cada partida.'].every(x => ibt.includes(x)), ibt.slice(0, 300));
    check('emisión: regla de emisión fija', await ib.getByRole('textbox', { name: 'Regla de emisión' }).inputValue() === 'Agrupar todas las partidas ganadas del mismo proveedor en una sola OC');
    const sel1 = ib.getByRole('combobox', { name: 'Requisición aprobada por el cliente' });
    const approved = iss.requisitions.filter(r => r.client_approved), ready1 = approved.filter(r => r.awarded_items > 0);
    const optVals = await sel1.locator('option').evaluateAll(os => os.map(o => [o.value, o.disabled]));
    check('emisión: solo requisiciones con Cotización al Cliente aprobada (sin adjudicación: deshabilitada)', optVals.length === approved.length + 1 && approved.every(r => optVals.some(([v, dis]) => v === r.id && dis === !(r.awarded_items > 0))), JSON.stringify(optVals));
    const waiting = iss.requisitions.filter(r => !r.client_approved && r.awarded_items > 0);
    check('emisión: con adjudicación sin aprobación del cliente no se ofrecen', waiting.every(r => !optVals.some(([v]) => v === r.id)) && (!waiting.length || (await page.getByTestId('po-iss-waiting').innerText()).includes(waiting[0].folio)));
    const qr = ready1.reduce((n, r) => n + r.quotes_received, 0);
    check('emisión: estado vacío del diseño con cotizaciones recibidas', (await page.getByTestId('po-iss-empty').innerText()).includes(`Aquí no se muestran las ${qr} cotizaciones recibidas`));
    check('emisión: "0 OC por generar" sin selección', (await page.getByTestId('po-iss-count').innerText()).replace(/\s+/g, ' ').trim() === '0 OC por generar');
    await ib.getByRole('button', { name: /Crear una OC por cada proveedor/ }).click();
    check('emisión: crear sin requisición pide seleccionarla', (await page.getByTestId('po-iss-msg').innerText()).includes('Selecciona una requisición aprobada por el cliente.'));
    const rq1 = ready1.find(r => iss.items.some(i => i.requisition_id === r.id && i.active_pos)) || ready1[0];
    if (rq1) {
      await sel1.selectOption(rq1.id);
      await ib.getByTestId('po-iss-supplier').first().waitFor();
      const cx1 = (await page.getByTestId('po-iss-context').innerText()).replace(/\s+/g, ' ');
      check('emisión: contexto con cotización al cliente aprobada y cotizaciones recibidas', [rq1.folio, rq1.client_name, rq1.customer_quote, `${rq1.quotes_received} cotización(es) recibida(s)`].every(x => cx1.includes(x)), cx1);
      const win1 = iss.items.filter(i => i.requisition_id === rq1.id);
      check('emisión: una tarjeta por proveedor ganador (sin perdedoras)', await ib.getByTestId('po-iss-supplier').count() === win1.length);
      for (const w of win1) {
        const card = ib.locator(`[data-testid="po-iss-supplier"][data-supplier="${w.supplier_name}"]`);
        const ct = (await card.innerText()).replace(/\s+/g, ' ');
        const ls = iss.lines.filter(l => l.requisition_id === rq1.id && l.supplier_id === w.supplier_id);
        check(`emisión: ${w.supplier_name} con partidas adjudicadas, importes y estado de OC`, ls.every(l => ct.includes(l.description) && ct.includes(money(l.subtotal, l.currency)) && ct.includes(l.quote_folio)) && (w.active_pos ? ct.includes(`OC generada: ${w.active_pos}`) : ct.includes('OC por generar')), ct);
      }
      const pend1 = win1.filter(i => !i.active_pos).length;
      check(`emisión: "${pend1} OC por generar"`, (await page.getByTestId('po-iss-count').innerText()).replace(/\s+/g, ' ').trim() === `${pend1} OC por generar`);
      if (!pend1) { await ib.getByRole('button', { name: /Crear una OC por cada proveedor/ }).click(); check('emisión: todas generadas no se duplican', (await page.getByTestId('po-iss-msg').innerText()).includes('ya fueron generadas')); }
      await shot(page, 'oc_1_emision');
      // Escenario con OC pendiente: misma respuesta real del servidor, pero sin la OC ya generada (solo en el navegador de la prueba).
      const sim = JSON.parse(JSON.stringify(iss)); sim.items.forEach(i => { if (i.requisition_id === rq1.id) { i.active_pos = null; i.existing_pos = null; } });
      await context.route('**/api/v1/purchase-orders/issuance', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sim) }));
      await page.getByRole('button', { name: /Actualizar/ }).first().click();
      await page.getByTestId('po-iss-count').filter({ hasText: `${win1.length} OC por generar` }).waitFor();
      await ib.getByRole('button', { name: /Crear una OC por cada proveedor/ }).click();
      const lm = (await page.getByTestId('po-iss-msg').innerText()).replace(/\s+/g, ' ');
      check('emisión (OC pendiente): valida y NO genera; una OC por proveedor con su total', lm.includes(`Datos validados, pero ${win1.length === 1 ? 'no se generó la OC' : `no se generaron las ${win1.length} OC`} de ${rq1.folio}`) && win1.every(w => lm.includes(w.supplier_name)) && lm.includes('escritura comercial bloqueada'), lm);
      await shot(page, 'oc_1_emision_pendiente');
      await context.unroute('**/api/v1/purchase-orders/issuance');
      await page.getByRole('button', { name: /Actualizar/ }).first().click();
    } else check('emisión: sin requisiciones listas', ibt.includes('No hay requisiciones aprobadas por el cliente con adjudicación definitiva.'));
    await shot(page, 'oc_2_emision');

    // 3 · Control de autorización (diseño): cuatro alertas con conteo del servidor y detalle desplegable
    const iss3 = await api('/api/v1/purchase-orders/issuance');
    const ctr3 = (await api('/api/v1/purchase-orders?page=1&page_size=1')).summary.counters;
    await page.getByRole('button', { name: /Control de autorización/ }).first().click();
    const cv3 = page.getByTestId('po-control'); await cv3.waitFor();
    const cvt3 = (await cv3.innerText()).replace(/\s+/g, ' ');
    check('control: título, subtítulo y "Ver órdenes"', cvt3.includes('Control de autorización') && cvt3.includes('Revisiones previas y alertas para la emisión de órdenes.') && await cv3.getByRole('button', { name: /Ver órdenes/ }).isEnabled());
    const bar = async k => (await page.getByTestId(`po-alert-${k}`).getByRole('button').first().innerText()).replace(/\s+/g, ' ');
    for (const [k, c, t] of [['preselected', 'preselected_quotes', 'cotizaciones preseleccionadas o adjudicadas.'], ['awards', 'awards_without_po', 'adjudicaciones pendientes de OC.'], ['auto', 'auto_generated', 'órdenes generadas automáticamente con PDF.'], ['overdue', 'overdue_without_receipt', 'órdenes vencidas sin recepción.']])
      check(`control: "${ctr3[c]} ${t}" = MariaDB`, (await bar(k)).startsWith(`${ctr3[c]} ${t}`), await bar(k));
    check('control: barras en el orden y colores del diseño', (await cv3.locator('[data-testid^="po-alert-"]:not([data-testid^="po-alert-detail"])').evaluateAll(es => es.map(e => [e.dataset.testid, [...e.classList].find(c => /^border-l-(emerald|amber|blue|rose)/.test(c))]))).map(x => x.join(':')).join() === 'po-alert-preselected:border-l-emerald-600,po-alert-awards:border-l-amber-500,po-alert-auto:border-l-blue-600,po-alert-overdue:border-l-rose-600');
    check('control: el detalle cuadra con el conteo (cotizaciones, OC automáticas, vencidas, partidas sin OC)', iss3.alerts.preselected_quotes.length === ctr3.preselected_quotes && iss3.alerts.auto_generated.length === ctr3.auto_generated && iss3.alerts.overdue_without_receipt.length === ctr3.overdue_without_receipt
      && iss3.items.filter(i => !i.active_pos).reduce((n, i) => n + i.items, 0) === ctr3.awards_without_po);
    await page.getByTestId('po-alert-preselected').getByRole('button').first().click();
    const dp = (await page.getByTestId('po-alert-detail-preselected').innerText()).replace(/\s+/g, ' ');
    check('control: detalle de cotizaciones preseleccionadas/adjudicadas (sin "No seleccionada")', iss3.alerts.preselected_quotes.every(q => dp.includes(q.folio) && dp.includes(q.supplier_name)) && !dp.includes('No seleccionada'), dp.slice(0, 300));
    await page.getByTestId('po-alert-auto').getByRole('button').first().click();
    const da = (await page.getByTestId('po-alert-detail-auto').innerText()).replace(/\s+/g, ' ');
    check('control: detalle de OC automáticas con VER PDF', iss3.alerts.auto_generated.every(p => da.includes(p.folio)) && (await page.getByTestId('po-alert-detail-auto').getByRole('button', { name: /Ver PDF/ }).count()) === iss3.alerts.auto_generated.length, da.slice(0, 300));
    if (iss3.alerts.auto_generated.length) {
      const popA = context.waitForEvent('page'); await page.getByTestId('po-alert-detail-auto').getByRole('button', { name: /Ver PDF/ }).first().click();
      const pa = await popA; check('control: VER PDF desde la alerta abre el PDF de la OC', !!pa); await pa.close().catch(() => {});
    }
    await page.getByTestId('po-alert-overdue').getByRole('button').first().click();
    const dov = (await page.getByTestId('po-alert-detail-overdue').innerText()).replace(/\s+/g, ' ');
    check('control: detalle de vencidas sin recepción (o vacío)', iss3.alerts.overdue_without_receipt.length ? iss3.alerts.overdue_without_receipt.every(p => dov.includes(p.folio) && dov.includes('días')) : dov.includes('Sin documentos en esta alerta.'), dov.slice(0, 200));
    await page.getByTestId('po-alert-awards').getByRole('button').first().click();
    const daw = (await page.getByTestId('po-alert-detail-awards').innerText()).replace(/\s+/g, ' ');
    const pend3 = iss3.items.filter(i => !i.active_pos);
    check('control: adjudicaciones sin OC con requisición, proveedor y aprobación del cliente', pend3.every(i => daw.includes(i.folio) && daw.includes(i.supplier_name)) && pend3.every(i => iss3.requisitions.find(r => r.id === i.requisition_id)?.client_approved || daw.includes('Espera aprobación del cliente')), daw.slice(0, 300));
    await shot(page, 'oc_3_control');
    await cv3.getByRole('button', { name: /Ver órdenes/ }).click();
    check('control: "Ver órdenes" abre la Matriz de órdenes', await page.getByText('Matriz de órdenes de compra').first().isVisible());

    // 4 · Modificaciones / Enmiendas (diseño): KPI, búsqueda/estado, tarjetas por familia, historial y acciones sin escritura
    const curAll = (await api('/api/v1/purchase-orders?page=1&page_size=50&scope=current')).items;
    await page.getByRole('button', { name: /Modificaciones \/ Enmiendas/ }).first().click();
    const am = page.getByTestId('po-amend'); await am.waitFor();
    await am.getByTestId('po-family').first().waitFor();
    const amt = (await am.innerText()).replace(/\s+/g, ' ');
    check('enmiendas: título, subtítulo, avisos de control y Actualizar', ['Modificaciones / Enmiendas de Orden de Compra', 'Crea Rev. N sin borrar la OC anterior', 'Nuevo control:', 'La aprobación permite una sola enmienda', 'OC emitida:', 'la revisión anterior queda histórica/Sustituida'].every(x => amt.includes(x)) && await am.getByRole('button', { name: /Actualizar/ }).isEnabled(), amt.slice(0, 300));
    const kpi4 = async k => Number((await page.getByTestId(`po-amend-kpi-${k}`).innerText()).trim().split(/\s/)[0]);
    const pend4 = curAll.filter(p => p.change_pending || p.mod_pending).length, rec4 = curAll.filter(p => p.reconciliation_status && !['reconciled', 'ok', 'not_required'].includes(p.reconciliation_status)).length;
    check('enmiendas: KPI = MariaDB (familias, con enmienda, cambios pendientes, conciliación)', await kpi4('families') === curAll.length && await kpi4('amended') === curAll.filter(p => p.versions > 1).length && await kpi4('pending') === pend4 && await kpi4('reconciliation') === rec4);
    check('enmiendas: una tarjeta por familia', await am.getByTestId('po-family').count() === Math.min(12, curAll.length));
    const p3a = curAll.find(p => p.folio === 'OC-QA-0003');
    // 12 familias por página: con OC sintéticas de escritura (OC-QA-W###) se buscan las fijas OC-QA-000N.
    if (curAll.length > 12) { await am.getByRole('searchbox', { name: 'Buscar familias de OC' }).fill('OC-QA-000'); await am.locator('[data-testid="po-family"][data-folio="OC-QA-0003"]').waitFor(); }
    const f3 = am.locator('[data-testid="po-family"][data-folio="OC-QA-0003"]');
    const f3t = (await f3.innerText()).replace(/\s+/g, ' ');
    check('enmiendas: familia con Rev. N, monto original (Rev. 0) y vigente, recepción y factura vigente', [`Rev. ${p3a.version_number - 1}`, money(p3a.original_total_amount, p3a.original_currency).slice(1), money(p3a.total_amount, p3a.currency).slice(1), 'Monto original', 'Monto vigente', 'Recepción', 'Factura vigente'].every(x => f3t.includes(x)) && Number(p3a.original_total_amount) !== Number(p3a.total_amount), f3t);
    check('enmiendas: solicitud pendiente visible y sin SOLICITAR MODIFICACIÓN', (!p3a.mod_pending || f3t.includes(`Solicitud pendiente: ${p3a.mod_pending}`)) && await f3.getByRole('button', { name: /Solicitar modificación/i }).count() === (p3a.mod_pending ? 0 : 1));
    await f3.getByRole('button', { name: /Historial/i }).click();
    await f3.getByTestId('po-family-history').getByText('Rev. 0', { exact: false }).first().waitFor();
    const h3 = (await f3.getByTestId('po-family-history').innerText()).replace(/\s+/g, ' ');
    check('enmiendas: HISTORIAL con todas las revisiones de la serie (detalle del servidor)', h3.includes('Rev. 0') && h3.includes(`Rev. ${p3a.version_number - 1}`) && h3.includes(money(p3a.original_total_amount, p3a.original_currency)), h3);
    const pop4 = context.waitForEvent('page'); await f3.getByRole('button', { name: /^Ver PDF$/i }).first().click();
    const pg4 = await pop4; check('enmiendas: VER PDF abre la OC vigente', !!pg4); await pg4.close().catch(() => {});
    const f1 = am.locator('[data-testid="po-family"][data-folio="OC-QA-0001"]');
    if (await f1.getByRole('button', { name: /Solicitar modificación/i }).count()) {
      await f1.getByRole('button', { name: /Solicitar modificación/i }).click();
      const dlg4 = page.getByRole('dialog', { name: /Solicitud de modificación/ });
      check('enmiendas: SOLICITAR MODIFICACIÓN abre el formulario de solicitud de la OC', await dlg4.isVisible() && (await dlg4.innerText()).includes('OC-QA-0001'));
      await dlg4.getByRole('button', { name: 'Cancelar' }).click();
    }
    await am.getByRole('searchbox', { name: 'Buscar familias de OC' }).fill('');
    const sel4 = am.getByRole('combobox', { name: 'Estado de la familia' });
    check('enmiendas: estados del diseño', JSON.stringify(await sel4.locator('option').allInnerTexts()) === JSON.stringify(['Todos los estados', 'Cambio pendiente', 'Con enmienda', 'Conciliación requerida', 'Cancelada']));
    await sel4.selectOption('amended');
    check('enmiendas: filtro "Con enmienda"', await am.getByTestId('po-family').count() === curAll.filter(p => p.versions > 1).length);
    await sel4.selectOption('cancelled');
    check('enmiendas: filtro "Cancelada"', await am.getByTestId('po-family').count() === curAll.filter(p => p.state_key === 'cancelled').length);
    await sel4.selectOption('all');
    await am.getByRole('searchbox', { name: 'Buscar familias de OC' }).fill('aceros sinteticos');
    check('enmiendas: búsqueda por proveedor sin acentos', await am.getByTestId('po-family').count() === Math.min(12, curAll.filter(p => /aceros sint/i.test(p.supplier_name)).length));
    await am.getByRole('searchbox', { name: 'Buscar familias de OC' }).fill('');
    check('enmiendas: rango "Mostrando…"', (await page.getByTestId('po-amend-range').innerText()).includes(`de ${curAll.length} familias`));
    await shot(page, 'oc_4_enmiendas');

    // 5 · Revisión y autorización (diseño): KPI, cuatro vistas, cotización aprobada, historial y solicitudes de modificación
    const tResp = page.waitForResponse(r => /\/api\/v1\/purchase-orders\/tasks$/.test(r.url()));
    await page.getByRole('button', { name: /Revisión y autorización/ }).first().click();
    check('tareas (200)', (await tResp).status() === 200);
    const tk = await api('/api/v1/purchase-orders/tasks');
    const rv = page.getByTestId('po-review'); await rv.waitFor();
    await page.getByTestId('po-review-kpi-related').filter({ hasNotText: '…' }).waitFor();
    const rvt = (await rv.innerText()).replace(/\s+/g, ' ');
    check('flujo: título, explicación y "Segregación de funciones"', rvt.includes('Flujo de revisión y autorización') && rvt.includes('El comprador envía a Preparó/Revisó') && rvt.includes('Segregación de funciones'));
    const pendMine = tk.my_tasks.filter(p => !['cancelled', 'superseded'].includes(p.state_key) && !['approved', 'rejected'].includes(p.approval_status)).length;
    const kv = async k => Number((await page.getByTestId(`po-review-kpi-${k}`).innerText()).trim().split(/\s/)[0]);
    check('flujo: KPI = MariaDB (pendientes para mí, relacionadas, autorizadas, notificaciones)', await kv('pendingMine') === pendMine && await kv('related') === tk.related.length
      && await kv('authorized') === tk.related.filter(p => p.approval_status === 'approved' || p.authorized_on).length && await kv('unread') === tk.notifications_unread);
    check('flujo: cuatro vistas del diseño', JSON.stringify((await rv.getByRole('tab').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').replace(/\s*\d+$/, '').replace('🔐', '').trim())) === JSON.stringify(['Mis tareas pendientes', 'Enviadas por mí', 'Historial', 'Solicitudes de modificación']));
    if (!pendMine) check('flujo: sin tareas pendientes (mensaje del diseño)', (await page.getByTestId('po-review-empty').innerText()).includes('No tienes tareas pendientes de revisión o autorización.'));
    await rv.getByRole('tab', { name: /Enviadas por mí/ }).click();
    check('flujo: una tarjeta por OC relacionada', await rv.getByTestId('po-flow-card').count() === tk.related.length);
    // con recepciones (la comprobación de ELIMINAR lo requiere); las OC sintéticas de escritura OC-QA-W### no tienen
    const rqf = tk.related.find(p => p.client_quote && p.receipt_count > 0) || tk.related.find(p => p.client_quote);
    if (rqf) {
      const cd = rv.locator(`[data-testid="po-flow-card"][data-folio="${rqf.folio}"]`);
      const cdt = (await cd.innerText()).replace(/\s+/g, ' ');
      check('flujo: tarjeta con comprador, preparó, autorizó, cotización aprobada, monto y solo consulta', [rqf.buyer_name, rqf.preparer_name, rqf.authorizer_name].filter(Boolean).every(n => cdt.includes(n.toUpperCase())) && cdt.includes(`${rqf.client_quote.folio} · Rev. ${rqf.client_quote.revision}`) && cdt.includes('Cotización aprobada por el cliente') && cdt.includes(money(rqf.total_amount, rqf.currency)) && cdt.includes('Solo consulta') && cdt.includes('Autorizada'), cdt.slice(0, 400));
      const popQ = context.waitForEvent('page'); await cd.getByRole('button', { name: /Ver cotización aprobada/ }).click();
      const pq = await popQ; const qf = rqf.client_quote.folio.replace(/-R\d+$/, '');
      const qok = await pq.waitForFunction(f => !!document.body && document.body.innerText.includes(f), qf, { timeout: 15000 }).then(() => true).catch(() => false);
      check('flujo: "Ver cotización aprobada" abre el formato de la cotización al cliente', qok, qf); await pq.close().catch(() => {});
      const dlq = page.waitForEvent('download', { timeout: 60000 }); await cd.getByRole('button', { name: /Descargar/ }).click();
      const fq = await dlq; check('flujo: "Descargar" genera el PDF de la cotización', /\.pdf$/.test(fq.suggestedFilename()) && fq.suggestedFilename().includes(rqf.client_quote.folio.replace(/[^\p{L}\p{N}._-]+/gu, '_')), fq.suggestedFilename());
      await cd.getByRole('button', { name: /Eliminar OC/i }).click();
      check('flujo: ELIMINAR OC usa las protecciones de la Matriz (no procede con recepciones/facturas)', rqf.receipt_count > 0 ? (await page.getByTestId('po-delete').innerText()).includes('recepción(es)') : await page.getByTestId('po-delete').count() === 1);
      await page.getByTestId('po-delete').getByRole('button', { name: 'Cancelar' }).click();
    }
    await rv.getByRole('tab', { name: /Historial/ }).click();
    const hv = (await page.getByTestId('po-review-history').innerText()).replace(/\s+/g, ' ');
    check('flujo: historial del flujo con fecha, OC, persona y comentario', tk.history.length ? tk.history.every(h => hv.includes(h.legacy_action_text || h.folio) && (!h.actor_name || hv.includes(h.actor_name.toUpperCase())) && (!h.comment_text || hv.includes(h.comment_text))) : hv.includes('Sin movimientos registrados'), hv.slice(0, 300));
    await rv.getByRole('tab', { name: /Solicitudes de modificación/ }).click();
    const md = page.getByTestId('po-review-mods'); await md.waitFor();
    const mdt = (await md.innerText()).replace(/\s+/g, ' ');
    check('solicitudes: título, explicación y "Control previo obligatorio"', mdt.includes('Solicitudes de modificación de OC') && mdt.includes('Primero se autoriza el derecho a modificar') && mdt.includes('Control previo obligatorio'));
    const amr = tk.all_modification_requests;
    const mPend = amr.filter(m => m.status === 'pending'), mMine = mPend.filter(m => m.assigned_to_me);
    const mkv = async k => Number((await page.getByTestId(`po-mod-kpi-${k}`).innerText()).trim().split(/\s/)[0]);
    check('solicitudes: KPI = MariaDB', await mkv('pendingMine') === mMine.length && await mkv('pending') === mPend.length && await mkv('approved') === amr.filter(m => m.status === 'approved' && !m.consumed_at).length && await mkv('executed') === amr.filter(m => m.consumed_at).length);
    check('solicitudes: filtros del diseño', JSON.stringify(await md.getByRole('combobox', { name: 'Filtro de solicitudes' }).locator('option').allInnerTexts()) === JSON.stringify(['Pendientes para mí', 'Todas las pendientes', 'Aprobadas sin ejecutar', 'Rechazadas / devueltas', 'Todo el historial']));
    check('solicitudes: "Pendientes para mí" lista las asignadas a mí', await md.getByTestId('po-mod').count() === mMine.length);
    const m1 = mMine.find(m => !m.requested_by_me);
    if (m1) {
      const mc = md.locator(`[data-testid="po-mod"][data-folio="${m1.folio}"]`);
      const mct = (await mc.innerText()).replace(/\s+/g, ' ');
      check('solicitudes: tarjeta con OC, proveedor, motivo, solicitante y autorizador', [m1.purchase_order_folio, m1.supplier_name, m1.reason, m1.requested_by, m1.approver].filter(Boolean).every(x => mct.includes(x)), mct);
      await mc.getByRole('button', { name: /Rechazar/ }).click();
      await mc.getByRole('button', { name: 'Confirmar' }).click();
      check('solicitudes: rechazar exige motivo', (await mc.getByTestId('po-mod-msg').innerText()).includes('mínimo 10 caracteres'));
      await mc.getByRole('button', { name: 'Cancelar' }).click();
      await mc.getByRole('button', { name: /^Aprobar$/ }).click();
      await mc.getByRole('textbox', { name: 'Comentario de la decisión' }).fill('Procede el cambio (prueba E2E)');
      await mc.getByRole('button', { name: 'Confirmar' }).click();
      check('solicitudes: aprobar valida y NO registra (escritura bloqueada)', (await mc.getByTestId('po-mod-msg').innerText()).includes(`Datos validados, pero no se registró la aprobación de ${m1.folio}`));
    }
    await md.getByRole('combobox', { name: 'Filtro de solicitudes' }).selectOption('rejected');
    check('solicitudes: filtro sin resultados muestra el mensaje del diseño', amr.some(m => ['rejected', 'returned'].includes(m.status)) || (await page.getByTestId('po-mods-empty').innerText()).includes('No hay solicitudes en este filtro.'));
    await md.getByRole('combobox', { name: 'Filtro de solicitudes' }).selectOption('mine');
    await shot(page, 'oc_5_tareas');


    const po1id = head.items.find(x => x.folio === 'OC-QA-0001').id;
    check('sin escrituras a la API salvo el POST abortado de la solicitud (2 intentos)', writes.length === 2 && writes.every(w => w === `POST /api/v1/purchase-orders/${po1id}/modification-requests`), writes.join(', '));
    check('sin errores JavaScript', jsErrors.length === 0, jsErrors.join(' | '));
  } catch (e) {
    check('flujo sin excepción', false, e.stack || String(e));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/oc_zz_error.png` }).catch(() => {});
  } finally { await browser.close(); }
  const w = Math.max(...results.map(r => r[0].length));
  for (const [n, ok, d] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n.padEnd(w)}  ${ok ? '' : d}`);
  const failed = results.filter(r => !r[1]).length;
  console.log(`\nÓrdenes de Compra UI: ${results.length - failed}/${results.length} PASS`);
  process.exit(failed ? 1 : 0);
})();
