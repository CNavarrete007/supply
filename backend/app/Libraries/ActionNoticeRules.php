<?php

declare(strict_types=1);

namespace App\Libraries;

/**
 * Campana en tiempo real (17 dic 2026; autorizado por el usuario: «Habilita la campana en tiempo real, en cuanto el usuario haga
 * una petición, este notifique en tiempo real y se vaya guardando por fecha», destinatario «Solo a quien la hizo», áreas
 * «Requisiciones y cambios», «Cotización al cliente», «Órdenes de compra» y «Recepción, entrega, factura»).
 *
 * Ampliación (17 dic 2026; «al guardar o dar de alta en cada formulario no lo notifica en la campanita»): TODOS los formularios que
 * guardan en MariaDB (catálogos, usuarios y roles, configuración, contratista, gestión, servicios, RFQ y cotización del proveedor,
 * cambio de contraseña). Solo quedan fuera las rutas de EXCLUDED (iniciar/cerrar sesión, la propia campana y el portal del cliente).
 *
 * Solo registrar, actualizar y eliminar (21 dic 2026; el usuario eligió «Dejan de notificar (Recomendado)» para lo demás: «la función y
 * lógica que quiero que lleve la campanita es al registrar/guardar, actualizar y eliminar en cada módulo de cada una de las clases desde
 * control, catálogos, operación y seguimiento»). Cada regla tiene un tipo (KIND_OF): create = Registro (alta, «Guardar» de algo nuevo,
 * registrar recepciones, entregas, firmas, solicitudes e importaciones), update = Actualización (editar y guardar cambios de un registro
 * o una pestaña de Configuración), delete = Eliminación. Las acciones de flujo (autorizar, revisar, devolver, validar, emitir PDF,
 * registrar envío o decisión, decidir o retirar cambios, revisar constancias, marcar RFQ enviada, cancelar factura, clave y portal del
 * cliente, bloquear/activar usuarios, Master Admin, contraseña) tienen tipo null: siguen cubiertas aquí (la prueba exige clasificar
 * toda escritura de Routes.php) pero NO notifican. El tipo viaja en notification_type = action.<área>.<tipo>.
 *
 * Tabla de peticiones que generan una notificación PROPIA al terminar bien (2xx, no repetida). Clase pura (sin base de datos):
 * la usa el filtro ActionNotice y la prueba tests/action_notice_rules_test.php. Nunca se notifica a otra persona. Los textos nunca
 * incluyen claves del portal ni contraseñas, aunque la respuesta las traiga.
 */
final class ActionNoticeRules
{
    /** Área → etiqueta (tipo de notificación action.<área>). */
    public const AREAS = [
        'requisition' => 'Requisiciones y cambios',
        'customer_quote' => 'Cotización al cliente',
        'purchase_order' => 'Órdenes de compra',
        'reception' => 'Recepción y entrega',
        'invoice' => 'Factura',
        'client' => 'Clientes',
        'supplier' => 'Proveedores',
        'offering' => 'Suministros de proveedores',
        'category' => 'Categorías',
        'contractor' => 'Contratista',
        'contractor_mgmt' => 'Gestión del Contratista',
        'service' => 'Servicios Operativos',
        'rfq' => 'Cotizaciones · RFQ y proveedor',
        'users' => 'Usuarios y roles',
        'settings' => 'Configuración',
        'account' => 'Tu cuenta',
    ];

    /**
     * Rutas de escritura que NUNCA notifican: iniciar/cerrar sesión (no es un formulario de datos), la propia campana (sería un ciclo)
     * y el portal del cliente (no es un usuario interno). La prueba comprueba que toda otra escritura de Routes.php tenga regla.
     */
    public const EXCLUDED = [
        'POST api/v1/auth/login', 'POST api/v1/auth/logout', 'POST api/v1/notifications', 'POST api/v1/notifications/read',
        'POST api/v1/portal/client/login', 'POST api/v1/portal/client/logout',
    ];

    /** Marcadores de la ruta: {u} id público (UUID), {role} firma de la OC, {tab} pestaña de Configuración, {code} código de rol o categoría. */
    private const PLACEHOLDERS = [
        'u' => '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}',
        'role' => 'buyer|preparer|authorizer',
        'tab' => 'identity|parameters|approvals|conditions|email',
        'code' => '[A-Za-z0-9][A-Za-z0-9_.\\-]{0,63}',
    ];

    private const TABS = ['identity' => 'Identidad y formatos', 'parameters' => 'Matriz de parámetros', 'approvals' => 'Aprobaciones de cotización',
        'conditions' => 'Condiciones de cotización', 'email' => 'Correos automáticos'];

