// Clientes · pruebas de la lógica pura. Ejecutar: node --test tests/frontend/clients_model.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHeader, mapHeaders, splitMulti, analyzeImport, initials, clientIndicators, TEMPLATE_HEADERS, importPayload, importSummary, CODE_RE, TAX_RE } from '../../src/views/clients/model.mjs';

test('headers: original English names and Spanish equivalents, accent/case-insensitive', () => {
  assert.equal(normalizeHeader('  Razón Social / Legal Company Name '), 'razon social legal company name');
  const { map, unknown, recognized } = mapHeaders(['Client number', 'Legal / company name', 'Brand name', 'RFC', 'Email', 'Email 2', 'Contact', 'Contacto 3', 'Proyecto', 'No. de contrato', 'Zona']);
  assert.deepEqual([map.code, map.name, map.brand, map.rfc, map.project, map.contract], [0, 1, 2, 3, 8, 9]);
  assert.deepEqual(map.emails, [4, 5]);
  assert.deepEqual(map.contacts, [6, 7]);
  assert.deepEqual(unknown, ['Zona']);
  assert.equal(recognized, 10);
  assert.deepEqual(mapHeaders(TEMPLATE_HEADERS).unknown, [], 'template is fully recognized');
});

test('multi-value cells split by ; , | and newline', () => {
  assert.deepEqual(splitMulti('a@x.com; b@x.com,c@x.com | d@x.com\ne@x.com'), ['a@x.com', 'b@x.com', 'c@x.com', 'd@x.com', 'e@x.com']);
  assert.deepEqual(splitMulti(''), []);
});

const H = ['Client number', 'Legal / company name', 'Project', 'Contract number', 'Email'];
test('outcomes: new, incomplete, existing (case-insensitive), repeated in file, empty rows ignored', () => {
  const rows = [
    ['QA03', 'Nuevo SA', 'P1', 'C1', 'ok@x.com'],
    ['qa01', 'Existe SA', 'P1', 'C1', ''],          // exists as QA01 (case-insensitive)
    ['QA04', '', '', '', 'mal-correo'],              // incomplete: name, project, contract, email
    ['', 'Sin número SA', 'P', 'C', ''],             // incomplete: code
    ['QA03', 'Repetido', 'P', 'C', ''],              // repeated in file
    ['', '', '', '', ''],                            // empty → ignored
  ];
  const a = analyzeImport(H, rows, ['QA01', 'QA02']);
  // Un correo que MariaDB no acepta invalida la fila (el servidor no la guarda); las demás faltas dejan la fila incompleta.
  assert.deepEqual(a.rows.map(r => r.outcome), ['new', 'existing_skip', 'invalid', 'new_incomplete', 'duplicate_in_file']);
  assert.deepEqual(a.rows[2].issues, ['name', 'project', 'contract', 'email']);
  assert.equal(a.rows[2].invalid, 'emails');
  assert.deepEqual(a.rows[3].issues, ['code']);
  assert.deepEqual(a.counts, { total: 5, new: 1, new_incomplete: 1, existing_skip: 1, existing_update: 0, duplicate_in_file: 1, invalid: 1 });
  assert.equal(analyzeImport(H, rows, ['QA01'], { duplicateMode: 'update' }).rows[1].outcome, 'existing_update');
});

test('defaults fill missing project/contract and remove those issues', () => {
  const a = analyzeImport(H, [['QA09', 'Con defaults', '', '', '']], [], { defaultProject: 'PRY', defaultContract: 'CTO' });
  assert.equal(a.rows[0].outcome, 'new');
  assert.equal(a.rows[0].project, 'PRY');
});

test('initials and indicators', () => {
  assert.equal(initials('Cliente Sintético Uno, S.A. de C.V.'), 'CS');
  assert.equal(initials(''), '—');
  const summary = { total: 3, incomplete: 1, statuses: [{ code: 'active', count: 2 }, { code: 'inactive', count: 1 }] };
  const ind = clientIndicators(summary, [{ portal_enabled: true }, { portal_enabled: false }, { portal_enabled: true }], [{ id: 'a', name: 'B', requisitions: 2 }, { id: 'b', name: 'A', requisitions: 5 }, { id: 'c', name: 'C', requisitions: 0 }]);
  assert.equal(ind.active, 2); assert.equal(ind.portal, 2); assert.equal(ind.withRequisitions, 2);
  assert.deepEqual(ind.top.map(x => x.id), ['b', 'a']);
  assert.equal(clientIndicators(summary, [{}], []).portal, null, 'partial list → portal unknown');
});

import { policyOption, repeatPolicyView } from '../../src/views/clients/model.mjs';
test('política de precios y recompra: valores guardados, sin inventar opciones', () => {
  assert.deepEqual(policyOption('Precio sujeto a nueva cotización'), { value: 'Precio sujeto a nueva cotización', label: 'Precio sujeto a nueva cotización', known: true, empty: false });
  assert.equal(policyOption('RECOTIZAR PROVEEDORES SIEMPRE', true).label, 'Always re-quote suppliers');
  assert.deepEqual(policyOption('reuse_if_valid'), { value: 'reuse_if_valid', label: 'Reutilizar proveedor/costo si está vigente', known: true, empty: false }, 'código del catálogo');
  assert.deepEqual(policyOption('xyz_legacy'), { value: 'xyz_legacy', label: 'xyz_legacy', known: false, empty: false }, 'valor fuera del catálogo se muestra tal cual');
  assert.equal(policyOption(null).empty, true);
  const v = repeatPolicyView({ sales_policy: null, sourcing_policy: 'x', price_validity_days: 0, contract_reference: 'RC', contract_valid_until: '2026-12-31', min_margin_pct: '12.500000', updated_at: '2026-11-11 19:06:51.8' });
  assert.deepEqual([v.days, v.daysNote, v.margin, v.validUntil, v.contractReference, v.empty], ['0', 'Sin vencimiento automático por días', '12.5', '2026-12-31', 'RC', false]);
  assert.equal(repeatPolicyView({ price_validity_days: 30 }).daysNote, 'Precio histórico vigente por 30 días');
  assert.equal(repeatPolicyView(undefined).empty, true);
  assert.equal(repeatPolicyView({ price_validity_days: null }).days, '');
});

