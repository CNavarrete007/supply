import React, { useEffect, useState } from 'react';
import { loginWithPassword, changePassword } from '../apiAuth';
import { passwordProblem } from './usersRoles/accessModel.mjs';
import { clientLogin, PORTAL_FROM_LOGIN_PATH, loginOpensClientTab, clearLoginTabParam } from './portal/api';
import { 
  Lock, 
  User, 
  Building2, 
  ShieldCheck, 
  FileText, 
  Globe, 
  LogIn, 
  Search,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';

export function Login({ onLoginSuccess }) {
  // Estado para el idioma: 'es' | 'en'
  const [lang, setLang] = useState('es');

  // Estado para la pestaña activa: 'interno' | 'cliente'
  // Al volver del cierre de sesión del portal (/?acceso=cliente) se abre la pestaña «Portal del cliente» con el aviso.
  const [returnedFromPortal] = useState(loginOpensClientTab);
  const [activeTab, setActiveTab] = useState(returnedFromPortal ? 'cliente' : 'interno');
  useEffect(() => { if (returnedFromPortal) clearLoginTabParam(); }, [returnedFromPortal]);
  
  // Estados para el formulario de Acceso Interno
  const [usuario, setUsuario] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  // Cambio de contraseña (25 nov 2026): obligatorio al entrar con una contraseña temporal, o voluntario desde el enlace.
  const [pwChange, setPwChange] = useState(null); // { forced, email, current }
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwError, setPwError] = useState('');
  
  // Estados para el formulario del Portal del Cliente
  const [numeroCliente, setNumeroCliente] = useState('');
  const [claveAcceso, setClaveAcceso] = useState('');
  const [clientError, setClientError] = useState('');
  const [clientInfo, setClientInfo] = useState(returnedFromPortal);
  const [clientBusy, setClientBusy] = useState(false);

  const t = {
    es: {
      btnLang: 'English',

      subtitle: 'Customs & Logistics Worldwide',
      heroDesc: 'Acceso centralizado al sistema de operaciones aduanales y logística integral. El personal gestiona los expedientes y cada cliente consulta en tiempo real el estatus de sus pedimentos y despachos.',
      feature1: 'Inicio de sesión seguro para personal interno',
      feature2: 'Gestión de roles y permisos por departamento',
      feature3: 'Portal del cliente independiente y de solo lectura',
      feature4: 'Trazabilidad en tiempo real de trámites y pedimentos',
      copyright: `© ${new Date().getFullYear()} Trámites Aduanales Gerez S.C. Todos los derechos reservados.`,
  
      tabInternal: 'Acceso interno',
      tabClient: 'Portal del cliente',
      titleInternal: 'Iniciar sesión',
      descInternal: 'Ingresa con el usuario y contraseña asignados por la administración de Grupo Gerez.',
      lblUser: 'Usuario / correo',
      lblPass: 'Contraseña',
      phUser: 'usuario@grupogerez.com',
      phPass: 'Ingresa tu contraseña',
      btnSubmitInternal: 'Entrar a Grupo Gerez',
      // Aviso técnico oculto (21 dic 2026, pedido del usuario: sin detalles técnicos en la interfaz).
      // noteInternal: 'El acceso ahora se valida en el servidor. La administración de cuentas estará disponible en una fase posterior.',
      titleClient: 'Portal del cliente',
      descClient: 'Consulta exclusivamente el avance, la etapa actual y la información visible de tus trámites.',
      lblClientNum: 'Número de cliente',
      lblClientKey: 'Clave de acceso',
      phClientNum: 'Ingresa tu número de cliente',
      phClientKey: 'Ingresa tu clave de acceso',
      btnSubmitClient: 'Consultar mi estatus',
      btnSubmittingClient: 'Verificando...',
      clientSignedOut: 'Cerraste tu sesión del portal.',
      noteClientKey: 'La clave la genera el sistema y te la entrega tu contacto de compras. Si la perdiste, pide una nueva: la anterior deja de funcionar.',
      noteClientTitle: 'Vista de solo lectura:',
      noteClientDesc: 'El cliente no puede abrir catálogos, costos internos, proveedores, comparativos, usuarios ni configuraciones.',
      footer: 'Trámites Aduanales Gerez S.C.',
      alertFill: 'Por favor completa todos los campos.'
    },
    en: {
      btnLang: 'Español',

      subtitle: 'Customs & Logistics Worldwide',
      heroDesc: 'Centralized access to the customs operations and comprehensive logistics system. Staff manages files, and clients track the status of their customs clearance in real time.',
      feature1: 'Secure login for internal staff',
      feature2: 'Role and permission management by department',
      feature3: 'Independent read-only client portal',
      feature4: 'Real-time traceability of customs procedures',
      copyright: `© ${new Date().getFullYear()} Trámites Aduanales Gerez S.C. All rights reserved.`,
 
      tabInternal: 'Internal Access',
      tabClient: 'Client Portal',
      titleInternal: 'Sign In',
      descInternal: 'Log in with the username and password assigned by Grupo Gerez administration.',
      lblUser: 'Username / Email',
      lblPass: 'Password',
      phUser: 'user@grupogerez.com',
      phPass: 'Enter your password',
      btnSubmitInternal: 'Log in to Grupo Gerez',
      // noteInternal: 'Sign-in is now validated by the server. Account changes are disabled until the next stage.',
      titleClient: 'Client Portal',
      descClient: 'Exclusively check the status, current stage, and visible information of your procedures.',
      lblClientNum: 'Client Number',
      lblClientKey: 'Access Key',
      phClientNum: 'Enter your client number',
      phClientKey: 'Enter your access key',
      btnSubmitClient: 'Check My Status',
      btnSubmittingClient: 'Verifying...',
      clientSignedOut: 'You signed out of the portal.',
      noteClientKey: 'The key is generated by the system and given to you by your purchasing contact. If you lost it, ask for a new one: the previous one stops working.',
      noteClientTitle: 'Read-only view:',
      noteClientDesc: 'Clients cannot open catalogs, internal costs, suppliers, comparisons, users, or settings.',
      footer: 'Trámites Aduanales Gerez S.C.',
      alertFill: 'Please fill in all fields.'
    }
  };

  // Manejador del inicio de sesión interno
  const handleInternalSubmit = async (e) => {
    e.preventDefault();
    if (!usuario.trim() || !password) { setLoginError(t[lang].alertFill); return; }
    setLoginBusy(true);
    setLoginError('');
    try {
      const user = await loginWithPassword(usuario.trim(), password);
      setPassword('');
      if (onLoginSuccess) onLoginSuccess(user);
    } catch (error) {
      if (error?.code === 'PASSWORD_CHANGE_REQUIRED') {
        // La contraseña temporal es correcta: se conserva SOLO en memoria para el cambio y nunca se guarda.
        setPwChange({ forced: true, email: usuario.trim(), current: password }); setPwNew(''); setPwConfirm(''); setPwError('');
        setPassword('');
        return;
      }
      setPassword('');
      setLoginError(error?.message || 'No fue posible iniciar sesión.');
    } finally { setLoginBusy(false); }
  };

  const es = lang === 'es';
  const handlePasswordChange = async (e) => {
    e.preventDefault();
    const email = pwChange.email.trim();
    if (!email || !pwChange.current) { setPwError(es ? 'Escribe tu usuario y tu contraseña actual.' : 'Type your username and current password.'); return; }
    if (pwNew !== pwConfirm) { setPwError(es ? 'La confirmación no coincide con la nueva contraseña.' : 'The confirmation does not match.'); return; }
    const problem = passwordProblem(pwNew, email, pwChange.current, !es);
    if (problem) { setPwError(problem); return; }
    setLoginBusy(true); setPwError('');
    try {
      await changePassword(email, pwChange.current, pwNew);
      const user = await loginWithPassword(email, pwNew);
      setPwChange(null); setPwNew(''); setPwConfirm('');
      if (onLoginSuccess) onLoginSuccess(user);
    } catch (error) {
      setPwError(error?.message || (es ? 'No se pudo cambiar la contraseña.' : 'The password could not be changed.'));
    } finally { setLoginBusy(false); }
  };
  const cancelPasswordChange = () => { setPwChange(null); setPwNew(''); setPwConfirm(''); setPwError(''); };

  // Portal del cliente (21 dic 2026): reemplaza el alert() antiguo «aún no tiene autenticación en esta versión local». Usa el
  // inicio de sesión real del portal (POST /api/v1/portal/client/login con CSRF; el servidor valida la clave generada en Clientes,
  // limita a 5 intentos fallidos en 15 min y crea la cookie HttpOnly «sf_portal»). Con la sesión creada, esta misma pestaña pasa a
  // /portal?origen=login, que muestra al cliente solo sus datos en consulta; al «Cerrar sesión» regresa a esta pantalla con la
  // pestaña «Portal del cliente» abierta (/?acceso=cliente; 21 dic 2026, pedido del usuario).
  // La clave solo viaja en esa petición: se borra del campo en cada intento y nunca se guarda en el navegador.
  const handleClientSubmit = async (e) => {
    e.preventDefault();
    if (clientBusy) return;
    const code = numeroCliente.trim();
    const key = claveAcceso;
    setClaveAcceso('');
    if (!code || !key.trim()) { setClientError(t[lang].alertFill); return; }
    setClientBusy(true);
    setClientError('');
    setClientInfo(false);
    try {
      await clientLogin(code, key);
      window.location.assign(PORTAL_FROM_LOGIN_PATH);
    } catch (error) {
      setClientError(error?.message || (lang === 'es' ? 'No fue posible iniciar sesión en el portal.' : 'Could not sign in to the portal.'));
      setClientBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-slate-950 flex items-center justify-center p-3 md:p-6 font-sans">
      {/* CONTENEDOR PRINCIPAL */}
      <div className="w-[95%] max-w-[1800px] h-[90vh] min-h-[750px] bg-white rounded-3xl shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        
        {/* PANEL IZQUIERDO: DEGRADADO Y PROPUESTA DE VALOR */}
        <div className="lg:col-span-6 bg-gradient-to-br from-blue-700 via-indigo-600 to-purple-700 p-8 md:p-14 text-white flex flex-col justify-between relative overflow-hidden h-full">
          
          {/* Círculos decorativos de fondo */}
          <div className="absolute -bottom-20 -right-20 w-96 h-96 bg-purple-500/30 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -top-20 -left-20 w-96 h-96 bg-blue-400/20 rounded-full blur-2xl pointer-events-none" />

          {/* Header con el Logo de Grupo Gerez */}
          <div className="relative z-10 space-y-6">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 bg-white/10 backdrop-blur-md rounded-2xl border border-white/20 p-3 flex items-center justify-center shadow-inner">
                <img 
                  src="/image_923273.svg" 
                  alt="Grupo Gerez Logo" 
                  className="w-full h-full object-contain filter drop-shadow" 
                />
              </div>
              <div>
                <span className="text-3xl md:text-4xl font-black tracking-tight text-white block">Grupo Gerez</span>
                <span className="text-xs uppercase font-bold tracking-widest text-blue-200">{t[lang].subtitle}</span>
              </div>
            </div>

            <p className="text-sm md:text-base text-blue-100/90 leading-relaxed font-normal max-w-xl">
              {t[lang].heroDesc}
            </p>
          </div>

          {/* Lista de características */}
          <div className="relative z-10 space-y-4 my-auto max-w-xl">
            <div className="p-4 bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl flex items-center gap-4 text-sm font-semibold text-white/90 shadow-sm transition-transform hover:translate-x-1">
              <span className="text-xl">🔐</span>
              <span>{t[lang].feature1}</span>
            </div>

            <div className="p-4 bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl flex items-center gap-4 text-sm font-semibold text-white/90 shadow-sm transition-transform hover:translate-x-1">
              <span className="text-xl">🛡️</span>
              <span>{t[lang].feature2}</span>
            </div>

            <div className="p-4 bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl flex items-center gap-4 text-sm font-semibold text-white/90 shadow-sm transition-transform hover:translate-x-1">
              <span className="text-xl">👁️</span>
              <span>{t[lang].feature3}</span>
            </div>

            <div className="p-4 bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl flex items-center gap-4 text-sm font-semibold text-white/90 shadow-sm transition-transform hover:translate-x-1">
              <span className="text-xl">📊</span>
              <span>{t[lang].feature4}</span>
            </div>
          </div>

          {/* Pie de página panel izquierdo */}
          <div className="relative z-10 text-xs text-blue-200/70 font-medium">
            {t[lang].copyright}
          </div>
        </div>

        {/* PANEL DERECHO: FORMULARIOS DE ACCESO */}
        <div className="lg:col-span-6 p-8 md:p-14 flex flex-col justify-between bg-white relative h-full overflow-y-auto">
          
          {/* Selector de idioma */}
          <div className="flex justify-end items-center mb-4">
            <button 
              type="button" 
              onClick={() => setLang(lang === 'es' ? 'en' : 'es')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-full text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95"
            >
              <Globe className="w-3.5 h-3.5 text-blue-600" />
              <span>{t[lang].btnLang}</span>
            </button>
          </div>

          {/* Formulario */}
          <div className="max-w-lg mx-auto w-full my-auto space-y-6">
            
            {/* SWITCH DE PESTAÑAS */}
            <div className="p-1 bg-slate-100 rounded-2xl flex items-center gap-1 border border-slate-200/80">
              <button
                type="button"
                onClick={() => setActiveTab('interno')}
                className={`flex-1 py-3 px-4 rounded-xl text-xs md:text-sm font-extrabold transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer ${
                  activeTab === 'interno'
                    ? 'bg-white text-slate-900 shadow-sm border border-slate-200/60'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <span>🏢</span>
                <span>{t[lang].tabInternal}</span>
              </button>

              <button
                type="button"
                data-testid="login-tab-client"
                onClick={() => { setActiveTab('cliente'); setClientError(''); }}
                className={`flex-1 py-3 px-4 rounded-xl text-xs md:text-sm font-extrabold transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer ${
                  activeTab === 'cliente'
                    ? 'bg-white text-slate-900 shadow-sm border border-slate-200/60'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <span>👤</span>
                <span>{t[lang].tabClient}</span>
              </button>
            </div>

            {/* VISTA 1: ACCESO INTERNO */}
            {activeTab === 'interno' && pwChange && (
              <form onSubmit={handlePasswordChange} data-testid="password-change" className="space-y-4 animate-fadeIn">
                <div>
                  <h2 className="text-2xl font-black text-slate-900 tracking-tight">{pwChange.forced ? (es ? 'Elige tu nueva contraseña' : 'Choose your new password') : (es ? 'Cambiar contraseña' : 'Change password')}</h2>
                  <p className="text-xs md:text-sm text-slate-500 mt-1">{pwChange.forced
                    ? (es ? 'Entraste con una contraseña temporal. Para continuar elige una contraseña nueva que solo tú conozcas.' : 'You signed in with a temporary password. Choose a new one only you know.')
                    : (es ? 'Escribe tu contraseña actual y la nueva.' : 'Type your current and new password.')}</p>
                </div>
                {!pwChange.forced && <>
                  <label className="block"><span className="block text-xs font-extrabold text-slate-800 mb-1.5">{t[lang].lblUser}</span>
                    <input type="email" aria-label={es ? 'Usuario para cambiar contraseña' : 'Username to change password'} value={pwChange.email} onChange={e => setPwChange(p => ({ ...p, email: e.target.value }))} required className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm" /></label>
                  <label className="block"><span className="block text-xs font-extrabold text-slate-800 mb-1.5">{es ? 'Contraseña actual' : 'Current password'}</span>
                    <input type="password" autoComplete="current-password" aria-label={es ? 'Contraseña actual' : 'Current password'} value={pwChange.current} onChange={e => setPwChange(p => ({ ...p, current: e.target.value }))} required className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm" /></label>
                </>}
                {pwChange.forced && <p className="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-xl p-3">{es ? 'Usuario' : 'User'}: <b>{pwChange.email}</b></p>}
                <label className="block"><span className="block text-xs font-extrabold text-slate-800 mb-1.5">{es ? 'Nueva contraseña' : 'New password'}</span>
                  <input type="password" autoComplete="new-password" aria-label={es ? 'Nueva contraseña' : 'New password'} value={pwNew} onChange={e => { setPwNew(e.target.value); setPwError(''); }} required maxLength={128} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm" /></label>
                <label className="block"><span className="block text-xs font-extrabold text-slate-800 mb-1.5">{es ? 'Confirmar nueva contraseña' : 'Confirm new password'}</span>
                  <input type="password" autoComplete="new-password" aria-label={es ? 'Confirmar nueva contraseña' : 'Confirm new password'} value={pwConfirm} onChange={e => { setPwConfirm(e.target.value); setPwError(''); }} required maxLength={128} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm" /></label>
                <p className="text-[11px] text-slate-500">{es ? 'Sin requisitos de longitud ni de caracteres (hasta 128); solo debe ser distinta de la actual.' : 'No length or character requirements (up to 128); it only has to differ from the current one.'}</p>
                <button type="submit" disabled={loginBusy} className="w-full py-3.5 px-6 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl text-sm font-black">{loginBusy ? (es ? 'Guardando…' : 'Saving…') : (es ? 'Guardar y entrar' : 'Save and sign in')}</button>
                <button type="button" onClick={cancelPasswordChange} className="w-full py-2.5 text-xs font-bold text-slate-600 hover:text-slate-900">{es ? 'Cancelar' : 'Cancel'}</button>
                {pwError && <p role="alert" data-testid="password-change-error" className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{pwError}</p>}
              </form>
            )}
            {activeTab === 'interno' && !pwChange && (
              <form onSubmit={handleInternalSubmit} className="space-y-5 animate-fadeIn">
                <div>
                  <h2 className="text-3xl font-black text-slate-900 tracking-tight">{t[lang].titleInternal}</h2>
                  <p className="text-xs md:text-sm text-slate-500 mt-1">
                    {t[lang].descInternal}
                  </p>
                </div>

                {/* Campo: Usuario / Correo */}
                <div>
                  <label className="block text-xs md:text-sm font-extrabold text-slate-800 mb-1.5">
                    {t[lang].lblUser}
                  </label>
                  <input
                    type="email"
                    value={usuario}
                    onChange={(e) => setUsuario(e.target.value)}
                    placeholder={t[lang].phUser}
                    required
                    className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-all font-medium"
                  />
                </div>

                {/* Campo: Contraseña */}
                <div>
                  <label className="block text-xs md:text-sm font-extrabold text-slate-800 mb-1.5">
                    {t[lang].lblPass}
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t[lang].phPass}
                    required
                    className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-all font-medium"
                  />
                </div>

                {/* Botón de Enviar */}
                <button
                  type="submit"
                  disabled={loginBusy}
                  className="w-full py-4 px-6 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-xl text-sm font-black tracking-wide transition-all shadow-md shadow-blue-500/20 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
                >
                  <span>🔐</span>
                  <span>{loginBusy ? (lang === 'es' ? 'Verificando...' : 'Checking...') : t[lang].btnSubmitInternal}</span>
                </button>

                {loginError && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{loginError}</p>}
                <button type="button" onClick={() => { setPwChange({ forced: false, email: usuario.trim(), current: '' }); setPwNew(''); setPwConfirm(''); setPwError(''); setLoginError(''); }} className="text-xs font-bold text-blue-700 hover:underline">{lang === 'es' ? '¿Cambiar contraseña?' : 'Change password?'}</button>
                {/* Aviso técnico oculto (21 dic 2026, pedido del usuario: sin detalles técnicos en la interfaz). */}
                {/* Nota de pie
                <div className="p-3.5 bg-slate-50 border border-slate-100 rounded-xl text-xs text-slate-500 leading-relaxed font-normal">
                  {t[lang].noteInternal}
                </div> */}
              </form>
            )}

            {/* VISTA 2: PORTAL DEL CLIENTE */}
            {activeTab === 'cliente' && (
              <form onSubmit={handleClientSubmit} className="space-y-5 animate-fadeIn">
                <div>
                  <h2 className="text-3xl font-black text-slate-900 tracking-tight">{t[lang].titleClient}</h2>
                  <p className="text-xs md:text-sm text-slate-500 mt-1">
                    {t[lang].descClient}
                  </p>
                </div>

                {/* Campo: Número de Cliente */}
                <div>
                  <label htmlFor="login-client-number" className="block text-xs md:text-sm font-extrabold text-slate-800 mb-1.5">
                    {t[lang].lblClientNum}
                  </label>
                  <input
                    id="login-client-number"
                    data-testid="login-client-number"
                    type="text"
                    autoComplete="username"
                    maxLength={80}
                    value={numeroCliente}
                    onChange={(e) => { setNumeroCliente(e.target.value); setClientError(''); }}
                    placeholder={t[lang].phClientNum}
                    required
                    className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all font-medium"
                  />
                </div>

                {/* Campo: Clave de Acceso */}
                <div>
                  <label htmlFor="login-client-key" className="block text-xs md:text-sm font-extrabold text-slate-800 mb-1.5">
                    {t[lang].lblClientKey}
                  </label>
                  <input
                    id="login-client-key"
                    data-testid="login-client-key"
                    type="password"
                    autoComplete="current-password"
                    maxLength={64}
                    value={claveAcceso}
                    onChange={(e) => { setClaveAcceso(e.target.value); setClientError(''); }}
                    placeholder={t[lang].phClientKey}
                    required
                    className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all font-medium"
                  />
                </div>

                {/* Botón de Enviar (Portal Cliente) */}
                <button
                  type="submit"
                  disabled={clientBusy}
                  data-testid="login-client-submit"
                  className="w-full py-4 px-6 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white rounded-xl text-sm font-black tracking-wide transition-all shadow-md shadow-purple-500/20 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] disabled:opacity-70 disabled:cursor-wait"
                >
                  <span>👁️</span>
                  <span>{clientBusy ? t[lang].btnSubmittingClient : t[lang].btnSubmitClient}</span>
                </button>

                {clientError && <p role="alert" data-testid="login-client-error" className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{clientError}</p>}
                {!clientError && clientInfo && <p role="status" data-testid="login-client-signed-out" className="text-sm text-blue-800 bg-blue-50 border border-blue-100 rounded-lg p-3">{t[lang].clientSignedOut}</p>}
                <p className="text-xs text-slate-500 leading-relaxed">{t[lang].noteClientKey}</p>

                {/* Nota de Solo Lectura */}
                <div className="p-3.5 bg-slate-50 border border-slate-100 rounded-xl text-xs text-slate-500 leading-relaxed font-normal">
                  <strong className="text-slate-700 font-bold">{t[lang].noteClientTitle} </strong>
                  {t[lang].noteClientDesc}
                </div>
              </form>
            )}
          </div>

          {/* Pie informativo */}
          <div className="mt-6 text-center text-xs text-slate-400">
            {t[lang].footer}
          </div>
        </div>

      </div>
    </div>
  );
}