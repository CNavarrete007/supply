<?php

declare(strict_types=1);

namespace App\Libraries;

use App\Database\SessionContract;
use mysqli;
use mysqli_result;
use RuntimeException;
use Throwable;

/**
 * Servicios Operativos · escrituras con la cuenta SQL dedicada supplyflow_servicewrite_local (mínimo privilegio, 2 dic 2026):
 * - createRequisition(): requisición maestra de servicio (sección 2 «+ Nueva solicitud», paso 3): requisitions con
 *   route_code 'service', tipo de servicio y una partida «1 servicio» (igual que las requisiciones de servicio del
 *   original). Aparece en Solicitud / Requisición → Matriz de requisiciones; no es editable en Registro (no es RF1).
 * - createService(): expediente del servicio en service_orders (formulario «Nuevo servicio»), folio SRV-AÑO-00000,
 *   vinculado a su requisición maestra (un expediente por requisición).
 * Cada escritura: transacción, Idempotency-Key, bloqueo por organización, evento de flujo y bitácora (módulo services).
 * Sin DELETE ni UPDATE de registros: no edita ni elimina servicios, no sube archivos y no emite OC.
 */
final class ServiceWriteRepository
{
    /** Contrato de permisos (debe coincidir con docker/supply-servicewrite/provision.py; tests/servicewrite_contract_check.py). */
    public const GRANTS = [
        'SELECT' => ['business_entities', 'clients', 'currencies', 'idempotency_keys', 'purchase_orders', 'requisitions', 'service_orders', 'service_types', 'suppliers'],
        'INSERT' => ['audit_events', 'business_entities', 'idempotency_keys', 'requisition_items', 'requisition_revision_snapshots', 'requisitions', 'service_orders', 'workflow_events'],
        'UPDATE' => ['idempotency_keys'],
    ];
    public const COLUMN_GRANTS = [];
    /** Origen del snapshot de la requisición de servicio (distinto de RF1: Registro de requisición no la edita). */
    public const ORIGIN = 'supplyflow_service_v1';
    private const ACCOUNT_REJECTED_ERRNO = [1044, 1045, 1698];
    private mysqli $db;

