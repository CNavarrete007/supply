import React, { useEffect, useState } from 'react';
import { serviceWriteStatus } from './api';
import { serviceNotice } from './writeStatus.mjs';

// Aviso al abrir las pantallas que guardan (paso 3 de «+ Nueva solicitud» y «Nuevo servicio») cuando el guardado no está habilitado.
export function ServiceWriteStatus({ en = false, className = '' }) {
  const [status, setStatus] = useState(null);
  useEffect(() => { let alive = true; serviceWriteStatus().then(s => { if (alive) setStatus(s); }); return () => { alive = false; }; }, []);
  const n = serviceNotice(status, en);
  if (!n) return null;
  return <div role="alert" data-testid="service-write-status" data-code={n.code} className={`p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-start gap-2.5 ${className}`}>
    <span aria-hidden="true" className="text-base leading-none">⚠️</span>
    <div className="space-y-1"><p className="font-bold">{n.title}</p><p>{n.text}</p>{n.action && <p className="text-amber-800">{n.action}</p>}</div>
  </div>;
}
