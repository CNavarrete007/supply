<?php

use CodeIgniter\Router\RouteCollection;

/** @var RouteCollection $routes */
$routes->setAutoRoute(false);
$routes->get('api/v1/health', 'StatusController::health');
$routes->get('api/v1/ready', 'StatusController::ready');
$routes->get('api/v1/auth/csrf', 'AuthController::csrf');
$routes->post('api/v1/auth/login', 'AuthController::login');
$routes->get('api/v1/auth/me', 'AuthController::me');
$routes->post('api/v1/auth/logout', 'AuthController::logout');
$routes->post('api/v1/auth/password/change', 'AuthController::changePassword');
$routes->get('api/v1/users', 'UserDirectoryController::users');
// Usuarios y roles · gestión de acceso (25 nov 2026): credencial temporal y rol Master Admin con la cuenta useradmin.
$routes->get('api/v1/users/access-status', 'UserAccessController::status');
$routes->post('api/v1/users/(:segment)/access', 'UserAccessController::access/$1');
// Usuarios y roles · alta y actualización (9 dic 2026): ficha, credencial temporal, rol, permisos y fotografía (cuenta useradmin, 38 permisos).
$routes->get('api/v1/users/write-status', 'UserWriteController::status');
$routes->get('api/v1/users/companies', 'UserWriteController::companies');
$routes->post('api/v1/users', 'UserWriteController::create');
$routes->post('api/v1/users/(:segment)', 'UserWriteController::update/$1');
$routes->post('api/v1/users/(:segment)/status', 'UserWriteController::lifecycle/$1');
$routes->get('api/v1/users/(:segment)/photo', 'UserWriteController::photo/$1');
$routes->get('api/v1/roles', 'UserDirectoryController::roles');
// Usuarios y roles · guardar, editar y eliminar roles (10 dic 2026, cuenta useradmin, 44 permisos). write-status va ANTES de roles/(:segment).
$routes->get('api/v1/roles/write-status', 'RoleWriteController::writeStatus');
$routes->post('api/v1/roles', 'RoleWriteController::create');
$routes->post('api/v1/roles/(:segment)', 'RoleWriteController::update/$1');
$routes->delete('api/v1/roles/(:segment)', 'RoleWriteController::delete/$1');
// Usuarios y roles: functions observed in documents and audit log, Master Admin only, read-only.
$routes->get('api/v1/users/functions', 'UserDirectoryController::functions');
$routes->get('api/v1/audit-events', 'UserDirectoryController::auditEvents');
// Master Admin read-only catalogs; client portal credentials are NEVER exposed here.
// Requisición › Crear desde historial: política de recompra y catálogo histórico del cliente (solo lectura).
$routes->get('api/v1/requisition-history/catalog', 'RequisitionHistoryController::catalog');
// Requisición › Catálogo de categorías: estatus y uso (lectura) · alta, edición y eliminación de no usadas (cuenta catalogwrite).
// Diagnóstico de solo lectura: ¿está habilitado el guardado de catálogos (cuenta catalogwrite) en este equipo?
$routes->get('api/v1/catalogs/write-status', 'CatalogWriteStatusController::index');
// Monedas dadas de alta en esta base (solo lectura): las pantallas que guardan una moneda ofrecen solo las activas.
$routes->get('api/v1/catalogs/currencies', 'CurrencyCatalogController::index');
$routes->get('api/v1/catalogs/categories', 'CategoryCatalogController::index');
$routes->post('api/v1/catalogs/categories', 'CategoryWriteController::create');
$routes->put('api/v1/catalogs/categories/(:segment)', 'CategoryWriteController::update/$1');
$routes->delete('api/v1/catalogs/categories/(:segment)', 'CategoryWriteController::delete/$1');
$routes->get('api/v1/catalogs/clients', 'CatalogDirectoryController::clients');
$routes->get('api/v1/catalogs/clients/(:segment)', 'CatalogDirectoryController::client/$1');
$routes->post('api/v1/catalogs/clients', 'ClientWriteController::create');
// Clientes › Importar Excel: guardado en una transacción (16 dic 2026).
$routes->post('api/v1/catalogs/clients/import', 'ClientWriteController::import');
$routes->put('api/v1/catalogs/clients/(:segment)', 'ClientWriteController::update/$1');
// Clientes › Matriz › Eliminar: lógica y solo sin historial (16 dic 2026).
$routes->delete('api/v1/catalogs/clients/(:segment)', 'ClientWriteController::delete/$1');
$routes->get('api/v1/catalogs/clients/(:segment)/logo', 'ClientWriteController::logo/$1');
// Clientes › Registro › Portal del cliente: estado, «Generar y habilitar» la clave y «Deshabilitar portal» (16 dic 2026).
$routes->get('api/v1/catalogs/clients/(:segment)/portal', 'ClientPortalAccessController::status/$1');
$routes->post('api/v1/catalogs/clients/(:segment)/portal/key', 'ClientPortalAccessController::issue/$1');
$routes->post('api/v1/catalogs/clients/(:segment)/portal/disable', 'ClientPortalAccessController::disable/$1');
$routes->get('api/v1/catalogs/supplier-offerings', 'CatalogDirectoryController::supplierOfferings');
$routes->get('api/v1/catalogs/supplier-offerings/(:segment)', 'CatalogDirectoryController::supplierOffering/$1');
$routes->post('api/v1/catalogs/supplier-offerings', 'OfferingWriteController::create');
$routes->put('api/v1/catalogs/supplier-offerings/(:segment)', 'OfferingWriteController::update/$1');
$routes->get('api/v1/catalogs/suppliers', 'CatalogDirectoryController::suppliers');
$routes->post('api/v1/catalogs/suppliers', 'SupplierWriteController::create');
$routes->put('api/v1/catalogs/suppliers/(:segment)', 'SupplierWriteController::update/$1');
// 17 dic 2026 (autorizado: «Habilitar eliminar»): eliminación lógica de proveedores sin historial.
$routes->delete('api/v1/catalogs/suppliers/(:segment)', 'SupplierWriteController::delete/$1');
$routes->get('api/v1/catalogs/suppliers/(:segment)/logo', 'SupplierWriteController::logo/$1');
$routes->get('api/v1/catalogs/suppliers/(:segment)', 'CatalogDirectoryController::supplier/$1');
// SupplyFlow v0.5: read-only requisition matrix scoped by Master Admin organization.
// Cotizaciones y Comparativo: consultas Master Admin; las escrituras habilitadas están abajo (adjudicación y OC siguen bloqueadas).
$routes->get('api/v1/invoices', 'InvoiceController::index');
$routes->get('api/v1/invoices/control', 'InvoiceController::control');
$routes->get('api/v1/invoices/requisitions', 'InvoiceController::requisitions');
$routes->get('api/v1/invoices/requisitions/(:segment)', 'InvoiceController::requisition/$1');
// Factura · escrituras (cuenta invoicewrite; Master Admin, CSRF, Idempotency-Key, If-Match, bitácora). Registro con su archivo
// (FormData), edición (nueva revisión del documento si cambia el archivo), cancelación con motivo y eliminación LÓGICA; solo las
// facturas registradas en SupplyFlow. Descarga del archivo privado verificada por SHA-256.
$routes->get('api/v1/invoices/write-status', 'InvoiceWriteController::writeStatus');
$routes->post('api/v1/invoices', 'InvoiceWriteController::create');
$routes->put('api/v1/invoices/(:segment)', 'InvoiceWriteController::update/$1');
$routes->patch('api/v1/invoices/(:segment)/cancel', 'InvoiceWriteController::cancel/$1');
$routes->delete('api/v1/invoices/(:segment)', 'InvoiceWriteController::delete/$1');
$routes->get('api/v1/invoices/(:segment)/file', 'InvoiceController::file/$1');
$routes->get('api/v1/invoices/(:segment)', 'InvoiceController::show/$1');
$routes->get('api/v1/reception/matrix', 'ReceptionController::matrix');
$routes->get('api/v1/reception/orders', 'ReceptionController::orders');
$routes->get('api/v1/reception/orders/(:segment)', 'ReceptionController::order/$1');
$routes->get('api/v1/reception/receipts/(:segment)', 'ReceptionController::receipt/$1');
$routes->get('api/v1/reception/deliveries/(:segment)', 'ReceptionController::delivery/$1');
$routes->get('api/v1/reception/closure', 'ReceptionController::closure');
$routes->get('api/v1/reception/deliverable', 'ReceptionController::deliverable');
// Recepción y Entrega · imagen privada (fotografía o firma) de una recepción/entrega registrada en SupplyFlow (solo lectura).
$routes->get('api/v1/reception/(receipts|deliveries)/(:segment)/files/(:segment)', 'ReceptionController::file/$1/$2/$3');
// Recepción y Entrega · escrituras (cuenta receptionwrite; Master Admin, CSRF, Idempotency-Key, bitácora). La OC no cambia;
// no se editan, cancelan ni eliminan recepciones o entregas.
$routes->get('api/v1/reception/write-status', 'ReceptionWriteController::writeStatus');
$routes->post('api/v1/reception/receipts', 'ReceptionWriteController::createReceipt');
$routes->post('api/v1/reception/deliveries', 'ReceptionWriteController::createDelivery');
$routes->get('api/v1/contractors', 'ContractorController::index');
$routes->get('api/v1/contractors/(:segment)/personnel', 'ContractorController::personnel/$1');
// Contratista: edición de los datos de la empresa de la sesión (cuenta catalogwrite; CSRF, If-Match, Idempotency-Key, bitácora).
$routes->post('api/v1/contractors', 'ContractorWriteController::create'); // alta de empresa contratista (C1, tabla contractor_companies)
$routes->put('api/v1/contractors/(:segment)', 'ContractorWriteController::update/$1');
$routes->get('api/v1/contractors/(:segment)/logo', 'ContractorWriteController::logo/$1');
$routes->get('api/v1/contractor-management/validation-setup', 'ContractorManagementController::validationSetup');
$routes->get('api/v1/contractor-management/requisitions/(:segment)', 'ContractorManagementController::requisition/$1');
$routes->get('api/v1/contractor-management/strategy-setup', 'ContractorManagementController::strategySetup');
$routes->get('api/v1/contractor-management/strategy/(:segment)', 'ContractorManagementController::strategyRequisition/$1');
$routes->get('api/v1/contractor-management/validations', 'ContractorManagementController::validations');
$routes->get('api/v1/contractor-management/rules', 'ContractorManagementController::rules');
// Gestión del Contratista · escrituras (cuenta supplyflow_mgmtwrite_local, overlay compose.supply-mgmtwrite.yml; 25 nov 2026).
$routes->get('api/v1/contractor-management/write-status', 'ContractorMgmtWriteController::writeStatus');
$routes->post('api/v1/contractor-management/validations', 'ContractorMgmtWriteController::createReview');
$routes->put('api/v1/contractor-management/validations/(:segment)', 'ContractorMgmtWriteController::updateReview/$1');
$routes->put('api/v1/contractor-management/strategy/(:segment)', 'ContractorMgmtWriteController::saveStrategy/$1');
// Requisiciones › Control de cambios: historial y candidatos (solo lectura, cuenta API SELECT).
$routes->get('api/v1/requisition-changes', 'RequisitionChangeReadController::overview');
$routes->get('api/v1/requisition-changes/candidates', 'RequisitionChangeReadController::candidates');
// Portal del Cliente · vista previa interna (Master Admin, solo lectura): lo que vería cada cliente. Sin acceso externo.
$routes->get('api/v1/portal/preview/clients', 'ClientPortalPreviewController::clients');
$routes->get('api/v1/portal/preview/clients/(:segment)', 'ClientPortalPreviewController::client/$1');
$routes->get('api/v1/portal/preview/clients/(:segment)/requisitions/(:segment)', 'ClientPortalPreviewController::requisition/$1/$2');
$routes->get('api/v1/portal/preview/clients/(:segment)/quotes/(:segment)', 'ClientPortalPreviewController::quote/$1/$2');
// Portal del Cliente · acceso externo del cliente con su número y su clave (16 dic 2026): solo sus datos, en consulta.
$routes->post('api/v1/portal/client/login', 'ClientPortalController::login');
$routes->post('api/v1/portal/client/logout', 'ClientPortalController::logout');
$routes->get('api/v1/portal/client/session', 'ClientPortalController::session');
$routes->get('api/v1/portal/client/me', 'ClientPortalController::me');
$routes->get('api/v1/portal/client/logo', 'ClientPortalController::logo');
$routes->get('api/v1/portal/client/requisitions/(:segment)', 'ClientPortalController::requisition/$1');
$routes->get('api/v1/portal/client/quotes/(:segment)', 'ClientPortalController::quote/$1');
// Campana: notificaciones del usuario en sesión (solo lectura; marcar como leída no está habilitado).
$routes->get('api/v1/notifications', 'NotificationController::index');
// Campana · guardar avisos propios y marcar como leídas (cuenta notifywrite, 17 dic 2026).
$routes->get('api/v1/notifications/pulse', 'NotificationController::pulse');
$routes->get('api/v1/notifications/write-status', 'NotificationController::writeStatus');
$routes->post('api/v1/notifications', 'NotificationController::create');
$routes->post('api/v1/notifications/read', 'NotificationController::markRead');
// Configuración › pestañas 1 a 5: parámetros del original, política vigente, historial de correos y logotipo (solo lectura).
$routes->get('api/v1/settings', 'SettingsController::index');
$routes->get('api/v1/settings/email-log', 'SettingsController::emailLog');
$routes->get('api/v1/settings/email-quota', 'SettingsController::emailQuota');
$routes->get('api/v1/settings/logo', 'SettingsController::logo');
// Configuración › guardado de las pestañas 1 a 5 (14 dic 2026, cuenta settingswrite, overlay compose.supply-settingswrite.yml).
$routes->get('api/v1/settings/write-status', 'SettingsWriteController::writeStatus');
$routes->post('api/v1/settings/(identity|parameters|approvals|conditions|email)', 'SettingsWriteController::save/$1');
// Servicios › escrituras (cuenta servicewrite, Master Admin, CSRF + Idempotency-Key): requisición maestra de servicio y expediente.
// write-status va ANTES de services/(:segment) para que no se tome como identificador.
$routes->get('api/v1/services/write-status', 'ServiceWriteController::writeStatus');
$routes->post('api/v1/services/requisitions', 'ServiceWriteController::createRequisition');
$routes->post('api/v1/services', 'ServiceWriteController::createService');
$routes->get('api/v1/services/matrix', 'ServiceController::matrix');
// Servicios › Nueva solicitud: catálogo de tipos, referencia interna sugerida y disponibilidad (solo lectura).
$routes->get('api/v1/services/new-request', 'ServiceController::newRequest');
$routes->get('api/v1/services/new-request/reference', 'ServiceController::newRequestReference');
$routes->get('api/v1/services/new-request/availability', 'ServiceController::newRequestAvailability');
$routes->get('api/v1/services/new-request/contracting', 'ServiceController::newRequestContracting');
$routes->get('api/v1/services/(:segment)', 'ServiceController::show/$1');
$routes->get('api/v1/quotes/rfq-contacts', 'QuoteController::rfqContacts');
$routes->get('api/v1/quotes/customer-quote-setup', 'QuoteController::customerQuoteSetup');
$routes->get('api/v1/quotes/rfq-setup', 'QuoteController::rfqSetup');
$routes->get('api/v1/quotes/rfq-requisitions', 'QuoteController::rfqRequisitions');
$routes->get('api/v1/quotes/rfq-requisitions/(:segment)', 'QuoteController::rfqRequisition/$1');
$routes->get('api/v1/quotes/rfqs', 'QuoteController::rfqs');
$routes->get('api/v1/quotes/rfqs/(:segment)', 'QuoteController::rfq/$1');
$routes->get('api/v1/quotes/supplier-quotes', 'QuoteController::supplierQuotes');
$routes->get('api/v1/quotes/supplier-quotes/(:segment)', 'QuoteController::supplierQuote/$1');
// Cotizaciones › Registro de cotización (tarjeta 4): registro interno de la cotización del proveedor (cuenta quotewrite).
$routes->get('api/v1/quotes/supplier-quotes/(:segment)/document', 'QuoteController::supplierQuoteDocument/$1');
$routes->get('api/v1/quotes/write-status', 'SupplierQuoteWriteController::writeStatus');
$routes->post('api/v1/quotes/supplier-quotes', 'SupplierQuoteWriteController::create');
$routes->put('api/v1/quotes/supplier-quotes/(:segment)', 'SupplierQuoteWriteController::update/$1');
// Cotizaciones › Solicitud a proveedores (tarjeta 2): registro de la RFQ y Borrador → Enviada (tarjeta 3). Sin envío de correo.
$routes->post('api/v1/quotes/rfqs', 'SupplierQuoteWriteController::createRfq');
$routes->post('api/v1/quotes/rfqs/(:segment)/mark-sent', 'SupplierQuoteWriteController::markRfqSent/$1');
// Cotizaciones › Cotización formal al cliente (tarjeta 6): BORRADOR INTERNO (alta y edición). Autorizar, emitir, enviar y decidir: rutas propias abajo.
$routes->get('api/v1/quotes/customer-quotes/(:segment)/draft', 'QuoteController::customerQuoteDraft/$1');
$routes->get('api/v1/quotes/customer-quotes/(:segment)/internal', 'QuoteController::customerQuoteInternal/$1');
$routes->post('api/v1/quotes/customer-quotes', 'SupplierQuoteWriteController::createCustomerQuote');
$routes->put('api/v1/quotes/customer-quotes/(:segment)', 'SupplierQuoteWriteController::updateCustomerQuote/$1');
// Control interno de la cotización al cliente (30 nov 2026): validar comprador → revisar → autorizar; devolver a borrador.
$routes->post('api/v1/quotes/customer-quotes/(:segment)/validate-buyer', 'SupplierQuoteWriteController::customerQuoteStep/$1/validate_buyer');
$routes->post('api/v1/quotes/customer-quotes/(:segment)/review', 'SupplierQuoteWriteController::customerQuoteStep/$1/review');
$routes->post('api/v1/quotes/customer-quotes/(:segment)/authorize', 'SupplierQuoteWriteController::customerQuoteStep/$1/authorize');
$routes->post('api/v1/quotes/customer-quotes/(:segment)/return', 'SupplierQuoteWriteController::customerQuoteStep/$1/return');
// Cotizaciones › entrega al cliente (Fase 1, 3 dic 2026): PDF oficial (tarjeta 7), envío y decisión del cliente (tarjeta 9).
$routes->post('api/v1/quotes/customer-quotes/(:segment)/issue', 'SupplierQuoteWriteController::customerQuoteClient/$1/issue');
$routes->post('api/v1/quotes/customer-quotes/(:segment)/send', 'SupplierQuoteWriteController::customerQuoteClient/$1/send');
$routes->post('api/v1/quotes/customer-quotes/(:segment)/decision', 'SupplierQuoteWriteController::customerQuoteClient/$1/decision');
$routes->get('api/v1/quotes/customer-quotes/(:segment)/issued-document', 'QuoteController::issuedDocument/$1');
$routes->get('api/v1/quotes/customer-quotes/(:segment)/decision-evidence', 'QuoteController::decisionEvidence/$1');
$routes->get('api/v1/quotes/comparison', 'QuoteController::comparison');
$routes->get('api/v1/quotes/customer-quotes', 'QuoteController::customerQuotes');
$routes->get('api/v1/quotes/customer-quotes/(:segment)', 'QuoteController::customerQuote/$1');
$routes->get('api/v1/quotes/awards', 'QuoteController::awards');
$routes->get('api/v1/quotes/revisions', 'QuoteController::revisions');
// Órdenes de Compra: read-only, Master Admin only (issuing/authorizing/amending stays blocked).
$routes->get('api/v1/purchase-orders', 'PurchaseOrderController::index');
$routes->get('api/v1/purchase-orders/issuance', 'PurchaseOrderController::issuance');
$routes->get('api/v1/purchase-orders/tasks', 'PurchaseOrderController::tasks');
// Órdenes de Compra · escrituras (cuenta supplyflow_powrite_local). write-status va ANTES de purchase-orders/(:segment).
$routes->get('api/v1/purchase-orders/write-status', 'PurchaseOrderWriteController::writeStatus');
$routes->post('api/v1/purchase-orders/(:segment)/modification-requests', 'PurchaseOrderWriteController::createModificationRequest/$1');
$routes->post('api/v1/purchase-orders/(:segment)/signatures/(buyer|preparer|authorizer)', 'PurchaseOrderWriteController::recordSignature/$1/$2');
$routes->get('api/v1/purchase-orders/(:segment)/signatures/(buyer|preparer|authorizer)', 'PurchaseOrderWriteController::signature/$1/$2');
$routes->get('api/v1/purchase-orders/(:segment)', 'PurchaseOrderController::show/$1');
$routes->get('api/v1/matrix/requisitions', 'MatrixController::requisitions');
$routes->get('api/v1/matrix/requisitions/(:segment)', 'MatrixController::detail/$1');
$routes->get('api/v1/matrix/clients', 'MatrixController::clients');
// SupplyFlow v0.6: read-only metrics and requisition reports, Master Admin only.
$routes->get('api/v1/analytics/overview', 'AnalyticsController::overview');
// Flujo del Proceso: procesos por etapa (P2P 15 y S2C 8), indicadores y cuellos de botella (solo lectura).
$routes->get('api/v1/analytics/process-flow', 'ProcessFlowController::index');
$routes->get('api/v1/analytics/requisitions', 'AnalyticsController::requisitions');
$routes->get('api/v1/analytics/requisitions.csv', 'AnalyticsController::csv');

