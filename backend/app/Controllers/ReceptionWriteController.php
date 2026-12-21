<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ClientInput;
use App\Libraries\ReceptionConflict;
use App\Libraries\ReceptionInputError;
use App\Libraries\ReceptionWriteInput;
use App\Libraries\ReceptionWriteRepository;
use App\Libraries\ReceptionWriteUnavailable;
use App\Libraries\ModuleAccess;
use App\Libraries\SupplyAuthRepository;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/**
 * Recepción y Entrega · escrituras (Master Admin, cuenta supplyflow_receptionwrite_local; 8 dic 2026):
 * - GET  /api/v1/reception/write-status   diagnóstico de solo lectura de la cuenta (sin secretos).
 * - POST /api/v1/reception/receipts       tarjeta 1 «Registro de recepción» por partida, con fotografías (JPG privadas).
 * - POST /api/v1/reception/deliveries     tarjeta 2 «Formato de entrega al cliente»: partidas dentro del saldo, firmas de
 *                                          quien entrega y quien recibe, fotografías; queda firmado y bloqueado.
 * Sesión, CSRF (X-SF-CSRF), JSON, tamaño máximo, Idempotency-Key y errores comunes. La OC no cambia; no edita, cancela ni
 * elimina recepciones o entregas.
 */
final class ReceptionWriteController extends BaseController
{
    /** Cuerpo máximo (por debajo de client_max_body_size 12m de Nginx y post_max_size 12M de PHP). */
    private const MAX_BODY = 12000000;
    private array $actor = [];

    private function reply(int $status, array $data): ResponseInterface
    {
        return $this->response->setStatusCode($status)->setHeader('Cache-Control', 'private, no-store')->setHeader('X-Content-Type-Options', 'nosniff')->setJSON($data);
    }

    private function fail(int $status, string $code, string $message, array $extra = []): ResponseInterface
    {
        return $this->reply($status, ['error' => ['code' => $code, 'message' => $message] + $extra]);
    }

    /** Sección del rol dueña de estos registros (11 dic 2026, ModuleAccess). */
    private const ROLE_SECTIONS = [ModuleAccess::RECEPTION];

