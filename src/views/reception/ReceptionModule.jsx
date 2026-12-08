import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Search, RefreshCw, Loader2, AlertCircle, ChevronLeft, ChevronRight, X, CheckCircle2, Info, Eye } from 'lucide-react';
import { receptionMatrix, receptionOrders, receptionOrder, receiptDetail, deliveryDetail, receptionClosure, receptionFile, createReceipt, receptionWriteStatus, resetReceptionWriteStatus } from './api';
import { label, tone, reasonLabel, pct, qty, shortHash, bytes, closureCards } from './model.mjs';
import { clientsChip, matrixRow, deleteBlock, deleteError, deleteLockedText, deliveryPreset } from './receptionMatrix.mjs';
import { formatModel, deliveryFormatHtml, buildDeliveryPdf, deliveryPdfName } from './deliveryFormat.mjs';
import { loadPoLogo } from '../purchaseOrders/poPdf.mjs';
import { RECEPTION_TYPES, QUALITY, DOCUMENTATION, PHOTO_MAX, emptyReception, withType, orderOptions, validateReception, receiptPayload, receiptSavedText, receptionLines, lineValues, decimalText } from './receptionForm.mjs';
import { compressPhotos, openPhoto, openImage } from './photos.js';
import { receptionNotice, receptionSaveError, newKey } from './writeStatus.mjs';
import { DeliveryFormat } from './DeliveryFormat.jsx';
import { useLoad } from './useLoad.js';

// Recepción y Entrega · diseño Grupo Gerez (4 tarjetas) conectado a MariaDB en modo consulta.
// GET /api/v1/reception/* (Master Admin). Registrar recepciones, entregas, firmas o fotografías sigue bloqueado.
const DASH = '—';
const show = v => (v === null || v === undefined || String(v).trim() === '' ? DASH : String(v));
const ymd = v => (v ? String(v).slice(0, 10) : DASH);

