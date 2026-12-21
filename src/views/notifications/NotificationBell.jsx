import React, { useEffect, useRef, useState } from 'react';
import { getNotifications, getPulse, getWriteStatus, markRead, onOtherTabs } from './api';
import { actionKind, actionKindClass, actionKindLabel, applyRead, badgeCount, badgeText, entityLabel, entityModule, groupByDay, isSessionNotice, noticeOrigin, noticeTone, originText, timeText } from './model.mjs';

const PAGE = 10;
/**
 * Pulso mientras la pestaña está visible (campana en tiempo real, 17 dic 2026): una consulta mínima cada 3 s; la lista se vuelve a
 * pedir solo cuando cambia. Además se refresca al instante al guardar un aviso o una petición, en las demás pestañas, al abrirla y
 * al volver a la pestaña.
 */
const PULSE_MS = 3000;

/**
 * Campana de notificaciones: lee de MariaDB las notificaciones del usuario en sesión (GET /api/v1/notifications). Desde el 17 dic
 * 2026 «Marcar leída» / «Marcar todas como leídas» se guardan en MariaDB (cuenta notifywrite).
 *
 * Solo lo necesario (17 dic 2026): muestra únicamente eventos guardados por el servidor — lo que guardaste, diste de alta o eliminaste
 * (action.*) y los avisos de flujo dirigidos a ti. Los mensajes de las pantallas son avisos temporales en la esquina (ScreenToasts) y
 * cambiar de pestaña o tarjeta no notifica nada.
 *
 * Solo registrar, actualizar y eliminar (21 dic 2026, pedido del usuario): cada notificación de una petición lleva su tipo (Registro,
 * Actualización o Eliminación) y su módulo; autorizar, revisar, emitir, enviar, decidir, cancelar, la clave del portal, bloquear o
 * activar usuarios y cambiar la contraseña ya no notifican (siguen mostrando su aviso temporal en la esquina).
 */
