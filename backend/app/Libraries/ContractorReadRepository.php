<?php

declare(strict_types=1);

namespace App\Libraries;

use CodeIgniter\Database\BaseConnection;
use Config\Database;

/**
 * Contratista · read-only (SELECT). Since C1 (3 dec 2026) the matrix also lists the contractor companies REGISTERED within the
 * session organization (`contractor_companies`, only when the C1 migration is applied; kind 'company', never the active one).
 * The contractor company of SupplyFlow is the organization of the session
 * (`organizations`: legal name, tax id, contact, address, status, logo reference and responsible person), the one used
 * for documents and operations. Its personnel are the people of the organization (`people`, with their system access
 * from `users`). Other companies cannot be read: every query is scoped to the session organization. Password hashes,
 * login identifiers and storage paths are never selected.
 * Since U1 (10 dec 2026, `people.contractor_company_id`), a person assigned to a registered company is personnel of THAT company
 * (its counts and «Personal / contactos»); the session organization keeps the people without company («uso general») and its
 * responsible person. Without U1 everything stays as before (registered companies have no personnel).
 * Since U2 (10 dec 2026, `people.contractor_is_organization`), the session organization (e.g. GRUPO GEREZ) is an option of its
 * own: its personnel are only the people assigned to it plus its responsible person; people without company and without the
 * organization («Sin empresa específica / uso general») are no longer listed there (`general_use` reports how many).
 */
