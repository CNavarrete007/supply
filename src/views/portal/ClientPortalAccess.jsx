// Portal del Cliente · ACCESO DEL CLIENTE con número de cliente y clave generada por el sistema (Clientes, tarjeta 1).
// - Comprueba la sesión del portal (cookie HttpOnly «sf_portal», 8 h) y, si existe, muestra la vista del cliente en solo lectura.
// - Inicio de sesión: POST /api/v1/portal/client/login con CSRF; el servidor valida la clave (Argon2id), limita a 5 intentos
//   fallidos por 15 minutos y responde un mensaje genérico. La clave solo viaja en esa petición: se borra del campo en cada intento
//   y nunca se guarda en el navegador ni se escribe en la consola.
// - Cerrar sesión: POST /api/v1/portal/client/logout (revoca la sesión en el servidor y borra la cookie).
// Se usa en la dirección pública /portal (main.jsx) y dentro de la pestaña interna «Portal del Cliente» (CustomerPortal).
// - Dentro de la pestaña interna (embedded) la vista del cliente NO se abre en el módulo (17 dic 2026, pedido del usuario): al
//   validar la clave se abre /portal en otra pestaña del navegador (la cookie del portal es del mismo sitio, así que entra con la
//   sesión recién creada) y el módulo muestra «abierto en otra pestaña» con «Abrir portal en otra pestaña» y «Cerrar sesión del
//   cliente». Si el navegador bloquea la pestaña nueva, el botón (un enlace normal) la abre. Al volver al módulo se comprueba si la
//   sesión sigue activa (p. ej., el cliente la cerró en la otra pestaña).
// - La pestaña que abre el módulo es /portal?origen=sistema: su «Cerrar sesión» cierra la sesión del cliente y la pestaña SE CIERRA,
//   así el navegador vuelve a la pestaña del sistema que la abrió; el módulo se entera al instante (aviso entre pestañas) y regresa
//   al formulario (21 dic 2026, pedido del usuario). Si el navegador no deja cerrarla, va al inicio del sistema (/), como antes.
//   Al abrir el módulo, mientras se comprueba la sesión, no se muestra la tarjeta (21 dic 2026). Si el cliente entró desde la
//   pestaña «Portal del cliente» de la pantalla de inicio
//   de sesión del sistema (/portal?origen=login; 21 dic 2026, pedido del usuario), regresa a esa pantalla (/?acceso=cliente).
//   Quien entra directo a /portal (el cliente) se queda en la pantalla de acceso.
import React, { useEffect, useState } from 'react';
import { Lock, KeyRound, Info, LogIn, ExternalLink, LogOut, CheckCircle2 } from 'lucide-react';
import ClientPortal from '../ClientPortal';
import {
  clientSession, clientLogin, clientLogout, PORTAL_FROM_SYSTEM_PATH, portalReturnPath, forgetSystemOrigin, portalClosesOnSignOut,
  announcePortalSignedOut, onPortalSignedOut,
} from './api';

// Tiempo para que el navegador cierre la pestaña antes de usar el respaldo (ir al inicio del sistema).
const CLOSE_FALLBACK_MS = 400;

// Abre /portal en otra pestaña. Sin «noopener» en window.open para saber si el navegador la bloqueó (con «noopener» siempre
// devuelve null); se corta el vínculo con esta pestaña en cuanto se abre.
function openPortalTab() {
  let w = null;
  try { w = window.open(PORTAL_FROM_SYSTEM_PATH, '_blank'); } catch { w = null; }
  if (w) { try { w.opener = null; } catch { /* sin acceso: no importa */ } }
  return !!w;
}