// v0.7: ONLY fresh requisition drafts; historical imports remain immutable.
$routes->get('api/v1/requisitions/drafts', 'RequisitionWriteController::drafts');
$routes->get('api/v1/requisitions/drafts/(:segment)', 'RequisitionWriteController::detail/$1');
$routes->post('api/v1/requisitions/drafts', 'RequisitionWriteController::create');
$routes->put('api/v1/requisitions/drafts/(:segment)', 'RequisitionWriteController::update/$1');

// RF1 recovery pilot. Original v0.7 QA endpoints remain unchanged.
$routes->get('api/v1/recovery/catalogs', 'RequisitionRecoveryController::catalogs');
$routes->get('api/v1/recovery/matrix', 'RequisitionRecoveryController::matrix');
$routes->get('api/v1/recovery/folio', 'RequisitionRecoveryController::folio');
// Backend increment R2: regularize RF1-owned provisional requisitions in place.
$routes->get('api/v1/recovery/requisitions/(:segment)/regularization/document', 'RequisitionRecoveryController::regularizationDocument/$1');
$routes->get('api/v1/recovery/requisitions/(:segment)/regularization', 'RequisitionRecoveryController::regularization/$1');
$routes->post('api/v1/recovery/requisitions/(:segment)/regularization', 'RequisitionRecoveryController::regularize/$1');
$routes->get('api/v1/recovery/requisitions/(:segment)/document', 'RequisitionRecoveryController::document/$1');
$routes->get('api/v1/recovery/requisitions/(:segment)', 'RequisitionRecoveryController::detail/$1');
$routes->post('api/v1/recovery/requisitions/from-history', 'RequisitionRecoveryController::createFromHistory');
$routes->post('api/v1/recovery/requisitions', 'RequisitionRecoveryController::create');
$routes->put('api/v1/recovery/requisitions/(:segment)', 'RequisitionRecoveryController::update/$1');

