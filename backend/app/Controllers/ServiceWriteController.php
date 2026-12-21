<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ClientInput;
use App\Libraries\ServiceConflict;
use App\Libraries\ServiceInputError;
use App\Libraries\ServiceWriteInput;
use App\Libraries\ServiceWriteRepository;
use App\Libraries\ServiceWriteUnavailable;
use App\Libraries\ModuleAccess;
use App\Libraries\SupplyAuthRepository;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/**
 * Servicios Operativos · escrituras (Master Admin, cuenta supplyflow_servicewrite_local; 2 dic 2026):
 * - GET  /api/v1/services/write-status   diagnóstico de solo lectura de la cuenta (sin secretos).
 * - POST /api/v1/services/requisitions   requisición maestra de servicio (sección 2 «+ Nueva solicitud», paso 3).
 * - POST /api/v1/services                expediente del servicio (service_orders, formulario «Nuevo servicio»).
 * Sesión, CSRF (X-SF-CSRF), JSON, Idempotency-Key y errores comunes. No edita ni elimina servicios, no sube archivos
 * y no emite OC.
 */
final class ServiceWriteController extends BaseController
{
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
    private const ROLE_SECTIONS = [ModuleAccess::SERVICES];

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
        if (strlen((string) $this->request->getBody()) > 262144) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'Solicitud demasiado grande.');
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (! ClientInput::uuidValid($key)) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud. Actualiza la pantalla y vuelve a intentarlo.');
        }
        try {
            $json = json_decode((string) $this->request->getBody(), true, 16, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            $json = null;
        }
        return [$json, strtolower($key)];
    }

    private function handle(Throwable $e, string $invalid): ResponseInterface
    {
        if ($e instanceof ServiceInputError) {
            return $this->fail(422, $invalid, $e->getMessage(), ['field' => $e->field]);
        }
        if ($e instanceof ServiceConflict) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage(), $e->field ? ['field' => $e->field] : []);
        }
        if ($e instanceof ServiceWriteUnavailable) {
            $messages = [
                'SERVICE_WRITE_NOT_PROVISIONED' => 'El guardado de Servicios Operativos no está disponible en este equipo. Para habilitarlo, contacta al administrador del sistema. No se guardó nada.',
                'SERVICE_WRITE_ACCOUNT_REJECTED' => 'El guardado de Servicios Operativos no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.',
            ];
            $code = $e->getMessage();
            return $this->fail(503, $code, $messages[$code] ?? 'No fue posible guardar en este momento. Intenta de nuevo; no se guardó nada.');
        }
        $errno = $e instanceof \mysqli_sql_exception ? (int) $e->getCode() : 0;
        if (in_array($errno, [1142, 1143, 1044], true)) {
            return $this->fail(503, 'SERVICE_WRITE_GRANTS_INCOMPLETE', 'El guardado de Servicios Operativos no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.');
        }
        if ($errno === 1062) {
            // A concurrent save took the same folio between the check and the insert (unique key): nothing was committed.
            return $this->fail(409, 'DUPLICATE_FOLIO', 'Otro registro tomó el mismo folio al mismo tiempo. No se guardó nada; vuelve a intentarlo.', ['field' => 'folio']);
        }
        log_message('error', 'SupplyFlow services write failed: ' . get_class($e) . ' errno ' . $errno);
        return $this->fail(503, 'SERVICE_WRITE_UNAVAILABLE', 'No se pudo completar el guardado. No se confirmaron cambios parciales.');
    }

    public function writeStatus(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_FILTER', 'Parámetros de consulta inválidos.');
        }
        $body = ['enabled' => false, 'code' => 'SERVICE_WRITE_UNAVAILABLE', 'expected_grants' => ServiceWriteRepository::expectedGrants(), 'missing_grants' => [], 'read_only' => true];
        try {
            $missing = (new ServiceWriteRepository())->missingGrants();
            $body['missing_grants'] = $missing;
            $body['enabled'] = $missing === [];
            $body['code'] = $missing === [] ? 'OK' : 'SERVICE_WRITE_GRANTS_INCOMPLETE';
        } catch (ServiceWriteUnavailable $e) {
            $body['code'] = $e->getMessage();
        } catch (Throwable) {
            log_message('error', 'SupplyFlow services write status check failed.');
        }
        return $this->reply(200, $body);
    }

    public function createRequisition(): ResponseInterface
    {
        $b = $this->boundary();
        if ($b instanceof ResponseInterface) {
            return $b;
        }
        [$json, $key] = $b;
        try {
            $p = ServiceWriteInput::requisition($json);
            $out = (new ServiceWriteRepository())->createRequisition((int) $this->actor['organization_id'], (int) $this->actor['id'], $p, $key);
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_SERVICE_REQUISITION');
        }
    }

    public function createService(): ResponseInterface
    {
        $b = $this->boundary();
        if ($b instanceof ResponseInterface) {
            return $b;
        }
        [$json, $key] = $b;
        try {
            $p = ServiceWriteInput::service($json);
            $out = (new ServiceWriteRepository())->createService((int) $this->actor['organization_id'], (int) $this->actor['id'], $p, $key);
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_SERVICE');
        }
    }
}
