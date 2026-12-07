import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, AlertCircle, Download, Search, ShieldCheck, FileCheck2, Lock, X } from 'lucide-react';
import { listCustomerQuotes, getCustomerQuote, customerQuoteClient, issuedDocumentUrl } from './api';
import { docModel, quoteDocHtml, docFileName } from './quoteDocument.mjs';
import { deliveryStage, deliveryBlock, clientResult, blobToBase64, blobSha256, sniffType, utcToLocalText, FILE_MAX, SEND_CHANNELS } from './cqClient.mjs';
import { label } from './model.mjs';

// Tarjeta 7 · Formato de cotización para el cliente (documento externo que puede compartirse en el Portal del Cliente).
// Lee de MariaDB cualquier revisión registrada (GET /api/v1/quotes/customer-quotes/{id}); nunca muestra costos de
// proveedor ni margen. "Descargar PDF" genera una copia en el navegador (html2pdf.js) sin escribir nada en el servidor.
// «Emitir PDF oficial» (3 dic 2026): solo para la revisión vigente, creada en SupplyFlow y «Autorizada internamente»;
// el PDF se genera aquí, se guarda privado en SupplyFlow con su SHA-256 (POST …/issue, If-Match + Idempotency-Key) y la
// revisión queda bloqueada. Después se descarga ese mismo archivo (GET …/issued-document). SupplyFlow no envía correos.
const newKey = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
const PDF_OPTS = model => ({ margin: [6, 6, 6, 6], filename: docFileName(model), image: { type: 'jpeg', quality: 0.98 }, html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
  jsPDF: { unit: 'mm', format: 'letter', orientation: 'portrait' }, pagebreak: { mode: ['css', 'legacy'] } });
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
export const optionLabel = q => [q.folio, `Rev. ${q.revision ?? Math.max(0, (q.version_number || 1) - 1)}`, q.client_name, q.client_reference].filter(Boolean).join(' · ');

