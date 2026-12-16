# Proveedores · «ELIMINAR» en la matriz (17 dic 2026)

Autorizado por el usuario con «Habilitar eliminar», sobre la propuesta de hacerlo igual que en Clientes: eliminación
**lógica** (no se borra nada de la base) y solo para proveedores **sin historial**.

## Qué hace

Botón rojo **ELIMINAR** de la columna Acciones de la **Matriz de proveedores**, junto a «EDITAR». Lo puede usar quien tenga la
sección Proveedores y «Puede editar registros» (por omisión Administrador / Master Admin y Compras), con la cuenta
`catalogwrite` ya activa.

1. El diálogo **«Eliminar proveedor»** carga la versión vigente de la ficha y muestra número y razón social.
2. Hay que **escribir el número de proveedor exacto** (mismas mayúsculas) para habilitar el botón. El motivo es opcional.
3. **Sin historial** → eliminación **lógica**:
   - se marca `business_entities.archived_at` y sube la versión;
   - **no se borra ninguna fila**: ficha, contactos, correos, teléfonos, logotipo y bitácora se conservan;
   - desaparece del catálogo, la matriz, los indicadores, el total del Dashboard y los selectores (RFQ, estrategia de
     Gestión del Contratista, Suministros, Servicios Operativos);
   - su número queda **reservado**: un alta con ese número responde `409 CODE_TAKEN` «Ese número pertenece a un proveedor
     eliminado y queda reservado; usa otro número».
4. **Con historial** → `409 SUPPLIER_HAS_HISTORY`, con la lista de lo que lo menciona y el botón **«Abrir ficha para
   cambiarlo a «Inactivo»»**. La recomendación es cambiar su estatus a **Inactivo**; su historial se conserva.

### Qué cuenta como historial

- El servidor lo comprueba con la cuenta API, con el proveedor bloqueado (`SELECT … FOR UPDATE`), en **todas** las llaves
  foráneas hacia `suppliers` y `business_entities`. Así, una tabla nueva del esquema también cuenta.
- Las que existen hoy: RFQ, cotizaciones del proveedor, adjudicaciones, órdenes de compra, servicios operativos, lotes de
  abastecimiento y **suministros registrados** (`supplier_offerings`). También cuentan firmas, notificaciones, mensajes
  pendientes, eventos del flujo y ejecuciones comerciales que lo mencionen.
- **No** son historial sus propias referencias: la ficha, sus contactos y canales, sus archivos, la bitácora y el mapa de
  importación.
- Los suministros cuentan porque son registros comerciales del proveedor. Si un proveedor sin uso tiene un suministro dado
  de alta por error, la ficha del suministro puede cambiarse a «Inactivo», pero el proveedor seguirá sin poder eliminarse.

## Servidor

- `DELETE /api/v1/catalogs/suppliers/{id}` con JSON `{code, reason?}`.
- Controles:
  - sesión con la sección Proveedores y «Puede editar registros»;
  - CSRF;
  - `Idempotency-Key`: la repetición devuelve la misma respuesta y la misma clave con otro contenido responde 409;
  - `If-Match` = versión: sin él responde 428; con una versión vieja, `412 STALE_VERSION` y el diálogo recarga los datos;
  - `422 CODE_MISMATCH` si el número no coincide;
  - `404` si no existe o ya está eliminado;
  - `503 SUPPLIER_HISTORY_UNAVAILABLE` si la cuenta API no puede ver alguna referencia obligatoria. En ese caso no se
    elimina nada.
- Una sola transacción. La bitácora `supplier.delete` registra la eliminación lógica, el número reservado, el motivo (o uno
  automático: «Proveedor sin historial eliminado desde la matriz de proveedores.») y la ficha anterior.
- Clases:
  - `SupplierHistoryReadRepository`, con la misma lógica que Clientes;
  - `SupplierWriteRepository::delete` y `SupplierHasHistory`;
  - `SupplierWriteController::delete`.

  La validación de la confirmación (`deleteRequest`) es común con Clientes en `CatalogWriteController`.
- El total de proveedores del Dashboard (`analytics/overview`) ya no cuenta los eliminados.

**Permisos:** los mismos **35** de `catalogwrite`, sin migraciones. En la PC no hay que activar nada si el guardado de
Proveedores ya funciona: basta actualizar el código y recargar la página con Ctrl+F5.

**Siguen bloqueados:** restaurar un proveedor eliminado, la eliminación física y guardar la importación de Excel de
Proveedores.

## Interfaz

`src/views/catalog/DeleteCatalogDialog.jsx` es el diálogo común de Clientes y Proveedores. Conserva los mismos
identificadores de prueba que el de Clientes; `DeleteClientDialog.jsx` es ahora un envoltorio. La llamada es
`deleteCatalogRecord` en `src/views/catalog/writeApi.js`.

Al eliminar, la matriz y los selectores se recargan solos. Si la ficha abierta era la del proveedor eliminado, queda vacía.

Se quitó el aviso amarillo superior de Proveedores, a petición del usuario y como en Clientes: alta, edición y ELIMINAR ya
guardan. Lo único que sigue bloqueado, guardar la importación, se explica en la tarjeta «Importar Excel», debajo del botón
deshabilitado «Guardar en MariaDB».

## Pruebas (base sintética)

| Prueba | Resultado |
|---|---|
| `tests/suppliers_delete_http_check.py`: 401/403/CSRF/415/422/428/412, número distinto, idempotencia, filas intactas, número reservado, Dashboard, selector de Servicios, bitácora, motivo automático, historial por suministro; **solo base desechable** | 34/34 |
| `tests/frontend/suppliers_delete_ui_e2e.cjs`: diálogo, confirmación por número, 200, matriz y selector sin el eliminado, número reservado, 409 con «Abrir ficha», Escape/Cancelar, 412 con recarga, móvil, sin aviso superior y nota de la importación; **solo base desechable** | 28/28 |
| `tests/clients_delete_import_http_check.py`: Clientes, tras compartir `deleteRequest` | 54/54 |
| `tests/frontend/clients_portal_ui_e2e.cjs`: Clientes, tras compartir el diálogo | 80/80 |
| `tests/suppliers_write_http_check.py` / `tests/frontend/suppliers_write_ui_e2e.cjs` | 37/37 · 36/36 |
| `tests/offerings_write_http_check.py` | 29/29 |
| `tests/frontend/modules_smoke_e2e.cjs` | 39/39 |
