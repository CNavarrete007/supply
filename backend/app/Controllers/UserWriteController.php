<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\SupplyAuthRepository;
use App\Libraries\UserAccessConflict;
use App\Libraries\UserAccessInput;
use App\Libraries\UserActivityReadRepository;
use App\Libraries\UserCompanyRepository;
use App\Libraries\UserWriteInput;
use App\Libraries\UserWriteRepository;
use CodeIgniter\HTTP\ResponseInterface;
use InvalidArgumentException;
use RuntimeException;
use Throwable;

/**
 * Usuarios y roles · alta y actualización de usuarios (autorizado el 9 dic 2026), solo Master Admin, cuenta useradmin ampliada (38):
 *  - GET  api/v1/users/write-status      diagnóstico del contrato completo y del almacenamiento de fotografías (sin secretos).
 *  - POST api/v1/users                   alta: multipart «payload» (JSON) + «photo» opcional (PNG/JPG/WebP ≤ 2 MB).
 *  - POST api/v1/users/{id}              actualización: igual, con If-Match "row_version".
 *  - GET  api/v1/users/{id}/photo        fotografía privada (Master Admin, o la propia persona), verificada por SHA-256.
 *  - GET  api/v1/users/companies         «Empresa / contratista» de la ficha (U1, 10 dic 2026): contratista activo, empresas
 *                                        registradas en Contratista y si la asignación se puede guardar (migración y 2 permisos).
 *  - POST api/v1/users/{id}/status       BLOQUEAR / ACTIVAR / ELIMINAR desde la matriz (autorizado el 9 dic 2026): JSON
 *                                        {action, reason, actor_password, confirm_email}, con If-Match. ELIMINAR es lógico y solo
 *                                        procede sin historial (comprobado en todas las llaves foráneas con la cuenta API).
 * Escrituras con sesión Master Admin, CSRF, Idempotency-Key (e If-Match al actualizar) y bitácora sin contraseñas. Alta y
 * actualización: GUARDADO DIRECTO (10 dic 2026, autorizado por el usuario): sin contraseña del administrador ni motivo
 * obligatorios (motivo automático en la bitácora; si el cliente envía la contraseña, se verifica con el limitador de 5 fallos /
 * 15 min). BLOQUEAR / ACTIVAR / ELIMINAR siguen exigiendo contraseña y motivo. La contraseña escrita para la persona es
 * TEMPORAL (cambio obligatorio al entrar, 72 h).
 */
final class UserWriteController extends BaseController
{
    use UserAdminGuard;

    private const MAX_BODY = 3 * 1024 * 1024;
    private const UUID = '/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D';
    /** Motivo registrado en la bitácora cuando «Guardar usuario» se envía sin motivo escrito (guardado directo, 10 dic 2026). */
    private const AUTO_REASON_CREATE = 'Alta desde la ficha de Usuarios y roles (guardado directo, sin motivo escrito).';
    private const AUTO_REASON_UPDATE = 'Actualización desde la ficha de Usuarios y roles (guardado directo, sin motivo escrito).';

    private function writeError(Throwable $e): ResponseInterface
    {
        if ($e instanceof UserAccessConflict) {
            $field = ['COMPANY_UNKNOWN' => 'company', 'COMPANY_INACTIVE' => 'company', 'COMPANY_ASSIGNMENT_UNAVAILABLE' => 'company', 'U1_MIGRATION_REQUIRED' => 'company', 'U2_MIGRATION_REQUIRED' => 'company',
                'EMAIL_TAKEN' => 'email', 'ROLE_UNKNOWN' => 'role', 'PASSWORD_REQUIRED' => 'password', 'PASSWORD_NOT_ALLOWED' => 'password',
                'EXTERNAL_IDENTITY' => 'password', 'DISTINCT_PERSON_REQUIRED' => 'distinct_person', 'PHOTO_IN_OTHER_MODULE' => 'photo'][$e->errorCode] ?? null;
            return $this->fail($e->status, $e->errorCode, $e->getMessage(), ($field ? ['field' => $field] : []) + $e->extra);
        }
        if ($r = $this->accountError($e)) {
            return $r;
        }
        if ($e instanceof RuntimeException && str_starts_with($e->getMessage(), 'USER_HISTORY_')) {
            return $this->fail(503, 'USER_HISTORY_UNAVAILABLE', 'No se pudo comprobar el historial del usuario. No se eliminó.');
        }
        if ($e instanceof RuntimeException && $e->getMessage() === 'USER_PHOTO_STORAGE_UNAVAILABLE') {
            return $this->fail(503, 'USER_PHOTO_STORAGE_UNAVAILABLE', 'No fue posible guardar la fotografía por un problema de configuración. Contacta al administrador del sistema. No se aplicaron cambios.');
        }
        log_message('error', 'SupplyFlow user write failed: {c}', ['c' => get_class($e)]);
        return $this->fail(503, 'USER_WRITE_UNAVAILABLE', 'No se pudo guardar el usuario. No se confirmaron cambios.');
    }

