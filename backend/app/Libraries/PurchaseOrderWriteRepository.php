<?php

declare(strict_types=1);

namespace App\Libraries;

use App\Database\SessionContract;
use mysqli;
use mysqli_result;
use RuntimeException;
use Throwable;

/**
 * Órdenes de Compra · escrituras con la cuenta SQL dedicada supplyflow_powrite_local (mínimo privilegio, 7 dic 2026).
 * - createModificationRequest(): «Solicitud de modificación de Orden de Compra» (tarjeta 2, SOLICITAR MODIFICACIÓN):
 *   inserta la solicitud PENDIENTE en purchase_order_modification_requests (folio MOD-AÑO-0000), el evento en el historial
 *   de la OC (workflow_events, destinatario = quien autoriza), la notificación a quien autoriza y la bitácora.
 * La OC NO se modifica (ni su fila ni su estatus): la persona autorizadora decide después. Sin UPDATE de registros de negocio
 * ni DELETE: no aprueba ni rechaza solicitudes, no genera la Rev. N (MODIFICAR OC) y no edita, cancela ni elimina OC.
 * Cada escritura: transacción, Idempotency-Key, bloqueo por organización, independencia solicitante ≠ autorizador.
 */
final class PurchaseOrderWriteRepository
{
    /** Contrato de permisos (debe coincidir con docker/supply-powrite/provision.py; tests/powrite_contract_check.py). */
    public const GRANTS = [
        'SELECT' => ['business_entities', 'idempotency_keys', 'organizations', 'people', 'purchase_order_modification_requests', 'purchase_orders', 'users'],
        'INSERT' => ['audit_events', 'business_entities', 'idempotency_keys', 'notifications', 'purchase_order_modification_requests', 'workflow_events'],
        'UPDATE' => ['idempotency_keys'],
    ];
    public const COLUMN_GRANTS = [];
    private const ACCOUNT_REJECTED_ERRNO = [1044, 1045, 1698];
    /** Estatus de solicitud que bloquean otra (misma regla que mod_pending / mod_approved de la matriz). */
    private const OPEN_STATUSES = ['pending', 'approved'];
    private const AUTHORIZED_STATES = ['issued', 'sent', 'accepted', 'partially_received', 'received'];
    private mysqli $db;

