// Catálogos · matriz · «Eliminar» (Clientes 16 dic 2026; Proveedores 17 dic 2026): eliminación LÓGICA y solo SIN historial.
// El registro desaparece del catálogo, la matriz y los selectores; en MariaDB no se borra ninguna fila (business_entities.archived_at),
// el número queda reservado y la bitácora registra client.delete / supplier.delete. Con historial el servidor responde
// 409 CLIENT_HAS_HISTORY / SUPPLIER_HAS_HISTORY con el detalle y aquí se sugiere cambiarlo a «Inactivo» en su ficha.
// DELETE /api/v1/catalogs/{clients|suppliers}/{id} con CSRF, Idempotency-Key, If-Match (versión leída de la ficha) y el número escrito.
import React, { useEffect, useState } from 'react';
import { Trash2, Loader2, AlertCircle, X } from 'lucide-react';
import { getCatalogRecord } from '../../catalogApi';
import { deleteCatalogRecord, newKey } from './writeApi';

// Textos por catálogo: [es, en].
const TEXTS = {
  clients: {
    title: ['Eliminar cliente', 'Delete client'],
    loading: ['Consultando el cliente…', 'Loading client…'],
    loadError: ['No se pudo consultar el cliente.', 'The client could not be loaded.'],
    selectors: ['Dejará de aparecer en el catálogo, la matriz y los selectores; su portal se deshabilita.', 'It will no longer appear in the catalog, matrix and selectors; its portal is disabled.'],
    history: ['Solo se permite si no tiene historial (requisiciones, cotizaciones, órdenes, recepciones, entregas, facturas…). Si lo tiene, cámbialo a «Inactivo».', 'Only allowed when it has no history (requisitions, quotations, orders, receipts, deliveries, invoices…). If it has, set it to «Inactive».'],
    confirm: ['Escribe el número de cliente para confirmar', 'Type the client number to confirm'],
    done: [c => `Cliente ${c} eliminado: ya no aparece en el catálogo ni en los selectores. El número queda reservado.`, c => `Client ${c} deleted: it no longer appears in the catalog or selectors. The number stays reserved.`],
    stale: ['Otra persona modificó este cliente. Se recargaron sus datos; revisa y vuelve a confirmar.', 'Someone else changed this client. Its data was reloaded; review and confirm again.'],
    failed: ['No se pudo eliminar el cliente. No se guardaron cambios.', 'The client could not be deleted. Nothing was saved.'],
    module: ['Clientes', 'Clients'],
    historyCode: 'CLIENT_HAS_HISTORY',
  },
  suppliers: {
    title: ['Eliminar proveedor', 'Delete supplier'],
    loading: ['Consultando el proveedor…', 'Loading supplier…'],
    loadError: ['No se pudo consultar el proveedor.', 'The supplier could not be loaded.'],
    selectors: ['Dejará de aparecer en el catálogo, la matriz y los selectores (RFQ, estrategia, suministros y servicios).', 'It will no longer appear in the catalog, matrix and selectors (RFQ, strategy, supplies and services).'],
    history: ['Solo se permite si no tiene historial (RFQ, cotizaciones, adjudicaciones, órdenes de compra, servicios, lotes o suministros registrados). Si lo tiene, cámbialo a «Inactivo».', 'Only allowed when it has no history (RFQs, quotations, awards, purchase orders, services, lots or registered supplies). If it has, set it to «Inactive».'],
    confirm: ['Escribe el número de proveedor para confirmar', 'Type the supplier number to confirm'],
    done: [c => `Proveedor ${c} eliminado: ya no aparece en el catálogo ni en los selectores. El número queda reservado.`, c => `Supplier ${c} deleted: it no longer appears in the catalog or selectors. The number stays reserved.`],
    stale: ['Otra persona modificó este proveedor. Se recargaron sus datos; revisa y vuelve a confirmar.', 'Someone else changed this supplier. Its data was reloaded; review and confirm again.'],
    failed: ['No se pudo eliminar el proveedor. No se guardaron cambios.', 'The supplier could not be deleted. Nothing was saved.'],
    module: ['Proveedores', 'Suppliers'],
    historyCode: 'SUPPLIER_HAS_HISTORY',
  },
};

