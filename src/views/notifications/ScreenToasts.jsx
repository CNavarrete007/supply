import React from 'react';
import { createPortal } from 'react-dom';

// Avisos de pantalla (17 dic 2026, «solo lo necesario»): los mensajes que una pantalla muestra al usuario (onNotify) aparecen un
// momento en la esquina y desaparecen solos. No se guardan en MariaDB ni cuentan en la campana: la campana solo notifica los
// registros que el servidor guardó (tus altas, cambios y eliminaciones) y los avisos de flujo dirigidos a ti.
const TONES = {
  success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  error: 'border-rose-200 bg-rose-50 text-rose-900',
  info: 'border-slate-200 bg-white text-slate-800',
};
const ICONS = { success: '✅', warning: '⚠️', error: '⛔', info: 'ℹ️' };

export function ScreenToasts({ toasts = [], onClose, language = 'es' }) {
  if (!toasts.length || typeof document === 'undefined') return null;
  const es = language !== 'en';
  return createPortal(
    <div data-testid="screen-toasts" className="fixed top-20 right-4 z-[60] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 pointer-events-none">
      {toasts.map(t => (
        <div key={t.id} data-testid="screen-toast" data-kind={t.kind} role={t.kind === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto rounded-2xl border px-4 py-3 shadow-xl ${TONES[t.kind] || TONES.info}`}>
          <div className="flex items-start gap-3">
            <span className="text-base leading-none" aria-hidden="true">{ICONS[t.kind] || ICONS.info}</span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-extrabold leading-snug break-words">{t.title}</p>
              {t.desc && <p className="mt-0.5 text-[11px] font-medium leading-snug break-words opacity-90">{t.desc}</p>}
            </div>
            <button type="button" data-testid="screen-toast-close" onClick={() => onClose && onClose(t.id)}
              aria-label={es ? 'Cerrar aviso' : 'Close notice'} title={es ? 'Cerrar aviso' : 'Close notice'}
              className="shrink-0 rounded-lg px-1.5 text-base leading-none opacity-60 hover:opacity-100 hover:bg-black/5 cursor-pointer">×</button>
          </div>
        </div>
      ))}
    </div>,
    document.body,
  );
}
