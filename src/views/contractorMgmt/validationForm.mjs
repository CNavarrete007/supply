// Gestión del Contratista · tarjeta 1 "Registro de validación" · lógica pura (sin red).
// Datos: GET /api/v1/contractor-management/validation-setup (requisiciones y responsables de compras = personal activo del
// contratista) y GET /api/v1/contractor-management/requisitions/{id} (contexto y validaciones registradas en
// requisition_reviews). Desde el 25 nov 2026 «Guardar validación» registra la validación (POST /validations, folio SCI automático)
// y «Guardar cambios» edita una registrada en SupplyFlow (PUT /validations/{id} con If-Match); las importadas no se editan.
import { mgmtConfigErrorText } from './writeStatus.mjs';
import { forbiddenText, roleDenied } from '../../roleAccess.mjs';

export const TECH_RESULTS = [['Pendiente', 'Pending'], ['Conforme', 'Compliant'], ['Con observaciones', 'With observations'], ['No conforme', 'Non-compliant']];
export const CONTRACT_RESULTS = TECH_RESULTS;
export const BUDGET_RESULTS = [['Pendiente', 'Pending'], ['Disponible', 'Available'], ['Parcial', 'Partial'], ['No disponible', 'Not available']];
export const STRATEGIES = [['Competencia abierta', 'Open competition'], ['Proveedor preferente', 'Preferred supplier'], ['Compra urgente', 'Urgent purchase'], ['Fuente única justificada', 'Justified sole source']];
export const DEFAULT_CRITERIA = 'Precio, plazo, calidad, cumplimiento documental';
export const DEFAULT_MIN_QUOTES = '3';