    public function __construct(?mysqli $test = null)
    {
        if ($test) {
            $this->db = $test;
            return;
        }
        $user = (string) (getenv('POWRITE_DB_USERNAME') ?: '');
        $path = (string) (getenv('POWRITE_DB_PASSWORD_FILE') ?: '');
        if ($user !== 'supplyflow_powrite_local' || $path !== '/run/secrets/powrite_db_password' || ! is_readable($path)) {
            throw new PurchaseOrderWriteUnavailable('PO_WRITE_NOT_PROVISIONED');
        }
        $password = trim((string) file_get_contents($path));
        if (! preg_match('/^[0-9a-f]{64}$/D', $password)) {
            throw new PurchaseOrderWriteUnavailable('PO_WRITE_NOT_PROVISIONED');
        }
        mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
        try {
            $this->db = new mysqli((string) (getenv('DB_HOST') ?: 'db'), $user, $password, 'supplyflow_dev', (int) (getenv('DB_PORT') ?: 3306));
            SessionContract::initialize($this->db, 'supplyflow_dev');
        } catch (Throwable $error) {
            $errno = $error instanceof \mysqli_sql_exception ? (int) $error->getCode() : 0;
            throw new PurchaseOrderWriteUnavailable(in_array($errno, self::ACCOUNT_REJECTED_ERRNO, true) ? 'PO_WRITE_ACCOUNT_REJECTED' : 'PO_WRITE_UNAVAILABLE', 0, $error);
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
            $s->bind_param(str_repeat('s', count($args)), ...array_map(static fn ($a) => $a === null ? null : (is_bool($a) ? ($a ? '1' : '0') : (string) $a), $args));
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
                throw new RuntimeException('PO_QUERY_FAILED');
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

    private function insert(string $table, array $values): int
    {
        $this->exec('INSERT INTO `' . $table . '` (`' . implode('`,`', array_keys($values)) . '`) VALUES (' . implode(',', array_fill(0, count($values), '?')) . ')', array_values($values));
        return (int) $this->db->insert_id;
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

    private static function now(): string
    {
        return gmdate('Y-m-d H:i:s');
    }

    /** Read-only diagnostic: privileges of the contract the account in use does NOT have. */
    public function missingGrants(): array
    {
        $user = (string) ($this->one('SELECT CURRENT_USER() AS u')['u'] ?? '');
        $at = strrpos($user, '@');
        $grantee = "'" . substr($user, 0, $at === false ? null : $at) . "'@'" . ($at === false ? '%' : substr($user, $at + 1)) . "'";
        $have = [];
        foreach ($this->rows('SELECT TABLE_NAME AS t, PRIVILEGE_TYPE AS p FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE=? AND TABLE_SCHEMA=?', [$grantee, 'supplyflow_dev']) as $r) {
            $have[$r['p'] . ' ' . $r['t']] = true;
        }
        $missing = [];
        foreach (self::GRANTS as $privilege => $tables) {
            foreach ($tables as $table) {
                if (! isset($have[$privilege . ' ' . $table])) {
                    $missing[] = $privilege . ' ' . $table;
                }
            }
        }
        return $missing;
    }

    public static function expectedGrants(): int
    {
        return array_sum(array_map('count', self::GRANTS)) + array_sum(array_map('count', self::COLUMN_GRANTS));
    }

    private function claim(int $org, int $actor, string $endpoint, string $key, string $hash): ?array
    {
        $digest = hash('sha256', $key, true);
        if ($this->exec("INSERT IGNORE INTO idempotency_keys (organization_id,actor_user_id,endpoint_code,key_sha256,request_sha256,state_code,created_at,expires_at) VALUES (?,?,?,?,?,'processing',UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 30 DAY))", [$org, $actor, $endpoint, $digest, $hash]) === 1) {
            return null;
        }
        $row = $this->one('SELECT request_sha256,state_code,response_json FROM idempotency_keys WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=?', [$org, $actor, $endpoint, $digest]);
        if (! $row || ! hash_equals((string) $row['request_sha256'], $hash)) {
            throw new PurchaseOrderConflict('IDEMPOTENCY_CONFLICT', 'La clave de solicitud ya se usó para otro contenido.');
        }
        if ($row['state_code'] !== 'done') {
            throw new PurchaseOrderConflict('IDEMPOTENCY_PENDING', 'La operación sigue en proceso. Reintenta en unos segundos.');
        }
        $saved = json_decode((string) $row['response_json'], true);
        if (! is_array($saved)) {
            throw new RuntimeException('REPLAY_UNAVAILABLE');
        }
        $saved['replayed'] = true;
        return $saved;
    }

    private function finish(int $org, int $actor, string $endpoint, string $key, int $status, array $response): void
    {
        $this->exec("UPDATE idempotency_keys SET state_code='done',response_status=?,response_json=? WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=? AND state_code='processing'",
            [$status, self::json($response), $org, $actor, $endpoint, hash('sha256', $key, true)]);
    }

    /** Runs $work inside a transaction holding the named lock; the idempotent replay is answered before any write. */
    private function atomic(string $lock, int $org, int $actor, string $endpoint, string $key, array $payload, callable $work): array
    {
        if ((int) ($this->one('SELECT GET_LOCK(?,10) AS g', [$lock])['g'] ?? 0) !== 1) {
            throw new PurchaseOrderConflict('BUSY', 'La operación está ocupada. Reintenta el mismo guardado.');
        }
        $inTransaction = false;
        try {
            $this->db->begin_transaction();
            $inTransaction = true;
            if ($again = $this->claim($org, $actor, $endpoint, $key, hash('sha256', self::json($payload), true))) {
                $this->db->commit();
                return $again;
            }
            $out = $work();
            $this->finish($org, $actor, $endpoint, $key, 201, $out);
            $this->db->commit();
            return $out;
        } catch (Throwable $e) {
            if ($inTransaction) {
                try {
                    $this->db->rollback();
                } catch (Throwable) {
                    // The original error is the one to report.
                }
            }
            throw $e;
        } finally {
            try {
                $this->one('SELECT RELEASE_LOCK(?) AS r', [$lock]);
            } catch (Throwable) {
                // Closing the connection also releases it; never hide the primary error.
            }
        }
    }

    /** Year of today in the organization's business time zone (folio MOD-AÑO-0000). */
    private function businessYear(int $org): string
    {
        $tz = $this->one('SELECT business_timezone FROM organizations WHERE id=?', [$org])['business_timezone'] ?? null;
        try {
            $zone = new \DateTimeZone(is_string($tz) && $tz !== '' ? $tz : 'America/Mexico_City');
        } catch (Throwable) {
            $zone = new \DateTimeZone('America/Mexico_City');
        }
        return (new \DateTimeImmutable('now', $zone))->format('Y');
    }

    /** Active user of the organization with name/e-mail (people), or null. */
    private function user(int $org, string $column, string $value): ?array
    {
        return $this->one("SELECT u.id,u.public_id,u.login_email AS email,u.status_code,u.access_enabled,u.credential_state,p.display_name AS name,p.active AS person_active
            FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.organization_id=? AND u.{$column}=?", [$org, $value]);
    }

    /** Tarjeta 2 «SOLICITAR MODIFICACIÓN»: registra la solicitud pendiente; la OC no cambia. */
    public function createModificationRequest(int $org, int $actor, string $poPublicId, array $p, string $key): array
    {
        $payload = ['purchase_order_id' => $poPublicId] + $p;
        return $this->atomic('supplyflow.po.org.' . $org, $org, $actor, 'po.modification_request.create', $key, $payload, function () use ($org, $actor, $poPublicId, $p): array {
            $state = PurchaseOrderReadRepository::STATE;
            $latest = PurchaseOrderReadRepository::LATEST;
            $po = $this->one("SELECT po.id,po.series_public_id,po.folio,po.version_number,po.legacy_revision_number,po.approval_status,po.authorizer_user_id,{$state} AS state_key,
                    ({$latest}) AS is_latest
                FROM purchase_orders po JOIN business_entities e ON e.id=po.id AND e.organization_id=po.organization_id
                WHERE po.organization_id=? AND e.public_id=? AND e.entity_kind='purchase_order' AND e.archived_at IS NULL", [$org, $poPublicId]);
            if (! $po) {
                throw new PurchaseOrderConflict('PO_NOT_FOUND', 'La orden de compra no existe o ya no está disponible.', 404);
            }
            if (! (int) $po['is_latest']) {
                throw new PurchaseOrderConflict('NOT_CURRENT_VERSION', 'La OC ' . $po['folio'] . ' tiene una revisión más reciente: solicita la modificación sobre la revisión vigente.', 409);
            }
            if (in_array($po['state_key'], ['cancelled', 'superseded'], true)) {
                throw new PurchaseOrderConflict('PO_CLOSED', 'La OC está cancelada o sustituida: no admite modificaciones.', 409);
            }
            if ($open = $this->one('SELECT folio,status_code FROM purchase_order_modification_requests WHERE organization_id=? AND series_public_id=? AND status_code IN (?,?) ORDER BY requested_at DESC LIMIT 1',
                [$org, $po['series_public_id'], self::OPEN_STATUSES[0], self::OPEN_STATUSES[1]])) {
                throw new PurchaseOrderConflict('REQUEST_EXISTS', $open['status_code'] === 'pending'
                    ? 'Ya existe una solicitud pendiente (' . $open['folio'] . '); espera su resolución.'
                    : 'La solicitud ' . $open['folio'] . ' ya está aprobada: usa MODIFICAR OC.', 409);
            }
            if ($po['approval_status'] !== 'approved' && ! in_array($po['state_key'], self::AUTHORIZED_STATES, true)) {
                throw new PurchaseOrderConflict('PO_NOT_AUTHORIZED', 'La OC aún no está autorizada: usa EDITAR.', 409);
            }
            $approver = $this->user($org, 'public_id', $p['approver_id']);
            if (! $approver || $approver['status_code'] !== 'active' || ! (int) $approver['access_enabled'] || ! (int) $approver['person_active']) {
                throw new PurchaseOrderConflict('APPROVER_INVALID', 'El autorizador debe ser un usuario activo con acceso.', 422, 'approver');
            }
            if ((int) $approver['id'] === $actor) {
                throw new PurchaseOrderConflict('SELF_APPROVAL', 'Quien solicita no puede autorizar su propia modificación.', 422, 'approver');
            }
            $requester = $this->user($org, 'id', (string) $actor);
            $prefix = 'MOD-' . $this->businessYear($org) . '-';
            $max = 0;
            foreach ($this->rows('SELECT folio FROM purchase_order_modification_requests WHERE organization_id=? AND folio LIKE ?', [$org, $prefix . '%']) as $r) {
                $tail = substr((string) $r['folio'], strlen($prefix));
                if ($tail !== '' && ctype_digit($tail)) {
                    $max = max($max, (int) $tail);
                }
            }
            $folio = $prefix . str_pad((string) ($max + 1), 4, '0', STR_PAD_LEFT);
            $type = PurchaseOrderWriteInput::TYPES[$p['type']];
            $urgency = PurchaseOrderWriteInput::URGENCIES[$p['urgency']];
            $impact = PurchaseOrderWriteInput::IMPACTS[$p['impact']];
            $now = self::now();
            $public = self::uuid();
            $id = $this->insert('business_entities', ['organization_id' => $org, 'public_id' => $public, 'entity_kind' => 'purchase_order_modification_request', 'created_at' => $now,
                'updated_at' => $now, 'created_by' => $actor, 'updated_by' => $actor, 'row_version' => 1]);
            $requesterSnap = ['name' => $requester['name'] ?? null, 'email' => $requester['email'] ?? null];
            $approverSnap = ['name' => $approver['name'], 'email' => $approver['email']];
            $this->insert('purchase_order_modification_requests', ['id' => $id, 'organization_id' => $org, 'purchase_order_id' => $po['id'], 'series_public_id' => $po['series_public_id'],
                'folio' => $folio, 'legacy_po_revision_number' => $po['legacy_revision_number'], 'change_type' => $type, 'urgency' => $urgency, 'reference_text' => $p['reference'],
                'impact_text' => $impact, 'reason' => $p['reason'], 'status_code' => 'pending', 'requested_by_user_id' => $actor, 'requester_snapshot' => self::json($requesterSnap),
                'requested_at' => $now, 'assigned_approver_user_id' => $approver['id'], 'approver_snapshot' => self::json($approverSnap)]);
            $after = ['folio' => $folio, 'purchase_order' => $po['folio'], 'version_number' => (int) $po['version_number'], 'change_type' => $type, 'urgency' => $urgency,
                'impact' => $impact, 'reference' => $p['reference'], 'reason' => $p['reason'], 'status' => 'pending', 'requested_by' => $requesterSnap, 'approver' => $approverSnap + ['id' => $approver['public_id']]];
            $event = self::json($after);
            // Historial de la OC (tarjeta 5): el evento cuelga de la OC; la OC no cambia de estatus.
            $this->insert('workflow_events', ['organization_id' => $org, 'entity_id' => $po['id'], 'public_id' => self::uuid(), 'workflow_code' => 'purchase_order',
                'action_code' => 'po.modification.requested', 'from_state' => null, 'to_state' => null, 'actor_user_id' => $actor, 'target_user_id' => $approver['id'],
                'comment_text' => $folio . ' · ' . $type . ' · ' . $urgency . ' · Autoriza: ' . $approver['name'] . ' · ' . $p['reason'],
                'payload_schema_version' => 1, 'payload_json' => $event, 'occurred_at' => $now, 'recorded_at' => $now, 'content_sha256' => hash('sha256', $event, true), 'provenance' => 'system']);
            $this->insert('notifications', ['organization_id' => $org, 'public_id' => self::uuid(), 'recipient_user_id' => $approver['id'], 'sender_user_id' => $actor, 'entity_id' => $po['id'],
                'notification_type' => 'workflow', 'title' => 'Solicitud de modificación ' . $folio . ' · ' . $po['folio'],
                'message' => ($requester['name'] ?? 'Un usuario') . ' solicita autorizar una modificación de ' . $po['folio'] . ' (' . $type . ', urgencia ' . $urgency . '): ' . $p['reason'],
                'created_at' => $now, 'is_read' => 0]);
            $this->insert('audit_events', ['organization_id' => $org, 'public_id' => self::uuid(), 'subject_entity_id' => $id, 'actor_user_id' => $actor, 'module_code' => 'purchase_orders',
                'action_code' => 'po.modification_request.create', 'result_code' => 'success', 'occurred_at' => $now, 'recorded_at' => $now,
                'changes_json' => self::json(['before' => null, 'after' => $after, 'row_version' => 1]), 'source_kind' => 'system']);
            return ['id' => $public, 'folio' => $folio, 'status' => 'pending', 'purchase_order_id' => $poPublicId, 'purchase_order_folio' => $po['folio'],
                'change_type' => $type, 'urgency' => $urgency, 'impact' => $impact, 'approver' => ['id' => $approver['public_id'], 'name' => $approver['name'], 'email' => $approver['email']],
                'approver_can_sign_in' => $approver['credential_state'] === 'local_validated', 'requested_at' => gmdate('Y-m-d\TH:i:s\Z', strtotime($now . ' UTC')),
                'version' => 1, 'replayed' => false];
        });
    }
}

final class PurchaseOrderWriteUnavailable extends RuntimeException
{
}

final class PurchaseOrderConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode, string $message, public readonly int $status = 409, public readonly ?string $field = null)
    {
        parent::__construct($message);
    }
}
