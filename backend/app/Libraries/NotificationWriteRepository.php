<?php

declare(strict_types=1);

namespace App\Libraries;

use App\Database\SessionContract;
use mysqli;
use mysqli_result;
use RuntimeException;
use Throwable;

/**
 * Campana · guardado en MariaDB con la cuenta SQL dedicada supplyflow_notifywrite_local (mínimo privilegio; autorizado por el
 * usuario el 17 dic 2026: «Habilitar campana», destinatarios «Solo a quien lo hizo»):
 * - Avisos propios: cada aviso que una pantalla muestra al usuario («Recepción guardada…», «Se exportaron…») se guarda como
 *   notificación SUYA (destinatario = remitente = usuario en sesión, tipo session.<info|success|warning|error>, sin documento
 *   ligado). Nunca se crea una notificación para otra persona.
 * - Marcar como leídas: solo las notificaciones cuyo destinatario es el usuario en sesión (is_read, read_at); incluye las de flujo
 *   que ya existían (p. ej. la solicitud de modificación de OC).
 * Idempotency-Key en el alta (un reintento no duplica), límite de frecuencia por persona y sin DELETE: nada se borra.
 * Sin bitácora: la propia fila conserva quién, cuándo y cuándo se leyó; no cambia documentos ni datos comerciales.
 */
final class NotificationWriteRepository
{
    /** Contrato de permisos (debe coincidir con docker/supply-notifywrite/provision.py; tests/notifywrite_contract_check.py). */
    public const GRANTS = [
        'SELECT' => ['idempotency_keys', 'notifications'],
        'INSERT' => ['idempotency_keys', 'notifications'],
        'UPDATE' => ['idempotency_keys'],
    ];
    public const COLUMN_GRANTS = [
        'notifications' => ['is_read', 'read_at'],
    ];
    public const KINDS = ['info', 'success', 'warning', 'error'];
    public const PER_MINUTE = 30;
    public const PER_DAY = 2000;
    public const MAX_IDS = 100;
    /** Tope de seguridad de notificaciones de peticiones (action.*) por persona y minuto; cada una corresponde a una escritura real. */
    public const ACTION_PER_MINUTE = 120;
    /**
     * Sesión de captura de un registro (ventana deslizante): mientras la persona vuelva a guardar el mismo registro antes de que pasen
     * estos minutos desde su último guardado, no se crea otra notificación.
     */
    public const COALESCE_MINUTES = 10;
    private const ENDPOINT = 'notifications.create';
    /** Marca de la sesión de captura en idempotency_keys (una fila por persona y registro; key_sha256 = huella de la llave, sin datos). */
    public const SESSION_ENDPOINT = 'notifications.action-session';
    private const ACCOUNT_REJECTED_ERRNO = [1044, 1045, 1698];
    private mysqli $db;