    /**
     * [método, ruta (sin barra inicial), área, código, origen preferido del documento ligado: body = id de la respuesta, url = primer
     * id de la ruta, none = sin documento ligado (catálogos sin expediente, usuarios, roles, configuración)].
     * @var list<array{0:string,1:string,2:string,3:string,4:string}>
     */
    private const RULES = [
        // Requisiciones y cambios
        ['POST', 'api/v1/recovery/requisitions', 'requisition', 'req.create', 'body'],
        ['POST', 'api/v1/recovery/requisitions/from-history', 'requisition', 'req.history', 'body'],
        ['PUT', 'api/v1/recovery/requisitions/{u}', 'requisition', 'req.update', 'url'],
        ['POST', 'api/v1/recovery/requisitions/{u}/regularization', 'requisition', 'req.regularize', 'url'],
        ['POST', 'api/v1/requisitions/drafts', 'requisition', 'draft.create', 'body'],
        ['PUT', 'api/v1/requisitions/drafts/{u}', 'requisition', 'draft.update', 'url'],
        ['POST', 'api/v1/recovery/requisitions/{u}/changes', 'requisition', 'change.create', 'body'],
        ['POST', 'api/v1/recovery/changes/{u}/decision', 'requisition', 'change.decision', 'url'],
        ['POST', 'api/v1/recovery/changes/{u}/withdraw', 'requisition', 'change.withdraw', 'url'],
        ['POST', 'api/v1/recovery/changes/{u}/commercial-reconciliation', 'requisition', 'change.reconciliation', 'url'],
        ['POST', 'api/v1/recovery/changes/{u}/commercial-executions', 'requisition', 'change.execution', 'url'],
        ['POST', 'api/v1/recovery/changes/{u}/commercial-executions/{u}/review', 'requisition', 'change.execution_review', 'url'],
        // Cotización al cliente
        ['POST', 'api/v1/quotes/customer-quotes', 'customer_quote', 'cq.create', 'body'],
        ['PUT', 'api/v1/quotes/customer-quotes/{u}', 'customer_quote', 'cq.update', 'url'],
        ['POST', 'api/v1/quotes/customer-quotes/{u}/validate-buyer', 'customer_quote', 'cq.validate_buyer', 'url'],
        ['POST', 'api/v1/quotes/customer-quotes/{u}/review', 'customer_quote', 'cq.review', 'url'],
        ['POST', 'api/v1/quotes/customer-quotes/{u}/authorize', 'customer_quote', 'cq.authorize', 'url'],
        ['POST', 'api/v1/quotes/customer-quotes/{u}/return', 'customer_quote', 'cq.return', 'url'],
        ['POST', 'api/v1/quotes/customer-quotes/{u}/issue', 'customer_quote', 'cq.issue', 'url'],
        ['POST', 'api/v1/quotes/customer-quotes/{u}/send', 'customer_quote', 'cq.send', 'url'],
        ['POST', 'api/v1/quotes/customer-quotes/{u}/decision', 'customer_quote', 'cq.decision', 'url'],
        // Órdenes de compra
        ['POST', 'api/v1/purchase-orders/{u}/modification-requests', 'purchase_order', 'po.modification', 'body'],
        ['POST', 'api/v1/purchase-orders/{u}/signatures/{role}', 'purchase_order', 'po.signature', 'url'],
        // Recepción, entrega y factura
        ['POST', 'api/v1/reception/receipts', 'reception', 'reception.receipt', 'body'],
        ['POST', 'api/v1/reception/deliveries', 'reception', 'reception.delivery', 'body'],
        ['POST', 'api/v1/invoices', 'invoice', 'invoice.create', 'body'],
        ['PUT', 'api/v1/invoices/{u}', 'invoice', 'invoice.update', 'url'],
        ['PATCH', 'api/v1/invoices/{u}/cancel', 'invoice', 'invoice.cancel', 'url'],
        ['DELETE', 'api/v1/invoices/{u}', 'invoice', 'invoice.delete', 'url'],
        // Clientes (ficha, importación, eliminación y portal; la clave del portal NUNCA se incluye). Clientes y proveedores NO se ligan a su
        // registro: «Eliminar» solo procede sin historial y una notificación ligada contaría como historial (notifications.entity_id).
        ['POST', 'api/v1/catalogs/clients', 'client', 'client.create', 'none'],
        ['PUT', 'api/v1/catalogs/clients/{u}', 'client', 'client.update', 'none'],
        ['DELETE', 'api/v1/catalogs/clients/{u}', 'client', 'client.delete', 'none'],
        ['POST', 'api/v1/catalogs/clients/import', 'client', 'client.import', 'none'],
        ['POST', 'api/v1/catalogs/clients/{u}/portal/key', 'client', 'client.portal_key', 'none'],
        ['POST', 'api/v1/catalogs/clients/{u}/portal/disable', 'client', 'client.portal_disable', 'none'],
        // Proveedores, suministros y categorías
        ['POST', 'api/v1/catalogs/suppliers', 'supplier', 'supplier.create', 'none'],
        ['PUT', 'api/v1/catalogs/suppliers/{u}', 'supplier', 'supplier.update', 'none'],
        ['DELETE', 'api/v1/catalogs/suppliers/{u}', 'supplier', 'supplier.delete', 'none'],
        ['POST', 'api/v1/catalogs/supplier-offerings', 'offering', 'offering.create', 'none'],
        ['PUT', 'api/v1/catalogs/supplier-offerings/{u}', 'offering', 'offering.update', 'none'],
        ['POST', 'api/v1/catalogs/categories', 'category', 'category.create', 'none'],
        ['PUT', 'api/v1/catalogs/categories/{code}', 'category', 'category.update', 'none'],
        ['DELETE', 'api/v1/catalogs/categories/{code}', 'category', 'category.delete', 'none'],
        // Contratista y Gestión del Contratista
        ['POST', 'api/v1/contractors', 'contractor', 'contractor.create', 'none'],
        ['PUT', 'api/v1/contractors/{u}', 'contractor', 'contractor.update', 'none'],
        ['POST', 'api/v1/contractor-management/validations', 'contractor_mgmt', 'mgmt.review_create', 'body'],
        ['PUT', 'api/v1/contractor-management/validations/{u}', 'contractor_mgmt', 'mgmt.review_update', 'url'],
        ['PUT', 'api/v1/contractor-management/strategy/{u}', 'contractor_mgmt', 'mgmt.strategy', 'url'],
        // Servicios Operativos
        ['POST', 'api/v1/services/requisitions', 'service', 'service.requisition', 'body'],
        ['POST', 'api/v1/services', 'service', 'service.create', 'body'],
        // Cotizaciones: RFQ y cotización del proveedor
        ['POST', 'api/v1/quotes/rfqs', 'rfq', 'rfq.create', 'body'],
        ['POST', 'api/v1/quotes/rfqs/{u}/mark-sent', 'rfq', 'rfq.sent', 'url'],
        ['POST', 'api/v1/quotes/supplier-quotes', 'rfq', 'sq.create', 'body'],
        ['PUT', 'api/v1/quotes/supplier-quotes/{u}', 'rfq', 'sq.update', 'url'],
        // Usuarios y roles
        ['POST', 'api/v1/users', 'users', 'user.create', 'none'],
        ['POST', 'api/v1/users/{u}', 'users', 'user.update', 'none'],
        ['POST', 'api/v1/users/{u}/status', 'users', 'user.status', 'none'],
        ['POST', 'api/v1/users/{u}/access', 'users', 'user.access', 'none'],
        ['POST', 'api/v1/roles', 'users', 'role.create', 'none'],
        ['POST', 'api/v1/roles/{code}', 'users', 'role.update', 'none'],
        ['DELETE', 'api/v1/roles/{code}', 'users', 'role.delete', 'none'],
        // Configuración (pestañas 1 a 5) y tu cuenta
        ['POST', 'api/v1/settings/{tab}', 'settings', 'settings.save', 'none'],
        ['POST', 'api/v1/auth/password/change', 'account', 'account.password', 'none'],
    ];

