<?php

declare(strict_types=1);

namespace App\Libraries;

use CodeIgniter\Database\BaseConnection;
use Config\Database;
use RuntimeException;

/**
 * Proveedores · «¿tiene historial?» antes de la eliminación lógica (17 dic 2026, autorizado por el usuario: «Habilitar eliminar»,
 * igual que en Clientes: lógica y solo sin historial). Con la cuenta API (SELECT) se descubren en information_schema TODAS las
 * llaves foráneas que apuntan a suppliers(id) y a business_entities(id) y se cuentan las filas que mencionan al proveedor; así un
 * documento nuevo que se agregue al esquema también cuenta sin cambiar este código. Cuentan como historial las RFQ, cotizaciones
 * del proveedor, adjudicaciones, órdenes de compra, servicios operativos, lotes de abastecimiento y también sus suministros
 * registrados (precios y condiciones del catálogo de Suministros), además de firmas, eventos y mensajes ligados al proveedor.
 * No son historial las referencias propias del proveedor: su ficha (contactos, correos, teléfonos, logotipo), su bitácora y su
 * mapa de importación; todo eso se conserva en MariaDB.
 */
final class SupplierHistoryReadRepository
{
    private const OWN_REFERENCES = [
        'audit_events.subject_entity_id', 'entity_files.entity_id', 'legacy_id_map.target_entity_id', 'party_contact_channels.owner_entity_id',
        'party_contacts.owner_entity_id', 'suppliers.id',
    ];
    /** Referencias que siempre existen en este esquema: si no se ven, no se puede afirmar «sin historial». */
    private const REQUIRED = ['rfqs.supplier_id', 'supplier_quotes.supplier_id', 'awards.supplier_id', 'purchase_orders.supplier_id', 'supplier_offerings.supplier_id'];
    private const LABELS = [
        'rfqs' => 'RFQ', 'supplier_quotes' => 'cotizaciones del proveedor', 'awards' => 'adjudicaciones', 'purchase_orders' => 'órdenes de compra',
        'service_orders' => 'servicios operativos', 'sourcing_lot_suppliers' => 'lotes de abastecimiento', 'supplier_offerings' => 'suministros registrados',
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
            throw new RuntimeException('SUPPLIER_HISTORY_QUERY_FAILED');
        }
        return $result->getResultArray();
    }

    /** @return array{supplier_id:int,imported:bool,items:list<array{source:string,label:string,count:int}>}|null */
    public function history(int $org, string $publicId): ?array
    {
        $s = $this->rows("SELECT e.id,e.legacy_id,e.imported_at FROM business_entities e JOIN suppliers s ON s.id=e.id AND s.organization_id=e.organization_id
            WHERE e.organization_id=? AND e.public_id=? AND e.entity_kind='supplier' AND e.archived_at IS NULL", [$org, $publicId])[0] ?? null;
        if (! $s) {
            return null;
        }
        $refs = $this->rows("SELECT TABLE_NAME AS t,COLUMN_NAME AS c,REFERENCED_TABLE_NAME AS r FROM information_schema.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IN ('suppliers','business_entities') AND REFERENCED_COLUMN_NAME='id'
            ORDER BY TABLE_NAME,COLUMN_NAME");
        $parts = [];
        $binds = [];
        $seen = [];
        foreach ($refs as $ref) {
            $src = $ref['t'] . '.' . $ref['c'];
            // business_entities(id) también es la llave primaria de cada documento (rfqs.id, ...): nunca es el proveedor.
            if (isset($seen[$src]) || in_array($src, self::OWN_REFERENCES, true) || ($ref['r'] === 'business_entities' && $ref['c'] === 'id')
                || preg_match('/^[a-z0-9_]+\.[a-z0-9_]+$/D', $src) !== 1) {
                continue;
            }
            $seen[$src] = true;
            $parts[] = "SELECT '{$src}' AS src,COUNT(*) AS n FROM `{$ref['t']}` WHERE `{$ref['c']}`=? AND organization_id=?";
            $binds[] = (int) $s['id'];
            $binds[] = $org;
        }
        if (array_diff(self::REQUIRED, array_keys($seen)) !== []) {
            throw new RuntimeException('SUPPLIER_HISTORY_SCHEMA_UNAVAILABLE'); // nunca «sin historial» por no ver el esquema
        }
        $items = [];
        foreach ($this->rows(implode(' UNION ALL ', $parts), $binds) as $r) {
            if ((int) $r['n'] > 0) {
                $t = explode('.', (string) $r['src'])[0];
                $items[] = ['source' => (string) $r['src'], 'label' => self::LABELS[$t] ?? $t, 'count' => (int) $r['n']];
            }
        }
        return ['supplier_id' => (int) $s['id'], 'imported' => $s['legacy_id'] !== null || $s['imported_at'] !== null, 'items' => $items];
    }
}