export function ClientFormatCard({ en = false, notify, selectedId = '', onSelect, refresh = 0, onChanged }) {
  const tx = (es, e) => (en ? e : es);
  const [input, setInput] = useState(''); const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [confirm, setConfirm] = useState(false); const [issuing, setIssuing] = useState(false); const [issueMsg, setIssueMsg] = useState(null);
  const pending = useRef(null); // { sig, key, data, sha }: el reintento repite el MISMO archivo con la MISMA clave
  useEffect(() => { const h = setTimeout(() => setQ(input.trim()), 300); return () => clearTimeout(h); }, [input]);
  const list = useLoad(s => listCustomerQuotes({ scope: 'all', page_size: 50, q }, s), [q, refresh, reload]);
  const det = useLoad(s => getCustomerQuote(selectedId, s), [selectedId, refresh, reload], !!selectedId);
  const items = list.data?.items || [];
  // The most recent quote is shown by default, as in the design.
  useEffect(() => { if (!selectedId && !q && items.length) onSelect?.(items[0].id); }, [items, selectedId, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const logoUrl = typeof window !== 'undefined' ? `${window.location.origin}/image_923273.svg` : '/image_923273.svg';
  const model = useMemo(() => (det.data ? docModel(det.data, en) : null), [det.data, en]);
  const doc = useMemo(() => (model ? quoteDocHtml(model, en, { logoUrl }) : null), [model, en, logoUrl]);
  const current = det.data?.item;

  const printFallback = () => {
    const w = window.open('', '_blank', 'width=900,height=1000');
    if (!w) { notify?.(tx('Descargar PDF', 'Download PDF'), tx('El navegador bloqueó la ventana; permite ventanas emergentes.', 'The browser blocked the window; allow pop-ups.'), 'warning'); return; }
    w.document.write(doc.html); w.document.close(); w.focus(); setTimeout(() => { w.print(); w.close(); }, 300);
  };
  // El worker de html2pdf es «thenable»: se devuelve dentro de un objeto para que `await` no lo resuelva antes de tiempo.
  const loadPdf = async () => {
    const { default: html2pdf } = await import('html2pdf.js');
    return { make: () => html2pdf().set(PDF_OPTS(model)).from(`<div style="background:#fff;color:#0f172a"><style>${doc.css}</style>${doc.body}</div>`, 'string') };
  };
  const download = async () => {
    if (!doc || busy) return;
    setBusy(true);
    try {
      await (await loadPdf()).make().save();
      notify?.(tx('PDF generado', 'PDF generated'), docFileName(model), 'success');
    } catch (err) {
      console.warn('SupplyFlow PDF:', err?.message || err);
      notify?.(tx('Descargar PDF', 'Download PDF'), tx('No se pudo generar el archivo en este navegador; se abrió la impresión para guardarlo como PDF.', 'The file could not be generated in this browser; printing was opened to save it as PDF.'), 'warning');
      printFallback();
    } finally { setBusy(false); }
  };

  const stage = current ? deliveryStage(current) : 'none';
  const issued = current?.issued || null; const sent = current?.sent || null;
  const lastDecision = (det.data?.decisions || []).slice(-1)[0] || null;
  useEffect(() => { setIssueMsg(null); setConfirm(false); }, [selectedId]);
  const issue = async () => {
    if (!doc || !current || issuing) return;
    setIssuing(true); setIssueMsg(null);
    try {
      const sig = JSON.stringify([current.id, current.version]);
      if (!pending.current || pending.current.sig !== sig) {
        const blob = await (await loadPdf()).make().outputPdf('blob');
        if (await sniffType(blob) !== 'application/pdf') throw new Error(tx('El navegador no generó un PDF válido.', 'The browser did not produce a valid PDF.'));
        if (blob.size > FILE_MAX) throw new Error(tx('El PDF generado excede 8 MB; no se puede emitir.', 'The generated PDF exceeds 8 MB; it cannot be issued.'));
        pending.current = { sig, key: newKey(), sha: await blobSha256(blob), data: { document: { name: docFileName(model), data: await blobToBase64(blob) } } };
      }
      let r;
      try { r = await customerQuoteClient({ id: current.id, action: 'issue', version: current.version, key: pending.current.key, data: pending.current.data }); } catch { r = { ok: false, status: 0, data: {} }; }
      const res = clientResult(r.status, r.data, 'issue', en);
      if (r.ok && r.data?.pdf_sha256 !== pending.current.sha) res.text += tx(' Atención: la huella registrada no coincide con la del archivo generado; descarga el PDF oficial y revísalo.', ' Warning: the recorded fingerprint does not match the generated file; download the official PDF and check it.');
      if (!res.retry) pending.current = null;
      setIssueMsg(res);
      notify?.(tx('Emitir PDF oficial', 'Issue official PDF'), res.text, res.kind === 'ok' ? 'success' : 'warning');
      if (r.ok || res.reload) { setConfirm(false); setReload(n => n + 1); onChanged?.(); }
    } catch (err) {
      setIssueMsg({ kind: 'error', text: `${tx('No se pudo generar el PDF oficial', 'The official PDF could not be generated')}: ${err?.message || err}` });
    } finally { setIssuing(false); }
  };
  const issueBlock = current ? deliveryBlock(current, 'issue', en) : null;
  const chan = c => { const x = SEND_CHANNELS.find(y => y[0] === c); return x ? x[en ? 2 : 1] : c || '—'; };

  return <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-2xs space-y-5" data-testid="format-card">
    <div className="p-5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Formato de cotización para el cliente', 'Client quotation format')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Documento comercial que sí puede compartirse en el Portal del Cliente. No contiene costos de proveedor ni margen.', 'Commercial document that can be shared in the Client Portal. It contains no supplier costs or margin.')}</p></div>
      <span className="text-sm font-medium shrink-0 flex flex-wrap gap-2">
        {issued ? <a data-testid="format-official" href={issuedDocumentUrl(current.id)} download className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-md flex items-center gap-2"><FileCheck2 className="w-4 h-4" />{tx('Descargar PDF oficial', 'Download official PDF')}</a>
          : <button type="button" onClick={download} disabled={!doc || busy} className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-md flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}{tx('Descargar PDF', 'Download PDF')}</button>}
        {stage === 'authorized' && <button type="button" data-testid="format-issue" onClick={() => { setIssueMsg(null); setConfirm(true); }} disabled={!doc} className="px-5 py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl shadow-md flex items-center gap-2 disabled:opacity-50"><ShieldCheck className="w-4 h-4" />{tx('Emitir PDF oficial', 'Issue official PDF')}</button>}
      </span>
    </div>
    <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
      <div className="text-sm font-medium"><select aria-label={tx('Cotización al cliente', 'Client quote')} value={selectedId} onChange={e => onSelect?.(e.target.value)} className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs">
        <option value="">{tx('Seleccionar cotización…', 'Select quote…')}</option>
        {selectedId && current && !items.some(x => x.id === selectedId) && <option value={selectedId}>{optionLabel({ ...current, client_name: current.client_name, client_reference: current.client_reference })}</option>}
        {items.map(x => <option key={x.id} value={x.id}>{optionLabel(x)}</option>)}
      </select></div>
      <div className="relative text-xs font-medium"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input type="search" aria-label={tx('Buscar cotización', 'Search quote')} value={input} onChange={e => setInput(e.target.value)} maxLength={120} placeholder={tx('Buscar folio, serie, requisición o cliente…', 'Search folio, series, requisition or client…')} className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500" /></div>
      <p className="text-[10.5px] text-slate-400">{tx(`${list.data?.total ?? '…'} revisión(es) registradas${(list.data?.total || 0) > items.length ? `; se muestran ${items.length}, usa la búsqueda` : ''}.`, `${list.data?.total ?? '…'} recorded revision(s)${(list.data?.total || 0) > items.length ? `; showing ${items.length}, use search` : ''}.`)}</p>
    </div>
    {(list.status === 'loading' || det.status === 'loading') && <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />{tx('Consultando MariaDB…', 'Loading from MariaDB…')}</p>}
    {(list.error || det.error) && <p role="alert" className="text-xs text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" />{(list.error || det.error).message}</p>}
    {list.status === 'ready' && !items.length && !selectedId && <div className="p-10 border border-dashed border-slate-200 rounded-2xl text-center text-xs text-slate-500">{q ? tx('Ninguna cotización coincide con la búsqueda.', 'No quote matches the search.') : tx('No hay cotizaciones al cliente registradas.', 'No client quotes recorded.')}</div>}
    {current && det.status !== 'loading' && <div data-testid="format-delivery" data-stage={stage} className={`p-4 rounded-2xl border text-xs space-y-1.5 ${issued ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950' : stage === 'authorized' ? 'border-purple-200 bg-purple-50/60 text-purple-950' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
      <h4 className="text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5">{issued ? <FileCheck2 className="w-4 h-4" /> : <Lock className="w-4 h-4" />}{tx('Entrega al cliente', 'Client delivery')}</h4>
      {issued ? <>
        <p>{tx('PDF oficial emitido el', 'Official PDF issued on')} <strong>{utcToLocalText(issued.at, en)}</strong> · {(Number(issued.size || 0) / 1024).toFixed(0)} KB · {tx('es el archivo que se entrega al cliente; la revisión ya no se edita (cambios con EDITAR → nueva revisión).', 'this is the file delivered to the client; the revision is no longer edited (changes with EDIT → new revision).')}</p>
        <p className="font-mono text-[10px] break-all text-emerald-900/80">SHA-256 {issued.sha256}</p>
        {sent ? <p data-testid="format-sent">{tx('Enviada', 'Sent')} {sent.at} · {chan(sent.channel)} · {sent.recipient}{sent.recipient_contact ? ` (${sent.recipient_contact})` : ''} · {tx('registró', 'recorded by')} {sent.recorded_by || '—'}</p>
          : <p>{tx('Siguiente paso: registra el envío en la tarjeta 9 «Decisión del cliente» (ENVIAR AL CLIENTE). SupplyFlow no envía correos.', 'Next step: record the delivery in card 9 "Client decision" (SEND TO CLIENT). SupplyFlow does not send e-mails.')}</p>}
        {lastDecision && <p>{tx('Decisión del cliente', 'Client decision')}: <strong>{label(lastDecision.decision_code, en)}</strong> · {String(lastDecision.decision_at || '').slice(0, 16)}</p>}
      </> : stage === 'authorized'
        ? <p>{tx('Autorizada internamente. Revisa el formato y pulsa «Emitir PDF oficial»: se guardará este PDF con su huella SHA-256 y será el único archivo que se registre como enviado al cliente.', 'Internally authorized. Review the format and press "Issue official PDF": this PDF is stored with its SHA-256 fingerprint and will be the only file recorded as sent to the client.')}</p>
        : <p>{issueBlock || tx('Sin PDF oficial emitido.', 'No official PDF issued.')}{stage !== 'imported' ? '' : ` ${tx('«Descargar PDF» genera una copia de consulta.', '"Download PDF" produces a reference copy.')}`}</p>}
      {issueMsg && !confirm && <p role="alert" data-testid="format-issue-result" data-kind={issueMsg.kind} className={`p-2.5 rounded-lg border ${issueMsg.kind === 'ok' ? 'bg-white border-emerald-200 text-emerald-900' : issueMsg.kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>{issueMsg.text}</p>}
    </div>}
    {confirm && current && <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4" onClick={() => !issuing && setConfirm(false)}>
      <div role="dialog" aria-modal="true" aria-labelledby="sf-cq-issue" data-testid="format-issue-dialog" className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden" onClick={ev => ev.stopPropagation()}>
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3"><h3 id="sf-cq-issue" className="text-sm font-black text-slate-900 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-purple-600" />{tx('Emitir PDF oficial', 'Issue official PDF')} · {current.folio}</h3>
          <button type="button" onClick={() => setConfirm(false)} disabled={issuing} aria-label={tx('Cerrar', 'Close')} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button></div>
        <div className="p-5 space-y-2.5 text-xs text-slate-700">
          <p>{tx(`Se generará el PDF de ${current.folio} Rev. ${current.revision ?? Math.max(0, (current.version_number || 1) - 1)} tal como se ve en la vista previa y se guardará en SupplyFlow con su huella SHA-256.`, `The PDF of ${current.folio} Rev. ${current.revision ?? Math.max(0, (current.version_number || 1) - 1)} will be generated exactly as previewed and stored in SupplyFlow with its SHA-256 fingerprint.`)}</p>
          <ul className="list-disc pl-5 space-y-1 text-slate-600">
            <li>{tx('La revisión queda bloqueada: cualquier cambio posterior se hace con EDITAR (nueva revisión).', 'The revision is locked: any later change is made with EDIT (new revision).')}</li>
            <li>{tx('El servidor comprueba que los datos siguen siendo los autorizados internamente.', 'The server checks that the data is still what was internally authorized.')}</li>
            <li>{tx('SupplyFlow no envía el correo: después registra el envío en la tarjeta 9.', 'SupplyFlow does not send the e-mail: then record the delivery in card 9.')}</li>
          </ul>
          {issueMsg && <p role="alert" data-testid="format-issue-result" data-kind={issueMsg.kind} className={`p-2.5 rounded-lg border ${issueMsg.kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>{issueMsg.text}</p>}
        </div>
        <div className="px-5 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2 text-xs font-bold">
          <button type="button" onClick={() => setConfirm(false)} disabled={issuing} className="px-4 py-2 bg-white border border-slate-200 rounded-xl">{tx('Cancelar', 'Cancel')}</button>
          <button type="button" data-testid="format-issue-confirm" onClick={issue} disabled={issuing} className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl flex items-center gap-1.5 disabled:opacity-60">{issuing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{issuing ? tx('Generando y guardando…', 'Generating and storing…') : tx('Emitir PDF oficial', 'Issue official PDF')}</button>
        </div>
      </div>
    </div>}
    {doc && <div className="rounded-2xl border border-slate-200 bg-slate-100/60 p-2 sm:p-4"><iframe data-testid="format-doc" title={tx('Formato para el cliente', 'Client format')} srcDoc={doc.html} sandbox="" className="w-full h-[1180px] rounded-xl border border-slate-200 bg-white shadow-sm" /></div>}
  </div>;
}

export default ClientFormatCard;