    private const SIGNATURES = ['buyer' => '«Compró»', 'preparer' => '«Preparó»', 'authorizer' => '«Autorizó»'];

    /** Tipos que notifica la campana (21 dic 2026) → etiqueta. */
    public const KINDS = ['create' => 'Registro', 'update' => 'Actualización', 'delete' => 'Eliminación'];

    /**
     * Código de la regla → tipo. Los códigos que no están aquí son acciones de flujo y no notifican. user.status depende de la acción
     * (solo «Eliminar» notifica; bloquear y activar no): ver kind().
     */
    private const KIND_OF = [
        // Registro
        'req.create' => 'create', 'req.history' => 'create', 'draft.create' => 'create', 'change.create' => 'create',
        'change.reconciliation' => 'create', 'change.execution' => 'create', 'cq.create' => 'create', 'po.modification' => 'create',
        'po.signature' => 'create', 'reception.receipt' => 'create', 'reception.delivery' => 'create', 'invoice.create' => 'create',
        'client.create' => 'create', 'client.import' => 'create', 'supplier.create' => 'create', 'offering.create' => 'create',
        'category.create' => 'create', 'contractor.create' => 'create', 'mgmt.review_create' => 'create', 'service.requisition' => 'create',
        'service.create' => 'create', 'rfq.create' => 'create', 'sq.create' => 'create', 'user.create' => 'create', 'role.create' => 'create',
        // Actualización
        'req.update' => 'update', 'req.regularize' => 'update', 'draft.update' => 'update', 'cq.update' => 'update', 'invoice.update' => 'update',
        'client.update' => 'update', 'supplier.update' => 'update', 'offering.update' => 'update', 'category.update' => 'update',
        'contractor.update' => 'update', 'mgmt.review_update' => 'update', 'mgmt.strategy' => 'update', 'sq.update' => 'update',
        'user.update' => 'update', 'role.update' => 'update', 'settings.save' => 'update',
        // Eliminación (lógica en facturas, clientes, proveedores y usuarios; física en categorías y roles sin uso)
        'invoice.delete' => 'delete', 'client.delete' => 'delete', 'supplier.delete' => 'delete', 'category.delete' => 'delete', 'role.delete' => 'delete',
    ];

