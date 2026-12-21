<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ModuleAccess;
use App\Libraries\SupplyAuthRepository;
use CodeIgniter\HTTP\ResponseInterface;
use mysqli_sql_exception;
use RuntimeException;
use Throwable;

/**
 * Usuarios y roles: reglas comunes de los endpoints de escritura con la cuenta useradmin (gestión de acceso y alta/edición):
 * sesión de Master Admin, CSRF de doble envío con el mismo origen, limitador de reautenticación compartido (5 fallos / 15 min)
 * y traducción de los errores de la cuenta SQL a respuestas seguras (sin secretos).
 */
trait UserAdminGuard
{
    private array $actor = [];

    private function reply(int $code, array $body): ResponseInterface
    {
        return $this->response->setStatusCode($code)->setHeader('Cache-Control', 'no-store')->setHeader('X-Content-Type-Options', 'nosniff')->setJSON($body);
    }

    private function fail(int $code, string $error, string $message, array $extra = []): ResponseInterface
    {
        return $this->reply($code, ['error' => ['code' => $error, 'message' => $message] + $extra]);
    }

    private function authorize(): ?ResponseInterface
    {
        try {
            $user = (new SupplyAuthRepository())->currentUser($_COOKIE['sf_session'] ?? null);
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible validar la sesión.');
        }
        if (! $user) {
            return $this->fail(401, 'NOT_AUTHENTICATED', 'Inicia sesión para continuar.');
        }
        if (! ModuleAccess::isMaster($user)) { // Master Admin o «Administrador» del sistema original (mismo rol desde el 14 dic 2026)
            return $this->fail(403, 'FORBIDDEN', 'Solo un Master Admin administra accesos.');
        }
        $this->actor = $user;
        return null;
    }

    private function csrf(): bool
    {
        $cookie = $_COOKIE['sf_csrf'] ?? '';
        $header = $this->request->getHeaderLine('X-SF-CSRF');
        $origin = $this->request->getHeaderLine('Origin');
        if ($origin !== '') {
            $p = parse_url($origin);
            if (! is_array($p) || ! isset($p['host']) || strtolower($p['host'] . (isset($p['port']) ? ':' . $p['port'] : '')) !== strtolower($this->request->getHeaderLine('Host'))) {
                return false;
            }
        }
        return is_string($cookie) && preg_match('/^[a-f0-9]{64}$/D', $cookie) === 1 && preg_match('/^[a-f0-9]{64}$/D', $header) === 1 && hash_equals($cookie, $header);
    }

    /** Re-authentication limiter per administrator: 5 consecutive failures in 15 minutes block it; a success resets it. */
    private function reauthAllowed(?bool $failed): bool
    {
        $path = WRITEPATH . 'cache' . DIRECTORY_SEPARATOR . 'sf-reauth-' . hash('sha256', (string) $this->actor['id'] . "\n" . (string) $this->actor['organization_id']);
        $f = fopen($path, 'c+');
        if (! is_resource($f)) {
            throw new RuntimeException('REAUTH_LIMIT_UNAVAILABLE');
        }
        try {
            flock($f, LOCK_EX);
            $d = json_decode(stream_get_contents($f) ?: '{}', true);
            $now = time();
            $window = (int) ($d['window'] ?? $now);
            $count = (int) ($d['count'] ?? 0);
            if ($now - $window > 900 || $window > $now) {
                $window = $now;
                $count = 0;
            }
            $blocked = $count >= 5;
            if ($failed === true && ! $blocked) {
                $count++;
            } elseif ($failed === false && ! $blocked) {
                $count = 0;
            }
            rewind($f);
            ftruncate($f, 0);
            fwrite($f, json_encode(['window' => $window, 'count' => $count], JSON_THROW_ON_ERROR));
            return ! $blocked;
        } finally {
            flock($f, LOCK_UN);
            fclose($f);
        }
    }

    private function accountError(Throwable $e): ?ResponseInterface
    {
        if ($e instanceof RuntimeException && $e->getMessage() === 'USERADMIN_NOT_PROVISIONED') {
            return $this->fail(503, 'USERADMIN_NOT_PROVISIONED', 'La administración de usuarios y roles no está disponible en este equipo. Para habilitarla, contacta al administrador del sistema. No se aplicaron cambios.');
        }
        if ($e instanceof mysqli_sql_exception) {
            $n = $e->getCode();
            if (in_array($n, [1044, 1045, 1698], true)) {
                return $this->fail(503, 'USERADMIN_ACCOUNT_REJECTED', 'La administración de usuarios y roles no está disponible por un problema de configuración. Contacta al administrador del sistema. No se aplicaron cambios.');
            }
            if (in_array($n, [1142, 1143], true)) {
                return $this->fail(503, 'USERADMIN_GRANTS_INCOMPLETE', 'La administración de usuarios y roles no está disponible por un problema de configuración. Contacta al administrador del sistema. No se aplicaron cambios.');
            }
        }
        return null;
    }

}
