<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ClientInput;
use App\Libraries\ClientPortalAccessRepository;
use App\Libraries\ClientPortalReadRepository;
use App\Libraries\ModuleAccess;
use App\Libraries\PortalAccessUnavailable;
use App\Libraries\PortalConflict;
use App\Libraries\SupplyAuthRepository;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/**
 * Clientes › Registro y actualización › «Portal del cliente» y «Clave de acceso al portal» (16 dic 2026):
 * - GET  /api/v1/catalogs/clients/{id}/portal          estado (sección Clientes): portal, clave vigente sin revelarla, sesiones y
 *                                                       si este equipo tiene activada la cuenta del portal.
 * - POST /api/v1/catalogs/clients/{id}/portal/key      «Generar y habilitar» / «Generar nueva clave» (Master Admin): la clave se
 *                                                       devuelve UNA sola vez y solo se guarda su huella Argon2id.
 * - POST /api/v1/catalogs/clients/{id}/portal/disable  «Deshabilitar portal» (Master Admin) {reason?}.
 * Sesión, CSRF, JSON, Idempotency-Key, candado por cliente, transacción y bitácora. La clave es credencial de acceso externo:
 * la administra solo un Administrador (Master Admin), como las credenciales de Usuarios y roles.
 */
final class ClientPortalAccessController extends CatalogWriteController
{
    protected const ROLE_SECTIONS = [ModuleAccess::CLIENTS];
    protected const ENTITY_KIND = 'client';
    protected const NOT_FOUND_MESSAGE = 'Cliente no encontrado.';
    public const LOGIN_PATH = '/portal';

    protected function parse(mixed $json): array
    {
        return is_array($json) ? $json : [];
    }

    protected function repository(): object
    {
        return new ClientPortalAccessRepository();
    }

    /** Estado del servicio del portal en este equipo (cuenta supplyflow_portal_local y sus permisos). */
    public static function service(): array
    {
        try {
            $missing = (new ClientPortalAccessRepository())->missingGrants();
        } catch (PortalAccessUnavailable $e) {
            $code = $e->getMessage();
            return ['available' => false, 'code' => $code, 'expected_grants' => ClientPortalAccessRepository::expectedGrants(),
                'message' => $code === 'PORTAL_ACCOUNT_REJECTED'
                    ? 'El portal del cliente no está disponible por un problema de configuración. Contacta al administrador del sistema.'
                    : ($code === 'PORTAL_NOT_PROVISIONED' ? 'El portal del cliente no está disponible en este equipo. Para habilitarlo, contacta al administrador del sistema.' : 'No fue posible comprobar si el portal del cliente está disponible. Intenta de nuevo más tarde.')];
        } catch (Throwable) {
            return ['available' => false, 'code' => 'PORTAL_UNAVAILABLE', 'expected_grants' => ClientPortalAccessRepository::expectedGrants(), 'message' => 'No fue posible comprobar si el portal del cliente está disponible. Intenta de nuevo más tarde.'];
        }
        return $missing === []
            ? ['available' => true, 'code' => 'PORTAL_READY', 'expected_grants' => ClientPortalAccessRepository::expectedGrants(), 'message' => 'Portal del cliente activo en este equipo.']
            : ['available' => false, 'code' => 'PORTAL_GRANTS_INCOMPLETE', 'expected_grants' => ClientPortalAccessRepository::expectedGrants(), 'missing_grants' => $missing,
                'message' => 'El portal del cliente no está disponible por un problema de configuración. Contacta al administrador del sistema.'];
    }

    public function status(string $id): ResponseInterface
    {
        try {
            $user = (new SupplyAuthRepository())->currentUser($_COOKIE['sf_session'] ?? null);
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible validar la sesión.');
        }
        if (! $user) {
            return $this->fail(401, 'NOT_AUTHENTICATED', 'Inicia sesión para continuar.');
        }
        if (! ModuleAccess::canRead($user, self::ROLE_SECTIONS)) {
            [$code, $message] = ModuleAccess::denial($user, self::ROLE_SECTIONS, false);
            return $this->fail(403, $code, $message);
        }
        if (! ClientInput::uuidValid($id) || $this->request->getGet() !== []) {
            return $this->fail(404, 'NOT_FOUND', self::NOT_FOUND_MESSAGE);
        }
        try {
            $read = new ClientPortalReadRepository();
            $client = $read->clientId((int) $user['organization_id'], strtolower($id));
            if ($client === null) {
                return $this->fail(404, 'NOT_FOUND', self::NOT_FOUND_MESSAGE);
            }
            $master = ModuleAccess::isMaster($user);
            return $this->reply(200, ['item' => ['id' => strtolower($id)] + $read->access((int) $user['organization_id'], $client),
                'manage' => ['allowed' => $master, 'message' => $master ? '' : ModuleAccess::masterOnly('Generar o deshabilitar la clave del portal')[1]],
                'service' => self::service(), 'login_path' => self::LOGIN_PATH, 'key_policy' => ['generated_by' => 'system', 'length' => ClientPortalAccessRepository::KEY_LENGTH, 'expires' => 'never', 'stored' => 'argon2id_hash_only']]);
        } catch (Throwable) {
            log_message('error', 'SupplyFlow client portal status unavailable.');
            return $this->fail(503, 'CLIENT_PORTAL_UNAVAILABLE', 'No se pudo consultar el estado del portal del cliente.');
        }
    }