    public function status(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        $storage = UserWriteRepository::storageWritable();
        try {
            $missing = (new UserWriteRepository())->missingGrants();
            $code = $missing ? 'USERADMIN_GRANTS_INCOMPLETE' : ($storage ? 'OK' : 'USER_PHOTO_STORAGE_UNAVAILABLE');
        } catch (Throwable $e) {
            $missing = [];
            $r = $this->accountError($e);
            $code = $r ? json_decode((string) $r->getBody(), true)['error']['code'] : 'USERADMIN_UNAVAILABLE';
        }
        return $this->reply(200, ['enabled' => $code === 'OK', 'code' => $code, 'expected_grants' => UserWriteRepository::expectedGrants(), 'missing_grants' => $missing,
            'storage_writable' => $storage, 'password_min' => UserAccessInput::MIN_LENGTH, 'permanent_password_min' => UserAccessInput::MIN_LENGTH, 'password_max_bytes' => UserAccessInput::MAX_BYTES, 'password_rules' => 'none', 'password_modes' => UserWriteInput::PASSWORD_MODES, 'photo_max_bytes' => UserWriteInput::PHOTO_MAX,
            'photo_types' => ['image/png', 'image/jpeg', 'image/webp'], 'managed_permissions' => array_keys(UserWriteInput::managedPermissions()), 'permissions_enforced' => false, 'role_sections_enforced' => true]);
    }

    /** Validación común de la escritura; devuelve [input, photo|null, key] o una respuesta de error. */
    /**
     * Writer with the session organization (active contractor) read through the API account: the U2 option «GRUPO GEREZ» is
     * the organization's public_id, and useradmin has no SELECT on organizations. If it cannot be read the option is simply not
     * recognized (a UUID that is not a registered company → 422 COMPANY_UNKNOWN) and an assigned person shows as unreadable.
     */
    private function writer(): UserWriteRepository
    {
        try {
            $organization = (new UserCompanyRepository())->organization((int) $this->actor['organization_id']);
        } catch (Throwable) {
            $organization = null;
        }
        return (new UserWriteRepository())->withOrganization($organization);
    }

