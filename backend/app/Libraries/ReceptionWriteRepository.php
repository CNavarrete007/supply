<?php

declare(strict_types=1);

namespace App\Libraries;

use App\Database\SessionContract;
use mysqli;
use mysqli_result;
use RuntimeException;
use Throwable;

/**
 * Recepción y Entrega · escrituras con la cuenta SQL dedicada supplyflow_receptionwrite_local (mínimo privilegio, 8 dic 2026).
 * - createReceipt() · tarjeta 1 «Registro de recepción» POR PARTIDA (decisión del usuario): recepción REC-AÑO-0000 sobre la
 *   revisión vigente de una OC autorizada, no cancelada ni sustituida; por partida, lo recibido, aceptado y rechazado (lo
 *   aceptado de la serie nunca excede lo ordenado; un rechazo deja pendiente su reposición), inspección, documentación,
 *   evidencia, observaciones y fotografías JPG privadas (files + entity_files). Una serie con recepciones históricas por
 *   porcentaje (importadas del sistema anterior) no admite recepciones por partida: duplicaría cantidades.
 * - createDelivery() · tarjeta 2 «Formato de entrega al cliente»: entrega ENT-AÑO-0000 firmada y bloqueada, con las partidas
 *   de requisición del cliente dentro de su saldo disponible (recibido aceptado − ya entregado, misma regla que
 *   ReceptionReadRepository::deliverable()), sus fuentes (OC y recepciones), las firmas manuscritas de quien entrega y de quien
 *   recibe capturadas en sitio (PNG privado + signature_evidence con la huella SHA-256 del contenido sf-delivery-v1) y fotografías.
 * La OC NO se modifica (decisión del usuario: su estatus no cambia; el avance se calcula de las recepciones). Sin UPDATE de
 * registros de negocio ni DELETE: no edita, cancela ni elimina recepciones o entregas, no reemplaza firmas y no toca registros
 * históricos importados. Cada escritura: transacción, Idempotency-Key, bloqueo por organización, evento e historial de auditoría.
 */
final class ReceptionWriteRepository
{
    /** Contrato de permisos (debe coincidir con docker/supply-receptionwrite/provision.py; tests/receptionwrite_contract_check.py). */
    public const GRANTS = [
        'SELECT' => ['business_entities', 'clients', 'deliveries', 'delivery_items', 'files', 'goods_receipt_items', 'goods_receipts', 'idempotency_keys', 'organizations', 'people',
            'purchase_order_items', 'purchase_order_line_sources', 'purchase_order_requisitions', 'purchase_orders', 'requisition_items', 'requisitions', 'users'],
        'INSERT' => ['audit_events', 'business_entities', 'deliveries', 'delivery_items', 'delivery_sources', 'entity_files', 'files', 'goods_receipt_items', 'goods_receipts',
            'idempotency_keys', 'signature_evidence', 'workflow_events'],
        'UPDATE' => ['idempotency_keys'],
    ];
    public const COLUMN_GRANTS = [];
    /** Almacenamiento privado de fotografías y firmas de Recepción y Entrega (volumen de la API, direccionado por SHA-256). */
    public const STORAGE = 'supplyflow_reception_private_v1';
    public const DELIVERY_CANON = 'sf-delivery-v1';
    private const ACCOUNT_REJECTED_ERRNO = [1044, 1045, 1698];
    private const AUTHORIZED_STATES = ['issued', 'sent', 'accepted', 'partially_received', 'received'];
    private const CANCELLED = "LOWER(COALESCE(po.legacy_status,po.operational_status,'')) IN ('cancelada','sustituida','cancelled','superseded')";
    /** Texto de cada confirmación (el mismo que muestra la tarjeta 2 junto a cada firma). */
    public const CONSENT = [
        'deliverer' => 'Confirmo que esta firma electrónica me identifica como persona que entrega y expresa mi conformidad con el contenido del formato.',
        'receiver' => 'Confirmo que esta firma electrónica me identifica como receptor y expresa la recepción/conformidad indicada en este formato.',
    ];
    private mysqli $db;
    private string $root;

    public static function storageRoot(): string
    {
        return (defined('WRITEPATH') ? WRITEPATH : sys_get_temp_dir() . '/') . 'supplyflow_reception/files';
    }

