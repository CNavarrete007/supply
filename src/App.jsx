import React, { useState, useEffect, useMemo } from 'react';
import { Award, Menu, X, Globe } from 'lucide-react';

// Subcomponentes / Vistas
import { Login } from './views/Login';
import { Dashboard } from './views/Dashboard';
import { QuotesModule as Quotes } from './views/quotes/QuotesModule';
import { SuppliersCatalog as Suppliers } from './views/CatalogReadOnly';
import { Configuration } from './views/Configuration';
import { ClientsCatalog as Clients } from './views/CatalogReadOnly';
import { ProcessFlow } from './views/ProcessFlow';
import { CustomerPortal } from './views/CustomerPortal';
import { SupplierSupplyCatalog as SupplierSupply } from './views/supplies/SupplierSupplyCatalog';
import { Contractors } from './views/Contractors';
import { RequisitionTransactional } from './views/RequisitionTransactional';
import { ContractorManagement } from './views/ContractorManagement';
import { PurchaseOrdersModule as PurchaseOrders } from './views/purchaseOrders/PurchaseOrdersModule';
import { ReceptionModule as ReceptionDelivery } from './views/reception/ReceptionModule';
import { InvoiceModule as Invoice } from './views/invoices/InvoiceModule';
import { OperationalServices } from './views/OperationalServices';
import { NotificationBell } from './views/notifications/NotificationBell';
import { ScreenToasts } from './views/notifications/ScreenToasts';
import { installActionWatcher, lastActionNotice } from './views/notifications/api';
import { coveredByAction, isNavigationNotice, noticeKind } from './views/notifications/model.mjs';

// Campana en tiempo real (17 dic 2026): detecta en cualquier respuesta la notificación que el servidor guardó para una petición.
installActionWatcher();
import { GeneralMatrix } from './views/GeneralMatrix';
import { Reports } from './views/Reports';
import { UsersRoles } from './views/UsersRoles';
import { getSession, endSession } from './apiAuth';
import { filterMenu, firstAllowedTab, tabAllowed, readOnlyTab, unconfigured } from './roleAccess.mjs';
import { SessionUserBadge } from './views/usersRoles/SessionUserBadge';
import { confirmDiscard } from './views/catalog/unsavedGuard.mjs';
import { loginOpensClientTab } from './views/portal/api';


