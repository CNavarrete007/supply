<?php

declare(strict_types=1);

namespace App\Libraries;

use CodeIgniter\Database\BaseConnection;
use Config\Database;

/**
 * Usuarios y roles · «Empresa / contratista» de cada persona (U1, autorizada el 10 dic 2026) · solo lectura con la cuenta API
 * (SELECT sobre todo el esquema). El contratista activo es la organización de la sesión; las empresas registradas desde
 * Contratista viven en `contractor_companies` (C1). Con U1, `people.contractor_company_id` asigna a la persona una de esas
 * empresas; NULL = «Sin empresa específica / uso general» (personal del contratista activo). Todo se limita a la organización
 * de la sesión y nunca se leen contraseñas ni rutas de almacenamiento.
 */
final class UserCompanyRepository
{
    private BaseConnection $db;

    public function __construct(?BaseConnection $connection = null)
    {
        $this->db = $connection ?? Database::connect();
    }

    /** @return list<array<string,mixed>> */
    private function rows(string $sql, array $binds = []): array
    {
        $q = $this->db->query($sql, $binds);
        if ($q === false) {
            throw new \RuntimeException('Query failed');
        }
        return $q->getResultArray();
    }

    /** @return array{c1:bool,u1:bool} */
    public function state(): array
    {
        $r = $this->rows("SELECT
            (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='contractor_companies') AS c1,
            (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='people' AND COLUMN_NAME='contractor_company_id') AS u1")[0] ?? [];
        $c1 = (int) ($r['c1'] ?? 0) === 1;
        return ['c1' => $c1, 'u1' => $c1 && (int) ($r['u1'] ?? 0) === 1];
    }

    /**
     * Active contractor (session organization) and the registered companies with how many people each has (with U1).
     * @return array{active_contractor:?array,items:list<array<string,mixed>>}
     */
    public function catalog(int $org, array $state): array
    {
        $o = $this->rows('SELECT public_id,legal_name,status_code FROM organizations WHERE id=?', [$org])[0] ?? null;
        $items = [];
        if ($state['c1']) {
            $people = $state['u1'] ? '(SELECT COUNT(*) FROM people p WHERE p.organization_id=c.organization_id AND p.contractor_company_id=c.id
                AND NOT EXISTS (SELECT 1 FROM users u WHERE u.person_id=p.id AND u.organization_id=p.organization_id AND u.status_code=\'deleted\'))' : '0';
            foreach ($this->rows("SELECT c.public_id AS id,c.legal_name AS name,c.tax_identifier,c.status_code AS status,{$people} AS people
                FROM contractor_companies c WHERE c.organization_id=? ORDER BY c.legal_name,c.id", [$org]) as $r) {
                $items[] = ['id' => (string) $r['id'], 'name' => (string) $r['name'], 'tax_identifier' => $r['tax_identifier'], 'status' => (string) $r['status'], 'people' => (int) $r['people']];
            }
        }
        return ['active_contractor' => $o ? ['id' => (string) $o['public_id'], 'name' => (string) $o['legal_name'], 'status' => (string) $o['status_code']] : null, 'items' => $items];
    }

    /**
     * Company of each listed user (by users.public_id), only with U1. Users without company are omitted (uso general).
     * @param list<string> $userIds
     * @return array<string,array{id:string,name:string,status:string}>
     */
    public function byUser(int $org, array $userIds): array
    {
        if ($userIds === []) {
            return [];
        }
        $in = implode(',', array_fill(0, count($userIds), '?'));
        $out = [];
        foreach ($this->rows("SELECT u.public_id AS u,c.public_id AS id,c.legal_name AS name,c.status_code AS status
            FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id
            JOIN contractor_companies c ON c.id=p.contractor_company_id AND c.organization_id=p.organization_id
            WHERE u.organization_id=? AND u.public_id IN ({$in})", [$org, ...$userIds]) as $r) {
            $out[(string) $r['u']] = ['id' => (string) $r['id'], 'name' => (string) $r['name'], 'status' => (string) $r['status']];
        }
        return $out;
    }
}
