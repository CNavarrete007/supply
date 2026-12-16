<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\CatalogReadRepository;
use App\Libraries\CatalogWriteBase;
use App\Libraries\ClientInput;
use App\Libraries\ClientPortalAccessRepository;
use App\Libraries\ClientPortalReadRepository;
use App\Libraries\PortalAccessUnavailable;
use CodeIgniter\HTTP\ResponseInterface;
use RuntimeException;
use Throwable;

/**
 * Portal del Cliente · acceso EXTERNO del cliente (16 dic 2026, autorizado por el usuario): el cliente entra en /portal con su
 * número de cliente y la clave que generó SupplyFlow y ve SOLO sus propios datos, en modo consulta (mismas reglas que la vista
 * previa interna: ClientPortalReadRepository).
 * - POST /api/v1/portal/client/login   {client,key}  CSRF, JSON, límite de intentos (5 fallidos / 15 min por IP y número), 401
 *                                                    genérico (no revela si el número existe o si el portal está habilitado).
 * - GET  /api/v1/portal/client/session               sesión vigente (para reanudar la página).
 * - GET  /api/v1/portal/client/me                    sus requisiciones, avance y documentos.
 * - GET  /api/v1/portal/client/requisitions/{id}     partidas de una de SUS requisiciones.
 * - GET  /api/v1/portal/client/quotes/{id}           una cotización que ya se le envió (sin costos ni márgenes).
 * - GET  /api/v1/portal/client/logo                  su logotipo.
 * - POST /api/v1/portal/client/logout                CSRF; revoca la sesión.
 * La cookie sf_portal (HttpOnly, SameSite=Strict, 8 h) solo viaja a /api/v1/portal/client; en MariaDB solo queda su huella.
 * El cliente nunca elige qué cliente consultar: sale de la sesión. Ninguna ruta del cliente escribe datos de negocio.
 */
final class ClientPortalController extends BaseController
{
    public const COOKIE = 'sf_portal';
    private const COOKIE_PATH = '/api/v1/portal/client';
    private const ID = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D';

    private function reply(int $status, array $body): ResponseInterface
    {
        return $this->response->setStatusCode($status)->setHeader('Cache-Control', 'no-store, private')
            ->setHeader('X-Content-Type-Options', 'nosniff')->setJSON($body);
    }

    private function fail(int $status, string $code, string $message): ResponseInterface
    {
        return $this->reply($status, ['error' => ['code' => $code, 'message' => $message]]);
    }

