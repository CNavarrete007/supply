<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ActionNoticeRules;
use App\Libraries\ClientInput;
use App\Libraries\NotificationConflict;
use App\Libraries\NotificationReadRepository;
use App\Libraries\NotificationWriteInput;
use App\Libraries\NotificationWriteRepository;
use App\Libraries\NotificationWriteUnavailable;
use CodeIgniter\HTTP\ResponseInterface;
use InvalidArgumentException;
use Throwable;

/**
 * Campana de notificaciones. Cualquier usuario interno activo con sesión trabaja SOLO con sus notificaciones (destinatario =
 * usuario en sesión):
 * - GET  /api/v1/notifications               lectura (cuenta API, SELECT).
 * - GET  /api/v1/notifications/pulse         pulso ligero (total, no leídas, la más reciente) que la campana consulta cada 3 s.
 * - GET  /api/v1/notifications/write-status  diagnóstico de solo lectura de la cuenta de escritura (sin secretos).
 * - POST /api/v1/notifications               guarda un aviso propio (17 dic 2026, «Habilitar campana», «Solo a quien lo hizo»):
 *                                             JSON {title, message?, kind?}, CSRF e Idempotency-Key.
 * - POST /api/v1/notifications/read          marca como leídas las indicadas ({"ids": [...]}) o todas ({"all": true}), CSRF.
 * Además (campana en tiempo real, 17 dic 2026) el filtro App\Filters\ActionNotice guarda una notificación propia (action.<área>)
 * cuando una petición de las áreas de ActionNoticeRules termina bien.
 * Las escrituras usan la cuenta supplyflow_notifywrite_local (overlay compose.supply-notifywrite.yml); nunca crean notificaciones
 * para otra persona ni borran filas.
 */
final class NotificationController extends ReadOnlyModuleController
{
    public function index(): ResponseInterface
    {
        try {
            if ($denied = $this->guardUser()) {
                return $denied;
            }
            $f = $this->query(['status' => ['/^(all|unread)$/D', 'all']]);
            if ($f === null) {
                return $this->fail(422, 'INVALID_FILTER', 'Parámetros de consulta inválidos.');
            }
            return $this->respond(200, (new NotificationReadRepository())->mine((int) $this->actor['organization_id'], (int) $this->actor['id'], $f));
        } catch (Throwable) {
            log_message('error', 'SupplyFlow notifications unavailable.');
            return $this->fail(503, 'NOTIFICATIONS_UNAVAILABLE', 'No se pudieron consultar las notificaciones.');
        }
    }

    /** Pulso de la campana (campana en tiempo real, 17 dic 2026): una consulta mínima; la lista se pide solo si cambia. */
    public function pulse(): ResponseInterface
    {
        try {
            if ($denied = $this->guardUser()) {
                return $denied;
            }
            if ($this->request->getGet() !== []) {
                return $this->fail(422, 'INVALID_FILTER', 'Este recurso no acepta parámetros.');
            }
            return $this->respond(200, (new NotificationReadRepository())->pulse((int) $this->actor['organization_id'], (int) $this->actor['id']));
        } catch (Throwable) {
            log_message('error', 'SupplyFlow notifications pulse unavailable.');
            return $this->fail(503, 'NOTIFICATIONS_UNAVAILABLE', 'No se pudieron consultar las notificaciones.');
        }
    }

    private function failField(int $status, string $code, string $message, string $field): ResponseInterface
    {
        return $this->respond($status, ['error' => ['code' => $code, 'message' => $message, 'field' => $field]]);
    }

    private function csrfValid(): bool
    {
        $cookie = $_COOKIE['sf_csrf'] ?? '';
        $header = $this->request->getHeaderLine('X-SF-CSRF');
        $origin = $this->request->getHeaderLine('Origin');
        if ($origin !== '') {
            $parts = parse_url($origin);
            if (! is_array($parts) || ! isset($parts['host'])) {
                return false;
            }
            if (strtolower((string) $parts['host']) . (isset($parts['port']) ? ':' . $parts['port'] : '') !== strtolower($this->request->getHeaderLine('Host'))) {
                return false;
            }
        }
        return is_string($cookie) && preg_match('/^[a-f0-9]{64}$/D', $cookie) === 1 && preg_match('/^[a-f0-9]{64}$/D', $header) === 1 && hash_equals($cookie, $header);
    }

