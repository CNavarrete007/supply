<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\CatalogConflict;
use App\Libraries\CatalogReadRepository;
use App\Libraries\CatalogStale;
use App\Libraries\CatalogWriteBase;
use App\Libraries\CatalogWriteUnavailable;
use App\Libraries\ClientInput;
use App\Libraries\ModuleAccess;
use App\Libraries\SupplyAuthRepository;
use CodeIgniter\HTTP\ResponseInterface;
use InvalidArgumentException;
use Throwable;

/**
 * Catálogos (clientes y proveedores) · alta (POST) y actualización (PUT con If-Match) por Master Admin, y logotipo privado
 * (GET). Sesión, rol, CSRF, JSON, tamaño, Idempotency-Key y errores comunes; cada subclase aporta su validación y repositorio.
 * Sin la cuenta supplyflow_catalogwrite_local responde 503 CATALOG_WRITE_NOT_PROVISIONED sin tocar datos.
 */
abstract class CatalogWriteController extends BaseController
{
    protected const ENTITY_KIND = '';
    protected const LOGO_ROLE = '';
    protected const INVALID_CODE = 'INVALID_RECORD';
    protected const INVALID_MESSAGE = 'Revisa los datos capturados.';
    protected const NOT_FOUND_MESSAGE = 'Registro no encontrado.';
    protected const IF_MATCH_MESSAGE = 'Se necesita la versión vigente del registro.';
    protected const NOT_PROVISIONED_MESSAGE = 'El guardado del catálogo no está disponible en este equipo. Para habilitarlo, contacta al administrador del sistema. No se guardaron cambios.';
    protected const UNAVAILABLE_CODE = 'CATALOG_WRITE_UNAVAILABLE';
    protected const UNAVAILABLE_MESSAGE = 'No se pudo guardar. No se confirmaron cambios parciales.';
    /** If-Match "version": business_entities.row_version (≤ 9 digits); subclasses may allow longer tokens. */
    protected const VERSION_PATTERN = '/^"([1-9][0-9]{0,8})"$/D';
    /** Secciones de «Roles y permisos» dueñas del catálogo (guardar exige una de ellas y «Puede editar registros»). */
    protected const ROLE_SECTIONS = [];
    protected array $actor = [];

    /** @return array<string,mixed> validated payload (throws InvalidArgumentException with the field name) */
    abstract protected function parse(mixed $json): array;

    abstract protected function repository(): object;

    protected function reply(int $status, array $data): ResponseInterface
    {
        return $this->response->setStatusCode($status)->setHeader('Cache-Control', 'private, no-store')
            ->setHeader('X-Content-Type-Options', 'nosniff')->setJSON($data);
    }

    protected function fail(int $status, string $code, string $message, array $extra = []): ResponseInterface
    {
        return $this->reply($status, ['error' => ['code' => $code, 'message' => $message] + $extra]);
    }

    /**
     * 11 dic 2026 (ModuleAccess, «Ver y guardar en sus secciones»): guardar exige la sección dueña del catálogo
     * (ROLE_SECTIONS) y «Puede editar registros»; ver un logotipo, cualquier sección. Master Admin conserva todo.
     */
    protected function authorize(bool $write = true): ?ResponseInterface
    {
        try {
            $user = (new SupplyAuthRepository())->currentUser($_COOKIE['sf_session'] ?? null);
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible validar la sesión.');
        }
        if (! $user) {
            return $this->fail(401, 'NOT_AUTHENTICATED', 'Inicia sesión para continuar.');
        }
        $sections = $write ? static::ROLE_SECTIONS : ModuleAccess::ANY;
        if ($write ? ModuleAccess::canWrite($user, $sections) : ModuleAccess::canRead($user, $sections)) {
            $this->actor = $user;
            return null;
        }
        [$code, $message] = ModuleAccess::denial($user, $sections, $write);
        return $this->fail(403, $code, $message);
    }

    protected function csrfValid(): bool
    {
        $cookie = $_COOKIE['sf_csrf'] ?? '';
        $header = $this->request->getHeaderLine('X-SF-CSRF');
        $origin = $this->request->getHeaderLine('Origin');
        if ($origin !== '') {
            $parts = parse_url($origin);
            if (! is_array($parts) || ! isset($parts['host'])) {
                return false;
            }
            $host = strtolower((string) $parts['host']) . (isset($parts['port']) ? ':' . $parts['port'] : '');
            if ($host !== strtolower($this->request->getHeaderLine('Host'))) {
                return false;
            }
        }
        return is_string($cookie) && preg_match('/^[a-f0-9]{64}$/D', $cookie) === 1
            && preg_match('/^[a-f0-9]{64}$/D', $header) === 1 && hash_equals($cookie, $header);
    }