    public function __construct(?mysqli $test = null)
    {
        if ($test) {
            $this->db = $test;
            return;
        }
        $user = (string) (getenv('SERVICEWRITE_DB_USERNAME') ?: '');
        $path = (string) (getenv('SERVICEWRITE_DB_PASSWORD_FILE') ?: '');
        if ($user !== 'supplyflow_servicewrite_local' || $path !== '/run/secrets/servicewrite_db_password' || ! is_readable($path)) {
            throw new ServiceWriteUnavailable('SERVICE_WRITE_NOT_PROVISIONED');
        }
        $password = trim((string) file_get_contents($path));
        if (! preg_match('/^[0-9a-f]{64}$/D', $password)) {
            throw new ServiceWriteUnavailable('SERVICE_WRITE_NOT_PROVISIONED');
        }
        mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
        try {
            $this->db = new mysqli((string) (getenv('DB_HOST') ?: 'db'), $user, $password, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'), (int) (getenv('DB_PORT') ?: 3306));
            SessionContract::initialize($this->db, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'));
        } catch (Throwable $error) {
            $errno = $error instanceof \mysqli_sql_exception ? (int) $error->getCode() : 0;
            throw new ServiceWriteUnavailable(in_array($errno, self::ACCOUNT_REJECTED_ERRNO, true) ? 'SERVICE_WRITE_ACCOUNT_REJECTED' : 'SERVICE_WRITE_UNAVAILABLE', 0, $error);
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
                throw new RuntimeException('SERVICE_QUERY_FAILED');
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
            throw new ServiceConflict('IDEMPOTENCY_CONFLICT', 'Ese envío ya se usó con otros datos. Vuelve a intentarlo para registrarlo como un envío nuevo.');
        }
        if ($row['state_code'] !== 'done') {
            throw new ServiceConflict('IDEMPOTENCY_PENDING', 'La operación sigue en proceso. Reintenta en unos segundos.');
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
            throw new ServiceConflict('BUSY', 'La operación está ocupada. Reintenta el mismo guardado.');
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

    private function client(int $org, string $public): array
    {
        $c = $this->one('SELECT c.id,c.code,c.legal_name,c.status_code FROM clients c JOIN business_entities e ON e.id=c.id AND e.organization_id=c.organization_id
            WHERE c.organization_id=? AND e.public_id=? AND e.archived_at IS NULL', [$org, $public]);
        if (! $c || $c['status_code'] !== 'active') {
            throw new ServiceConflict('CLIENT_UNAVAILABLE', 'Selecciona un cliente activo del catálogo.', 422, 'client_id');
        }
        return $c;
    }

    /** Tipo del catálogo service_types (por código) o uno de los 9 del original como tipo de origen (legacy). */
    private function serviceType(int $org, ?string $code, string $label): array
    {
        if ($code !== null) {
            $t = $this->one('SELECT id,name FROM service_types WHERE organization_id=? AND code=?', [$org, $code]);
            if (! $t) {
                throw new ServiceConflict('SERVICE_TYPE_UNKNOWN', 'El tipo de servicio ya no está en el catálogo. Vuelve a abrir «+ Nueva solicitud».', 422, 'service');
            }
            return ['id' => (int) $t['id'], 'name' => (string) $t['name'], 'legacy' => null];
        }
        foreach (ServiceWriteInput::ORIGINAL_TYPES as $original) {
            if (ServiceWriteInput::fold($original) === ServiceWriteInput::fold($label)) {
                return ['id' => null, 'name' => $original, 'legacy' => $original];
            }
        }
        throw new ServiceConflict('SERVICE_TYPE_UNKNOWN', 'Selecciona uno de los servicios del catálogo.', 422, 'service');
    }

    /** Valor de una lista del diseño o uno ya registrado en service_orders (catálogos abiertos del original). */
    private function listed(int $org, string $column, string $value, array $design, string $field, string $message): string
    {
        foreach ($design as $d) {
            if (ServiceWriteInput::fold($d) === ServiceWriteInput::fold($value)) {
                return $d;
            }
        }
        $hit = $this->one("SELECT {$column} AS v FROM service_orders WHERE organization_id=? AND {$column}=? LIMIT 1", [$org, $value]);
        if (! $hit) {
            throw new ServiceConflict('VALUE_NOT_ALLOWED', $message, 422, $field);
        }
        return (string) $hit['v'];
    }

    /** Sección 2 «+ Nueva solicitud»: requisición maestra de servicio. */
    public function createRequisition(int $org, int $actor, array $p, string $key): array
    {
        // Same lock as Registro de requisición: both assign requisition folios.
        return $this->atomic('supplyflow.rf1.org.' . $org, $org, $actor, 'service.requisition.create', $key, $p, function () use ($org, $actor, $p): array {
            $client = $this->client($org, $p['client_id']);
            $type = $this->serviceType($org, $p['service_type_code'], $p['service_type']);
            if ($this->one('SELECT id FROM requisitions WHERE organization_id=? AND BINARY UPPER(folio)=BINARY UPPER(?) LIMIT 1', [$org, $p['folio']])) {
                throw new ServiceConflict('DUPLICATE_FOLIO', 'El folio ' . $p['folio'] . ' ya existe en Solicitud / Requisición. Captura otro o usa ⚙ Generar.', 409, 'folio');
            }
            $now = self::now();
            $public = self::uuid();
            $scope = $p['description'] ?? $type['name'];
            $id = $this->insert('business_entities', ['organization_id' => $org, 'public_id' => $public, 'entity_kind' => 'requisition', 'created_at' => $now, 'updated_at' => $now,
                'created_by' => $actor, 'updated_by' => $actor, 'row_version' => 1]);
            $clientSnap = ['code' => $client['code'], 'legal_name' => $client['legal_name']];
            $this->insert('requisitions', ['id' => $id, 'organization_id' => $org, 'client_id' => $client['id'], 'folio' => $p['folio'], 'internal_reference' => $p['internal_reference'],
                'request_date' => $p['request_date'], 'need_date' => $p['need_date'], 'priority_code' => 'normal', 'route_code' => 'service',
                'service_type_id' => $type['id'], 'legacy_service_type' => $type['legacy'], 'client_snapshot' => self::json($clientSnap),
                'project_reference_snapshot' => $p['project'], 'contract_reference_snapshot' => $p['contract'], 'requester_name' => $p['requester_name'], 'requester_email' => $p['requester_email'],
                'delivery_place' => $p['delivery_place'], 'currency_code' => 'MXN', 'description' => $scope, 'current_revision_number' => 0]);
            $line = self::uuid();
            $this->insert('requisition_items', ['organization_id' => $org, 'requisition_id' => $id, 'public_id' => $line, 'line_number' => 1, 'display_order' => 1, 'description' => $scope,
                'quantity' => '1', 'unit_label' => 'servicio', 'category_id' => null, 'category_label_snapshot' => $type['name'], 'line_status' => 'active']);
            $data = $p + ['route' => 'service', 'service_type_name' => $type['name'], 'client' => $clientSnap,
                'items' => [['id' => $line, 'line' => 1, 'description' => $scope, 'quantity' => '1', 'unit' => 'servicio', 'category' => $type['name']]]];
            $snapshot = self::json(['origin' => self::ORIGIN, 'version' => 1, 'data' => $data]);
            $this->insert('requisition_revision_snapshots', ['organization_id' => $org, 'requisition_id' => $id, 'revision_number' => 0, 'snapshot_schema_version' => 2, 'snapshot_json' => $snapshot,
                'snapshot_sha256' => hash('sha256', $snapshot, true), 'reason_text' => 'Requisición de servicio creada', 'recorded_at' => $now, 'provenance' => 'system']);
            $this->insert('audit_events', ['organization_id' => $org, 'public_id' => self::uuid(), 'subject_entity_id' => $id, 'actor_user_id' => $actor, 'module_code' => 'services',
                'action_code' => 'service.requisition.create', 'result_code' => 'success', 'occurred_at' => $now, 'recorded_at' => $now,
                'changes_json' => self::json(['before' => null, 'after' => $data, 'row_version' => 1]), 'source_kind' => 'system']);
            return ['id' => $public, 'folio' => $p['folio'], 'internal_reference' => $p['internal_reference'], 'service_type' => $type['name'], 'route' => 'service',
                'line_count' => 1, 'version' => 1, 'replayed' => false];
        });
    }

    /** Formulario «Nuevo servicio»: expediente en service_orders. */
    public function createService(int $org, int $actor, array $p, string $key): array
    {
        return $this->atomic('supplyflow.services.org.' . $org, $org, $actor, 'service.create', $key, $p, function () use ($org, $actor, $p): array {
            $req = $this->one("SELECT r.id,r.folio,r.route_code,r.internal_reference FROM requisitions r JOIN business_entities e ON e.id=r.id AND e.organization_id=r.organization_id
                WHERE r.organization_id=? AND e.public_id=? AND e.entity_kind='requisition' AND e.archived_at IS NULL", [$org, $p['requisition_id']]);
            if (! $req) {
                throw new ServiceConflict('REQUISITION_NOT_FOUND', 'La requisición maestra del servicio no existe. Créala en «+ Nueva solicitud».', 404, 'requisition');
            }
            if ($req['route_code'] !== 'service') {
                throw new ServiceConflict('NOT_SERVICE_REQUISITION', 'La requisición ' . $req['folio'] . ' no es de la ruta Servicio.', 409, 'requisition');
            }
            if ($dup = $this->one('SELECT folio FROM service_orders WHERE organization_id=? AND requisition_id=? LIMIT 1', [$org, $req['id']])) {
                throw new ServiceConflict('SERVICE_EXISTS', 'La requisición ' . $req['folio'] . ' ya tiene su expediente ' . $dup['folio'] . ': consúltalo en la Matriz de servicios.', 409, 'requisition');
            }
            $client = $this->client($org, $p['client_id']);
            $type = $this->serviceType($org, $p['service_type_code'], $p['service_type']);
            $status = $this->listed($org, 'legacy_status', $p['status'], ServiceWriteInput::STATUSES, 'status', 'Selecciona un estatus de la lista.');
            $auth = $p['authorization'];
            $authType = $auth['type'] === null ? null : $this->listed($org, 'authorization_type', $auth['type'], ServiceWriteInput::AUTH_TYPES, 'auth_type', 'Selecciona un tipo de autorización de la lista.');
            $authStatus = $this->listed($org, 'authorization_status', $auth['status'], ServiceWriteInput::AUTH_STATUSES, 'auth_status', 'Selecciona un estatus de autorización de la lista.');
            if (! $this->one('SELECT code FROM currencies WHERE code=? AND active=1', [$auth['currency']])) {
                throw new ServiceConflict('CURRENCY_UNAVAILABLE', 'La moneda no está activa en el catálogo.', 422, 'auth_currency');
            }
            $supplier = null;
            $po = null;
            if ($p['supplier_id'] !== null) {
                $supplier = $this->one('SELECT s.id,s.code,s.legal_name FROM suppliers s JOIN business_entities e ON e.id=s.id AND e.organization_id=s.organization_id
                    WHERE s.organization_id=? AND e.public_id=? AND e.archived_at IS NULL', [$org, $p['supplier_id']]);
                if (! $supplier) {
                    throw new ServiceConflict('SUPPLIER_UNAVAILABLE', 'El proveedor seleccionado ya no está disponible.', 422, 'supplier_id');
                }
            }
            if ($p['purchase_order_id'] !== null) {
                // Same rule as the «Contratación de proveedor» list: current version, not cancelled or superseded, of that supplier.
                $po = $this->one("SELECT po.id,po.folio,po.total_amount AS total,po.currency_code AS currency,COALESCE(NULLIF(TRIM(po.legacy_status),''),po.operational_status) AS status
                    FROM purchase_orders po JOIN business_entities pe ON pe.id=po.id AND pe.organization_id=po.organization_id
                    WHERE po.organization_id=? AND pe.public_id=? AND pe.archived_at IS NULL AND po.supplier_id=?
                      AND NOT EXISTS (SELECT 1 FROM purchase_orders nx WHERE nx.organization_id=po.organization_id AND nx.series_public_id=po.series_public_id AND nx.version_number>po.version_number)
                      AND LOWER(COALESCE(po.legacy_status,po.operational_status,'')) NOT IN ('cancelada','sustituida','cancelled','superseded')", [$org, $p['purchase_order_id'], $supplier['id']]);
                if (! $po) {
                    throw new ServiceConflict('PURCHASE_ORDER_UNAVAILABLE', 'La OC seleccionada no corresponde al proveedor o ya no está vigente.', 422, 'po_id');
                }
            }
            $year = substr($p['request_date'], 0, 4);
            $max = 0;
            foreach ($this->rows("SELECT folio FROM service_orders WHERE organization_id=? AND folio LIKE ?", [$org, 'SRV-' . $year . '-%']) as $r) {
                $tail = substr((string) $r['folio'], 9);
                if ($tail !== '' && ctype_digit($tail)) {
                    $max = max($max, (int) $tail);
                }
            }
            $folio = 'SRV-' . $year . '-' . str_pad((string) ($max + 1), 5, '0', STR_PAD_LEFT);
            $now = self::now();
            $public = self::uuid();
            $id = $this->insert('business_entities', ['organization_id' => $org, 'public_id' => $public, 'entity_kind' => 'service_order', 'created_at' => $now, 'updated_at' => $now,
                'created_by' => $actor, 'updated_by' => $actor, 'row_version' => 1]);
            $description = $p['description'] ?? $type['name'];
            $row = ['id' => $id, 'organization_id' => $org, 'requisition_id' => $req['id'], 'client_id' => $client['id'], 'service_type_id' => $type['id'], 'legacy_service_type' => $type['name'],
                'supplier_id' => $supplier['id'] ?? null, 'supplier_purchase_order_id' => $po['id'] ?? null, 'folio' => $folio, 'internal_reference' => $req['internal_reference'],
                'client_snapshot' => self::json(['code' => $client['code'], 'legal_name' => $client['legal_name']]),
                'supplier_snapshot' => $supplier ? self::json(['code' => $supplier['code'], 'legal_name' => $supplier['legal_name']]) : null,
                'project_reference_snapshot' => $p['project'], 'contract_reference_snapshot' => $p['contract'],
                'authorization_type' => $authType, 'authorization_status' => $authStatus, 'authorization_reference' => $auth['reference'], 'authorization_date' => $auth['date'],
                'authorization_amount' => $auth['amount'], 'authorization_currency' => $auth['currency'], 'authorization_valid_until' => $auth['valid_until'],
                'requires_supplier' => $p['requires_supplier'] ? 1 : 0,
                'supplier_po_snapshot' => $po ? self::json(['folio' => $po['folio'], 'total' => $po['total'], 'currency' => $po['currency'], 'status' => $po['status']]) : null,
                'request_date' => $p['request_date'], 'required_date' => $p['required_date'], 'responsible_user_id' => null, 'responsible_snapshot' => $p['responsible'],
                'status_code' => ServiceWriteInput::slug($status), 'legacy_status' => $status, 'quantity' => $p['quantity'], 'unit_label' => $p['unit'],
                'cost_amount' => $p['cost'], 'price_amount' => $p['price'], 'commercial_currency' => null, 'commercial_currency_resolution' => 'unresolved',
                'description' => $description, 'notes' => $p['notes'], 'detail_schema_code' => $p['detail_schema_code'], 'detail_schema_version' => 1, 'details_json' => self::json((object) $p['details'])];
            $this->insert('service_orders', $row);
            $after = ['folio' => $folio, 'requisition' => $req['folio'], 'service_type' => $type['name'], 'status' => $status] + $p;
            $payload = self::json($after);
            $this->insert('workflow_events', ['organization_id' => $org, 'entity_id' => $id, 'public_id' => self::uuid(), 'workflow_code' => 'service', 'action_code' => 'service.created',
                'to_state' => $row['status_code'], 'actor_user_id' => $actor, 'comment_text' => 'Expediente de servicio registrado', 'payload_schema_version' => 1, 'payload_json' => $payload,
                'occurred_at' => $now, 'recorded_at' => $now, 'content_sha256' => hash('sha256', $payload, true), 'provenance' => 'system']);
            $this->insert('audit_events', ['organization_id' => $org, 'public_id' => self::uuid(), 'subject_entity_id' => $id, 'actor_user_id' => $actor, 'module_code' => 'services',
                'action_code' => 'service.create', 'result_code' => 'success', 'occurred_at' => $now, 'recorded_at' => $now,
                'changes_json' => self::json(['before' => null, 'after' => $after, 'row_version' => 1]), 'source_kind' => 'system']);
            return ['id' => $public, 'folio' => $folio, 'requisition' => $req['folio'], 'service_type' => $type['name'], 'status' => $status, 'status_code' => $row['status_code'],
                'supplier' => $supplier['legal_name'] ?? null, 'purchase_order' => $po['folio'] ?? null, 'version' => 1, 'replayed' => false];
        });
    }
}

final class ServiceWriteUnavailable extends RuntimeException
{
}

final class ServiceConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode, string $message, public readonly int $status = 409, public readonly ?string $field = null)
    {
        parent::__construct($message);
    }
}