    /** @param 'write'|'read'|'master' $mode */
    private function authorize(string $mode = 'write'): ?ResponseInterface
    {
        try {
            $user = (new SupplyAuthRepository())->currentUser($_COOKIE['sf_session'] ?? null);
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible validar la sesión.');
        }
        if (! $user) {
            return $this->fail(401, 'NOT_AUTHENTICATED', 'Inicia sesión para continuar.');
        }
        // 11 dic 2026 (ModuleAccess): guardar = Master Admin o un rol con la sección y «Puede editar registros»; 'read' = la
        // sección; 'master' = solo Master Admin.
        $ok = match ($mode) {
            'master' => ModuleAccess::isMaster($user),
            'read' => ModuleAccess::canRead($user, self::ROLE_SECTIONS),
            default => ModuleAccess::canWrite($user, self::ROLE_SECTIONS),
        };
        if (! $ok) {
            [$code, $msg] = $mode === 'master' ? ModuleAccess::masterOnly('Esta operación') : ModuleAccess::denial($user, self::ROLE_SECTIONS, $mode !== 'read');
            return $this->fail(403, $code, $msg);
        }
        $this->actor = $user;
        return null;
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

    /** Common write boundary: session, role, CSRF, JSON, size and Idempotency-Key. Returns [json, key] or an error response. */
    private function boundary(): array|ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        $body = (string) $this->request->getBody();
        if (strlen($body) > self::MAX_BODY || (int) $this->request->getHeaderLine('Content-Length') > self::MAX_BODY) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'La solicitud excede 12 MB: quita alguna fotografía y vuelve a guardar.');
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (! ClientInput::uuidValid($key)) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud. Actualiza la pantalla y vuelve a intentarlo.');
        }
        try {
            $json = json_decode($body, true, 8, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            $json = null;
        }
        return [$json, strtolower($key)];
    }

    private function handle(Throwable $e, string $invalid): ResponseInterface
    {
        if ($e instanceof ReceptionInputError) {
            return $this->fail(422, $invalid, $e->getMessage(), ['field' => $e->field]);
        }
        if ($e instanceof ReceptionConflict) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage(), $e->field ? ['field' => $e->field] : []);
        }
        if ($e instanceof ReceptionWriteUnavailable) {
            $messages = [
                'RECEPTION_WRITE_NOT_PROVISIONED' => 'El guardado de Recepción y Entrega no está disponible en este equipo. Para habilitarlo, contacta al administrador del sistema. No se guardó nada.',
                'RECEPTION_WRITE_ACCOUNT_REJECTED' => 'El guardado de Recepción y Entrega no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.',
            ];
            $code = $e->getMessage();
            return $this->fail(503, $code, $messages[$code] ?? 'No fue posible guardar en este momento. Intenta de nuevo; no se guardó nada.');
        }
        $errno = $e instanceof \mysqli_sql_exception ? (int) $e->getCode() : 0;
        if (in_array($errno, [1142, 1143, 1044], true)) {
            return $this->fail(503, 'RECEPTION_WRITE_GRANTS_INCOMPLETE', 'El guardado de Recepción y Entrega no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.');
        }
        if ($errno === 1062) {
            return $this->fail(409, 'DUPLICATE_FOLIO', 'Otro registro tomó el mismo folio al mismo tiempo. No se guardó nada; vuelve a intentarlo.');
        }
        if ($e instanceof \RuntimeException && $e->getMessage() === 'RECEPTION_STORAGE_UNAVAILABLE') {
            log_message('error', 'SupplyFlow reception private storage unavailable.');
            return $this->fail(503, 'RECEPTION_STORAGE_UNAVAILABLE', 'No fue posible guardar las imágenes. Contacta al administrador del sistema. No se guardó nada.');
        }
        log_message('error', 'SupplyFlow reception write failed: ' . get_class($e) . ' errno ' . $errno);
        return $this->fail(503, 'RECEPTION_WRITE_UNAVAILABLE', 'No se pudo completar el guardado. No se confirmaron cambios parciales.');
    }

    public function writeStatus(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_FILTER', 'Parámetros de consulta inválidos.');
        }
        $body = ['enabled' => false, 'code' => 'RECEPTION_WRITE_UNAVAILABLE', 'expected_grants' => ReceptionWriteRepository::expectedGrants(), 'missing_grants' => [], 'read_only' => true];
        try {
            $missing = (new ReceptionWriteRepository())->missingGrants();
            $body['missing_grants'] = $missing;
            $body['enabled'] = $missing === [];
            $body['code'] = $missing === [] ? 'OK' : 'RECEPTION_WRITE_GRANTS_INCOMPLETE';
        } catch (ReceptionWriteUnavailable $e) {
            $body['code'] = $e->getMessage();
        } catch (Throwable) {
            log_message('error', 'SupplyFlow reception write status check failed.');
        }
        return $this->reply(200, $body);
    }

    private function actorRef(): array
    {
        return ['id' => (int) $this->actor['id'], 'session_id' => (int) $this->actor['session_id'], 'public_id' => (string) $this->actor['public_id']];
    }

    /** Tarjeta 1 · «Registro de recepción» por partida con sus fotografías. */
    public function createReceipt(): ResponseInterface
    {
        $b = $this->boundary();
        if ($b instanceof ResponseInterface) {
            return $b;
        }
        [$json, $key] = $b;
        try {
            $p = ReceptionWriteInput::receipt($json);
            $out = (new ReceptionWriteRepository())->createReceipt((int) $this->actor['organization_id'], $this->actorRef(), $p, $key);
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_RECEIPT');
        }
    }

    /** Tarjeta 2 · «Formato de entrega al cliente» firmado por quien entrega y quien recibe, con sus fotografías. */
    public function createDelivery(): ResponseInterface
    {
        $b = $this->boundary();
        if ($b instanceof ResponseInterface) {
            return $b;
        }
        [$json, $key] = $b;
        try {
            $p = ReceptionWriteInput::delivery($json);
            $out = (new ReceptionWriteRepository())->createDelivery((int) $this->actor['organization_id'], $this->actorRef(), $p, $key);
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_DELIVERY');
        }
    }
}