export default function App() {
  const queryParams = new URLSearchParams(window.location.search);
  const viewFromUrl = queryParams.get('view');

  const storedClient = null;
  const [isAuthenticated, setIsAuthenticated] = useState(null); // null = checking server session
  const [userSession, setUserSession] = useState(null);
  const [activeTab, setActiveTab] = useState(() => viewFromUrl && viewFromUrl !== 'ClientPortal' ? viewFromUrl : 'dashboard');
  const [selectedClient, setSelectedClient] = useState(null);

  useEffect(() => {
    let active = true;
    localStorage.removeItem('grupo_gerez_session'); // legacy mock authentication is never trusted
    getSession().then(user => {
      if (!active) return;
      setIsAuthenticated(!!user);
      if (user) setUserSession({ tipo: 'interno', usuario: user.email, nombre: user.name, rol: user.roles?.[0]?.name || 'Usuario', roles: user.roles, id: user.public_id, photo: !!user.photo, version: user.version, access: user.access });
    }).catch(() => { if (active) setIsAuthenticated(false); });
    // Usuarios y roles avisa cuando la persona que inició sesión cambió su propia ficha (nombre o fotografía).
    const refresh = () => getSession().then(user => { if (active && user) setUserSession(s => ({ ...(s || {}), usuario: user.email, nombre: user.name, rol: user.roles?.[0]?.name || 'Usuario', roles: user.roles, id: user.public_id, photo: !!user.photo, version: user.version, access: user.access })); }).catch(() => {});
    window.addEventListener('sf-session-user-changed', refresh);
    return () => { active = false; window.removeEventListener('sf-session-user-changed', refresh); };
  }, []);

  const [toasts, setToasts] = useState([]);
  const [language, setLanguage] = useState('es');
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);


  // Manejador central de navegación
  // «Abrir →» del Dashboard (22 dic 2026): requisición que Solicitud / Requisición debe abrir al montarse; cualquier otra
  // navegación la limpia. El nonce permite volver a abrir la misma requisición.
  const [requisitionFocus, setRequisitionFocus] = useState(null);
  const handleNavigate = (viewName, clientData = null, openInNewTab = false, focus = null) => {
    // Las fichas de Clientes, Proveedores y Suministros guardan solo con su botón: salir con cambios sin guardar pide confirmar.
    if (!openInNewTab && viewName !== activeTab && !confirmDiscard(language === 'en')) return;
    if (openInNewTab) {
      if (clientData) {
        localStorage.setItem('selected_portal_client', JSON.stringify(clientData));
      }
      // Session remains server-side in an HttpOnly cookie.
      const newTabUrl = `${window.location.origin}${window.location.pathname}?view=${viewName}`;
      window.open(newTabUrl, '_blank');
    } else {
      if (clientData) setSelectedClient(clientData);
      // Dashboard: «Abrir →» abre una requisición; «Abrir control →» (23 dic 2026) abre la tarjeta Sin requisición / Regularización.
      setRequisitionFocus(viewName === 'requisition' && focus?.requisition ? { id: String(focus.requisition), nonce: Date.now() + Math.random() }
        : viewName === 'requisition' && focus?.panel ? { panel: String(focus.panel), nonce: Date.now() + Math.random() } : null);
      setActiveTab(viewName);
    }
  };

  const navigationMenu = useMemo(() => {
    const isEs = language === 'es';
    return [
      {
        category: 'CONTROL',
        items: [
          { id: 'dashboard', label: isEs ? 'Inicio y Dashboard' : 'Home & Dashboard', icon: '🏠' },
          { id: 'process', label: isEs ? 'Flujo del Proceso' : 'Process Flow', icon: '🧭' },
          { id: 'portal', label: isEs ? 'Portal del Cliente' : 'Client Portal', icon: '👤' },
        ]
      },
      {
        category: isEs ? 'CATÁLOGOS' : 'CATALOGS',
        items: [
          { id: 'clients', label: isEs ? 'Clientes' : 'Clients', icon: '🏢' },
          { id: 'suppliers', label: isEs ? 'Proveedores' : 'Suppliers', icon: '🚚' },
          { id: 'supply', label: isEs ? 'Suministros de proveedores' : 'Supplier Supplies', icon: '📦' },
          { id: 'contractors', label: isEs ? 'Contratista' : 'Contractor', icon: '🏗️' },
        ]
      },
      {
        category: isEs ? 'OPERACIÓN' : 'OPERATIONS',
        items: [
          { id: 'requisition', label: isEs ? 'Solicitud / Requisición' : 'Request / Requisition', icon: '📝' },
          { id: 'contractor_mgmt', label: isEs ? 'Gestión del Contratista' : 'Contractor Management', icon: '🔍' },
          { id: 'quotes', label: isEs ? 'Cotizaciones y Comparativo' : 'Quotes & Comparison', icon: '📊' },
          { id: 'purchase_orders', label: isEs ? 'Órdenes de Compra' : 'Purchase Orders', icon: '🛒' },
          { id: 'reception', label: isEs ? 'Recepción y Entrega' : 'Receiving & Delivery', icon: '📦' },
          { id: 'invoice', label: isEs ? 'Factura' : 'Invoice', icon: '🧾' },
          { id: 'operational_services', label: isEs ? 'Servicios Operativos' : 'Operational Services', icon: '🚚' },
        ]
      },
      {
        category: isEs ? 'SEGUIMIENTO' : 'TRACKING',
        items: [
          { id: 'general_matrix', label: isEs ? 'Matriz General' : 'General Matrix', icon: '📄' },
          { id: 'reports', label: isEs ? 'Reportes' : 'Reports', icon: '📈' },
          { id: 'users_roles', label: isEs ? 'Usuarios y roles' : 'Users & Roles', icon: '👥' },
          { id: 'config', label: isEs ? 'Configuración' : 'Settings', icon: '⚙️' },
        ]
      }
    ];
  }, [language]);

  const currentTabLabel = useMemo(() => {
    for (const group of navigationMenu) {
      const found = group.items.find(item => item.id === activeTab);
      if (found) return found.label;
    }
    return activeTab.replace('_', ' ');
  }, [navigationMenu, activeTab]);

  // Acceso efectivo por rol (11 dic 2026, «Ver y guardar en sus secciones»): el menú muestra solo las secciones del rol
  // (Usuarios y roles → Roles y permisos). El servidor aplica lo mismo: un módulo oculto también responde 403.
  const access = userSession?.access;
  const visibleMenu = useMemo(() => filterMenu(navigationMenu, access), [navigationMenu, access]);
  const shownTab = tabAllowed(access, activeTab) ? activeTab : null;
  const firstTab = firstAllowedTab(navigationMenu, access);
  useEffect(() => { // pestaña inicial (o de la URL) que el rol no tiene: ir a la primera permitida
    if (access && !tabAllowed(access, activeTab) && firstTab) setActiveTab(firstTab);
  }, [access, firstTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLoginSuccess = (user) => {
    setUserSession({ tipo: 'interno', usuario: user.email, nombre: user.name, rol: user.roles?.[0]?.name || 'Usuario', roles: user.roles, id: user.public_id, access: user.access });
    setIsAuthenticated(true);
    window.dispatchEvent(new Event('sf-session-user-changed')); // trae fotografía y versión de /auth/me
    setActiveTab(firstAllowedTab(navigationMenu, user.access) || 'dashboard');
  };

  // Avisos de las pantallas (onNotify) — «solo lo necesario» (17 dic 2026): la campana notifica únicamente lo que el servidor guardó
  // (tus altas, cambios y eliminaciones, action.*) y los avisos de flujo dirigidos a ti. Los mensajes de una pantalla se muestran un
  // momento en la esquina (ScreenToasts) y desaparecen; no se guardan en MariaDB ni cuentan en la campana. Los de navegación (cambiar de
  // pestaña o tarjeta) no se muestran, y si la petición que acaba de terminar ya quedó en la campana, su aviso de éxito tampoco.
  const toastSeq = React.useRef(0);
  const closeToast = React.useCallback((id) => setToasts((prev) => prev.filter(t => t.id !== id)), []);
  const pushNotification = (title, desc, kind) => {
    if (isNavigationNotice(kind) || !title) return;
    if (coveredByAction(kind, lastActionNotice())) return;
    toastSeq.current += 1;
    const id = `toast-${Date.now()}-${toastSeq.current}`;
    const k = noticeKind(kind);
    setToasts((prev) => [{ id, title, desc: desc || '', kind: k }, ...prev].slice(0, 3));
    setTimeout(() => closeToast(id), k === 'error' || k === 'warning' ? 8000 : 5000);
  };

  const handleLogout = async () => {
    const confirmMsg = language === 'es' ? '¿Estás seguro de que deseas cerrar sesión?' : 'Are you sure you want to log out?';
    if (!window.confirm(confirmMsg)) return;
    if (!confirmDiscard(language === 'en')) return;
    try {
      await endSession();
      setIsAuthenticated(false);
      setUserSession(null);
      setToasts([]);
      localStorage.removeItem('grupo_gerez_session');
      localStorage.removeItem('selected_portal_client');
      setActiveTab('dashboard');
    } catch (err) {
      alert(err?.message || 'No fue posible cerrar sesión.');
    }
  };

  const toggleLanguage = () => {
    setLanguage(prev => (prev === 'es' ? 'en' : 'es'));
  };

  // 1. SI NO ESTÁ AUTENTICADO -> LOGIN
  // Al volver del cierre de sesión del portal (/?acceso=cliente) solo el fondo oscuro, sin texto, hasta mostrar el inicio de sesión.
  if (isAuthenticated === null) { return <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white">{loginOpensClientTab() ? <span className="sr-only">Comprobando sesión segura...</span> : 'Comprobando sesión segura...'}</div>; }
  if (!isAuthenticated) {
    return <Login onLoginSuccess={handleLoginSuccess} lang={language} />;
  }

  // 2. El acceso de clientes vive en la dirección pública /portal (main.jsx → ClientPortalAccess; número de cliente + clave
  //    generada en Clientes) y también dentro de la pestaña «Portal del Cliente», que abre /portal en otra pestaña del navegador.

  // 3. VISTA PRINCIPAL CON MENÚ Y NAVEGACIÓN
  // relative + overflow-clip: nada (p. ej. un campo «sr-only» con position:absolute) puede salirse del contenedor y alargar la
  // página; si se saliera, el foco al elegir un archivo desplazaba la ventana y dejaba la pantalla en blanco. En impresión vuelve a
  // static para que los reportes (position:absolute respecto del documento, ver index.css) no queden recortados.
  return (
    <div className="relative flex h-screen bg-[#f4f6f8] text-slate-800 font-sans overflow-clip print:static">
      {/* Sidebar Lateral */}
      <aside 
        className={`${
          isSidebarOpen ? 'w-72' : 'w-20'
        } bg-[#0b1b3d] text-white flex flex-col justify-between shrink-0 shadow-2xl transition-all duration-300 ease-in-out z-20`}
      >
        <div className="flex flex-col h-full overflow-hidden">
          <div className="p-4 border-b border-slate-700/40 flex items-center justify-between shrink-0">
            <div className={`flex items-center gap-3 overflow-hidden ${!isSidebarOpen ? 'justify-center w-full' : ''}`}>
              <img 
                src="/image_923273.svg" 
                alt="Logo Grupo Gerez" 
                className="w-9 h-9 object-contain rounded-lg shrink-0" 
              />
              {isSidebarOpen && (
                <div className="transition-opacity duration-300 opacity-100">
                  <h1 className="text-sm font-black tracking-wider text-white leading-tight whitespace-nowrap">GRUPO GEREZ</h1>
                  <p className="text-[9px] font-semibold text-slate-300 leading-tight whitespace-nowrap">
                    Customs & Logistics Worldwide
                  </p>
                </div>
              )}
            </div>

            {isSidebarOpen && (
              <button
                onClick={() => setIsSidebarOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
                title={language === 'es' ? 'Colapsar menú' : 'Collapse menu'}
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>

          {userSession && <SessionUserBadge user={userSession} open={isSidebarOpen} language={language} />}

          <div className="flex-1 overflow-y-auto py-2 custom-scrollbar">
            {visibleMenu.map((group) => (
              <div key={group.category} className="mb-3">
                {isSidebarOpen ? (
                  <div className="px-4 pt-3 pb-1 text-[10px] font-black text-slate-400/80 tracking-widest uppercase select-none">
                    {group.category}
                  </div>
                ) : (
                  <div className="h-px bg-slate-700/40 my-3 mx-4" />
                )}
                <nav className="px-2.5 space-y-1">
                  {group.items.map((item) => {
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => handleNavigate(item.id)}
                        title={!isSidebarOpen ? item.label : undefined}
                        className={`w-full flex items-center ${
                          isSidebarOpen ? 'justify-start gap-3 px-3' : 'justify-center px-0'
                        } py-2.5 rounded-xl text-xs font-bold transition-all duration-200 text-left cursor-pointer group ${
                          isActive
                            ? 'bg-[#1a3868] text-white shadow-md border border-blue-400/30'
                            : 'text-slate-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <span className="text-base shrink-0 transition-transform duration-200 group-hover:scale-110">
                          {item.icon}
                        </span>
                        {isSidebarOpen && (
                          <span className="leading-tight whitespace-normal break-words flex-1">
                            {item.label}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </nav>
              </div>
            ))}
          </div>

          <div className="p-3 border-t border-slate-700/40 shrink-0">
            {isSidebarOpen ? (
              <div className="bg-[#051126] p-3 rounded-xl flex items-start gap-2.5 border border-slate-800/80 shadow-inner">
                <Award className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-white leading-tight">
                    {language === 'es' ? 'Control de compras' : 'Purchasing Control'}
                  </p>
                  <p className="text-[10px] text-slate-400 leading-tight mt-0.5">
                    {language === 'es' ? 'Gestión operativa e inteligente.' : 'Smart operational management.'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex justify-center p-1" title={language === 'es' ? 'Control de compras' : 'Purchasing Control'}>
                <Award className="w-5 h-5 text-emerald-400" />
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Área Principal */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <header className="bg-[#f0f4f8] border-b border-slate-200/80 px-6 py-3 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            {!isSidebarOpen && (
              <button
                onClick={() => setIsSidebarOpen(true)}
                className="p-2 rounded-xl text-slate-600 bg-white hover:bg-slate-50 transition border border-slate-200 cursor-pointer shadow-2xs"
                title={language === 'es' ? 'Expandir menú' : 'Expand menu'}
              >
                <Menu className="w-5 h-5" />
              </button>
            )}

            <div className="flex items-center gap-2 text-xs font-bold text-slate-400">
              <span className="text-slate-500">{language === 'es' ? 'Compras' : 'Purchasing'}</span>
              <span>/</span>
              <span className="text-slate-900 capitalize bg-white px-2.5 py-1 rounded-lg border border-slate-200 shadow-2xs">
                {currentTabLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Campana: solo eventos guardados en MariaDB (tus peticiones y avisos de flujo dirigidos a ti) */}
            <NotificationBell
              language={language}
              onNavigate={(tab) => handleNavigate(tab)}
            />

            <button
              onClick={handleLogout}
              className="h-11 px-5 bg-white rounded-2xl border border-blue-100 flex items-center gap-2.5 shadow-2xs hover:bg-slate-50 transition cursor-pointer"
            >
              <span className="text-lg select-none">🚪</span>
              <span className="text-sm font-extrabold text-[#112d4e]">
                {language === 'es' ? 'Cerrar sesión' : 'Log out'}
              </span>
            </button>

            <button
              onClick={toggleLanguage}
              className="h-11 px-5 bg-white rounded-2xl border border-blue-100 flex items-center gap-2.5 shadow-2xs hover:bg-slate-50 transition cursor-pointer"
            >
              <Globe className="w-5 h-5 text-sky-400 shrink-0" />
              <span className="text-sm font-extrabold text-[#112d4e]">
                {language === 'es' ? 'English' : 'Español'}
              </span>
            </button>
          </div>
        </header>

        {/* Vistas Internas del Dashboard */}
        <main className="flex-1 overflow-y-auto p-6 bg-[#f8fafc]">
          {!shownTab && (
            <div data-testid="role-no-access" role="status" className="max-w-2xl mx-auto mt-10 p-6 rounded-2xl bg-white border border-amber-200 shadow-sm text-sm text-slate-700 space-y-3">
              <h2 className="text-base font-black text-amber-900">{language === 'es' ? 'Sin acceso a esta sección' : 'No access to this section'}</h2>
              <p>{firstTab
                ? (language === 'es' ? 'Tu rol no tiene esta sección. Un Master Admin puede permitirla en Usuarios y roles → Roles y permisos.' : 'Your role does not have this section. A Master Admin can allow it in Users & roles → Roles & permissions.')
                : (language === 'es' ? 'Tu rol aún no tiene secciones asignadas. Pide a un Master Admin que las active en Usuarios y roles → Roles y permisos (tarjeta 3).' : 'Your role has no sections yet. Ask a Master Admin to enable them in Users & roles → Roles & permissions (card 3).')}</p>
              {firstTab && <button type="button" onClick={() => setActiveTab(firstTab)} className="px-4 py-2 rounded-xl bg-[#0b1b3d] text-white text-xs font-bold">{language === 'es' ? 'Ir a una sección permitida' : 'Go to an allowed section'}</button>}
            </div>
          )}
          {unconfigured(access) && (
            <div data-testid="role-unconfigured" role="status" className="mb-4 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
              {language === 'es' ? 'Tu rol aún no tiene secciones configuradas: los módulos reservados responden «sin acceso». Un Master Admin puede configurarlo en Usuarios y roles → Roles y permisos.' : 'Your role has no sections configured yet: restricted modules answer "no access". A Master Admin can configure it in Users & roles → Roles & permissions.'}
            </div>
          )}
          {readOnlyTab(access, shownTab) && (
            <div data-testid="role-read-only" role="status" className="mb-4 px-4 py-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-xs font-semibold">
              {language === 'es' ? 'Modo consulta: tu rol puede ver esta sección, pero no guardar. Para guardar necesita «Puede editar registros» (Usuarios y roles → Roles y permisos).' : 'View-only: your role can see this section but not save. Saving requires "Can edit records" (Users & roles → Roles & permissions).'}
            </div>
          )}
          {/* Aviso únicamente en los módulos que todavía no leen datos operativos desde SQL. */}
          {!['users_roles', 'clients', 'suppliers', 'supply', 'purchase_orders', 'quotes', 'reception', 'invoice', 'general_matrix', 'dashboard', 'reports', 'requisition', 'contractors', 'contractor_mgmt', 'operational_services', 'config', 'process', 'portal'].includes(activeTab) && shownTab && (
            <div className="mb-4 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
              {language === 'es' ? 'Módulo en preparación: puede mostrar datos de demostración y sus formularios aún no guardan operaciones.' : 'Module in preparation: it may show demonstration data and its forms do not save operations yet.'}
            </div>
          )}
          {shownTab === 'dashboard' && (
            <Dashboard 
             onNavigate={handleNavigate} 
             lang={language}
             language={language}
            />
           )}

          {shownTab === 'requisition' && (
            <RequisitionTransactional 
              onNavigate={handleNavigate}
              focus={requisitionFocus}
              onNotify={pushNotification} 
              lang={language} 
            />
          )}

          {/* CONEXIÓN CON VISTA QUOTES (SE ENVÍAN TANTO 'lang' COMO 'language' PARA PREVENIR ERRORES) */}
          {shownTab === 'quotes'  && (
            <Quotes 
              onNavigate={handleNavigate} 
              onNotify={pushNotification} 
              lang={language}
              language={language}
              setLanguage={setLanguage}
              onToggleLanguage={toggleLanguage}
            />
          )}

          {shownTab === 'purchase_orders' && (
            <PurchaseOrders 
              onNotify={pushNotification} 
              lang={language} 
              language={language}
              isEnglish={language === 'en'}
              setLanguage={setLanguage}
              onToggleLanguage={toggleLanguage}
              onNavigate={handleNavigate}
            />
          )}

          {shownTab === 'suppliers' && (
            <Suppliers 
              onNotify={pushNotification} 
              lang={language} 
            />
          )}

          {shownTab === 'supply' && (
            <SupplierSupply 
              onNotify={pushNotification} 
              lang={language} 
            />
          )}

        {shownTab === 'reception' && (
            <ReceptionDelivery 
              onNotify={pushNotification} 
              lang={language}
              isEnglish={language === 'en'} 
            />
          )}

         {shownTab === 'invoice' && (
            <Invoice 
              onNotify={pushNotification} 
              lang={language}
              language={language}
              isEnglish={language === 'en'}
              setLanguage={setLanguage}
              onToggleLanguage={toggleLanguage}
              onNavigate={handleNavigate}
            />
          )}

       {shownTab === 'operational_services' && (
            <OperationalServices 
              onNotify={pushNotification} 
              lang={language} 
              language={language}
              isEnglish={language === 'en'}
              setLanguage={setLanguage}
              onToggleLanguage={toggleLanguage}
              onNavigate={handleNavigate}
            />
          )}

          {/* MÓDULO DE MATRIZ GENERAL */}
          {shownTab === 'general_matrix' && (
            <GeneralMatrix 
              onNotify={pushNotification} 
              lang={language}
              language={language}
              isEnglish={language === 'en'}
              setLanguage={setLanguage}
              onToggleLanguage={toggleLanguage}
              onNavigate={handleNavigate}
            />
          )}

        {/* MÓDULO DE REPORTES GERENCIALES */}
          {shownTab === 'reports' && (
            <Reports 
              onNotify={pushNotification} 
              lang={language}
              language={language}
              isEnglish={language === 'en'}
              setLanguage={setLanguage}
              onToggleLanguage={toggleLanguage}
              onNavigate={handleNavigate}
            />
          )}

          {shownTab === 'clients' && (
            <Clients 
              onNavigate={handleNavigate} 
              onNotify={pushNotification} 
              lang={language} 
            />
          )}

          {shownTab === 'process' && (
            <ProcessFlow 
              onNavigate={handleNavigate} 
              onNotify={pushNotification} 
              lang={language} 
            />
          )}

          {shownTab === 'contractors' && (
            <Contractors 
              onNotify={pushNotification} 
              lang={language} 
            />
          )}

          {shownTab === 'contractor_mgmt' && (
            <ContractorManagement 
              onNavigate={handleNavigate}
              onNotify={pushNotification} 
              lang={language} 
            />
          )}

        {/* MÓDULO DE USUARIOS Y ROLES */}
          {shownTab === 'users_roles' && (
            <UsersRoles 
              onNotify={pushNotification} 
              lang={language}
              language={language}
              isEnglish={language === 'en'}
              setLanguage={setLanguage}
              onToggleLanguage={toggleLanguage}
              onNavigate={handleNavigate}
            />
          )}

          {shownTab === 'portal' && (
            <CustomerPortal 
              onNotify={pushNotification} 
              lang={language} 
            />
          )}

          {shownTab === 'config' && (
            <Configuration 
              onNotify={pushNotification} 
              lang={language}
              language={language}
              isEnglish={language === 'en'}
              setLanguage={setLanguage}
              onToggleLanguage={toggleLanguage}
              onNavigate={handleNavigate}
            />
          )}
        </main>
      </div>
      <ScreenToasts toasts={toasts} onClose={closeToast} language={language} />
    </div>
  );
}