    /** Sesión + CSRF + JSON pequeño sin parámetros de consulta. Devuelve el cuerpo decodificado o la respuesta de error. */
    private function writeRequest(): array|ResponseInterface
    {
        try {
            $denied = $this->guardUser();
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible validar la sesión.');
        }
        if ($denied) {
            return $denied;
        }
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        $raw = (string) $this->request->getBody();
        if (strlen($raw) > 16384) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'Solicitud demasiado grande.');
        }
        try {
            $json = json_decode($raw, true, 4, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return $this->failField(422, 'INVALID_NOTIFICATION', NotificationWriteInput::message('body'), 'body');
        }
        if (! is_array($json) || ($json === [] && ! str_starts_with(ltrim($raw), '{'))) {
            return $this->failField(422, 'INVALID_NOTIFICATION', NotificationWriteInput::message('body'), 'body');
        }
        return $json;
    }

    private function handle(Throwable $e): ResponseInterface
    {
        if ($e instanceof InvalidArgumentException) {
            return $this->failField(422, 'INVALID_NOTIFICATION', NotificationWriteInput::message($e->getMessage()), $e->getMessage());
        }
        if ($e instanceof NotificationConflict) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage());
        }
        if ($e instanceof NotificationWriteUnavailable) {
            $messages = [
                'NOTIFY_WRITE_NOT_PROVISIONED' => 'El guardado de la campana no está disponible en este equipo. Puedes consultar tus notificaciones; para habilitarlo, contacta al administrador del sistema. No se guardó nada.',
                'NOTIFY_WRITE_ACCOUNT_REJECTED' => 'El guardado de la campana no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.',
            ];
            $code = $e->getMessage();
            return $this->fail(503, $code, $messages[$code] ?? 'No fue posible guardar en este momento. Intenta de nuevo; no se guardó nada.');
        }
        $errno = $e instanceof \mysqli_sql_exception ? (int) $e->getCode() : 0;
        if (in_array($errno, [1142, 1143, 1044], true)) {
            return $this->fail(503, 'NOTIFY_WRITE_GRANTS_INCOMPLETE', 'El guardado de la campana no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.');
        }
        log_message('error', 'SupplyFlow notification write failed: ' . get_class($e) . ' errno ' . $errno);
        return $this->fail(503, 'NOTIFY_WRITE_UNAVAILABLE', 'No se pudo completar el guardado. No se confirmaron cambios parciales.');
    }

    public function writeStatus(): ResponseInterface
    {
        try {
            $denied = $this->guardUser();
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible validar la sesión.');
        }
        if ($denied) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_FILTER', 'Este recurso no acepta parámetros.');
        }
        $body = ['enabled' => false, 'code' => 'NOTIFY_WRITE_UNAVAILABLE', 'expected_grants' => NotificationWriteRepository::expectedGrants(), 'missing_grants' => [],
            'recipients' => 'self', 'limits' => ['per_minute' => NotificationWriteRepository::PER_MINUTE, 'per_day' => NotificationWriteRepository::PER_DAY],
            // Campana en tiempo real: peticiones que generan notificación propia al terminar bien, y frecuencia del pulso.
            // Una por guardado (17 dic 2026): cada petición que guarda algo notifica; sin cambios (saved = false) o reintento, no.
            // Solo registrar, actualizar y eliminar (21 dic 2026): kinds = tipos que notifican; silent = acciones de flujo que ya no.
            'actions' => ['areas' => array_values(ActionNoticeRules::AREAS), 'endpoints' => count(ActionNoticeRules::all()), 'per' => 'save',
                'kinds' => array_keys(ActionNoticeRules::KINDS), 'silent' => count(ActionNoticeRules::silentCodes())],
            // Solo eventos (17 dic 2026): la campana muestra las notificaciones de peticiones y de flujo; los avisos de pantalla ya no.
            'shows' => 'events', 'pulse_seconds' => 3];
        try {
            $missing = (new NotificationWriteRepository())->missingGrants();
            $body['missing_grants'] = $missing;
            $body['enabled'] = $missing === [];
            $body['code'] = $missing === [] ? 'OK' : 'NOTIFY_WRITE_GRANTS_INCOMPLETE';
        } catch (NotificationWriteUnavailable $e) {
            $body['code'] = $e->getMessage();
        } catch (Throwable) {
            log_message('error', 'SupplyFlow notification write status check failed.');
        }
        return $this->respond(200, $body);
    }

    public function create(): ResponseInterface
    {
        $json = $this->writeRequest();
        if ($json instanceof ResponseInterface) {
            return $json;
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (! ClientInput::uuidValid($key)) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud. Intenta de nuevo.');
        }
        try {
            $in = NotificationWriteInput::notice($json);
            $out = (new NotificationWriteRepository())->create((int) $this->actor['organization_id'], (int) $this->actor['id'], $in, strtolower($key));
            return $this->respond(empty($out['replayed']) ? 201 : 200, $out);
        } catch (Throwable $e) {
            return $this->handle($e);
        }
    }

    public function markRead(): ResponseInterface
    {
        $json = $this->writeRequest();
        if ($json instanceof ResponseInterface) {
            return $json;
        }
        try {
            $ids = NotificationWriteInput::ids($json);
            return $this->respond(200, (new NotificationWriteRepository())->markRead((int) $this->actor['organization_id'], (int) $this->actor['id'], $ids));
        } catch (Throwable $e) {
            return $this->handle($e);
        }
    }
}
