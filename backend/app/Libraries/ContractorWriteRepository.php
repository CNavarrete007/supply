<?php

declare(strict_types=1);

namespace App\Libraries;

use Throwable;

/**
 * Contratista · escrituras con la cuenta catalogwrite (mismas reglas de ContractorInput: razón social, RFC, teléfono, correo,
 * domicilio y logotipo):
 * - EMPRESA DE LA SESIÓN (tabla `organizations`): solo edición; versión = microsegundos de `updated_at` (If-Match). Nunca se crean
 *   ni eliminan organizaciones (cada una es la raíz de todos los datos de sus usuarios) y no cambia su estatus.
 * - EMPRESAS CONTRATISTAS REGISTRADAS (C1, 3 dic 2026, tabla `contractor_companies` dentro de la organización de la sesión):
 *   alta (POST /contractors → id, public_id y row_version = 1, estatus activo) y edición (If-Match = row_version).
 * Idempotencia por clave, transacción y bitácora (módulo catalogs: contractor.create / contractor.update, campo por campo).
 */
final class ContractorWriteRepository extends CatalogWriteBase
{
    private const VERSION = "TIMESTAMPDIFF(MICROSECOND,'2000-01-01 00:00:00',updated_at)";
    /** La migración C1 está aplicada (lo determina el controlador con la cuenta de lectura de la API). */
    private bool $companies = false;

    public function withCompanies(bool $enabled): self
    {
        $this->companies = $enabled;
        return $this;
    }

    private function company(int $org, string $publicId): ?array
    {
        return $this->companies ? $this->one('SELECT id,public_id,legal_name,tax_identifier,phone,email,postal_address,logo_file_id,status_code,row_version AS v FROM contractor_companies WHERE organization_id=? AND public_id=? FOR UPDATE', 'is', [$org, $publicId]) : null;
    }

    private function companySnapshot(int $org, array $r): array
    {
        $logo = $r['logo_file_id'] ? $this->one('SELECT public_id FROM files WHERE organization_id=? AND id=?', 'ii', [$org, (int) $r['logo_file_id']]) : null;
        return ['legal_name' => $r['legal_name'], 'tax_id' => $r['tax_identifier'], 'phone' => $r['phone'], 'email' => $r['email'],
            'address' => $r['postal_address'], 'logo_file' => $logo['public_id'] ?? null];
    }