    public function __construct(?mysqli $test = null)
    {
        if ($test) {
            $this->db = $test;
            return;
        }
        $user = (string) (getenv('NOTIFYWRITE_DB_USERNAME') ?: '');
        $path = (string) (getenv('NOTIFYWRITE_DB_PASSWORD_FILE') ?: '');
        if ($user !== 'supplyflow_notifywrite_local' || $path !== '/run/secrets/notifywrite_db_password' || ! is_readable($path)) {
            throw new NotificationWriteUnavailable('NOTIFY_WRITE_NOT_PROVISIONED');
        }
        $password = trim((string) file_get_contents($path));
        if (! preg_match('/^[0-9a-f]{64}$/D', $password)) {
            throw new NotificationWriteUnavailable('NOTIFY_WRITE_NOT_PROVISIONED');
        }
        mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
        try {
            $this->db = new mysqli((string) (getenv('DB_HOST') ?: 'db'), $user, $password, 'supplyflow_dev', (int) (getenv('DB_PORT') ?: 3306));
            SessionContract::initialize($this->db, 'supplyflow_dev');
        } catch (Throwable $error) {
            $errno = $error instanceof \mysqli_sql_exception ? (int) $error->getCode() : 0;
            throw new NotificationWriteUnavailable(in_array($errno, self::ACCOUNT_REJECTED_ERRNO, true) ? 'NOTIFY_WRITE_ACCOUNT_REJECTED' : 'NOTIFY_WRITE_UNAVAILABLE', 0, $error);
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
                throw new RuntimeException('NOTIFY_QUERY_FAILED');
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
        return json_encode($v, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
    }

    /** Read-only diagnostic: privileges of the contract the account in use does NOT have (["INSERT notifications", "UPDATE(is_read) notifications", ...]). */
    public function missingGrants(): array
    {
        $user = (string) ($this->one('SELECT CURRENT_USER() AS u')['u'] ?? '');
        $at = strrpos($user, '@');
        $grantee = "'" . substr($user, 0, $at === false ? null : $at) . "'@'" . ($at === false ? '%' : substr($user, $at + 1)) . "'";
        $have = [];
        foreach ($this->rows('SELECT TABLE_NAME AS t, PRIVILEGE_TYPE AS p FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE=? AND TABLE_SCHEMA=?', [$grantee, 'supplyflow_dev']) as $r) {
            $have[$r['p'] . ' ' . $r['t']] = true;
        }
        foreach ($this->rows('SELECT TABLE_NAME AS t, COLUMN_NAME AS c, PRIVILEGE_TYPE AS p FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE=? AND TABLE_SCHEMA=?', [$grantee, 'supplyflow_dev']) as $r) {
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

    /** @return array{total:int,unread:int} */
    private function summary(int $org, int $user): array
    {
        $c = $this->one('SELECT COUNT(*) AS total,COALESCE(SUM(is_read=0),0) AS unread FROM notifications WHERE organization_id=? AND recipient_user_id=? AND ' . NotificationReadRepository::VISIBLE, [$org, $user]) ?? [];
        return ['total' => (int) ($c['total'] ?? 0), 'unread' => (int) ($c['unread'] ?? 0)];
    }

    private function claim(int $org, int $actor, string $key, string $hash): ?array
    {
        $digest = hash('sha256', $key, true);
        if ($this->exec("INSERT IGNORE INTO idempotency_keys (organization_id,actor_user_id,endpoint_code,key_sha256,request_sha256,state_code,created_at,expires_at) VALUES (?,?,?,?,?,'processing',UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 30 DAY))", [$org, $actor, self::ENDPOINT, $digest, $hash]) === 1) {
            return null;
        }
        $row = $this->one('SELECT request_sha256,state_code,response_json FROM idempotency_keys WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=?', [$org, $actor, self::ENDPOINT, $digest]);
        if (! $row || ! hash_equals((string) $row['request_sha256'], $hash)) {
            throw new NotificationConflict('IDEMPOTENCY_CONFLICT', 'La clave de solicitud ya se usó para otro aviso.');
        }
        if ($row['state_code'] !== 'done') {
            throw new NotificationConflict('IDEMPOTENCY_PENDING', 'El aviso se sigue guardando. Reintenta en unos segundos.');
        }
        $saved = json_decode((string) $row['response_json'], true);
        if (! is_array($saved)) {
            throw new RuntimeException('REPLAY_UNAVAILABLE');
        }
        $saved['replayed'] = true;
        return $saved;
    }

    /**
     * Guarda un aviso propio (destinatario = remitente = usuario en sesión). Un reintento con la misma Idempotency-Key devuelve la
     * misma notificación sin duplicarla.
     * @param array{title:string,message:?string,kind:string} $in
     */
    public function create(int $org, int $actor, array $in, string $key): array
    {
        $hash = hash('sha256', self::json($in), true);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->claim($org, $actor, $key, $hash)) {
                $this->db->commit();
                return $replay + ['summary' => $this->summary($org, $actor)];
            }
            $recent = $this->one("SELECT COALESCE(SUM(created_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 MINUTE)),0) AS minute,COUNT(*) AS day FROM notifications
                WHERE organization_id=? AND recipient_user_id=? AND sender_user_id=? AND notification_type LIKE 'session.%' AND created_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY)", [$org, $actor, $actor]) ?? [];
            if ((int) ($recent['minute'] ?? 0) >= self::PER_MINUTE || (int) ($recent['day'] ?? 0) >= self::PER_DAY) {
                throw new NotificationConflict('TOO_MANY_NOTICES', 'Se alcanzó el límite de avisos guardados (' . self::PER_MINUTE . ' por minuto, ' . self::PER_DAY . ' por día). El aviso se muestra solo en esta sesión.', 429);
            }
            $public = self::uuid();
            $now = (string) ($this->one('SELECT UTC_TIMESTAMP(6) AS n')['n'] ?? gmdate('Y-m-d H:i:s.000000'));
            $type = 'session.' . $in['kind'];
            $this->exec('INSERT INTO notifications (organization_id,public_id,recipient_user_id,sender_user_id,entity_id,notification_type,title,message,created_at,is_read) VALUES (?,?,?,?,NULL,?,?,?,?,0)',
                [$org, $public, $actor, $actor, $type, $in['title'], $in['message'], $now]);
            $response = ['notification' => ['id' => $public, 'type' => $type, 'title' => $in['title'], 'message' => $in['message'], 'created_at' => $now, 'is_read' => false, 'read_at' => null],
                'replayed' => false];
            $this->exec("UPDATE idempotency_keys SET state_code='done',response_status=201,response_json=? WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=? AND state_code='processing'",
                [self::json($response), $org, $actor, self::ENDPOINT, hash('sha256', $key, true)]);
            $this->db->commit();
        } catch (Throwable $e) {
            try {
                $this->db->rollback();
            } catch (Throwable) {
                // Never hide the primary error.
            }
            throw $e;
        }
        return $response + ['summary' => $this->summary($org, $actor)];
    }

    /**
     * Campana en tiempo real (17 dic 2026): notificación PROPIA de una petición que terminó bien (tipo action.<área>, destinatario =
     * remitente = quien la hizo, documento ligado opcional). La crea el filtro ActionNotice después de la escritura; no usa
     * Idempotency-Key propia porque las repeticiones de la petición original (replayed) no llegan aquí. Tope de seguridad por persona.
     *
     * Una por registro y sesión de captura (17 dic 2026, «aun sigue notificando el guardado repetitivamente»): con $sessionKey (familia
     * + id del registro, ActionNoticeRules::sessionKey), si la persona ya tiene la notificación de ese registro y volvió a guardarlo
     * antes de COALESCE_MINUTES desde su último guardado, no se crea otra —aunque la haya leído o haya guardado otros registros en
     * medio— y la ventana se extiende. La marca vive en idempotency_keys (SESSION_ENDPOINT; solo la huella de la llave), así que no hace
     * falta migración ni permiso nuevo. Se devuelve la existente con coalesced = true.
     * @return array{id:string,type:string,created_at:string,coalesced:bool}
     */
    public function createAction(int $org, int $actor, string $area, string $title, string $message, ?int $entityId, ?string $sessionKey = null): array
    {
        if (! preg_match('/^[a-z_]{1,40}$/D', $area)) {
            throw new NotificationConflict('INVALID_AREA', 'Área de notificación no válida.', 422);
        }
        $type = 'action.' . $area;
        $title = mb_substr(trim($title), 0, 255);
        $message = mb_substr(trim($message), 0, 2000);
        $digest = $sessionKey === null ? null : hash('sha256', 'action-session|' . $type . '|' . $sessionKey, true);
        $window = 'DATE_ADD(UTC_TIMESTAMP(6),INTERVAL ' . self::COALESCE_MINUTES . ' MINUTE)';
        $this->db->begin_transaction();
        try {
            if ($digest !== null) {
                $mark = $this->one('SELECT response_json,expires_at>UTC_TIMESTAMP(6) AS live FROM idempotency_keys WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=? FOR UPDATE',
                    [$org, $actor, self::SESSION_ENDPOINT, $digest]);
                $prev = $mark && (int) $mark['live'] === 1 ? (json_decode((string) $mark['response_json'], true)['notification'] ?? null) : null;
                $same = is_string($prev) ? $this->one('SELECT public_id,created_at FROM notifications WHERE organization_id=? AND recipient_user_id=? AND public_id=? AND notification_type=?',
                    [$org, $actor, $prev, $type]) : null;
                if ($same) {
                    $this->exec("UPDATE idempotency_keys SET expires_at={$window} WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=?",
                        [$org, $actor, self::SESSION_ENDPOINT, $digest]);
                    $this->db->commit();
                    return ['id' => (string) $same['public_id'], 'type' => $type, 'created_at' => (string) $same['created_at'], 'coalesced' => true];
                }
            }
            $recent = $this->one("SELECT COUNT(*) AS n FROM notifications WHERE organization_id=? AND recipient_user_id=? AND sender_user_id=? AND notification_type LIKE 'action.%'
                AND created_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 MINUTE)", [$org, $actor, $actor]) ?? [];
            if ((int) ($recent['n'] ?? 0) >= self::ACTION_PER_MINUTE) {
                throw new NotificationConflict('TOO_MANY_NOTICES', 'Se alcanzó el tope de notificaciones de peticiones por minuto.', 429);
            }
            $public = self::uuid();
            $now = (string) ($this->one('SELECT UTC_TIMESTAMP(6) AS n')['n'] ?? gmdate('Y-m-d H:i:s.000000'));
            $this->exec('INSERT INTO notifications (organization_id,public_id,recipient_user_id,sender_user_id,entity_id,notification_type,title,message,created_at,is_read) VALUES (?,?,?,?,?,?,?,?,?,0)',
                [$org, $public, $actor, $actor, $entityId, $type, $title, $message === '' ? null : $message, $now]);
            if ($digest !== null) {
                $this->exec("INSERT INTO idempotency_keys (organization_id,actor_user_id,endpoint_code,key_sha256,request_sha256,state_code,response_status,response_json,created_at,expires_at)
                    VALUES (?,?,?,?,?,'done',200,?,UTC_TIMESTAMP(6),{$window})
                    ON DUPLICATE KEY UPDATE response_json=VALUES(response_json),created_at=VALUES(created_at),expires_at=VALUES(expires_at)",
                    [$org, $actor, self::SESSION_ENDPOINT, $digest, $digest, self::json(['notification' => $public])]);
            }
            $this->db->commit();
        } catch (Throwable $e) {
            try {
                $this->db->rollback();
            } catch (Throwable) {
                // Never hide the primary error.
            }
            throw $e;
        }
        return ['id' => $public, 'type' => $type, 'created_at' => $now, 'coalesced' => false];
    }

    /**
     * Marca como leídas notificaciones del usuario en sesión: las indicadas (ids públicos) o todas las no leídas. Solo cambia
     * is_read/read_at de filas cuyo destinatario es él; repetir la operación no cambia nada (idempotente por naturaleza).
     * @param list<string>|null $ids null = todas
     */
    public function markRead(int $org, int $actor, ?array $ids): array
    {
        if ($ids === null) {
            $updated = $this->exec('UPDATE notifications SET is_read=1,read_at=UTC_TIMESTAMP(6) WHERE organization_id=? AND recipient_user_id=? AND is_read=0', [$org, $actor]);
        } else {
            $marks = implode(',', array_fill(0, count($ids), '?'));
            $updated = $this->exec("UPDATE notifications SET is_read=1,read_at=UTC_TIMESTAMP(6) WHERE organization_id=? AND recipient_user_id=? AND is_read=0 AND public_id IN ({$marks})",
                array_merge([$org, $actor], $ids));
        }
        return ['updated' => $updated, 'summary' => $this->summary($org, $actor)];
    }
}

final class NotificationWriteUnavailable extends RuntimeException
{
}

final class NotificationConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode, string $message, public readonly int $status = 409)
    {
        parent::__construct($message);
    }
}