    /** Sesión + sección Clientes con «Puede editar registros» + Master Admin + id + CSRF + JSON objeto + Idempotency-Key. */
    private function prepare(string $id, string $what): array|ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! ModuleAccess::isMaster($this->actor)) {
            [$code, $message] = ModuleAccess::masterOnly($what);
            return $this->fail(403, $code, $message);
        }
        if (! ClientInput::uuidValid($id)) {
            return $this->fail(404, 'NOT_FOUND', self::NOT_FOUND_MESSAGE);
        }
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        $raw = (string) $this->request->getBody();
        if (strlen($raw) > 4000) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'Solicitud demasiado grande.');
        }
        try {
            $body = $raw === '' ? [] : json_decode($raw, true, 4, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return $this->fail(422, 'INVALID_PORTAL_REQUEST', 'Solicitud no válida.', ['field' => 'body']);
        }
        if (! is_array($body) || ($body !== [] && array_is_list($body))) {
            return $this->fail(422, 'INVALID_PORTAL_REQUEST', 'Solicitud no válida.', ['field' => 'body']);
        }
        if (! $key = $this->key()) {
            return $this->fail(422, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta la clave de solicitud.');
        }
        return ['body' => $body, 'key' => $key];
    }

    private function portalError(Throwable $e): ResponseInterface
    {
        if ($e instanceof PortalConflict) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage());
        }
        if ($e instanceof PortalAccessUnavailable) {
            $s = self::service();
            return $this->fail(503, $e->getMessage() === 'PORTAL_UNAVAILABLE' ? 'PORTAL_UNAVAILABLE' : $e->getMessage(), $s['message'] . ' No se guardaron cambios.');
        }
        if ($e instanceof \mysqli_sql_exception && in_array((int) $e->getCode(), [1044, 1142, 1143], true)) {
            log_message('error', 'SupplyFlow client portal: missing privilege (errno ' . (string) $e->getCode() . ').');
            return $this->fail(503, 'PORTAL_GRANTS_INCOMPLETE', 'El portal del cliente no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardaron cambios.');
        }
        log_message('error', 'SupplyFlow client portal write failed: ' . get_class($e) . ' code ' . (string) $e->getCode());
        return $this->fail(503, 'PORTAL_WRITE_UNAVAILABLE', 'No se pudo completar la operación del portal. No se confirmaron cambios parciales.');
    }

    public function issue(string $id): ResponseInterface
    {
        $in = $this->prepare($id, 'Generar la clave del portal del cliente');
        if ($in instanceof ResponseInterface) {
            return $in;
        }
        if ($in['body'] !== []) {
            return $this->fail(422, 'INVALID_PORTAL_REQUEST', 'La clave la genera el sistema: no se acepta una clave escrita.', ['field' => array_key_first($in['body'])]);
        }
        try {
            $out = (new ClientPortalAccessRepository())->issueKey((int) $this->actor['organization_id'], (int) $this->actor['id'], strtolower($id), $in['key']);
            return $this->reply($out['replayed'] ? 200 : 201, $out + ['login_path' => self::LOGIN_PATH]);
        } catch (Throwable $e) {
            return $this->portalError($e);
        }
    }

    public function disable(string $id): ResponseInterface
    {
        $in = $this->prepare($id, 'Deshabilitar el portal del cliente');
        if ($in instanceof ResponseInterface) {
            return $in;
        }
        $body = $in['body'];
        $reason = $body['reason'] ?? '';
        if (array_diff(array_keys($body), ['reason']) !== [] || ! is_string($reason) || mb_strlen(trim($reason)) > 500 || preg_match('/[\x00-\x09\x0B-\x1F\x7F]/u', $reason) === 1) {
            return $this->fail(422, 'INVALID_PORTAL_REQUEST', 'Revisa el motivo (hasta 500 caracteres).', ['field' => 'reason']);
        }
        try {
            return $this->reply(200, (new ClientPortalAccessRepository())->disable((int) $this->actor['organization_id'], (int) $this->actor['id'], strtolower($id), $in['key'], trim($reason)));
        } catch (Throwable $e) {
            return $this->portalError($e);
        }
    }
}