export function NotificationBell({ language = 'es', onNavigate }) {
  const es = language === 'es';
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('all');
  const [tick, setTick] = useState(0);
  const [state, setState] = useState({ status: 'loading', items: [], total: 0, page: 1, summary: { total: 0, unread: 0 }, error: null, more: false });
  const [write, setWrite] = useState({ enabled: false, code: null, checked: false });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const wrap = useRef(null);
  const pulse = useRef(null);
  const shown = useRef(null); // resumen que se está mostrando: el pulso lo compara con el del servidor
  const refresh = () => setTick(t => t + 1);
  useEffect(() => { shown.current = state.status === 'ready' ? state.summary : null; }, [state.status, state.summary]);

  // Primera página (al montar, al cambiar el filtro, al abrir, al guardar un aviso o una petición y cuando cambia el pulso).
  useEffect(() => {
    const c = new AbortController();
    setState(s => ({ ...s, status: s.items.length ? s.status : 'loading', error: null }));
    getNotifications({ status: filter, page: 1, page_size: PAGE }, c.signal)
      .then(d => { if (!c.signal.aborted) setState({ status: 'ready', items: d.items, total: d.total, page: 1, summary: d.summary, error: null, more: false }); })
      .catch(e => { if (!c.signal.aborted && e.name !== 'AbortError') setState(s => ({ ...s, status: 'error', error: e })); });
    return () => c.abort();
  }, [filter, tick]);

  // ¿Está habilitado el guardado en este equipo? (diagnóstico de solo lectura; se repite al cambiar de usuario).
  useEffect(() => {
    let alive = true;
    const check = () => getWriteStatus()
      .then(d => { if (alive) setWrite({ enabled: !!d.enabled, code: d.code || null, checked: true }); })
      .catch(e => { if (alive) setWrite({ enabled: false, code: e.code || null, checked: true }); });
    check();
    window.addEventListener('sf-session-user-changed', check);
    return () => { alive = false; window.removeEventListener('sf-session-user-changed', check); };
  }, []);

  useEffect(() => {
    // Pulso cada 3 s con la pestaña visible: si cambió el total, las no leídas o la más reciente, se vuelve a pedir la lista. También
    // si lo que se muestra no coincide con el servidor (p. ej. otra sesión marcó todo como leído antes del primer pulso).
    let polling = false;
    const id = setInterval(() => {
      if (document.hidden || polling) return;
      polling = true;
      getPulse()
        .then(p => {
          const sig = `${p.summary?.total}|${p.summary?.unread}|${p.latest || ''}`;
          const s = shown.current;
          const stale = !!s && (s.total !== p.summary?.total || s.unread !== p.summary?.unread);
          if ((pulse.current !== null && pulse.current !== sig) || stale) refresh();
          pulse.current = sig;
        })
        .catch(() => { /* sin sesión o sin conexión: se reintenta en el siguiente pulso */ })
        .finally(() => { polling = false; });
    }, PULSE_MS);
    const visible = () => { if (!document.hidden) refresh(); };
    // Un aviso recién guardado aparece al instante con el resumen del servidor; luego se confirma con una consulta.
    const changed = e => {
      const { notification, summary, read } = e.detail || {};
      setState(s => {
        let items = s.items;
        let total = s.total;
        if (notification && !items.some(n => n.id === notification.id)) {
          items = [{ ...notification, sender_name: null, entity: null }, ...items];
          total += 1;
        }
        if (read) items = applyRead(items, read, null);
        return { ...s, items, total, summary: summary || s.summary };
      });
      refresh();
    };
    const stop = onOtherTabs(refresh);
    window.addEventListener('sf-notifications-changed', changed);
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearInterval(id); stop();
      window.removeEventListener('sf-notifications-changed', changed);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const close = e => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false); };
    const esc = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const loadMore = () => {
    const next = state.page + 1;
    setState(s => ({ ...s, more: true }));
    getNotifications({ status: filter, page: next, page_size: PAGE })
      .then(d => setState(s => ({ ...s, items: [...s.items, ...d.items.filter(n => !s.items.some(x => x.id === n.id))], total: d.total, page: next, summary: d.summary, more: false })))
      .catch(e => setState(s => ({ ...s, more: false, error: e })));
  };

  /** Marca como leídas en MariaDB (ids o 'all'); la lista cambia al instante y se revierte si el servidor no lo guardó. */
  const read = async ids => {
    if (!write.enabled || busy) return;
    const before = state;
    const pending = ids === 'all' ? state.items.filter(n => !n.is_read).length : state.items.filter(n => !n.is_read && ids.includes(n.id)).length;
    setActionError(''); setBusy(true);
    setState(s => ({ ...s, items: applyRead(s.items, ids, null), summary: { ...s.summary, unread: ids === 'all' ? 0 : Math.max(0, s.summary.unread - pending) } }));
    try {
      const r = await markRead(ids === 'all' ? { all: true } : { ids });
      setState(s => ({ ...s, summary: r.summary }));
    } catch (e) {
      setState(before);
      setActionError(e.message || (es ? 'No se pudo marcar como leída.' : 'Could not mark as read.'));
    } finally {
      setBusy(false);
    }
  };

  const markAll = () => {
    if (write.enabled && state.summary.unread > 0) read('all');
  };

  const toggle = () => { setOpen(o => { if (!o) refresh(); return !o; }); };
  const go = n => {
    const tab = entityModule(n.entity);
    if (!tab || !onNavigate) return;
    if (!n.is_read) read([n.id]);
    onNavigate(tab); setOpen(false);
  };
  const count = badgeCount(state.summary.unread);
  const anyUnread = write.enabled && state.summary.unread > 0;

  return (
    <div className="relative" ref={wrap}>
      <button
        type="button"
        data-testid="nb-button"
        onClick={toggle}
        aria-expanded={open}
        className="w-11 h-11 bg-white rounded-2xl border border-blue-100 flex items-center justify-center shadow-2xs hover:bg-slate-50 transition cursor-pointer"
        title={es ? `Notificaciones: ${count} sin leer` : `Notifications: ${count} unread`}
      >
        <span className="text-xl select-none">🔔</span>
      </button>
      {count > 0 && (
        <span data-testid="nb-badge" className="absolute -top-1.5 -right-1.5 bg-[#5b6e82] text-white text-[11px] font-black rounded-full min-w-5 h-5 px-1 flex items-center justify-center shadow-xs border-2 border-[#f0f4f8]">
          {badgeText(count)}
        </span>
      )}

      {open && (
        <div data-testid="nb-panel" className="absolute right-0 mt-2 w-96 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-xl border border-slate-200 p-3 z-50 text-left">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2 mb-2">
            <div className="min-w-0">
              <h3 className="text-xs font-black text-slate-800">{es ? 'Notificaciones' : 'Notifications'}</h3>
              <span data-testid="nb-summary" className="text-[10px] text-slate-500 font-bold">
                {state.status === 'ready' || state.items.length
                  ? (es ? `${state.summary.unread} sin leer · ${state.summary.total} en total` : `${state.summary.unread} unread · ${state.summary.total} total`)
                  : ''}
              </span>
            </div>
            {anyUnread && (
              <button type="button" data-testid="nb-read-all" disabled={busy} onClick={markAll} className="shrink-0 text-blue-600 hover:underline disabled:opacity-50 cursor-pointer">
                <span className="text-[10px] font-extrabold">{es ? 'Marcar todas como leídas' : 'Mark all as read'}</span>
              </button>
            )}
          </div>

          <div className="flex gap-1.5 mb-2">
            {[['all', es ? 'Todas' : 'All', state.summary.total], ['unread', es ? 'No leídas' : 'Unread', state.summary.unread]].map(([k, label, n]) => (
              <button
                key={k}
                type="button"
                data-testid={`nb-filter-${k}`}
                onClick={() => setFilter(k)}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold border cursor-pointer ${filter === k ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
              >
                <span className="text-[10px] font-extrabold">{label} ({n})</span>
              </button>
            ))}
          </div>

          {actionError && (
            <p data-testid="nb-action-error" role="alert" className="mb-2 p-2 rounded-xl border border-rose-200 bg-rose-50 text-[11px] text-rose-800">{actionError}</p>
          )}

          <div className="max-h-72 overflow-y-auto space-y-2 custom-scrollbar">
            {state.status === 'loading' && !state.items.length && (
              <p data-testid="nb-status" className="text-xs text-center text-slate-400 py-4">{es ? 'Cargando notificaciones...' : 'Loading notifications...'}</p>
            )}
            {state.status === 'error' && (
              <div data-testid="nb-status" role="alert" className="p-2 rounded-xl border border-rose-200 bg-rose-50 text-[11px] text-rose-800">
                {state.error?.message || (es ? 'No se pudieron leer las notificaciones.' : 'Notifications could not be read.')}
                {state.error?.status !== 401 && (
                  <button type="button" onClick={refresh} className="ml-2 underline cursor-pointer"><span className="text-[11px] font-extrabold">{es ? 'Reintentar' : 'Retry'}</span></button>
                )}
              </div>
            )}
            {state.status === 'ready' && !state.items.length && (
              <p data-testid="nb-status" className="text-xs text-center text-slate-400 py-4">
                {filter === 'unread' ? (es ? 'No tienes notificaciones sin leer' : 'No unread notifications') : (es ? 'No hay notificaciones' : 'No notifications')}
              </p>
            )}
            {groupByDay(state.items, es).map(g => (
              <div key={g.key} data-testid="nb-day" data-day={g.key} className="space-y-2">
                <span data-testid="nb-day-label" className="block pt-1 text-[10px] font-black uppercase tracking-wide text-slate-400">{g.label}</span>
                {g.items.map(n => (
                  <div
                    key={n.id}
                    data-testid="nb-item"
                    data-read={n.is_read ? '1' : '0'}
                    data-kind={noticeOrigin(n)}
                    data-action={actionKind(n) || ''}
                    className={`p-2 rounded-xl border ${n.is_read ? 'bg-slate-50 border-slate-100 opacity-75' : 'bg-blue-50/50 border-blue-100'}`}
                  >
                    <div className="flex justify-between items-start gap-2">
                      <p className="text-xs font-bold text-slate-800">
                        {isSessionNotice(n) || noticeOrigin(n) === 'action'
                          ? <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle ${noticeTone(n)} ${n.is_read ? 'opacity-40' : ''}`} />
                          : !n.is_read && <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-600 mr-1.5 align-middle" />}
                        {actionKind(n) && (
                          <span data-testid="nb-kind" className={`inline-block mr-1.5 px-1.5 py-px rounded-md border text-[9px] font-extrabold uppercase tracking-wide align-middle ${actionKindClass(n)}`}>
                            {actionKindLabel(n, es)}
                          </span>
                        )}
                        {n.title}
                      </p>
                      <span className="text-[9px] text-slate-400 whitespace-nowrap">{timeText(n.created_at, es)}</span>
                    </div>
                    {n.message && <p className="text-[11px] text-slate-600 mt-0.5 whitespace-pre-line">{n.message}</p>}
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 mt-1">
                      <span data-testid="nb-origin" className="text-[10px] text-slate-400 whitespace-nowrap">
                        {originText(n, es)}
                      </span>
                      <span className="ml-auto flex items-center gap-2">
                        {!n.is_read && write.enabled && (
                          <button type="button" data-testid="nb-read" disabled={busy} onClick={() => read([n.id])} className="text-slate-500 hover:text-blue-600 hover:underline disabled:opacity-50 cursor-pointer whitespace-nowrap">
                            <span className="text-[10px] font-bold">{es ? 'Marcar leída' : 'Mark read'}</span>
                          </button>
                        )}
                        {n.entity && (entityModule(n.entity) ? (
                          <button type="button" data-testid="nb-entity" onClick={() => go(n)} className="text-[10px] font-extrabold text-blue-600 hover:underline cursor-pointer whitespace-nowrap">
                            <span className="text-[10px] font-extrabold">{entityLabel(n.entity, es)} →</span>
                          </button>
                        ) : (
                          <span className="text-[10px] font-bold text-slate-500">{entityLabel(n.entity, es)}</span>
                        ))}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ))}
            {state.items.length < state.total && (
              <button type="button" data-testid="nb-more" disabled={state.more} onClick={loadMore} className="w-full py-1.5 rounded-xl border border-slate-200 text-[11px] font-extrabold text-slate-600 hover:bg-slate-50 disabled:opacity-50 cursor-pointer">
                <span className="text-[11px] font-extrabold">{state.more ? (es ? 'Cargando...' : 'Loading...') : (es ? `Ver más (${state.items.length} de ${state.total})` : `Show more (${state.items.length} of ${state.total})`)}</span>
              </button>
            )}

          </div>

          <p data-testid="nb-note" className="mt-2 pt-2 border-t border-slate-100 text-[10px] text-slate-400 leading-snug">
            {write.enabled
              ? (es
                ? 'Solo se notifica al registrar, actualizar o eliminar en cada módulo (cada «Guardar» que cambia algo es una notificación) y los avisos de flujo dirigidos a ti. Autorizar, revisar, emitir, enviar, cancelar, la clave del portal, bloquear o activar usuarios, cambiar tu contraseña y cambiar de pestaña no notifican; un reintento o un guardado sin cambios tampoco. Solo tú ves tus notificaciones; llegan al instante.'
                : 'Only registering, updating or deleting in each module is notified (every “Save” that changes something is one notification), plus workflow notices addressed to you. Authorizing, reviewing, issuing, sending, cancelling, the portal key, blocking or activating users, changing your password and switching tabs are not; a retry or a save without changes is not either. Only you see your notifications; they arrive instantly.')
              : write.checked
                ? (es
                  ? 'El guardado de la campana no está disponible en este equipo: puedes consultar tus notificaciones, pero tus peticiones no generan notificación y no se pueden marcar como leídas. Para habilitarlo, contacta al administrador del sistema.'
                  : 'Saving in the notification bell is not available on this computer: you can browse your notifications, but your requests do not create notifications and they cannot be marked as read. Contact the system administrator to enable it.')
                : ''}
          </p>
        </div>
      )}
    </div>
  );
}

export default NotificationBell;
