import React from 'react';
import ClientPortalAccess from './portal/ClientPortalAccess';

// Pestaña interna «Portal del Cliente»: solo el acceso REAL del cliente (número de cliente + clave generada en Clientes, tarjeta 1,
// «Portal del cliente»). Al validar la clave, el portal con los datos del cliente se abre en otra pestaña del navegador (/portal);
// la sesión del portal es propia (cookie HttpOnly) e independiente de la sesión interna. Los avisos «Dirección para tus clientes» y
// «Vista previa interna» se retiraron a pedido del usuario (17 dic 2026); la dirección /portal se muestra en Clientes al generar
// la clave.
export function CustomerPortal({ lang = 'es' }) {
  return <ClientPortalAccess embedded lang={lang} />;
}
