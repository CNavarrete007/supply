// Interfaz sin detalles técnicos (21 dic 2026, pedido del usuario): «mostrar detalles técnicos como MariaDB, SQL o endpoints no
// aporta valor al usuario final y resta profesionalismo». Recorre TODO src/ y revisa los textos que puede ver el usuario
// (literales de cadena con espacios, plantillas y texto JSX; los comentarios no cuentan, así los avisos comentados no fallan).
// Si una pantalla vuelve a mostrar MariaDB, SQL, cuentas, overlays, CSRF, etc., esta prueba dice el archivo, la línea y el texto.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'rolldown/parseAst';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

// Términos técnicos que no deben verse (es/en). Nombres de negocio (Master Admin, bitácora, folio, RFQ, OC) sí se permiten.
const TECH = [
  ['MariaDB', /MariaDB/i],
  ['SQL', /\bSQL\b/],
  ['endpoint', /\bendpoints?\b/i],
  ['API', /\bAPI\b/],
  ['backend', /\bbackend\b/i],
  ['overlay / compose', /\boverlay\b|compose\.supply|\.yml\b/i],
  ['secreto / script', /\bsecreto\b|\.ps1\b/i],
  ['CSRF / idempotencia / If-Match', /CSRF|idempoten|Idempotency-Key|If-Match/i],
  ['Argon2id', /Argon2/i],
  ['cuenta técnica', /\b(catalogwrite|quotewrite|powrite|receptionwrite|invoicewrite|settingswrite|useradmin|mgmtwrite|servicewrite|notifywrite|reqwrite)\b|supplyflow_\w+_local|cuenta de escritura|write account/i],
  ['tabla', /\b(service_orders|requisition_reviews|organization_settings|service_types|purchase_orders|fiscal_uuid)\b/],
  ['etapa del proyecto', /\bINT0\d\b|\bRF1\b|\bR3[A-C]\d?\b/],
  ['migración', /\bmigraci[oó]n\s+(C1|C2|U1|U2|FU1)\b|\b(C1|U1|U2|FU1) migration\b/i],
  ['Google Sheets / Apps Script', /Google Sheets|Apps Script/i],
  ['ruta de documentación', /\bdocs\/[\w-]+\//],
];

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(jsx?|mjs)$/.test(e.name) ? [p] : [];
  });
}

// Texto que puede ver una persona: JSX, plantillas y cadenas con al menos un espacio (descarta claves, clases CSS sueltas,
// rutas de fetch y nombres de cabeceras).
function visibleTexts(file) {
  const src = fs.readFileSync(file, 'utf8');
  const ast = parseAst(src, { lang: file.endsWith('.jsx') ? 'jsx' : 'js' });
  const out = [];
  const line = pos => src.slice(0, pos).split('\n').length;
  (function visit(n) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(visit); return; }
    let text = null;
    if (n.type === 'Literal' && typeof n.value === 'string') text = n.value;
    else if (n.type === 'TemplateElement') text = n.value?.cooked ?? n.value?.raw ?? '';
    else if (n.type === 'JSXText') text = n.value;
    if (text && (n.type === 'JSXText' || /\s/.test(text.trim())) && !/^\s*(\/|\.\.?\/|https?:)/.test(text)) out.push({ line: line(n.start), text: text.replace(/\s+/g, ' ').trim() });
    for (const [k, v] of Object.entries(n)) if (k !== 'parent' && v && typeof v === 'object') visit(v);
  })(ast.program ?? ast);
  return out;
}

test('ningún texto visible de la interfaz muestra detalles técnicos (MariaDB, SQL, endpoints, cuentas, CSRF…)', () => {
  const found = [];
  for (const f of files(SRC)) {
    for (const { line, text } of visibleTexts(f)) {
      for (const [name, re] of TECH) if (re.test(text)) found.push(`${path.relative(SRC, f)}:${line} [${name}] ${text.slice(0, 140)}`);
    }
  }
  assert.deepEqual(found, [], `Textos visibles con detalles técnicos (${found.length}):\n${found.join('\n')}`);
});

test('el revisor detecta un texto técnico y respeta los comentarios', () => {
  const tmp = path.join(SRC, '..', 'tests', 'frontend', `.tmp_tech_${process.pid}.jsx`);
  fs.writeFileSync(tmp, "const a = 'Guardado en MariaDB.';\nconst b = 'ok';\n// Guardado en MariaDB (comentario)\nexport const C = () => <div>{/* Fuente: MariaDB */}<p>Listo</p></div>;\n");
  try {
    const texts = visibleTexts(tmp).map(x => x.text);
    assert.ok(texts.includes('Guardado en MariaDB.'));
    assert.ok(!texts.some(t => /comentario|Fuente/.test(t)));
  } finally { fs.unlinkSync(tmp); }
});
