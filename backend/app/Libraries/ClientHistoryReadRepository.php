<?php

declare(strict_types=1);

namespace App\Libraries;

use CodeIgniter\Database\BaseConnection;
use Config\Database;
use RuntimeException;

/**
 * Clientes · «¿tiene historial?» antes de la eliminación lógica (16 dic 2026, «Lógica, sin historial»). Con la cuenta API (SELECT)
 * se descubren en information_schema TODAS las llaves foráneas que apuntan a clients(id) y a business_entities(id) y se cuentan
 * las filas que mencionan al cliente; así un documento nuevo que se agregue al esquema también cuenta sin cambiar este código.
 * No son historial las referencias propias del cliente: su ficha (contactos, correos, teléfonos, logotipo), su bitácora, su mapa de
 * importación y el acceso a su portal (claves, sesiones e idempotencia del portal); todo eso se conserva en MariaDB.
 */
final class ClientHistoryReadRepository
{
    private const OWN_REFERENCES = [
        'audit_events.subject_entity_id', 'auth_sessions.client_id', 'clients.id', 'entity_files.entity_id', 'idempotency_keys.actor_client_id',
        'legacy_id_map.target_entity_id', 'party_contact_channels.owner_entity_id', 'party_contacts.owner_entity_id', 'portal_access_tokens.client_id',
    ];
    /** Referencias que siempre existen en este esquema: si no se ven, no se puede afirmar «sin historial». */
    private const REQUIRED = ['requisitions.client_id', 'customer_quotes.client_id', 'invoices.client_id', 'deliveries.client_id'];
    private const LABELS = [
        'requisitions' => 'requisiciones', 'customer_quotes' => 'cotizaciones al cliente', 'customer_quote_decisions' => 'decisiones del cliente sobre cotizaciones',
        'invoices' => 'facturas', 'deliveries' => 'entregas', 'service_orders' => 'servicios operativos', 'projects' => 'proyectos', 'contracts' => 'contratos',
        'signature_evidence' => 'firmas', 'notifications' => 'notificaciones', 'outbox_messages' => 'mensajes pendientes', 'workflow_events' => 'eventos del flujo',
        'requisition_change_commercial_executions' => 'cambios comerciales',
    ];
    private BaseConnection $db;

    public function __construct(?BaseConnection $connection = null)
    {
        $this->db = $connection ?? Database::connect();
        $this->db->initialize();
    }

    private function rows(string $sql, array $binds = []): array
    {
        $result = $this->db->query($sql, $binds);
        if ($result === false) {
            throw new RuntimeException('CLIENT_HISTORY_QUERY_FAILED');
        }
        return $result->getResultArray();
    }

    /** @return array{client_id:int,imported:bool,items:list<array{source:string,label:string,count:int}>}|null */
    public function history(int $org, string $publicId): ?array
    {
        $c = $this->rows("SELECT e.id,e.legacy_id,e.imported_at FROM business_entities e JOIN clients c ON c.id=e.id AND c.organization_id=e.organization_id
            WHERE e.organization_id=? AND e.public_id=? AND e.entity_kind='client' AND e.archived_at IS NULL", [$org, $publicId])[0] ?? null;
        if (! $c) {
            return null;
        }
        $refs = $this->rows("SELECT TABLE_NAME AS t,COLUMN_NAME AS c,REFERENCED_TABLE_NAME AS r FROM information_schema.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IN ('clients','business_entities') AND REFERENCED_COLUMN_NAME='id'
            ORDER BY TABLE_NAME,COLUMN_NAME");
        $parts = [];
        $binds = [];
        $seen = [];
        foreach ($refs as $ref) {
            $src = $ref['t'] . '.' . $ref['c'];
            // business_entities(id) también es la llave primaria de cada documento (requisitions.id, ...): nunca es el cliente.
            if (isset($seen[$src]) || in_array($src, self::OWN_REFERENCES, true) || ($ref['r'] === 'business_entities' && $ref['c'] === 'id')
                || preg_match('/^[a-z0-9_]+\.[a-z0-9_]+$/D', $src) !== 1) {
                continue;
            }
            $seen[$src] = true;
            $parts[] = "SELECT '{$src}' AS src,COUNT(*) AS n FROM `{$ref['t']}` WHERE `{$ref['c']}`=? AND organization_id=?";
            $binds[] = (int) $c['id'];
            $binds[] = $org;
        }
        if (array_diff(self::REQUIRED, array_keys($seen)) !== []) {
            throw new RuntimeException('CLIENT_HISTORY_SCHEMA_UNAVAILABLE'); // nunca «sin historial» por no ver el esquema
        }
        $items = [];
        foreach ($this->rows(implode(' UNION ALL ', $parts), $binds) as $r) {
            if ((int) $r['n'] > 0) {
                $t = explode('.', (string) $r['src'])[0];
                $items[] = ['source' => (string) $r['src'], 'label' => self::LABELS[$t] ?? $t, 'count' => (int) $r['n']];
            }
        }
        return ['client_id' => (int) $c['id'], 'imported' => $c['legacy_id'] !== null || $c['imported_at'] !== null, 'items' => $items];
    }

    /** «requisiciones: 3; facturas: 1» (agrupado por etiqueta). */
    public static function text(array $items): string
    {
        $by = [];
        foreach ($items as $i) {
            $by[$i['label']] = ($by[$i['label']] ?? 0) + (int) $i['count'];
        }
        return implode('; ', array_map(static fn (string $l, int $n): string => "{$l}: {$n}", array_keys($by), array_values($by)));
    }
}
