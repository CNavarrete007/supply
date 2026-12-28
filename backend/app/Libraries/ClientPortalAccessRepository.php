<?php

declare(strict_types=1);

namespace App\Libraries;

use App\Database\SessionContract;
use mysqli;
use mysqli_result;
use RuntimeException;
use Throwable;

/**
 * Portal del Cliente · acceso con la cuenta SQL dedicada supplyflow_portal_local (mínimo privilegio; autorizado por el usuario el
 * 16 dic 2026: «en la clase clientes en la primer tarjeta de registro y actualización en el formulario no genera ni habilita una
 * clave para entrar al portal del cliente»; clave «solo generada por el sistema» y «sin vencimiento»):
 * - Generar y habilitar (Master Admin): SupplyFlow genera una clave aleatoria de 12 caracteres que se muestra UNA sola vez; en
 *   MariaDB solo queda su huella Argon2id (portal_access_tokens.token_hash, sal derivada del selector). Revoca la clave anterior,
 *   cierra las sesiones abiertas del cliente y deja clients.portal_enabled=1 / portal_locked=0. Sin vencimiento: dura hasta que se
 *   genere otra o se deshabilite el portal (expires_at = 9999-12-31).
 * - Deshabilitar (Master Admin): revoca la clave, cierra las sesiones y deja portal_enabled=0 / portal_locked=1.
 * - Inicio de sesión del cliente (número de cliente + clave): sesión client_portal de 8 horas en auth_sessions (solo la huella
 *   SHA-256 del token de la cookie) y último uso de la clave; cierre de sesión.
 * Cada operación: GET_LOCK por cliente, transacción, Idempotency-Key (las del Master Admin) y bitácora. Sin DELETE. No modifica los
 * datos del cliente ni ningún documento.
 */
final class ClientPortalAccessRepository
{
    /** Contrato de permisos (debe coincidir con docker/supply-portal/provision.py; tests/portal_contract_check.py). */
    public const GRANTS = [
        'SELECT' => ['auth_sessions', 'business_entities', 'clients', 'idempotency_keys', 'portal_access_tokens'],
        'INSERT' => ['audit_events', 'auth_sessions', 'idempotency_keys', 'portal_access_tokens'],
        'UPDATE' => ['idempotency_keys'],
    ];
    public const COLUMN_GRANTS = [
        'auth_sessions' => ['revocation_reason', 'revoked_at'],
        'clients' => ['portal_enabled', 'portal_locked'],
        'portal_access_tokens' => ['last_used_at', 'revoked_at'],
    ];
    /** Alfabeto de la clave: sin caracteres que se confunden al dictarla o copiarla (0/O, 1/I/L). 31 símbolos × 12 ≈ 59 bits. */
    public const KEY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    public const KEY_LENGTH = 12;
    public const NO_EXPIRY = '9999-12-31 23:59:59.000000';
    public const SESSION_HOURS = 8;
    public const ACTIONS = ['portal.read'];
    public const SESSION_ACTIONS = ['portal.read', 'portal.logout'];
    private const HASH_CONTEXT = 'sf-portal-v1';
    private const MAX_CANDIDATES = 5;
    private const ACCOUNT_REJECTED_ERRNO = [1044, 1045, 1698];
    private mysqli $db;

