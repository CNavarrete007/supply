// Clientes · lógica pura (sin red). La validación de importación es una VISTA PREVIA local que reproduce las reglas del diseño
// original y las del servidor; el guardado (POST /api/v1/catalogs/clients/import) vuelve a clasificar cada fila en MariaDB, que
// manda (p. ej., números reservados de clientes eliminados o cambios hechos por otra persona mientras se revisaba el archivo).
import { SALES_POLICIES, SOURCING_POLICIES, policyCode } from './form.mjs';

export const STATUS_ES = { active: 'Activo', inactive: 'Inactivo', blocked: 'Bloqueado' };
export const STATUS_EN = { active: 'Active', inactive: 'Inactive', blocked: 'Blocked' };
export const statusLabel = (code, en) => (en ? STATUS_EN : STATUS_ES)[code] || code || '—';

export function normalizeHeader(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

// Columnas reconocidas por el diseño original (Client number, Legal / company name, Brand name, RFC,
// Email, Email 2, Email 3, Contact, Contact 2, Contact 3, Project, Contract number) y sus equivalentes en español.
const ALIASES = {
  code: ['client number', 'client no', 'no de cliente', 'numero de cliente', 'no cliente', 'codigo', 'codigo cliente', 'clave'],
  name: ['legal company name', 'legal name', 'company name', 'razon social', 'razon social legal company name'],
  brand: ['brand name', 'nombre comercial', 'commercial name', 'marca'],
  rfc: ['rfc', 'tax id', 'rfc tax id', 'id fiscal'],
  project: ['project', 'proyecto'],
  contract: ['contract number', 'contract', 'numero de contrato', 'no de contrato', 'contrato'],
};
const MULTI = { emails: /^(email|e mail|correo|correo electronico)( \d+)?$/, contacts: /^(contact|contacto)( \d+)?$/ };

export function mapHeaders(headers = []) {
  const map = { code: -1, name: -1, brand: -1, rfc: -1, project: -1, contract: -1, emails: [], contacts: [] };
  const unknown = [];
  headers.forEach((h, i) => {
    const n = normalizeHeader(h);
    const single = Object.entries(ALIASES).find(([, list]) => list.includes(n));
    if (single && map[single[0]] === -1) { map[single[0]] = i; return; }
    const multi = Object.entries(MULTI).find(([, re]) => re.test(n));
    if (multi) { map[multi[0]].push(i); return; }
    unknown.push(String(h ?? ''));
  });
  return { map, unknown, recognized: headers.length - unknown.length };
}

export const splitMulti = v => String(v ?? '').split(/[;,|\n\r]+/).map(x => x.trim()).filter(Boolean);
// Igual que el servidor: los espacios (incluidos saltos de línea) se reducen a uno y se recorta.
const clean = v => String(v ?? '').replace(/\s+/gu, ' ').trim();
const cell = (row, i) => (i >= 0 && row[i] !== undefined && row[i] !== null ? clean(row[i]) : '');
// Cercano a FILTER_VALIDATE_EMAIL de PHP (el servidor decide): parte local sin espacios ni puntos dobles, dominio con punto.
const EMAIL = /^(?!\.)(?!.*\.\.)[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}(?<!\.)@(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
// Reglas del servidor (ClientInput::CODE_PATTERN / TAX_PATTERN y longitudes de las columnas de MariaDB).
export const CODE_RE = /^[\p{L}\p{N}][\p{L}\p{N}._\-/ ]{0,79}$/u;
export const TAX_RE = /^[\p{L}\p{N}&\-. ]{1,64}$/u;
export const IMPORT_MAX_ROWS = 5000;
const LIMITS = { code: 80, name: 255, brand: 255, rfc: 64, project: 255, contract: 255 };
const len = v => [...String(v)].length;
const CONTROL = /[\u0000-\u001F\u007F]/u;
const uniqueCi = list => { const seen = new Set(); return list.filter(v => { const k = v.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); };

/** Campo que el servidor rechazaría en la fila (null si ninguno), en el mismo orden que ClientInput::import. */
export function invalidField(r) {
  for (const k of ['code', 'name', 'brand', 'rfc', 'project', 'contract']) {
    const v = k === 'project' ? r.rawProject : k === 'contract' ? r.rawContract : r[k];
    if (len(v) > LIMITS[k] || CONTROL.test(v) || (k === 'code' && v !== '' && !CODE_RE.test(v)) || (k === 'rfc' && v !== '' && !TAX_RE.test(v))) return k;
  }
  if (r.emails.length > 20 || r.emails.some(e => len(e) > 254 || !EMAIL.test(e))) return 'emails';
  if (r.contacts.length > 20 || r.contacts.some(c => len(c) > 255)) return 'contacts';
  return null;
}

/**
 * @param existingCodes iterable of client numbers already in MariaDB
 * @param opts { defaultProject, defaultContract, duplicateMode: 'skip'|'update' }
 * Outcomes: new | new_incomplete | existing_skip | existing_update | duplicate_in_file | empty
 */
export function analyzeImport(headers = [], rows = [], existingCodes = [], opts = {}) {
  const { map, unknown, recognized } = mapHeaders(headers);
  const existing = new Set([...existingCodes].map(c => String(c).trim().toUpperCase()));
  const seen = new Set();
  const out = [];
  rows.forEach((row, idx) => {
    if (!Array.isArray(row) || !row.some(c => String(c ?? '').trim() !== '')) return;
    const rawProject = cell(row, map.project);
    const rawContract = cell(row, map.contract);
    const r = {
      n: idx + 1, code: cell(row, map.code), name: cell(row, map.name), brand: cell(row, map.brand), rfc: cell(row, map.rfc),
      // project/contract muestran el predeterminado; raw* son las celdas tal cual (el servidor aplica el predeterminado solo a nuevos).
      project: rawProject || clean(opts.defaultProject), contract: rawContract || clean(opts.defaultContract), rawProject, rawContract,
      emails: uniqueCi(map.emails.flatMap(i => splitMulti(row[i]).map(clean))),
      contacts: uniqueCi(map.contacts.flatMap(i => splitMulti(row[i]).map(clean))),
      issues: [],
    };
    if (!r.code) r.issues.push('code');
    if (!r.name) r.issues.push('name');
    if (!r.project) r.issues.push('project');
    if (!r.contract) r.issues.push('contract');
    if (r.emails.some(e => !EMAIL.test(e))) r.issues.push('email');
    r.invalid = invalidField(r);
    const key = r.code.toUpperCase();
    if (r.invalid) r.outcome = 'invalid';
    else if (r.code && seen.has(key)) r.outcome = 'duplicate_in_file';
    else if (r.code && existing.has(key)) r.outcome = opts.duplicateMode === 'update' ? 'existing_update' : 'existing_skip';
    else r.outcome = r.issues.length ? 'new_incomplete' : 'new';
    if (r.code && !r.invalid) seen.add(key);
    out.push(r);
  });
  const counts = { total: out.length, new: 0, new_incomplete: 0, existing_skip: 0, existing_update: 0, duplicate_in_file: 0, invalid: 0 };
  for (const r of out) counts[r.outcome]++;
  return { rows: out, counts, unknown, recognized, map };
}

// Recorta un texto demasiado largo a max+1 caracteres (sin partir caracteres): el servidor sigue viendo que excede el límite y
// marca la fila como inválida, pero el envío no crece sin control.
const clip = (v, max) => (len(v) > max ? [...String(v)].slice(0, max + 1).join('') : String(v));

/** Cuerpo de POST /api/v1/catalogs/clients/import a partir del análisis (celdas tal cual; el servidor valida y clasifica). */
export function importPayload(analysis, opts = {}, fileName = '') {
  return {
    options: { duplicate_mode: opts.duplicateMode === 'update' ? 'update' : 'skip', new_status: opts.newStatus === 'inactive' ? 'inactive' : 'active',
      default_project: clip(clean(opts.defaultProject), 255), default_contract: clip(clean(opts.defaultContract), 255) },
    file_name: clip(String(fileName || '').replace(/[\u0000-\u001F\u007F]/gu, ''), 255),
    rows: analysis.rows.slice(0, IMPORT_MAX_ROWS).map(r => ({
      n: r.n, code: clip(r.code, 80), name: clip(r.name, 255), brand_name: clip(r.brand, 255), tax_id: clip(r.rfc, 64),
      project: clip(r.rawProject, 255), contract: clip(r.rawContract, 255),
      emails: r.emails.slice(0, 21).map(e => clip(e, 254)), contacts: r.contacts.slice(0, 21).map(c => clip(c, 255)),
    })),
  };
}

/** Resumen del resultado del servidor (counts de la respuesta). */
export function importSummary(counts = {}) {
  const n = k => Number(counts[k] || 0);
  return { saved: n('created') + n('created_incomplete') + n('updated'), created: n('created'), incomplete: n('created_incomplete'), updated: n('updated'), unchanged: n('unchanged'),
    skipped: n('skipped'), duplicates: n('duplicate_in_file'), reserved: n('reserved'), ambiguous: n('ambiguous'), invalid: n('invalid') };
}

export const TEMPLATE_HEADERS = ['Client number', 'Legal / company name', 'Brand name', 'RFC', 'Email', 'Email 2', 'Contact', 'Contact 2', 'Project', 'Contract number'];

export function initials(name = '') {
  return String(name).replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => w && !/^(s|de|del|la|el|y|sa|cv|rl|sab)$/i.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '—';
}

/** Indicators from the catalog summary + (optional) a complete list (only when total <= page size). */
export function clientIndicators(summary, fullList, activity = []) {
  const statuses = summary?.statuses || [];
  const count = code => Number(statuses.find(s => s.code === code)?.count || 0);
  const total = Number(summary?.total || 0);
  const complete = Array.isArray(fullList) && fullList.length === total;
  const top = [...activity].filter(a => Number(a.requisitions) > 0).sort((a, b) => b.requisitions - a.requisitions || String(a.name).localeCompare(String(b.name)));
  return {
    total, active: count('active'), inactive: count('inactive'), blocked: count('blocked'), incomplete: Number(summary?.incomplete || 0),
    statuses: statuses.map(s => ({ code: s.code, count: Number(s.count) || 0 })),
    portal: complete ? fullList.filter(c => c.portal_enabled).length : null,
    withRequisitions: top.length, top: top.slice(0, 5),
  };
}

// ---------------- Política de precios y recompra (clients.repeat_*) ----------------
// Opciones del diseño original (ver form.mjs). Se reconocen el código guardado o su etiqueta; un valor fuera del
// catálogo se muestra tal cual (no se inventan equivalencias).
const POLICY_OPTIONS = [...SALES_POLICIES, ...SOURCING_POLICIES];

/** { value, label, known, empty } for a stored policy value. */
export function policyOption(value, en = false) {
  if (value === null || value === undefined || String(value).trim() === '') return { value: '', label: en ? 'No policy recorded' : 'Sin política registrada', known: false, empty: true };
  const code = policyCode(value, POLICY_OPTIONS);
  const k = POLICY_OPTIONS.find(o => o[0] === code);
  return { value: String(value), label: k ? k[en ? 2 : 1] : String(value), known: !!k, empty: false };
}

const decimal = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const trimNum = n => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** View model of the client's repeat-purchase policy (read-only). */
export function repeatPolicyView(p = {}, en = false) {
  const days = p?.price_validity_days;
  const margin = decimal(p?.min_margin_pct);
  const sales = policyOption(p?.sales_policy, en);
  const sourcing = policyOption(p?.sourcing_policy, en);
  return {
    sales, sourcing,
    days: days === null || days === undefined ? '' : String(days),
    daysNote: days === 0 ? (en ? 'No automatic expiry by days' : 'Sin vencimiento automático por días') : days > 0 ? (en ? `Historical price valid for ${days} days` : `Precio histórico vigente por ${days} días`) : '',
    contractReference: p?.contract_reference || '',
    validUntil: p?.contract_valid_until ? String(p.contract_valid_until).slice(0, 10) : '',
    margin: margin === null ? '' : trimNum(margin),
    updatedAt: p?.updated_at || '',
    empty: sales.empty && sourcing.empty && (days === null || days === undefined) && !p?.contract_reference && !p?.contract_valid_until && margin === null,
  };
}