const TEXT = {
  es: {
    title: 'Portal de seguimiento del cliente',
    subtitle: 'Consulta de forma segura y únicamente en modo lectura el avance de tus solicitudes, órdenes, recepciones, entregas y facturas.',
    clientLabel: 'Número de cliente',
    clientPlaceholder: 'Ingresa tu número de cliente',
    keyLabel: 'Clave de acceso',
    keyPlaceholder: 'Ej. ABCD-EFGH-JKMN',
    submit: 'Ingresar a mi proceso',
    submitting: 'Verificando...',
    checking: 'Comprobando sesión segura...',
    restrictedTitle: 'Acceso restringido:',
    restrictedDesc: 'el portal no permite modificar registros ni consultar información de otros clientes.',
    keyHelp: 'La clave la genera el sistema y te la entrega tu contacto de compras. Si la perdiste, pide una nueva: la anterior deja de funcionar.',
    missing: 'Escribe tu número de cliente y tu clave de acceso.',
    signedOut: 'Cerraste tu sesión.',
    expired: 'Tu sesión terminó. Inicia sesión de nuevo.',
    badge: 'Acceso seguro de clientes',
    lang: 'EN',
    handoffTitle: 'Portal del cliente abierto en otra pestaña',
    handoffPending: 'La sesión del cliente está activa en este navegador.',
    handoffDesc: 'La sesión del cliente es independiente de tu sesión de SupplyFlow y dura 8 horas. Ciérrala al terminar.',
    handoffBlocked: 'El navegador bloqueó la pestaña nueva. Usa «Abrir portal en otra pestaña».',
    openTab: 'Abrir portal en otra pestaña',
    signOutClient: 'Cerrar sesión del cliente',
    leaving: 'Sesión cerrada. Regresando al sistema…',
    leavingLogin: 'Sesión cerrada. Regresando al inicio de sesión…',
    otherTabEnded: 'La sesión del cliente ya no está activa (se cerró en la otra pestaña o terminó).',
    tabSignedOut: 'Se cerró la sesión del cliente en la pestaña del portal.',
  },
  en: {
    title: 'Customer Tracking Portal',
    subtitle: 'Securely view in read-only mode the status of your requests, orders, receipts, deliveries, and invoices.',
    clientLabel: 'Customer number',
    clientPlaceholder: 'Enter your customer number',
    keyLabel: 'Access key',
    keyPlaceholder: 'e.g. ABCD-EFGH-JKMN',
    submit: 'Access my process',
    submitting: 'Verifying...',
    checking: 'Checking secure session...',
    restrictedTitle: 'Restricted access:',
    restrictedDesc: 'the portal does not allow modifying records or viewing other customers\' information.',
    keyHelp: 'The key is generated by the system and given to you by your purchasing contact. If you lost it, ask for a new one: the previous one stops working.',
    missing: 'Enter your customer number and access key.',
    signedOut: 'You signed out.',
    expired: 'Your session ended. Please sign in again.',
    badge: 'Secure client access',
    lang: 'ES',
    handoffTitle: 'Client portal opened in another tab',
    handoffPending: 'The client session is active in this browser.',
    handoffDesc: 'The client session is separate from your SupplyFlow session and lasts 8 hours. Sign it out when you finish.',
    handoffBlocked: 'The browser blocked the new tab. Use «Open portal in another tab».',
    openTab: 'Open portal in another tab',
    signOutClient: 'Sign out client',
    leaving: 'Signed out. Returning to the system…',
    leavingLogin: 'Signed out. Returning to the sign-in page…',
    otherTabEnded: 'The client session is no longer active (it was closed in the other tab or ended).',
    tabSignedOut: 'The client session was signed out in the portal tab.',
  },
};

