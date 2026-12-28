<?php

declare(strict_types=1);

namespace App\Libraries;

use App\Database\SessionContract;
use mysqli;
use mysqli_result;
use RuntimeException;
use Throwable;

/**
 * Factura · escrituras con la cuenta SQL dedicada supplyflow_invoicewrite_local (mínimo privilegio, 8 dic 2026).
 * - create() · tarjeta 1 «Registro de factura»: en UNA transacción inserta la entidad (business_entities, kind invoice), la factura
 *   (invoices, folio FAC-AÑO-0000, revisión de documento 1, calculation_version sf-inv-v1), las OC vigentes de la requisición
 *   (invoice_purchase_orders; la primera es la principal) y su archivo privado (files + entity_files, rol invoiceDocument), con
 *   historial, bitácora e Idempotency-Key. La requisición debe estar recibida al 100 % y aceptada (lo valida el controlador).
 * - update() · edición de una factura REGISTRADA EN SUPPLYFLOW (las importadas son de consulta) con concurrencia optimista
 *   (business_entities.row_version). Un archivo nuevo crea la revisión de documento N+1; la anterior sigue ligada (entity_files).
 *   Con acuses del cliente, los datos del documento (número, UUID, emisión, moneda, importes y archivo) no cambian.
 * - cancel() · estatus Cancelada con motivo (historial y bitácora); una factura pagada no se cancela.
 * - delete() · eliminación LÓGICA: business_entities.archived_at (no se borra ninguna fila; el número de factura queda libre para
 *   registrarse de nuevo). No se elimina una factura pagada ni una con acuses del cliente.
 * Nunca modifica OC, requisiciones, recepciones, entregas, acuses ni archivos ya guardados, y nunca usa DELETE.
 */
final class InvoiceWriteRepository
{
    /** Contrato de permisos (debe coincidir con docker/supply-invoicewrite/provision.py; tests/invoicewrite_contract_check.py). */
    public const GRANTS = [
        'SELECT' => ['business_entities', 'clients', 'entity_files', 'files', 'idempotency_keys', 'invoice_acknowledgments', 'invoice_purchase_orders', 'invoices',
            'organizations', 'people', 'purchase_order_requisitions', 'purchase_orders', 'requisitions', 'users'],
        'INSERT' => ['audit_events', 'business_entities', 'entity_files', 'files', 'idempotency_keys', 'invoice_purchase_orders', 'invoices', 'workflow_events'],
        'UPDATE' => ['idempotency_keys'],
    ];
    public const COLUMN_GRANTS = [
        'business_entities' => ['archived_at', 'row_version', 'updated_at', 'updated_by'],
        'invoices' => ['currency_code', 'document_file_id', 'document_revision_number', 'due_date', 'fiscal_uuid', 'invoice_number', 'issue_date', 'issuer_snapshot',
            'normalized_invoice_number', 'notes', 'payment_terms', 'receiver_snapshot', 'status_code', 'subtotal_amount', 'tax_amount', 'total_amount'],
    ];
    /** Almacenamiento privado de los archivos de factura (volumen de la API, direccionado por SHA-256). */
    public const STORAGE = 'supplyflow_invoice_private_v1';
    /** Marca de las facturas registradas en SupplyFlow (las únicas que se editan, cancelan o eliminan). */
    public const ORIGIN = 'sf-inv-v1';
    private const ACCOUNT_REJECTED_ERRNO = [1044, 1045, 1698];
    private const PO_CANCELLED = "LOWER(COALESCE(po.legacy_status,po.operational_status,'')) IN ('cancelada','sustituida','cancelled','superseded')";
    private mysqli $db;
    private ?array $uuidCap = null;
    private string $root;

    public static function storageRoot(): string
    {
        return (defined('WRITEPATH') ? WRITEPATH : sys_get_temp_dir() . '/') . 'supplyflow_invoices/files';
    }

    /** true cuando la carpeta privada existe (o se puede crear) y admite escritura. */
    public static function storageWritable(?string $root = null): bool
    {
        $root ??= self::storageRoot();
        return (is_dir($root) || @mkdir($root, 0750, true) || is_dir($root)) && is_writable($root);
    }

