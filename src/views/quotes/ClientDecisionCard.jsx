import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, AlertCircle, Lock, ChevronLeft, ChevronRight, Mail, X, History, CheckCircle2, FileCheck2, Paperclip } from 'lucide-react';
import { listCustomerQuotes, getCustomerQuote, customerQuoteClient, issuedDocumentUrl, decisionEvidenceUrl } from './api';
import { money, label } from './model.mjs';
import { statusText, changeTarget, editTarget } from './cqMatrix.mjs';
import { decisionKpis, decisionCards, quoteReference, decisionActions, DECISIONS, CHANNELS, emptyDecision, validateDecision, decisionEffect, EVIDENCE_MAX } from './cqDecision.mjs';
import { deliveryStage, deliveryBlock, clientResult, SEND_CHANNELS, emptySend, validateSend, sendPayload, decisionPayload, blobToBase64, blobSha256, sniffType, utcToLocalDate, utcToLocalText } from './cqClient.mjs';
import { internalStep, STEPS } from './cqApproval.mjs';
import { InternalStepDialog } from './InternalStepDialog.jsx';

// Tarjeta 9 · Decisión del cliente (control de aprobación). Lee de MariaDB la revisión vigente de cada cotización
// (GET /api/v1/quotes/customer-quotes?scope=current&group=…&client=…) y su historial (GET /customer-quotes/{id}).
// Ver PDF usa el visor formal; MODIFICAR DESDE REQ. abre la modificación controlada R3A (la API decide).
// Entrega al cliente (3 dic 2026): ENVIAR AL CLIENTE registra el envío que hizo el usuario sobre el PDF oficial de la tarjeta 7
// (POST …/send; SupplyFlow no envía correos) y REGISTRAR DECISIÓN guarda la decisión del cliente con evidencia opcional
// (POST …/decision). Ambos con If-Match + Idempotency-Key (el reintento repite la MISMA operación) y solo para cotizaciones
// creadas en SupplyFlow; las importadas se consultan sin modificarse.
const newKey = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
function useLoad(fn, deps, enabled = true) {
  const [st, setSt] = useState({ status: 'idle', data: null, error: null });
  useEffect(() => {
    if (!enabled) { setSt({ status: 'idle', data: null, error: null }); return undefined; }
    const c = new AbortController();
    setSt(x => ({ ...x, status: 'loading', error: null }));
    fn(c.signal).then(d => !c.signal.aborted && setSt({ status: 'ready', data: d, error: null })).catch(e => !c.signal.aborted && setSt(x => ({ ...x, status: 'error', error: e })));
    return () => c.abort();
  }, [...deps, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return st;
}
const PAGE = 25;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const PILL = {
  draft: 'bg-blue-50 text-blue-800 border-blue-200', review: 'bg-amber-50 text-amber-800 border-amber-200', authorized: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  sent: 'bg-violet-50 text-violet-800 border-violet-200', expired: 'bg-rose-50 text-rose-700 border-rose-200', approved: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  change_requested: 'bg-orange-50 text-orange-800 border-orange-200', rejected: 'bg-rose-100 text-rose-800 border-rose-200',
};

function DecisionHistory({ id, en }) {
  const tx = (es, e) => (en ? e : es);
  const det = useLoad(s => getCustomerQuote(id, s), [id]);
  if (det.status === 'loading') return <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />{tx('Consultando historial…', 'Loading history…')}</p>;
  if (det.error) return <p role="alert" className="text-xs text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" />{det.error.message}</p>;
  if (!det.data) return null;
  const { decisions = [], versions = [], signatures = [] } = det.data;
  const item = det.data.item || {}; const issued = item.issued; const sent = item.sent;
  const ROLE = { cq_buyer: tx('Validación del comprador', 'Buyer validation'), cq_reviewer: tx('Revisión', 'Review'), cq_approver: tx('Autorización', 'Authorization') };
  const sendChan = c => { const x = SEND_CHANNELS.find(y => y[0] === c); return x ? x[en ? 2 : 1] : c || '—'; };
  const decChan = c => { const x = CHANNELS.find(y => y[0] === c); return x ? x[en ? 2 : 1] : c || '—'; };
  return <div data-testid="cqd-history" className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
    <div className="space-y-1.5">
      <h5 className="text-[10px] font-black text-slate-500 uppercase tracking-wider">{tx('Entrega al cliente', 'Client delivery')}</h5>
      {issued ? <div data-testid="cqd-issued" className="p-2.5 rounded-xl border border-slate-100 border-l-4 border-l-blue-500 bg-white space-y-0.5"><div className="flex flex-wrap justify-between gap-2"><strong className="flex items-center gap-1"><FileCheck2 className="w-3.5 h-3.5" />{tx('PDF oficial emitido', 'Official PDF issued')}</strong><span className="text-slate-500">{utcToLocalText(issued.at, en)}</span></div>
        {/* Aviso técnico oculto (21 dic 2026, pedido del usuario: sin detalles técnicos en la interfaz). */}{/* <div className="text-[10px] text-slate-400 font-mono break-all">SHA-256 {issued.sha256}</div> */}<a href={issuedDocumentUrl(id)} download className="text-[11px] font-bold text-blue-700 hover:underline">{tx('Descargar PDF oficial', 'Download official PDF')}</a></div>
        : <p className="text-[11px] text-slate-400">{tx('Sin PDF oficial emitido en SupplyFlow.', 'No official PDF issued in SupplyFlow.')}</p>}
      {sent && <div data-testid="cqd-sent" className="p-2.5 rounded-xl border border-slate-100 border-l-4 border-l-violet-500 bg-white"><div className="flex flex-wrap justify-between gap-2"><strong className="flex items-center gap-1"><Mail className="w-3.5 h-3.5" />{tx('Enviada al cliente', 'Sent to the client')}</strong><span className="text-slate-500">{sent.at} · {sendChan(sent.channel)}</span></div>
        <div className="text-slate-600">{sent.recipient}{sent.recipient_contact ? ` · ${sent.recipient_contact}` : ''}</div>{sent.note && <p className="text-[11px] text-slate-600 mt-1">{sent.note}</p>}
        <div className="text-[10px] text-slate-400">{tx('Registró', 'Recorded by')} {sent.recorded_by || '—'} · {utcToLocalText(sent.recorded_at, en)}</div></div>}
      <h5 className="text-[10px] font-black text-slate-500 uppercase tracking-wider pt-2">{tx('Decisiones del cliente', 'Client decisions')}</h5>
      {decisions.map((x, i) => <div key={i} data-testid="cqd-decision-row" className="p-2.5 rounded-xl border border-slate-100 border-l-4 border-l-emerald-500 bg-white"><div className="flex flex-wrap justify-between gap-2"><strong>{label(x.decision_code, en)}</strong><span className="text-slate-500">{String(x.decision_at || '').slice(0, x.time_declared === false ? 10 : 16)} · {decChan(x.decision_channel)} · {x.actor || '—'}</span></div>{x.note && <p className="text-[11px] text-slate-600 mt-1">{x.note}</p>}
        {(x.recorded_by || x.has_evidence) && <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400 mt-1">{x.recorded_by && <span>{tx('Registró', 'Recorded by')} {x.recorded_by}{x.recorded_at ? ` · ${utcToLocalText(x.recorded_at, en)}` : ''}</span>}
          {x.has_evidence && <a href={decisionEvidenceUrl(id)} download className="font-bold text-blue-700 hover:underline flex items-center gap-1"><Paperclip className="w-3 h-3" />{x.evidence_name || tx('Evidencia', 'Evidence')}</a>}</div>}</div>)}
      {!decisions.length && <p className="text-[11px] text-slate-400">{tx('Sin decisiones registradas para esta revisión.', 'No decisions recorded for this revision.')}</p>}
      <h5 className="text-[10px] font-black text-slate-500 uppercase tracking-wider pt-2">{tx('Firmas internas', 'Internal signatures')}</h5>
      {signatures.map((x, i) => <div key={i} data-testid="cqd-signature" className="p-2.5 rounded-xl border border-slate-100 border-l-4 border-l-purple-500 bg-white"><div className="flex flex-wrap justify-between gap-2"><strong>{ROLE[x.role] || x.role}</strong><span className="text-slate-500">{x.signed_at ? utcToLocalText(x.signed_at, en) : '—'}</span></div>
        <div className="text-slate-600">{x.signer}{x.position ? ` · ${x.position}` : ''}</div>{/* Aviso técnico oculto (21 dic 2026, pedido del usuario: sin detalles técnicos en la interfaz). */}{/* <div className="text-[10px] text-slate-400 font-mono break-all">SHA-256 {x.content_sha256}</div> */}</div>)}
      {!signatures.length && <p className="text-[11px] text-slate-400">{tx('Sin firmas internas registradas.', 'No internal signatures recorded.')}</p>}</div>
    <div className="space-y-1.5"><h5 className="text-[10px] font-black text-slate-500 uppercase tracking-wider">{tx('Revisiones', 'Revisions')}</h5>
      {versions.map(v => <div key={v.id} className={`p-2.5 rounded-xl border flex flex-wrap justify-between gap-2 ${v.id === id ? 'border-purple-300 bg-purple-50/40' : 'border-slate-200 bg-white'}`}><span className="font-bold">{v.folio} · v{v.version_number}</span><span>{money(v.total_amount, v.currency, en)}</span><span className="text-slate-500">{label(v.client_decision_status, en)}</span></div>)}</div>
  </div>;
}

export function ClientDecisionCard({ en = false, notify, refresh = 0, me = null, onChanged, onEdit, onOpenPdf, onOpenFormat, onRequestChange, onBlocked }) {
  const tx = (es, e) => (en ? e : es);
  const [client, setClient] = useState(null); // null = solo tarjetas; 'all' | public id
  const [group, setGroup] = useState('attention');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState({});
  const [notice, setNotice] = useState(null);
  const [stepFor, setStepFor] = useState(null); // { row, step }: confirmación de un paso de control interno
  const [dec, setDec] = useState(null); const [form, setForm] = useState(null); const [tried, setTried] = useState(false); const [result, setResult] = useState(null);
  const [goFormat, setGoFormat] = useState(''); // id para «Ir a la tarjeta 7» cuando falta el PDF oficial
  const [snd, setSnd] = useState(null); const [sform, setSform] = useState(null); const [stried, setStried] = useState(false); const [sres, setSres] = useState(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(null); // { sig, key, data }: reintento de la MISMA operación (misma Idempotency-Key)
  const list = useLoad(s => listCustomerQuotes({ scope: 'current', group, client: client || 'all', page, page_size: PAGE }, s), [group, client, page, refresh]);
  const k = useMemo(() => decisionKpis(list.data?.summary?.statuses || []), [list.data]);
  const cards = useMemo(() => decisionCards(list.data?.summary?.client_cards || [], en), [list.data, en]);
  const byId = useMemo(() => Object.fromEntries(cards.map(c => [c.id, c])), [cards]);
  const sel = client ? (byId[client] || { id: client, name: '—', attention: 0 }) : null;
  const rows = list.data?.items || []; const total = list.data?.total || 0; const last = Math.max(1, Math.ceil(total / PAGE));
  const pick = id => { setClient(id); setGroup('attention'); setPage(1); setNotice(null); setOpen({}); };
  const say = (title, msg, kind = 'warning', go = '') => { setNotice(msg); setGoFormat(go); notify?.(title, msg, kind); };
  // Detalle fresco (versión, PDF oficial y envío) para los diálogos de envío y decisión.
  const fresh = async r => { try { return await getCustomerQuote(r.id); } catch { return null; } };

  // «Editar»: el borrador de SupplyFlow vigente se abre en la tarjeta 6 ya cargado (misma regla que EDITAR de la tarjeta 8); una
  // cotización autorizada, enviada, decidida o importada se abre como nueva revisión. En revisión interna, si a quien inició
  // sesión le toca (Comprador, Revisó o Autorizó asignados), «Editar» la devuelve a borrador con motivo y firma y la abre en la
  // tarjeta 6; si no, explica quién puede hacerlo. No hay atajo: el servidor exige la devolución antes de editar.
  const edit = r => {
    const t = editTarget(r, en);
    if (!t.ok && internalStep(r, me?.public_id, en).actions.includes('return')) { setNotice(null); setStepFor({ row: r, step: 'return', thenEdit: true }); return; }
    if (!t.ok) { say(tx('Editar', 'Edit'), t.reason); return; }
    notify?.(tx('Editar cotización', 'Edit quote'), t.mode === 'revision' ? tx(`Se abrió ${r.folio} en la tarjeta 6 como nueva revisión editable; la original se conserva.`, `${r.folio} was opened in card 6 as a new editable revision; the original is kept.`)
      : tx(`Se abrió ${r.folio} en la tarjeta 6 para editar el borrador.`, `${r.folio} was opened in card 6 to edit the draft.`), 'info');
    onEdit?.(r);
  };
  const send = async r => {
    const block = deliveryBlock(r, 'send', en);
    if (block) { say(tx('Enviar al cliente', 'Send to client'), block, 'warning', deliveryStage(r) === 'authorized' ? r.id : ''); return; }
    const d = await fresh(r); const it = d?.item;
    if (!it) { say(tx('Enviar al cliente', 'Send to client'), tx('No se pudo consultar la cotización; vuelve a intentarlo.', 'The quote could not be loaded; try again.')); return; }
    const again = deliveryBlock(it, 'send', en);
    if (again) { say(tx('Enviar al cliente', 'Send to client'), again, 'warning', deliveryStage(it) === 'authorized' ? r.id : ''); onChanged?.(); return; }
    pending.current = null; setNotice(null); setGoFormat('');
    setSnd({ ...r, version: it.version, issued: it.issued, issuedDate: utcToLocalDate(it.issued?.at) });
    setSform(emptySend(byId[r.client_id]?.contact || it.client_contact || '', today())); setStried(false); setSres(null);
  };
  const sv = useMemo(() => (snd && sform ? validateSend(sform, today(), snd.issuedDate, en) : null), [snd, sform, en]);
  const setS = (key, val) => { setSform(f => ({ ...f, [key]: val })); setSres(null); };
  const post = async (row, action, data, extraSig = '') => {
    const sig = JSON.stringify([row.id, row.version, action, extraSig || data]);
    if (!pending.current || pending.current.sig !== sig) pending.current = { sig, key: newKey() };
    let r;
    try { r = await customerQuoteClient({ id: row.id, action, version: row.version, key: pending.current.key, data }); } catch { r = { ok: false, status: 0, data: {} }; }
    const res = clientResult(r.status, r.data, action, en);
    if (!res.retry) pending.current = null;
    return { r, res };
  };
  const recordSend = async () => {
    setStried(true);
    if (busy) return;
    if (!sv.ok) { notify?.(tx('Envío incompleto', 'Incomplete delivery'), sv.first, 'warning'); return; }
    setBusy(true);
    const { r, res } = await post(snd, 'send', sendPayload(sform));
    setBusy(false);
    if (r.ok || res.reload) { setSnd(null); setNotice(res.text); setGoFormat(''); notify?.(tx('Enviar al cliente', 'Send to client'), res.text, r.ok ? 'success' : 'warning'); onChanged?.(); return; }
    setSres(res);
  };
  const modify = r => { const t = changeTarget(r); (t.can_request_change ? onRequestChange : onBlocked)?.(t); };
  const openDecision = async r => {
    const block = deliveryBlock(r, 'decide', en);
    if (block) { say(tx('Registrar decisión', 'Record decision'), block); return; }
    const d = await fresh(r); const it = d?.item;
    if (!it) { say(tx('Registrar decisión', 'Record decision'), tx('No se pudo consultar la cotización; vuelve a intentarlo.', 'The quote could not be loaded; try again.')); return; }
    const again = deliveryBlock(it, 'decide', en);
    if (again) { say(tx('Registrar decisión', 'Record decision'), again); onChanged?.(); return; }
    pending.current = null; setNotice(null); setGoFormat('');
    setDec({ ...r, version: it.version, sent: it.sent, sent_date: String(it.sent?.at || '').slice(0, 10), valid_until: it.valid_until || r.valid_until });
    setForm(emptyDecision({ ...r, client_contact: byId[r.client_id]?.contact }, today())); setTried(false); setResult(null);
  };
  const v = useMemo(() => (dec && form ? validateDecision(form, dec, today(), en) : null), [dec, form, en]);
  const setF = (key, val) => { setForm(f => ({ ...f, [key]: val })); setResult(null); };
  const record = async () => {
    setTried(true);
    if (busy) return;
    if (!v.ok) { notify?.(tx('Decisión incompleta', 'Incomplete decision'), v.first, 'warning'); return; }
    setBusy(true);
    try {
      let evidence = null; let fileSig = null;
      if (form.file) {
        if (!(await sniffType(form.file)) || form.file.size > EVIDENCE_MAX) { setResult({ kind: 'error', text: tx('La evidencia debe ser un PDF, PNG o JPG real de hasta 8 MB (se revisa el contenido, no la extensión).', 'Evidence must be a real PDF, PNG or JPG up to 8 MB (the content is checked, not the extension).') }); return; }
        fileSig = { name: form.file.name, sha256: await blobSha256(form.file) };
        evidence = { name: form.file.name, data: await blobToBase64(form.file) };
      }
      const body = decisionPayload(form, evidence);
      const { r, res } = await post(dec, 'decision', body, { ...body, evidence: fileSig });
      if (r.ok || res.reload) { setDec(null); setNotice(res.text); notify?.(tx('Registrar decisión', 'Record decision'), res.text, r.ok ? 'success' : 'warning'); onChanged?.(); return; }
      setResult(res);
    } finally { setBusy(false); }
  };
  const serr = key => stried && sv?.errors[key] ? <p role="alert" className="text-[10.5px] text-rose-600 font-semibold mt-1">{sv.errors[key]}</p> : null;
  const sctl = key => `w-full px-3 py-2 bg-white border rounded-lg outline-none focus:ring-2 focus:ring-blue-500 ${stried && sv?.errors[key] ? 'border-rose-400' : 'border-slate-300'}`;
  const err = key => tried && v?.errors[key] ? <p role="alert" className="text-[10.5px] text-rose-600 font-semibold mt-1">{v.errors[key]}</p> : null;
  const ctl = key => `w-full px-3 py-2 bg-white border rounded-lg outline-none focus:ring-2 focus:ring-purple-500 ${tried && v?.errors[key] ? 'border-rose-400' : 'border-slate-300'}`;

  const kpis = [[k.prep, tx('Preparación interna', 'Internal preparation'), tx('Borrador / revisión', 'Draft / review'), 'border-t-purple-600', 'text-purple-700'],
    [k.client, tx('Pendientes del cliente', 'Pending with client'), tx('Enviadas sin respuesta', 'Sent without response'), 'border-t-blue-600', 'text-blue-700'],
    [k.approved, tx('Aprobadas', 'Approved'), tx('Habilitan la compra', 'Enable purchasing'), 'border-t-emerald-600', 'text-emerald-700'],
    [k.change, tx('Modificación', 'Modification'), tx('Requieren nueva revisión', 'Require a new revision'), 'border-t-amber-500', 'text-amber-600'],
    [k.rejected, tx('Rechazadas', 'Rejected'), tx('No autorizadas', 'Not authorized'), 'border-t-rose-600', 'text-rose-600']];
  const groups = [['attention', tx('Por atender', 'To attend')], ['client', tx('Sin respuesta', 'No response')], ['change', tx('Modificación', 'Modification')], ['approved', tx('Aprobadas', 'Approved')], ['rejected', tx('Rechazadas', 'Rejected')], ['all', tx('Todas', 'All')]];

  return <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-2xs space-y-5" data-testid="cqd-card">
    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100">
      <div><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Control de aprobación del cliente', 'Client approval control')}</h3><p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">{tx('Da seguimiento a la autorización interna, envío, respuesta del cliente y revisiones.', 'Track internal authorization, delivery, client response and revisions.')}</p></div>
      <span className="px-3 py-1 bg-blue-50 text-blue-900 font-bold text-[10.5px] rounded-full border border-blue-100 shrink-0 self-start">{tx('Trazabilidad comercial', 'Commercial traceability')}</span>
    </div>

    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">{kpis.map(([n, t, s, b, c]) => <div key={t} data-testid="cqd-kpi" className={`bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 border-t-4 ${b} shadow-2xs`}>
      <div className="text-2xl font-black text-slate-900">{list.data ? n : '…'}</div><div className="text-xs text-slate-500 mt-1">{t}</div><div className={`text-[11px] font-black mt-1.5 ${c}`}>{s}</div></div>)}</div>

    <div className="p-4 sm:p-5 rounded-2xl border border-slate-200/80 bg-gradient-to-br from-white to-purple-50/30 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div><h4 className="text-sm sm:text-base font-black text-slate-900">{tx('Decisiones y aprobación por cliente', 'Decisions and approval by client')}</h4><p className="text-[10.5px] text-slate-500 mt-0.5">{tx('Selecciona un cliente para revisar sus cotizaciones pendientes, mensajes, revisiones y decisiones.', 'Select a client to review its pending quotes, messages, revisions and decisions.')}</p></div>
        <span data-testid="cqd-badge" className="px-3 py-1 bg-blue-50 text-blue-900 font-bold text-[10.5px] rounded-full border border-blue-100 self-start sm:self-auto">{tx(`${cards.length - 1} cliente(s) · ${cards[0]?.attention ?? 0} pendiente(s)`, `${cards.length - 1} client(s) · ${cards[0]?.attention ?? 0} pending`)}</span>
      </div>
      {list.status === 'loading' && !list.data && <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />{tx('Cargando…', 'Loading…')}</p>}
      {list.error && <p role="alert" className="text-xs text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" />{list.error.message}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">{cards.map(c => { const on = client === c.id; return <button key={c.id} type="button" data-testid="cqd-client-card" aria-pressed={on} aria-label={`${c.name}: ${c.attention} ${tx('pendientes', 'pending')}`} onClick={() => pick(c.id)}
        className={`relative text-left p-3.5 rounded-2xl border bg-white shadow-2xs hover:shadow-md transition-all overflow-hidden flex flex-col gap-3 cursor-pointer ${on ? 'border-purple-500 ring-2 ring-purple-200 bg-gradient-to-br from-white to-pink-50/50' : 'border-slate-200/90'}`}>
        <span className="absolute left-0 top-0 bottom-0 w-1 bg-gradient-to-b from-purple-600 to-pink-500" />
        <span className="flex items-center gap-3 min-w-0"><span className="w-11 h-11 rounded-xl bg-gradient-to-br from-purple-600 to-pink-500 text-white font-black text-xs flex items-center justify-center shrink-0 shadow-sm">{c.tag}</span>
          <span className="min-w-0"><span className="block text-xs font-black text-slate-900 leading-tight line-clamp-2" title={c.name}>{c.name}</span><span className="block text-[10px] text-slate-400 truncate mt-0.5">{c.subtitle}</span></span></span>
        <span className="grid grid-cols-3 gap-1.5">{[[c.attention, tx('Pendientes', 'Pending')], [c.no_response, tx('Sin respuesta', 'No response')], [c.change, tx('Modificar', 'Modify')]].map(([n, t]) => <span key={t} className="block px-1.5 py-2 rounded-xl border border-slate-200/80 bg-white min-w-0"><span className="block text-sm font-black text-slate-900">{n}</span><span className="block text-[8.5px] font-bold text-slate-500 leading-tight">{t}</span></span>)}</span>
        <span className="flex items-center justify-between text-[10px] font-bold text-slate-600"><span>{c.footer}</span><span className="text-purple-600 text-sm">→</span></span>
      </button>; })}
        {list.status === 'ready' && cards.length === 1 && <div className="col-span-full p-8 border border-dashed border-slate-200 rounded-2xl text-center text-xs text-slate-500">{tx('No hay cotizaciones al cliente registradas.', 'No client quotes recorded.')}</div>}
      </div>
      {sel && <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-xl border border-slate-200/80 bg-white/80">
        <div><h5 className="text-xs font-black text-slate-900">{sel.name}</h5><p className="text-[10px] text-slate-500">{tx(`${sel.attention} cotización(es) por atender`, `${sel.attention} quote(s) to attend`)}</p></div>
        <span className="text-xs font-black self-start sm:self-auto"><button type="button" onClick={() => { setClient(null); setNotice(null); }} className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl shadow-2xs">← {tx('Volver a tarjetas', 'Back to cards')}</button></span>
      </div>}
    </div>

    {sel && <div className="space-y-3" data-testid="cqd-list">
      <div className="flex flex-wrap gap-1.5 text-[11px] font-bold" role="group" aria-label={tx('Etapa', 'Stage')}>{groups.map(([g, t]) => <button key={g} type="button" aria-pressed={group === g} onClick={() => { setGroup(g); setPage(1); setOpen({}); }} className={`px-3 py-1.5 rounded-full border transition-colors ${group === g ? 'bg-purple-600 border-purple-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>{t}</button>)}</div>
      {stepFor && <InternalStepDialog row={stepFor.row} step={stepFor.step} me={me} en={en} onClose={() => setStepFor(null)}
        hint={stepFor.thenEdit ? tx(`${stepFor.row.folio} está en revisión interna: para editarla primero se devuelve a borrador. Al confirmar se abre en la tarjeta 6 para que la corrijas y guardes; después vuelve a pasar por Validar comprador, Revisión y Autorización.`,
          `${stepFor.row.folio} is under internal review: to edit it, it is first returned to draft. On confirming it opens in card 6 so you can correct and save it; then it goes through Validate buyer, Review and Authorization again.`) : ''}
        onDone={res => {
          const { row, step, thenEdit } = stepFor; setStepFor(null); notify?.(STEPS[step][en ? 1 : 0], res.text, res.kind === 'ok' ? 'success' : 'warning'); onChanged?.();
          if (thenEdit && res.kind === 'ok') { setNotice(null); edit({ ...row, document_status: 'draft', internal_approval_status: 'not_requested', client_decision_status: 'not_recorded', status_key: 'draft' }); return; }
          setNotice(res.text);
        }} />}
      {notice && <div role="status" data-testid="cqd-notice" className="flex flex-wrap items-start gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900"><Lock className="w-4 h-4 shrink-0 mt-0.5" /><span className="flex-1 min-w-[12rem]">{notice}</span>
        {goFormat && onOpenFormat && <button type="button" data-testid="cqd-go-format" onClick={() => onOpenFormat(goFormat)} className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-black">{tx('Ir a la tarjeta 7', 'Go to card 7')}</button>}</div>}
      {list.status === 'loading' && <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />{tx('Cargando…', 'Loading…')}</p>}
      {rows.map(r => { const a = decisionActions(r); return <div key={r.id} data-testid="cqd-quote" data-folio={r.folio} className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="min-w-0"><h5 className="text-sm sm:text-base font-black text-slate-900">{r.folio} · Rev. {r.revision}</h5>
            <p className="text-xs text-slate-500 mt-0.5">{r.client_name} · {quoteReference(r)} · {money(r.total_amount, r.currency, en)}</p>
            {r.status_key === 'expired' && <p className="text-[11px] text-rose-600 font-semibold mt-0.5">{tx(`Vigencia vencida el ${String(r.valid_until).slice(0, 10)} sin respuesta del cliente.`, `Validity expired on ${String(r.valid_until).slice(0, 10)} without client response.`)}</p>}
            {r.last_decision && <p className="text-[11px] text-slate-500 mt-0.5">{tx('Última decisión', 'Last decision')}: <strong className="text-slate-700">{label(r.last_decision, en)}</strong> · {String(r.last_decision_at || '').slice(0, 16)}</p>}</div>
          <span className={`px-3 py-1 rounded-full text-[10.5px] font-black border whitespace-nowrap self-start ${PILL[r.status_key] || 'bg-slate-100 text-slate-700 border-slate-200'}`}>{statusText(r, en)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-black">
          <button type="button" onClick={() => edit(r)} className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-800 rounded-xl shadow-sm">{tx('Editar', 'Edit')}</button>
          <button type="button" onClick={() => onOpenPdf?.(r.id)} className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl">{tx('Ver PDF', 'View PDF')}</button>
          {a.send && <button type="button" data-testid="cqd-send" onClick={() => send(r)} className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-sm flex items-center gap-1.5 uppercase"><Mail className="w-3.5 h-3.5" />{tx('Enviar al cliente', 'Send to client')}</button>}
          {a.decide && <button type="button" data-testid="cqd-decide" onClick={() => openDecision(r)} className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-sm uppercase">{tx('Registrar decisión', 'Record decision')}</button>}
          {a.modify && <button type="button" onClick={() => modify(r)} className={`px-3 py-1.5 text-white rounded-xl shadow-sm uppercase ${r.can_request_change ? 'bg-amber-500 hover:bg-amber-600' : 'bg-amber-300 hover:bg-amber-400'}`}>🔄 {tx('Modificar desde req.', 'Modify from req.')}</button>}
          <button type="button" aria-expanded={!!open[r.id]} onClick={() => setOpen(o => ({ ...o, [r.id]: !o[r.id] }))} className="ml-auto px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 rounded-xl flex items-center gap-1.5"><History className="w-3.5 h-3.5" />{tx('Historial', 'History')}</button>
        </div>
        {(() => { const st = internalStep(r, me?.public_id, en); return st.stage !== 'none' && <div data-testid="cqd-internal" data-stage={st.stage} className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-purple-50/60 border border-purple-100 text-[11px] text-purple-950">
          <span className="font-semibold mr-auto">{st.pending}</span>
          {st.actions.map(step => <button key={step} type="button" onClick={() => setStepFor({ row: r, step })} className={`px-3 py-1.5 rounded-xl text-white font-black uppercase ${step === 'return' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-purple-600 hover:bg-purple-700'}`}>{STEPS[step][en ? 1 : 0]}</button>)}
        </div>; })()}
        {open[r.id] && <DecisionHistory id={r.id} en={en} />}
      </div>; })}
      {list.status === 'ready' && !rows.length && <div className="p-10 border border-dashed border-slate-200 rounded-2xl text-center text-xs text-slate-500">{group === 'attention' ? tx('Sin cotizaciones por atender para esta selección.', 'No quotes to attend for this selection.') : tx('Sin cotizaciones en esta etapa.', 'No quotes in this stage.')}</div>}
      {total > PAGE && <div className="flex justify-between items-center text-xs text-slate-600"><span>{total} {tx('cotizaciones', 'quotes')} · {tx('Página', 'Page')} {page} / {last}</span>
        <div className="flex gap-2"><button type="button" aria-label={tx('Página anterior', 'Previous page')} disabled={page <= 1} onClick={() => setPage(n => n - 1)} className="p-2 rounded-lg border border-slate-200 bg-white disabled:opacity-40"><ChevronLeft size={16} /></button><button type="button" aria-label={tx('Página siguiente', 'Next page')} disabled={page >= last} onClick={() => setPage(n => n + 1)} className="p-2 rounded-lg border border-slate-200 bg-white disabled:opacity-40"><ChevronRight size={16} /></button></div></div>}
    </div>}

    {snd && sform && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onMouseDown={e => { if (e.target === e.currentTarget && !busy) setSnd(null); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="sf-cqs-title" data-testid="cqd-send-dialog" className="bg-white w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-xl shadow-2xl">
        <div className="bg-gradient-to-r from-[#2B4B9A] to-[#8C3AAA] px-5 py-3 flex items-center justify-between gap-3"><h2 id="sf-cqs-title" className="text-white font-black text-sm flex items-center gap-2"><Mail className="w-4 h-4" />{tx('Registrar envío al cliente', 'Record delivery to the client')}</h2>
          <span className="text-xs font-bold"><button type="button" aria-label={tx('Cerrar', 'Close')} onClick={() => !busy && setSnd(null)} className="text-white/90 hover:text-white p-1"><X className="w-4 h-4" /></button></span></div>
        <div className="p-5 space-y-3.5 text-xs text-slate-700">
          <p className="font-bold text-slate-900">{snd.folio} · Rev. {snd.revision} · {snd.client_name} · {money(snd.total_amount, snd.currency, en)}</p>
          <p className="p-2.5 rounded-lg bg-blue-50 border border-blue-100 text-blue-950">{tx('SupplyFlow no envía correos: envía tú el PDF oficial al cliente y registra aquí cuándo, cómo y a quién. El envío queda ligado al PDF oficial', 'SupplyFlow does not send e-mails: send the official PDF to the client yourself and record here when, how and to whom. The delivery is bound to the official PDF')}{/* Aviso técnico oculto (21 dic 2026, pedido del usuario: sin detalles técnicos en la interfaz). */}{/* <span className="font-mono">SHA-256 {String(snd.issued?.sha256 || '').slice(0, 16)}…</span> */} · <a href={issuedDocumentUrl(snd.id)} download className="font-bold underline">{tx('Descargar PDF oficial', 'Download official PDF')}</a></p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm font-medium">
            <label className="block"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Fecha del envío', 'Delivery date')} *</span><input type="date" aria-label={tx('Fecha del envío', 'Delivery date')} value={sform.sent_date} min={snd.issuedDate || undefined} max={today()} onChange={e => setS('sent_date', e.target.value)} className={sctl('sent_date')} />{serr('sent_date')}</label>
            <label className="block"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Hora', 'Time')}</span><input type="time" aria-label={tx('Hora del envío', 'Delivery time')} value={sform.sent_time} onChange={e => setS('sent_time', e.target.value)} className={sctl('sent_time')} />{serr('sent_time')}</label>
            <label className="block"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Medio', 'Channel')} *</span><select aria-label={tx('Medio de envío', 'Delivery channel')} value={sform.channel} onChange={e => setS('channel', e.target.value)} className={sctl('channel')}>{SEND_CHANNELS.map(([c, es, e]) => <option key={c} value={c}>{en ? e : es}</option>)}</select>{serr('channel')}</label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm font-medium">
            <label className="block"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Enviada a', 'Sent to')} *</span><input type="text" aria-label={tx('Enviada a', 'Sent to')} value={sform.recipient} maxLength={140} onChange={e => setS('recipient', e.target.value)} className={sctl('recipient')} />{serr('recipient')}</label>
            <label className="block"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Correo o teléfono', 'E-mail or phone')}</span><input type="text" aria-label={tx('Correo o teléfono del destinatario', 'Recipient e-mail or phone')} value={sform.recipient_contact} maxLength={260} onChange={e => setS('recipient_contact', e.target.value)} className={sctl('recipient_contact')} />{serr('recipient_contact')}</label>
          </div>
          <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Nota', 'Note')}</span><textarea aria-label={tx('Nota del envío', 'Delivery note')} rows={2} value={sform.note} maxLength={1100} onChange={e => setS('note', e.target.value)} className={sctl('note')} />{serr('note')}</label>
          <p className="text-[10.5px] text-slate-500">{tx(`Registra ${me?.name || 'la persona con la sesión iniciada'}. La cotización pasa a «Enviada al cliente» y queda en espera de su decisión.`, `Recorded by ${me?.name || 'the signed-in person'}. The quote becomes "Sent to the client" and awaits the client decision.`)}</p>
          {sres && <p role="alert" data-testid="cqd-send-result" data-kind={sres.kind} className={`flex items-start gap-2 p-3 rounded-lg border ${sres.kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><span>{sres.text}</span></p>}
          <div className="flex justify-end gap-2 text-xs font-bold pt-1">
            <button type="button" onClick={() => !busy && setSnd(null)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg border border-slate-200">{tx('Cancelar', 'Cancel')}</button>
            <button type="button" data-testid="cqd-send-record" onClick={recordSend} disabled={busy} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg flex items-center gap-1.5 disabled:opacity-60">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}{tx('Registrar envío', 'Record delivery')}</button>
          </div>
        </div>
      </div>
    </div>}

    {dec && form && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onMouseDown={e => { if (e.target === e.currentTarget && !busy) setDec(null); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="sf-cqd-title" data-testid="cqd-decision" className="bg-white w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-xl shadow-2xl">
        <div className="bg-gradient-to-r from-[#2B4B9A] to-[#8C3AAA] px-5 py-3 flex items-center justify-between gap-3"><h2 id="sf-cqd-title" className="text-white font-black text-sm">{tx('Registrar decisión del cliente', 'Record client decision')}</h2>
          <span className="text-xs font-bold"><button type="button" aria-label={tx('Cerrar', 'Close')} onClick={() => setDec(null)} className="text-white/90 hover:text-white p-1"><X className="w-4 h-4" /></button></span></div>
        <div className="p-5 space-y-3.5 text-xs text-slate-700">
          <p className="font-bold text-slate-900">{dec.folio} · Rev. {dec.revision} · {dec.client_name} · {money(dec.total_amount, dec.currency, en)}</p>
          {dec.sent && <p className="text-[11px] text-slate-500">{tx('Enviada', 'Sent')} {dec.sent.at} · {dec.sent.recipient}. {tx('La decisión queda ligada al PDF enviado.', 'The decision is bound to the sent PDF.')}{/* Aviso técnico oculto (21 dic 2026, pedido del usuario: sin detalles técnicos en la interfaz). */}{/* <span className="font-mono">SHA-256 {String(dec.sent.pdf_sha256 || '').slice(0, 16)}…</span> */}</p>}
          <div className="text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Decisión del cliente', 'Client decision')} *</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label={tx('Decisión del cliente', 'Client decision')}>{DECISIONS.map(([c, es, e]) => <label key={c} className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer text-xs font-bold ${form.decision === c ? 'border-purple-500 bg-purple-50 text-purple-900' : 'border-slate-200 bg-white'}`}><input type="radio" name="cqd-decision" value={c} checked={form.decision === c} onChange={() => setF('decision', c)} />{en ? e : es}</label>)}</div>{err('decision')}
            {form.decision && <p className="text-[11px] text-slate-500 mt-1.5">{decisionEffect(form.decision, en)}</p>}</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm font-medium">
            <label className="block"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Fecha', 'Date')} *</span><input type="date" aria-label={tx('Fecha de la decisión', 'Decision date')} value={form.date} min={dec.sent_date || undefined} max={today()} onChange={e => setF('date', e.target.value)} className={ctl('date')} />{err('date')}</label>
            <label className="block"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Hora', 'Time')}</span><input type="time" aria-label={tx('Hora de la decisión', 'Decision time')} value={form.time} onChange={e => setF('time', e.target.value)} className={ctl('time')} />{err('time')}</label>
            <label className="block"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Canal', 'Channel')} *</span><select aria-label={tx('Canal', 'Channel')} value={form.channel} onChange={e => setF('channel', e.target.value)} className={ctl('channel')}>{CHANNELS.map(([c, es, e]) => <option key={c} value={c}>{en ? e : es}</option>)}</select>{err('channel')}</label>
          </div>
          <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Quién decide por el cliente', 'Who decides for the client')} *</span><input type="text" aria-label={tx('Quién decide por el cliente', 'Who decides for the client')} value={form.actor} maxLength={140} onChange={e => setF('actor', e.target.value)} className={ctl('actor')} />{err('actor')}</label>
          <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Comentario / motivo', 'Comment / reason')}{['rejected', 'change_requested'].includes(form.decision) ? ' *' : ''}</span><textarea aria-label={tx('Comentario o motivo', 'Comment or reason')} rows={3} value={form.note} maxLength={1100} onChange={e => setF('note', e.target.value)} className={ctl('note')} />{err('note')}</label>
          <label className="block text-sm font-medium"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Evidencia (PDF, PNG o JPG, máx. 8 MB)', 'Evidence (PDF, PNG or JPG, max 8 MB)')}</span><input type="file" aria-label={tx('Evidencia de la decisión', 'Decision evidence')} accept="application/pdf,image/png,image/jpeg" onChange={e => setF('file', e.target.files?.[0] || null)} className="block w-full text-xs text-slate-600 file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700 file:font-bold hover:file:bg-slate-200" />{err('file')}<span className="block text-[10px] text-slate-400 mt-1">{tx('Opcional. Se guarda de forma privada en SupplyFlow y queda ligada a esta decisión (correo, oficio u orden del cliente).', 'Optional. It is stored privately in SupplyFlow and bound to this decision (client e-mail, letter or order).')}</span></label>
          {v?.warnings.map(w => <p key={w} className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">{w}</p>)}
          <p className="text-[10.5px] text-slate-500">{tx(`Registra ${me?.name || 'la persona con la sesión iniciada'}; quien decide es el cliente (se guarda como lo declaras). Una revisión solo admite una decisión.`, `Recorded by ${me?.name || 'the signed-in person'}; the client is who decides (stored as you declare it). A revision admits only one decision.`)}</p>
          {result && <p role="alert" data-testid="cqd-result" data-kind={result.kind} className={`flex items-start gap-2 p-3 rounded-lg border ${result.kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><span>{result.text}</span></p>}
          <div className="flex justify-end gap-2 text-xs font-bold pt-1">
            <button type="button" onClick={() => setDec(null)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg border border-slate-200">{tx('Cancelar', 'Cancel')}</button>
            <button type="button" data-testid="cqd-record" onClick={record} disabled={busy} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg flex items-center gap-1.5 disabled:opacity-60">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}{tx('Registrar decisión', 'Record decision')}</button>
          </div>
        </div>
      </div>
    </div>}
  </div>;
}

export default ClientDecisionCard;