final class ContractorReadRepository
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

    private static function like(string $q): string
    {
        return '%' . strtr($q, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
    }

    /** Whether the C1 migration (table contractor_companies) is applied. The API account has SELECT on the whole schema. */
    public function companiesEnabled(): bool
    {
        return (int) ($this->rows("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='contractor_companies'")[0]['n'] ?? 0) === 1;
    }

    private ?bool $u1 = null;
    private ?bool $u2 = null;

    /** Whether the U2 migration (column people.contractor_is_organization) is applied; it requires U1. */
    public function personnelByOrganization(): bool
    {
        return $this->u2 ??= $this->personnelByCompany()
            && (int) ($this->rows("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='people' AND COLUMN_NAME='contractor_is_organization'")[0]['n'] ?? 0) === 1;
    }

    /** Whether the U1 migration (column people.contractor_company_id) is applied; it requires C1. */
    public function personnelByCompany(): bool
    {
        return $this->u1 ??= (int) ($this->rows("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='people' AND COLUMN_NAME='contractor_company_id'")[0]['n'] ?? 0) === 1;
    }

    /** Contractor companies registered within the organization (C1), same filters and row shape as the session company. */
    private function companies(int $org, array $f): array
    {
        $where = ''; $binds = [$org];
        if ($f['q'] !== '') {
            $l = self::like($f['q']);
            $where .= " AND (c.legal_name LIKE ? ESCAPE '!' OR c.tax_identifier LIKE ? ESCAPE '!' OR c.email LIKE ? ESCAPE '!' OR c.postal_address LIKE ? ESCAPE '!' OR c.phone LIKE ? ESCAPE '!')";
            array_push($binds, $l, $l, $l, $l, $l);
        }
        if ($f['status'] === 'active') {
            $where .= " AND c.status_code='active'";
        } elseif ($f['status'] === 'inactive') {
            $where .= " AND c.status_code<>'active'";
        }
        // U1: people assigned to the company (deleted users are not counted, as in the session organization).
        $people = $this->personnelByCompany() ? <<<'SQL'
                   (SELECT COUNT(*) FROM people x WHERE x.organization_id=c.organization_id AND x.contractor_company_id=c.id AND x.active=1) AS personnel,
                   (SELECT COUNT(*) FROM people x WHERE x.organization_id=c.organization_id AND x.contractor_company_id=c.id AND NOT EXISTS (SELECT 1 FROM users xu WHERE xu.person_id=x.id AND xu.organization_id=x.organization_id AND xu.status_code='deleted')) AS personnel_total,
                   (SELECT COUNT(*) FROM users u JOIN people x ON x.id=u.person_id AND x.organization_id=u.organization_id WHERE u.organization_id=c.organization_id AND x.contractor_company_id=c.id AND u.access_enabled=1 AND u.status_code='active') AS with_access,
            SQL : '0 AS personnel,0 AS personnel_total,0 AS with_access,';
        $rows = $this->rows(<<<SQL
            SELECT c.public_id AS id,c.legal_name,c.tax_identifier,c.phone,c.email,c.postal_address,c.status_code AS status,{$people}
                   (c.logo_file_id IS NOT NULL) AS has_logo,c.updated_at,c.row_version AS version,
                   COALESCE((SELECT f.storage_backend='supplyflow_catalog_private_v1' FROM files f WHERE f.id=c.logo_file_id AND f.organization_id=c.organization_id),0) AS logo_stored
            FROM contractor_companies c WHERE c.organization_id=? {$where} ORDER BY c.legal_name,c.id
            SQL, $binds);
        foreach ($rows as &$r) {
            $r += ['timezone' => null, 'active' => false, 'kind' => 'company', 'responsible' => null,
                'usage' => ['requisitions' => 0, 'purchase_orders' => 0, 'deliveries' => 0, 'invoices' => 0]];
            foreach (['personnel', 'personnel_total', 'with_access'] as $k) {
                $r[$k] = (int) $r[$k];
            }
            $r['has_logo'] = (bool) $r['has_logo'];
            $r['logo_stored'] = (bool) $r['logo_stored'];
            $r['version'] = (int) $r['version'];          // If-Match de PUT /contractors/{id} (row_version, 1 al registrarla)
        }
        unset($r);
        return $rows;
    }

    /** @param array{q:string,status:string} $f */
    public function list(int $org, array $f): array
    {
        $where = ''; $binds = [$org];
        if ($f['q'] !== '') {
            $l = self::like($f['q']);
            $where .= " AND (o.legal_name LIKE ? ESCAPE '!' OR o.tax_identifier LIKE ? ESCAPE '!' OR o.email LIKE ? ESCAPE '!' OR o.postal_address LIKE ? ESCAPE '!' OR o.phone LIKE ? ESCAPE '!')";
            array_push($binds, $l, $l, $l, $l, $l);
        }
        if ($f['status'] === 'active') {
            $where .= " AND o.status_code='active'";
        } elseif ($f['status'] === 'inactive') {
            $where .= " AND o.status_code<>'active'";
        }
        // U1: the session organization keeps the people without company («uso general»); assigned ones count for their company.
        // U2: only the people assigned to the organization itself count for it («uso general» counts for nobody).
        $mine = $this->personnelByOrganization() ? 'contractor_is_organization=1' : 'contractor_company_id IS NULL';
        [$px, $pu] = $this->personnelByCompany() ? [" AND x.{$mine}", " AND EXISTS (SELECT 1 FROM people up WHERE up.id=u.person_id AND up.organization_id=u.organization_id AND up.{$mine})"] : ['', ''];
        $items = $this->rows(<<<SQL
            SELECT o.public_id AS id,o.legal_name,o.tax_identifier,o.phone,o.email,o.postal_address,o.status_code AS status,o.business_timezone AS timezone,
                   (o.logo_file_id IS NOT NULL) AS has_logo,o.updated_at,TIMESTAMPDIFF(MICROSECOND,'2000-01-01 00:00:00',o.updated_at) AS version,
                   COALESCE((SELECT f.storage_backend='supplyflow_catalog_private_v1' FROM files f WHERE f.id=o.logo_file_id AND f.organization_id=o.id),0) AS logo_stored,
                   p.display_name AS responsible_name,p.position_title AS responsible_position,p.email AS responsible_email,p.phone AS responsible_phone,
                   (SELECT COUNT(*) FROM people x WHERE x.organization_id=o.id AND x.active=1{$px}) AS personnel,
                   (SELECT COUNT(*) FROM people x WHERE x.organization_id=o.id{$px} AND NOT EXISTS (SELECT 1 FROM users xu WHERE xu.person_id=x.id AND xu.organization_id=x.organization_id AND xu.status_code='deleted')) AS personnel_total,
                   (SELECT COUNT(*) FROM users u WHERE u.organization_id=o.id AND u.access_enabled=1 AND u.status_code='active'{$pu}) AS with_access,
                   (SELECT COUNT(*) FROM requisitions r JOIN business_entities e ON e.id=r.id AND e.organization_id=r.organization_id WHERE r.organization_id=o.id AND e.archived_at IS NULL) AS requisitions,
                   (SELECT COUNT(DISTINCT po.series_public_id) FROM purchase_orders po WHERE po.organization_id=o.id) AS purchase_orders,
                   (SELECT COUNT(*) FROM deliveries d WHERE d.organization_id=o.id) AS deliveries,
                   (SELECT COUNT(*) FROM invoices i WHERE i.organization_id=o.id AND NOT EXISTS (SELECT 1 FROM business_entities iae WHERE iae.id=i.id AND iae.archived_at IS NOT NULL)) AS invoices
            FROM organizations o
            LEFT JOIN people p ON p.id=o.primary_contact_person_id AND p.organization_id=o.id
            WHERE o.id=? {$where}
            SQL, $binds);
        foreach ($items as &$r) {
            $r['has_logo'] = (bool) $r['has_logo'];
            $r['logo_stored'] = (bool) $r['logo_stored']; // logotipo subido desde SupplyFlow (GET /contractors/{id}/logo); uno importado no se sirve
            $r['version'] = (int) $r['version'];          // If-Match de PUT /contractors/{id}
            $r['active'] = true; // the session organization is the contractor in use for documents and operations
            $r['kind'] = 'organization';
            $r['responsible'] = $r['responsible_name'] === null ? null
                : ['name' => $r['responsible_name'], 'position' => $r['responsible_position'], 'email' => $r['responsible_email'], 'phone' => $r['responsible_phone']];
            unset($r['responsible_name'], $r['responsible_position'], $r['responsible_email'], $r['responsible_phone']);
            foreach (['personnel', 'personnel_total', 'with_access', 'requisitions', 'purchase_orders', 'deliveries', 'invoices'] as $k) {
                $r[$k] = (int) $r[$k];
            }
            $r['usage'] = ['requisitions' => $r['requisitions'], 'purchase_orders' => $r['purchase_orders'], 'deliveries' => $r['deliveries'], 'invoices' => $r['invoices']];
            unset($r['requisitions'], $r['purchase_orders'], $r['deliveries'], $r['invoices']);
        }
        unset($r);
        $self = $this->rows('SELECT public_id,status_code FROM organizations WHERE id=?', [$org])[0] ?? null;
        $enabled = $this->companiesEnabled();
        $count = ['n' => 0, 'active' => 0];
        if ($enabled) {
            $items = array_merge($items, $this->companies($org, $f));
            $count = $this->rows("SELECT COUNT(*) AS n,COALESCE(SUM(status_code='active'),0) AS active FROM contractor_companies WHERE organization_id=?", [$org])[0];
        }
        return ['items' => $items, 'total' => count($items), 'active_id' => $self['public_id'] ?? null, 'companies_enabled' => $enabled,
            'personnel_by_company' => $enabled && $this->personnelByCompany(), 'personnel_by_organization' => $enabled && $this->personnelByOrganization(),
            'summary' => ['companies' => ($self ? 1 : 0) + (int) $count['n'], 'active' => (($self['status_code'] ?? '') === 'active' ? 1 : 0) + (int) $count['active']]];
    }

    /**
     * Personnel / contacts of the contractor: people of the session organization (with U1, those without company plus the
     * responsible person; with U2, only those assigned to the organization plus the responsible person) or, for a registered
     * company (C1), the people assigned to it with U1 (empty list without U1).
     * Null when the id is neither the session organization nor one of its registered companies.
     */
    public function personnel(int $org, string $id): ?array
    {
        $o = $this->rows('SELECT id,public_id,legal_name,primary_contact_person_id FROM organizations WHERE id=? AND public_id=?', [$org, $id])[0] ?? null;
        $u1 = $this->personnelByCompany();
        $select = <<<'SQL'
            SELECT p.public_id AS id,p.display_name AS name,p.position_title AS position,p.email,p.phone,p.active,
                   (u.id IS NOT NULL) AS has_user,COALESCE(u.access_enabled,0) AS access_enabled,u.status_code AS user_status,(p.id<=>?) AS responsible,
                   (SELECT GROUP_CONCAT(DISTINCT ro.name ORDER BY ro.name SEPARATOR ', ') FROM user_roles ur JOIN roles ro ON ro.id=ur.role_id AND ro.organization_id=ur.organization_id
                      WHERE ur.organization_id=u.organization_id AND ur.user_id=u.id) AS roles
            FROM people p LEFT JOIN users u ON u.person_id=p.id AND u.organization_id=p.organization_id
            WHERE p.organization_id=? AND (u.id IS NULL OR u.status_code<>'deleted')
            SQL;
        $order = ' ORDER BY responsible DESC,p.active DESC,p.display_name,p.id LIMIT 500';
        if (! $o) {
            $c = $this->companiesEnabled() ? ($this->rows('SELECT id,public_id,legal_name FROM contractor_companies WHERE organization_id=? AND public_id=?', [$org, $id])[0] ?? null) : null;
            if (! $c) {
                return null;
            }
            // Without U1 a registered company has no personnel of its own in SupplyFlow: empty list, not 404.
            $people = $u1 ? $this->rows($select . ' AND p.contractor_company_id=?' . $order, [null, $org, (int) $c['id']]) : [];
            return ['contractor' => ['id' => $c['public_id'], 'legal_name' => $c['legal_name']], 'items' => $this->bools($people), 'total' => count($people), 'by_company' => $u1];
        }
        $u2 = $this->personnelByOrganization();
        $mine = $u2 ? 'p.contractor_is_organization=1' : 'p.contractor_company_id IS NULL';
        $people = $this->rows($select . ($u1 ? " AND ({$mine} OR p.id<=>?)" : '') . $order,
            $u1 ? [$o['primary_contact_person_id'], $org, $o['primary_contact_person_id']] : [$o['primary_contact_person_id'], $org]);
        $out = ['contractor' => ['id' => $o['public_id'], 'legal_name' => $o['legal_name']], 'items' => $this->bools($people), 'total' => count($people), 'by_company' => $u1, 'by_organization' => $u2];
        if ($u2) {
            // People in «Sin empresa específica / uso general» (not listed here): assign them in Usuarios y roles.
            $out['general_use'] = (int) ($this->rows("SELECT COUNT(*) AS n FROM people p LEFT JOIN users u ON u.person_id=p.id AND u.organization_id=p.organization_id
                WHERE p.organization_id=? AND (u.id IS NULL OR u.status_code<>'deleted') AND p.contractor_company_id IS NULL AND p.contractor_is_organization=0
                AND NOT (p.id<=>?)", [$org, $o['primary_contact_person_id']])[0]['n'] ?? 0);
        }
        return $out;
    }

    /** @param list<array<string,mixed>> $people */
    private function bools(array $people): array
    {
        foreach ($people as &$p) {
            foreach (['active', 'has_user', 'access_enabled', 'responsible'] as $k) {
                $p[$k] = (bool) $p[$k];
            }
        }
        unset($p);
        return $people;
    }
}