    public function __construct(?mysqli $test = null, ?string $testRoot = null)
    {
        $this->root = $testRoot ?? self::storageRoot();
        if ($test) {
            $this->db = $test;
            return;
        }
        $user = (string) (getenv('INVOICEWRITE_DB_USERNAME') ?: '');
        $path = (string) (getenv('INVOICEWRITE_DB_PASSWORD_FILE') ?: '');
        if ($user !== 'supplyflow_invoicewrite_local' || $path !== '/run/secrets/invoicewrite_db_password' || ! is_readable($path)) {
            throw new InvoiceWriteUnavailable('INVOICE_WRITE_NOT_PROVISIONED');
        }
        $password = trim((string) file_get_contents($path));
        if (! preg_match('/^[0-9a-f]{64}$/D', $password)) {
            throw new InvoiceWriteUnavailable('INVOICE_WRITE_NOT_PROVISIONED');
        }
        mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
        try {
            $this->db = new mysqli((string) (getenv('DB_HOST') ?: 'db'), $user, $password, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'), (int) (getenv('DB_PORT') ?: 3306));
            SessionContract::initialize($this->db, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'));
        } catch (Throwable $error) {
            $errno = $error instanceof \mysqli_sql_exception ? (int) $error->getCode() : 0;
            throw new InvoiceWriteUnavailable(in_array($errno, self::ACCOUNT_REJECTED_ERRNO, true) ? 'INVOICE_WRITE_ACCOUNT_REJECTED' : 'INVOICE_WRITE_UNAVAILABLE', 0, $error);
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
                throw new RuntimeException('INVOICE_QUERY_FAILED');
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

    private static function dec(int $cents): string
    {
        return InvoiceWriteInput::decimal($cents);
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

    /**
     * Capacidad real de invoices.fiscal_uuid, leída de la base: antes de la migración FU1 es VARCHAR(64) ASCII; con FU1, MEDIUMTEXT
     * utf8mb4 (16 MB, más que lo que admite una petición). La aplicación no impone un límite propio: solo evita enviar a la base lo que
     * la columna no puede guardar, con un mensaje claro en lugar de un error interno.
     * @return array{fu1:bool,ascii:bool,max_chars:?int,max_bytes:int}
     */
    public function uuidCapacity(): array
    {
        if ($this->uuidCap !== null) {
            return $this->uuidCap;
        }
        $r = $this->one("SELECT DATA_TYPE AS t, CHARACTER_MAXIMUM_LENGTH AS c, CHARACTER_OCTET_LENGTH AS b, CHARACTER_SET_NAME AS cs FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='invoices' AND COLUMN_NAME='fiscal_uuid'");
        if (! $r) {
            throw new RuntimeException('INVOICE_UUID_COLUMN_UNKNOWN');
        }
        $type = strtolower((string) $r['t']);
        $ascii = strtolower((string) $r['cs']) !== 'utf8mb4';
        $text = str_ends_with($type, 'text');
        return $this->uuidCap = ['fu1' => $type === 'mediumtext' && ! $ascii, 'ascii' => $ascii, 'max_chars' => $text ? null : (int) $r['c'], 'max_bytes' => (int) $r['b']];
    }

    /** Lo capturado cabe en la columna tal como está (antes de FU1: 64 caracteres ASCII). */
    private function assertUuidFits(?string $u): void
    {
        if ($u === null) {
            return;
        }
        $cap = $this->uuidCapacity();
        // Mensajes sin detalles técnicos (21 dic 2026, pedido del usuario): sin la migración FU1 ni la columna; el administrador sabe ampliarlo.
        $admin = ' Contacta al administrador para ampliarlo.';
        if ($cap['ascii'] && preg_match_all('/[^\x20-\x7E]/u', $u, $m) > 0) {
            throw new InvoiceConflict('UUID_COLUMN_LIMIT', 'El «UUID / Folio fiscal» tiene caracteres que el sistema aún no admite; revisa: «'
                . implode('», «', array_slice(array_values(array_unique($m[0])), 0, 6)) . '».' . $admin, 422, 'uuid');
        }
        $chars = mb_strlen($u, 'UTF-8');
        if (($cap['max_chars'] !== null && $chars > $cap['max_chars']) || strlen($u) > $cap['max_bytes']) {
            throw new InvoiceConflict('UUID_COLUMN_LIMIT', 'El «UUID / Folio fiscal» es más largo de lo que admite el sistema (máximo ' . ($cap['max_chars'] ?? $cap['max_bytes'])
                . ' caracteres; tiene ' . $chars . ').' . $admin, 422, 'uuid');
        }
    }

    /** Historial y bitácora: un «UUID / Folio fiscal» de más de 64 KB se registra con su tamaño, huella SHA-256 y sus primeros 256
     *  caracteres (el valor completo queda en invoices), para que ningún registro exceda el paquete máximo de MariaDB. */
    private static function trace(array $snap): array
    {
        $u = $snap['fiscal_uuid'] ?? null;
        if (is_string($u) && strlen($u) > 65535) {
            $snap['fiscal_uuid'] = ['bytes' => strlen($u), 'sha256' => hash('sha256', $u), 'prefix' => mb_substr($u, 0, 256, 'UTF-8')];
        }
        return $snap;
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
            throw new InvoiceConflict('IDEMPOTENCY_CONFLICT', 'Ese envío ya se usó con otros datos. Vuelve a intentarlo para registrarlo como un envío nuevo.');
        }
        if ($row['state_code'] !== 'done') {
            throw new InvoiceConflict('IDEMPOTENCY_PENDING', 'La operación sigue en proceso. Reintenta en unos segundos.');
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
     * Runs $work inside a transaction holding the organization's invoice lock. The idempotent replay is answered before any
     * write. Files written to the private storage before a rollback are content-addressed and harmless (no `files` row).
     */
    private function atomic(int $org, int $actor, string $endpoint, string $key, array $payload, int $status, callable $work): array
    {
        $lock = 'supplyflow.invoice.org.' . $org;
        if ((int) ($this->one('SELECT GET_LOCK(?,10) AS g', [$lock])['g'] ?? 0) !== 1) {
            throw new InvoiceConflict('BUSY', 'La operación está ocupada. Reintenta el mismo guardado.');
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
            $this->finish($org, $actor, $endpoint, $key, $status, $out);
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

    /** Today in the organization's business time zone (issue date cannot be future; folio FAC-AÑO-0000). */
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

    private function nextFolio(int $org, string $prefix): string
    {
        $max = 0;
        foreach ($this->rows('SELECT folio FROM invoices WHERE organization_id=? AND folio LIKE ?', [$org, $prefix . '%']) as $r) {
            $tail = substr((string) $r['folio'], strlen($prefix));
            if ($tail !== '' && ctype_digit($tail)) {
                $max = max($max, (int) $tail);
            }
        }
        return $prefix . str_pad((string) ($max + 1), 4, '0', STR_PAD_LEFT);
    }

    private function user(int $org, int $id): ?array
    {
        return $this->one('SELECT u.id,u.public_id,u.login_email AS email,p.display_name AS name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.organization_id=? AND u.id=?', [$org, $id]);
    }

    /** Número (normalizado) único en la organización y, si «UUID / Folio fiscal» es un UUID del CFDI, ese UUID también; el texto libre
     *  no se compara (8 dic 2026). $self excluye la factura que se edita. */
    private function assertUnique(int $org, array $p, ?int $self): void
    {
        $dup = $this->one('SELECT i.id,i.folio,i.status_code,i.legacy_status FROM invoices i WHERE i.organization_id=? AND i.normalized_invoice_number=?' . ($self ? ' AND i.id<>?' : ''),
            $self ? [$org, $p['normalized'], $self] : [$org, $p['normalized']]);
        if ($dup) {
            $cancelled = in_array(strtolower((string) ($dup['legacy_status'] ?? $dup['status_code'])), ['cancelada', 'cancelled'], true);
            throw new InvoiceConflict('DUPLICATE_NUMBER', 'El número de factura ' . $p['invoice_number'] . ' ya está registrado en ' . $dup['folio'] . ($cancelled ? ' (cancelada)' : '') . '.', 409, 'number');
        }
        $key = InvoiceWriteInput::uuidKey($p['fiscal_uuid']);
        if ($key !== null) {
            $u = $this->one('SELECT i.folio FROM invoices i JOIN business_entities e ON e.id=i.id AND e.organization_id=i.organization_id WHERE i.organization_id=? AND UPPER(i.fiscal_uuid)=? AND e.archived_at IS NULL' . ($self ? ' AND i.id<>?' : ''),
                $self ? [$org, $key, $self] : [$org, $key]);
            if ($u) {
                throw new InvoiceConflict('DUPLICATE_UUID', 'El UUID ' . $key . ' ya está registrado en la factura ' . $u['folio'] . '.', 409, 'uuid');
            }
        }
    }

    /** «UUID / Folio fiscal» vacío y XML del CFDI con timbre → se guarda el UUID del timbre (ya no es un error UUID_FROM_XML). */
    private static function withXmlUuid(array $p): array
    {
        if ($p['fiscal_uuid'] === null && ($p['file']['xml_uuid'] ?? null) !== null) {
            $p['fiscal_uuid'] = $p['file']['xml_uuid'];
        }
        return $p;
    }

    /** XML del CFDI: si lo capturado es un UUID, debe ser el de su timbre; el texto libre se guarda tal cual. */
    private static function assertXmlUuid(array $p, ?array $file): void
    {
        $xml = $file['xml_uuid'] ?? null;
        $key = InvoiceWriteInput::uuidKey($p['fiscal_uuid']);
        if ($xml === null || $key === null) {
            return;
        }
        if ($key !== $xml) {
            throw new InvoiceConflict('UUID_XML_MISMATCH', 'El UUID capturado no coincide con el del timbre del XML (' . $xml . ').', 422, 'uuid');
        }
    }

    private function assertDates(int $org, array $p): void
    {
        if ($p['issue_date'] > $this->businessToday($org)->format('Y-m-d')) {
            throw new InvoiceConflict('DATE_FUTURE', 'La fecha de emisión no puede ser futura.', 422, 'issue');
        }
    }

    /** Guarda los bytes una vez en el almacenamiento privado y devuelve la fila de `files` (reutiliza el mismo contenido). */
    private function storeFile(int $org, int $actor, array $f, ?int $self): array
    {
        $file = $this->one('SELECT id,public_id,storage_backend,scan_status FROM files WHERE organization_id=? AND sha256=? AND size_bytes=?', [$org, hex2bin($f['sha256']), $f['size']]);
        if ($file && ($file['storage_backend'] !== self::STORAGE || $file['scan_status'] === 'quarantined')) {
            throw new InvoiceConflict('FILE_STORAGE_UNKNOWN', 'Ese mismo archivo ya está registrado en otro módulo de SupplyFlow. Adjunta el archivo original de la factura.', 422, 'file');
        }
        if ($file) {
            $used = $this->one('SELECT i.folio FROM entity_files ef JOIN invoices i ON i.id=ef.entity_id AND i.organization_id=ef.organization_id JOIN business_entities e ON e.id=i.id AND e.organization_id=i.organization_id
                WHERE ef.organization_id=? AND ef.file_id=? AND e.archived_at IS NULL' . ($self ? ' AND i.id<>?' : '') . ' LIMIT 1', $self ? [$org, $file['id'], $self] : [$org, $file['id']]);
            if ($used) {
                throw new InvoiceConflict('FILE_ALREADY_USED', 'Ese archivo ya está registrado en la factura ' . $used['folio'] . '.', 409, 'file');
            }
        }
        $key = $org . '/' . $f['sha256'];
        $path = $this->root . '/' . $key;
        if (! is_file($path) || filesize($path) !== $f['size'] || ! hash_equals($f['sha256'], (string) hash_file('sha256', $path))) {
            $dir = dirname($path);
            if (! is_dir($dir) && ! @mkdir($dir, 0750, true) && ! is_dir($dir)) {
                throw new RuntimeException('INVOICE_STORAGE_UNAVAILABLE');
            }
            $tmp = $dir . '/.' . bin2hex(random_bytes(8)) . '.tmp';
            if (@file_put_contents($tmp, $f['bytes'], LOCK_EX) !== $f['size'] || ! @chmod($tmp, 0640) || ! @rename($tmp, $path)) {
                @unlink($tmp);
                throw new RuntimeException('INVOICE_STORAGE_UNAVAILABLE');
            }
        }
        if ($file) {
            return ['id' => (int) $file['id'], 'public_id' => (string) $file['public_id']];
        }
        $public = self::uuid();
        $id = $this->insert('files', ['organization_id' => $org, 'public_id' => $public, 'storage_backend' => self::STORAGE, 'storage_key' => $key, 'detected_mime' => $f['mime'],
            'size_bytes' => $f['size'], 'sha256' => hex2bin($f['sha256']), 'scan_status' => 'pending', 'retention_class' => 'invoice_document', 'created_by' => $actor, 'created_at' => self::now()]);
        return ['id' => $id, 'public_id' => $public];
    }

    private function attach(int $org, int $entity, array $file, array $f, int $revision, string $now): void
    {
        $this->insert('entity_files', ['organization_id' => $org, 'entity_id' => $entity, 'file_id' => $file['id'], 'association_key' => 'document:r' . $revision,
            'file_role' => 'invoiceDocument', 'original_filename' => $f['name'], 'declared_mime' => $f['mime'], 'declared_size_bytes' => $f['size'], 'created_at' => $now]);
    }

    private function event(int $org, int $entity, int $actor, string $action, ?string $from, ?string $to, string $comment, array $payload, string $now): void
    {
        $event = self::json($payload);
        $this->insert('workflow_events', ['organization_id' => $org, 'entity_id' => $entity, 'public_id' => self::uuid(), 'workflow_code' => 'invoice', 'action_code' => $action,
            'from_state' => $from, 'to_state' => $to, 'actor_user_id' => $actor, 'comment_text' => mb_substr($comment, 0, 2000), 'payload_schema_version' => 1, 'payload_json' => $event,
            'occurred_at' => $now, 'recorded_at' => $now, 'content_sha256' => hash('sha256', $event, true), 'provenance' => 'system']);
    }

    private function audit(int $org, int $entity, int $actor, string $action, ?array $before, ?array $after, int $version, string $now): void
    {
        $this->insert('audit_events', ['organization_id' => $org, 'public_id' => self::uuid(), 'subject_entity_id' => $entity, 'actor_user_id' => $actor, 'module_code' => 'invoices',
            'action_code' => $action, 'result_code' => 'success', 'occurred_at' => $now, 'recorded_at' => $now,
            'changes_json' => self::json(['before' => $before, 'after' => $after, 'row_version' => $version]), 'source_kind' => 'system']);
    }

    /** Fields of the invoice as they are stored (for audit and change detection). */
    private static function snapshot(array $p): array
    {
        return ['invoice_number' => $p['invoice_number'], 'fiscal_uuid' => $p['fiscal_uuid'], 'issue_date' => $p['issue_date'], 'due_date' => $p['due_date'], 'currency' => $p['currency'],
            'status' => $p['status'], 'issuer' => $p['issuer'], 'receiver' => $p['receiver'], 'subtotal' => self::dec($p['subtotal']), 'taxes' => self::dec($p['taxes']),
            'total' => self::dec($p['total']), 'payment_terms' => $p['payment_terms'], 'notes' => $p['notes']];
    }

    /**
     * Tarjeta 1 · «Registro de factura».
     * @param array{id:int,session_id:int,public_id:string} $actor
     * @param array{scope:string,accepted_deliveries:list<string>,complete_orders:list<string>,pending:list<string>}|null $reception
     *        estado de recepción al facturar (ReceptionReadRepository::receptionScope); «partial» queda marcado en el historial.
     */
    public function create(int $org, array $actor, array $p, string $key, ?array $reception = null): array
    {
        $actorId = (int) $actor['id'];
        return $this->atomic($org, $actorId, 'invoice.create', $key, InvoiceWriteInput::fingerprint($p), 201, function () use ($org, $actorId, $p, $reception): array {
            $p = self::withXmlUuid($p);
            $this->assertUuidFits($p['fiscal_uuid']);
            $req = $this->one("SELECT r.id,r.folio,r.client_id,c.legal_name AS client_name FROM requisitions r JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id
                JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id WHERE r.organization_id=? AND re.public_id=? AND re.entity_kind='requisition' AND re.archived_at IS NULL", [$org, $p['requisition_id']]);
            if (! $req) {
                throw new InvoiceConflict('REQUISITION_NOT_FOUND', 'La requisición no existe o ya no está disponible.', 404, 'requisition');
            }
            $this->assertDates($org, $p);
            self::assertXmlUuid($p, $p['file']);
            $this->assertUnique($org, $p, null);
            $latest = PurchaseOrderReadRepository::LATEST;
            $pos = $this->rows("SELECT po.id,po.folio FROM purchase_order_requisitions pr JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id
                WHERE pr.organization_id=? AND pr.requisition_id=? AND {$latest} AND NOT " . self::PO_CANCELLED . ' ORDER BY po.folio,po.id', [$org, $req['id']]);
            if (! $pos) {
                throw new InvoiceConflict('REQUISITION_WITHOUT_PO', 'La requisición ' . $req['folio'] . ' no tiene órdenes de compra vigentes: no puede facturarse.', 409, 'requisition');
            }
            $now = self::now();
            $folio = $this->nextFolio($org, 'FAC-' . $this->businessToday($org)->format('Y') . '-');
            $public = self::uuid();
            $id = $this->insert('business_entities', ['organization_id' => $org, 'public_id' => $public, 'entity_kind' => 'invoice', 'created_at' => $now, 'updated_at' => $now,
                'created_by' => $actorId, 'updated_by' => $actorId, 'row_version' => 1]);
            $file = $this->storeFile($org, $actorId, $p['file'], null);
            $this->insert('invoices', ['id' => $id, 'organization_id' => $org, 'requisition_id' => $req['id'], 'client_id' => $req['client_id'], 'primary_purchase_order_id' => $pos[0]['id'],
                'folio' => $folio, 'invoice_number' => $p['invoice_number'], 'normalized_invoice_number' => $p['normalized'], 'fiscal_uuid' => $p['fiscal_uuid'],
                'issue_date' => $p['issue_date'], 'due_date' => $p['due_date'], 'issuer_snapshot' => $p['issuer'], 'receiver_snapshot' => $p['receiver'],
                'subtotal_amount' => self::dec($p['subtotal']), 'tax_amount' => self::dec($p['taxes']), 'total_amount' => self::dec($p['total']), 'currency_code' => $p['currency'],
                'status_code' => $p['status'], 'payment_terms' => $p['payment_terms'], 'notes' => $p['notes'], 'document_file_id' => $file['id'], 'document_revision_number' => 1,
                'calculation_version' => self::ORIGIN, 'reconciliation_status' => 'pending']);
            foreach ($pos as $i => $po) {
                $this->insert('invoice_purchase_orders', ['organization_id' => $org, 'invoice_id' => $id, 'purchase_order_id' => $po['id'], 'is_primary' => $i === 0,
                    'source_ordinal' => $i + 1, 'po_folio_snapshot' => $po['folio']]);
            }
            $this->attach($org, $id, $file, $p['file'], 1, $now);
            $actorRow = $this->user($org, $actorId);
            $fileOut = ['id' => $file['public_id'], 'name' => $p['file']['name'], 'mime' => $p['file']['mime'], 'size_bytes' => $p['file']['size'], 'sha256' => $p['file']['sha256']];
            $after = ['folio' => $folio, 'requisition' => $req['folio'], 'client' => $req['client_name'], 'purchase_orders' => array_column($pos, 'folio')] + self::trace(self::snapshot($p))
                + ['document_revision_number' => 1, 'file' => ['name' => $fileOut['name'], 'mime' => $fileOut['mime'], 'sha256' => $fileOut['sha256']],
                    'recorded_by' => ['name' => $actorRow['name'] ?? null, 'email' => $actorRow['email'] ?? null]];
            $partial = ($reception['scope'] ?? null) === 'partial';
            if ($reception) {
                $after['reception'] = $reception;
            }
            $this->event($org, $id, $actorId, 'invoice.recorded', null, $p['status'], $folio . ' · ' . $p['invoice_number'] . ' · ' . $req['folio'] . ' · ' . self::dec($p['total']) . ' ' . $p['currency']
                . ' · ' . InvoiceWriteInput::STATUSES[$p['status']] . ($partial ? ' · Recepción parcial: ' . implode('; ', $reception['pending'])
                . ($reception['accepted_deliveries'] ? ' (entrega aceptada: ' . implode(', ', $reception['accepted_deliveries']) . ')' : '') : ''), $after, $now);
            $this->audit($org, $id, $actorId, 'invoice.create', null, $after, 1, $now);
            return ['id' => $public, 'folio' => $folio, 'invoice_number' => $p['invoice_number'], 'requisition' => $req['folio'], 'client_name' => $req['client_name'],
                'purchase_orders' => array_column($pos, 'folio'), 'total' => self::dec($p['total']), 'currency' => $p['currency'], 'status' => $p['status'], 'version' => 1,
                'document_revision_number' => 1, 'file' => $fileOut, 'subtotal_derived' => ! $p['subtotal_given'], 'recorded_at' => self::iso($now),
                'reception_scope' => $reception['scope'] ?? null, 'reception_pending' => $partial ? $reception['pending'] : [], 'replayed' => false];
        });
    }

    /** Factura de la organización (no eliminada) con su origen, acuses y archivo vigente; lanza 404/409 según corresponda. */
    private function current(int $org, string $id, string $verb): array
    {
        $inv = $this->one("SELECT i.*,e.row_version,e.imported_at,e.legacy_id,e.archived_at,f.sha256 AS file_sha,
                (SELECT COUNT(*) FROM invoice_acknowledgments ia WHERE ia.organization_id=i.organization_id AND ia.invoice_id=i.id) AS acks
            FROM invoices i JOIN business_entities e ON e.id=i.id AND e.organization_id=i.organization_id LEFT JOIN files f ON f.id=i.document_file_id AND f.organization_id=i.organization_id
            WHERE i.organization_id=? AND e.public_id=? AND e.entity_kind='invoice'", [$org, $id]);
        if (! $inv || $inv['archived_at'] !== null) {
            throw new InvoiceConflict('NOT_FOUND', 'La factura no existe o ya fue eliminada.', 404);
        }
        if ($inv['calculation_version'] !== self::ORIGIN || $inv['imported_at'] !== null || $inv['legacy_id'] !== null) {
            throw new InvoiceConflict('IMPORTED_READ_ONLY', 'La factura ' . $inv['folio'] . ' no se registró en SupplyFlow (histórica o importada): es de consulta y no se ' . $verb . '.', 409);
        }
        $inv['state'] = strtolower((string) ($inv['legacy_status'] ?? $inv['status_code']));
        $inv['acks'] = (int) $inv['acks'];
        return $inv;
    }

    private static function assertVersion(array $inv, int $version): void
    {
        if ((int) $inv['row_version'] !== $version) {
            throw new InvoiceConflict('STALE_VERSION', 'La factura ' . $inv['folio'] . ' cambió desde que la abriste (otra persona la modificó). Actualiza la pantalla y vuelve a intentarlo.', 412);
        }
    }

    /** Sube la versión de la entidad (concurrencia optimista); 412 si otra transacción la cambió. */
    private function bump(int $org, array $inv, int $actorId, string $now, bool $archive = false): int
    {
        $n = $this->exec('UPDATE business_entities SET row_version=row_version+1,updated_at=?,updated_by=?' . ($archive ? ',archived_at=?' : '') . ' WHERE id=? AND organization_id=? AND row_version=? AND archived_at IS NULL',
            $archive ? [$now, $actorId, $now, $inv['id'], $org, $inv['row_version']] : [$now, $actorId, $inv['id'], $org, $inv['row_version']]);
        if ($n !== 1) {
            throw new InvoiceConflict('STALE_VERSION', 'La factura ' . $inv['folio'] . ' cambió mientras se guardaba. Actualiza la pantalla y vuelve a intentarlo.', 412);
        }
        return (int) $inv['row_version'] + 1;
    }

    /**
     * Edición de una factura registrada en SupplyFlow (If-Match = row_version).
     * @param array{id:int,session_id:int,public_id:string} $actor
     */
    public function update(int $org, array $actor, string $id, int $version, array $p, string $key): array
    {
        $actorId = (int) $actor['id'];
        return $this->atomic($org, $actorId, 'invoice.update', $key, ['id' => $id, 'version' => $version] + InvoiceWriteInput::fingerprint($p), 200,
            function () use ($org, $actorId, $id, $version, $p): array {
                $inv = $this->current($org, $id, 'edita');
                self::assertVersion($inv, $version);
                if (in_array($inv['state'], ['cancelada', 'cancelled'], true)) {
                    throw new InvoiceConflict('INVOICE_CANCELLED', 'La factura ' . $inv['folio'] . ' está cancelada: ya no se edita.', 409);
                }
                $before = ['invoice_number' => $inv['invoice_number'], 'fiscal_uuid' => $inv['fiscal_uuid'], 'issue_date' => $inv['issue_date'], 'due_date' => $inv['due_date'],
                    'currency' => $inv['currency_code'], 'status' => $inv['status_code'], 'issuer' => $inv['issuer_snapshot'], 'receiver' => $inv['receiver_snapshot'],
                    'subtotal' => self::dec(InvoiceWriteInput::fromDecimal($inv['subtotal_amount'])), 'taxes' => self::dec(InvoiceWriteInput::fromDecimal($inv['tax_amount'])),
                    'total' => self::dec(InvoiceWriteInput::fromDecimal($inv['total_amount'])), 'payment_terms' => $inv['payment_terms'], 'notes' => $inv['notes']];
                $p = self::withXmlUuid($p);
                $after = self::snapshot($p);
                $changed = array_keys(array_filter($after, static fn ($v, $k) => (string) ($v ?? '') !== (string) ($before[$k] ?? ''), ARRAY_FILTER_USE_BOTH));
                $newFile = $p['file'] !== null && ! hash_equals(bin2hex((string) $inv['file_sha']), $p['file']['sha256']);
                if ($newFile) {
                    $changed[] = 'file';
                }
                if (! $changed) {
                    throw new InvoiceConflict('NO_CHANGES', 'No hay cambios que guardar.', 422);
                }
                if ($inv['acks'] > 0) {
                    $locked = array_values(array_intersect($changed, ['invoice_number', 'fiscal_uuid', 'issue_date', 'currency', 'subtotal', 'taxes', 'total', 'file']));
                    if ($locked) {
                        $ui = ['invoice_number' => 'number', 'fiscal_uuid' => 'uuid', 'issue_date' => 'issue', 'currency' => 'currency', 'subtotal' => 'subtotal', 'taxes' => 'taxes', 'total' => 'total', 'file' => 'file'];
                        throw new InvoiceConflict('ACKNOWLEDGED_LOCKED', 'La factura ' . $inv['folio'] . ' tiene ' . $inv['acks'] . ' acuse(s) del cliente: su número, UUID, emisión, moneda, importes y archivo ya no cambian (solo estatus, vencimiento, emisor/receptor, condiciones y observaciones).', 409, $ui[$locked[0]]);
                    }
                }
                if (in_array('fiscal_uuid', $changed, true)) {
                    $this->assertUuidFits($p['fiscal_uuid']);
                }
                $this->assertDates($org, $p);
                self::assertXmlUuid($p, $p['file']);
                $this->assertUnique($org, $p, (int) $inv['id']);
                $now = self::now();
                $newVersion = $this->bump($org, $inv, $actorId, $now);
                $revision = (int) $inv['document_revision_number'];
                $fileOut = null;
                $set = ['invoice_number' => $p['invoice_number'], 'normalized_invoice_number' => $p['normalized'], 'fiscal_uuid' => $p['fiscal_uuid'], 'issue_date' => $p['issue_date'],
                    'due_date' => $p['due_date'], 'currency_code' => $p['currency'], 'status_code' => $p['status'], 'issuer_snapshot' => $p['issuer'], 'receiver_snapshot' => $p['receiver'],
                    'subtotal_amount' => self::dec($p['subtotal']), 'tax_amount' => self::dec($p['taxes']), 'total_amount' => self::dec($p['total']), 'payment_terms' => $p['payment_terms'], 'notes' => $p['notes']];
                if ($newFile) {
                    $revision++;
                    $file = $this->storeFile($org, $actorId, $p['file'], (int) $inv['id']);
                    $this->attach($org, (int) $inv['id'], $file, $p['file'], $revision, $now);
                    $set += ['document_file_id' => $file['id'], 'document_revision_number' => $revision];
                    $fileOut = ['id' => $file['public_id'], 'name' => $p['file']['name'], 'mime' => $p['file']['mime'], 'size_bytes' => $p['file']['size'], 'sha256' => $p['file']['sha256']];
                    $after['file'] = ['revision' => $revision, 'name' => $fileOut['name'], 'mime' => $fileOut['mime'], 'sha256' => $fileOut['sha256']];
                }
                $this->exec('UPDATE invoices SET `' . implode('`=?,`', array_keys($set)) . '`=? WHERE id=? AND organization_id=?', [...array_values($set), $inv['id'], $org]);
                $diffBefore = self::trace(array_intersect_key($before, array_flip($changed)));
                $diffAfter = self::trace(array_intersect_key($after, array_flip([...$changed])));
                $this->event($org, (int) $inv['id'], $actorId, 'invoice.updated', $inv['status_code'], $p['status'], $inv['folio'] . ' · ' . implode(', ', $changed), ['changed' => $changed, 'before' => $diffBefore, 'after' => $diffAfter], $now);
                $this->audit($org, (int) $inv['id'], $actorId, 'invoice.update', $diffBefore, $diffAfter, $newVersion, $now);
                return ['id' => $id, 'folio' => $inv['folio'], 'invoice_number' => $p['invoice_number'], 'status' => $p['status'], 'version' => $newVersion, 'changed' => $changed,
                    'document_revision_number' => $revision, 'file' => $fileOut, 'subtotal_derived' => ! $p['subtotal_given'], 'recorded_at' => self::iso($now), 'replayed' => false];
            });
    }

    /**
     * Cancelación con motivo (If-Match = row_version). Una factura pagada no se cancela.
     * @param array{id:int,session_id:int,public_id:string} $actor
     */
    public function cancel(int $org, array $actor, string $id, int $version, array $p, string $key): array
    {
        $actorId = (int) $actor['id'];
        return $this->atomic($org, $actorId, 'invoice.cancel', $key, ['id' => $id, 'version' => $version] + $p, 200, function () use ($org, $actorId, $id, $version, $p): array {
            $inv = $this->current($org, $id, 'cancela');
            self::assertVersion($inv, $version);
            if (in_array($inv['state'], ['cancelada', 'cancelled'], true)) {
                throw new InvoiceConflict('ALREADY_CANCELLED', 'La factura ' . $inv['folio'] . ' ya está cancelada.', 409);
            }
            if (in_array($inv['state'], ['pagada', 'paid'], true)) {
                throw new InvoiceConflict('INVOICE_PAID', 'La factura ' . $inv['folio'] . ' está pagada: se conserva para la conciliación y no se cancela. Si el pago se marcó por error, cambia primero su estatus con EDITAR.', 409);
            }
            $now = self::now();
            $newVersion = $this->bump($org, $inv, $actorId, $now);
            $this->exec("UPDATE invoices SET status_code='cancelled' WHERE id=? AND organization_id=?", [$inv['id'], $org]);
            $payload = ['folio' => $inv['folio'], 'invoice_number' => $inv['invoice_number'], 'reason' => $p['reason'], 'acknowledgments' => $inv['acks']];
            $this->event($org, (int) $inv['id'], $actorId, 'invoice.cancelled', $inv['status_code'], 'cancelled', $inv['folio'] . ' · cancelada · ' . $p['reason'], $payload, $now);
            $this->audit($org, (int) $inv['id'], $actorId, 'invoice.cancel', ['status' => $inv['status_code']], ['status' => 'cancelled', 'reason' => $p['reason']], $newVersion, $now);
            return ['id' => $id, 'folio' => $inv['folio'], 'invoice_number' => $inv['invoice_number'], 'status' => 'cancelled', 'version' => $newVersion, 'recorded_at' => self::iso($now), 'replayed' => false];
        });
    }

    /**
     * Eliminación LÓGICA (If-Match = row_version): archived_at; el número queda libre. No aplica a pagadas ni con acuses.
     * @param array{id:int,session_id:int,public_id:string} $actor
     */
    public function delete(int $org, array $actor, string $id, int $version, array $p, string $key): array
    {
        $actorId = (int) $actor['id'];
        return $this->atomic($org, $actorId, 'invoice.delete', $key, ['id' => $id, 'version' => $version] + $p, 200, function () use ($org, $actorId, $id, $version, $p): array {
            $inv = $this->current($org, $id, 'elimina');
            self::assertVersion($inv, $version);
            if (InvoiceWriteInput::normalizedNumber($p['confirm_number']) !== $inv['normalized_invoice_number'] || strcasecmp(trim($p['confirm_number']), trim((string) $inv['invoice_number'])) !== 0) {
                throw new InvoiceConflict('CONFIRMATION_MISMATCH', 'Escribe exactamente el número de factura (' . $inv['invoice_number'] . ') para confirmar.', 422, 'confirm');
            }
            if (in_array($inv['state'], ['pagada', 'paid'], true)) {
                throw new InvoiceConflict('INVOICE_PAID', 'La factura ' . $inv['folio'] . ' está pagada: se conserva para la conciliación y la auditoría. No se elimina.', 409);
            }
            if ($inv['acks'] > 0) {
                throw new InvoiceConflict('ACKNOWLEDGED', 'La factura ' . $inv['folio'] . ' tiene ' . $inv['acks'] . ' acuse(s) de recibo del cliente: se conserva como evidencia. Para anularla, cancélala.', 409);
            }
            $now = self::now();
            $newVersion = $this->bump($org, $inv, $actorId, $now, true);
            // El número eliminado deja de ocupar la llave única (solo letras y dígitos: el prefijo «~» nunca coincide con un número real).
            $this->exec('UPDATE invoices SET normalized_invoice_number=? WHERE id=? AND organization_id=?', ['~' . $inv['folio'] . '~' . $inv['normalized_invoice_number'], $inv['id'], $org]);
            $payload = ['folio' => $inv['folio'], 'invoice_number' => $inv['invoice_number'], 'status' => $inv['status_code'], 'total' => $inv['total_amount'], 'currency' => $inv['currency_code'], 'reason' => $p['reason']];
            $this->event($org, (int) $inv['id'], $actorId, 'invoice.deleted', $inv['status_code'], 'deleted', $inv['folio'] . ' · eliminada · ' . $p['reason'], $payload, $now);
            $this->audit($org, (int) $inv['id'], $actorId, 'invoice.delete', ['archived' => false, 'invoice_number' => $inv['invoice_number']], ['archived' => true, 'reason' => $p['reason']], $newVersion, $now);
            return ['id' => $id, 'folio' => $inv['folio'], 'invoice_number' => $inv['invoice_number'], 'deleted' => true, 'version' => $newVersion, 'recorded_at' => self::iso($now), 'replayed' => false];
        });
    }
}

final class InvoiceWriteUnavailable extends RuntimeException
{
}

final class InvoiceConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode, string $message, public readonly int $status = 409, public readonly ?string $field = null)
    {
        parent::__construct($message);
    }
}
