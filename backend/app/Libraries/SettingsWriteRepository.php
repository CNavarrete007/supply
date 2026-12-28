<?php

declare(strict_types=1);

namespace App\Libraries;

use App\Database\SessionContract;
use mysqli;
use mysqli_result;
use RuntimeException;
use stdClass;
use Throwable;

/**
 * Configuración · guardado en MariaDB con la cuenta SQL dedicada supplyflow_settingswrite_local (mínimo privilegio; autorizado
 * por el usuario el 14 dic 2026: «ayudame a autorizar en mi pc guardar los datos en MariaDB»):
 * - Pestañas 1 a 5 (identidad e idiomas, parámetros, aprobaciones, condiciones de cotización y correos): cada una actualiza SOLO
 *   las claves del sistema original que muestra dentro de su grupo de organization_settings; las demás claves del grupo (p. ej.
 *   los datos de contacto de legacy_organization) se conservan tal cual. Si el grupo no existe, se crea.
 * - Logotipo (pestaña 1): imagen privada en el almacenamiento de catálogos (files, dirigida por SHA-256) y su referencia en
 *   legacy_organization.contractorLogo; quitarlo solo borra la referencia (el archivo se conserva).
 * - Aprobaciones (pestaña 3): además de legacy_quote_policy, una versión NUEVA de approval_policy_versions (customer_quote) cuando
 *   la regla cambia; las versiones anteriores no se modifican (la más reciente es la que aplica Cotizaciones).
 * Cada guardado: GET_LOCK por organización, transacción, If-Match (huella de la pestaña), Idempotency-Key y bitácora. Sin DELETE.
 * No guarda contadores ni folios (document_sequences), no importa respaldos, no reinicia nada y no envía correos.
 */
final class SettingsWriteRepository
{
    /** Contrato de permisos (debe coincidir con docker/supply-settingswrite/provision.py; tests/settingswrite_contract_check.py). */
    public const GRANTS = [
        'SELECT' => ['approval_policy_versions', 'currencies', 'files', 'idempotency_keys', 'organization_settings'],
        'INSERT' => ['approval_policy_versions', 'audit_events', 'files', 'idempotency_keys', 'organization_settings'],
        'UPDATE' => ['idempotency_keys'],
    ];
    public const COLUMN_GRANTS = [
        'organization_settings' => ['settings_json', 'updated_at', 'updated_by'],
    ];
    public const POLICY_SCOPE = 'customer_quote';
    /** Archivos de logotipo que la lectura (SettingsReadRepository::logo) sabe servir: catálogos o importados del original. */
    private const LOGO_STORAGES = [CatalogWriteBase::STORAGE, 'supplyflow_local_private_v1'];
    private const ACCOUNT_REJECTED_ERRNO = [1044, 1045, 1698];
    private mysqli $db;
    private string $root;