// R3A-R3C: specific paths MUST appear before generic changes/:segment.
$routes->get('api/v1/recovery/changes/review-queue', 'RequisitionChangeController::reviewQueue');
$routes->get('api/v1/recovery/changes/(:segment)/review', 'RequisitionChangeController::reviewDetail/$1');
$routes->get('api/v1/recovery/changes/(:segment)/impact', 'RequisitionChangeController::impact/$1');
$routes->get('api/v1/recovery/changes/(:segment)/commercial-reconciliation', 'RequisitionChangeController::commercialReconciliation/$1');
$routes->post('api/v1/recovery/changes/(:segment)/commercial-reconciliation', 'RequisitionChangeController::recordCommercialReconciliation/$1');
// R3C3 append-only commercial evidence and independent review; no document mutation.
$routes->get('api/v1/recovery/changes/(:segment)/commercial-executions', 'RequisitionChangeController::commercialExecutions/$1');
$routes->post('api/v1/recovery/changes/(:segment)/commercial-executions', 'RequisitionChangeController::recordCommercialExecution/$1');
$routes->post('api/v1/recovery/changes/(:segment)/commercial-executions/(:segment)/review', 'RequisitionChangeController::reviewCommercialExecution/$1/$2');
$routes->post('api/v1/recovery/changes/(:segment)/decision', 'RequisitionChangeController::decide/$1');
$routes->post('api/v1/recovery/changes/(:segment)/withdraw', 'RequisitionChangeController::withdraw/$1');
$routes->get('api/v1/recovery/changes', 'RequisitionChangeController::index');
$routes->get('api/v1/recovery/changes/(:segment)', 'RequisitionChangeController::detail/$1');
$routes->post('api/v1/recovery/requisitions/(:segment)/changes', 'RequisitionChangeController::create/$1');
