import React, { useRef, useState } from 'react';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import { customerQuoteStep } from './api';
import { STEPS, stepStatement, stepResult, validReason } from './cqApproval.mjs';

// Cotizaciones › control interno (30 nov 2026): confirmación de un paso (validar comprador, revisar, autorizar o devolver).
// La firma la hace la persona con la sesión iniciada; If-Match = versión de la fila; el reintento reutiliza la Idempotency-Key.
const newKey = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

export function InternalStepDialog({ row, step, me, en = false, hint = '', onClose, onDone }) {
  const tx = (es, e) => (en ? e : es);
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(null); const [tried, setTried] = useState(false);
  const pending = useRef(null);
  if (!row || !step) return null;
  const [es, e2] = STEPS[step];
  const isReturn = step === 'return';
  const go = async () => {
    setTried(true);
    if (busy || (isReturn && !validReason(reason))) return;
    const sig = JSON.stringify([row.id, row.row_version, step, isReturn ? reason.trim() : '']);
    if (!pending.current || pending.current.sig !== sig) pending.current = { sig, key: newKey() };
    setBusy(true); setMsg(null);
    let r;
    try { r = await customerQuoteStep({ id: row.id, version: row.row_version, step, reason: reason.trim(), key: pending.current.key }); } catch { r = { ok: false, status: 0, data: {} }; }
    setBusy(false);
    const res = stepResult(r.status, r.data, step, en);
    if (!res.retry) pending.current = null;
    if (r.ok || r.status === 412) { onDone?.(res, r.data); return; }
    setMsg(res);
  };
  return <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onClick={onClose}>
    <div role="dialog" aria-modal="true" aria-labelledby="sf-cq-step" data-testid="cq-step" data-step={step} className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden" onClick={ev => ev.stopPropagation()}>
      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
        <h3 id="sf-cq-step" className="text-sm font-black text-slate-900 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-emerald-600" />{tx(es, e2)} · {row.folio}</h3>
        <button type="button" onClick={onClose} aria-label={tx('Cerrar', 'Close')} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
      </div>
      <div className="p-5 space-y-3 text-xs text-slate-700">
        <p data-testid="cq-step-statement">{stepStatement(step, row, me?.name, en)}</p>
        {hint && <p data-testid="cq-step-hint" className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-950">{hint}</p>}
        {isReturn && <label className="block"><span className="block text-[11px] font-bold text-slate-700 mb-1">{tx('Motivo de la devolución *', 'Reason for returning *')}</span>
          <textarea aria-label={tx('Motivo de la devolución', 'Reason for returning')} value={reason} onChange={ev => setReason(ev.target.value)} rows={3} maxLength={1000}
            className={`w-full px-3 py-2 border rounded-xl outline-none focus:ring-2 focus:ring-purple-500 ${tried && !validReason(reason) ? 'border-rose-400' : 'border-slate-200'}`} />
          {tried && !validReason(reason) && <span role="alert" className="block text-[10px] text-rose-600 mt-1">{tx('Escribe el motivo (5 a 1000 caracteres).', 'Write the reason (5 to 1000 characters).')}</span>}</label>}
        {msg && <p role="alert" data-testid="cq-step-result" data-kind={msg.kind} className={`p-3 rounded-xl border ${msg.kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>{msg.text}</p>}
      </div>
      <div className="px-5 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2 text-xs font-bold">
        <button type="button" onClick={onClose} className="px-4 py-2 bg-white border border-slate-200 rounded-xl">{tx('Cancelar', 'Cancel')}</button>
        <button type="button" onClick={go} disabled={busy} className={`px-4 py-2 text-white rounded-xl flex items-center gap-1.5 disabled:opacity-60 ${isReturn ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}>
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{isReturn ? tx('Devolver', 'Return') : tx('Firmar', 'Sign')}</button>
      </div>
    </div>
  </div>;
}
