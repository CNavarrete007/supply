<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\RoleWriteInput;
use App\Libraries\RoleWriteRepository;
use App\Libraries\SupplyAuthRepository;
use App\Libraries\UserAccessConflict;
use CodeIgniter\HTTP\ResponseInterface;
use InvalidArgumentException;
use Throwable;

/**
 * Usuarios y roles · guardar, editar y eliminar roles (autorizado el 10 dic 2026), solo Master Admin, cuenta useradmin (44):
 *  - GET    api/v1/roles/write-status  diagnóstico del contrato (sin secretos).
 *  - POST   api/v1/roles               crear: JSON {name, description, can_edit, can_manage_users, sections, reason, actor_password}.
 *  - POST   api/v1/roles/{code}        editar: el mismo cuerpo, con If-Match "<versión>" (el código no cambia).
 *  - DELETE api/v1/roles/{code}        eliminar: JSON {reason, actor_password, confirm_name}, con If-Match.
 *  - GET    api/v1/roles/standard      plan para aplicar los 4 roles del diseño original (Administrador, Compras, Operaciones y
 *                                      Consulta; 11 dic 2026): qué rol corresponde a cada uno, qué cambia, conflictos y demás roles.
 *  - POST   api/v1/roles/standard/apply aplicarlos: JSON {reason, actor_password}, con If-Match "<versión del plan>".
 * Escrituras con CSRF, Idempotency-Key, reautenticación (contraseña del administrador, mismo limitador de 5 fallos / 15 min) y
 * motivo; bitácora roles.create / roles.update / roles.delete / roles.standard. Los módulos aplican la configuración (ModuleAccess).
 */
final class RoleWriteController extends BaseController
{
    use UserAdminGuard;

    private const CODE = '/^[A-Za-z0-9_.-]{1,64}$/D';

    private function writeError(Throwable $e): ResponseInterface
    {
        if ($e instanceof UserAccessConflict) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage(), $e->extra);
        }
        if ($r = $this->accountError($e)) {
            return $r;
        }
        log_message('error', 'SupplyFlow role write failed: {c}', ['c' => get_class($e)]);
        return $this->fail(503, 'ROLE_WRITE_UNAVAILABLE', 'No se pudo guardar el rol. No se confirmaron cambios.');
    }

    public function writeStatus(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        try {
            $missing = (new RoleWriteRepository())->missingGrants();
            $code = $missing ? 'USERADMIN_GRANTS_INCOMPLETE' : 'OK';
        } catch (Throwable $e) {
            $missing = [];
            $r = $this->accountError($e);
            $code = $r ? json_decode((string) $r->getBody(), true)['error']['code'] : 'USERADMIN_UNAVAILABLE';
        }
        return $this->reply(200, ['enabled' => $code === 'OK', 'code' => $code, 'expected_grants' => RoleWriteRepository::expectedGrants(), 'missing_grants' => $missing,
            'sections' => array_keys(RoleWriteInput::SECTIONS), 'managed_permissions' => array_keys(RoleWriteInput::managed()), 'permissions_enforced' => true]);
    }

    /**
     * Validación común: sesión, CSRF, JSON, versión (si aplica), clave de idempotencia, cuerpo y reautenticación.
     * @return array{0:array,1:string,2:?string}|ResponseInterface [entrada, clave, versión]
     */
    private function prepare(bool $versioned, string $kind): array|ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! $this->csrf()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere application/json.');
        }
        $version = null;
        if ($versioned) {
            if (preg_match('/^"([a-f0-9]{16})"$/D', $this->request->getHeaderLine('If-Match'), $m) !== 1) {
                return $this->fail(428, 'VERSION_REQUIRED', $kind === 'standard' ? 'Se necesita la versión del plan revisado.' : 'Se necesita la versión vigente del rol.');
            }
            $version = $m[1];
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/Di', $key) !== 1) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud.');
        }
        try {
            $body = (string) $this->request->getBody();
            $in = match ($kind) {
                'deletion' => RoleWriteInput::deletion($body),
                'standard' => RoleWriteInput::standardPayload($body),
                default => RoleWriteInput::payload($body),
            };
        } catch (InvalidArgumentException $e) {
            $error = $e->getMessage();
            return $this->fail(422, 'INVALID_ROLE', RoleWriteInput::message($error), ['field' => RoleWriteInput::field($error)]);
        }
        try {
            if (! $this->reauthAllowed(null)) {
                return $this->fail(429, 'TOO_MANY_ATTEMPTS', 'Demasiados intentos de confirmación. Espera 15 minutos.');
            }
            $me = (new SupplyAuthRepository())->authenticate(mb_strtolower((string) $this->actor['email'], 'UTF-8'), $in['actor_password']);
            if (! $me || (int) $me['id'] !== (int) $this->actor['id']) {
                $this->reauthAllowed(true);
                return $this->fail(403, 'REAUTH_FAILED', 'Tu contraseña no es correcta. No se aplicaron cambios.', ['field' => 'actor_password']);
            }
            $this->reauthAllowed(false);
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible confirmar tu contraseña en este momento. No se aplicaron cambios.');
        }
        return [$in, strtolower($key), $version];
    }

    public function create(): ResponseInterface
    {
        $p = $this->prepare(false, 'payload');
        if ($p instanceof ResponseInterface) {
            return $p;
        }
        [$in, $key] = $p;
        try {
            $out = (new RoleWriteRepository())->create((int) $this->actor['organization_id'], (int) $this->actor['id'], $in, $key);
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->writeError($e);
        }
    }

    public function update(string $code): ResponseInterface
    {
        if (preg_match(self::CODE, $code) !== 1) {
            return $this->fail(404, 'NOT_FOUND', 'Rol no encontrado.');
        }
        $p = $this->prepare(true, 'payload');
        if ($p instanceof ResponseInterface) {
            return $p;
        }
        [$in, $key, $version] = $p;
        try {
            return $this->reply(200, (new RoleWriteRepository())->update((int) $this->actor['organization_id'], (int) $this->actor['id'], $code, $version, $in, $key));
        } catch (Throwable $e) {
            return $this->writeError($e);
        }
    }

    public function delete(string $code): ResponseInterface
    {
        if (preg_match(self::CODE, $code) !== 1) {
            return $this->fail(404, 'NOT_FOUND', 'Rol no encontrado.');
        }
        $p = $this->prepare(true, 'deletion');
        if ($p instanceof ResponseInterface) {
            return $p;
        }
        [$in, $key, $version] = $p;
        try {
            return $this->reply(200, (new RoleWriteRepository())->delete((int) $this->actor['organization_id'], (int) $this->actor['id'], $code, $version, $in, $key));
        } catch (Throwable $e) {
            return $this->writeError($e);
        }
    }

    /** Plan de los 4 roles del diseño original (solo lectura; sesión Master Admin). */
    public function standardPlan(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        try {
            return $this->reply(200, (new RoleWriteRepository())->standardPlan((int) $this->actor['organization_id']));
        } catch (Throwable $e) {
            return $this->writeError($e);
        }
    }

    /** Aplica los 4 roles del diseño original (If-Match = versión del plan revisado). */
    public function standardApply(): ResponseInterface
    {
        $p = $this->prepare(true, 'standard');
        if ($p instanceof ResponseInterface) {
            return $p;
        }
        [$in, $key, $version] = $p;
        try {
            return $this->reply(200, (new RoleWriteRepository())->standard((int) $this->actor['organization_id'], (int) $this->actor['id'], $version, $in, $key));
        } catch (Throwable $e) {
            return $this->writeError($e);
        }
    }
}
