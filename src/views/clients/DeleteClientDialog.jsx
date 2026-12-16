// Clientes · matriz · «Eliminar» (16 dic 2026): eliminación LÓGICA y solo SIN historial (409 CLIENT_HAS_HISTORY → «Inactivo»).
// El diálogo es común a los catálogos (también Proveedores, 17 dic 2026): ver ../catalog/DeleteCatalogDialog.jsx.
import React from 'react';
import { DeleteCatalogDialog } from '../catalog/DeleteCatalogDialog';

export function DeleteClientDialog({ clientId, ...props }) {
  return <DeleteCatalogDialog kind="clients" recordId={clientId} {...props} />;
}
