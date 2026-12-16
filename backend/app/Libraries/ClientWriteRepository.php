<?php

declare(strict_types=1);

namespace App\Libraries;

use Throwable;

/**
 * Catálogo de clientes · alta y actualización (ver CatalogWriteBase): número único, política de recompra (catálogo o el
 * valor histórico ya guardado), contactos, correos, teléfonos y logotipo. 16 dic 2026 (autorizado por el usuario): eliminación
 * LÓGICA solo sin historial (business_entities.archived_at; nada se borra y el número queda reservado) e importación de Excel
 * (una transacción). Las claves del portal se administran aparte (ClientPortalAccessRepository, cuenta del portal).
 */
final class ClientWriteRepository extends CatalogWriteBase
{
    protected const LOGO_ROLE = 'clientLogo';
    protected const LOGO_KEY = 'client-logo-';
    /** Motivo de una fila de importación con un valor que MariaDB no acepta (la fila no se guarda). */
    private const INVALID_REASON = [
        'code' => 'Número de cliente con caracteres no permitidos o de más de 80 caracteres.', 'name' => 'Razón social de más de 255 caracteres o con caracteres de control.',
        'brand_name' => 'Nombre comercial de más de 255 caracteres.', 'tax_id' => 'RFC / ID fiscal no válido (letras, números, &, guion o punto; hasta 64).',
        'project' => 'Proyecto de más de 255 caracteres.', 'contract' => 'Número de contrato de más de 255 caracteres.',
        'emails' => 'Correo electrónico no válido (o más de 20 correos).', 'contacts' => 'Contacto de más de 255 caracteres (o más de 20 contactos).',
    ];

    private function assertCodeFree(int $org, string $code, ?int $except): void
    {
        $row = $this->one('SELECT c.id,e.archived_at FROM clients c JOIN business_entities e ON e.id=c.id AND e.organization_id=c.organization_id WHERE c.organization_id=? AND c.code=? FOR UPDATE', 'is', [$org, $code]);
        if ($row && (int) $row['id'] !== $except) {
            // 16 dic 2026: un cliente eliminado (lógico) conserva su número; no se reutiliza.
            throw new CatalogConflict('CODE_TAKEN', $row['archived_at'] !== null ? 'Ese número pertenece a un cliente eliminado y queda reservado; usa otro número.' : 'Ese número de cliente ya está registrado.');
        }
    }

    /** Policy codes: catalog values, empty, or the legacy value already stored (unchanged). */
    private static function policyValue(string $value, array $allowed, ?string $current, string $field): ?string
    {
        if ($value === '') {
            return null;
        }
        if (in_array($value, $allowed, true) || ($current !== null && $value === $current)) {
            return $value;
        }
        throw new CatalogConflict('INVALID_POLICY', 'La política seleccionada no es válida (' . $field . ').');
    }

    private function snapshot(int $org, int $id): array
    {
        $c = $this->one('SELECT code,legal_name,brand_name,tax_identifier,default_project_reference,default_contract_reference,address_text,commercial_terms,notes,status_code,repeat_sales_policy,repeat_sourcing_policy,repeat_price_validity_days,repeat_contract_reference,repeat_contract_valid_until,repeat_min_margin_pct,data_incomplete,provisional_code,provisional_name FROM clients WHERE organization_id=? AND id=?', 'ii', [$org, $id]) ?? [];
        $c['contacts'] = array_column($this->rows('SELECT display_name FROM party_contacts WHERE organization_id=? AND owner_entity_id=? AND active=1 ORDER BY is_primary DESC,source_ordinal,id', 'ii', [$org, $id]), 'display_name');
        $c['emails'] = array_column($this->rows("SELECT value FROM party_contact_channels WHERE organization_id=? AND owner_entity_id=? AND channel_type='email' ORDER BY is_primary DESC,source_ordinal,id", 'ii', [$org, $id]), 'value');
        $c['phones'] = array_column($this->rows("SELECT value FROM party_contact_channels WHERE organization_id=? AND owner_entity_id=? AND channel_type='phone' ORDER BY is_primary DESC,source_ordinal,id", 'ii', [$org, $id]), 'value');
        $c['logo_file'] = $this->logoFile($org, $id);
        return $c;
    }

