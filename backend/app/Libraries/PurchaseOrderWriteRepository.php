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
 * - recordSignature() (autorizado por el usuario: «Compró / Comprador» 8 dic 2026; «Preparó» y «Autorizó» después): firmas
 *   de la tarjeta 6. Un Master Admin registra, a nombre de la persona asignada en la OC (comprador, quien preparó o quien
 *   autoriza), la imagen PNG de su firma manuscrita (archivo privado supplyflow_po_private_v1) y su evidencia en signature_evidence:
 *   firmante, quién la capturó y con qué sesión, fecha, confirmación explícita, SHA-256 de la imagen y SHA-256 del contenido de la
 *   revisión firmada. Solo revisión vigente, no cancelada ni sustituida y SIN firma previa de ese rol (las existentes, importadas o
 *   no, se conservan: no se reemplazan). «Autorizó» solo en una OC cuya autorización YA está otorgada: es evidencia de esa
 *   autorización, no la otorga.
 * La OC NO se modifica (ni su fila ni su estatus): la persona autorizadora decide después. Sin UPDATE de registros de negocio
 * ni DELETE: no aprueba ni rechaza solicitudes, no genera la Rev. N (MODIFICAR OC), no autoriza, emite, edita, cancela ni
 * elimina OC.
 * Cada escritura: transacción, Idempotency-Key, bloqueo por organización, independencia solicitante ≠ autorizador.
 */
final class PurchaseOrderWriteRepository
{
    /** Contrato de permisos (debe coincidir con docker/supply-powrite/provision.py; tests/powrite_contract_check.py). */
    public const GRANTS = [
        'SELECT' => ['business_entities', 'files', 'idempotency_keys', 'organizations', 'people', 'purchase_order_items', 'purchase_order_modification_requests', 'purchase_orders',
            'signature_evidence', 'users'],
        'INSERT' => ['audit_events', 'business_entities', 'files', 'idempotency_keys', 'notifications', 'purchase_order_modification_requests', 'signature_evidence', 'workflow_events'],
        'UPDATE' => ['idempotency_keys'],
    ];
    public const COLUMN_GRANTS = [];
    private const ACCOUNT_REJECTED_ERRNO = [1044, 1045, 1698];
    /** Estatus de solicitud que bloquean otra (misma regla que mod_pending / mod_approved de la matriz). */
    private const OPEN_STATUSES = ['pending', 'approved'];
    private const AUTHORIZED_STATES = ['issued', 'sent', 'accepted', 'partially_received', 'received'];
    /** Almacenamiento privado de las firmas de OC (volumen de la API, fuera del sitio público; direccionado por SHA-256). */
    public const PO_STORAGE = 'supplyflow_po_private_v1';
    public const SIGN_CANON = 'sf-po-sign-v1';
    /**
     * Firmas de la tarjeta 6: columna de la persona asignada en la OC, rótulo del formato y fragmentos del rol registrado (mismo
     * criterio que registeredSignature() de la pantalla; cubre los roles importados «buyer», «prepared» y «approver»).
     */
    public const SIGN_ROLES = [
        'buyer' => ['column' => 'buyer_user_id', 'label' => 'Compró / Comprador', 'who' => 'el comprador', 'match' => ['buy', 'compr']],
        'preparer' => ['column' => 'preparer_user_id', 'label' => 'Preparó', 'who' => 'quien preparó la OC', 'match' => ['prep', 'revis', 'review']],
        'authorizer' => ['column' => 'authorizer_user_id', 'label' => 'Autorizó', 'who' => 'quien autoriza la OC', 'match' => ['auth', 'autori', 'approv', 'aprob']],
    ];
    private mysqli $db;
    private string $root;