    /**
     * Tipo de la petición que terminó bien: create | update | delete, o null si es una acción de flujo que no notifica.
     * @param array<string,mixed> $req Cuerpo JSON de la petición
     * @param array<string,mixed> $res Cuerpo JSON de la respuesta
     */
    public static function kind(array $rule, array $req = [], array $res = []): ?string
    {
        if (($rule['code'] ?? '') === 'user.status') {
            return (string) ($res['action'] ?? ($req['action'] ?? '')) === 'delete' ? 'delete' : null;
        }
        return self::KIND_OF[$rule['code'] ?? ''] ?? null;
    }

    /** Códigos que nunca notifican (acciones de flujo), para la guía y las pruebas. @return list<string> */
    public static function silentCodes(): array
    {
        return array_values(array_unique(array_filter(array_map(static fn ($r) => $r[3], self::RULES),
            static fn ($c) => ! isset(self::KIND_OF[$c]) && $c !== 'user.status')));
    }

    /**
     * Notificaciones guardadas ANTES del 21 dic 2026 (tipo action.<área>, sin el tipo): la campana muestra solo las de registrar,
     * actualizar y eliminar, reconocidas por el verbo final de su título (los títulos los genera esta clase). Las de acciones de flujo
     * siguen en MariaDB (no se borra nada) pero ya no se muestran ni se cuentan. Patrones de MariaDB (REGEXP) y de PHP (legacyKind).
     */
    public const LEGACY_CRUD_REGEXP = '(registrad[oa]|cread[oa]|creada desde historial|dado de alta|guardada|actualizad[oa]|eliminad[oa]|regularizada|firmada)( ·| [(]|$)';
    public const LEGACY_SILENT_REGEXP = '(envío registrado|decisión del cliente registrada|: acceso actualizado)$';

    /** Tipo de una notificación antigua por su título (null = acción de flujo, no se muestra). */
    public static function legacyKind(string $title): ?string
    {
        $t = trim($title);
        if (preg_match('/' . self::LEGACY_SILENT_REGEXP . '/iu', $t) || ! preg_match('/' . self::LEGACY_CRUD_REGEXP . '/iu', $t, $m)) {
            return null;
        }
        if (str_starts_with($t, 'Importación de clientes')) {
            return 'create';
        }
        $verb = mb_strtolower($m[1]);
        if (str_starts_with($verb, 'eliminad')) {
            return 'delete';
        }
        return str_starts_with($verb, 'actualizad') || $verb === 'guardada' || $verb === 'regularizada' ? 'update' : 'create';
    }

    /** @return list<array{method:string,path:string,area:string,code:string}> Todas las peticiones cubiertas (para la guía y las pruebas). */
    public static function all(): array
    {
        return array_map(static fn ($r) => ['method' => $r[0], 'path' => $r[1], 'area' => $r[2], 'code' => $r[3]], self::RULES);
    }

    /**
     * @return array{area:string,code:string,prefer:string,ids:list<string>,role:?string,param:?string}|null Regla de la petición (null =
     * no genera notificación). ids = ids públicos de la ruta, en orden y en minúsculas; role = firma de la OC; param = pestaña de
     * Configuración o código de rol/categoría.
     */
    public static function match(string $method, string $path): ?array
    {
        $method = strtoupper($method);
        $path = trim($path, '/');
        foreach (self::RULES as [$m, $pattern, $area, $code, $prefer]) {
            if ($m !== $method) {
                continue;
            }
            $types = [];
            $regex = '#^' . preg_replace_callback('/\\\{(u|role|tab|code)\\\}/', static function ($x) use (&$types) {
                $types[] = $x[1];
                return '(' . self::PLACEHOLDERS[$x[1]] . ')';
            }, preg_quote($pattern, '#')) . '$#D';
            if (preg_match($regex, $path, $hit) !== 1) {
                continue;
            }
            $ids = [];
            $role = null;
            $param = null;
            foreach (array_slice($hit, 1) as $i => $value) {
                if ($types[$i] === 'u') {
                    $ids[] = strtolower($value);
                } elseif ($types[$i] === 'role') {
                    $role = $value;
                } else {
                    $param = $value;
                }
            }
            return ['area' => $area, 'code' => $code, 'prefer' => $prefer, 'ids' => $ids, 'role' => $role, 'param' => $param];
        }
        return null;
    }

    /** La petición terminó bien pero no cambió nada en MariaDB (p. ej. una pestaña de Configuración guardada sin cambios): no se notifica. */
    public static function nothingSaved(array $res): bool
    {
        return ($res['saved'] ?? true) === false;
    }

