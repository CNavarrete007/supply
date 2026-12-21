<?php

declare(strict_types=1);

namespace App\Filters;

use App\Libraries\ActionNoticeRules;
use App\Libraries\NotificationReadRepository;
use App\Libraries\NotificationWriteRepository;
use App\Libraries\NotificationWriteUnavailable;
use App\Libraries\SupplyAuthRepository;
use CodeIgniter\Filters\FilterInterface;
use CodeIgniter\HTTP\RequestInterface;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/**
 * Campana en tiempo real (17 dic 2026, «Solo a quien la hizo»): cuando una petición de Requisiciones y cambios, Cotización al
 * cliente, Órdenes de compra o Recepción/entrega/factura termina bien (2xx) y no es la repetición de una anterior (replayed), guarda
 * una notificación PROPIA (destinatario = remitente = usuario en sesión, tipo action.<área>) ligada a su documento, con la cuenta
 * notifywrite. Responde la cabecera X-SF-Notification con su id para que la campana la muestre al instante.
 *
 * Nunca cambia el resultado de la petición: si la cuenta no está activada o algo falla, la petición responde igual y la cabecera
 * X-SF-Notification-Status explica por qué no se guardó (la pantalla guarda entonces su propio aviso, como antes).
 *
 * Ampliación (17 dic 2026): todos los formularios (ActionNoticeRules). La persona se identifica al INICIO de la petición (before):
 * así también se notifica una petición que cierra su propia sesión, como el cambio de contraseña.
 *
 * Una por guardado (17 dic 2026): cada petición que guarda algo es UNA notificación (desde que los catálogos guardan solo con su
 * botón ya no se agrupan el alta y las ediciones de un mismo registro). No notifican: un reintento de la misma petición (replayed,
 * Idempotency-Key) ni un guardado que no cambió nada (saved = false).
 *
 * Solo registrar, actualizar y eliminar (21 dic 2026, pedido del usuario): las acciones de flujo (ActionNoticeRules::kind() = null)
 * ya no notifican; responden X-SF-Notification-Status: skipped. El tipo se guarda en notification_type = action.<área>.<tipo>.
 */
final class ActionNotice implements FilterInterface
{
    /** Persona en sesión al inicio de la petición en curso (una petición por proceso PHP). */
    private static ?array $actor = null;

    public function before(RequestInterface $request, $arguments = null)
    {
        self::$actor = null;
        if (ActionNoticeRules::match($request->getMethod(), $request->getUri()->getPath()) === null) {
            return null;
        }
        try {
            self::$actor = (new SupplyAuthRepository())->currentUser($_COOKIE['sf_session'] ?? null) ?: null;
        } catch (Throwable $e) {
            self::$actor = null;
        }
        return null;
    }

    public function after(RequestInterface $request, ResponseInterface $response, $arguments = null)
    {
        $status = $response->getStatusCode();
        if ($status < 200 || $status > 299) {
            return null;
        }
        $rule = ActionNoticeRules::match($request->getMethod(), $request->getUri()->getPath());
        if ($rule === null) {
            return null;
        }
        $res = json_decode((string) $response->getBody(), true);
        if (! is_array($res) || ($res['replayed'] ?? false) === true || ActionNoticeRules::nothingSaved($res)) {
            return null;
        }
        try {
            $req = [];
            $type = strtolower($request->getHeaderLine('Content-Type'));
            if (str_starts_with($type, 'application/json')) {
                $body = (string) $request->getBody();
                $decoded = strlen($body) <= 65536 ? json_decode($body, true, 64) : null;
                $req = is_array($decoded) ? $decoded : [];
            } elseif (str_starts_with($type, 'multipart/form-data')) {
                $payload = $request->getPost('payload');
                $decoded = is_string($payload) && strlen($payload) <= 65536 ? json_decode($payload, true, 64) : null;
                $req = is_array($decoded) ? $decoded : [];
            }
            $kind = ActionNoticeRules::kind($rule, $req, $res);
            if ($kind === null) {
                // Acción de flujo (autorizar, firmar decisiones, clave del portal, bloquear…): no es registrar, actualizar ni eliminar.
                self::$actor = null;
                $response->setHeader('X-SF-Notification-Status', 'skipped');
                return $response;
            }
            $actor = self::$actor ?? (new SupplyAuthRepository())->currentUser($_COOKIE['sf_session'] ?? null);
            self::$actor = null;
            if (! $actor) {
                return null;
            }
            $org = (int) $actor['organization_id'];
            $link = null;
            if ($rule['prefer'] !== 'none') {
                $bodyId = is_string($res['id'] ?? null) ? strtolower($res['id']) : null;
                $candidates = $rule['prefer'] === 'body' ? [$bodyId, ...$rule['ids']] : [...$rule['ids'], $bodyId];
                $link = (new NotificationReadRepository())->linkFor($org, array_values(array_filter($candidates)));
            }
            $text = ActionNoticeRules::text($rule, $link['folio'] ?? null, $req, $res);
            $saved = (new NotificationWriteRepository())->createAction($org, (int) $actor['id'], $rule['area'], $kind, $text['title'], $text['message'], $link['id'] ?? null);
            $response->setHeader('X-SF-Notification', $saved['id']);
            $response->setHeader('X-SF-Notification-Status', 'saved');
        } catch (NotificationWriteUnavailable $e) {
            $response->setHeader('X-SF-Notification-Status', 'unavailable');
        } catch (Throwable $e) {
            log_message('warning', 'ActionNotice: {class} {code}', ['class' => $e::class, 'code' => (string) $e->getCode()]);
            $response->setHeader('X-SF-Notification-Status', 'error');
        }
        return $response;
    }
}