    private function cookieOptions(int $expires): array
    {
        $https = strtolower((string) ($this->request->getServer('HTTP_X_FORWARDED_PROTO') ?: '')) === 'https'
            || strtolower((string) ($this->request->getServer('HTTPS') ?: '')) === 'on';
        return ['expires' => $expires, 'path' => self::COOKIE_PATH, 'secure' => $https, 'httponly' => true, 'samesite' => 'Strict'];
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
            $host = strtolower((string) $parts['host']) . (isset($parts['port']) ? ':' . $parts['port'] : '');
            if ($host !== strtolower($this->request->getHeaderLine('Host'))) {
                return false;
            }
        }
        return is_string($cookie) && preg_match('/^[a-f0-9]{64}$/D', $cookie) === 1
            && preg_match('/^[a-f0-9]{64}$/D', $header) === 1 && hash_equals($cookie, $header);
    }

    /** Límite de intentos (mismo criterio que el acceso interno): 5 fallidos por IP y número de cliente en 15 minutos; falla cerrado. */
    private function attempt(string $code, ?bool $failed): bool
    {
        $ip = (string) ($this->request->getIPAddress() ?: 'unknown');
        $path = WRITEPATH . 'cache' . DIRECTORY_SEPARATOR . 'sf-portal-' . hash('sha256', $ip . "\n" . mb_strtoupper($code, 'UTF-8'));
        $f = fopen($path, 'c+');
        if (! is_resource($f)) {
            throw new RuntimeException('PORTAL_RATE_LIMIT_UNAVAILABLE');
        }
        try {
            if (! flock($f, LOCK_EX)) {
                throw new RuntimeException('PORTAL_RATE_LIMIT_UNAVAILABLE');
            }
            $data = json_decode(stream_get_contents($f) ?: '{}', true);
            $now = time();
            $window = (int) ($data['window'] ?? $now);
            $count = (int) ($data['count'] ?? 0);
            if ($now - $window > 900 || $window > $now) {
                $window = $now;
                $count = 0;
            }
            $blocked = $count >= 5;
            // null = solo consultar (no reinicia el contador: antes la consulta previa lo ponía en 0 y el límite nunca se alcanzaba),
            // true = un intento fallido, false = acceso correcto (reinicia).
            if ($failed === true && ! $blocked) {
                $count++;
            } elseif ($failed === false && ! $blocked) {
                $count = 0;
            }
            rewind($f);
            ftruncate($f, 0);
            fwrite($f, json_encode(['window' => $window, 'count' => $count], JSON_THROW_ON_ERROR));
            fflush($f);
            return ! $blocked;
        } finally {
            flock($f, LOCK_UN);
            fclose($f);
        }
    }

    /** @return array<string,mixed>|null sesión de cliente vigente */
    private function current(?ClientPortalReadRepository $read = null): ?array
    {
        return ($read ?? new ClientPortalReadRepository())->session($_COOKIE[self::COOKIE] ?? null);
    }

    private static function publicClient(array $s): array
    {
        return ['id' => $s['id'], 'code' => $s['code'], 'name' => $s['name']];
    }

    public function login(): ResponseInterface
    {
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada. Recarga la página e intenta de nuevo.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        $raw = (string) $this->request->getBody();
        try {
            $body = strlen($raw) <= 2000 ? json_decode($raw, true, 4, JSON_THROW_ON_ERROR) : null;
        } catch (Throwable) {
            $body = null;
        }
        if (! is_array($body) || array_is_list($body) || array_diff(array_keys($body), ['client', 'key']) !== []) {
            return $this->fail(422, 'INVALID_INPUT', 'Escribe tu número de cliente y tu clave de acceso.');
        }
        $code = is_string($body['client'] ?? null) ? trim(preg_replace('/\s+/u', ' ', $body['client']) ?? '') : '';
        if ($code === '' || mb_strlen($code) > 80 || preg_match('/[\x00-\x1F\x7F]/u', $code) === 1 || ! is_string($body['key'] ?? null) || trim($body['key']) === '') {
            return $this->fail(422, 'INVALID_INPUT', 'Escribe tu número de cliente y tu clave de acceso.');
        }
        try {
            if (! $this->attempt($code, null)) {
                return $this->fail(429, 'TOO_MANY_ATTEMPTS', 'Demasiados intentos. Espera 15 minutos e intenta de nuevo.');
            }
            $key = ClientPortalAccessRepository::normalizeKey($body['key']);
            $session = $key === null ? null : (new ClientPortalAccessRepository())->login($code, $key);
            if ($session === null) {
                $this->attempt($code, true);
                return $this->fail(401, 'INVALID_CREDENTIALS', 'Número de cliente o clave incorrectos, o el portal no está habilitado para este cliente.');
            }
            $this->attempt($code, false);
            setcookie(self::COOKIE, $session['token'], $this->cookieOptions(time() + ClientPortalAccessRepository::SESSION_HOURS * 3600));
            return $this->reply(200, ['status' => 'authenticated', 'client' => $session['client'], 'session_hours' => ClientPortalAccessRepository::SESSION_HOURS]);
        } catch (PortalAccessUnavailable) {
            log_message('error', 'SupplyFlow client portal login: portal account not available.');
            return $this->fail(503, 'PORTAL_NOT_AVAILABLE', 'El portal del cliente no está disponible por el momento. Comunícate con tu contacto de compras.');
        } catch (Throwable $e) {
            log_message('error', 'SupplyFlow client portal login failed: ' . get_class($e));
            return $this->fail(503, 'PORTAL_NOT_AVAILABLE', 'El portal del cliente no está disponible por el momento. Intenta más tarde.');
        }
    }

    public function session(): ResponseInterface
    {
        try {
            $s = $this->current();
        } catch (Throwable) {
            return $this->fail(503, 'PORTAL_NOT_AVAILABLE', 'El portal del cliente no está disponible por el momento.');
        }
        return $s ? $this->reply(200, ['status' => 'authenticated', 'client' => self::publicClient($s), 'expires_at' => $s['expires_at']])
            : $this->fail(401, 'NOT_AUTHENTICATED', 'Inicia sesión con tu número de cliente y tu clave.');
    }

    public function logout(): ResponseInterface
    {
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        try {
            $s = $this->current();
            if ($s) {
                (new ClientPortalAccessRepository())->logout($s['org'], $s['client_id'], $s['session_id'], $s['code']);
            }
        } catch (Throwable $e) {
            log_message('error', 'SupplyFlow client portal logout failed: ' . get_class($e));
            setcookie(self::COOKIE, '', $this->cookieOptions(time() - 3600));
            return $this->fail(503, 'PORTAL_NOT_AVAILABLE', 'No se pudo cerrar la sesión en el servidor; la cookie se borró de este navegador.');
        }
        setcookie(self::COOKIE, '', $this->cookieOptions(time() - 3600));
        return $this->reply(200, ['status' => 'signed_out']);
    }

    /** @param callable(ClientPortalReadRepository,array):?array $read */
    private function run(callable $read): ResponseInterface
    {
        try {
            if ($this->request->getGet() !== []) {
                return $this->fail(422, 'INVALID_FILTER', 'Este recurso no acepta parámetros.');
            }
            $repo = new ClientPortalReadRepository();
            $s = $this->current($repo);
            if (! $s) {
                return $this->fail(401, 'NOT_AUTHENTICATED', 'Tu sesión terminó. Inicia sesión con tu número de cliente y tu clave.');
            }
            $out = $read($repo, $s);
            return $out === null ? $this->fail(404, 'NOT_FOUND', 'El documento no existe o no está disponible para ti.') : $this->reply(200, $out);
        } catch (Throwable) {
            log_message('error', 'SupplyFlow client portal read unavailable.');
            return $this->fail(503, 'CLIENT_PORTAL_UNAVAILABLE', 'No se pudo consultar tu información. Intenta más tarde.');
        }
    }

    public function me(): ResponseInterface
    {
        return $this->run(static function (ClientPortalReadRepository $repo, array $s): array {
            $out = $repo->overview($s['org'], $s['client_id']);
            $out['preview'] = false;
            $out['session'] = ['client' => self::publicClient($s), 'expires_at' => $s['expires_at']];
            return $out;
        });
    }

    public function requisition(string $id): ResponseInterface
    {
        return $this->run(static fn (ClientPortalReadRepository $repo, array $s) => preg_match(self::ID, $id) === 1 ? $repo->requisition($s['org'], $s['client_id'], $id) : null);
    }

    public function quote(string $id): ResponseInterface
    {
        return $this->run(static fn (ClientPortalReadRepository $repo, array $s) => preg_match(self::ID, $id) === 1 ? $repo->quote($s['org'], $s['client_id'], $id) : null);
    }

    /** Logotipo del cliente de la sesión (solo bytes de imagen verificados; nunca la ruta de almacenamiento). */
    public function logo(): ResponseInterface
    {
        try {
            $s = $this->current();
            if (! $s) {
                return $this->fail(401, 'NOT_AUTHENTICATED', 'Tu sesión terminó.');
            }
            $f = (new CatalogReadRepository())->entityLogo($s['org'], 'client', 'clientLogo', $s['id']);
            $path = null;
            if ($f && $f['storage_backend'] === CatalogWriteBase::STORAGE && preg_match('~^[1-9][0-9]*/[a-f0-9]{64}\.(png|jpg|webp)$~D', (string) $f['storage_key'])) {
                $path = WRITEPATH . 'supplyflow_catalog/files/' . $f['storage_key'];
            }
            $bytes = $path && is_file($path) ? (string) file_get_contents($path) : '';
            $info = $bytes !== '' ? ClientInput::image($bytes) : null;
            if (! $info || $info['mime'] !== $f['mime'] || hash('sha256', $bytes) !== strtolower((string) $f['sha256'])) {
                return $this->fail(404, 'NOT_FOUND', 'Sin logotipo.');
            }
            return $this->response->setStatusCode(200)->setHeader('Content-Type', $info['mime'])
                ->setHeader('Cache-Control', 'private, no-store')->setHeader('X-Content-Type-Options', 'nosniff')
                ->setHeader('Content-Security-Policy', "default-src 'none'; sandbox")->setHeader('Content-Disposition', 'inline; filename="logotipo.' . $info['ext'] . '"')
                ->setBody($bytes);
        } catch (Throwable) {
            return $this->fail(503, 'LOGO_UNAVAILABLE', 'No se pudo consultar el logotipo.');
        }
    }
}