    private function prepare(bool $authorized = false): array|ResponseInterface
    {
        if (! $authorized && ($denied = $this->authorize())) {
            return $denied;
        }
        if (! $this->csrf()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        if ((int) $this->request->getHeaderLine('Content-Length') > self::MAX_BODY) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'La solicitud excede el tamaño permitido: la fotografía admite hasta 2 MB.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'multipart/form-data')) {
            return $this->fail(415, 'MULTIPART_REQUIRED', 'Se requiere multipart/form-data con los datos («payload») y, opcionalmente, la fotografía («photo»).');
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/Di', $key) !== 1) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud.');
        }
        $post = $this->request->getPost();
        if (! is_array($post) || $post === []) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'La solicitud excede el tamaño permitido: la fotografía admite hasta 2 MB.');
        }
        if (array_keys($post) !== ['payload'] || array_diff(array_keys($_FILES), ['photo']) !== []) {
            return $this->fail(422, 'INVALID_USER', 'Campos no admitidos: se envían solo «payload» y «photo».', ['field' => 'payload']);
        }
        try {
            $in = UserWriteInput::payload($post['payload']);
        } catch (InvalidArgumentException $e) {
            return $this->fail(422, 'INVALID_USER', UserWriteInput::message($e->getMessage()), ['field' => $e->getMessage()]);
        }
        // Contraseña definitiva (11 dic 2026): la misma política que la contraseña que elige la persona, sin restricciones de
        // complejidad (autorizado por el usuario: «quítale las restricciones al crear una contraseña»); solo límites técnicos.
        if ($in['password'] !== null && $in['password_mode'] === 'permanent'
            && ($problem = UserAccessInput::passwordProblem($in['password'], $in['email'])) !== null) {
            return $this->fail(422, 'WEAK_PASSWORD', $problem, ['field' => 'password']);
        }
        $photo = null;
        $upload = $this->request->getFile('photo');
        if ($upload && $upload->getError() !== UPLOAD_ERR_NO_FILE) {
            if (in_array($upload->getError(), [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
                return $this->fail(413, 'PHOTO_TOO_LARGE', UserWriteInput::message('photo_size'), ['field' => 'photo']);
            }
            if (! $upload->isValid()) {
                return $this->fail(422, 'INVALID_USER', UserWriteInput::message('photo'), ['field' => 'photo']);
            }
            try {
                $bytes = file_get_contents($upload->getTempName());
                $photo = UserWriteInput::photo(is_string($bytes) ? $bytes : '', (string) $upload->getClientName());
            } catch (InvalidArgumentException $e) {
                return $this->fail($e->getMessage() === 'photo_size' ? 413 : 422, $e->getMessage() === 'photo_size' ? 'PHOTO_TOO_LARGE' : 'INVALID_USER', UserWriteInput::message($e->getMessage()), ['field' => 'photo']);
            }
        }
        // Guardado directo (10 dic 2026): la sesión de Master Admin, CSRF, If-Match e Idempotency-Key autorizan el guardado; la
        // contraseña del administrador ya no se pide. Si el cliente la envía, se verifica (mismo limitador que la gestión de acceso).
        if ($in['actor_password'] === null) {
            return [$in, $photo, strtolower($key)];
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
        return [$in, $photo, strtolower($key)];
    }

    public function create(): ResponseInterface
    {
        $p = $this->prepare();
        if ($p instanceof ResponseInterface) {
            return $p;
        }
        [$in, $photo, $key] = $p;
        $in['reason'] ??= self::AUTO_REASON_CREATE;
        try {
            $out = $this->writer()->create((int) $this->actor['organization_id'], (int) $this->actor['id'], $in, $photo, $key);
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->writeError($e);
        }
    }

    public function update(string $id): ResponseInterface
    {
        $id = strtolower($id);
        if (preg_match(self::UUID, $id) !== 1) {
            return $this->fail(404, 'NOT_FOUND', 'Usuario no encontrado.');
        }
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (preg_match('/^"([1-9][0-9]{0,15})"$/D', $this->request->getHeaderLine('If-Match'), $m) !== 1) {
            return $this->fail(428, 'VERSION_REQUIRED', 'Se necesita la versión vigente del usuario.');
        }
        $p = $this->prepare(true);
        if ($p instanceof ResponseInterface) {
            return $p;
        }
        [$in, $photo, $key] = $p;
        $in['reason'] ??= self::AUTO_REASON_UPDATE;
        try {
            $out = $this->writer()->update((int) $this->actor['organization_id'], (int) $this->actor['id'], $id, (int) $m[1], $in, $photo, $key);
            return $this->reply(200, $out);
        } catch (Throwable $e) {
            return $this->writeError($e);
        }
    }

    /**
     * BLOQUEAR / ACTIVAR / ELIMINAR (lógico) a OTRO usuario desde la matriz. JSON con CSRF, Idempotency-Key, If-Match,
     * reautenticación y motivo. ELIMINAR además exige el correo exacto y que el usuario no tenga historial.
     */
    public function lifecycle(string $id): ResponseInterface
    {
        $id = strtolower($id);
        if (preg_match(self::UUID, $id) !== 1) {
            return $this->fail(404, 'NOT_FOUND', 'Usuario no encontrado.');
        }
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
        if (preg_match('/^"([1-9][0-9]{0,15})"$/D', $this->request->getHeaderLine('If-Match'), $m) !== 1) {
            return $this->fail(428, 'VERSION_REQUIRED', 'Se necesita la versión vigente del usuario.');
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/Di', $key) !== 1) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud.');
        }
        try {
            $in = UserWriteInput::status($this->request->getBody());
        } catch (InvalidArgumentException $e) {
            $field = $e->getMessage();
            return $this->fail(422, 'INVALID_USER', $field === 'body' ? 'Solicitud no válida.' : UserWriteInput::message($field), ['field' => $field]);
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
        $org = (int) $this->actor['organization_id'];
        // Historial con la cuenta API (solo lectura), consultado mientras la fila del usuario está bloqueada en la transacción.
        $history = static function (int $target) use ($org, $id): array {
            $h = (new UserActivityReadRepository())->history($org, $id);
            if ($h === null || $h['user_id'] !== $target) {
                throw new RuntimeException('USER_HISTORY_UNAVAILABLE');
            }
            return $h;
        };
        try {
            $out = $this->writer()->lifecycle($org, (int) $this->actor['id'], $id, (int) $m[1], $in, strtolower($key), $history);
            return $this->reply(200, $out);
        } catch (Throwable $e) {
            return $this->writeError($e);
        }
    }

    /**
     * «Empresa / contratista» (U1/U2): el contratista activo (organización de la sesión), las empresas registradas en Contratista
     * y si la asignación se puede guardar: C1 (tabla), U1 (columna) y los 2 permisos U1 de la cuenta useradmin. `organization_option`
     * indica si la organización se puede elegir como opción propia (U2 aplicada y, con ella, su permiso) o si falta la migración U2.
     */
    public function companies(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        try {
            $repo = new UserCompanyRepository();
            $state = $repo->state();
            $catalog = $repo->catalog((int) $this->actor['organization_id'], $state);
        } catch (Throwable) {
            return $this->fail(503, 'COMPANIES_UNAVAILABLE', 'No se pudo consultar el catálogo de empresas.');
        }
        $missing = [];
        $code = ! $state['c1'] ? 'C1_MIGRATION_REQUIRED' : (! $state['u1'] ? 'U1_MIGRATION_REQUIRED' : 'OK');
        if ($code === 'OK') {
            try {
                $missing = (new UserWriteRepository())->companyMissingGrants();
                $code = $missing ? 'USERADMIN_GRANTS_INCOMPLETE' : 'OK';
            } catch (Throwable $e) {
                $r = $this->accountError($e);
                $code = $r ? json_decode((string) $r->getBody(), true)['error']['code'] : 'USERADMIN_UNAVAILABLE';
            }
        }
        $option = ! $state['u1'] ? $code : (! $state['u2'] ? 'U2_MIGRATION_REQUIRED' : $code);
        return $this->reply(200, ['enabled' => $code === 'OK', 'code' => $code, 'migration' => $state['u1'] ? 'U1_APPLIED' : ($state['c1'] ? 'U1_PENDING' : 'C1_PENDING'),
            'organization_option' => ['enabled' => $option === 'OK', 'code' => $option, 'migration' => $state['u2'] ? 'U2_APPLIED' : 'U2_PENDING'],
            'missing_grants' => $missing, 'active_contractor' => $catalog['active_contractor'], 'items' => $catalog['items']]);
    }

    /** Fotografía privada: Master Admin ve la de cualquier usuario de su organización; cualquier otra sesión, solo la propia. */
    public function photo(string $id): ResponseInterface
    {
        $id = strtolower($id);
        try {
            $user = (new SupplyAuthRepository())->currentUser($_COOKIE['sf_session'] ?? null);
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible validar la sesión.');
        }
        if (! $user) {
            return $this->fail(401, 'NOT_AUTHENTICATED', 'Inicia sesión para continuar.');
        }
        if (preg_match(self::UUID, $id) !== 1) {
            return $this->fail(404, 'NOT_FOUND', 'Usuario no encontrado.');
        }
        $get = $this->request->getGet();
        if (array_diff(array_keys($get), ['v']) !== [] || (isset($get['v']) && ! preg_match('/^[0-9]{1,16}$/D', (string) $get['v']))) {
            return $this->fail(422, 'INVALID_REQUEST', 'Parámetros no admitidos.');
        }
        // 11 dic 2026 (ModuleAccess): la propia, o la de otras personas con la sección «Usuarios y roles» (Master Admin siempre).
        if ($id !== strtolower((string) $user['public_id']) && ! \App\Libraries\ModuleAccess::canRead($user, [\App\Libraries\ModuleAccess::USERS])) {
            return $this->fail(403, 'FORBIDDEN', 'Tu rol no tiene la sección «Usuarios y roles» para consultar la fotografía de otras personas.');
        }
        try {
            $f = (new UserWriteRepository())->photo((int) $user['organization_id'], $id);
        } catch (UserAccessConflict $e) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage());
        } catch (Throwable $e) {
            if ($r = $this->accountError($e)) {
                return $r;
            }
            log_message('error', 'SupplyFlow user photo failed: {c}', ['c' => get_class($e)]);
            return $this->fail(503, 'USER_PHOTO_UNAVAILABLE', 'No se pudo leer la fotografía.');
        }
        return $this->response->setStatusCode(200)->setHeader('Content-Type', $f['mime'])->setHeader('Cache-Control', 'private, no-store')
            ->setHeader('X-Content-Type-Options', 'nosniff')->setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
            ->setHeader('Content-Disposition', 'inline; filename="fotografia"')->setHeader('ETag', '"' . $f['sha256'] . '"')->setBody($f['bytes']);
    }
}