    public function __construct(?mysqli $test = null, ?string $testRoot = null)
    {
        $this->root = $testRoot ?? self::storageRoot();
        if ($test) {
            $this->db = $test;
            return;
        }
        $user = (string) (getenv('RECEPTIONWRITE_DB_USERNAME') ?: '');
        $path = (string) (getenv('RECEPTIONWRITE_DB_PASSWORD_FILE') ?: '');
        if ($user !== 'supplyflow_receptionwrite_local' || $path !== '/run/secrets/receptionwrite_db_password' || ! is_readable($path)) {
            throw new ReceptionWriteUnavailable('RECEPTION_WRITE_NOT_PROVISIONED');
        }
        $password = trim((string) file_get_contents($path));
        if (! preg_match('/^[0-9a-f]{64}$/D', $password)) {
            throw new ReceptionWriteUnavailable('RECEPTION_WRITE_NOT_PROVISIONED');
        }
        mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
        try {
            $this->db = new mysqli((string) (getenv('DB_HOST') ?: 'db'), $user, $password, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'), (int) (getenv('DB_PORT') ?: 3306));
            SessionContract::initialize($this->db, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'));
        } catch (Throwable $error) {
            $errno = $error instanceof \mysqli_sql_exception ? (int) $error->getCode() : 0;
            throw new ReceptionWriteUnavailable(in_array($errno, self::ACCOUNT_REJECTED_ERRNO, true) ? 'RECEPTION_WRITE_ACCOUNT_REJECTED' : 'RECEPTION_WRITE_UNAVAILABLE', 0, $error);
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
                throw new RuntimeException('RECEPTION_QUERY_FAILED');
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

    private static function iso(string $utc): string
    {
        return gmdate('Y-m-d\TH:i:s\Z', (int) strtotime($utc . ' UTC'));
    }

    private static function dec(int $micros): string
    {
        return ReceptionWriteInput::decimal($micros);
    }

    private static function micros(mixed $v): int
    {
        return ReceptionWriteInput::micros($v);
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
            throw new ReceptionConflict('IDEMPOTENCY_CONFLICT', 'Ese envío ya se usó con otros datos. Vuelve a intentarlo para registrarlo como un envío nuevo.');
        }
        if ($row['state_code'] !== 'done') {
            throw new ReceptionConflict('IDEMPOTENCY_PENDING', 'La operación sigue en proceso. Reintenta en unos segundos.');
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

    /**
     * Runs $work inside a transaction holding the organization's reception lock (receipts and deliveries share it: a delivery
     * depends on the received balances). The idempotent replay is answered before any write. Files written to the private
     * storage before a rollback are content-addressed and harmless (no `files` row points to them).
     */
    private function atomic(int $org, int $actor, string $endpoint, string $key, array $payload, callable $work): array
    {
        $lock = 'supplyflow.reception.org.' . $org;
        if ((int) ($this->one('SELECT GET_LOCK(?,10) AS g', [$lock])['g'] ?? 0) !== 1) {
            throw new ReceptionConflict('BUSY', 'La operación está ocupada. Reintenta el mismo guardado.');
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

    /** Today and year in the organization's business time zone (dates cannot be future; folios REC/ENT-AÑO-0000). */
    private function businessToday(int $org): \DateTimeImmutable
    {
        $tz = $this->one('SELECT business_timezone FROM organizations WHERE id=?', [$org])['business_timezone'] ?? null;
        try {
            $zone = new \DateTimeZone(is_string($tz) && $tz !== '' ? $tz : 'America/Mexico_City');
        } catch (Throwable) {
            $zone = new \DateTimeZone('America/Mexico_City');
        }
        return new \DateTimeImmutable('now', $zone);
    }

    private function nextFolio(string $table, int $org, string $prefix): string
    {
        $max = 0;
        foreach ($this->rows('SELECT folio FROM `' . $table . '` WHERE organization_id=? AND folio LIKE ?', [$org, $prefix . '%']) as $r) {
            $tail = substr((string) $r['folio'], strlen($prefix));
            if ($tail !== '' && ctype_digit($tail)) {
                $max = max($max, (int) $tail);
            }
        }
        return $prefix . str_pad((string) ($max + 1), 4, '0', STR_PAD_LEFT);
    }

    /** Active user with name/e-mail (people), or null. */
    private function user(int $org, int $id): ?array
    {
        return $this->one('SELECT u.id,u.public_id,u.login_email AS email,p.display_name AS name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.organization_id=? AND u.id=?', [$org, $id]);
    }

    /** Stores the bytes once in the private reception storage and returns the `files` row (reuses the same content). */
    private function storeFile(int $org, int $actor, string $bytes, string $sha, int $size, string $mime, string $retention, string $field): array
    {
        $file = $this->one('SELECT id,public_id,storage_backend,scan_status FROM files WHERE organization_id=? AND sha256=? AND size_bytes=?', [$org, hex2bin($sha), $size]);
        if ($file && ($file['storage_backend'] !== self::STORAGE || $file['scan_status'] === 'quarantined')) {
            throw new ReceptionConflict('FILE_STORAGE_UNKNOWN', 'Esa misma imagen ya está registrada en otro módulo de SupplyFlow. Vuelve a capturarla.', 422, $field);
        }
        $key = $org . '/' . $sha;
        $path = $this->root . '/' . $key;
        if (! is_file($path) || filesize($path) !== $size || ! hash_equals($sha, (string) hash_file('sha256', $path))) {
            $dir = dirname($path);
            if (! is_dir($dir) && ! mkdir($dir, 0750, true) && ! is_dir($dir)) {
                throw new RuntimeException('RECEPTION_STORAGE_UNAVAILABLE');
            }
            $tmp = $dir . '/.' . bin2hex(random_bytes(8)) . '.tmp';
            if (file_put_contents($tmp, $bytes, LOCK_EX) !== $size || ! chmod($tmp, 0640) || ! rename($tmp, $path)) {
                @unlink($tmp);
                throw new RuntimeException('RECEPTION_STORAGE_UNAVAILABLE');
            }
        }
        if ($file) {
            return ['id' => (int) $file['id'], 'public_id' => (string) $file['public_id']];
        }
        $public = self::uuid();
        $id = $this->insert('files', ['organization_id' => $org, 'public_id' => $public, 'storage_backend' => self::STORAGE, 'storage_key' => $key, 'detected_mime' => $mime,
            'size_bytes' => $size, 'sha256' => hex2bin($sha), 'scan_status' => 'pending', 'retention_class' => $retention, 'created_by' => $actor, 'created_at' => self::now()]);
        return ['id' => $id, 'public_id' => $public];
    }

    /** Photos of a receipt/delivery: private JPG + entity_files (role receiptPhoto / deliveryPhoto). */
    private function attachPhotos(int $org, int $actor, int $entity, array $photos, string $role, string $retention, string $now): array
    {
        $out = [];
        foreach ($photos as $ph) {
            $file = $this->storeFile($org, $actor, $ph['bytes'], $ph['sha256'], $ph['size'], 'image/jpeg', $retention, 'photos');
            $this->insert('entity_files', ['organization_id' => $org, 'entity_id' => $entity, 'file_id' => $file['id'], 'association_key' => $ph['sha256'], 'file_role' => $role,
                'original_filename' => $ph['name'], 'declared_mime' => 'image/jpeg', 'declared_size_bytes' => $ph['size'], 'created_at' => $now]);
            $out[] = ['id' => $file['public_id'], 'name' => $ph['name'], 'sha256' => $ph['sha256'], 'size_bytes' => $ph['size'], 'width' => $ph['width'], 'height' => $ph['height']];
        }
        return $out;
    }

    private function event(int $org, int $entity, int $actor, string $workflow, string $action, string $comment, array $payload, string $now): void
    {
        $event = self::json($payload);
        $this->insert('workflow_events', ['organization_id' => $org, 'entity_id' => $entity, 'public_id' => self::uuid(), 'workflow_code' => $workflow, 'action_code' => $action,
            'from_state' => null, 'to_state' => null, 'actor_user_id' => $actor, 'comment_text' => mb_substr($comment, 0, 2000), 'payload_schema_version' => 1, 'payload_json' => $event,
            'occurred_at' => $now, 'recorded_at' => $now, 'content_sha256' => hash('sha256', $event, true), 'provenance' => 'system']);
    }

    private function audit(int $org, int $entity, int $actor, string $action, array $after, string $now): void
    {
        $this->insert('audit_events', ['organization_id' => $org, 'public_id' => self::uuid(), 'subject_entity_id' => $entity, 'actor_user_id' => $actor, 'module_code' => 'reception',
            'action_code' => $action, 'result_code' => 'success', 'occurred_at' => $now, 'recorded_at' => $now,
            'changes_json' => self::json(['before' => null, 'after' => $after, 'row_version' => 1]), 'source_kind' => 'system']);
    }

    private function entity(int $org, int $actor, string $kind, string $now): array
    {
        $public = self::uuid();
        $id = $this->insert('business_entities', ['organization_id' => $org, 'public_id' => $public, 'entity_kind' => $kind, 'created_at' => $now, 'updated_at' => $now,
            'created_by' => $actor, 'updated_by' => $actor, 'row_version' => 1]);
        return [$id, $public];
    }

    /**
     * Tarjeta 1 · «Registro de recepción» por partida. La OC no cambia.
     * @param array{id:int,session_id:int,public_id:string} $actor
     */
    public function createReceipt(int $org, array $actor, array $p, string $key): array
    {
        $actorId = (int) $actor['id'];
        return $this->atomic($org, $actorId, 'reception.receipt.create', $key, ReceptionWriteInput::fingerprint($p), function () use ($org, $actorId, $p): array {
            $state = PurchaseOrderReadRepository::STATE;
            $latest = PurchaseOrderReadRepository::LATEST;
            $po = $this->one("SELECT po.id,po.folio,po.version_number,po.series_public_id,po.approval_status,po.authorized_at,{$state} AS state_key,({$latest}) AS is_latest
                FROM purchase_orders po JOIN business_entities e ON e.id=po.id AND e.organization_id=po.organization_id
                WHERE po.organization_id=? AND e.public_id=? AND e.entity_kind='purchase_order' AND e.archived_at IS NULL", [$org, $p['purchase_order_id']]);
            if (! $po) {
                throw new ReceptionConflict('PO_NOT_FOUND', 'La orden de compra no existe o ya no está disponible.', 404, 'po');
            }
            if (! (int) $po['is_latest']) {
                throw new ReceptionConflict('NOT_CURRENT_VERSION', 'La OC ' . $po['folio'] . ' tiene una revisión más reciente: la recepción se registra sobre la revisión vigente. Actualiza la pantalla.', 409, 'po');
            }
            if (in_array($po['state_key'], ['cancelled', 'superseded'], true)) {
                throw new ReceptionConflict('PO_CLOSED', 'La OC ' . $po['folio'] . ' está cancelada o sustituida: no admite recepciones.', 409, 'po');
            }
            if (! (in_array($po['approval_status'], ['approved', 'authorized_legacy'], true) || $po['authorized_at'] !== null || in_array($po['state_key'], self::AUTHORIZED_STATES, true))) {
                throw new ReceptionConflict('PO_NOT_AUTHORIZED', 'La OC ' . $po['folio'] . ' aún no está autorizada: no se registran recepciones sobre una OC sin autorizar.', 409, 'po');
            }
            $legacy = $this->one("SELECT COUNT(*) AS n,MAX(gr.legacy_received_percent) AS pct FROM goods_receipts gr JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id
                WHERE gr.organization_id=? AND s2.series_public_id=? AND gr.capture_grain='legacy_header_only'", [$org, $po['series_public_id']]);
            if ((int) ($legacy['n'] ?? 0) > 0) {
                $pct = $legacy['pct'] === null ? null : round((float) $legacy['pct'], 2);
                if ($pct !== null && $pct >= 100) {
                    throw new ReceptionConflict('PO_FULLY_RECEIVED', 'La OC ' . $po['folio'] . ' ya está recibida al 100 %: no admite otra recepción.', 409, 'po');
                }
                throw new ReceptionConflict('LEGACY_HEADER_RECEIPT', 'La OC ' . $po['folio'] . ' tiene recepciones históricas registradas por porcentaje en el sistema anterior'
                    . ($pct !== null ? ' (' . $pct . ' %)' : '') . ': para no duplicar cantidades, las recepciones por partida no se registran sobre esa serie.', 409, 'po');
            }
            $today = $this->businessToday($org);
            if ($p['receipt_date'] > $today->format('Y-m-d')) {
                throw new ReceptionConflict('DATE_FUTURE', 'La fecha de recepción no puede ser futura.', 422, 'date');
            }
            $items = $this->rows("SELECT pi.id,pi.line_number,pi.description,pi.unit_label,pi.quantity,pi.line_status FROM purchase_order_items pi WHERE pi.organization_id=? AND pi.purchase_order_id=? ORDER BY pi.line_number", [$org, $po['id']]);
            $prev = [];
            foreach ($this->rows('SELECT gi.line_number,SUM(gi.received_quantity) AS rec,SUM(gi.rejected_quantity) AS rej FROM goods_receipt_items gi JOIN goods_receipts gr ON gr.id=gi.goods_receipt_id AND gr.organization_id=gi.organization_id
                JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id WHERE gi.organization_id=? AND s2.series_public_id=? GROUP BY gi.line_number', [$org, $po['series_public_id']]) as $r) {
                $prev[(int) $r['line_number']] = self::micros($r['rec']) - self::micros($r['rej']);
            }
            $lines = [];
            $ordered = 0;
            $acceptedBefore = 0;
            foreach ($items as $it) {
                $q = $it['line_status'] === 'active' ? self::micros($it['quantity']) : 0;
                $got = min($q, max(0, $prev[(int) $it['line_number']] ?? 0));
                $lines[(int) $it['line_number']] = $it + ['ordered' => $q, 'accepted_before' => $got, 'outstanding' => $q - $got];
                $ordered += $q;
                $acceptedBefore += $got;
            }
            if ($ordered <= 0 || $acceptedBefore >= $ordered) {
                throw new ReceptionConflict('PO_FULLY_RECEIVED', 'La OC ' . $po['folio'] . ' ya está recibida al 100 %: no admite otra recepción.', 409, 'po');
            }
            $acceptedAfter = $acceptedBefore;
            foreach ($p['lines'] as $l) {
                $line = $lines[$l['line_number']] ?? null;
                if (! $line || $line['ordered'] <= 0) {
                    throw new ReceptionConflict('LINE_UNKNOWN', 'La partida ' . $l['line_number'] . ' no existe o está cancelada en la OC ' . $po['folio'] . '. Actualiza la pantalla.', 409, 'line:' . $l['line_number']);
                }
                if ($l['received'] > $line['outstanding']) {
                    throw new ReceptionConflict('LINE_EXCEEDS_OUTSTANDING', 'Partida ' . $l['line_number'] . ': lo recibido (' . self::dec($l['received']) . ') excede lo pendiente por recibir ('
                        . self::dec($line['outstanding']) . ' ' . $line['unit_label'] . '). Actualiza la pantalla si otra recepción se registró antes.', 409, 'line:' . $l['line_number']);
                }
                $acceptedAfter += $l['accepted'];
            }
            $complete = $acceptedAfter >= $ordered;
            if ($p['type'] === 'total' && ! $complete) {
                throw new ReceptionConflict('TYPE_MISMATCH', 'Una recepción total recibe y acepta todo lo pendiente de cada partida (sin rechazos); si falta material o hubo rechazos, usa Parcial.', 422, 'type');
            }
            if ($p['type'] === 'partial' && $complete) {
                throw new ReceptionConflict('TYPE_MISMATCH', 'Con esta recepción la OC queda recibida al 100 %: usa Total.', 422, 'type');
            }
            $now = self::now();
            $folio = $this->nextFolio('goods_receipts', $org, 'REC-' . $today->format('Y') . '-');
            [$id, $public] = $this->entity($org, $actorId, 'goods_receipt', $now);
            $quality = ReceptionWriteInput::QUALITY[$p['quality']];
            $docs = ReceptionWriteInput::DOCUMENTATION[$p['documentation']];
            $notes = trim(($p['evidence'] !== null ? 'Evidencia / remisión / factura: ' . $p['evidence'] : '') . ($p['evidence'] !== null && $p['notes'] !== null ? "\n" : '') . ($p['notes'] ?? ''));
            $this->insert('goods_receipts', ['id' => $id, 'organization_id' => $org, 'purchase_order_id' => $po['id'], 'folio' => $folio, 'receipt_date' => $p['receipt_date'],
                'capture_grain' => 'line_items', 'status_code' => 'received', 'quality_result' => $quality, 'documentation_result' => $docs, 'notes' => $notes === '' ? null : $notes]);
            $saved = [];
            foreach ($p['lines'] as $l) {
                $line = $lines[$l['line_number']];
                $this->insert('goods_receipt_items', ['organization_id' => $org, 'goods_receipt_id' => $id, 'purchase_order_id' => $po['id'], 'purchase_order_item_id' => $line['id'],
                    'line_number' => $l['line_number'], 'received_quantity' => self::dec($l['received']), 'accepted_quantity' => self::dec($l['accepted']),
                    'rejected_quantity' => self::dec($l['rejected']), 'unit_label' => $line['unit_label'], 'quality_note' => $l['note'], 'provenance' => 'captured']);
                $saved[] = ['line_number' => $l['line_number'], 'description' => $line['description'], 'unit' => $line['unit_label'], 'ordered' => self::dec($line['ordered']),
                    'received' => self::dec($l['received']), 'accepted' => self::dec($l['accepted']), 'rejected' => self::dec($l['rejected']),
                    'outstanding_after' => self::dec($line['outstanding'] - $l['accepted'])];
            }
            $photos = $this->attachPhotos($org, $actorId, $id, $p['photos'], 'receiptPhoto', 'reception_photo', $now);
            $percent = round(100 * $acceptedAfter / $ordered, 2);
            $actorRow = $this->user($org, $actorId);
            $after = ['folio' => $folio, 'purchase_order' => $po['folio'], 'version_number' => (int) $po['version_number'], 'receipt_date' => $p['receipt_date'],
                'type' => ReceptionWriteInput::RECEIPT_TYPES[$p['type']], 'quality' => $quality, 'documentation' => $docs, 'evidence' => $p['evidence'], 'notes' => $p['notes'],
                'lines' => $saved, 'received_percent_after' => $percent, 'photos' => array_map(static fn ($x) => ['name' => $x['name'], 'sha256' => $x['sha256']], $photos),
                'recorded_by' => ['name' => $actorRow['name'] ?? null, 'email' => $actorRow['email'] ?? null]];
            $this->event($org, $id, $actorId, 'goods_receipt', 'reception.receipt.recorded', $folio . ' · ' . $po['folio'] . ' · ' . $after['type'] . ' · ' . $percent . ' % · ' . $quality . ' · ' . count($photos) . ' fotografía(s)', $after, $now);
            $this->audit($org, $id, $actorId, 'reception.receipt.create', $after, $now);
            return ['id' => $public, 'folio' => $folio, 'purchase_order_id' => $p['purchase_order_id'], 'purchase_order_folio' => $po['folio'], 'receipt_date' => $p['receipt_date'],
                'type' => $p['type'], 'quality' => $quality, 'documentation' => $docs, 'received_percent' => $percent, 'complete' => $complete, 'lines' => $saved,
                'photos' => $photos, 'recorded_at' => self::iso($now), 'replayed' => false];
        });
    }

    /**
     * Saldo por entregar de las partidas de las requisiciones indicadas (misma regla que ReceptionReadRepository::deliverable()):
     * recibido = aceptado por partida en recepciones de la serie de cada OC vigente no cancelada (o el % histórico por encabezado),
     * ligado a la partida de requisición por purchase_order_line_sources o por número de partida; entregado = entregas no
     * canceladas. → [item_id => [...item, requested, received, delivered, available (millonésimas), series => [series_public_id => po]]]
     */
    private function balances(int $org, array $reqIds): array
    {
        $in = implode(',', array_fill(0, count($reqIds), '?'));
        $latest = PurchaseOrderReadRepository::LATEST;
        $cancelled = self::CANCELLED;
        $items = $this->rows("SELECT ri.id,ri.public_id,ri.requisition_id,ri.line_number,ri.description,ri.unit_label,ri.quantity FROM requisition_items ri WHERE ri.organization_id=? AND ri.requisition_id IN ({$in}) AND ri.cancelled_at IS NULL ORDER BY ri.requisition_id,ri.line_number,ri.id", [$org, ...$reqIds]);
        $lines = $this->rows(<<<SQL
            SELECT pr.requisition_id,po.id AS po_id,po.folio,po.series_public_id,pi.line_number,pi.quantity,
              (SELECT SUM(gi.received_quantity-COALESCE(gi.rejected_quantity,0)) FROM goods_receipt_items gi JOIN goods_receipts gr ON gr.id=gi.goods_receipt_id AND gr.organization_id=gi.organization_id
                 JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id WHERE gi.organization_id=pi.organization_id AND s2.series_public_id=po.series_public_id AND gi.line_number=pi.line_number) AS accepted,
              (SELECT MAX(gr.legacy_received_percent) FROM goods_receipts gr JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id
                 WHERE gr.organization_id=po.organization_id AND s2.series_public_id=po.series_public_id AND gr.capture_grain='legacy_header_only') AS legacy_pct,
              (SELECT ls.requisition_item_id FROM purchase_order_line_sources ls WHERE ls.organization_id=pi.organization_id AND ls.purchase_order_item_id=pi.id AND ls.requisition_id=pr.requisition_id ORDER BY ls.source_ordinal LIMIT 1) AS src_item
            FROM purchase_order_requisitions pr
            JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id
            JOIN purchase_order_items pi ON pi.purchase_order_id=po.id AND pi.organization_id=po.organization_id
            WHERE pr.organization_id=? AND pr.requisition_id IN ({$in}) AND {$latest} AND NOT {$cancelled}
            ORDER BY po.folio,pi.line_number
            SQL, [$org, ...$reqIds]);
        $delivered = [];
        foreach ($this->rows("SELECT di.requisition_item_id,SUM(di.delivery_quantity) AS q FROM delivery_items di JOIN deliveries d ON d.id=di.delivery_id AND d.organization_id=di.organization_id"
            . " WHERE di.organization_id=? AND di.requisition_id IN ({$in}) AND LOWER(COALESCE(d.legacy_status,d.status_code,'')) NOT IN ('cancelada','cancelled') GROUP BY di.requisition_item_id", [$org, ...$reqIds]) as $d) {
            $delivered[(int) $d['requisition_item_id']] = self::micros($d['q']);
        }
        $byReq = [];
        foreach ($items as $it) {
            $byReq[(int) $it['requisition_id']][] = $it;
        }
        $received = [];
        $series = [];
        foreach ($lines as $l) {
            $rid = (int) $l['requisition_id'];
            $target = $l['src_item'] !== null ? (int) $l['src_item'] : null;
            if ($target === null) {
                foreach ($byReq[$rid] ?? [] as $it) {
                    if ((int) $it['line_number'] === (int) $l['line_number']) {
                        $target = (int) $it['id'];
                        break;
                    }
                }
            }
            if ($target === null) {
                continue;
            }
            $qtyLine = self::micros($l['quantity']);
            $acc = $l['accepted'] !== null ? self::micros($l['accepted']) : 0;
            $legacy = $l['legacy_pct'] !== null ? (int) round($qtyLine * min(100.0, (float) $l['legacy_pct']) / 100) : 0;
            $got = min($qtyLine, max($acc, $legacy));
            $received[$target] = ($received[$target] ?? 0) + $got;
            if ($got > 0) {
                $series[$target][$l['series_public_id']] = ['po_id' => (int) $l['po_id'], 'folio' => $l['folio']];
            }
        }
        $out = [];
        foreach ($items as $it) {
            $iid = (int) $it['id'];
            $rec = $received[$iid] ?? 0;
            $del = $delivered[$iid] ?? 0;
            $out[$it['public_id']] = $it + ['requested' => self::micros($it['quantity']), 'received' => $rec, 'delivered' => $del, 'available' => max(0, $rec - $del), 'series' => $series[$iid] ?? []];
        }
        return $out;
    }

    /** SHA-256 canónico (sf-delivery-v1) del contenido firmado del formato: lo que cubren ambas firmas. */
    private static function deliveryHash(array $doc): string
    {
        return hash('sha256', self::json(['v' => self::DELIVERY_CANON] + $doc), true);
    }

    /**
     * Tarjeta 2 · «Formato de entrega al cliente»: entrega firmada por quien entrega y quien recibe (captura en sitio) y bloqueada.
     * @param array{id:int,session_id:int,public_id:string} $actor
     */
    public function createDelivery(int $org, array $actor, array $p, string $key): array
    {
        $actorId = (int) $actor['id'];
        return $this->atomic($org, $actorId, 'reception.delivery.create', $key, ReceptionWriteInput::fingerprint($p), function () use ($org, $actor, $actorId, $p): array {
            $client = $this->one("SELECT c.id,c.legal_name,ce.public_id FROM clients c JOIN business_entities ce ON ce.id=c.id AND ce.organization_id=c.organization_id
                WHERE c.organization_id=? AND ce.public_id=? AND ce.entity_kind='client' AND ce.archived_at IS NULL", [$org, $p['client_id']]);
            if (! $client) {
                throw new ReceptionConflict('CLIENT_NOT_FOUND', 'El cliente no existe o ya no está disponible.', 404, 'client');
            }
            $reqPublic = array_values(array_unique(array_column($p['lines'], 'requisition_id')));
            $in = implode(',', array_fill(0, count($reqPublic), '?'));
            $reqs = [];
            foreach ($this->rows("SELECT r.id,re.public_id,r.folio FROM requisitions r JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id
                WHERE r.organization_id=? AND r.client_id=? AND re.archived_at IS NULL AND re.public_id IN ({$in})", [$org, $client['id'], ...$reqPublic]) as $r) {
                $reqs[$r['public_id']] = $r;
            }
            if (count($reqs) !== count($reqPublic)) {
                throw new ReceptionConflict('REQUISITION_INVALID', 'Una de las requisiciones no pertenece a ' . $client['legal_name'] . ' o ya no está disponible. Actualiza el formato.', 409, 'requisitions');
            }
            $today = $this->businessToday($org);
            if ($p['delivery_date'] > $today->format('Y-m-d')) {
                throw new ReceptionConflict('DATE_FUTURE', 'La fecha de entrega no puede ser futura.', 422, 'date');
            }
            $bal = $this->balances($org, array_map(static fn ($r) => (int) $r['id'], array_values($reqs)));
            $included = [];
            foreach ($p['lines'] as $l) {
                $it = $bal[$l['item_id']] ?? null;
                $req = $reqs[$l['requisition_id']];
                if (! $it || (int) $it['requisition_id'] !== (int) $req['id']) {
                    throw new ReceptionConflict('ITEM_INVALID', 'Una partida no pertenece a la requisición ' . $req['folio'] . ' o fue cancelada. Actualiza el formato.', 409, 'items');
                }
                if ($l['quantity'] > $it['available']) {
                    throw new ReceptionConflict('BALANCE_EXCEEDED', $req['folio'] . ' partida ' . $it['line_number'] . ': la cantidad (' . self::dec($l['quantity']) . ') excede el saldo disponible por entregar ('
                        . self::dec($it['available']) . ' ' . $it['unit_label'] . '). Actualiza el formato si se registró otra entrega.', 409, 'items');
                }
                $included[$l['item_id']] = $l['quantity'];
            }
            if ($p['type'] === 'complete') {
                foreach ($bal as $pid => $it) {
                    if ($it['available'] > 0 && ($included[$pid] ?? 0) !== $it['available']) {
                        $req = array_values(array_filter($reqs, static fn ($r) => (int) $r['id'] === (int) $it['requisition_id']))[0];
                        throw new ReceptionConflict('COMPLETE_MISMATCH', 'Entrega completa: se entregan todos los saldos disponibles de las requisiciones seleccionadas (' . $req['folio'] . ' partida ' . $it['line_number'] . ').', 422, 'items');
                    }
                }
            }
            $now = self::now();
            $folio = $this->nextFolio('deliveries', $org, 'ENT-' . $today->format('Y') . '-');
            $items = [];
            foreach ($bal as $pid => $it) {
                if (isset($included[$pid])) {
                    $req = array_values(array_filter($reqs, static fn ($r) => (int) $r['id'] === (int) $it['requisition_id']))[0];
                    $items[] = ['pid' => $pid, 'it' => $it, 'req' => $req, 'qty' => $included[$pid]];
                }
            }
            $doc = ['folio' => $folio, 'client' => ['id' => $client['public_id'], 'name' => $client['legal_name']], 'type' => $p['type'], 'date' => $p['delivery_date'],
                'place' => $p['place'], 'acceptance' => $p['acceptance'],
                'items' => array_map(static fn ($x) => ['requisition' => $x['req']['folio'], 'line' => (int) $x['it']['line_number'], 'description' => $x['it']['description'],
                    'unit' => $x['it']['unit_label'], 'quantity' => self::dec($x['qty']), 'balance_after' => self::dec($x['it']['available'] - $x['qty'])], $items),
                'evidence' => $p['evidence'], 'notes' => $p['notes'], 'photos' => array_column($p['photos'], 'sha256'),
                'delivered_by' => $p['delivered_by'], 'received_by' => $p['received_by']];
            $content = self::deliveryHash($doc);
            [$id, $public] = $this->entity($org, $actorId, 'delivery', $now);
            $this->insert('deliveries', ['id' => $id, 'organization_id' => $org, 'client_id' => $client['id'], 'folio' => $folio, 'delivery_date' => $p['delivery_date'],
                'delivery_type' => $p['type'], 'acceptance_status' => $p['acceptance'], 'status_code' => 'signed',
                'client_snapshot' => self::json(['id' => $client['public_id'], 'name' => $client['legal_name']]), 'delivery_place' => $p['place'],
                'delivered_by_snapshot' => self::json($p['delivered_by']), 'received_by_snapshot' => self::json(array_filter($p['received_by'], static fn ($v) => $v !== null)),
                'evidence_text' => $p['evidence'], 'notes' => $p['notes'], 'locked_at' => $now]);
            $n = 0;
            $seriesUsed = [];
            foreach ($items as $x) {
                $n++;
                $this->insert('delivery_items', ['organization_id' => $org, 'delivery_id' => $id, 'requisition_id' => $x['req']['id'], 'requisition_item_id' => $x['it']['id'],
                    'line_number' => $n, 'source_resolution_status' => 'resolved', 'description' => $x['it']['description'], 'unit_label' => $x['it']['unit_label'],
                    'delivery_quantity' => self::dec($x['qty']), 'requested_qty_snapshot' => self::dec($x['it']['requested']), 'received_qty_snapshot' => self::dec($x['it']['received']),
                    'previous_delivered_qty_snapshot' => self::dec($x['it']['delivered']), 'balance_after_snapshot' => self::dec($x['it']['available'] - $x['qty'])]);
                foreach ($x['it']['series'] as $sid => $po) {
                    $seriesUsed[(int) $x['req']['id'] . '|' . $sid] = ['req' => $x['req'], 'series' => $sid, 'po' => $po];
                }
            }
            // Fuentes: OC y recepciones de cada serie que aportó material a las partidas entregadas (aceptación por recepción, semáforo).
            $ordinal = 0;
            $sourceFolios = ['purchase_orders' => [], 'receipts' => []];
            foreach ($seriesUsed as $su) {
                $receipts = $this->rows('SELECT gr.id,gr.folio,gr.purchase_order_id,s2.folio AS po_folio,
                        EXISTS (SELECT 1 FROM purchase_order_requisitions pr WHERE pr.organization_id=gr.organization_id AND pr.purchase_order_id=gr.purchase_order_id AND pr.requisition_id=?) AS linked
                    FROM goods_receipts gr JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id
                    WHERE gr.organization_id=? AND s2.series_public_id=? ORDER BY gr.receipt_date,gr.id', [$su['req']['id'], $org, $su['series']]);
                foreach ($receipts ?: [['id' => null, 'folio' => null, 'purchase_order_id' => $su['po']['po_id'], 'po_folio' => $su['po']['folio'], 'linked' => 1]] as $gr) {
                    $ordinal++;
                    $this->insert('delivery_sources', ['organization_id' => $org, 'delivery_id' => $id, 'source_ordinal' => $ordinal,
                        'requisition_id' => (int) $gr['linked'] ? $su['req']['id'] : null, 'purchase_order_id' => $gr['purchase_order_id'], 'goods_receipt_id' => $gr['id'],
                        'folio_snapshots' => self::json(['requisition' => $su['req']['folio'], 'purchase_order' => $gr['po_folio'], 'receipt' => $gr['folio']])]);
                    $sourceFolios['purchase_orders'][$gr['po_folio']] = true;
                    if ($gr['folio'] !== null) {
                        $sourceFolios['receipts'][$gr['folio']] = true;
                    }
                }
            }
            $capturer = $this->user($org, $actorId);
            $captured = ['public_id' => $actor['public_id'], 'name' => $capturer['name'] ?? null, 'email' => $capturer['email'] ?? null];
            $signatures = [];
            foreach (['deliverer' => ['side' => 'contractor', 'who' => $p['delivered_by'], 'label' => 'Entregó por el contratista'],
                'receiver' => ['side' => 'client', 'who' => $p['received_by'], 'label' => 'Recibió por el cliente']] as $role => $cfg) {
                $sig = $p['signatures'][$role];
                $file = $this->storeFile($org, $actorId, $sig['bytes'], $sig['sha256'], $sig['size'], 'image/png', 'delivery_signature', $role === 'deliverer' ? 'sigDeliverer' : 'sigReceiver');
                $signer = array_filter($cfg['who'], static fn ($v) => $v !== null) + ['side' => $cfg['side'], 'role' => $cfg['label'], 'identity' => 'declared_on_site'];
                $consent = mb_substr(self::CONSENT[$role] . ' Firma capturada en sitio en SupplyFlow por ' . ($capturer['name'] ?? 'un Master Admin') . ' en el formato ' . $folio . '.', 0, 1000);
                $evidence = hash('sha256', self::json(['document' => bin2hex($content), 'signature' => $sig['sha256'], 'signer' => $signer, 'captured_by' => $captured, 'signed_at' => $now, 'consent' => $consent]), true);
                $this->insert('signature_evidence', ['organization_id' => $org, 'entity_id' => $id, 'signature_role' => $role,
                    'method_label' => 'Firma manuscrita digitalizada (PNG) capturada en sitio en SupplyFlow', 'signature_file_id' => $file['id'],
                    'captured_by_user_id' => $actorId, 'capture_auth_session_id' => (int) $actor['session_id'], 'capture_actor_snapshot' => self::json($captured),
                    'signer_snapshot' => self::json($signer), 'signed_at' => $now, 'document_sha256' => $content, 'signature_sha256' => hex2bin($sig['sha256']), 'evidence_sha256' => $evidence,
                    'hash_origin' => 'server', 'hashing_scope' => 'delivery_document', 'canonicalization_version' => self::DELIVERY_CANON, 'signed_payload_schema_version' => 1,
                    'consent_statement_snapshot' => $consent, 'consent_recorded_at' => $now, 'integrity_verification_status' => 'verified']);
                $signatures[$role] = ['name' => $cfg['who']['name'], 'signature_sha256' => $sig['sha256'], 'file' => $file['public_id']];
            }
            $photos = $this->attachPhotos($org, $actorId, $id, $p['photos'], 'deliveryPhoto', 'delivery_photo', $now);
            $after = $doc + ['document_sha256' => bin2hex($content), 'signatures' => $signatures, 'purchase_orders' => array_keys($sourceFolios['purchase_orders']),
                'receipts' => array_keys($sourceFolios['receipts']), 'locked' => true, 'recorded_by' => $captured];
            $this->event($org, $id, $actorId, 'delivery', 'reception.delivery.signed', $folio . ' · ' . $client['legal_name'] . ' · ' . ReceptionWriteInput::DELIVERY_TYPES[$p['type']] . ' · '
                . ReceptionWriteInput::ACCEPTANCE[$p['acceptance']] . ' · ' . count($items) . ' partida(s) · firmado por ' . $p['delivered_by']['name'] . ' y ' . $p['received_by']['name'], $after, $now);
            $this->audit($org, $id, $actorId, 'reception.delivery.create', $after, $now);
            return ['id' => $public, 'folio' => $folio, 'client' => ['id' => $client['public_id'], 'name' => $client['legal_name']], 'delivery_date' => $p['delivery_date'],
                'type' => $p['type'], 'acceptance' => $p['acceptance'], 'status' => 'signed', 'locked' => true,
                'requisitions' => array_values(array_unique(array_map(static fn ($x) => $x['req']['folio'], $items))), 'lines' => $doc['items'],
                'purchase_orders' => array_keys($sourceFolios['purchase_orders']), 'receipts' => array_keys($sourceFolios['receipts']),
                'document_sha256' => bin2hex($content), 'signatures' => ['deliverer' => $signatures['deliverer']['signature_sha256'], 'receiver' => $signatures['receiver']['signature_sha256']],
                'photos' => $photos, 'recorded_at' => self::iso($now), 'replayed' => false];
        });
    }
}

final class ReceptionWriteUnavailable extends RuntimeException
{
}

final class ReceptionConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode, string $message, public readonly int $status = 409, public readonly ?string $field = null)
    {
        parent::__construct($message);
    }
}