    /** @return array<string,mixed>|ResponseInterface */
    protected function input(): array|ResponseInterface
    {
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        if (strlen((string) $this->request->getBody()) > 700000) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'Solicitud demasiado grande (el logotipo admite hasta 400 KB).');
        }
        try {
            return $this->parse(json_decode((string) $this->request->getBody(), true, 16, JSON_THROW_ON_ERROR));
        } catch (InvalidArgumentException $e) {
            return $this->fail(422, static::INVALID_CODE, static::INVALID_MESSAGE, ['field' => $e->getMessage()]);
        } catch (Throwable) {
            return $this->fail(422, static::INVALID_CODE, static::INVALID_MESSAGE, ['field' => 'body']);
        }
    }

    /** Cuerpo JSON pequeño (eliminar, importar) con CSRF; devuelve el arreglo o la respuesta de error. */
    protected function smallJson(int $max): array|ResponseInterface
    {
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        $raw = (string) $this->request->getBody();
        if (strlen($raw) > $max) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'Solicitud demasiado grande.');
        }
        try {
            $j = json_decode($raw, true, 64, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return $this->fail(422, static::INVALID_CODE, static::INVALID_MESSAGE, ['field' => 'body']);
        }
        // Un objeto vacío «{}» se decodifica como [] (lista vacía): se acepta como objeto; una lista «[]» no.
        $object = is_array($j) && ($j === [] ? str_starts_with(ltrim($raw), '{') : ! array_is_list($j));
        return $object ? $j : $this->fail(422, static::INVALID_CODE, static::INVALID_MESSAGE, ['field' => 'body']);
    }

    /**
     * Confirmación de una eliminación lógica: {code, reason?}, Idempotency-Key e If-Match. Devuelve [código, motivo, clave, versión]
     * o la respuesta de error. $codeLabel = «número de cliente» / «número de proveedor».
     * @return array{0:string,1:string,2:string,3:int}|ResponseInterface
     */
    protected function deleteRequest(string $codeLabel): array|ResponseInterface
    {
        $j = $this->smallJson(4000);
        if ($j instanceof ResponseInterface) {
            return $j;
        }
        $code = $j['code'] ?? null;
        $reason = $j['reason'] ?? '';
        if (array_diff(array_keys($j), ['code', 'reason']) !== [] || ! is_string($code) || trim($code) === '' || mb_strlen($code) > 80) {
            return $this->fail(422, static::INVALID_CODE, 'Escribe el ' . $codeLabel . ' para confirmar la eliminación.', ['field' => 'code']);
        }
        if (! is_string($reason) || mb_strlen(trim($reason)) > 500 || preg_match('/[\x00-\x09\x0B-\x1F\x7F]/u', $reason) === 1) {
            return $this->fail(422, static::INVALID_CODE, 'Revisa el motivo (hasta 500 caracteres).', ['field' => 'reason']);
        }
        if (! $key = $this->key()) {
            return $this->fail(422, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta la clave de solicitud.');
        }
        if (! preg_match(static::VERSION_PATTERN, $this->request->getHeaderLine('If-Match'), $m)) {
            return $this->fail(428, 'IF_MATCH_REQUIRED', static::IF_MATCH_MESSAGE);
        }
        return [trim($code), trim($reason), $key, (int) $m[1]];
    }

    protected function key(): ?string
    {
        $key = $this->request->getHeaderLine('Idempotency-Key');
        return ClientInput::uuidValid($key) ? strtolower($key) : null;
    }

    protected function handle(Throwable $e): ResponseInterface
    {
        if ($e instanceof CatalogStale) {
            return $this->fail(412, 'STALE_VERSION', $e->getMessage());
        }
        if ($e instanceof CatalogConflict) {
            return $this->fail($e->errorCode === 'NOT_FOUND' ? 404 : (in_array($e->errorCode, ['INVALID_POLICY', 'INVALID_VALUE', 'CODE_MISMATCH'], true) ? 422 : 409), $e->errorCode, $e->getMessage());
        }
        if ($e instanceof CatalogWriteUnavailable && $e->getMessage() === 'CATALOG_WRITE_NOT_PROVISIONED') {
            return $this->fail(503, 'CATALOG_WRITE_NOT_PROVISIONED', static::NOT_PROVISIONED_MESSAGE);
        }
        // Causas de configuración (no se arreglan reintentando): se informan con su propio código para que la pantalla lo diga.
        if ($e instanceof CatalogWriteUnavailable && $e->getMessage() === 'CATALOG_WRITE_ACCOUNT_REJECTED') {
            return $this->fail(503, 'CATALOG_WRITE_ACCOUNT_REJECTED', 'El guardado del catálogo no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardaron cambios.');
        }
        // Llave foránea: un valor que no existe en su catálogo (p. ej. una moneda que esta base no tiene dada de alta). Es un dato a
        // corregir, no una falla: 422 con el campo, para que la pantalla lo marque y no pida «intentar de nuevo».
        if ($e instanceof \mysqli_sql_exception && (int) $e->getCode() === 1452) {
            if (preg_match('/fk_\w*currency/i', $e->getMessage()) === 1) {
                return $this->fail(422, 'INVALID_VALUE', 'La moneda elegida no está dada de alta en el catálogo de monedas. Elige una de la lista; no se guardaron cambios.', ['field' => 'currency']);
            }
            return $this->fail(422, 'INVALID_VALUE', 'Un valor elegido no existe en su catálogo. Revisa los campos de selección; no se guardaron cambios.');
        }
        if ($e instanceof \mysqli_sql_exception && in_array((int) $e->getCode(), [1044, 1142, 1143], true)) {
            log_message('error', 'SupplyFlow catalog write: missing table privilege (errno ' . (string) $e->getCode() . ').');
            return $this->fail(503, 'CATALOG_WRITE_GRANTS_INCOMPLETE', 'El guardado del catálogo no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardaron cambios.');
        }
        log_message('error', 'SupplyFlow catalog write failed: ' . get_class($e) . ' code ' . (string) $e->getCode());
        return $this->fail(503, static::UNAVAILABLE_CODE, static::UNAVAILABLE_MESSAGE);
    }

    /** Sirve un logotipo guardado en el almacenamiento privado del catálogo (verifica tipo real y SHA-256); otro origen → 404. */
    protected function serveLogo(?array $f): ResponseInterface
    {
        $path = null;
        if ($f && $f['storage_backend'] === CatalogWriteBase::STORAGE && preg_match('~^[1-9][0-9]*/[a-f0-9]{64}\.(png|jpg|webp)$~D', $f['storage_key'])) {
            $path = WRITEPATH . 'supplyflow_catalog/files/' . $f['storage_key'];
        }
        $bytes = $path && is_file($path) ? (string) file_get_contents($path) : '';
        $info = $bytes !== '' ? ClientInput::image($bytes) : null;
        if (! $info || $info['mime'] !== $f['mime'] || hash('sha256', $bytes) !== strtolower($f['sha256'])) {
            return $this->fail(404, 'NOT_FOUND', 'Logotipo no encontrado.');
        }
        return $this->response->setStatusCode(200)->setHeader('Content-Type', $info['mime'])
            ->setHeader('Cache-Control', 'private, no-store')->setHeader('X-Content-Type-Options', 'nosniff')
            ->setHeader('Content-Security-Policy', "default-src 'none'; sandbox")->setHeader('Content-Disposition', 'inline; filename="logotipo.' . $info['ext'] . '"')
            ->setBody($bytes);
    }

    public function create(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        $p = $this->input();
        if ($p instanceof ResponseInterface) {
            return $p;
        }
        if (! $key = $this->key()) {
            return $this->fail(422, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta la clave de solicitud.');
        }
        try {
            $saved = $this->repository()->create((int) $this->actor['organization_id'], (int) $this->actor['id'], $p, $key);
            return $this->reply($saved['replayed'] ? 200 : 201, $saved);
        } catch (Throwable $e) {
            return $this->handle($e);
        }
    }

    public function update(string $id): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! ClientInput::uuidValid($id)) {
            return $this->fail(404, 'NOT_FOUND', static::NOT_FOUND_MESSAGE);
        }
        $p = $this->input();
        if ($p instanceof ResponseInterface) {
            return $p;
        }
        if (! $key = $this->key()) {
            return $this->fail(422, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta la clave de solicitud.');
        }
        if (! preg_match(static::VERSION_PATTERN, $this->request->getHeaderLine('If-Match'), $m)) {
            return $this->fail(428, 'IF_MATCH_REQUIRED', static::IF_MATCH_MESSAGE);
        }
        try {
            return $this->reply(200, $this->repository()->update((int) $this->actor['organization_id'], (int) $this->actor['id'], strtolower($id), (int) $m[1], $p, $key));
        } catch (Throwable $e) {
            return $this->handle($e);
        }
    }

    /** Current client logo: image bytes only, never a storage path; strict headers so it can only render as an image. */
    public function logo(string $id): ResponseInterface
    {
        if ($denied = $this->authorize(false)) {
            return $denied;
        }
        if (! ClientInput::uuidValid($id) || $this->request->getGet() !== []) {
            return $this->fail(404, 'NOT_FOUND', 'Logotipo no encontrado.');
        }
        try {
            return $this->serveLogo((new CatalogReadRepository())->entityLogo((int) $this->actor['organization_id'], static::ENTITY_KIND, static::LOGO_ROLE, strtolower($id)));
        } catch (Throwable) {
            log_message('error', 'SupplyFlow client logo unavailable.');
            return $this->fail(503, 'LOGO_UNAVAILABLE', 'No se pudo consultar el logotipo.');
        }
    }
}