    public function __construct(?mysqli $test = null)
    {
        if ($test) {
            $this->db = $test;
            return;
        }
        $user = (string) (getenv('PORTAL_DB_USERNAME') ?: '');
        $path = (string) (getenv('PORTAL_DB_PASSWORD_FILE') ?: '');
        if ($user !== 'supplyflow_portal_local' || $path !== '/run/secrets/portal_db_password' || ! is_readable($path)) {
            throw new PortalAccessUnavailable('PORTAL_NOT_PROVISIONED');
        }
        $password = trim((string) file_get_contents($path));
        if (! preg_match('/^[0-9a-f]{64}$/D', $password)) {
            throw new PortalAccessUnavailable('PORTAL_NOT_PROVISIONED');
        }
        mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
        try {
            $this->db = new mysqli((string) (getenv('DB_HOST') ?: 'db'), $user, $password, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'), (int) (getenv('DB_PORT') ?: 3306));
            SessionContract::initialize($this->db, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'));
        } catch (Throwable $error) {
            $errno = $error instanceof \mysqli_sql_exception ? (int) $error->getCode() : 0;
            throw new PortalAccessUnavailable(in_array($errno, self::ACCOUNT_REJECTED_ERRNO, true) ? 'PORTAL_ACCOUNT_REJECTED' : 'PORTAL_UNAVAILABLE', 0, $error);
        } finally {
            unset($password);
        }
    }

    public function __destruct()
    {
        if (isset($this->db)) {
            $this->db->close();
        }
    }

    private function stmt(string $sql, array $args): \mysqli_stmt
    {
        $s = $this->db->prepare($sql);
        if ($args) {
            $s->bind_param(str_repeat('s', count($args)), ...array_map(static fn ($a) => $a === null ? null : (string) $a, $args));
        }
        $s->execute();
        return $s;
    }

    private function rows(string $sql, array $args = []): array
    {
        $s = $this->stmt($sql, $args);
        try {
            $r = $s->get_result();
            if (! $r instanceof mysqli_result) {
                throw new RuntimeException('PORTAL_QUERY_FAILED');
            }
            return $r->fetch_all(MYSQLI_ASSOC);
        } finally {
            $s->close();
        }
    }

    private function one(string $sql, array $args = []): ?array
    {
        return $this->rows($sql, $args)[0] ?? null;
    }

    private function exec(string $sql, array $args = []): int
    {
        $s = $this->stmt($sql, $args);
        try {
            return (int) $s->affected_rows;
        } finally {
            $s->close();
        }
    }

    private static function uuid(): string
    {
        $v = bin2hex(random_bytes(16));
        $v[12] = '4';
        $v[16] = dechex((hexdec($v[16]) & 3) | 8);
        return substr($v, 0, 8) . '-' . substr($v, 8, 4) . '-' . substr($v, 12, 4) . '-' . substr($v, 16, 4) . '-' . substr($v, 20);
    }

    private static function json(mixed $v): string
    {
        return json_encode($v, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /** Clave nueva: 12 símbolos de KEY_ALPHABET elegidos con random_int (sin sesgo). */
    public static function generateKey(): string
    {
        $out = '';
        $max = strlen(self::KEY_ALPHABET) - 1;
        for ($i = 0; $i < self::KEY_LENGTH; $i++) {
            $out .= self::KEY_ALPHABET[random_int(0, $max)];
        }
        return $out;
    }

    /** «ABCD-EFGH-JKMN»: como se muestra y se entrega al cliente (el inicio de sesión acepta con o sin guiones). */
    public static function formatKey(string $key): string
    {
        return implode('-', str_split($key, 4));
    }

    /** Normaliza lo que escribe el cliente: mayúsculas, sin espacios ni guiones; null si no puede ser una clave. */
    public static function normalizeKey(mixed $key): ?string
    {
        if (! is_string($key) || strlen($key) > 64) {
            return null;
        }
        $k = strtoupper(preg_replace('/[\s\-]+/', '', $key) ?? '');
        return preg_match('/^[' . self::KEY_ALPHABET . ']{' . self::KEY_LENGTH . '}$/D', $k) === 1 ? $k : null;
    }

    /** Huella Argon2id (32 bytes) de la clave; la sal se deriva del selector único de la clave. */
    public static function keyHash(string $selector, string $key): string
    {
        $salt = substr(hash('sha256', self::HASH_CONTEXT . "\0" . $selector, true), 0, SODIUM_CRYPTO_PWHASH_SALTBYTES);
        return sodium_crypto_pwhash(32, self::HASH_CONTEXT . "\0" . $key, $salt, SODIUM_CRYPTO_PWHASH_OPSLIMIT_INTERACTIVE,
            SODIUM_CRYPTO_PWHASH_MEMLIMIT_INTERACTIVE, SODIUM_CRYPTO_PWHASH_ALG_ARGON2ID13);
    }

    /** Diagnóstico de solo lectura: permisos del contrato que la cuenta en uso NO tiene (["INSERT portal_access_tokens", "UPDATE(revoked_at) auth_sessions", ...]). */
    public function missingGrants(): array
    {
        $user = (string) ($this->one('SELECT CURRENT_USER() AS u')['u'] ?? '');
        $at = strrpos($user, '@');
        $grantee = "'" . substr($user, 0, $at === false ? null : $at) . "'@'" . ($at === false ? '%' : substr($user, $at + 1)) . "'";
        $have = [];
        foreach ($this->rows('SELECT TABLE_NAME AS t, PRIVILEGE_TYPE AS p FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE=? AND TABLE_SCHEMA=?', [$grantee, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev')]) as $r) {
            $have[$r['p'] . ' ' . $r['t']] = true;
        }
        foreach ($this->rows('SELECT TABLE_NAME AS t, COLUMN_NAME AS c, PRIVILEGE_TYPE AS p FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE=? AND TABLE_SCHEMA=?', [$grantee, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev')]) as $r) {
            $have[$r['p'] . '(' . $r['c'] . ') ' . $r['t']] = true;
        }
        $missing = [];
        foreach (self::GRANTS as $privilege => $tables) {
            foreach ($tables as $table) {
                if (! isset($have[$privilege . ' ' . $table])) {
                    $missing[] = $privilege . ' ' . $table;
                }
            }
        }
        foreach (self::COLUMN_GRANTS as $table => $columns) {
            foreach ($columns as $column) {
                if (! isset($have['UPDATE(' . $column . ') ' . $table])) {
                    $missing[] = 'UPDATE(' . $column . ') ' . $table;
                }
            }
        }
        return $missing;
    }

    public static function expectedGrants(): int
    {
        return array_sum(array_map('count', self::GRANTS)) + array_sum(array_map('count', self::COLUMN_GRANTS));
    }

    private function lock(int $org, string $client): void
    {
        $got = $this->one('SELECT GET_LOCK(?,10) AS got', ['sf_portal_' . $org . '_' . $client]);
        if ((int) ($got['got'] ?? 0) !== 1) {
            throw new PortalConflict('PORTAL_BUSY', 'Otra operación del portal de este cliente está en curso. Intenta de nuevo en unos segundos.');
        }
    }

    private function unlock(int $org, string $client): void
    {
        try {
            $this->one('SELECT RELEASE_LOCK(?) AS r', ['sf_portal_' . $org . '_' . $client]);
        } catch (Throwable) {
        }
    }

    /** null = primera vez (fila 'processing' creada); array = respuesta guardada de una solicitud repetida. */
    private function idempotency(int $org, int $actor, string $endpoint, string $key, string $hash): ?array
    {
        $digest = hash('sha256', $key, true);
        if ($this->exec("INSERT IGNORE INTO idempotency_keys (organization_id,actor_user_id,endpoint_code,key_sha256,request_sha256,state_code,created_at,expires_at) VALUES (?,?,?,?,?,'processing',UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 30 DAY))", [$org, $actor, $endpoint, $digest, $hash]) === 1) {
            return null;
        }
        $row = $this->one('SELECT request_sha256,state_code,response_json FROM idempotency_keys WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=?', [$org, $actor, $endpoint, $digest]);
        if (! $row || ! hash_equals((string) $row['request_sha256'], $hash)) {
            throw new PortalConflict('IDEMPOTENCY_CONFLICT', 'La clave de solicitud ya se usó para otro contenido.');
        }
        if ($row['state_code'] !== 'done') {
            throw new PortalConflict('IDEMPOTENCY_PENDING', 'La operación sigue en proceso.');
        }
        $saved = json_decode((string) $row['response_json'], true);
        if (! is_array($saved) || ! isset($saved['id'])) {
            throw new RuntimeException('REPLAY_UNAVAILABLE');
        }
        $saved['replayed'] = true;
        return $saved;
    }

    private function finish(int $org, int $actor, string $endpoint, string $key, array $response): void
    {
        $this->exec("UPDATE idempotency_keys SET state_code='done',response_status=200,response_json=? WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=? AND state_code='processing'",
            [self::json($response), $org, $actor, $endpoint, hash('sha256', $key, true)]);
    }

    private function audit(int $org, int $entity, ?int $actor, string $module, string $action, array $detail, ?array $snapshot = null): void
    {
        $this->exec("INSERT INTO audit_events (organization_id,public_id,subject_entity_id,actor_user_id,actor_snapshot,module_code,action_code,result_code,occurred_at,recorded_at,changes_json,source_kind) VALUES (?,?,?,?,?,?,?,'success',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,'system')",
            [$org, self::uuid(), $entity, $actor, $snapshot === null ? null : self::json($snapshot), $module, $action, self::json($detail)]);
    }

    /** Cliente (no eliminado) por id público, con su estado del portal. */
    private function client(int $org, string $public): array
    {
        $c = $this->one("SELECT e.id,c.code,c.legal_name,c.status_code,c.portal_enabled,c.portal_locked FROM business_entities e JOIN clients c ON c.id=e.id AND c.organization_id=e.organization_id
            WHERE e.organization_id=? AND e.public_id=? AND e.entity_kind='client' AND e.archived_at IS NULL", [$org, $public]);
        if (! $c) {
            throw new PortalConflict('NOT_FOUND', 'Cliente no encontrado.', 404);
        }
        return $c;
    }

    /** Revoca las claves vigentes y cierra las sesiones abiertas del portal del cliente. @return array{0:int,1:int} */
    private function revokeAll(int $org, int $client, string $reason): array
    {
        $tokens = $this->exec('UPDATE portal_access_tokens SET revoked_at=UTC_TIMESTAMP(6) WHERE organization_id=? AND client_id=? AND revoked_at IS NULL', [$org, $client]);
        $sessions = $this->exec("UPDATE auth_sessions SET revoked_at=UTC_TIMESTAMP(6),revocation_reason=? WHERE organization_id=? AND client_id=? AND principal_kind='client_portal' AND revoked_at IS NULL", [$reason, $org, $client]);
        return [$tokens, $sessions];
    }

    /**
     * Genera la clave del portal y habilita el portal del cliente. La respuesta lleva la clave (formato ABCD-EFGH-JKMN) solo esta
     * vez; la respuesta guardada para la idempotencia NO la incluye (una solicitud repetida responde replayed=true sin clave).
     * @return array<string,mixed>
     */
    public function issueKey(int $org, int $actor, string $public, string $idem): array
    {
        $endpoint = 'catalog.clients.portal.key:' . $public;
        $this->lock($org, $public);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->idempotency($org, $actor, $endpoint, $idem, hash('sha256', $endpoint, true))) {
                $this->db->commit();
                return $replay + ['key' => null];
            }
            $c = $this->client($org, $public);
            if ($c['status_code'] !== 'active') {
                throw new PortalConflict('CLIENT_INACTIVE', 'El cliente no está activo. Cambia su estatus a Activo y guarda la ficha antes de habilitar su portal.');
            }
            $id = (int) $c['id'];
            $wasEnabled = (int) $c['portal_enabled'] === 1 && (int) $c['portal_locked'] === 0;
            [$revoked, $closed] = $this->revokeAll($org, $id, 'portal_key_rotated');
            $key = self::generateKey();
            $selector = self::uuid();
            $this->exec('INSERT INTO portal_access_tokens (organization_id,client_id,token_selector,token_hash,allowed_actions_json,expires_at,issued_by,created_at) VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(6))',
                [$org, $id, $selector, self::keyHash($selector, $key), self::json(self::ACTIONS), self::NO_EXPIRY, $actor]);
            $tokenId = (int) $this->db->insert_id;
            $this->exec('UPDATE clients SET portal_enabled=1,portal_locked=0 WHERE organization_id=? AND id=?', [$org, $id]);
            $issued = $this->one('SELECT created_at FROM portal_access_tokens WHERE organization_id=? AND id=?', [$org, $tokenId]);
            $this->audit($org, $id, $actor, 'catalogs', 'client.portal.key_issued', [
                'client' => $c['code'], 'portal_enabled' => ['before' => $wasEnabled, 'after' => true], 'token_id' => $tokenId,
                'previous_keys_revoked' => $revoked, 'sessions_closed' => $closed, 'expires' => 'never', 'key_stored' => 'argon2id_hash_only',
            ]);
            $response = ['id' => $public, 'code' => (string) $c['code'], 'portal_enabled' => true, 'issued_at' => (string) ($issued['created_at'] ?? ''),
                'previous_keys_revoked' => $revoked, 'sessions_closed' => $closed, 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $idem, $response);
            $this->db->commit();
            return $response + ['key' => self::formatKey($key)];
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        } finally {
            $this->unlock($org, $public);
        }
    }

    /** Deshabilita el portal del cliente: revoca su clave y cierra sus sesiones. @return array<string,mixed> */
    public function disable(int $org, int $actor, string $public, string $idem, string $reason): array
    {
        $endpoint = 'catalog.clients.portal.disable:' . $public;
        $this->lock($org, $public);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->idempotency($org, $actor, $endpoint, $idem, hash('sha256', $endpoint . "\0" . $reason, true))) {
                $this->db->commit();
                return $replay;
            }
            $c = $this->client($org, $public);
            $id = (int) $c['id'];
            $wasEnabled = (int) $c['portal_enabled'] === 1;
            [$revoked, $closed] = $this->revokeAll($org, $id, 'portal_disabled');
            $changed = $wasEnabled || (int) $c['portal_locked'] !== 1 || $revoked > 0 || $closed > 0;
            if ($changed) {
                $this->exec('UPDATE clients SET portal_enabled=0,portal_locked=1 WHERE organization_id=? AND id=?', [$org, $id]);
                $this->audit($org, $id, $actor, 'catalogs', 'client.portal.disabled', [
                    'client' => $c['code'], 'portal_enabled' => ['before' => $wasEnabled, 'after' => false], 'keys_revoked' => $revoked,
                    'sessions_closed' => $closed, 'reason' => $reason !== '' ? $reason : 'Portal deshabilitado desde la ficha del cliente.',
                ]);
            }
            $response = ['id' => $public, 'code' => (string) $c['code'], 'portal_enabled' => false, 'changed' => $changed, 'keys_revoked' => $revoked,
                'sessions_closed' => $closed, 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $idem, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        } finally {
            $this->unlock($org, $public);
        }
    }

    /**
     * Inicio de sesión del cliente con su número y su clave. Devuelve el token de la cookie (solo su huella SHA-256 queda en
     * MariaDB) o null si no coincide o el cliente no puede entrar (sin distinguir la causa). Cliente elegible: no eliminado,
     * activo, portal habilitado y no bloqueado, con una clave vigente.
     * @return array{token:string,client:array<string,mixed>}|null
     */
    public function login(string $code, string $key): ?array
    {
        $candidates = $this->rows("SELECT c.id AS client_id,c.organization_id AS org,c.code,c.legal_name,e.public_id,t.id AS token_id,t.token_selector,t.token_hash
            FROM clients c JOIN business_entities e ON e.id=c.id AND e.organization_id=c.organization_id AND e.entity_kind='client'
            JOIN portal_access_tokens t ON t.client_id=c.id AND t.organization_id=c.organization_id
            WHERE UPPER(c.code)=UPPER(?) AND e.archived_at IS NULL AND c.status_code='active' AND c.portal_enabled=1 AND c.portal_locked=0
              AND t.revoked_at IS NULL AND t.expires_at>UTC_TIMESTAMP(6) ORDER BY t.id DESC LIMIT " . self::MAX_CANDIDATES, [$code]);
        $match = null;
        foreach ($candidates as $c) {
            if (hash_equals((string) $c['token_hash'], self::keyHash((string) $c['token_selector'], $key)) && $match === null) {
                $match = $c;
            }
        }
        if (! $candidates) {
            self::keyHash(self::uuid(), $key); // mismo costo con o sin cliente: no revela qué números existen
        }
        if ($match === null) {
            return null;
        }
        $org = (int) $match['org'];
        $client = (int) $match['client_id'];
        $raw = bin2hex(random_bytes(32));
        $this->db->begin_transaction();
        try {
            $this->exec("INSERT INTO auth_sessions (organization_id,public_id,principal_kind,client_id,portal_access_token_id,token_sha256,authentication_method,allowed_actions_json,created_at,expires_at) VALUES (?,?,'client_portal',?,?,?,'portal_key_argon2id',?,UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL " . self::SESSION_HOURS . ' HOUR))',
                [$org, self::uuid(), $client, (int) $match['token_id'], hash('sha256', $raw, true), self::json(self::SESSION_ACTIONS)]);
            $this->exec('UPDATE portal_access_tokens SET last_used_at=UTC_TIMESTAMP(6) WHERE organization_id=? AND id=? AND revoked_at IS NULL', [$org, (int) $match['token_id']]);
            $this->audit($org, $client, null, 'portal', 'portal.login', ['client' => $match['code'], 'method' => 'portal_key'], ['kind' => 'client_portal', 'client' => $match['code']]);
            $this->db->commit();
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
        return ['token' => $raw, 'client' => ['id' => (string) $match['public_id'], 'code' => (string) $match['code'], 'name' => (string) $match['legal_name']]];
    }

    /** Cierre de sesión del cliente (la sesión ya validada por ClientPortalReadRepository::session). */
    public function logout(int $org, int $client, int $session, string $code): void
    {
        $this->db->begin_transaction();
        try {
            if ($this->exec("UPDATE auth_sessions SET revoked_at=UTC_TIMESTAMP(6),revocation_reason='logout' WHERE organization_id=? AND id=? AND client_id=? AND principal_kind='client_portal' AND revoked_at IS NULL", [$org, $session, $client]) === 1) {
                $this->audit($org, $client, null, 'portal', 'portal.logout', ['client' => $code], ['kind' => 'client_portal', 'client' => $code]);
            }
            $this->db->commit();
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }
}

final class PortalAccessUnavailable extends RuntimeException
{
}

final class PortalConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode, string $message, public readonly int $status = 409)
    {
        parent::__construct($message);
    }
}
