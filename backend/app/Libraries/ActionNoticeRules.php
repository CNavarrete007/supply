<?php

declare(strict_types=1);

namespace App\Libraries;

/**
 * Campana en tiempo real (17 dic 2026; autorizado por el usuario: «Habilita la campana en tiempo real, en cuanto el usuario haga
 * una petición, este notifique en tiempo real y se vaya guardando por fecha», destinatario «Solo a quien la hizo», áreas
 * «Requisiciones y cambios», «Cotización al cliente», «Órdenes de compra» y «Recepción, entrega, factura»).
 *
 * Tabla de peticiones que generan una notificación PROPIA al terminar bien (2xx, no repetida). Clase pura (sin base de datos):
 * la usa el filtro ActionNotice y la prueba tests/php/action_notice_rules_check.php. Nunca se notifica a otra persona.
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
    ];

    private const U = '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})';

    /**
     * [método, ruta (sin barra inicial), área, código, origen preferido del documento ligado: body = id de la respuesta, url = primer
     * id de la ruta].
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
    ];

    private const SIGNATURES = ['buyer' => '«Compró»', 'preparer' => '«Preparó»', 'authorizer' => '«Autorizó»'];

    /** @return list<array{method:string,path:string,area:string,code:string}> Todas las peticiones cubiertas (para la guía y las pruebas). */
    public static function all(): array
    {
        return array_map(static fn ($r) => ['method' => $r[0], 'path' => $r[1], 'area' => $r[2], 'code' => $r[3]], self::RULES);
    }

    /**
     * @return array{area:string,code:string,prefer:string,ids:list<string>,role:?string}|null Regla de la petición (null = no genera
     * notificación). ids = ids públicos de la ruta, en orden.
     */
    public static function match(string $method, string $path): ?array
    {
        $method = strtoupper($method);
        $path = trim($path, '/');
        foreach (self::RULES as [$m, $pattern, $area, $code, $prefer]) {
            if ($m !== $method) {
                continue;
            }
            $regex = str_replace(['\{u\}', '\{role\}'], [self::U, '(buyer|preparer|authorizer)'], '#^' . preg_quote($pattern, '#') . '$#D');
            if (preg_match($regex, $path, $hit)) {
                $parts = array_slice($hit, 1);
                $role = null;
                $ids = [];
                foreach ($parts as $p) {
                    if (isset(self::SIGNATURES[$p])) {
                        $role = $p;
                    } else {
                        $ids[] = strtolower($p);
                    }
                }
                return ['area' => $area, 'code' => $code, 'prefer' => $prefer, 'ids' => $ids, 'role' => $role];
            }
        }
        return null;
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
        $version = (int) ($res['version'] ?? 0);
        $ver = $version > 0 ? ' (versión ' . $version . ')' : '';
        switch ($rule['code']) {
            case 'req.create':
                return ['title' => 'Requisición' . $doc . ' registrada', 'message' => 'Registraste la requisición' . $doc . $withLines . '.'];
            case 'req.history':
                return ['title' => 'Requisición' . $doc . ' creada desde historial', 'message' => 'Creaste la requisición' . $doc . ' a partir del historial' . $withLines . '.'];
            case 'req.update':
                return ['title' => 'Requisición' . $doc . ' actualizada', 'message' => 'Guardaste cambios en la requisición' . $doc . $ver . '.'];
            case 'req.regularize':
                return ['title' => 'Requisición' . $doc . ' regularizada', 'message' => 'Registraste la regularización de la requisición' . $doc . ' (el folio original se conserva).'];
            case 'draft.create':
                return ['title' => 'Borrador de requisición' . $doc . ' registrado', 'message' => 'Registraste el borrador de requisición' . $doc . $withLines . '.'];
            case 'draft.update':
                return ['title' => 'Borrador de requisición' . $doc . ' actualizado', 'message' => 'Guardaste cambios en el borrador de requisición' . $doc . $ver . '.'];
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
                return ['title' => 'Cotización' . $doc . ' actualizada', 'message' => 'Guardaste cambios en la cotización al cliente' . $doc . $ver . '.'];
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
                return ['title' => 'Factura' . $doc . ' actualizada', 'message' => 'Guardaste cambios en la factura' . $doc . $ver . '.'];
            case 'invoice.cancel':
                return ['title' => 'Factura' . $doc . ' cancelada', 'message' => 'Cancelaste la factura' . $doc . '.'];
            case 'invoice.delete':
                return ['title' => 'Factura' . $doc . ' eliminada', 'message' => 'Eliminaste la factura' . $doc . ' (eliminación lógica: no se borra ninguna fila).'];
        }
        return ['title' => 'Petición registrada', 'message' => 'Tu petición quedó guardada.'];
    }
}