// fromSystem: origen de la pestaña ('sistema' | 'login' | null; ver takeSystemOrigin en ./api).
export default function ClientPortalAccess({ lang: initialLang = 'es', embedded = false, fromSystem = null }) {
  const [lang, setLang] = useState(initialLang === 'en' ? 'en' : 'es');
  const t = TEXT[lang];
  const [state, setState] = useState({ status: 'checking', client: null }); // checking | signed-out | signed-in | leaving
  const [clientNumber, setClientNumber] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { tone: 'error'|'info', text }
  const [opened, setOpened] = useState(null); // embedded: true = pestaña abierta, false = bloqueada, null = sesión previa

  useEffect(() => {
    const c = new AbortController();
    clientSession(c.signal).then(s => {
      if (!c.signal.aborted) setState(s ? { status: 'signed-in', client: s.client } : { status: 'signed-out', client: null });
    }).catch(e => {
      if (c.signal.aborted) return;
      setState({ status: 'signed-out', client: null });
      setMessage({ tone: 'error', text: e.message });
    });
    return () => c.abort();
  }, []);

  // Pestaña interna con la sesión del cliente abierta en otra pestaña: al volver, comprobar si sigue activa.
  const handoff = embedded && state.status === 'signed-in';
  useEffect(() => {
    if (!handoff) return undefined;
    let busyCheck = false;
    const recheck = () => {
      if (busyCheck || document.visibilityState === 'hidden') return;
      busyCheck = true;
      clientSession().then(s => {
        if (!s) { setState({ status: 'signed-out', client: null }); setOpened(null); setMessage({ tone: 'info', text: t.otherTabEnded }); }
      }).catch(() => { /* error de red: se conserva el aviso actual */ }).finally(() => { busyCheck = false; });
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => { window.removeEventListener('focus', recheck); document.removeEventListener('visibilitychange', recheck); };
  }, [handoff, t.otherTabEnded]);

  // Módulo interno: la pestaña del portal avisa en cuanto cierra la sesión del cliente → de vuelta al formulario sin esperar.
  useEffect(() => {
    if (!embedded) return undefined;
    return onPortalSignedOut(() => {
      setState(prev => (prev.status === 'signed-in' || prev.status === 'checking' ? { status: 'signed-out', client: null } : prev));
      setOpened(null);
      setMessage({ tone: 'info', text: TEXT[lang].tabSignedOut });
    });
  }, [embedded, lang]);

  const submit = async e => {
    e.preventDefault();
    if (busy) return;
    const code = clientNumber.trim();
    const key = accessKey;
    setAccessKey(''); // la clave nunca se conserva en pantalla después de un intento
    if (!code || !key.trim()) { setMessage({ tone: 'error', text: t.missing }); return; }
    setBusy(true); setMessage(null);
    try {
      const r = await clientLogin(code, key);
      if (embedded) { setOpened(openPortalTab()); setClientNumber(''); }
      setState({ status: 'signed-in', client: r.client });
    } catch (err) {
      setMessage({ tone: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    try {
      await clientLogout();
      announcePortalSignedOut();
      // Pestaña abierta desde el sistema (módulo o pantalla de inicio de sesión): con la sesión del cliente ya cerrada en el
      // servidor, regresa a donde empezó. Desde el módulo, la pestaña se cierra (el navegador vuelve a la del sistema); si el
      // navegador no lo permite, va al inicio del sistema.
      const back = embedded ? null : portalReturnPath(fromSystem);
      if (back) {
        forgetSystemOrigin();
        setState({ status: 'leaving', client: null });
        if (portalClosesOnSignOut(fromSystem)) {
          try { window.close(); } catch { /* el navegador no la deja cerrar: respaldo abajo */ }
          window.setTimeout(() => { if (!window.closed) window.location.replace(back); }, CLOSE_FALLBACK_MS);
          return;
        }
        window.location.replace(back);
        return;
      }
      setMessage({ tone: 'info', text: t.signedOut });
    } catch (err) { setMessage({ tone: 'error', text: err.message }); }
    setState({ status: 'signed-out', client: null });
    setOpened(null);
  };
  const sessionEnded = () => { setState({ status: 'signed-out', client: null }); setMessage({ tone: 'info', text: t.expired }); };

  // Transiciones sin la tarjeta del portal (21 dic 2026, pedido del usuario): solo el fondo oscuro del sistema, con el aviso solo
  // para lectores de pantalla.
  //  - leaving: cerrada la sesión, la pestaña se va al sistema o al inicio de sesión.
  //  - arriving: la pestaña viene del sistema (inicio de sesión o módulo) y se comprueba la sesión del portal antes de mostrar la
  //    vista del cliente. Quien entra directo a /portal sí ve la tarjeta mientras se comprueba (es su pantalla de acceso).
  if (state.status === 'leaving' || (state.status === 'checking' && fromSystem && !embedded)) {
    const leaving = state.status === 'leaving';
    return (
      <div data-testid={leaving ? 'portal-leaving' : 'portal-arriving'} role="status" className="min-h-screen bg-slate-950">
        <span className="sr-only">{leaving ? (fromSystem === 'login' ? t.leavingLogin : t.leaving) : t.checking}</span>
      </div>
    );
  }
  // Módulo interno: mientras se comprueba la sesión, solo el espacio de la pestaña (sin la tarjeta; 21 dic 2026, pedido del usuario).
  if (state.status === 'checking' && embedded) {
    return (
      <div data-testid="portal-module-checking" role="status" className="w-full min-h-[calc(100vh-5rem)]">
        <span className="sr-only">{t.checking}</span>
      </div>
    );
  }
  if (state.status === 'signed-in' && !embedded) {
    return <ClientPortal mode="client" lang={lang} onExit={signOut} onSessionEnd={sessionEnded} />;
  }
  const client = state.client || {};

  const card = (
    <div data-testid="portal-login" className="w-full max-w-xl bg-white rounded-3xl shadow-2xl shadow-slate-200/60 border border-slate-100 p-8 sm:p-10 md:p-14 text-center">
      <div className="flex justify-between items-start mb-2 text-[11px] font-bold">
        <span />
        <button type="button" onClick={() => setLang(l => (l === 'es' ? 'en' : 'es'))} className="text-[11px] font-bold text-slate-500 hover:text-slate-800 px-2 py-1 rounded-lg border border-slate-200 cursor-pointer">{t.lang}</button>
      </div>
      <div className="flex justify-center mb-7">
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-amber-400 p-0.5 shadow-md flex items-center justify-center">
          <div className="w-full h-full bg-gradient-to-tr from-blue-600 to-indigo-500 rounded-[14px] flex items-center justify-center">
            <Lock className="w-8 h-8 text-amber-300 fill-amber-300/20 stroke-[2.5]" />
          </div>
        </div>
      </div>
      <span data-testid="portal-access-badge" className="inline-block mb-4 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">{t.badge}</span>
      <h2 className="text-2xl font-black text-slate-800 tracking-tight mb-3">{t.title}</h2>
      <p className="text-sm text-slate-500 leading-relaxed mb-8 px-2 sm:px-4">{t.subtitle}</p>

      {state.status === 'checking' ? (
        <p role="status" data-testid="portal-checking" className="text-sm text-slate-500">{t.checking}</p>
      ) : handoff ? (
        <div data-testid="portal-handoff" className="text-left space-y-4">
          <div className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="min-w-0 text-xs text-emerald-900 leading-relaxed">
              <p className="font-extrabold text-sm">{opened === null ? t.handoffPending : t.handoffTitle}</p>
              <p data-testid="portal-handoff-client" className="mt-1 font-bold break-words">{client.code}{client.name ? ` · ${client.name}` : ''}</p>
              <p className="mt-1">{t.handoffDesc}</p>
            </div>
          </div>
          {opened === false && (
            <p role="alert" data-testid="portal-handoff-blocked" className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs font-semibold">{t.handoffBlocked}</p>
          )}
          <div className="flex flex-col sm:flex-row gap-3 text-sm font-semibold">
            <a href={PORTAL_FROM_SYSTEM_PATH} target="_blank" rel="noopener noreferrer" data-testid="portal-handoff-open" onClick={() => setOpened(true)}
              className="flex-1 py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2">
              <ExternalLink className="w-4 h-4" />{t.openTab}
            </a>
            <button type="button" data-testid="portal-handoff-signout" onClick={signOut}
              className="flex-1 py-3 px-4 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 flex items-center justify-center gap-2 cursor-pointer">
              <LogOut className="w-4 h-4" /><span>{t.signOutClient}</span>
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5 text-left" noValidate>
          <div>
            <label htmlFor="portal-client" className="block text-xs font-bold text-slate-700 mb-1.5 ml-1">{t.clientLabel}</label>
            <input id="portal-client" data-testid="portal-client" type="text" autoComplete="username" maxLength={80} value={clientNumber}
              onChange={e => setClientNumber(e.target.value)} placeholder={t.clientPlaceholder}
              className="w-full px-4 py-3 text-sm bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/80 focus:border-blue-500 outline-none placeholder:text-slate-400 text-slate-700" />
          </div>
          <div>
            <label htmlFor="portal-key" className="block text-xs font-bold text-slate-700 mb-1.5 ml-1">{t.keyLabel}</label>
            <input id="portal-key" data-testid="portal-key" type="password" autoComplete="current-password" maxLength={64} value={accessKey}
              onChange={e => setAccessKey(e.target.value)} placeholder={t.keyPlaceholder}
              className="w-full px-4 py-3 text-sm bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/80 focus:border-blue-500 outline-none placeholder:text-slate-400 text-slate-700 tracking-wider" />
            <p className="mt-1.5 ml-1 text-[11px] text-slate-500 leading-relaxed">{t.keyHelp}</p>
          </div>
          <button type="submit" data-testid="portal-submit" disabled={busy}
            className="w-full py-3.5 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:opacity-60 disabled:cursor-wait text-white font-semibold text-sm rounded-xl shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2 mt-6 cursor-pointer">
            {busy ? <LogIn className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
            <span>{busy ? t.submitting : t.submit}</span>
          </button>
        </form>
      )}

      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'} data-testid="portal-access-message"
          className={`mt-5 p-3 rounded-xl border text-left text-xs font-semibold ${message.tone === 'error' ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-blue-200 bg-blue-50 text-blue-900'}`}>
          {message.text}
        </p>
      )}

      <div className="mt-8 p-4 bg-blue-50/60 border-l-4 border-blue-600 rounded-r-xl flex items-center gap-3 text-left">
        <Info className="w-5 h-5 text-blue-600 shrink-0" />
        <p className="text-xs text-slate-600 leading-relaxed"><strong className="text-slate-800 font-bold">{t.restrictedTitle}</strong> {t.restrictedDesc}</p>
      </div>
    </div>
  );

  if (embedded) return <div className="w-full min-h-[calc(100vh-5rem)] flex items-center justify-center p-4 sm:p-6">{card}</div>;
  return (
    <div className="min-h-screen bg-[#f4f6f8] flex flex-col">
      <header className="bg-[#0b1b3d] text-white px-4 sm:px-6 py-3 flex items-center gap-3 shadow">
        <img src="/image_923273.svg" alt="Logo Grupo Gerez" className="w-9 h-9 object-contain rounded-lg shrink-0" />
        <div>
          <p className="text-sm font-black tracking-wider leading-tight">GRUPO GEREZ</p>
          <p className="text-[9px] font-semibold text-slate-300 leading-tight">Customs &amp; Logistics Worldwide</p>
        </div>
      </header>
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">{card}</main>
    </div>
  );
}