export function DeleteCatalogDialog({ kind, recordId, tx, notify, onClose, onDeleted, onOpenRecord }) {
  const T = TEXTS[kind];
  const t = pair => tx(pair[0], pair[1]);
  const [rec, setRec] = useState({ loading: true, error: '', item: null });
  const [rev, setRev] = useState(0);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState(null); // { text, history?, stale? }
  const [key, setKey] = useState(newKey);

  useEffect(() => {
    const c = new AbortController();
    setRec(r => ({ ...r, loading: true, error: '' }));
    getCatalogRecord(kind, recordId, c.signal).then(r => { if (!c.signal.aborted) setRec({ loading: false, error: '', item: r.item || null }); })
      .catch(e => { if (!c.signal.aborted) setRec({ loading: false, error: e.message || t(T.loadError), item: null }); });
    return () => c.abort();
  }, [kind, recordId, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const esc = e => { if (e.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [busy, onClose]);

  const item = rec.item;
  const matches = item && typed.trim() === String(item.code);
  const submit = async e => {
    e.preventDefault();
    if (!matches || busy) return;
    setBusy(true); setFail(null);
    try {
      const r = await deleteCatalogRecord(kind, recordId, { version: item.version, code: typed.trim(), reason: reason.trim(), key });
      if (r.ok) {
        notify(t(T.module), tx(T.done[0](r.data.code), T.done[1](r.data.code)), 'success');
        onDeleted(r.data);
        return;
      }
      setKey(newKey());
      const err = r.data?.error || {};
      if (r.status === 409 && err.code === T.historyCode) setFail({ text: err.message, history: r.data.history || [] });
      else if (r.status === 412) { setFail({ text: t(T.stale), stale: true }); setRev(n => n + 1); }
      else setFail({ text: err.message || t(T.failed) });
    } catch {
      setFail({ text: tx('No fue posible completar la eliminación en este momento. Intenta de nuevo: la misma solicitud no se duplica.', 'The deletion could not be completed right now. Please try again: the same request is not duplicated.') });
    } finally { setBusy(false); }
  };

  return <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby={`delete-${kind}-title`} data-testid="delete-dialog">
    <form onSubmit={submit} className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
      <div className="flex items-start justify-between gap-3">
        <h3 id={`delete-${kind}-title`} className="text-base font-black text-slate-900 flex items-center gap-2"><Trash2 className="w-5 h-5 text-rose-600" />{t(T.title)}</h3>
        <button type="button" aria-label={tx('Cerrar', 'Close')} disabled={busy} onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 text-slate-500"><X className="w-4 h-4" /></button>
      </div>
      {rec.loading && !item && <p className="text-xs text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />{t(T.loading)}</p>}
      {rec.error && <p role="alert" className="text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4" />{rec.error}</p>}
      {item && <>
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs"><div className="font-black text-slate-900" data-testid="delete-code">{item.code}</div><div className="text-slate-600">{item.name}</div></div>
        <ul className="text-[11px] text-slate-600 space-y-1 list-disc pl-4">
          <li>{t(T.selectors)}</li>
          <li>{tx('No se borra ningún dato y el número queda reservado (no se puede reutilizar).', 'No data is erased and the number stays reserved (it cannot be reused).')}</li>
          <li>{t(T.history)}</li>
        </ul>
        <label className="block text-xs text-slate-700"><span className="block text-[11px] font-bold">{t(T.confirm)}</span>
          <input type="text" data-testid="delete-confirm-code" autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)} maxLength={80} className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-rose-500/30" /></label>
        <label className="block text-xs text-slate-700"><span className="block text-[11px] font-bold">{tx('Motivo (opcional)', 'Reason (optional)')}</span>
          <input type="text" data-testid="delete-reason" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg outline-none" /></label>
      </>}
      {fail && <div role="alert" data-testid="delete-error" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 space-y-2">
        <p className="flex gap-2"><AlertCircle className="w-4 h-4 shrink-0" /><span>{fail.text}</span></p>
        {fail.history?.length > 0 && <ul className="list-disc pl-6 text-[11px]">{fail.history.map(h => <li key={h.source}>{h.label}: <strong>{h.count}</strong></li>)}</ul>}
        {fail.history && <div className="text-[11px] font-bold"><button type="button" data-testid="delete-open-record" onClick={() => onOpenRecord(recordId)} className="px-3 py-1.5 bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 font-bold text-[11px] rounded-lg">{tx('Abrir ficha para cambiarlo a «Inactivo»', 'Open record to set it «Inactive»')}</button></div>}
      </div>}
      <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100 text-xs font-bold">
        <button type="button" disabled={busy} onClick={onClose} className="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs rounded-xl">{tx('Cancelar', 'Cancel')}</button>
        <button type="submit" data-testid="delete-submit" disabled={!matches || busy} className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs rounded-xl flex items-center gap-1.5">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}{t(T.title)}</button>
      </div>
    </form>
  </div>;
}