    public function __construct(?mysqli $test = null, ?string $testRoot = null)
    {
        $this->root = $testRoot ?? (defined('WRITEPATH') ? WRITEPATH : sys_get_temp_dir() . '/') . 'supplyflow_po/files';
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
            $this->db = new mysqli((string) (getenv('DB_HOST') ?: 'db'), $user, $password, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'), (int) (getenv('DB_PORT') ?: 3306));
            SessionContract::initialize($this->db, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'));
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
        foreach ($this->rows('SELECT TABLE_NAME AS t, PRIVILEGE_TYPE AS p FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE=? AND TABLE_SCHEMA=?', [$grantee, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev')]) as $r) {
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
            throw new PurchaseOrderConflict('IDEMPOTENCY_CONFLICT', 'Ese envío ya se usó con otros datos. Vuelve a intentarlo para registrarlo como un envío nuevo.');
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

    private static function roleSql(string $role): string
    {
        return '(' . implode(' OR ', array_map(static fn ($m) => "LOWER(s.signature_role) LIKE '%{$m}%'", self::SIGN_ROLES[$role]['match'])) . ')';
    }

    /** Revisión de OC con lo necesario para la firma (o null). */
    private function poForSignature(int $org, string $poPublicId): ?array
    {
        $state = PurchaseOrderReadRepository::STATE;
        $latest = PurchaseOrderReadRepository::LATEST;
        return $this->one("SELECT po.id,po.folio,po.version_number,po.legacy_revision_number,po.series_public_id,po.buyer_user_id,po.preparer_user_id,po.authorizer_user_id,
                po.approval_status,po.authorized_at,po.supplier_id,po.order_date,po.commitment_date,
                po.currency_code,po.subtotal_amount,po.tax_amount,po.total_amount,{$state} AS state_key,({$latest}) AS is_latest
            FROM purchase_orders po JOIN business_entities e ON e.id=po.id AND e.organization_id=po.organization_id
            WHERE po.organization_id=? AND e.public_id=? AND e.entity_kind='purchase_order' AND e.archived_at IS NULL", [$org, $poPublicId]);
    }

    /**
     * SHA-256 del contenido de la revisión que se firma (sf-po-sign-v1): folio, revisión, proveedor, fechas, moneda, importes y
     * partidas tal como están en MariaDB. Permite comprobar después que la firma corresponde a ese contenido exacto.
     */
    private function poContentHash(int $org, array $po): string
    {
        $items = $this->rows('SELECT line_number,description,unit_label,quantity,unit_price,line_subtotal,line_status FROM purchase_order_items WHERE organization_id=? AND purchase_order_id=? ORDER BY line_number', [$org, $po['id']]);
        $doc = ['v' => self::SIGN_CANON, 'folio' => $po['folio'], 'version' => (int) $po['version_number'], 'revision' => $po['legacy_revision_number'], 'supplier' => (int) $po['supplier_id'],
            'order_date' => $po['order_date'], 'commitment_date' => $po['commitment_date'], 'currency' => $po['currency_code'], 'subtotal' => (string) $po['subtotal_amount'],
            'tax' => $po['tax_amount'] === null ? null : (string) $po['tax_amount'], 'total' => (string) $po['total_amount'],
            'items' => array_map(static fn ($i) => [(int) $i['line_number'], (string) $i['description'], (string) $i['unit_label'], (string) $i['quantity'], (string) $i['unit_price'], (string) $i['line_subtotal'], (string) $i['line_status']], $items)];
        return hash('sha256', self::json($doc), true);
    }

    /** Guarda los bytes una sola vez en el almacenamiento privado de OC y devuelve la fila de `files` (reutiliza la misma imagen). */
    private function signatureFile(int $org, int $actor, array $p): array
    {
        $file = $this->one('SELECT id,public_id,storage_backend,scan_status FROM files WHERE organization_id=? AND sha256=? AND size_bytes=?', [$org, hex2bin($p['sha256']), $p['size']]);
        if ($file && ($file['storage_backend'] !== self::PO_STORAGE || $file['scan_status'] === 'quarantined')) {
            throw new PurchaseOrderConflict('FILE_STORAGE_UNKNOWN', 'Esa misma imagen ya está registrada en otro almacenamiento. Vuelve a dibujar o cargar la firma.', 422, 'image');
        }
        $key = $org . '/' . $p['sha256'];
        $path = $this->root . '/' . $key;
        if (! is_file($path) || filesize($path) !== $p['size'] || ! hash_equals($p['sha256'], (string) hash_file('sha256', $path))) {
            $dir = dirname($path);
            if (! is_dir($dir) && ! mkdir($dir, 0750, true) && ! is_dir($dir)) {
                throw new RuntimeException('PO_STORAGE_UNAVAILABLE');
            }
            $tmp = $dir . '/.' . bin2hex(random_bytes(8)) . '.tmp';
            if (file_put_contents($tmp, $p['image'], LOCK_EX) !== $p['size'] || ! chmod($tmp, 0640) || ! rename($tmp, $path)) {
                @unlink($tmp);
                throw new RuntimeException('PO_STORAGE_UNAVAILABLE');
            }
        }
        if ($file) {
            return ['id' => (int) $file['id'], 'public_id' => (string) $file['public_id']];
        }
        $public = self::uuid();
        $id = $this->insert('files', ['organization_id' => $org, 'public_id' => $public, 'storage_backend' => self::PO_STORAGE, 'storage_key' => $key, 'detected_mime' => 'image/png',
            'size_bytes' => $p['size'], 'sha256' => hex2bin($p['sha256']), 'scan_status' => 'pending', 'retention_class' => 'purchase_order_signature', 'created_by' => $actor, 'created_at' => self::now()]);
        return ['id' => $id, 'public_id' => $public];
    }

    /** La autorización de la OC ya está otorgada (aprobada, autorizada en el sistema anterior, con fecha de autorización o emitida). */
    private static function poAuthorized(array $po): bool
    {
        return in_array($po['approval_status'], ['approved', 'authorized_legacy'], true) || $po['authorized_at'] !== null
            || in_array($po['state_key'], self::AUTHORIZED_STATES, true);
    }

    /**
     * Tarjeta 6 · firma «Compró / Comprador», «Preparó» o «Autorizó»: registra la firma de la persona asignada a ese rol en la OC
     * (captura de un Master Admin a su nombre). Es evidencia: la OC y su estatus no cambian.
     * @param array{id:int,session_id:int,public_id:string} $actor
     */
    public function recordSignature(int $org, array $actor, string $role, string $poPublicId, array $p, string $key): array
    {
        $cfg = self::SIGN_ROLES[$role] ?? throw new PurchaseOrderConflict('SIGNATURE_ROLE_UNKNOWN', 'Firma no reconocida.', 404);
        $actorId = (int) $actor['id'];
        $code = strtoupper($role);
        $payload = ['purchase_order_id' => $poPublicId, $role . '_id' => $p['signer_id'], 'image_sha256' => $p['sha256'], 'consent' => true];
        return $this->atomic('supplyflow.po.org.' . $org, $org, $actorId, 'po.signature.' . $role, $key, $payload, function () use ($org, $actor, $actorId, $role, $cfg, $code, $poPublicId, $p): array {
            $po = $this->poForSignature($org, $poPublicId);
            if (! $po) {
                throw new PurchaseOrderConflict('PO_NOT_FOUND', 'La orden de compra no existe o ya no está disponible.', 404);
            }
            if (! (int) $po['is_latest']) {
                throw new PurchaseOrderConflict('NOT_CURRENT_VERSION', 'La OC ' . $po['folio'] . ' tiene una revisión más reciente: la firma se registra en la revisión vigente.', 409);
            }
            if (in_array($po['state_key'], ['cancelled', 'superseded'], true)) {
                throw new PurchaseOrderConflict('PO_CLOSED', 'La OC está cancelada o sustituida: no admite firmas nuevas.', 409);
            }
            if ($po[$cfg['column']] === null) {
                throw new PurchaseOrderConflict($code . '_REQUIRED', 'La OC ' . $po['folio'] . ' no tiene asignado a ' . $cfg['who'] . ': no hay a nombre de quién registrar la firma «' . $cfg['label'] . '».', 409);
            }
            $signer = $this->user($org, 'id', (string) $po[$cfg['column']]);
            if (! $signer || $signer['public_id'] !== $p['signer_id']) {
                throw new PurchaseOrderConflict($code . '_CHANGED', 'La persona asignada a «' . $cfg['label'] . '» en la OC ' . $po['folio'] . ' cambió desde que se abrió el formato. Actualiza el formato.', 409, $role);
            }
            if ($signer['status_code'] !== 'active' || ! (int) $signer['person_active']) {
                throw new PurchaseOrderConflict($code . '_INACTIVE', $signer['name'] . ' está inactivo(a): no se registra una firma «' . $cfg['label'] . '» a su nombre.', 409, $role);
            }
            if ($role === 'authorizer') {
                if ($po['preparer_user_id'] !== null && (int) $po['preparer_user_id'] === (int) $po['authorizer_user_id']) {
                    throw new PurchaseOrderConflict('SIGNER_NOT_INDEPENDENT', 'En la OC ' . $po['folio'] . ' la misma persona preparó y autoriza: la firma «Autorizó» no se registra (sin autoaprobación).', 409);
                }
                if (! self::poAuthorized($po)) {
                    throw new PurchaseOrderConflict('PO_NOT_AUTHORIZED', 'La OC ' . $po['folio'] . ' aún no está autorizada: la firma «Autorizó» se registra solo como evidencia de una autorización ya otorgada (autorizar la OC sigue bloqueado).', 409);
                }
            }
            if ($prev = $this->one('SELECT s.signed_at FROM signature_evidence s WHERE s.organization_id=? AND s.entity_id=? AND ' . self::roleSql($role) . ' ORDER BY s.signed_at DESC,s.id DESC LIMIT 1', [$org, $po['id']])) {
                throw new PurchaseOrderConflict('SIGNATURE_EXISTS', 'La OC ' . $po['folio'] . ' ya tiene la firma «' . $cfg['label'] . '»' . ($prev['signed_at'] ? ' (' . substr((string) $prev['signed_at'], 0, 10) . ')' : '') . ': se conserva y no se reemplaza.', 409);
            }
            $capturer = $this->user($org, 'id', (string) $actorId);
            $rev = $po['legacy_revision_number'] !== null ? (int) $po['legacy_revision_number'] : ((int) $po['version_number'] - 1);
            $content = $this->poContentHash($org, $po);
            $file = $this->signatureFile($org, $actorId, $p);
            $now = self::now();
            $consent = mb_substr(($capturer['name'] ?? 'Un Master Admin') . ' registra en SupplyFlow la firma manuscrita digitalizada «' . $cfg['label'] . '» de ' . $signer['name']
                . ' en la orden de compra ' . $po['folio'] . ' (Rev. ' . $rev . ') y confirma que corresponde a esa persona y que cuenta con su autorización para registrarla.'
                . ($role === 'authorizer' ? ' Es evidencia de la autorización ya otorgada; no cambia el estatus de la OC.' : ''), 0, 1000);
            $signerSnap = ['public_id' => $signer['public_id'], 'name' => $signer['name'], 'email' => $signer['email'], 'role' => $cfg['label']];
            $captured = ['public_id' => $actor['public_id'], 'name' => $capturer['name'] ?? null, 'email' => $capturer['email'] ?? null];
            $evidence = hash('sha256', self::json(['document' => bin2hex($content), 'signature' => $p['sha256'], 'signer' => $signerSnap, 'captured_by' => $captured, 'signed_at' => $now, 'consent' => $consent]), true);
            $this->insert('signature_evidence', ['organization_id' => $org, 'entity_id' => $po['id'], 'signature_role' => $role,
                'method_label' => 'Firma manuscrita digitalizada (PNG) capturada en SupplyFlow por un Master Admin a nombre de ' . $cfg['who'],
                'signature_file_id' => $file['id'], 'signer_user_id' => $signer['id'], 'captured_by_user_id' => $actorId, 'capture_auth_session_id' => (int) $actor['session_id'],
                'capture_actor_snapshot' => self::json($captured), 'signer_snapshot' => self::json($signerSnap), 'signed_at' => $now,
                'document_sha256' => $content, 'signature_sha256' => hex2bin($p['sha256']), 'evidence_sha256' => $evidence, 'hash_origin' => 'server', 'hashing_scope' => 'purchase_order_version',
                'canonicalization_version' => self::SIGN_CANON, 'signed_payload_schema_version' => 1, 'consent_statement_snapshot' => $consent, 'consent_recorded_at' => $now,
                'integrity_verification_status' => 'verified']);
            $after = ['purchase_order' => $po['folio'], 'revision' => $rev, 'role' => $role, 'signer' => $signerSnap, 'captured_by' => $captured, 'file' => $file['public_id'],
                'signature_sha256' => $p['sha256'], 'document_sha256' => bin2hex($content), 'width' => $p['width'], 'height' => $p['height']];
            $event = self::json($after);
            $this->insert('workflow_events', ['organization_id' => $org, 'entity_id' => $po['id'], 'public_id' => self::uuid(), 'workflow_code' => 'purchase_order',
                'action_code' => 'po.signature.' . $role . '.recorded', 'from_state' => null, 'to_state' => null, 'actor_user_id' => $actorId, 'target_user_id' => $signer['id'],
                'comment_text' => 'Firma «' . $cfg['label'] . '» de ' . $signer['name'] . ' registrada por ' . ($capturer['name'] ?? 'un Master Admin'),
                'payload_schema_version' => 1, 'payload_json' => $event, 'occurred_at' => $now, 'recorded_at' => $now, 'content_sha256' => hash('sha256', $event, true), 'provenance' => 'system']);
            $this->insert('audit_events', ['organization_id' => $org, 'public_id' => self::uuid(), 'subject_entity_id' => $po['id'], 'actor_user_id' => $actorId, 'module_code' => 'purchase_orders',
                'action_code' => 'po.signature.' . $role . '.record', 'result_code' => 'success', 'occurred_at' => $now, 'recorded_at' => $now,
                'changes_json' => self::json(['before' => null, 'after' => $after]), 'source_kind' => 'system']);
            return ['purchase_order_id' => $poPublicId, 'purchase_order_folio' => $po['folio'], 'role' => $role, 'signer' => ['id' => $signer['public_id'], 'name' => $signer['name']],
                'captured_by' => $captured['name'], 'signed_at' => gmdate('Y-m-d\TH:i:s\Z', strtotime($now . ' UTC')), 'signature_sha256' => $p['sha256'],
                'document_sha256' => bin2hex($content), 'replayed' => false];
        });
    }

    /** Firma de un rol registrada en SupplyFlow (imagen privada como data URL) y si la OC conserva el contenido firmado. */
    public function signature(int $org, string $poPublicId, string $role): array
    {
        $cfg = self::SIGN_ROLES[$role] ?? throw new PurchaseOrderConflict('SIGNATURE_ROLE_UNKNOWN', 'Firma no reconocida.', 404);
        $po = $this->poForSignature($org, $poPublicId);
        if (! $po) {
            throw new PurchaseOrderConflict('PO_NOT_FOUND', 'La orden de compra no existe o ya no está disponible.', 404);
        }
        $s = $this->one('SELECT s.signed_at,s.signer_snapshot,s.capture_actor_snapshot,s.signature_sha256,s.document_sha256,f.storage_backend,f.storage_key,f.sha256,f.size_bytes
            FROM signature_evidence s JOIN files f ON f.id=s.signature_file_id AND f.organization_id=s.organization_id
            WHERE s.organization_id=? AND s.entity_id=? AND s.canonicalization_version=? AND ' . self::roleSql($role) . ' ORDER BY s.signed_at DESC,s.id DESC LIMIT 1', [$org, $po['id'], self::SIGN_CANON]);
        if (! $s) {
            throw new PurchaseOrderConflict('SIGNATURE_NOT_FOUND', 'La OC no tiene una firma «' . $cfg['label'] . '» registrada en SupplyFlow.', 404);
        }
        $path = $this->root . '/' . $s['storage_key'];
        $bytes = $s['storage_backend'] === self::PO_STORAGE && ! str_contains((string) $s['storage_key'], '..') && is_file($path) ? file_get_contents($path) : false;
        if (! is_string($bytes) || strlen($bytes) !== (int) $s['size_bytes'] || ! hash_equals((string) $s['sha256'], hash('sha256', $bytes, true)) || ! hash_equals((string) $s['signature_sha256'], hash('sha256', $bytes, true))) {
            throw new PurchaseOrderConflict('SIGNATURE_FILE_UNAVAILABLE', 'La imagen de la firma registrada no está disponible en este equipo o no se pudo verificar.', 409);
        }
        $signer = json_decode((string) $s['signer_snapshot'], true) ?: [];
        $captured = json_decode((string) $s['capture_actor_snapshot'], true) ?: [];
        return ['role' => $role, 'signer' => $signer['name'] ?? null, 'captured_by' => $captured['name'] ?? null, 'signed_at' => $s['signed_at'],
            'content_matches' => hash_equals((string) $s['document_sha256'], $this->poContentHash($org, $po)), 'image' => 'data:image/png;base64,' . base64_encode($bytes)];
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
