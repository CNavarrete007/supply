<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ClientInput;
use App\Libraries\ModuleAccess;
use App\Libraries\SettingsConflict;
use App\Libraries\SettingsStale;
use App\Libraries\SettingsWriteInput;
use App\Libraries\SettingsWriteRepository;
use App\Libraries\SettingsWriteUnavailable;
use App\Libraries\SupplyAuthRepository;
use CodeIgniter\HTTP\ResponseInterface;
use InvalidArgumentException;
use Throwable;

/**
 * Configuración · guardado en MariaDB (cuenta supplyflow_settingswrite_local, overlay compose.supply-settingswrite.yml;
 * autorizado por el usuario el 14 dic 2026):
 * - GET  /api/v1/settings/write-status   diagnóstico de solo lectura de la cuenta (sin secretos).
 * - POST /api/v1/settings/identity       multipart: «payload» (JSON) + «logo» opcional (PNG/JPEG/WebP ≤ 2 MiB).
 * - POST /api/v1/settings/{parameters|approvals|conditions|email}   JSON.
 * Sesión con la sección Configuración y «Puede editar registros» (Administrador / Master Admin por omisión), CSRF,
 * If-Match (versión de la pestaña que devuelve GET /api/v1/settings), Idempotency-Key y bitácora.
 */
final class SettingsWriteController extends BaseController
{
    private const ROLE_SECTIONS = [ModuleAccess::SETTINGS];
    private const MAX_BODY = 2400000;
    private array $actor = [];

    private function reply(int $status, array $data): ResponseInterface
    {
        return $this->response->setStatusCode($status)->setHeader('Cache-Control', 'private, no-store')->setHeader('X-Content-Type-Options', 'nosniff')->setJSON($data);
    }

    private function fail(int $status, string $code, string $message, array $extra = []): ResponseInterface
    {
        return $this->reply($status, ['error' => ['code' => $code, 'message' => $message] + $extra]);
    }

    private function authorize(bool $write): ?ResponseInterface
    {
        try {
            $user = (new SupplyAuthRepository())->currentUser($_COOKIE['sf_session'] ?? null);
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible validar la sesión.');
        }
        if (! $user) {
            return $this->fail(401, 'NOT_AUTHENTICATED', 'Inicia sesión para continuar.');
        }
        if (! ($write ? ModuleAccess::canWrite($user, self::ROLE_SECTIONS) : ModuleAccess::canRead($user, self::ROLE_SECTIONS))) {
            [$code, $msg] = ModuleAccess::denial($user, self::ROLE_SECTIONS, $write);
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

    private function handle(Throwable $e): ResponseInterface
    {
        if ($e instanceof InvalidArgumentException) {
            return $this->fail(422, 'INVALID_SETTINGS', SettingsWriteInput::message($e->getMessage()), ['field' => $e->getMessage()]);
        }
        if ($e instanceof SettingsStale) {
            return $this->fail(412, 'STALE_VERSION', $e->getMessage());
        }
        if ($e instanceof SettingsConflict) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage(), $e->field ? ['field' => $e->field] : []);
        }
        if ($e instanceof SettingsWriteUnavailable) {
            $messages = [
                'SETTINGS_WRITE_NOT_PROVISIONED' => 'El guardado de Configuración no está disponible en este equipo. Para habilitarlo, contacta al administrador del sistema. No se guardó nada.',
                'SETTINGS_WRITE_ACCOUNT_REJECTED' => 'El guardado de Configuración no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.',
            ];
            $code = $e->getMessage();
            return $this->fail(503, $code, $messages[$code] ?? 'No fue posible guardar en este momento. Intenta de nuevo; no se guardó nada.');
        }
        $errno = $e instanceof \mysqli_sql_exception ? (int) $e->getCode() : 0;
        if (in_array($errno, [1142, 1143, 1044], true)) {
            return $this->fail(503, 'SETTINGS_WRITE_GRANTS_INCOMPLETE', 'El guardado de Configuración no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.');
        }
        log_message('error', 'SupplyFlow settings write failed: ' . get_class($e) . ' errno ' . $errno);
        return $this->fail(503, 'SETTINGS_WRITE_UNAVAILABLE', 'No se pudo completar el guardado. No se confirmaron cambios parciales.');
    }