    /** Texto seguro de la respuesta o la petición (solo escalares, sin saltos de línea ni caracteres de control). */
    private static function s(mixed $v, int $max = 120): string
    {
        if (! is_scalar($v)) {
            return '';
        }
        $t = trim((string) preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string) $v));
        return mb_strlen($t) > $max ? mb_substr($t, 0, $max - 1) . '…' : $t;
    }

    /**
     * Título y mensaje de la notificación propia. $folio = folio del documento ligado leído de MariaDB (o el de la respuesta).
     * @param array<string,mixed> $req Cuerpo JSON de la petición (vacío en multipart)
     * @param array<string,mixed> $res Cuerpo JSON de la respuesta
     * @return array{title:string,message:string}
     */
    public static function text(array $rule, ?string $folio, array $req, array $res): array
    {
        $f = self::s($folio ?? '', 80);
        if ($f === '') {
            $f = self::s($res['folio'] ?? '', 80);
        }
        $doc = $f !== '' ? ' ' . $f : '';
        $lines = (int) ($res['line_count'] ?? 0);
        $withLines = $lines > 0 ? ' con ' . $lines . ' partida' . ($lines === 1 ? '' : 's') : '';
        switch ($rule['code']) {
            case 'req.create':
                return ['title' => 'Requisición' . $doc . ' registrada', 'message' => 'Registraste la requisición' . $doc . $withLines . '.'];
            case 'req.history':
                return ['title' => 'Requisición' . $doc . ' creada desde historial', 'message' => 'Creaste la requisición' . $doc . ' a partir del historial' . $withLines . '.'];
            case 'req.update':
                return ['title' => 'Requisición' . $doc . ' actualizada', 'message' => 'Guardaste cambios en la requisición' . $doc . '.'];
            case 'req.regularize':
                return ['title' => 'Requisición' . $doc . ' regularizada', 'message' => 'Registraste la regularización de la requisición' . $doc . ' (el folio original se conserva).'];
            case 'draft.create':
                return ['title' => 'Borrador de requisición' . $doc . ' registrado', 'message' => 'Registraste el borrador de requisición' . $doc . $withLines . '.'];
            case 'draft.update':
                return ['title' => 'Borrador de requisición' . $doc . ' actualizado', 'message' => 'Guardaste cambios en el borrador de requisición' . $doc . '.'];
            case 'change.create':
                return ['title' => 'Solicitud de cambio' . $doc . ' registrada', 'message' => 'Registraste la solicitud de cambio' . $doc . '; queda pendiente de la revisión de otro administrador.'];
            case 'change.decision':
                $status = (string) ($res['status'] ?? '');
                $what = ($req['decision'] ?? '') === 'reject' || $status === 'rejected' ? 'rechazada' : ($status === 'applied' ? 'aprobada y aplicada' : 'aprobada');
                return ['title' => 'Solicitud de cambio' . $doc . ' ' . $what, 'message' => 'Registraste tu decisión sobre la solicitud de cambio' . $doc . ': ' . $what . '.'];
            case 'change.withdraw':
                return ['title' => 'Solicitud de cambio' . $doc . ' retirada', 'message' => 'Retiraste la solicitud de cambio' . $doc . '.'];
            case 'change.reconciliation':
                return ['title' => 'Conciliación comercial registrada ·' . $doc, 'message' => 'Registraste la conciliación comercial de la solicitud de cambio' . $doc . ' (solo historial: no cambia cotizaciones ni OC).'];
            case 'change.execution':
                return ['title' => 'Constancia de ejecución registrada ·' . $doc, 'message' => 'Registraste una constancia de ejecución de la solicitud de cambio' . $doc . '; queda pendiente de revisión independiente.'];
            case 'change.execution_review':
                $what = ($req['decision'] ?? '') === 'rejected' ? 'rechazada' : 'verificada';
                return ['title' => 'Constancia de ejecución ' . $what . ' ·' . $doc, 'message' => 'Registraste tu revisión de la constancia de ejecución de la solicitud de cambio' . $doc . ': ' . $what . '.'];
            case 'cq.create':
                return ['title' => 'Cotización' . $doc . ' creada', 'message' => 'Creaste el borrador de la cotización al cliente' . $doc . '.'];
            case 'cq.update':
                return ['title' => 'Cotización' . $doc . ' actualizada', 'message' => 'Guardaste cambios en la cotización al cliente' . $doc . '.'];
            case 'cq.validate_buyer':
                return ['title' => 'Cotización' . $doc . ': comprador validado', 'message' => 'Validaste al comprador de la cotización al cliente' . $doc . '.'];
            case 'cq.review':
                return ['title' => 'Cotización' . $doc . ' revisada', 'message' => 'Registraste la revisión interna de la cotización al cliente' . $doc . '.'];
            case 'cq.authorize':
                return ['title' => 'Cotización' . $doc . ' autorizada', 'message' => 'Autorizaste internamente la cotización al cliente' . $doc . '.'];
            case 'cq.return':
                return ['title' => 'Cotización' . $doc . ' devuelta a borrador', 'message' => 'Devolviste a borrador la cotización al cliente' . $doc . '.'];
            case 'cq.issue':
                return ['title' => 'Cotización' . $doc . ': PDF oficial emitido', 'message' => 'Emitiste el PDF oficial de la cotización al cliente' . $doc . '.'];
            case 'cq.send':
                return ['title' => 'Cotización' . $doc . ': envío registrado', 'message' => 'Registraste el envío de la cotización' . $doc . ' al cliente (SupplyFlow no envía correos).'];
            case 'cq.decision':
                $what = ['approved' => 'aprobada por el cliente', 'change_requested' => 'el cliente solicitó cambios', 'rejected' => 'rechazada por el cliente'][(string) ($req['decision'] ?? '')] ?? 'decisión del cliente registrada';
                return ['title' => 'Cotización' . $doc . ': ' . $what, 'message' => 'Registraste la decisión del cliente sobre la cotización' . $doc . ': ' . $what . '.'];
            case 'po.modification':
                $po = self::s($res['purchase_order_folio'] ?? '', 80);
                $who = self::s(is_array($res['approver'] ?? null) ? ($res['approver']['name'] ?? '') : '', 120);
                return ['title' => 'Solicitud de modificación' . $doc . ' registrada' . ($po !== '' ? ' · ' . $po : ''),
                    'message' => 'Registraste la solicitud de modificación' . $doc . ($po !== '' ? ' de la OC ' . $po : '') . '; queda pendiente de autorización'
                        . ($who !== '' ? ' de ' . $who : '') . '. La OC no cambia.'];
            case 'po.signature':
                $sig = self::SIGNATURES[$rule['role'] ?? ''] ?? 'de la OC';
                return ['title' => 'Firma ' . $sig . ' registrada · OC' . $doc, 'message' => 'Registraste la firma ' . $sig . ' de la OC' . $doc . ' como evidencia; la OC y su estatus no cambian.'];
            case 'reception.receipt':
                $po = self::s($res['purchase_order_folio'] ?? '', 80);
                $pct = isset($res['received_percent']) && is_numeric($res['received_percent']) ? ' (' . rtrim(rtrim(number_format((float) $res['received_percent'], 2, '.', ''), '0'), '.') . ' % recibido)' : '';
                return ['title' => 'Recepción' . $doc . ' registrada', 'message' => 'Registraste la recepción' . $doc . ($po !== '' ? ' de la OC ' . $po : '') . $pct . '.'];
            case 'reception.delivery':
                return ['title' => 'Entrega' . $doc . ' firmada', 'message' => 'Registraste el formato de entrega' . $doc . ' firmado y bloqueado.'];
            case 'invoice.create':
                $num = self::s($res['invoice_number'] ?? '', 80);
                return ['title' => 'Factura' . $doc . ' registrada', 'message' => 'Registraste la factura' . $doc . ($num !== '' ? ' (número ' . $num . ')' : '') . '.'];
            case 'invoice.update':
                return ['title' => 'Factura' . $doc . ' actualizada', 'message' => 'Guardaste cambios en la factura' . $doc . '.'];
            case 'invoice.cancel':
                return ['title' => 'Factura' . $doc . ' cancelada', 'message' => 'Cancelaste la factura' . $doc . '.'];
            case 'invoice.delete':
                return ['title' => 'Factura' . $doc . ' eliminada', 'message' => 'Eliminaste la factura' . $doc . ' (eliminación lógica: no se borra ninguna fila).'];
        }
        return self::formText($rule, $f, $req, $res);
    }

    /**
     * Textos de los formularios de catálogos, usuarios y roles, configuración, contratista, gestión, servicios, RFQ y cuenta. Nunca usa
     * la clave del portal ni contraseñas (la respuesta de «Generar clave» y de «reset_password» las trae una sola vez).
     * @return array{title:string,message:string}
     */
    private static function formText(array $rule, string $f, array $req, array $res): array
    {
        $code = self::s($res['code'] ?? '', 80);
        $name = self::s($res['name'] ?? '', 120);
        // Razón social: Contratista la envía como legal_name; Clientes y Proveedores, como name (la respuesta no la trae).
        $legal = self::s($res['legal_name'] ?? ($req['legal_name'] ?? (in_array($rule['area'], ['client', 'supplier'], true) ? ($req['name'] ?? '') : '')), 120);
        $sp = static fn (string $x) => $x !== '' ? ' ' . $x : '';
        $who = static fn (string $c, string $n) => trim($c . ($c !== '' && $n !== '' ? ' · ' : '') . $n);
        $q = static fn (string $x) => $x !== '' ? ' «' . $x . '»' : '';
        $n = static fn (mixed $x) => is_numeric($x) ? (int) $x : 0;
        $plural = static fn (int $k, string $one, string $many) => $k . ' ' . ($k === 1 ? $one : $many);
        switch ($rule['code']) {
            case 'client.create':
            case 'supplier.create':
                $what = $rule['code'] === 'client.create' ? 'cliente' : 'proveedor';
                return ['title' => ucfirst($what) . $sp($code) . ' registrado', 'message' => 'Registraste el ' . $what . $sp($who($code, $legal)) . '.'];
            case 'client.update':
            case 'supplier.update':
                $what = $rule['code'] === 'client.update' ? 'cliente' : 'proveedor';
                return ['title' => ucfirst($what) . $sp($code) . ' actualizado', 'message' => 'Guardaste cambios en el ' . $what . $sp($who($code, $legal)) . '.'];
            case 'client.delete':
            case 'supplier.delete':
                $what = $rule['code'] === 'client.delete' ? 'cliente' : 'proveedor';
                return ['title' => ucfirst($what) . $sp($code) . ' eliminado', 'message' => 'Eliminaste el ' . $what . $sp($who($code, $legal))
                    . ' (eliminación lógica: no se borra ninguna fila y el número queda reservado).'];
            case 'client.import':
                $c = is_array($res['counts'] ?? null) ? $res['counts'] : [];
                $left = $n($c['skipped'] ?? 0) + $n($c['duplicate_in_file'] ?? 0) + $n($c['reserved'] ?? 0) + $n($c['ambiguous'] ?? 0) + $n($c['invalid'] ?? 0);
                return ['title' => 'Importación de clientes guardada', 'message' => 'Guardaste la importación de clientes: ' . $plural($n($c['created'] ?? 0), 'nuevo', 'nuevos') . ', '
                    . $plural($n($c['created_incomplete'] ?? 0), 'nuevo incompleto (inactivo)', 'nuevos incompletos (inactivos)') . ', '
                    . $plural($n($c['updated'] ?? 0), 'actualizado', 'actualizados') . ', ' . $plural($n($c['unchanged'] ?? 0), 'sin cambios', 'sin cambios')
                    . ($left > 0 ? ' y ' . $plural($left, 'fila no guardada', 'filas no guardadas') : '') . '.'];
            case 'client.portal_key':
                return ['title' => 'Portal del cliente' . $sp($code) . ': clave generada', 'message' => 'Generaste una nueva clave de acceso al portal del cliente'
                    . $sp($who($code, $legal)) . '; las claves anteriores quedaron revocadas. Por seguridad, la clave no se guarda en la campana.'];
            case 'client.portal_disable':
                return ['title' => 'Portal del cliente' . $sp($code) . ' deshabilitado', 'message' => 'Deshabilitaste el portal del cliente' . $sp($who($code, $legal)) . '.'];
            case 'offering.create':
                return ['title' => 'Suministro' . $q($code) . ' registrado', 'message' => 'Registraste el suministro' . $q($code) . ' del proveedor.'];
            case 'offering.update':
                return ['title' => 'Suministro' . $q($code) . ' actualizado', 'message' => 'Guardaste cambios en el suministro' . $q($code) . '.'];
            case 'category.create':
            case 'category.update':
            case 'category.delete':
                $cat = $code !== '' ? $code : self::s($rule['param'] ?? '', 64);
                $what = ['category.create' => ['registrada', 'Registraste'], 'category.update' => ['actualizada', 'Guardaste cambios en'], 'category.delete' => ['eliminada', 'Eliminaste']][$rule['code']];
                return ['title' => 'Categoría' . $sp($cat) . ' ' . $what[0], 'message' => $what[1] . ' la categoría' . $sp($cat) . '.'];
            case 'contractor.create':
                return ['title' => 'Empresa contratista' . $sp($legal) . ' registrada', 'message' => 'Registraste la empresa contratista' . $sp($legal) . '.'];
            case 'contractor.update':
                // Su versión es una huella interna (no un consecutivo): no se muestra.
                return ['title' => 'Empresa contratista' . $sp($legal) . ' actualizada', 'message' => 'Guardaste cambios en la empresa contratista' . $sp($legal) . '.'];
            case 'mgmt.review_create':
                $reqf = self::s($res['requisition'] ?? '', 80);
                return ['title' => 'Validación' . $sp($f) . ' registrada', 'message' => 'Registraste la validación interna' . $sp($f) . ($reqf !== '' ? ' de la requisición ' . $reqf : '') . '.'];
            case 'mgmt.review_update':
                return ['title' => 'Validación' . $sp($f) . ' actualizada', 'message' => 'Guardaste cambios en la validación interna' . $sp($f) . '.'];
            case 'mgmt.strategy':
                $reqf = $f !== '' ? $f : self::s($res['requisition'] ?? '', 80);
                $pv = $n($res['plan_version'] ?? 0);
                return ['title' => 'Estrategia de' . $sp($reqf) . ' guardada' . ($pv > 0 ? ' (versión ' . $pv . ')' : ''),
                    'message' => 'Guardaste la estrategia y lotificación de la requisición' . $sp($reqf) . ': ' . $plural($n($res['lots'] ?? 0), 'lote', 'lotes') . ', '
                        . $plural($n($res['suppliers'] ?? 0), 'proveedor seleccionado', 'proveedores seleccionados') . '.'];
            case 'service.requisition':
                $type = self::s($res['service_type'] ?? '', 80);
                return ['title' => 'Requisición de servicio' . $sp($f) . ' registrada', 'message' => 'Registraste la requisición de servicio' . $sp($f) . ($type !== '' ? ' (' . $type . ')' : '') . '.'];
            case 'service.create':
                $reqf = self::s($res['requisition'] ?? '', 80);
                return ['title' => 'Servicio' . $sp($f) . ' registrado', 'message' => 'Registraste el expediente de servicio' . $sp($f) . ($reqf !== '' ? ' de la requisición ' . $reqf : '') . '.'];
            case 'rfq.create':
                $sup = self::s($res['supplier_name'] ?? '', 120);
                $items = $n($res['items'] ?? 0);
                return ['title' => 'RFQ' . $sp($f) . ' registrada', 'message' => 'Registraste la RFQ' . $sp($f) . ($sup !== '' ? ' a ' . $sup : '') . ($items > 0 ? ' con ' . $plural($items, 'partida', 'partidas') : '') . '.'];
            case 'rfq.sent':
                return ['title' => 'RFQ' . $sp($f) . ' enviada', 'message' => 'Marcaste la RFQ' . $sp($f) . ' como enviada (SupplyFlow no envía correos).'];
            case 'sq.create':
                $sup = self::s($res['supplier_name'] ?? '', 120);
                $rfq = self::s($res['rfq'] ?? '', 80);
                return ['title' => 'Cotización del proveedor' . $sp($f) . ' registrada', 'message' => 'Registraste la cotización' . $sp($f) . ($sup !== '' ? ' de ' . $sup : '') . ($rfq !== '' ? ' contra la RFQ ' . $rfq : '') . '.'];
            case 'sq.update':
                return ['title' => 'Cotización del proveedor' . $sp($f) . ' actualizada', 'message' => 'Guardaste cambios en la cotización del proveedor' . $sp($f) . '.'];
            case 'user.create':
                return ['title' => 'Usuario' . $sp($name) . ' dado de alta', 'message' => 'Diste de alta al usuario' . $sp($name) . '.'];
            case 'user.update':
                $closed = $n($res['sessions_revoked'] ?? 0) > 0 ? '; se cerraron sus sesiones abiertas' : '';
                return ['title' => 'Usuario' . $sp($name) . ' actualizado', 'message' => 'Guardaste cambios en el usuario' . $sp($name) . $closed . '.'];
            case 'user.status':
                $act = (string) ($res['action'] ?? ($req['action'] ?? ''));
                $x = ['block' => ['bloqueado', 'Bloqueaste al usuario' . $sp($name) . '; se cerraron sus sesiones abiertas.'],
                    'activate' => ['activado', 'Activaste al usuario' . $sp($name) . '.'],
                    'delete' => ['eliminado', 'Eliminaste al usuario' . $sp($name) . ' (eliminación lógica: no se borra ninguna fila).']][$act] ?? ['actualizado', 'Cambiaste el estatus del usuario' . $sp($name) . '.'];
                return ['title' => 'Usuario' . $sp($name) . ' ' . $x[0], 'message' => $x[1]];
            case 'user.access':
                $act = (string) ($res['action'] ?? ($req['action'] ?? ''));
                $x = ['grant_master_admin' => [': Master Admin otorgado', 'Otorgaste el acceso de Master Admin a' . $sp($name) . '.'],
                    'revoke_master_admin' => [': Master Admin retirado', 'Retiraste el acceso de Master Admin a' . $sp($name) . '.'],
                    'reset_password' => [': contraseña temporal generada', 'Generaste una contraseña temporal para' . $sp($name) . '. Por seguridad, la contraseña no se guarda en la campana.']][$act]
                    ?? [': acceso actualizado', 'Cambiaste el acceso del usuario' . $sp($name) . '.'];
                return ['title' => 'Usuario' . $sp($name) . $x[0], 'message' => $x[1]];
            case 'role.create':
                return ['title' => 'Rol' . $q($name) . ' creado', 'message' => 'Creaste el rol' . $q($name) . '.'];
            case 'role.update':
                $users = $n($res['users_affected'] ?? 0);
                return ['title' => 'Rol' . $q($name) . ' actualizado', 'message' => 'Guardaste cambios en el rol' . $q($name) . ($users > 0 ? ' (' . $plural($users, 'usuario', 'usuarios') . ' con este rol)' : '') . '.'];
            case 'role.delete':
                return ['title' => 'Rol' . $q($name) . ' eliminado', 'message' => 'Eliminaste el rol' . $q($name) . '.'];
            case 'settings.save':
                $tab = self::TABS[$rule['param'] ?? ''] ?? 'Configuración';
                $policy = ($rule['param'] ?? '') === 'approvals' && is_numeric($res['policy_version'] ?? null) ? '; política de aprobación vigente: versión ' . (int) $res['policy_version'] : '';
                return ['title' => 'Configuración guardada · ' . $tab, 'message' => 'Guardaste la pestaña «' . $tab . '» de Configuración' . $policy . '.'];
            case 'account.password':
                return ['title' => 'Cambiaste tu contraseña', 'message' => 'Tu contraseña se cambió. Por seguridad se cerraron tus sesiones abiertas; entra de nuevo con la nueva contraseña.'];
        }
        return ['title' => 'Petición registrada', 'message' => 'Tu petición quedó guardada.'];
    }
}