test('import: reglas del servidor (número, RFC, longitudes, correos, listas) e invalida antes de duplicar', () => {
  const H2 = ['Client number', 'Legal / company name', 'RFC', 'Project', 'Contract number', 'Email', 'Contact'];
  const long = 'x'.repeat(256);
  const rows = [
    ['#QA', 'Mal número', '', 'P', 'C', '', ''],                 // número con carácter no permitido
    ['QA-R', 'RFC raro', 'ABC*123', 'P', 'C', '', ''],          // RFC no permitido
    ['QA-L', long, '', 'P', 'C', '', ''],                       // razón social > 255
    ['QA-E', 'Correo', '', 'P', 'C', 'a@b', ''],                // correo sin dominio con punto
    ['QA-E2', 'Correos', '', 'P', 'C', 'Uno@x.com; uno@X.com', ''], // duplicado sin distinguir mayúsculas → 1
    ['QA-OK', '  Espacios   de   más  ', ' ab-12 3 ', 'P', 'C', '', 'Ana\nLópez'],
    ['#QA', 'Repetido de inválida', '', 'P', 'C', '', ''],      // la inválida no reserva el número
  ];
  const a = analyzeImport(H2, rows, []);
  assert.deepEqual(a.rows.map(r => r.invalid), ['code', 'rfc', 'name', 'emails', null, null, 'code']);
  assert.deepEqual(a.rows.map(r => r.outcome), ['invalid', 'invalid', 'invalid', 'invalid', 'new', 'new', 'invalid']);
  assert.deepEqual(a.rows[4].emails, ['Uno@x.com']);
  assert.equal(a.rows[5].name, 'Espacios de más');
  assert.equal(a.rows[5].rfc, 'ab-12 3');
  assert.deepEqual(a.rows[5].contacts, ['Ana', 'López']);
  assert.ok(CODE_RE.test('CLI-001/A_1.2 b') && !CODE_RE.test(' CLI') && !CODE_RE.test('-CLI') && TAX_RE.test('XAXX010101000') && !TAX_RE.test('A/B'));
  const many = Array.from({ length: 21 }, (_, i) => `c${i}@x.com`).join(';');
  assert.equal(analyzeImport(['Client number', 'Legal name', 'Email'], [['QA-M', 'Muchos', many]], []).rows[0].invalid, 'emails');
});

test('import: cuerpo del envío con celdas tal cual (sin predeterminados) y recortes seguros', () => {
  const H3 = ['Client number', 'Legal / company name', 'Brand name', 'RFC', 'Project', 'Contract number', 'Email', 'Contact'];
  const opts = { defaultProject: ' PRY ', defaultContract: 'CTO', duplicateMode: 'update', newStatus: 'inactive' };
  const a = analyzeImport(H3, [['QA-P', 'Empresa', 'Marca', 'RFC1', '', '', 'a@x.com', 'Ana'], ['', 'Sin número', '', '', 'P2', 'C2', '', ''], ['QA-X', 'y'.repeat(400), '', '', '', '', '', '']], [], opts);
  assert.equal(a.rows[0].project, 'PRY');                   // la vista previa muestra el predeterminado
  const p = importPayload(a, opts, 'clientes\u0007.xlsx');
  assert.deepEqual(p.options, { duplicate_mode: 'update', new_status: 'inactive', default_project: 'PRY', default_contract: 'CTO' });
  assert.equal(p.file_name, 'clientes.xlsx');
  assert.deepEqual(p.rows[0], { n: 1, code: 'QA-P', name: 'Empresa', brand_name: 'Marca', tax_id: 'RFC1', project: '', contract: '', emails: ['a@x.com'], contacts: ['Ana'] });
  assert.deepEqual(p.rows[1], { n: 2, code: '', name: 'Sin número', brand_name: '', tax_id: '', project: 'P2', contract: 'C2', emails: [], contacts: [] });
  assert.equal([...p.rows[2].name].length, 256);           // > 255: el servidor la marca inválida sin recibir el texto completo
  assert.deepEqual(importPayload(a, {}, '').options, { duplicate_mode: 'skip', new_status: 'active', default_project: '', default_contract: '' });
  assert.deepEqual(importSummary({ created: 2, created_incomplete: 1, updated: 3, unchanged: 1, skipped: 4, duplicate_in_file: 1, reserved: 1, ambiguous: 0, invalid: 2 }),
    { saved: 6, created: 2, incomplete: 1, updated: 3, unchanged: 1, skipped: 4, duplicates: 1, reserved: 1, ambiguous: 0, invalid: 2 });
});
