import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App'; // <-- Se quitaron las llaves { }
import ClientPortalAccess from './views/portal/ClientPortalAccess';
import { takeSystemOrigin } from './views/portal/api';
import './index.css'; 

// Dirección pública del Portal del Cliente: /portal (número de cliente + clave generada por el sistema; sesión propia del portal,
// independiente de la sesión interna). Cualquier otra ruta es la aplicación interna.
const isClientPortal = /^\/portal\/?$/.test(window.location.pathname);
if (isClientPortal) document.title = 'Portal del Cliente · Grupo Gerez';
// Pestaña abierta desde el sistema: /portal?origen=sistema (módulo «Portal del Cliente») regresa al inicio del sistema y
// /portal?origen=login (pantalla de inicio de sesión) regresa a esa pantalla al cerrar sesión. Directo a /portal: se queda.
const portalFromSystem = isClientPortal ? takeSystemOrigin() : null;

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {isClientPortal ? <ClientPortalAccess fromSystem={portalFromSystem} /> : <App />}
  </React.StrictMode>
);