export function ReceptionModule({ lang = 'es', isEnglish, onNotify }) {
  const en = Boolean(isEnglish || lang === 'en');
  const tx = (es, e) => (en ? e : es);
  const notify = (t, m, k = 'info') => { if (typeof onNotify === 'function') onNotify(t, m, k); };
  const tabs = [
    [1, '📦', tx('Registro de recepción', 'Reception Registration'), tx('Documenta cantidades recibidas, calidad, documentos y fotografías.', 'Document received quantities, quality, documents and photos.')],
    [2, '🚚', tx('Entrega al cliente', 'Client Delivery'), tx('Registra fecha, responsables, aceptación, evidencia y fotografías.', 'Log date, managers, acceptance, evidence and photos.')],
    [3, '📋', tx('Matriz de recepción y entrega', 'Reception & Delivery Matrix'), tx('Consulta ambas etapas del proceso.', 'Review both process stages.')],
    [4, '🚦', tx('Semáforo de cierre', 'Closing Traffic Light'), tx('Identifica OC pendientes, entregas faltantes, desviaciones y cierres.', 'Identify pending POs, missing deliveries, deviations and closures.')],
  ];
  const [tab, setTab] = useState(3);
  const [rev, setRev] = useState(0);
  const [input, setInput] = useState(''); const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [client, setClient] = useState(null); // null = matrix closed (design: opens on a client card)
  const [kind, setKind] = useState('all');
  const [poId, setPoId] = useState(''); const [recId, setRecId] = useState('');
  const [format, setFormat] = useState('');
  const [closureKey, setClosureKey] = useState('po_without_receipt');
  const [preset, setPreset] = useState(null); const [delDlg, setDelDlg] = useState(null); const [actMsg, setActMsg] = useState(null); const [pdfBusy, setPdfBusy] = useState('');
  // Guardado (cuenta receptionwrite): aviso cuando no está habilitado en este equipo.
  const [ws, setWs] = useState(null);
  useEffect(() => { let on = true; receptionWriteStatus().then(x => { if (on) setWs(x); }); return () => { on = false; }; }, [rev]);
  const notice = receptionNotice(ws, en);
  // Visor de imágenes privadas guardadas (fotografías y firmas): { title, image } | { title, loading } | { title, error }.
  const [viewer, setViewer] = useState(null);
  const viewSaved = async (kind, entityId, fileId, title) => {
    setViewer({ title, loading: true });
    try { const r = await receptionFile(kind, entityId, fileId); setViewer({ title: r.name || title, image: r.image }); }
    catch (e) { setViewer({ title, error: e.message || tx('No se pudo abrir la imagen.', 'The image could not be opened.') }); }
  };
  useEffect(() => { const t = setTimeout(() => { const n = input.trim(); if (n !== q) { setQ(n); setPage(1); } }, 300); return () => clearTimeout(t); }, [input]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = id => { setTab(id); setPage(1); setInput(''); setQ(''); setKind('all'); setPreset(null); setActMsg(null); };

  const matrix = useLoad(s => receptionMatrix({ page, q, kind, client: client || 'all' }, s), [page, q, kind, client, rev], tab === 3);
  const [oInput, setOInput] = useState(''); const [oq, setOq] = useState('');
  useEffect(() => { const t = setTimeout(() => setOq(oInput.trim()), 300); return () => clearTimeout(t); }, [oInput]);
  const orders = useLoad(s => receptionOrders({ status: 'all', q: oq }, s), [rev, oq], tab === 1);
  const order = useLoad(s => receptionOrder(poId, s), [poId, rev], tab === 1 && !!poId);
  const receipt = useLoad(s => receiptDetail(recId, s), [recId, rev], tab === 1 && !!recId);
  const fmt = useLoad(s => deliveryDetail(format, s), [format, rev], !!format);
  const closure = useLoad(s => receptionClosure(s), [rev], tab === 4);

  const Err = ({ s }) => (s?.error ? <p role="alert" className="text-xs text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" />{s.error.message}</p> : null);
  const Wait = ({ s }) => (s?.status === 'loading' ? <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />{tx('Consultando MariaDB…', 'Loading from MariaDB…')}</p> : null);
  const pill = (code, txt) => <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold border whitespace-nowrap ${tone(code)}`}>{txt || label(code, en)}</span>;
  const TONES = { green: 'bg-emerald-50 text-emerald-700 border-emerald-200', amber: 'bg-amber-50 text-amber-700 border-amber-200', red: 'bg-rose-50 text-rose-700 border-rose-200', blue: 'bg-blue-50 text-blue-700 border-blue-200', purple: 'bg-purple-50 text-purple-700 border-purple-200', gray: 'bg-slate-100 text-slate-600 border-slate-200' };
  const chip = c => <span className={`inline-block px-2.5 py-1 rounded-full text-[9.5px] font-black border whitespace-nowrap ${TONES[c.tone] || TONES.gray}`}>{c.text}</span>;
  const box = 'bg-white rounded-2xl shadow-sm border border-slate-200/80 p-6 text-left space-y-5';
  const head = (title, sub, right) => <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2"><div><h3 className="text-base font-bold text-slate-900">{title}</h3><p className="text-xs text-slate-400">{sub}</p></div>{right}</div>;
  const field = (k, v) => <div key={k} className="p-3 rounded-xl border border-slate-200 bg-slate-50/40"><div className="text-[10px] font-bold text-slate-400 uppercase">{k}</div><div className="text-xs font-semibold text-slate-800 break-words">{v}</div></div>;
  const table = (headers, rows, empty, min = 'min-w-[900px]') => <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white"><table className={`w-full text-left border-collapse text-[10px] ${min}`}><thead><tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider">{headers.map(h => <th key={h} className="p-2.5 whitespace-nowrap">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-200">{rows}{!rows.length && <tr><td colSpan={headers.length} className="p-8 text-center text-slate-400">{empty}</td></tr>}</tbody></table></div>;
  const searchBox = ph => <div className="relative flex-1 min-w-[240px]"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input type="search" aria-label={tx('Buscar', 'Search')} value={input} onChange={e => setInput(e.target.value)} maxLength={120} placeholder={ph} className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500" /></div>;
  const pager = st => { const last = Math.max(1, Math.ceil((st.data?.total || 0) / (st.data?.page_size || 25))); return <div className="flex justify-between items-center text-xs text-slate-600"><span>{st.data?.total ?? 0} {tx('registros', 'records')} · {tx('Página', 'Page')} {page} / {last}</span><div className="flex gap-2"><button type="button" aria-label={tx('Página anterior', 'Previous page')} disabled={page <= 1} onClick={() => setPage(n => n - 1)} className="p-2 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft size={16} /></button><button type="button" aria-label={tx('Página siguiente', 'Next page')} disabled={page >= last} onClick={() => setPage(n => n + 1)} className="p-2 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight size={16} /></button></div></div>; };
  const viewBtn = (onClick, name) => <button type="button" onClick={onClick} aria-label={`${tx('Ver', 'View')} ${name}`} className="px-2 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-800 font-black text-[10px] flex items-center gap-1"><Eye className="w-3 h-3" />{tx('Ver', 'View')}</button>;
  const evidence = (d, kind) => <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
    <div className="p-3 rounded-xl border border-slate-200 space-y-1"><div className="text-[10px] font-bold text-slate-400 uppercase">{tx('Fotografías y documentos', 'Photos and documents')}</div>{d.files.map((f, i) => <div key={i} data-testid="evidence-file" className="text-[11px] flex flex-wrap items-center justify-between gap-2"><span className="font-semibold break-all">{f.name || DASH}</span><span className="flex items-center gap-2 text-slate-500">{label(f.role, en)} · {bytes(f.size_bytes)} · {f.scan_status}{f.viewable && f.id && viewBtn(() => viewSaved(kind, d.item.id, f.id, f.name || d.item.folio), f.name || '')}</span></div>)}{!d.files.length && <p className="text-[11px] text-slate-400">{tx('Sin archivos vinculados.', 'No linked files.')}</p>}<p className="text-[10px] text-slate-400">{tx('Las imágenes registradas en SupplyFlow se abren desde el almacenamiento privado; los archivos históricos importados no se descargan desde esta vista.', 'Images recorded in SupplyFlow open from private storage; imported historical files are not downloadable from this view.')}</p></div>
    <div className="p-3 rounded-xl border border-slate-200 space-y-1"><div className="text-[10px] font-bold text-slate-400 uppercase">{tx('Firmas / integridad', 'Signatures / integrity')}</div>{d.signatures.map((s, i) => <div key={i} className="text-[11px]"><div className="flex flex-wrap justify-between gap-2"><span className="font-semibold">🔒 {show(s.signer)} · {label(s.role, en)}</span><span className="flex items-center gap-2">{s.file_id && viewBtn(() => viewSaved(kind, d.item.id, s.file_id, `${tx('Firma', 'Signature')} · ${show(s.signer)}`), show(s.signer))}{pill(s.integrity, label(s.integrity, en))}</span></div><div className="text-[10px] text-slate-500">{s.method} · {String(s.signed_at || '').slice(0, 16)}{s.document_sha256 && <span className="font-mono"> · {shortHash(s.document_sha256)}</span>}</div></div>)}{!d.signatures.length && <p className="text-[11px] text-slate-400">{tx('Sin firmas registradas.', 'No signatures recorded.')}</p>}</div>
  </div>;
  const receiptView = d => <div data-testid="receipt-detail" className="space-y-3 border-t border-slate-100 pt-4">
    <div className="flex flex-wrap items-center gap-2"><h4 className="text-sm font-black text-slate-900">{d.item.folio}</h4>{pill(d.item.status)}{pill(d.item.capture_grain)}</div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">{[
      [tx('Orden de compra', 'Purchase order'), `${d.item.po_folio}${d.item.po_version > 1 ? ` · Rev. ${d.item.po_version - 1}` : ''} · ${d.item.supplier_name}`],
      [tx('Fecha de recepción', 'Receipt date'), ymd(d.item.date)], [tx('Tipo de recepción', 'Receipt type'), d.item.legacy_type || (d.item.received_percent >= 100 ? tx('Total', 'Total') : tx('Parcial', 'Partial'))],
      [tx('Cantidad / recibido', 'Quantity / received'), pct(d.item.received_percent)], [tx('Inspección de calidad', 'Quality inspection'), show(d.item.quality_result)],
      [tx('Documentación recibida', 'Documentation received'), show(d.item.documentation_result)], [tx('Aceptación del cliente', 'Client acceptance'), d.item.acceptance ? `${label(d.item.acceptance, en)} (${d.item.acceptance_source === 'delivery' ? tx('entrega', 'delivery') : tx('histórico', 'historical')})` : tx('Sin entrega registrada', 'No delivery recorded')],
      [tx('Observaciones', 'Notes'), show(d.item.notes)]].map(([k, v]) => field(k, v))}</div>
    {d.item.pending_reasons.length > 0 && <div className="flex flex-wrap gap-1.5">{d.item.pending_reasons.map(r => <span key={r}>{pill('pending', reasonLabel(r, en))}</span>)}</div>}
    {d.items.length > 0 && table(['#', tx('Descripción', 'Description'), tx('Ordenado', 'Ordered'), tx('Recibido', 'Received'), tx('Aceptado', 'Accepted'), tx('Rechazado', 'Rejected'), tx('Nota de calidad', 'Quality note')], d.items.map(i => <tr key={i.line_number}><td className="p-2.5">{i.line_number}</td><td className="p-2.5 font-semibold">{i.description}</td><td className="p-2.5">{qty(i.ordered)} {i.unit_label}</td><td className="p-2.5">{qty(i.received)}</td><td className="p-2.5">{qty(i.accepted)}</td><td className={`p-2.5 ${i.rejected > 0 ? 'text-rose-600 font-bold' : ''}`}>{qty(i.rejected)}</td><td className="p-2.5">{show(i.quality_note)}</td></tr>), '', 'min-w-[640px]')}
    {d.item.capture_grain === 'legacy_header_only' && <p className="text-[11px] text-slate-400">{tx('Recepción histórica importada a nivel encabezado: no tiene partidas capturadas.', 'Historical receipt imported at header level: no captured line items.')}</p>}
    {evidence(d, 'receipts')}
  </div>;
  // ---------- Tarjeta 1: registro de recepción por partida (POST /api/v1/reception/receipts, cuenta receptionwrite) ----------
  const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  const [rf, setRf] = useState(() => emptyReception(today));
  const [rTried, setRTried] = useState(false); const [rMsg, setRMsg] = useState(null); const [photoMsg, setPhotoMsg] = useState('');
  const [rBusy, setRBusy] = useState(false); const [rDone, setRDone] = useState(null); const [rSrv, setRSrv] = useState(null);
  const rKey = useRef(null); // Idempotency-Key de la operación en curso: se conserva para reintentar sin duplicar.
  const photoRef = useRef(null);
  const orderData = order.status === 'ready' ? order.data : null;
  const rv = useMemo(() => validateReception({ ...rf, po: poId }, { order: orderData, today }, en), [rf, poId, orderData, today, en]);
  const rLines = useMemo(() => receptionLines(orderData), [orderData]);
  const rVals = useMemo(() => lineValues(rf, orderData), [rf, orderData]);
  const rErr = k => (rTried && rv.errors[k]) || (rSrv?.field === k && !rSrv.line ? rSrv.text : '');
  const lineErr = n => (rTried && rv.lineErrors[n]) || (rSrv?.line && Number(rSrv.line) === Number(n) ? rSrv.text : '');
  const edited = () => { setRMsg(null); setRSrv(null); rKey.current = null; };
  const setR = (k, v) => { setRf(f => ({ ...f, [k]: v })); edited(); };
  const setLine = (n, k, v) => { setRf(f => ({ ...f, lines: { ...f.lines, [n]: { ...(f.lines[n] || {}), [k]: v } } })); edited(); };
  const resetReception = keepPo => { setRf(emptyReception(today)); setRTried(false); setRMsg(null); setRSrv(null); setRDone(null); rKey.current = null; setPhotoMsg(''); if (photoRef.current) photoRef.current.value = ''; if (!keepPo) { setPoId(''); setRecId(''); } };
  const addPhotos = async files => {
    const { photos, errors } = await compressPhotos(files, rf.photos.length, en);
    setRf(f => ({ ...f, photos: [...f.photos, ...photos].slice(0, PHOTO_MAX) })); edited(); setPhotoMsg(errors.join(' '));
    if (photoRef.current) photoRef.current.value = '';
  };
  const viewPhoto = openPhoto;
  const saveReception = async () => {
    if (rBusy || rDone) return;
    setRTried(true); setRSrv(null);
    if (!rv.ok) { setRMsg({ kind: 'error', text: rv.first }); return; }
    if (!rKey.current) rKey.current = newKey();
    setRBusy(true); setRMsg(null);
    let res;
    try { res = await createReceipt({ data: receiptPayload({ ...rf, po: poId }, orderData), key: rKey.current }); } catch { res = { ok: false, status: 0, data: {} }; }
    setRBusy(false);
    if (res.ok) {
      rKey.current = null;
      const text = receiptSavedText(res.data, en);
      setRDone(res.data); setRf(f => ({ ...emptyReception(today), type: f.type })); setRTried(false); setPhotoMsg(''); if (photoRef.current) photoRef.current.value = '';
      setRMsg({ kind: 'success', text }); setRecId(res.data.id); setRev(n => n + 1);
      notify(tx('Recepción guardada', 'Receipt saved'), text, 'success');
      return;
    }
    const e = receptionSaveError(res.status, res.data, en, 'reception');
    if (!e.retry) rKey.current = null;
    setRMsg({ kind: e.kind, text: e.text }); if (e.field) setRSrv({ field: e.field, line: e.line, text: e.text });
    if (e.refresh) setRev(n => n + 1);
    notify(tx('Recepción no guardada', 'Receipt not saved'), e.text, e.kind === 'warn' ? 'warning' : 'error');
  };
  // PDF del formato de entrega (jsPDF en el navegador, identidad Grupo Gerez). No escribe nada en el servidor.
  // Imágenes de las firmas registradas en SupplyFlow (las importadas no tienen imagen): { [file_id]: data URL PNG }.
  const signatureImages = async d => {
    const list = (d?.signatures || []).filter(x => x.file_id);
    const got = await Promise.all(list.map(x => receptionFile('deliveries', d.item.id, x.file_id).then(r => [x.file_id, r.image]).catch(() => null)));
    return Object.fromEntries(got.filter(Boolean));
  };
  const [fmtImages, setFmtImages] = useState({});
  useEffect(() => {
    let on = true; setFmtImages({});
    if (fmt.data && (fmt.data.signatures || []).some(x => x.file_id)) signatureImages(fmt.data).then(m => { if (on) setFmtImages(m); });
    return () => { on = false; };
  }, [fmt.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const pdfOf = async (id, detail = null, images = null) => {
    setPdfBusy(id); setActMsg(null);
    try {
      const [{ jsPDF }, d, logo] = await Promise.all([import('jspdf'), detail ? Promise.resolve(detail) : deliveryDetail(id), loadPoLogo()]);
      buildDeliveryPdf(jsPDF, d, en, logo, images || await signatureImages(d)).save(deliveryPdfName(d));
    } catch (e) { setActMsg({ kind: 'error', text: e.message || tx('No se pudo generar el PDF.', 'The PDF could not be generated.') }); }
    finally { setPdfBusy(''); }
  };
  const cards = matrix.data?.summary?.clients || [];
  const allCard = { id: 'all', name: tx('Todos los clientes', 'All customers'), receipts: cards.reduce((n, c) => n + c.receipts, 0), deliveries: cards.reduce((n, c) => n + c.deliveries, 0) };
  const initials = n => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

  return <div className="space-y-6 text-left">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-black text-slate-900">{tx('Recepción y Entrega', 'Reception and Delivery')}</h2><p className="text-xs text-slate-500">{tx('Control de entradas, salidas y confirmación de entregas de mercancía con datos de MariaDB.', 'Control of inputs, outputs and delivery confirmation from MariaDB.')}</p></div>
      <div className="flex items-center gap-2"><span className="px-3 py-1 bg-emerald-50 text-emerald-700 font-bold text-[10px] rounded-full border border-emerald-200">{tx('Fuente: MariaDB', 'Source: MariaDB')}</span><button type="button" onClick={() => { resetReceptionWriteStatus(); setRev(n => n + 1); }} className="px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold text-xs rounded-xl shadow-xs flex items-center gap-2"><RefreshCw className="w-3.5 h-3.5" />{tx('Actualizar', 'Refresh')}</button></div>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
      {tabs.map(([id, icon, title, desc]) => { const on = tab === id; return <button key={id} type="button" aria-pressed={on} onClick={() => go(id)} className={`p-4 rounded-2xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between ${on ? 'bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 text-white border-transparent shadow-md' : 'bg-white border-slate-200/80 hover:border-slate-300 text-slate-800 shadow-2xs'}`}>
        <div><div className={`w-9 h-9 rounded-xl flex items-center justify-center text-lg mb-3 ${on ? 'bg-white/20 text-white' : 'bg-blue-50/80 text-blue-600 border border-blue-100'}`}>{icon}</div><h3 className={`text-xs font-bold ${on ? 'text-white' : 'text-slate-900'}`}>{title}</h3><p className={`text-[10px] mt-1 leading-relaxed ${on ? 'text-purple-100' : 'text-slate-400'}`}>{desc}</p></div>
      </button>; })}
    </div>
    {notice ? <div data-testid="reception-write-notice" role="status" className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 flex items-start gap-2 text-[11px] text-amber-900"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><div className="space-y-0.5"><strong className="block">{notice.title}</strong><span className="block">{notice.text}</span>{notice.action && <span className="block font-semibold">{notice.action}</span>}</div></div>
      : <div data-testid="reception-write-info" className="rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-3 flex items-start gap-2 text-[11px] text-slate-700"><Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" /><span>{tx('Las recepciones por partida y los formatos de entrega firmados se guardan en MariaDB con sus fotografías y firmas (Master Admin). La OC no cambia; editar, cancelar o eliminar registros guardados sigue bloqueado.', 'Per-line receipts and signed delivery formats are saved to MariaDB with their photos and signatures (Master Admin). The PO does not change; editing, cancelling or deleting saved records remains blocked.')}</span></div>}

    {tab === 1 && <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 p-5 sm:p-6 text-left space-y-5" data-testid="reception-form">
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="min-w-0 flex-1"><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Registro de recepción', 'Reception registration')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Documenta la recepción física del suministro, cantidad, calidad, documentos y evidencia fotográfica.', 'Document the physical receipt of the supply, quantity, quality, documents and photo evidence.')}</p></div>
        <span className="text-[10.5px] font-black text-emerald-800 bg-emerald-100/80 border border-emerald-200 rounded-full px-3 py-1 shrink-0">{tx('Paso 6 · Recepción', 'Step 6 · Receipt')}</span>
      </div>
      {rDone ? <div data-testid="reception-locked" className="flex items-center gap-3 p-4 rounded-2xl border border-slate-200 bg-slate-50 text-xs font-black text-slate-700"><Lock className="w-5 h-5 shrink-0 text-slate-500" />{tx(`Recepción ${rDone.folio} guardada. El formulario quedó limpio y bloqueado: presiona «Nueva recepción» o «Limpiar» para capturar otra.`, `Receipt ${rDone.folio} saved. The form was cleared and locked: press "New receipt" or "Clear" to capture another one.`)}</div>
        : <div className="flex items-center gap-3 p-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 text-xs font-black text-emerald-900"><span className="w-5 h-5 rounded-full bg-gradient-to-br from-emerald-300 to-emerald-600 shadow-inner shrink-0" />{tx('Modo nueva captura activo. Completa la información y presiona Guardar. Al terminar, el formulario se limpiará y bloqueará.', 'New capture mode active. Fill in the information and press Save. When finished, the form will be cleared and locked.')}</div>}
      <Wait s={orders} /><Err s={orders} />
      <fieldset disabled={rBusy || !!rDone} className="space-y-5 min-w-0 disabled:opacity-70">
      {(() => { const lbl = (t, req, k, child, cls = '') => <label className={`block ${cls}`}><span className="block text-[11px] font-black text-slate-900 mb-1.5">{t}{req ? ' *' : ''}</span>{child}{rErr(k) && <span role="alert" className="block text-[10.5px] text-rose-600 font-semibold mt-1">{rErr(k)}</span>}</label>;
        const ctl = k => `w-full px-3.5 py-3 bg-white border rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 ${rErr(k) ? 'border-rose-400' : 'border-slate-300'}`;
        return <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {lbl(tx('Orden de compra', 'Purchase order'), true, 'po', <div className="space-y-1.5">
            <div className="relative"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input type="search" aria-label={tx('Buscar orden de compra', 'Search purchase order')} value={oInput} maxLength={120} onChange={e => setOInput(e.target.value)} placeholder={tx('Buscar OC por folio, proveedor, requisición o cliente…', 'Search PO by folio, supplier, requisition or client…')} className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500" /></div>
            <select aria-label={tx('Orden de compra', 'Purchase order')} value={poId ? (order.data?.item?.id ?? poId) : ''} onChange={e => { setPoId(e.target.value); setRecId(''); setRf(f => ({ ...f, lines: {} })); edited(); }} className={ctl('po')}><option value="">{tx('Seleccionar...', 'Select...')}</option>{poId && order.data && !(orders.data?.items || []).some(o => o.id === order.data.item.id) && <option value={order.data.item.id}>{order.data.item.folio}{order.data.item.version_number > 1 ? ` Rev. ${order.data.item.version_number - 1}` : ''} · {order.data.item.supplier_name}</option>}{orderOptions(orders.data?.items || [], en).map(o => <option key={o.id} value={o.id} disabled={o.disabled}>{o.label}</option>)}</select>
            {orders.data && orders.data.total > (orders.data.items || []).length && <span data-testid="reception-orders-more" className="block text-[10px] text-slate-500">{tx(`Se muestran ${orders.data.items.length} de ${orders.data.total} órdenes: escribe el folio para encontrar otra.`, `Showing ${orders.data.items.length} of ${orders.data.total} orders: type the folio to find another one.`)}</span>}
          </div>, 'md:col-span-2')}
          {lbl(tx('Folio de recepción', 'Receipt folio'), false, 'folio', <input type="text" readOnly aria-label={tx('Folio de recepción', 'Receipt folio')} value={tx('Automático', 'Automatic')} className="w-full px-3.5 py-3 bg-slate-100 border border-slate-200 rounded-xl text-sm text-slate-500 cursor-default" />)}
          {lbl(tx('Fecha de recepción', 'Receipt date'), true, 'date', <input type="date" aria-label={tx('Fecha de recepción', 'Receipt date')} value={rf.date} max={today} onChange={e => setR('date', e.target.value)} className={ctl('date')} />)}
          {lbl(tx('Tipo de recepción', 'Receipt type'), false, 'type', <select aria-label={tx('Tipo de recepción', 'Receipt type')} value={rf.type} onChange={e => { setRf(f => withType(f, e.target.value)); edited(); }} className={ctl('type')}>{RECEPTION_TYPES.map(([v, es, e2]) => <option key={v} value={v}>{en ? e2 : es}</option>)}</select>)}
          {lbl(tx('Cantidad / % recibido', 'Quantity / % received'), false, 'qty', <input type="text" readOnly data-testid="reception-percent" aria-label={tx('Cantidad / % recibido', 'Quantity / % received')} value={rv.percentAfter === null ? tx('Selecciona la OC', 'Select the PO') : `${rv.percentAfter.toLocaleString('es-MX', { maximumFractionDigits: 2 })} % ${tx('tras esta recepción', 'after this receipt')}`} title={tx('Acumulado de la OC sobre lo aceptado (recibido − rechazado); se calcula con las partidas.', 'Cumulative accepted (received − rejected) on the PO; computed from the lines.')} className="w-full px-3.5 py-3 bg-slate-100 border border-slate-200 rounded-xl text-sm text-slate-700 cursor-default" />)}
          {lbl(tx('Inspección de calidad', 'Quality inspection'), false, 'quality', <select aria-label={tx('Inspección de calidad', 'Quality inspection')} value={rf.quality} onChange={e => setR('quality', e.target.value)} className={ctl('quality')}>{QUALITY.map(([v, es, e2]) => <option key={v} value={v}>{en ? e2 : es}</option>)}</select>)}
          {lbl(tx('Documentación recibida', 'Documentation received'), false, 'docs', <select aria-label={tx('Documentación recibida', 'Documentation received')} value={rf.docs} onChange={e => setR('docs', e.target.value)} className={ctl('docs')}>{DOCUMENTATION.map(([v, es, e2]) => <option key={v} value={v}>{en ? e2 : es}</option>)}</select>)}
          {lbl(tx('Evidencia / remisión / factura', 'Evidence / delivery note / invoice'), false, 'evidence', <input type="text" aria-label={tx('Evidencia / remisión / factura', 'Evidence / delivery note / invoice')} value={rf.evidence} maxLength={255} placeholder={tx('Número de remisión, factura, packing list, certificado...', 'Delivery note, invoice, packing list, certificate number...')} onChange={e => setR('evidence', e.target.value)} className={ctl('evidence')} />, 'md:col-span-2')}
          {lbl(tx('Observaciones / no conformidad', 'Notes / non-compliance'), rf.quality !== 'conforme', 'notes', <textarea rows={3} aria-label={tx('Observaciones / no conformidad', 'Notes / non-compliance')} value={rf.notes} maxLength={2100} onChange={e => setR('notes', e.target.value)} className={ctl('notes')} />, 'md:col-span-2')}
        </div>; })()}

      <Wait s={order} /><Err s={order} />
      {!poId ? <div className="bg-blue-50/70 border-l-4 border-blue-600 rounded-xl p-3.5 text-xs text-slate-700">{tx('Selecciona una orden para visualizar su contexto.', 'Select an order to view its context.')}</div>
        : order.data && <div data-testid="order-reception" className="space-y-3">
          <div className={`border-l-4 rounded-xl p-3.5 text-xs ${order.data.item.reception === 'complete' ? 'bg-emerald-50/70 border-emerald-500 text-emerald-900' : 'bg-blue-50/70 border-blue-600 text-slate-700'}`}><strong>{order.data.item.folio}{order.data.item.version_number > 1 ? ` · Rev. ${order.data.item.version_number - 1}` : ''}</strong> · {order.data.item.supplier_name} · {show(order.data.item.requisitions)} · {show(order.data.item.client_name)} · {tx('Compromiso', 'Commitment')}: {ymd(order.data.item.commitment_date)} · {tx('Recibido', 'Received')}: <strong>{pct(order.data.item.received_percent)}</strong> ({label(order.data.item.reception, en)})</div>
          {rErr('lines') && <p role="alert" className="text-[11px] text-rose-700 font-semibold">{rErr('lines')}</p>}
          <div data-testid="reception-lines" className="border border-slate-200 rounded-xl overflow-x-auto bg-white"><table className="w-full text-left border-collapse text-[10.5px] min-w-[1080px]"><thead><tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider">{['#', tx('Descripción', 'Description'), tx('Ordenado', 'Ordered'), tx('Aceptado (serie)', 'Accepted (series)'), tx('Rechazado (serie)', 'Rejected (series)'), tx('Pendiente', 'Outstanding'), `${tx('Recibido ahora', 'Received now')} *`, tx('Rechazado ahora', 'Rejected now'), tx('Nota de calidad', 'Quality note')].map(h => <th key={h} className="p-2.5 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">{rLines.map(l => { const v = rVals[l.line_number]; const le = lineErr(l.line_number); const total = rf.type === 'total'; const inp = bad => `w-24 px-2 py-1.5 border rounded-lg text-xs ${bad ? 'border-rose-400' : 'border-slate-300'}`;
              return <tr key={l.line_number} data-testid="reception-line" className="align-top">
                <td className="p-2.5">{l.line_number}</td><td className="p-2.5 font-semibold text-slate-800">{l.description}</td><td className="p-2.5 whitespace-nowrap">{qty(l.quantity)} {l.unit_label}</td>
                <td className="p-2.5">{decimalText(l.accepted)}</td><td className={`p-2.5 ${l.rejected > 0 ? 'text-rose-600 font-bold' : ''}`}>{qty(l.rejected)}</td><td className="p-2.5 font-bold">{decimalText(l.outstanding)}</td>
                {v ? <>
                  <td className="p-2.5"><input type="text" inputMode="decimal" aria-label={`${tx('Recibido ahora', 'Received now')} #${l.line_number}`} value={v.received} readOnly={total} placeholder="0" onChange={e => setLine(l.line_number, 'received', e.target.value)} className={`${inp(le)} ${total ? 'bg-slate-100 text-slate-600' : 'bg-white'}`} />{!total && <button type="button" onClick={() => setLine(l.line_number, 'received', decimalText(l.outstanding))} className="ml-1.5 px-2 py-1 bg-slate-100 hover:bg-slate-200 rounded-md text-[9.5px] font-black text-slate-700">{tx('Todo', 'All')}</button>}</td>
                  <td className="p-2.5"><input type="text" inputMode="decimal" aria-label={`${tx('Rechazado ahora', 'Rejected now')} #${l.line_number}`} value={total ? '' : v.rejected} disabled={total} placeholder="0" onChange={e => setLine(l.line_number, 'rejected', e.target.value)} className={`${inp(le)} ${total ? 'bg-slate-100' : 'bg-white'}`} /></td>
                  <td className="p-2.5 min-w-[180px]"><input type="text" aria-label={`${tx('Nota de calidad', 'Quality note')} #${l.line_number}`} value={rf.lines[l.line_number]?.note || ''} maxLength={500} placeholder={tx('Opcional', 'Optional')} onChange={e => setLine(l.line_number, 'note', e.target.value)} className={`w-full px-2 py-1.5 border rounded-lg text-xs bg-white ${le ? 'border-rose-400' : 'border-slate-300'}`} />{le && <span role="alert" className="block text-[10px] text-rose-600 font-semibold mt-1">{le}</span>}</td>
                </> : <td colSpan={3} className="p-2.5 text-slate-400">{l.active ? tx('Partida recibida por completo.', 'Line fully received.') : tx('Partida cancelada: no admite recepción.', 'Cancelled line: no receipt allowed.')}</td>}
              </tr>; })}{!rLines.length && <tr><td colSpan={9} className="p-8 text-center text-slate-400">{tx('La OC no tiene partidas registradas.', 'The PO has no recorded line items.')}</td></tr>}</tbody></table></div>
          <p className="text-[10px] text-slate-500">{rf.type === 'total' ? tx('Total: se recibe y acepta todo lo pendiente de cada partida (sin rechazos). Si falta material o hubo rechazos, usa Parcial.', 'Total: every outstanding quantity is received and accepted (no rejections). If material is missing or was rejected, use Partial.') : tx('Parcial: captura lo recibido por partida. Lo rechazado no cuenta como recibido y queda pendiente para su reposición.', 'Partial: enter what was received per line. Rejected units do not count as received and stay outstanding for replacement.')}</p>
        </div>}

      <div data-testid="reception-photos" className="p-4 sm:p-5 rounded-2xl border border-dashed border-slate-300 bg-slate-50/40 space-y-3">
        <div className="flex flex-col sm:flex-row items-start justify-between gap-2 pb-3 border-b border-slate-200/70"><div><h4 className="text-sm font-black text-slate-900">{tx('Fotografías de recepción', 'Receipt photos')}</h4><p className="text-[11px] text-slate-500 mt-0.5">{tx('Agrega imágenes de descarga, inspección, cantidades, daños, etiquetas o documentos recibidos.', 'Add images of unloading, inspection, quantities, damage, labels or documents received.')}</p></div><span data-testid="reception-photo-count" className="text-[10.5px] font-black text-blue-900 bg-blue-100/80 border border-blue-200 rounded-full px-3 py-1 shrink-0">{rf.photos.length} {rf.photos.length === 1 ? tx('fotografía', 'photo') : tx('fotografías', 'photos')}</span></div>
        <input ref={photoRef} type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label={tx('Fotografías de recepción', 'Receipt photos')} onChange={e => addPhotos(e.target.files)} className="block w-full text-sm text-slate-700 bg-white border border-slate-200 rounded-xl px-2 py-2 file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border file:border-slate-300 file:bg-slate-50 file:text-slate-700 file:font-semibold" />
        <p className="text-[10px] text-slate-500">{tx(`Máximo ${PHOTO_MAX} fotografías. Se comprimen automáticamente (lado mayor ≤ 1600 px, JPG) y se guardan con la recepción en el almacenamiento privado de SupplyFlow.`, `Maximum ${PHOTO_MAX} photos. They are compressed automatically (longest edge ≤ 1600 px, JPG) and saved with the receipt in SupplyFlow private storage.`)}</p>
        {photoMsg && <p role="alert" data-testid="reception-photo-msg" className="text-[11px] text-rose-700 font-semibold">{photoMsg}</p>}
        {rErr('photos') && <p role="alert" className="text-[11px] text-rose-700 font-semibold">{rErr('photos')}</p>}
        {rf.photos.length ? <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">{rf.photos.map(p => <figure key={p.id} data-testid="reception-photo" className="bg-white rounded-xl border border-slate-200 p-1.5 space-y-1">
            <button type="button" onClick={() => viewPhoto(p)} aria-label={`${tx('Ver fotografía', 'View photo')} ${p.name}`} className="block w-full"><img src={p.data} alt={p.name} className="w-full h-20 object-cover rounded-lg" /></button>
            <figcaption className="text-[9.5px] text-slate-600 truncate" title={p.name}>{p.name}</figcaption><div className="text-[9px] text-slate-400">{p.w}×{p.h} · {bytes(p.size)}</div>
            <span className="text-[10px] font-black block"><button type="button" onClick={() => setR('photos', rf.photos.filter(x => x.id !== p.id))} className="w-full px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-md">{tx('Quitar', 'Remove')}</button></span>
          </figure>)}</div>
          : <div className="p-8 border border-dashed border-slate-300 rounded-2xl bg-white/60 text-center text-sm text-slate-500">{tx('No se han agregado fotografías.', 'No photos have been added.')}</div>}
      </div>

      </fieldset>

      {poId && order.data && <div data-testid="order-receipts" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px]"><span className="font-bold text-slate-600">{tx('Recepciones registradas', 'Recorded receipts')}:</span>{order.data.receipts.map(r => <button key={r.id} type="button" aria-pressed={recId === r.id} onClick={() => setRecId(recId === r.id ? '' : r.id)} className={`px-3 py-2 rounded-xl border text-left ${recId === r.id ? 'border-purple-500 bg-purple-50/50' : 'border-slate-200 hover:border-purple-300 bg-white'}`}><span className="block font-black">{r.folio}</span><span className="block text-slate-500">{ymd(r.date)} · {pct(r.received_percent)}</span></button>)}{!order.data.receipts.length && <span className="text-slate-500">{tx('ninguna todavía.', 'none yet.')}</span>}</div>
          <Wait s={receipt} /><Err s={receipt} />
          {receipt.data && receiptView(receipt.data)}
        </div>}

      {rTried && rv.ok && rv.warnings.map(w => <p key={w} className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">⚠ {w}</p>)}
      {rMsg && <p role={rMsg.kind === 'error' ? 'alert' : 'status'} data-testid="reception-save-msg" data-kind={rMsg.kind} className={`flex items-start gap-2 p-3 rounded-xl border text-xs break-words ${rMsg.kind === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : rMsg.kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>{rMsg.kind === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}<span className="min-w-0">{rMsg.text}</span></p>}
      <div className="flex flex-wrap gap-3 pt-1 text-sm font-black">
        <button type="button" onClick={() => resetReception(false)} className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-md flex items-center gap-2">+ {tx('Nueva recepción', 'New receipt')}</button>
        <button type="button" onClick={saveReception} disabled={rBusy || !!rDone} aria-busy={rBusy} className="px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-700 hover:to-teal-600 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl shadow-md flex items-center gap-2">{rBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <span aria-hidden="true">📦</span>}{rBusy ? tx('Guardando…', 'Saving…') : tx('Guardar recepción', 'Save receipt')}</button>
        <button type="button" onClick={() => resetReception(true)} className="px-5 py-2.5 bg-slate-50 hover:bg-slate-100 text-slate-800 rounded-xl shadow-sm flex items-center gap-2"><span aria-hidden="true">🧹</span>{tx('Limpiar', 'Clear')}</button>
        <button type="button" onClick={() => go(2)} className="px-5 py-2.5 bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-700 hover:to-fuchsia-700 text-white rounded-xl shadow-md flex items-center gap-2"><span aria-hidden="true">🚚</span>{tx('Ir a entrega', 'Go to delivery')}</button>
        <button type="button" onClick={() => go(3)} className="px-5 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl flex items-center gap-2"><span aria-hidden="true">📋</span>{tx('Ver matriz', 'View matrix')}</button>
      </div>
    </div>}

    {tab === 2 && <DeliveryFormat key={preset ? `${preset.client}:${preset.from}` : 'new'} preset={preset} en={en} today={today} rev={rev} notify={notify} onMatrix={() => go(3)} onViewFormat={setFormat} />}

    {tab === 3 && <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 p-5 sm:p-6 text-left space-y-5" data-testid="reception-matrix">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="min-w-0"><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Matriz de recepción y entrega', 'Reception and delivery matrix')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Consulta el avance de recepción, calidad, documentos, entrega y aceptación del cliente.', 'Review receipt progress, quality, documents, delivery and client acceptance.')}</p></div>
        <div className="flex flex-wrap gap-2 text-sm font-black shrink-0">
          <button type="button" onClick={() => { go(1); resetReception(false); }} className="px-4 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-700 hover:to-teal-600 text-white rounded-xl shadow-md">+ {tx('Nueva recepción', 'New receipt')}</button>
          <button type="button" onClick={() => go(2)} className="px-4 py-2.5 bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-700 hover:to-fuchsia-700 text-white rounded-xl shadow-md">+ {tx('Nueva entrega', 'New delivery')}</button>
        </div>
      </div>
      <div data-testid="matrix-unified" className="rounded-xl border border-blue-100 bg-blue-50/50 px-4 py-3 text-[11px] text-slate-600 leading-relaxed"><strong className="text-slate-900">{tx('Matriz unificada:', 'Unified matrix:')}</strong> <strong className="text-slate-900">{tx('RECEPCIÓN', 'RECEIPT')}</strong> {tx('muestra cada recepción física registrada.', 'shows every physical receipt recorded.')} <strong className="text-slate-900">{tx('ENTREGA', 'DELIVERY')}</strong> {tx('muestra cada formato ENT registrado (firmado o en borrador), incluso cuando consolida varias requisiciones.', 'shows every recorded ENT format (signed or draft), even when it consolidates several requisitions.')} {tx('Los formatos de entrega ya no se duplican debajo del formulario.', 'Delivery formats are no longer duplicated under the form.')}</div>

      <div className="rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2"><div><h3 className="text-base font-black text-slate-900">{tx('Recepciones y entregas por cliente', 'Receipts and deliveries by customer')}</h3><p className="text-[11px] text-slate-500">{tx('Selecciona un cliente para consultar únicamente sus registros.', 'Select a client to view only their records.')}</p></div>{matrix.data && <span data-testid="matrix-clients-chip" className="text-[10.5px] font-black text-orange-800 bg-orange-50 border border-orange-200 rounded-full px-3 py-1 shrink-0">{clientsChip(cards, en)}</span>}</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">{[allCard, ...cards].map(c => { const on = (client || null) === c.id; return <button key={c.id} type="button" aria-pressed={on} data-testid="matrix-client-card" onClick={() => { setClient(c.id); setPage(1); }} className={`text-left bg-white rounded-2xl p-3.5 border transition-all relative overflow-hidden flex flex-col justify-between ${on ? 'border-purple-600 ring-2 ring-purple-500/20 shadow-md' : 'border-slate-200 hover:border-slate-300 shadow-xs'}`}>
          {on && <div className="absolute left-0 top-0 bottom-0 w-1 bg-gradient-to-b from-purple-600 via-indigo-600 to-emerald-500" />}
          <div><div className="flex items-center gap-2.5 mb-3"><div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-blue-500 text-white font-black text-sm flex items-center justify-center shrink-0">{c.id === 'all' ? 'ALL' : initials(c.name)}</div><div className="min-w-0"><h4 className="text-xs font-black text-slate-900 leading-tight truncate uppercase">{c.name}</h4><p className="text-[10px] text-slate-500">{c.id === 'all' ? tx('Vista general', 'Overview') : tx('Registros del cliente', 'Client records')}</p></div></div>
            <div className="grid grid-cols-3 gap-1.5 mb-3">{[[c.receipts + c.deliveries, tx('Registros', 'Records')], [c.receipts, tx('Recepciones', 'Receipts')], [c.deliveries, tx('Entregas', 'Deliveries')]].map(([n, l]) => <div key={l} className="bg-white border border-slate-200 rounded-xl px-2 py-1.5"><span className="text-sm font-black text-slate-900 block">{n}</span><span className="text-[8.5px] text-slate-500 font-black uppercase">{l}</span></div>)}</div></div>
          <div className="flex items-center justify-between text-[10px] font-black text-slate-700"><span>{c.id === 'all' ? tx('Cartera completa', 'Full portfolio') : tx('Cliente', 'Client')}</span><span className="text-slate-600">{tx('Abrir →', 'Open →')}</span></div>
        </button>; })}</div>
        <Wait s={matrix} /><Err s={matrix} />
        {client && <div data-testid="matrix-selected" className="rounded-2xl border border-slate-200 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0"><h3 className="text-sm font-black text-slate-900">{client === 'all' ? tx('Todos los clientes', 'All customers') : cards.find(c => c.id === client)?.name || ''}</h3><p className="text-[11px] text-slate-500">{matrix.data?.total ?? '…'} {tx('registro(s) visibles', 'visible record(s)')}</p></div>
          <div className="flex flex-wrap items-center gap-2 lg:max-w-[70%] lg:flex-1 lg:justify-end">{searchBox(tx('Buscar folio, OC, recepción, requisición, proveedor o cliente...', 'Search folio, PO, receipt, requisition, supplier or client...'))}<select aria-label={tx('Tipo', 'Type')} value={kind} onChange={e => { setKind(e.target.value); setPage(1); }} className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl"><option value="all">{tx('Recepciones y entregas', 'Receipts and deliveries')}</option><option value="receipt">{tx('Solo recepciones', 'Receipts only')} ({matrix.data?.summary?.receipts ?? '…'})</option><option value="delivery">{tx('Solo entregas', 'Deliveries only')} ({matrix.data?.summary?.deliveries ?? '…'})</option></select><button type="button" aria-label={tx('Cerrar matriz', 'Close matrix')} onClick={() => setClient(null)} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500"><X className="w-4 h-4" /></button></div>
        </div>}
      </div>

      {client && <>
        {actMsg && <p role={actMsg.kind === 'error' ? 'alert' : 'status'} data-testid="matrix-action-msg" className={`p-3 rounded-xl border text-xs ${actMsg.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>{actMsg.text}</p>}
        {table([tx('Tipo', 'Type'), 'Folio', 'OC', tx('Requisición / solicitudes', 'Requisition / requests'), tx('Cliente', 'Client'), tx('Cantidad / avance', 'Quantity / progress'), tx('Calidad / estado', 'Quality / status'), tx('Documentos / evidencia', 'Documents / evidence'), tx('Fotos', 'Photos'), tx('Aceptación', 'Acceptance'), tx('Firma / integridad', 'Signature / integrity'), tx('Acciones', 'Actions')], (matrix.data?.items || []).map(r => { const v = matrixRow(r, en); const del = v.kind === 'delivery'; return <tr key={`${r.kind}-${r.id}`} data-testid="matrix-row" className="hover:bg-slate-50/70 align-top">
          <td className="p-3 whitespace-nowrap">{del ? <span className="bg-purple-100 text-purple-800 text-[9.5px] font-black px-2.5 py-1 rounded-full border border-purple-200">🚚 {tx('ENTREGA', 'DELIVERY')}</span> : <span className="bg-emerald-50 text-emerald-800 text-[9.5px] font-black px-2.5 py-1 rounded-full border border-emerald-200">📦 {tx('RECEPCIÓN', 'RECEIPT')}</span>}</td>
          <td className="p-3 whitespace-nowrap"><div className="font-black text-slate-900 text-[11px]">{v.folio}</div><div className="text-[9px] text-slate-500">{v.folioSub}</div></td>
          <td className="p-3 whitespace-nowrap text-slate-700 leading-snug">{v.ocs.map(x => <div key={x}>{x}</div>)}</td>
          <td className="p-3"><div className="font-black text-slate-900 text-[11px]">{v.requisitions}</div>{v.reqSub && <div className="text-[9px] text-slate-500 uppercase">{v.reqSub}</div>}</td>
          <td className="p-3 text-slate-700 uppercase min-w-[90px]">{v.client}</td>
          <td className="p-3 whitespace-nowrap"><div className="font-black text-slate-900 text-[11px]">{v.qtyMain}</div><div className="text-[9px] text-slate-500">{v.qtySub}</div></td>
          <td className="p-3">{chip(v.status)}</td>
          <td className="p-3 max-w-[180px]">{v.docs.chip ? chip(v.docs) : <div className="text-slate-800 font-semibold break-words">{v.docs.text}</div>}{v.docs.sub && <div className="text-[9px] text-slate-500 mt-1 line-clamp-2 break-words" title={v.docs.sub}>{v.docs.sub}</div>}</td>
          <td className="p-3 whitespace-nowrap">{chip(v.photos)}</td>
          <td className="p-3 whitespace-nowrap">{chip(v.acceptance)}</td>
          <td className="p-3 whitespace-nowrap">{chip({ ...v.integrity, text: `${v.integrity.lock ? '🔒 ' : ''}${v.integrity.text}` })}{v.integrity.hash && <div className="text-[8.5px] font-mono text-slate-500 mt-1">{v.integrity.hash}</div>}</td>
          <td className="p-3"><div className="flex flex-wrap gap-1.5 min-w-[200px] text-[10px] font-black uppercase">{del ? <>
            <button type="button" onClick={() => setFormat(r.id)} className="uppercase px-3 py-1.5 bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-700 hover:to-fuchsia-700 text-white rounded-lg shadow-sm">{tx('Ver formato', 'View format')}</button>
            <button type="button" disabled={pdfBusy === r.id} onClick={() => pdfOf(r.id)} className="uppercase px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg disabled:opacity-50">{pdfBusy === r.id ? '…' : 'PDF'}</button>
          </> : <>
            <button type="button" onClick={() => { setTab(1); setPoId(r.po_id); setRecId(r.id); }} className="uppercase px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg">{tx('Recepción', 'Receipt')}</button>
            <button type="button" onClick={() => { go(2); setPreset(deliveryPreset(r)); }} className="uppercase px-3 py-1.5 bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-700 hover:to-fuchsia-700 text-white rounded-lg shadow-sm">{tx('Nueva entrega', 'New delivery')}</button>
          </>}
            <button type="button" onClick={() => { setActMsg(null); setDelDlg({ r, folio: '', reason: '', msg: null, block: deleteBlock(r, en) }); }} className="uppercase px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg shadow-sm">{tx('Eliminar', 'Delete')}</button></div></td>
        </tr>; }), tx('Sin datos registrados para este cliente.', 'No data recorded for this client.'), 'min-w-[1500px]')}
        {pager(matrix)}
      </>}
    </div>}

    {tab === 4 && <div className={box}>{head(tx('Semáforo de cierre', 'Closing traffic light'), tx('Condiciones necesarias para cerrar una requisición y completar el ciclo de suministro.', 'Conditions necessary to close a requisition and complete the supply cycle.'), <button type="button" onClick={() => { go(3); setClient('all'); }} className="px-4 py-2 bg-white border border-slate-200 text-slate-700 text-xs font-bold rounded-2xl shadow-2xs flex items-center gap-1.5"><span>📋</span>{tx('Ver recepción y entrega', 'View reception and delivery')}</button>)}
      <Wait s={closure} /><Err s={closure} />
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4">{closureCards(closure.data?.counters, en).map(c => <button key={c.key} type="button" aria-pressed={closureKey === c.key} onClick={() => setClosureKey(c.key)} className={`text-left bg-white border rounded-2xl p-5 shadow-2xs relative overflow-hidden flex flex-col justify-between ${closureKey === c.key ? 'border-purple-400 ring-2 ring-purple-500/10' : 'border-slate-200/80 hover:border-slate-300'}`}><div className={`absolute top-0 left-0 right-0 h-1.5 ${c.bar} rounded-t-2xl`} /><div className="pt-1"><span className="text-2xl font-black text-slate-900 leading-none tabular-nums">{closure.data ? c.count : '…'}</span></div><p className="text-[11px] text-slate-500 font-medium mt-3">{c.title}</p></button>)}</div>
      {closure.data && <div data-testid="closure-list" className="space-y-2">
        {closureKey === 'po_without_receipt' && table(['OC', tx('Proveedor', 'Supplier'), tx('Requisición', 'Requisition'), tx('Cliente', 'Client'), tx('Compromiso', 'Commitment')], closure.data.po_without_receipt.map(o => <tr key={o.id}><td className="p-2.5 font-bold">{o.folio}{o.version_number > 1 ? ` Rev. ${o.version_number - 1}` : ''}</td><td className="p-2.5">{o.supplier_name}</td><td className="p-2.5">{show(o.requisitions)}</td><td className="p-2.5">{show(o.client_name)}</td><td className="p-2.5">{ymd(o.commitment_date)}</td></tr>), tx('Todas las OC vigentes tienen recepción.', 'Every current PO has a receipt.'), 'min-w-[640px]')}
        {(closureKey === 'receipts_pending' || closureKey === 'deliveries_missing') && table([tx('Recepción', 'Receipt'), 'OC', tx('Cliente', 'Client'), tx('Fecha', 'Date'), tx('Recibido', 'Received'), closureKey === 'receipts_pending' ? tx('Pendientes', 'Pending items') : tx('Aceptación', 'Acceptance')], closure.data[closureKey].map(r => <tr key={r.id}><td className="p-2.5 font-bold">{r.folio}</td><td className="p-2.5">{r.po_folio}</td><td className="p-2.5">{show(r.client_name)}</td><td className="p-2.5">{ymd(r.date)}</td><td className="p-2.5">{pct(r.received_percent)}</td><td className="p-2.5"><div className="flex flex-wrap gap-1">{closureKey === 'receipts_pending' ? r.pending_reasons.map(x => <span key={x}>{pill('pending', reasonLabel(x, en))}</span>) : pill('pending', tx('Sin entrega registrada', 'No delivery recorded'))}</div></td></tr>), closureKey === 'receipts_pending' ? tx('No hay recepciones con pendientes.', 'No receipts with pending items.') : tx('Todas las recepciones tienen entrega registrada.', 'Every receipt has a delivery recorded.'), 'min-w-[640px]')}
        {closureKey === 'acceptance_pending' && table([tx('Documento', 'Document'), tx('Cliente', 'Client'), tx('Fecha', 'Date'), tx('Referencias', 'References'), tx('Aceptación', 'Acceptance')], closure.data.acceptance_pending.map(r => <tr key={`${r.kind}-${r.id}`}><td className="p-2.5 font-bold">{r.kind === 'delivery' ? '🚚' : '📦'} {r.folio}</td><td className="p-2.5">{show(r.client_name)}</td><td className="p-2.5">{ymd(r.date)}</td><td className="p-2.5">{show(r.references)}</td><td className="p-2.5">{pill(r.acceptance)}</td></tr>), tx('No hay aceptaciones pendientes.', 'No pending acceptances.'), 'min-w-[640px]')}
        {closureKey === 'ready_to_invoice' && table([tx('Requisición', 'Requisition'), tx('Cliente', 'Client'), tx('Órdenes de compra', 'Purchase orders')], closure.data.ready_to_invoice.map(r => <tr key={r.id}><td className="p-2.5 font-bold">{r.folio}</td><td className="p-2.5">{r.client_name}</td><td className="p-2.5">{r.purchase_orders}</td></tr>), tx('No hay requisiciones listas para facturar.', 'No requisitions ready to invoice.'), 'min-w-[480px]')}
        <p className="text-[10px] text-slate-400">{tx('Listos para facturar: todas las OC vigentes de la requisición recibidas al 100 % con entrega aceptada y sin factura activa (misma regla que la etapa 6 de la matriz original).', 'Ready to invoice: every current PO of the requisition received at 100% with accepted delivery and no active invoice (same rule as stage 6 of the original matrix).')}</p>
      </div>}
    </div>}

    {format && <div role="dialog" aria-modal="true" aria-label={tx('Formato de entrega', 'Delivery format')} className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-2 sm:p-6" onClick={() => setFormat('')}>
      <div className="w-full max-w-5xl max-h-[95vh] flex flex-col rounded-2xl overflow-hidden shadow-2xl bg-slate-100" onClick={e => e.stopPropagation()}>
        <div className="bg-[#1e385c] text-white px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0"><h3 className="text-sm sm:text-base font-black">{fmt.data ? `${fmt.data.item.folio} · ${formatModel(fmt.data, en).type}` : tx('Formato de entrega', 'Delivery format')}</h3><p className="text-[11px] text-blue-100">{fmt.data && !fmt.data.item.locked ? tx('Vista previa del documento (sin firma bloqueada)', 'Document preview (not signature-locked)') : tx('Vista previa del documento firmado', 'Signed document preview')}</p></div>
          <div className="flex gap-2 text-sm font-black"><button type="button" onClick={() => fmt.data && pdfOf(fmt.data.item.id, fmt.data, fmtImages)} disabled={!fmt.data || pdfBusy === format} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl shadow-sm">⬇ PDF</button><button type="button" onClick={() => setFormat('')} className="px-4 py-2 bg-rose-600 hover:bg-rose-700 rounded-xl shadow-sm flex items-center gap-1.5"><X className="w-4 h-4" />{tx('Cerrar', 'Close')}</button></div>
        </div>
        <div className="p-2 sm:p-5 overflow-auto bg-slate-200/60"><Wait s={fmt} /><Err s={fmt} />{fmt.data && <iframe title={tx('Formato de entrega', 'Delivery format')} srcDoc={deliveryFormatHtml(fmt.data, en, { images: fmtImages })} sandbox="" className="w-full max-w-[860px] mx-auto block h-[74vh] bg-white shadow-md border border-slate-300" />}</div>
      </div>
    </div>}

    {viewer && <div role="dialog" aria-modal="true" aria-label={viewer.title} data-testid="image-viewer" className="fixed inset-0 z-[60] bg-slate-900/70 flex items-center justify-center p-3 sm:p-6" onClick={() => setViewer(null)}>
      <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200"><h3 className="text-sm font-black text-slate-900 truncate">{viewer.title}</h3><div className="flex items-center gap-2 shrink-0">{viewer.image && <button type="button" onClick={() => openImage(viewer.image)} className="px-3 py-1.5 text-xs font-black bg-slate-100 hover:bg-slate-200 rounded-lg">{tx('Abrir en pestaña', 'Open in tab')}</button>}<button type="button" aria-label={tx('Cerrar', 'Close')} onClick={() => setViewer(null)} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button></div></div>
        <div className="p-3 sm:p-4 overflow-auto bg-slate-100 flex items-center justify-center min-h-[200px]">{viewer.loading ? <Loader2 className="w-6 h-6 animate-spin text-slate-500" /> : viewer.error ? <p role="alert" className="text-xs text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" />{viewer.error}</p> : <img src={viewer.image} alt={viewer.title} className="max-w-full max-h-[75vh] object-contain bg-white rounded-lg shadow" />}</div>
      </div>
    </div>}

    {delDlg && <div role="dialog" aria-modal="true" aria-label={tx('Eliminar registro', 'Delete record')} className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onClick={() => setDelDlg(null)}>
      <div className="bg-white rounded-2xl w-full max-w-lg p-5 space-y-3" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between"><h3 className="text-sm font-black text-rose-700">{tx('Eliminar', 'Delete')} {delDlg.r.folio}</h3><button type="button" aria-label={tx('Cerrar diálogo', 'Close dialog')} onClick={() => setDelDlg(null)} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button></div>
        <p className="text-xs text-slate-600">{delDlg.r.kind === 'delivery' ? `${tx('Entrega', 'Delivery')} · ${show(delDlg.r.client_name)} · ${show(delDlg.r.requisitions)}` : `${tx('Recepción', 'Receipt')} · ${delDlg.r.po_folio} · ${show(delDlg.r.supplier_name)}`}</p>
        {delDlg.block ? <p role="alert" data-testid="matrix-delete-block" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">{delDlg.block}</p> : <>
          <label className="block"><span className="block text-[11px] font-black mb-1">{tx(`Escribe el folio (${delDlg.r.folio}) para confirmar`, `Type the folio (${delDlg.r.folio}) to confirm`)}</span><input type="text" aria-label={tx('Folio a eliminar', 'Folio to delete')} value={delDlg.folio} onChange={e => { const t = e.target.value; setDelDlg(x => ({ ...x, folio: t, msg: null })); }} className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm" /></label>
          <label className="block"><span className="block text-[11px] font-black mb-1">{tx('Motivo', 'Reason')} *</span><textarea rows={3} aria-label={tx('Motivo de la eliminación', 'Deletion reason')} value={delDlg.reason} maxLength={600} onChange={e => { const t = e.target.value; setDelDlg(x => ({ ...x, reason: t, msg: null })); }} className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm" /></label>
        </>}
        {delDlg.msg && <p data-testid="matrix-delete-msg" role={delDlg.msg.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${delDlg.msg.kind === 'locked' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>{delDlg.msg.kind === 'locked' && <Lock className="w-4 h-4 shrink-0 mt-0.5" />}<span>{delDlg.msg.text}</span></p>}
        <div className="flex justify-end gap-2 text-xs font-black"><button type="button" onClick={() => setDelDlg(null)} className="px-4 py-2 border border-slate-200 rounded-xl">{tx('Cancelar', 'Cancel')}</button>{!delDlg.block && <button type="button" onClick={() => setDelDlg(x => { const err = deleteError(x.r, x.folio, x.reason, en); return { ...x, msg: err ? { kind: 'error', text: err } : { kind: 'locked', text: deleteLockedText(x.r, en) } }; })} className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl">{tx('Eliminar', 'Delete')}</button>}</div>
      </div>
    </div>}
  </div>;
}