    private function writeClient(int $org, int $id, array $p, array $policy, bool $insert): void
    {
        $args = [$p['code'], $p['name'], $p['brand_name'] ?: null, $p['tax_id'] ?: null, $p['address'] ?: null, $p['terms'] ?: null, $p['project'], $p['contract_reference'], $p['notes'] ?: null, $p['status'],
            $policy['sales'], $policy['sourcing'], $policy['days'], $policy['ref'], $policy['until'], $policy['margin']];
        if ($insert) {
            $this->exec('INSERT INTO clients (code,legal_name,brand_name,tax_identifier,address_text,commercial_terms,default_project_reference,default_contract_reference,notes,status_code,repeat_sales_policy,repeat_sourcing_policy,repeat_price_validity_days,repeat_contract_reference,repeat_contract_valid_until,repeat_min_margin_pct,repeat_policy_updated_at,data_incomplete,provisional_code,provisional_name,portal_enabled,portal_locked,id,organization_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,IF(?,UTC_TIMESTAMP(6),NULL),0,0,0,0,1,?,?)',
                'ssssssssssssisssiii', [...$args, $policy['changed'] ? 1 : 0, $id, $org]);
            return;
        }
        $this->exec('UPDATE clients SET code=?,legal_name=?,brand_name=?,tax_identifier=?,address_text=?,commercial_terms=?,default_project_reference=?,default_contract_reference=?,notes=?,status_code=?,repeat_sales_policy=?,repeat_sourcing_policy=?,repeat_price_validity_days=?,repeat_contract_reference=?,repeat_contract_valid_until=?,repeat_min_margin_pct=?,repeat_policy_updated_at=IF(?,UTC_TIMESTAMP(6),repeat_policy_updated_at),data_incomplete=0,provisional_code=0,provisional_name=0 WHERE organization_id=? AND id=?',
            'ssssssssssssisssiii', [...$args, $policy['changed'] ? 1 : 0, $org, $id]);
    }

    private function policy(array $p, ?array $before): array
    {
        $r = $p['repeat_policy'];
        $policy = [
            'sales' => self::policyValue($r['sales_policy'], ClientInput::SALES_POLICIES, $before['repeat_sales_policy'] ?? null, 'precio al cliente'),
            'sourcing' => self::policyValue($r['sourcing_policy'], ClientInput::SOURCING_POLICIES, $before['repeat_sourcing_policy'] ?? null, 'abastecimiento'),
            'days' => $r['price_validity_days'], 'ref' => $r['contract_reference'] !== '' ? $r['contract_reference'] : null,
            'until' => $r['contract_valid_until'], 'margin' => $r['min_margin_pct'],
        ];
        $prev = [$before['repeat_sales_policy'] ?? null, $before['repeat_sourcing_policy'] ?? null, isset($before['repeat_price_validity_days']) ? (int) $before['repeat_price_validity_days'] : null,
            $before['repeat_contract_reference'] ?? null, $before['repeat_contract_valid_until'] ?? null, isset($before['repeat_min_margin_pct']) ? number_format((float) $before['repeat_min_margin_pct'], 4, '.', '') : null];
        $policy['changed'] = $prev !== [$policy['sales'], $policy['sourcing'], $policy['days'], $policy['ref'], $policy['until'], $policy['margin']];
        return $policy;
    }