    /**
     * POST /contractors · registra una empresa contratista dentro de la organización de la sesión (contractor_companies).
     * @return array{id:string,version:int,legal_name:string,status:string,replayed:bool}
     */
    public function create(int $org, int $actor, array $p, string $key): array
    {
        if (! $this->companies) {
            throw new CatalogConflict('C1_MIGRATION_REQUIRED', 'Registrar nuevas empresas contratistas requiere aplicar una sola vez la migración C1 (tabla contractor_companies) en este equipo: ver docs/contratista/ALTA_EMPRESAS.md. No se guardó nada.');
        }
        $endpoint = 'contractor.create';
        $this->db->begin_transaction();
        try {
            if ($replay = $this->idempotency($org, $actor, $endpoint, $key, self::fingerprint($p))) {
                $this->db->commit();
                return $replay;
            }
            $logoId = ($p['logo'] !== null && ! isset($p['logo']['remove'])) ? $this->storeLogoFile($org, $actor, $p['logo']) : null;
            $public = self::uuid();
            $this->exec("INSERT INTO contractor_companies (organization_id,public_id,legal_name,tax_identifier,phone,email,postal_address,logo_file_id,status_code,row_version,created_at,updated_at,created_by,updated_by)
                VALUES (?,?,?,?,?,?,?,?,'active',1,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,?)",
                'issssssiii', [$org, $public, $p['legal_name'], $p['tax_id'] ?: null, $p['phone'] ?: null, $p['email'] ?: null, $p['address'] ?: null, $logoId, $actor, $actor]);
            $after = $this->companySnapshot($org, $this->company($org, $public));
            $this->exec("INSERT INTO audit_events (organization_id,public_id,subject_entity_id,actor_user_id,module_code,action_code,result_code,occurred_at,recorded_at,changes_json,source_kind) VALUES (?,?,NULL,?,'catalogs','contractor.create','success',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,'system')",
                'isis', [$org, self::uuid(), $actor, json_encode(['company' => $public, 'before' => null, 'after' => $after], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
            $response = ['id' => $public, 'version' => 1, 'legal_name' => $p['legal_name'], 'status' => 'active', 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $key, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    /** PUT de una empresa registrada (C1): mismos campos; If-Match = row_version. */
    private function updateCompany(int $org, int $actor, array $c, int $version, array $p, string $endpoint, string $key): array
    {
        if ((int) $c['v'] !== $version) {
            throw new CatalogStale('Los datos de la empresa cambiaron desde que se abrieron. Recarga la ficha antes de guardar.');
        }
        $before = $this->companySnapshot($org, $c);
        $logoId = $c['logo_file_id'] !== null ? (int) $c['logo_file_id'] : null;
        if ($p['logo'] !== null) {
            $logoId = isset($p['logo']['remove']) ? null : $this->storeLogoFile($org, $actor, $p['logo']);
        }
        $this->exec('UPDATE contractor_companies SET legal_name=?,tax_identifier=?,phone=?,email=?,postal_address=?,logo_file_id=?,row_version=row_version+1,updated_at=UTC_TIMESTAMP(6),updated_by=? WHERE id=? AND organization_id=? AND row_version=?',
            'sssssiiiii', [$p['legal_name'], $p['tax_id'] ?: null, $p['phone'] ?: null, $p['email'] ?: null, $p['address'] ?: null, $logoId, $actor, (int) $c['id'], $org, $version]);
        $now = $this->company($org, $c['public_id']);
        $changes = self::diff($before, $this->companySnapshot($org, $now));
        if ($changes) {
            $this->log($org, $actor, ['company' => $c['public_id'], 'changes' => $changes]);
        }
        return ['id' => $c['public_id'], 'version' => (int) $now['v'], 'replayed' => false, 'changed' => array_keys($changes)];
    }

    private function row(int $org, string $publicId): ?array
    {
        return $this->one('SELECT id,public_id,legal_name,tax_identifier,phone,email,postal_address,logo_file_id,' . self::VERSION . ' AS v FROM organizations WHERE id=? AND public_id=? FOR UPDATE', 'is', [$org, $publicId]);
    }

    private function snapshot(array $r): array
    {
        $logo = $r['logo_file_id'] ? $this->one('SELECT public_id FROM files WHERE organization_id=? AND id=?', 'ii', [(int) $r['id'], (int) $r['logo_file_id']]) : null;
        return ['legal_name' => $r['legal_name'], 'tax_id' => $r['tax_identifier'], 'phone' => $r['phone'], 'email' => $r['email'],
            'address' => $r['postal_address'], 'logo_file' => $logo['public_id'] ?? ($r['logo_file_id'] ? 'importado' : null)];
    }

    private function log(int $org, int $actor, array $detail): void
    {
        $this->exec("INSERT INTO audit_events (organization_id,public_id,subject_entity_id,actor_user_id,module_code,action_code,result_code,occurred_at,recorded_at,changes_json,source_kind) VALUES (?,?,NULL,?,'catalogs','contractor.update','success',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,'system')",
            'isis', [$org, self::uuid(), $actor, json_encode($detail, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
    }

    /** @return array{id:string,version:int,replayed:bool,changed:list<string>} */
    public function update(int $org, int $actor, string $publicId, int $version, array $p, string $key): array
    {
        $endpoint = 'contractor.update:' . $publicId;
        $this->db->begin_transaction();
        try {
            if ($replay = $this->idempotency($org, $actor, $endpoint, $key, self::fingerprint($p + ['_version' => $version]))) {
                $this->db->commit();
                return $replay;
            }
            $r = $this->row($org, $publicId);
            if (! $r && ($c = $this->company($org, $publicId))) {
                $response = $this->updateCompany($org, $actor, $c, $version, $p, $endpoint, $key);
                $this->finish($org, $actor, $endpoint, $key, $response);
                $this->db->commit();
                return $response;
            }
            if (! $r) {
                throw new CatalogConflict('NOT_FOUND', 'Empresa no encontrada.');
            }
            if ((int) $r['v'] !== $version) {
                throw new CatalogStale('Los datos de la empresa cambiaron desde que se abrieron. Recarga la ficha antes de guardar.');
            }
            $before = $this->snapshot($r);
            $logoId = $r['logo_file_id'] !== null ? (int) $r['logo_file_id'] : null;
            if ($p['logo'] !== null) {
                $logoId = isset($p['logo']['remove']) ? null : $this->storeLogoFile($org, $actor, $p['logo']);
            }
            $this->exec('UPDATE organizations SET legal_name=?,tax_identifier=?,phone=?,email=?,postal_address=?,logo_file_id=?,updated_at=UTC_TIMESTAMP(6) WHERE id=?',
                'sssssii', [$p['legal_name'], $p['tax_id'] ?: null, $p['phone'] ?: null, $p['email'] ?: null, $p['address'] ?: null, $logoId, $org]);
            $after = $this->snapshot($this->row($org, $publicId));
            $changes = self::diff($before, $after);
            if ($changes) {
                $this->log($org, $actor, ['organization' => $publicId, 'changes' => $changes]);
            }
            $response = ['id' => $publicId, 'version' => (int) $this->row($org, $publicId)['v'], 'replayed' => false, 'changed' => array_keys($changes)];
            $this->finish($org, $actor, $endpoint, $key, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }
}