    public function __construct(?mysqli $test = null, ?string $testRoot = null)
    {
        $this->root = $testRoot ?? WRITEPATH . 'supplyflow_catalog/files';
        if ($test) {
            $this->db = $test;
            return;
        }
        $user = (string) (getenv('SETTINGSWRITE_DB_USERNAME') ?: '');
        $path = (string) (getenv('SETTINGSWRITE_DB_PASSWORD_FILE') ?: '');
        if ($user !== 'supplyflow_settingswrite_local' || $path !== '/run/secrets/settingswrite_db_password' || ! is_readable($path)) {
            throw new SettingsWriteUnavailable('SETTINGS_WRITE_NOT_PROVISIONED');
        }
        $password = trim((string) file_get_contents($path));
        if (! preg_match('/^[0-9a-f]{64}$/D', $password)) {
            throw new SettingsWriteUnavailable('SETTINGS_WRITE_NOT_PROVISIONED');
        }
        mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
        try {
            $this->db = new mysqli((string) (getenv('DB_HOST') ?: 'db'), $user, $password, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'), (int) (getenv('DB_PORT') ?: 3306));
            SessionContract::initialize($this->db, (string) (getenv('DB_DATABASE') ?: 'supplyflow_dev'));
        } catch (Throwable $error) {
            $errno = $error instanceof \mysqli_sql_exception ? (int) $error->getCode() : 0;
            throw new SettingsWriteUnavailable(in_array($errno, self::ACCOUNT_REJECTED_ERRNO, true) ? 'SETTINGS_WRITE_ACCOUNT_REJECTED' : 'SETTINGS_WRITE_UNAVAILABLE', 0, $error);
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
                throw new RuntimeException('SETTINGS_QUERY_FAILED');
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

    /** Read-only diagnostic: privileges of the contract the account in use does NOT have (["INSERT files", "UPDATE(settings_json) organization_settings", ...]). */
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

    /** @return list<string> códigos de moneda registrados */
    public function currencies(): array
    {
        return array_map(static fn ($r) => (string) $r['code'], $this->rows('SELECT code FROM currencies ORDER BY code'));
    }

    private function claim(int $org, int $actor, string $endpoint, string $key, string $hash): ?array
    {
        $digest = hash('sha256', $key, true);
        if ($this->exec("INSERT IGNORE INTO idempotency_keys (organization_id,actor_user_id,endpoint_code,key_sha256,request_sha256,state_code,created_at,expires_at) VALUES (?,?,?,?,?,'processing',UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 30 DAY))", [$org, $actor, $endpoint, $digest, $hash]) === 1) {
            return null;
        }
        $row = $this->one('SELECT request_sha256,state_code,response_json FROM idempotency_keys WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=?', [$org, $actor, $endpoint, $digest]);
        if (! $row || ! hash_equals((string) $row['request_sha256'], $hash)) {
            throw new SettingsConflict('IDEMPOTENCY_CONFLICT', 'La solicitud anterior se envió con otros datos. Vuelve a pulsar «Guardar».');
        }
        if ($row['state_code'] !== 'done') {
            throw new SettingsConflict('IDEMPOTENCY_PENDING', 'La operación sigue en proceso. Reintenta en unos segundos.');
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

    private function lock(string $name): void
    {
        if ((int) ($this->one('SELECT GET_LOCK(?,10) AS g', [$name])['g'] ?? 0) !== 1) {
            throw new SettingsConflict('BUSY', 'Otra persona está guardando la configuración. Reintenta el mismo guardado.');
        }
    }

    private function unlock(string $name): void
    {
        try {
            $this->one('SELECT RELEASE_LOCK(?) AS r', [$name]);
        } catch (Throwable) {
            // Closing the connection also releases it; never hide the primary error.
        }
    }

    /** @return array<string,string> grupo → settings_json tal como está guardado */
    private function groups(int $org, array $groups): array
    {
        $in = implode(',', array_fill(0, count($groups), '?'));
        $out = [];
        foreach ($this->rows("SELECT settings_group,settings_json FROM organization_settings WHERE organization_id=? AND settings_group IN ({$in})", [$org, ...$groups]) as $r) {
            $out[(string) $r['settings_group']] = (string) $r['settings_json'];
        }
        return $out;
    }

    /** Última versión registrada de la política de cotización al cliente (la que decide en Cotizaciones), o null. */
    private function latestPolicy(int $org): ?array
    {
        return $this->one('SELECT version_number,enabled,currency_code,unit_price_limit,document_limit,total_basis,comparison_operator FROM approval_policy_versions
            WHERE organization_id=? AND applies_to=? ORDER BY version_number DESC,id DESC LIMIT 1', [$org, self::POLICY_SCOPE]);
    }

    private static function decode(string $group, ?string $raw): stdClass
    {
        if ($raw === null) {
            return new stdClass();
        }
        try {
            $o = json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            $o = null;
        }
        if (! $o instanceof stdClass) {
            throw new SettingsConflict('SETTINGS_FORMAT', 'La configuración guardada de esta pestaña tiene un formato no válido; no se modificó. Contacta al administrador del sistema.');
        }
        return $o;
    }

    /** ¿El valor guardado equivale al nuevo? (texto recortado, números por valor, booleanos exactos). */
    private static function same(mixed $old, mixed $new): bool
    {
        if (is_bool($new)) {
            return $old === $new;
        }
        if (is_int($new) || is_float($new)) {
            return (is_int($old) || is_float($old) || (is_string($old) && is_numeric(trim($old)))) && abs((float) $old - (float) $new) < 1e-9;
        }
        if (is_string($new)) {
            return ($old === null && $new === '') || (is_scalar($old) && ! is_bool($old) && trim((string) $old) === $new);
        }
        return self::json($old) === self::json($new);
    }

    /** Asigna una clave del original solo si cambia y registra el cambio (de → a). */
    private static function put(stdClass $o, string $key, mixed $value, array &$changes): void
    {
        $old = property_exists($o, $key) ? $o->{$key} : null;
        if (self::same($old, $value)) {
            return;
        }
        $o->{$key} = $value;
        $changes[$key] = ['from' => $old, 'to' => $value];
    }

    private static function number(float $v): int|float
    {
        return floor($v) === $v && abs($v) < 1e15 ? (int) $v : $v;
    }

    /**
     * Guarda una pestaña. $version = huella que el cliente leyó (If-Match). $logo solo en «identity» con logo = replace.
     * @return array<string,mixed>
     */
    public function save(int $org, int $actor, string $actorEmail, string $section, string $version, array $in, ?array $logo, string $key): array
    {
        $groups = SettingsWriteInput::SECTIONS[$section] ?? null;
        if ($groups === null) {
            throw new SettingsConflict('NOT_FOUND', 'Pestaña de configuración no encontrada.', 404);
        }
        $endpoint = 'settings.' . $section;
        $hash = hash('sha256', self::json(['version' => $version, 'in' => $in, 'logo' => $logo['sha256'] ?? null]), true);
        $lock = 'supplyflow.settings.' . $org;
        $this->lock($lock);
        $this->db->begin_transaction();
        try {
            if ($again = $this->claim($org, $actor, $endpoint, $key, $hash)) {
                $this->db->commit();
                return $again;
            }
            $raw = $this->groups($org, $groups);
            $policy = $section === 'approvals' ? $this->latestPolicy($org) : null;
            if (! hash_equals(SettingsWriteInput::fingerprint($section, $raw, (int) ($policy['version_number'] ?? 0)), $version)) {
                throw new SettingsStale('La configuración cambió desde que abriste la pantalla (otra sesión la guardó). Recarga la pestaña y vuelve a capturar tus cambios.');
            }
            $obj = [];
            $before = [];
            foreach ($groups as $g) {
                $obj[$g] = self::decode($g, $raw[$g] ?? null);
                $before[$g] = self::json($obj[$g]); // forma canónica: un grupo se escribe solo si su contenido cambia
            }
            $changes = [];
            $detail = [];
            $newPolicy = null;
            switch ($section) {
                case 'identity':
                    self::put($obj['legacy_branding'], 'systemName', $in['system_name'], $changes);
                    self::put($obj['legacy_branding'], 'systemSlogan', $in['slogan'], $changes);
                    self::put($obj['legacy_branding'], 'company', $in['company'], $changes);
                    self::put($obj['legacy_localization'], 'documentLanguage', $in['document_language'], $changes);
                    self::put($obj['legacy_localization'], 'clientDocumentLanguage', $in['client_document_language'], $changes);
                    self::put($obj['legacy_localization'], 'supplierDocumentLanguage', $in['supplier_document_language'], $changes);
                    $o = $obj['legacy_organization'];
                    $current = $o->contractorLogo->_media->file_id ?? null;
                    if ($in['logo'] === 'replace') {
                        if (! $logo) {
                            throw new SettingsConflict('LOGO_REQUIRED', SettingsWriteInput::message('logo_file'), 422, 'logo');
                        }
                        $fileId = $this->storeLogo($org, $actor, $logo);
                        if ((string) $current !== (string) $fileId) {
                            $o->contractorLogo = (object) ['_media' => (object) ['file_id' => $fileId, 'mime' => $logo['mime'], 'sha256' => $logo['sha256'],
                                'size_bytes' => $logo['size'], 'source' => 'supplyflow_settings_v1']];
                            $changes['contractorLogo'] = ['from' => $current === null ? 'sin logotipo' : 'logotipo anterior', 'to' => 'logotipo nuevo'];
                            $detail['logo'] = ['action' => 'replace', 'sha256' => $logo['sha256'], 'mime' => $logo['mime'], 'size_bytes' => $logo['size']];
                        }
                    } elseif ($in['logo'] === 'remove' && property_exists($o, 'contractorLogo') && $o->contractorLogo !== null) {
                        $o->contractorLogo = null;
                        $changes['contractorLogo'] = ['from' => 'logotipo anterior', 'to' => 'sin logotipo'];
                        $detail['logo'] = ['action' => 'remove', 'file_kept' => true];
                    }
                    break;
                case 'parameters':
                    $p = $obj['legacy_purchasing'];
                    self::put($p, 'currency', $in['currency'], $changes);
                    self::put($p, 'reqPrefix', $in['req_prefix'], $changes);
                    self::put($p, 'poPrefix', $in['po_prefix'], $changes);
                    self::put($p, 'alertDays', $in['alert_days'], $changes);
                    self::put($p, 'minQuotes', $in['min_quotes'], $changes);
                    self::put($p, 'tax', self::number($in['tax_pct']), $changes);
                    break;
                case 'approvals':
                    $q = $obj['legacy_quote_policy'];
                    self::put($q, 'customerQuoteApprovalEnabled', $in['enabled'], $changes);
                    self::put($q, 'customerQuoteApprovalCurrency', $in['currency'], $changes);
                    self::put($q, 'customerQuoteItemApprovalLimit', self::number($in['item_limit']), $changes);
                    self::put($q, 'customerQuoteTotalApprovalLimit', self::number($in['total_limit']), $changes);
                    $differs = ! $policy || (bool) (int) $policy['enabled'] !== $in['enabled'] || $policy['currency_code'] !== $in['currency']
                        || $policy['unit_price_limit'] === null || abs((float) $policy['unit_price_limit'] - $in['item_limit']) > 1e-6
                        || $policy['document_limit'] === null || abs((float) $policy['document_limit'] - $in['total_limit']) > 1e-6;
                    if ($changes || $differs) {
                        $q->customerQuoteApprovalUpdatedAt = gmdate('Y-m-d\TH:i:s\Z');
                        $q->customerQuoteApprovalUpdatedBy = $actorEmail;
                    }
                    if ($differs) {
                        $number = (int) ($policy['version_number'] ?? 0) + 1;
                        $basis = (string) ($policy['total_basis'] ?? '');
                        if ($basis === '') {
                            $basis = is_string($q->customerQuoteApprovalTotalBase ?? null) && trim($q->customerQuoteApprovalTotalBase) !== '' ? trim($q->customerQuoteApprovalTotalBase) : 'beforeTaxAfterDiscount';
                        }
                        $operator = in_array($policy['comparison_operator'] ?? null, ['>', '>='], true) ? $policy['comparison_operator'] : '>';
                        $rules = ['source' => 'supplyflow_settings_v1', 'settings_group' => 'legacy_quote_policy', 'previous_version' => $policy ? (int) $policy['version_number'] : null,
                            'saved_at' => gmdate('Y-m-d\TH:i:s\Z')];
                        // Vigente desde el inicio del día (UTC): Cotizaciones compara con la fecha del día; la versión más alta decide.
                        $this->exec('INSERT INTO approval_policy_versions (organization_id,applies_to,version_number,enabled,currency_code,unit_price_limit,document_limit,total_basis,comparison_operator,rules_json,effective_from,effective_until,created_by)
                            VALUES (?,?,?,?,?,?,?,?,?,?,UTC_DATE(),NULL,?)',
                            [$org, self::POLICY_SCOPE, $number, $in['enabled'] ? 1 : 0, $in['currency'], sprintf('%.2F', $in['item_limit']), sprintf('%.2F', $in['total_limit']), $basis, $operator, self::json($rules), $actor]);
                        $newPolicy = $number;
                        $changes['approvalPolicyVersion'] = ['from' => $policy ? (int) $policy['version_number'] : null, 'to' => $number];
                        $detail['policy'] = ['from_version' => $policy ? (int) $policy['version_number'] : null, 'to_version' => $number, 'enabled' => $in['enabled'],
                            'currency' => $in['currency'], 'unit_price_limit' => $in['item_limit'], 'document_limit' => $in['total_limit'], 'total_basis' => $basis, 'comparison_operator' => $operator];
                    }
                    break;
                case 'conditions':
                    $c = $obj['legacy_quote_conditions'];
                    $old = [];
                    foreach (is_array($c->customerQuoteDefaultConditions ?? null) ? $c->customerQuoteDefaultConditions : [] as $x) {
                        $old[] = ['active' => (bool) ($x->active ?? false), 'es' => is_string($x->es ?? null) ? trim(str_replace("\r\n", "\n", $x->es)) : '',
                            'en' => is_string($x->en ?? null) ? trim(str_replace("\r\n", "\n", $x->en)) : ''];
                    }
                    if (self::json($old) !== self::json($in) || ! property_exists($c, 'customerQuoteDefaultConditions')) {
                        $c->customerQuoteDefaultConditions = $in;
                        $changes['customerQuoteDefaultConditions'] = ['from' => count($old) . ' condición(es)', 'to' => count($in) . ' condición(es)'];
                        $detail['conditions'] = ['before' => $old, 'after' => $in];
                    }
                    break;
                case 'email':
                    $e = $obj['legacy_email'];
                    foreach (['internal_enabled' => 'emailInternalEnabled', 'cc_buyer' => 'emailCcBuyer', 'cc_admin' => 'emailCcAdmin', 'client_enabled' => 'emailClientEnabled',
                        'req_created' => 'emailReqCreated', 'process_updates' => 'emailProcessUpdates', 'quote_client' => 'emailQuoteClient', 'delivery' => 'emailDelivery',
                        'invoice' => 'emailInvoice', 'sender_name' => 'emailSenderName', 'reply_to' => 'emailReplyTo', 'client_language' => 'emailClientLanguage',
                        'max_recipients' => 'emailMaxRecipients'] as $field => $k) {
                        self::put($e, $k, $in[$field], $changes);
                    }
                    // Límite diario de destinatarios (clave nueva de SupplyFlow en legacy_email). Sin guardar rige el predeterminado
                    // (1,500): guardar ese mismo valor no es un cambio.
                    if ($in['daily_limit'] !== null && (property_exists($e, 'emailDailyRecipientLimit') || $in['daily_limit'] !== SettingsReadRepository::EMAIL_DAILY_RECIPIENTS)) {
                        self::put($e, 'emailDailyRecipientLimit', $in['daily_limit'], $changes);
                    }
                    break;
            }
            $written = [];
            foreach ($groups as $g) {
                $text = self::json($obj[$g]);
                if ($text === $before[$g]) {
                    continue;
                }
                if (array_key_exists($g, $raw)) {
                    $this->exec('UPDATE organization_settings SET settings_json=?,updated_by=?,updated_at=UTC_TIMESTAMP(6) WHERE organization_id=? AND settings_group=?', [$text, $actor, $org, $g]);
                } else {
                    $this->exec('INSERT INTO organization_settings (organization_id,settings_group,schema_version,settings_json,updated_by,updated_at) VALUES (?,?,1,?,?,UTC_TIMESTAMP(6))', [$org, $g, $text, $actor]);
                }
                $raw[$g] = $text;
                $written[] = $g;
            }
            $saved = $written !== [] || $newPolicy !== null;
            if ($saved) {
                $this->exec("INSERT INTO audit_events (organization_id,public_id,actor_user_id,module_code,action_code,result_code,occurred_at,recorded_at,changes_json,source_kind) VALUES (?,?,?,'settings',?,'success',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,'system')",
                    [$org, self::uuid(), $actor, 'settings.' . $section . '.update', self::json(['section' => $section, 'groups' => $written, 'changes' => $changes] + $detail)]);
            }
            $response = ['section' => $section, 'saved' => $saved, 'changed' => array_keys($changes), 'groups' => $written,
                'policy_version' => $newPolicy ?? ($policy ? (int) $policy['version_number'] : null),
                'version' => SettingsWriteInput::fingerprint($section, $raw, $newPolicy ?? (int) ($policy['version_number'] ?? 0)), 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $key, 200, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        } finally {
            $this->unlock($lock);
        }
    }

    /** Logotipo privado dirigido por SHA-256 (mismo almacenamiento que los logotipos de catálogos; la lectura lo verifica). */
    private function storeLogo(int $org, int $actor, array $logo): int
    {
        $file = $this->one('SELECT id,storage_backend FROM files WHERE organization_id=? AND sha256=? AND size_bytes=?', [$org, hex2bin($logo['sha256']), $logo['size']]);
        if ($file && ! in_array($file['storage_backend'], self::LOGO_STORAGES, true)) {
            throw new SettingsConflict('LOGO_CONFLICT', 'Ese archivo ya está registrado con otro uso; elige otra imagen.', 409, 'logo');
        }
        if ($file) {
            return (int) $file['id'];
        }
        $key = $org . '/' . $logo['sha256'] . '.' . $logo['ext'];
        $path = $this->root . '/' . $key;
        if (! is_file($path) || hash_file('sha256', $path) !== $logo['sha256']) {
            $dir = dirname($path);
            if (! is_dir($dir) && ! mkdir($dir, 0700, true) && ! is_dir($dir)) {
                throw new RuntimeException('LOGO_STORAGE_UNAVAILABLE');
            }
            $tmp = $path . '.' . bin2hex(random_bytes(6)) . '.tmp';
            if (file_put_contents($tmp, $logo['bytes'], LOCK_EX) !== $logo['size'] || ! rename($tmp, $path)) {
                @unlink($tmp);
                throw new RuntimeException('LOGO_STORAGE_UNAVAILABLE');
            }
            @chmod($path, 0600);
        }
        $this->exec("INSERT INTO files (organization_id,public_id,storage_backend,storage_key,detected_mime,size_bytes,sha256,scan_status,created_by,created_at) VALUES (?,?,?,?,?,?,?,'clean',?,UTC_TIMESTAMP(6))",
            [$org, self::uuid(), CatalogWriteBase::STORAGE, $key, $logo['mime'], $logo['size'], hex2bin($logo['sha256']), $actor]);
        return (int) $this->db->insert_id;
    }
}

final class SettingsWriteUnavailable extends RuntimeException
{
}

final class SettingsConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode, string $message, public readonly int $status = 409, public readonly ?string $field = null)
    {
        parent::__construct($message);
    }
}

final class SettingsStale extends RuntimeException
{
}
