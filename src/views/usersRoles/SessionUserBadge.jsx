import React, { useEffect, useState } from 'react';
import { initials } from './model.mjs';
import { photoUrl } from './api';

// Barra lateral, debajo del logotipo y el nombre del sistema: fotografía (o iniciales) de la persona que inició sesión.
// La imagen es privada (GET /api/v1/users/{id}/photo, solo la propia persona o un Master Admin); si no está disponible, iniciales.
export function SessionUserBadge({ user, open = true, language = 'es' }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [user?.id, user?.version, user?.photo]);
  if (!user) return null;
  const showPhoto = user.photo && user.id && !failed;
  return <div data-testid="session-user" className={`px-4 py-3 border-b border-slate-700/40 flex items-center gap-3 shrink-0 ${open ? '' : 'justify-center'}`} title={`${user.nombre || ''} · ${user.rol || ''}`}>
    <div className="w-9 h-9 rounded-full bg-white/10 ring-1 ring-white/25 overflow-hidden flex items-center justify-center text-[11px] font-black text-white shrink-0">
      {showPhoto ? <img data-testid="session-user-photo" src={photoUrl(user.id, user.version)} alt={language === 'es' ? 'Tu fotografía' : 'Your photo'} onError={() => setFailed(true)} className="w-full h-full object-cover" /> : initials(user.nombre || user.usuario || '')}
    </div>
    {open && <div className="min-w-0"><p className="text-xs font-bold text-white leading-tight truncate">{user.nombre}</p><p className="text-[10px] text-slate-300 leading-tight truncate">{user.rol}</p></div>}
  </div>;
}