    public function writeStatus(): ResponseInterface
    {
        if ($denied = $this->authorize(false)) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_FILTER', 'Este recurso no acepta parámetros.');
        }
        $body = ['enabled' => false, 'code' => 'SETTINGS_WRITE_UNAVAILABLE', 'expected_grants' => SettingsWriteRepository::expectedGrants(), 'missing_grants' => [],
            'can_write' => ModuleAccess::canWrite($this->actor, self::ROLE_SECTIONS), 'sections' => array_keys(SettingsWriteInput::SECTIONS)];
        try {
            $missing = (new SettingsWriteRepository())->missingGrants();
            $body['missing_grants'] = $missing;
            $body['enabled'] = $missing === [];
            $body['code'] = $missing === [] ? 'OK' : 'SETTINGS_WRITE_GRANTS_INCOMPLETE';
        } catch (SettingsWriteUnavailable $e) {
            $body['code'] = $e->getMessage();
        } catch (Throwable) {
            log_message('error', 'SupplyFlow settings write status check failed.');
        }
        return $this->reply(200, $body);
    }

    public function save(string $section): ResponseInterface
    {
        if (! isset(SettingsWriteInput::SECTIONS[$section])) {
            return $this->fail(404, 'NOT_FOUND', 'Pestaña de configuración no encontrada.');
        }
        if ($denied = $this->authorize(true)) {
            return $denied;
        }
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        if ((int) $this->request->getHeaderLine('Content-Length') > self::MAX_BODY) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'La solicitud excede el tamaño permitido: el logotipo admite hasta 2 MiB.');
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (! ClientInput::uuidValid($key)) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud.');
        }
        if (preg_match('/^"([a-f0-9]{32})"$/D', $this->request->getHeaderLine('If-Match'), $m) !== 1) {
            return $this->fail(428, 'IF_MATCH_REQUIRED', 'Se necesita la versión de la pestaña que se abrió (recarga Configuración).');
        }
        $type = strtolower($this->request->getHeaderLine('Content-Type'));
        $logo = null;
        if ($section === 'identity') {
            if (! str_starts_with($type, 'multipart/form-data')) {
                return $this->fail(415, 'MULTIPART_REQUIRED', 'Se requiere multipart/form-data con los datos («payload») y, opcionalmente, el logotipo («logo»).');
            }
            $post = $this->request->getPost();
            if (! is_array($post) || $post === []) {
                return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'La solicitud excede el tamaño permitido: el logotipo admite hasta 2 MiB.');
            }
            if (array_keys($post) !== ['payload'] || array_diff(array_keys($_FILES), ['logo']) !== [] || ! is_string($post['payload'])) {
                return $this->fail(422, 'INVALID_SETTINGS', 'Campos no admitidos: se envían solo «payload» y «logo».', ['field' => 'payload']);
            }
            $raw = $post['payload'];
            $upload = $this->request->getFile('logo');
            if ($upload && $upload->getError() !== UPLOAD_ERR_NO_FILE) {
                if (in_array($upload->getError(), [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
                    return $this->fail(413, 'LOGO_TOO_LARGE', SettingsWriteInput::message('logo_size'), ['field' => 'logo']);
                }
                if (! $upload->isValid()) {
                    return $this->fail(422, 'INVALID_SETTINGS', SettingsWriteInput::message('logo_file'), ['field' => 'logo']);
                }
                try {
                    $bytes = file_get_contents($upload->getTempName());
                    $logo = SettingsWriteInput::logo(is_string($bytes) ? $bytes : '');
                } catch (InvalidArgumentException $e) {
                    return $this->fail($e->getMessage() === 'logo_size' ? 413 : 422, $e->getMessage() === 'logo_size' ? 'LOGO_TOO_LARGE' : 'INVALID_SETTINGS',
                        SettingsWriteInput::message($e->getMessage()), ['field' => 'logo']);
                }
            }
        } else {
            if (! str_starts_with($type, 'application/json')) {
                return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
            }
            $raw = (string) $this->request->getBody();
            if (strlen($raw) > 65536) {
                return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'Solicitud demasiado grande.');
            }
        }
        try {
            $json = json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return $this->fail(422, 'INVALID_SETTINGS', SettingsWriteInput::message('payload'), ['field' => 'payload']);
        }
        try {
            $repo = new SettingsWriteRepository();
            $in = match ($section) {
                'identity' => SettingsWriteInput::identity($json),
                'parameters' => SettingsWriteInput::parameters($json, $repo->currencies()),
                'approvals' => SettingsWriteInput::approvals($json, $repo->currencies()),
                'conditions' => SettingsWriteInput::conditions($json),
                'email' => SettingsWriteInput::email($json),
            };
            if ($section === 'identity' && (($in['logo'] === 'replace') !== ($logo !== null))) {
                throw new InvalidArgumentException('logo');
            }
            return $this->reply(200, $repo->save((int) $this->actor['organization_id'], (int) $this->actor['id'], (string) ($this->actor['email'] ?? ''), $section, $m[1],
                $in, $logo, strtolower($key)));
        } catch (Throwable $e) {
            return $this->handle($e);
        }
    }
}