const clean = v => String(v ?? '').trim();
const fold = v => clean(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = v => ISO.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const tr = (list, v, en) => { const x = list.find(r => r[0] === v); return x ? (en ? x[1] : x[0]) : clean(v); };

export const emptyValidation = () => ({ requisition: '', buyer: '', technical: 'Pendiente', contract: 'Pendiente', budget: 'Pendiente', strategy: 'Competencia abierta', minQuotes: DEFAULT_MIN_QUOTES, deadline: '', criteria: DEFAULT_CRITERIA, notes: '' });

/** "Limpiar": keeps the selected requisition and restores the design defaults. */
export const clearKeepingRequisition = f => ({ ...emptyValidation(), requisition: f?.requisition || '' });

/**
 * Rule of the original "Reglas inteligentes": technical and contractual must be compliant (or with acceptable
 * observations) and the budget available or partially available. Accepts DB values in Spanish or English.
 */
export function canQuote(v) {
  const ok = x => /^(conforme|con observaciones|compliant|with observations)$/.test(fold(x));
  return ok(v?.technical) && ok(v?.contract) && /^(disponible|parcial|available|partial)$/.test(fold(v?.budget));
}

/** Why a validation cannot pass to quoting ('' when it can). */
export function blockReasons(v, en = false) {
  const m = (es, e) => (en ? e : es);
  const out = [];
  const st = x => fold(x);
  if (!/^(conforme|con observaciones|compliant|with observations)$/.test(st(v?.technical))) out.push(m(`técnica ${clean(v?.technical).toLowerCase() || 'sin dato'}`, `technical ${clean(v?.technical).toLowerCase() || 'missing'}`));
  if (!/^(conforme|con observaciones|compliant|with observations)$/.test(st(v?.contract))) out.push(m(`contractual ${clean(v?.contract).toLowerCase() || 'sin dato'}`, `contractual ${clean(v?.contract).toLowerCase() || 'missing'}`));
  if (!/^(disponible|parcial|available|partial)$/.test(st(v?.budget))) out.push(m(`presupuesto ${clean(v?.budget).toLowerCase() || 'sin dato'}`, `budget ${clean(v?.budget).toLowerCase() || 'missing'}`));
  return out.join(', ');
}

/** Requisition selector: "FOLIO · PROYECTO · Cliente" (+ validations registered). */
export function requisitionOptions(reqs = [], en = false) {
  return reqs.map(r => {
    const tail = r.review_count ? (en ? ` · ${r.review_count} validation(s)` : ` · ${r.review_count} validación(es)`) : '';
    return { id: r.id, label: `${clean(r.folio)} · ${clean(r.project).toUpperCase() || '—'} · ${clean(r.client_name)}${tail}` };
  });
}

/** Purchasing managers: active personnel of the contractor; people without a SupplyFlow user cannot be linked. */
export function buyerOptions(buyers = [], en = false) {
  return buyers.map(b => {
    const sub = clean(b.position) || clean(b.roles);
    const why = !b.has_user ? (en ? ' (no SupplyFlow user)' : ' (sin usuario en SupplyFlow)') : !b.with_access ? (en ? ' (no access)' : ' (sin acceso)') : '';
    return { id: b.id, label: `${clean(b.name)}${sub ? ` · ${sub}` : ''}${why}`, disabled: !b.has_user || !b.with_access };
  });
}

/** Edit mode ("Editar" from the matrix): the form starts from the registered validation. */
export const fromPreset = p => ({ ...emptyValidation(), requisition: p.requisition || '', buyer: p.buyer || '', technical: p.technical || 'Pendiente', contract: p.contract || 'Pendiente', budget: p.budget || 'Pendiente',
  strategy: p.strategy || 'Competencia abierta', minQuotes: p.minQuotes || DEFAULT_MIN_QUOTES, deadline: p.deadline || '', criteria: p.criteria || '', notes: p.notes || '' });

const FIELDS = [['requisition', 'requisición', 'requisition'], ['buyer', 'responsable', 'manager'], ['technical', 'técnica', 'technical'], ['contract', 'contractual', 'contractual'], ['budget', 'presupuesto', 'budget'],
  ['strategy', 'estrategia', 'strategy'], ['minQuotes', 'mínimo de cotizaciones', 'minimum of quotes'], ['deadline', 'fecha límite', 'deadline'], ['criteria', 'criterios', 'criteria'], ['notes', 'observaciones', 'notes']];
/** Fields changed against the registered validation (labels). */
export const changedFields = (f, p, en = false) => FIELDS.filter(([k]) => clean(f[k]) !== clean(fromPreset(p)[k])).map(([, es, e]) => (en ? e : es));

/** Why an imported validation cannot be edited ('' when it can). */
export const importedEditBlock = (p, en = false) => (p?.imported
  ? (en ? `${clean(p.folio)} was imported from the original system and is kept as a record: register a new validation for the requisition instead.`
    : `${clean(p.folio)} es una validación importada del sistema original y se conserva como expediente: registra una nueva validación para la requisición.`)
  : '');

/** { ok, errors, warnings, first, canQuote }. ctx: { req (detail item), reviews, today, buyers, edit (preset of the registered validation) }. */
export function validateValidation(f, { req = null, reviews = [], today = '', buyers = [], edit = null } = {}, en = false) {
  const m = (es, e) => (en ? e : es);
  const errors = {}; const warnings = [];
  if (!f.requisition) errors.requisition = m('Selecciona la requisición.', 'Select the requisition.');
  if (!f.buyer) errors.buyer = m('Selecciona el responsable de compras.', 'Select the purchasing manager.');
  else if (!(edit && f.buyer === edit.buyer)) { const b = buyers.find(x => x.id === f.buyer); if (buyers.length && (!b || !b.has_user || !b.with_access)) errors.buyer = m('El responsable de compras debe tener usuario activo en SupplyFlow.', 'The purchasing manager must have an active SupplyFlow user.'); }
  if (!TECH_RESULTS.some(x => x[0] === f.technical)) errors.technical = m('Selecciona la validación técnica.', 'Select the technical validation.');
  if (!CONTRACT_RESULTS.some(x => x[0] === f.contract)) errors.contract = m('Selecciona la validación contractual.', 'Select the contractual validation.');
  if (!BUDGET_RESULTS.some(x => x[0] === f.budget)) errors.budget = m('Selecciona la disponibilidad presupuestal.', 'Select the budget availability.');
  if (!STRATEGIES.some(x => x[0] === f.strategy)) errors.strategy = m('Selecciona la estrategia de compra.', 'Select the purchase strategy.');
  const n = /^\d{1,2}$/.test(clean(f.minQuotes)) ? Number(f.minQuotes) : null;
  if (n === null || n < 1 || n > 20) errors.minQuotes = m('Captura un número entero de 1 a 20.', 'Enter a whole number from 1 to 20.');
  else if (f.strategy === 'Competencia abierta' && n < 2) warnings.push(m('Competencia abierta con una sola cotización: considera solicitar al menos 2.', 'Open competition with a single quote: consider requesting at least 2.'));
  if (clean(f.deadline)) {
    if (!validDate(f.deadline)) errors.deadline = m('Fecha inválida.', 'Invalid date.');
    else if (today && f.deadline < today && !(edit && f.deadline === clean(edit.deadline))) errors.deadline = m('La fecha límite de cotización no puede ser anterior a hoy.', 'The quotation deadline cannot be earlier than today.');
    else if (req?.need_date && f.deadline > clean(req.need_date).slice(0, 10)) warnings.push(m(`La fecha límite de cotización es posterior a la fecha requerida de la requisición (${clean(req.need_date).slice(0, 10)}).`, `The quotation deadline is after the requisition need date (${clean(req.need_date).slice(0, 10)}).`));
  } else warnings.push(m('Sin fecha límite de cotización.', 'No quotation deadline.'));
  if (!clean(f.criteria)) errors.criteria = m('Indica los criterios de evaluación.', 'Enter the evaluation criteria.');
  else if (clean(f.criteria).length > 1000) errors.criteria = m('Máximo 1000 caracteres.', 'Maximum 1000 characters.');
  const needsWhy = f.strategy === 'Fuente única justificada' || f.technical === 'No conforme' || f.contract === 'No conforme' || f.budget === 'No disponible';
  if (f.strategy === 'Compra urgente' && !clean(f.notes)) warnings.push(m('Compra urgente: documenta el motivo en observaciones.', 'Urgent purchase: document the reason in the notes.'));
  if (clean(f.notes).length > 2000) errors.notes = m('Máximo 2000 caracteres.', 'Maximum 2000 characters.');
  else if (needsWhy && clean(f.notes).length < 10) errors.notes = m('Justifica la fuente única o el resultado no conforme / sin presupuesto (mínimo 10 caracteres).', 'Justify the sole source or the non-compliant / no-budget result (minimum 10 characters).');
  if (f.strategy === 'Fuente única justificada' && n !== null && n > 1) warnings.push(m('Fuente única: normalmente se solicita una sola cotización.', 'Sole source: usually a single quote is requested.'));
  const ok = canQuote(f);
  if (!ok) warnings.push(m(`La requisición no podrá pasar a cotización (${blockReasons(f, en)}).`, `The requisition cannot move to quoting (${blockReasons(f, en)}).`));
  if (edit && !changedFields(f, edit, en).length) errors.changes = m('Sin cambios por guardar.', 'No changes to save.');
  if (reviews.length && !edit) warnings.push(m(`La requisición ya tiene ${reviews.length} validación(es) registrada(s); esta generaría un nuevo folio interno y la anterior se conserva como historial.`, `The requisition already has ${reviews.length} recorded validation(s); this one would get a new internal folio and the previous one is kept as history.`));
  const down = [[req?.rfq_count, 'RFQ'], [req?.quote_count, m('cotización(es)', 'quote(s)')], [req?.po_count, 'OC']].filter(([x]) => Number(x) > 0).map(([x, t]) => `${x} ${t}`);
  if (down.length) warnings.push(m(`La requisición ya avanzó (${down.join(', ')}): la validación quedaría como actualización posterior.`, `The requisition already moved forward (${down.join(', ')}): the validation would be a later update.`));
  const keys = Object.keys(errors);
  return { ok: !keys.length, errors, warnings, first: keys.length ? errors[keys[0]] : '', canQuote: ok };
}

/** Body of POST /validations (and PUT /validations/{id}, where the requisition is fixed). */
export const reviewPayload = f => ({ requisition_id: f.requisition, buyer_id: f.buyer, technical: f.technical, contract: f.contract, budget: f.budget, strategy: f.strategy,
  min_quotes: clean(f.minQuotes), deadline: clean(f.deadline), criteria: clean(f.criteria), notes: clean(f.notes) });

/** Message after a confirmed save. */
export function reviewSavedText(out, req, f, buyerName, en = false) {
  const parts = en
    ? [`technical ${tr(TECH_RESULTS, f.technical, en).toLowerCase()}`, `contractual ${tr(CONTRACT_RESULTS, f.contract, en).toLowerCase()}`, `budget ${tr(BUDGET_RESULTS, f.budget, en).toLowerCase()}`, tr(STRATEGIES, f.strategy, en).toLowerCase(), `${Number(f.minQuotes)} quote(s)`, `manager ${buyerName}`, out.can_quote ? 'can quote' : 'blocked for quoting']
    : [`técnica ${f.technical.toLowerCase()}`, `contractual ${f.contract.toLowerCase()}`, `presupuesto ${f.budget.toLowerCase()}`, f.strategy.toLowerCase(), `${Number(f.minQuotes)} cotización(es)`, `responsable ${buyerName}`, out.can_quote ? 'puede cotizar' : 'bloqueada para cotizar'];
  if (Array.isArray(out.changed)) {
    const labels = FIELDS.filter(([k]) => out.changed.includes(SERVER_FIELD[k] || k)).map(([, es, e]) => (en ? e : es));
    return out.changed.length
      ? (en ? `Changes to ${clean(out.folio)} saved successfully (${labels.join(', ')}); version ${out.version}.` : `Cambios de ${clean(out.folio)} guardados correctamente (${labels.join(', ')}); versión ${out.version}.`)
      : (en ? 'No changes to save.' : 'No había cambios por guardar.');
  }
  return en
    ? `Internal validation ${clean(out.folio)} of ${clean(req?.folio || out.requisition)} saved successfully (${parts.join(', ')}).`
    : `Validación interna ${clean(out.folio)} de ${clean(req?.folio || out.requisition)} guardada correctamente (${parts.join(', ')}).`;
}
const SERVER_FIELD = { buyer: 'buyer', minQuotes: 'min_quotes' };
const FORM_FIELD = { requisition_id: 'requisition', buyer_id: 'buyer', min_quotes: 'minQuotes', technical: 'technical', contract: 'contract', budget: 'budget', strategy: 'strategy', deadline: 'deadline', criteria: 'criteria', notes: 'notes' };

/** Server error → { kind: error|warn, text, field (form key), retry }. */
export function reviewSaveError(status, body, en = false) {
  const m = (es, e) => (en ? e : es);
  const code = body?.error?.code; const message = body?.error?.message; const field = FORM_FIELD[body?.error?.field] || null;
  if (!status) return { kind: 'error', text: m('No se confirmó el guardado (sin respuesta del sistema). Presiona Guardar otra vez: se repite la misma operación sin duplicarla.', 'The save was not confirmed. Press Save again: the same operation is repeated without duplicating it.'), retry: true };
  if (status === 401) return { kind: 'error', text: m('Tu sesión expiró. Inicia sesión nuevamente; no se guardó nada.', 'Your session expired; nothing was saved.') };
  if (status === 403) return { kind: 'error', text: code === 'CSRF_INVALID' ? m('La sesión de seguridad cambió. Vuelve a intentarlo.', 'The security token changed. Try again.') : forbiddenText(message, roleDenied('registrar validaciones', 'record validations'), en) };
  const cfg = mgmtConfigErrorText(code, en); if (cfg) return { kind: 'warn', text: cfg };
  if (status === 412) return { kind: 'warn', text: m('Otra persona modificó la validación. Ciérrala y vuelve a abrirla desde la matriz.', 'Someone else changed the validation. Reopen it from the matrix.') };
  if (status === 422) return { kind: 'error', text: code === 'BUYER_UNAVAILABLE' ? message : m('Revisa el campo marcado: el sistema no lo aceptó.', 'Check the highlighted field.'), field };
  if (status === 404 || status === 409) return { kind: 'error', text: message || m('No se pudo guardar.', 'Could not save.') };
  return { kind: 'error', text: m(`No se confirmó el guardado (${message || 'error del sistema'}). Presiona Guardar otra vez: se repite la misma operación sin duplicarla.`, 'The save was not confirmed. Press Save again.'), retry: true };
}

/** "Siguiente paso": only when the captured validation lets the requisition move to quoting. '' = can continue. */
export function nextStepBlock(f, en = false) {
  const m = (es, e) => (en ? e : es);
  if (!f.requisition) return m('Selecciona una requisición para continuar.', 'Select a requisition to continue.');
  if (!canQuote(f)) return m(`No puede avanzar a Estrategia y lotificación: ${blockReasons(f, en)}.`, `Cannot move to Strategy & lotting: ${blockReasons(f, en)}.`);
  return '';
}
