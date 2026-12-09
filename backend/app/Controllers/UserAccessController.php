<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\SupplyAuthRepository;
use App\Libraries\UserAccessConflict;
use App\Libraries\UserAccessInput;
use App\Libraries\UserAccessRepository;
use CodeIgniter\HTTP\ResponseInterface;
use InvalidArgumentException;
use Throwable;

/**
 * Usuarios y roles · gestión de acceso (25 nov 2026), solo Master Admin:
 *  - GET  api/v1/users/access-status        diagnóstico de la cuenta supplyflow_useradmin_local (sin secretos).
 *  - POST api/v1/users/{id}/access          {action: grant_master_admin|reset_password|revoke_master_admin, actor_password, reason}
 *    con CSRF, JSON, Idempotency-Key, If-Match (row_version del usuario) y REAUTENTICACIÓN: el administrador escribe su propia
 *    contraseña (5 intentos fallidos por 15 min). Nunca sobre la propia cuenta. La contraseña temporal se muestra una sola vez.
 */
final class UserAccessController extends BaseController
{
    use UserAdminGuard;

    public function status(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        $expected = UserAccessRepository::expectedGrants();
        try {
            $missing = (new UserAccessRepository())->missingGrants();
            $code = $missing ? 'USERADMIN_GRANTS_INCOMPLETE' : 'OK';
        } catch (Throwable $e) {
            $missing = [];
            $r = $this->accountError($e);
            $code = $r ? json_decode((string) $r->getBody(), true)['error']['code'] : 'USERADMIN_UNAVAILABLE';
        }
        return $this->reply(200, ['enabled' => $code === 'OK', 'code' => $code, 'expected_grants' => $expected, 'missing_grants' => $missing, 'read_only' => true]);
    }

    public function access(string $id): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! $this->csrf()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        $id = strtolower($id);
        if (preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D', $id) !== 1) {
            return $this->fail(404, 'NOT_FOUND', 'Usuario no encontrado.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        if (strlen((string) $this->request->getBody()) > 8192) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'La solicitud excede el límite.');
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/Di', $key) !== 1) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud.');
        }
        if (preg_match('/^"([1-9][0-9]{0,15})"$/D', $this->request->getHeaderLine('If-Match'), $m) !== 1) {
            return $this->fail(428, 'VERSION_REQUIRED', 'Se necesita la versión vigente del usuario.');
        }
        try {
            $input = UserAccessInput::payload($this->request->getJSON(true));
        } catch (InvalidArgumentException $e) {
            $field = $e->getMessage();
            $msg = ['reason' => 'Escribe el motivo (10 a 500 caracteres).', 'actor_password' => 'Escribe tu contraseña para confirmar.', 'action' => 'Acción no válida.'][$field] ?? 'Datos no válidos.';
            return $this->fail(422, 'INVALID_ACCESS_REQUEST', $msg, ['field' => $field]);
        } catch (Throwable) {
            return $this->fail(422, 'INVALID_ACCESS_REQUEST', 'Datos no válidos.', ['field' => 'body']);
        }
        try {
            if (! $this->reauthAllowed(null)) {
                return $this->fail(429, 'TOO_MANY_ATTEMPTS', 'Demasiados intentos de confirmación. Espera 15 minutos.');
            }
            $me = (new SupplyAuthRepository())->authenticate(mb_strtolower((string) $this->actor['email'], 'UTF-8'), $input['actor_password']);
            if (! $me || (int) $me['id'] !== (int) $this->actor['id']) {
                $this->reauthAllowed(true);
                return $this->fail(403, 'REAUTH_FAILED', 'Tu contraseña no es correcta. No se aplicaron cambios.', ['field' => 'actor_password']);
            }
            $this->reauthAllowed(false);
            $out = (new UserAccessRepository())->apply((int) $this->actor['organization_id'], (int) $this->actor['id'], $id, (int) $m[1], $input['action'], $input['reason'], strtolower($key));
            return $this->reply(200, $out);
        } catch (UserAccessConflict $e) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage());
        } catch (Throwable $e) {
            if ($r = $this->accountError($e)) {
                return $r;
            }
            log_message('error', 'SupplyFlow user access failed: {c}', ['c' => get_class($e)]);
            return $this->fail(503, 'USERADMIN_UNAVAILABLE', 'No se pudo aplicar el cambio de acceso. No se confirmaron cambios.');
        }
    }
}