    /** @return array{id:string,version:int,code:string,replayed:bool} */
    public function create(int $org, int $actor, array $p, string $key): array
    {
        $endpoint = 'catalog.clients.create';
        $this->db->begin_transaction();
        try {
            if ($replay = $this->idempotency($org, $actor, $endpoint, $key, self::fingerprint($p))) {
                $this->db->commit();
                return $replay;
            }
            $this->assertCodeFree($org, $p['code'], null);
            $public = self::uuid();
            $this->exec("INSERT INTO business_entities (organization_id,public_id,entity_kind,created_at,updated_at,created_by,updated_by,row_version) VALUES (?,?,'client',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,?,1)", 'isii', [$org, $public, $actor, $actor]);
            $id = (int) $this->db->insert_id;
            $this->writeClient($org, $id, $p, $this->policy($p, null), true);
            $this->syncContacts($org, $id, $p['contacts']);
            $this->syncChannels($org, $id, 'email', $p['emails']);
            $this->syncChannels($org, $id, 'phone', $p['phones']);
            $this->saveLogo($org, $id, $actor, $p['logo']);
            $after = $this->snapshot($org, $id);
            $this->audit($org, $id, $actor, 'client.create', ['after' => $after]);
            $response = ['id' => $public, 'version' => 1, 'code' => $p['code'], 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $key, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    /** @return array{id:string,version:int,code:string,replayed:bool,changed:list<string>} */
    public function update(int $org, int $actor, string $publicId, int $version, array $p, string $key): array
    {
        $endpoint = 'catalog.clients.update:' . $publicId;
        $this->db->begin_transaction();
        try {
            if ($replay = $this->idempotency($org, $actor, $endpoint, $key, self::fingerprint($p + ['_version' => $version]))) {
                $this->db->commit();
                return $replay;
            }
            $row = $this->one("SELECT e.id,e.row_version FROM business_entities e JOIN clients c ON c.id=e.id AND c.organization_id=e.organization_id WHERE e.organization_id=? AND e.public_id=? AND e.entity_kind='client' AND e.archived_at IS NULL FOR UPDATE", 'is', [$org, $publicId]);
            if (! $row) {
                throw new CatalogConflict('NOT_FOUND', 'Cliente no encontrado.');
            }
            $id = (int) $row['id'];
            if ((int) $row['row_version'] !== $version) {
                throw new CatalogStale('El cliente cambió desde que se abrió. Recarga la ficha antes de guardar.');
            }
            $before = $this->snapshot($org, $id);
            $this->assertCodeFree($org, $p['code'], $id);
            $this->writeClient($org, $id, $p, $this->policy($p, $before), false);
            $this->syncContacts($org, $id, $p['contacts']);
            $this->syncChannels($org, $id, 'email', $p['emails']);
            $this->syncChannels($org, $id, 'phone', $p['phones']);
            $this->saveLogo($org, $id, $actor, $p['logo']);
            $this->exec('UPDATE business_entities SET row_version=row_version+1,updated_by=?,updated_at=UTC_TIMESTAMP(6) WHERE organization_id=? AND id=? AND row_version=?', 'iiii', [$actor, $org, $id, $version]);
            $after = $this->snapshot($org, $id);
            $changes = self::diff($before, $after);
            $this->audit($org, $id, $actor, 'client.update', ['version' => $version + 1, 'changes' => $changes]);
            $response = ['id' => $publicId, 'version' => $version + 1, 'code' => $p['code'], 'replayed' => false, 'changed' => array_keys($changes)];
            $this->finish($org, $actor, $endpoint, $key, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    /**
     * Eliminación LÓGICA (16 dic 2026, «Lógica, sin historial»): solo si el cliente no tiene historial (lo comprueba $history con la
     * cuenta API mientras esta transacción tiene bloqueado al cliente). Marca business_entities.archived_at, sube la versión y apaga
     * el portal; no borra ninguna fila (ficha, contactos, logotipo, bitácora y claves del portal se conservan) y el número de cliente
     * queda reservado. Desaparece del catálogo, la matriz y los selectores.
     * @param callable(int,string):?array $history ClientHistoryReadRepository::history
     * @return array<string,mixed>
     */
    public function delete(int $org, int $actor, string $publicId, int $version, string $code, string $reason, string $key, callable $history): array
    {
        $endpoint = 'catalog.clients.delete:' . $publicId;
        $this->db->begin_transaction();
        try {
            if ($replay = $this->idempotency($org, $actor, $endpoint, $key, self::fingerprint(['code' => $code, 'reason' => $reason, '_version' => $version]))) {
                $this->db->commit();
                return $replay;
            }
            $row = $this->one("SELECT e.id,e.row_version,e.legacy_id,e.imported_at,c.code,c.legal_name,c.portal_enabled,c.portal_locked FROM business_entities e JOIN clients c ON c.id=e.id AND c.organization_id=e.organization_id WHERE e.organization_id=? AND e.public_id=? AND e.entity_kind='client' AND e.archived_at IS NULL FOR UPDATE", 'is', [$org, $publicId]);
            if (! $row) {
                throw new CatalogConflict('NOT_FOUND', 'Cliente no encontrado.');
            }
            if ((int) $row['row_version'] !== $version) {
                throw new CatalogStale('El cliente cambió desde que se abrió. Recarga la matriz antes de eliminarlo.');
            }
            if ($code !== (string) $row['code']) {
                throw new CatalogConflict('CODE_MISMATCH', 'Para confirmar, escribe exactamente el número de cliente ' . $row['code'] . '.');
            }
            $id = (int) $row['id'];
            $found = $history($org, $publicId);
            if ($found === null || (int) $found['client_id'] !== $id) {
                throw new CatalogConflict('NOT_FOUND', 'Cliente no encontrado.');
            }
            if ($found['items'] !== []) {
                throw new ClientHasHistory($found['items']);
            }
            $before = $this->snapshot($org, $id);
            if ($this->exec('UPDATE business_entities SET archived_at=UTC_TIMESTAMP(6),row_version=row_version+1,updated_by=?,updated_at=UTC_TIMESTAMP(6) WHERE organization_id=? AND id=? AND row_version=? AND archived_at IS NULL', 'iiii', [$actor, $org, $id, $version]) !== 1) {
                throw new CatalogStale('El cliente cambió desde que se abrió. Recarga la matriz antes de eliminarlo.');
            }
            $portalWas = (int) $row['portal_enabled'] === 1;
            if ($portalWas || (int) $row['portal_locked'] !== 1) {
                $this->exec('UPDATE clients SET portal_enabled=0,portal_locked=1 WHERE organization_id=? AND id=?', 'ii', [$org, $id]);
            }
            $imported = $row['legacy_id'] !== null || $row['imported_at'] !== null;
            $this->audit($org, $id, $actor, 'client.delete', ['deletion' => 'logical', 'code' => $row['code'], 'name' => $row['legal_name'], 'version' => $version + 1,
                'reason' => $reason !== '' ? $reason : 'Cliente sin historial eliminado desde la matriz de clientes.', 'imported' => $imported,
                'portal_disabled' => $portalWas, 'code_reserved' => true, 'history_checked' => 'no_documents', 'before' => $before]);
            $response = ['id' => $publicId, 'code' => (string) $row['code'], 'deleted' => true, 'version' => $version + 1, 'imported' => $imported,
                'portal_disabled' => $portalWas, 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $key, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    /**
     * Importación de Excel (16 dic 2026): el servidor vuelve a clasificar cada fila contra MariaDB (no confía en la vista previa) y
     * guarda TODO en una sola transacción. Nuevos completos → estatus elegido; nuevos con datos faltantes → inactivos e incompletos con
     * número o razón social provisional (como el sistema original); existentes → se omiten o se completan con las celdas no vacías
     * (sin borrar contactos ni correos); repetidos en el archivo y números de clientes eliminados → no se guardan. El portal de los
     * clientes importados queda deshabilitado (la clave solo se genera desde la ficha).
     * @param array{options:array<string,string>,file_name:string,rows:list<array<string,mixed>>} $p ClientInput::import
     * @return array<string,mixed>
     */
    public function import(int $org, int $actor, array $p, string $key): array
    {
        $endpoint = 'catalog.clients.import';
        $lock = 'sf_clients_import_' . $org;
        if ((int) ($this->one('SELECT GET_LOCK(?,15) AS got', 's', [$lock])['got'] ?? 0) !== 1) {
            throw new CatalogConflict('IMPORT_BUSY', 'Otra importación de clientes está en curso. Intenta de nuevo en unos segundos.');
        }
        $this->db->begin_transaction();
        try {
            if ($replay = $this->idempotency($org, $actor, $endpoint, $key, self::fingerprint($p))) {
                $this->db->commit();
                return $replay;
            }
            $batch = self::uuid();
            $o = $p['options'];
            $existing = [];
            foreach ($this->rows('SELECT c.id,c.code,e.public_id,e.archived_at,e.row_version FROM clients c JOIN business_entities e ON e.id=c.id AND e.organization_id=c.organization_id WHERE c.organization_id=? FOR UPDATE', 'i', [$org]) as $r) {
                $existing[mb_strtoupper((string) $r['code'])][] = $r;
            }
            $codes = [];
            foreach ($existing as $list) {
                foreach ($list as $r) {
                    $codes[(string) $r['code']] = true;
                }
            }
            $seen = [];
            $out = [];
            $counts = ['created' => 0, 'created_incomplete' => 0, 'updated' => 0, 'unchanged' => 0, 'skipped' => 0, 'duplicate_in_file' => 0, 'reserved' => 0, 'ambiguous' => 0, 'invalid' => 0];
            $today = gmdate('ymd');
            foreach ($p['rows'] as $r) {
                if ($r['invalid'] !== null) {
                    $counts['invalid']++;
                    $out[] = ['n' => $r['n'], 'outcome' => 'invalid', 'code' => $r['code'], 'field' => $r['invalid'], 'reason' => self::INVALID_REASON[$r['invalid']] ?? 'Valor no válido.'];
                    continue;
                }
                if (implode('', [$r['code'], $r['name'], $r['brand_name'], $r['tax_id'], $r['project'], $r['contract']]) === '' && ! $r['emails'] && ! $r['contacts']) {
                    continue;
                }
                $upper = mb_strtoupper($r['code']);
                if ($r['code'] !== '' && isset($seen[$upper])) {
                    $counts['duplicate_in_file']++;
                    $out[] = ['n' => $r['n'], 'outcome' => 'duplicate_in_file', 'code' => $r['code']];
                    continue;
                }
                if ($r['code'] !== '') {
                    $seen[$upper] = true;
                }
                $matches = $r['code'] === '' ? [] : ($existing[$upper] ?? []);
                if ($matches) {
                    $exact = array_values(array_filter($matches, static fn ($m) => (string) $m['code'] === $r['code']));
                    $m = count($exact) === 1 ? $exact[0] : (count($matches) === 1 ? $matches[0] : null);
                    if ($m === null) {
                        $counts['ambiguous']++;
                        $out[] = ['n' => $r['n'], 'outcome' => 'ambiguous', 'code' => $r['code'], 'reason' => 'Hay varios clientes con ese número (mayúsculas/minúsculas distintas); actualízalo desde su ficha.'];
                    } elseif ($m['archived_at'] !== null) {
                        $counts['reserved']++;
                        $out[] = ['n' => $r['n'], 'outcome' => 'reserved', 'code' => $r['code'], 'reason' => 'El número pertenece a un cliente eliminado y queda reservado.'];
                    } elseif ($o['duplicate_mode'] !== 'update') {
                        $counts['skipped']++;
                        $out[] = ['n' => $r['n'], 'outcome' => 'existing_skip', 'code' => (string) $m['code'], 'id' => (string) $m['public_id']];
                    } else {
                        $changed = $this->importUpdate($org, $actor, (int) $m['id'], (int) $m['row_version'], $r, $batch);
                        $counts[$changed ? 'updated' : 'unchanged']++;
                        $out[] = ['n' => $r['n'], 'outcome' => $changed ? 'existing_update' : 'existing_unchanged', 'code' => (string) $m['code'], 'id' => (string) $m['public_id']];
                    }
                    continue;
                }
                $project = $r['project'] !== '' ? $r['project'] : $o['default_project'];
                $contract = $r['contract'] !== '' ? $r['contract'] : $o['default_contract'];
                $provCode = $r['code'] === '';
                $provName = $r['name'] === '';
                $code = $r['code'];
                if ($provCode) {
                    $base = 'PROV-' . $today . '-' . str_pad((string) $r['n'], 4, '0', STR_PAD_LEFT);
                    $code = $base;
                    for ($i = 2; isset($codes[$code]); $i++) {
                        $code = $base . '-' . $i;
                    }
                }
                $codes[$code] = true;
                $name = $provName ? ($r['brand_name'] !== '' ? $r['brand_name'] : 'Cliente sin razón social (fila ' . $r['n'] . ')') : $r['name'];
                $incomplete = $provCode || $provName || $project === '' || $contract === '';
                $status = $incomplete ? 'inactive' : $o['new_status'];
                $public = self::uuid();
                $this->exec("INSERT INTO business_entities (organization_id,public_id,entity_kind,created_at,updated_at,created_by,updated_by,row_version) VALUES (?,?,'client',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,?,1)", 'isii', [$org, $public, $actor, $actor]);
                $id = (int) $this->db->insert_id;
                $this->exec('INSERT INTO clients (id,organization_id,code,legal_name,brand_name,tax_identifier,default_project_reference,default_contract_reference,status_code,data_incomplete,provisional_code,provisional_name,portal_enabled,portal_locked) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,1)',
                    'iisssssssiii', [$id, $org, $code, $name, $r['brand_name'] !== '' ? $r['brand_name'] : null, $r['tax_id'] !== '' ? $r['tax_id'] : null,
                        $project !== '' ? $project : null, $contract !== '' ? $contract : null, $status, $incomplete ? 1 : 0, $provCode ? 1 : 0, $provName ? 1 : 0]);
                $this->syncContacts($org, $id, $r['contacts']);
                $this->syncChannels($org, $id, 'email', $r['emails']);
                $this->audit($org, $id, $actor, 'client.create', ['source' => 'excel_import', 'batch' => $batch, 'row' => $r['n'], 'after' => $this->snapshot($org, $id)]);
                $counts[$incomplete ? 'created_incomplete' : 'created']++;
                $out[] = ['n' => $r['n'], 'outcome' => $incomplete ? 'new_incomplete' : 'new', 'code' => $code, 'id' => $public, 'status' => $status,
                    'provisional_code' => $provCode, 'provisional_name' => $provName];
            }
            $this->exec("INSERT INTO audit_events (organization_id,public_id,actor_user_id,module_code,action_code,result_code,occurred_at,recorded_at,changes_json,source_kind) VALUES (?,?,?,'catalogs','client.import','success',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,'system')",
                'isis', [$org, self::uuid(), $actor, json_encode(['batch' => $batch, 'file' => $p['file_name'], 'rows' => count($p['rows']), 'options' => $o, 'counts' => $counts], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
            $response = ['id' => $batch, 'counts' => $counts, 'rows' => $out, 'saved' => $counts['created'] + $counts['created_incomplete'] + $counts['updated'], 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $key, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        } finally {
            try {
                $this->one('SELECT RELEASE_LOCK(?) AS r', 's', [$lock]);
            } catch (Throwable) {
            }
        }
    }

    /** Completa un cliente existente con las celdas NO vacías de la fila (contactos y correos se agregan; nada se borra). */
    private function importUpdate(int $org, int $actor, int $id, int $version, array $r, string $batch): bool
    {
        $before = $this->snapshot($org, $id);
        $set = [];
        $args = [];
        foreach (['legal_name' => $r['name'], 'brand_name' => $r['brand_name'], 'tax_identifier' => $r['tax_id'], 'default_project_reference' => $r['project'], 'default_contract_reference' => $r['contract']] as $col => $v) {
            if ($v !== '' && $v !== ($before[$col] ?? null)) {
                $set[] = "{$col}=?";
                $args[] = $v;
            }
        }
        $name = $r['name'] !== '' ? $r['name'] : null;
        $project = $r['project'] !== '' ? $r['project'] : ($before['default_project_reference'] ?? '');
        $contract = $r['contract'] !== '' ? $r['contract'] : ($before['default_contract_reference'] ?? '');
        $provName = (int) $before['provisional_name'] === 1 && $name === null;
        if ((int) $before['provisional_name'] === 1 && $name !== null) {
            $set[] = 'provisional_name=0';
        }
        if ((int) $before['data_incomplete'] === 1 && ! $provName && (int) $before['provisional_code'] === 0 && (string) $project !== '' && (string) $contract !== '') {
            $set[] = 'data_incomplete=0';
        }
        if ($set) {
            $this->exec('UPDATE clients SET ' . implode(',', $set) . ' WHERE organization_id=? AND id=?', str_repeat('s', count($args)) . 'ii', [...$args, $org, $id]);
        }
        $lower = static fn (array $l) => array_map(static fn ($x) => mb_strtolower((string) $x), $l);
        $contacts = $before['contacts'];
        foreach ($r['contacts'] as $c) {
            if (! in_array(mb_strtolower($c), $lower($contacts), true) && count($contacts) < 20) {
                $contacts[] = $c;
            }
        }
        $emails = $before['emails'];
        foreach ($r['emails'] as $e) {
            if (! in_array(mb_strtolower($e), $lower($emails), true) && count($emails) < 20) {
                $emails[] = $e;
            }
        }
        if ($contacts !== $before['contacts']) {
            $this->syncContacts($org, $id, $contacts);
        }
        if ($emails !== $before['emails']) {
            $this->syncChannels($org, $id, 'email', $emails);
        }
        $after = $this->snapshot($org, $id);
        $changes = self::diff($before, $after);
        if ($changes === []) {
            return false;
        }
        if ($this->exec('UPDATE business_entities SET row_version=row_version+1,updated_by=?,updated_at=UTC_TIMESTAMP(6) WHERE organization_id=? AND id=? AND row_version=?', 'iiii', [$actor, $org, $id, $version]) !== 1) {
            throw new CatalogStale('Un cliente del archivo cambió durante la importación. Vuelve a intentarlo.');
        }
        $this->audit($org, $id, $actor, 'client.update', ['source' => 'excel_import', 'batch' => $batch, 'row' => $r['n'], 'version' => $version + 1, 'changes' => $changes]);
        return true;
    }
}

/** 409 CLIENT_HAS_HISTORY: el cliente tiene documentos o registros que lo mencionan (no se elimina). */
final class ClientHasHistory extends \RuntimeException
{
    /** @param list<array{source:string,label:string,count:int}> $items */
    public function __construct(public readonly array $items)
    {
        parent::__construct('CLIENT_HAS_HISTORY');
    }
}
