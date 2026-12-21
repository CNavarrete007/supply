<?php

declare(strict_types=1);

namespace App\Libraries;

use CodeIgniter\Database\BaseConnection;
use Config\Database;
use RuntimeException;

/**
 * Campana de notificaciones (lectura, cuenta API con SELECT): notificaciones cuyo destinatario es el usuario en sesión (de flujo y
 * las de sus peticiones, action.*), con el remitente y el documento ligado (tipo, id público y folio) para abrir su módulo. Guardar
 * y marcar como leídas lo hace NotificationWriteRepository (cuenta notifywrite); aquí no se escribe nada.
 *
 * Solo eventos (17 dic 2026): los avisos de pantalla guardados antes (session.*) ya no se muestran ni se cuentan; las filas siguen
 * en MariaDB (no se borra nada). Ver visible().
 *
 * Solo registrar, actualizar y eliminar (21 dic 2026): las notificaciones nuevas llevan su tipo (action.<área>.<create|update|delete>);
 * de las anteriores (action.<área>) solo se muestran y cuentan las de registrar, actualizar y eliminar, reconocidas por el título
 * (ActionNoticeRules::LEGACY_*). Las de acciones de flujo siguen en MariaDB pero no se muestran. Cada elemento trae «kind».
 */
final class NotificationReadRepository
{
    /**
     * Condición SQL de las notificaciones que muestra y cuenta la campana (lista, pulso y resúmenes deben usar la misma). $a = alias de
     * la tabla notifications con punto («n.») cuando la consulta une otras tablas.
     */
    public static function visible(string $a = ''): string
    {
        return "{$a}notification_type NOT LIKE 'session.%' AND ({$a}notification_type NOT LIKE 'action.%' OR {$a}notification_type LIKE 'action.%.%'"
            . " OR ({$a}title REGEXP '" . ActionNoticeRules::LEGACY_CRUD_REGEXP . "' AND {$a}title NOT REGEXP '" . ActionNoticeRules::LEGACY_SILENT_REGEXP . "'))";
    }

    /** Tipo de la notificación para la campana: create | update | delete (las de acción) o null (avisos de flujo). */
    public static function kindOf(string $type, string $title): ?string
    {
        if (! str_starts_with($type, 'action.')) {
            return null;
        }
        $parts = explode('.', $type);
        if (count($parts) >= 3) {
            return array_key_exists($parts[2], ActionNoticeRules::KINDS) ? $parts[2] : null;
        }
        return ActionNoticeRules::legacyKind($title);
    }

    /** Documento ligado a una notificación de petición (action.*) → tabla con su folio (campana en tiempo real, 17 dic 2026). */
    private const FOLIO_TABLES = [
        'requisition' => 'requisitions', 'requisition_change_request' => 'requisition_change_requests', 'customer_quote_version' => 'customer_quote_versions',
        'purchase_order' => 'purchase_orders', 'purchase_order_modification_request' => 'purchase_order_modification_requests', 'goods_receipt' => 'goods_receipts',
        'delivery' => 'deliveries', 'invoice' => 'invoices', 'rfq' => 'rfqs', 'supplier_quote' => 'supplier_quotes', 'service_order' => 'service_orders',
        'review' => 'requisition_reviews',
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
            throw new RuntimeException('NOTIFICATIONS_QUERY_FAILED');
        }
        return $result->getResultArray();
    }

    /**
     * Pulso de la campana (cada 3 s): total, no leídas y la más reciente del usuario en sesión. Una sola consulta sobre el índice
     * (organization_id, recipient_user_id, …); la campana vuelve a pedir la lista solo cuando el pulso cambia.
     * @return array{summary:array{total:int,unread:int},latest:?string}
     */
    public function pulse(int $org, int $user): array
    {
        $c = $this->rows('SELECT COUNT(*) AS total,COALESCE(SUM(is_read=0),0) AS unread,MAX(created_at) AS latest FROM notifications WHERE organization_id=? AND recipient_user_id=? AND ' . self::visible(), [$org, $user])[0] ?? [];
        return ['summary' => ['total' => (int) ($c['total'] ?? 0), 'unread' => (int) ($c['unread'] ?? 0)], 'latest' => $c['latest'] ?? null];
    }

    /**
     * Documento que se liga a la notificación de una petición: el primer id público (en el orden dado) que es un documento con folio
     * de esta organización. Una cotización al cliente se liga a su versión más reciente. Incluye documentos eliminados lógicamente
     * (p. ej. la factura que se acaba de eliminar), porque la llave foránea solo exige que exista.
     * @param list<string> $publicIds
     * @return array{id:int,kind:string,folio:?string}|null
     */
    public function linkFor(int $org, array $publicIds): ?array
    {
        $ids = array_values(array_unique(array_filter($publicIds, static fn ($x) => is_string($x) && preg_match('/^[0-9a-f-]{36}$/D', $x))));
        if ($ids === []) {
            return null;
        }
        $found = [];
        foreach ($this->rows('SELECT id,public_id,entity_kind FROM business_entities WHERE organization_id=? AND public_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')', array_merge([$org], $ids)) as $r) {
            $found[strtolower((string) $r['public_id'])] = ['id' => (int) $r['id'], 'kind' => (string) $r['entity_kind']];
        }
        foreach ($ids as $pid) {
            $e = $found[$pid] ?? null;
            if (! $e) {
                continue;
            }
            if ($e['kind'] === 'customer_quote') {
                $v = $this->rows('SELECT id FROM customer_quote_versions WHERE organization_id=? AND customer_quote_id=? ORDER BY version_number DESC LIMIT 1', [$org, $e['id']])[0] ?? null;
                if (! $v) {
                    continue;
                }
                $e = ['id' => (int) $v['id'], 'kind' => 'customer_quote_version'];
            }
            $table = self::FOLIO_TABLES[$e['kind']] ?? null;
            if ($table === null) {
                continue;
            }
            $folio = $this->rows("SELECT folio FROM {$table} WHERE id=? AND organization_id=?", [$e['id'], $org])[0]['folio'] ?? null;
            return ['id' => $e['id'], 'kind' => $e['kind'], 'folio' => $folio === null ? null : (string) $folio];
        }
        return null;
    }

    /** @param array{status:string,page:int,page_size:int} $f */
    public function mine(int $org, int $user, array $f): array
    {
        $where = 'n.organization_id=? AND n.recipient_user_id=? AND ' . self::visible('n.');
        $binds = [$org, $user];
        $counts = $this->rows("SELECT COUNT(*) AS total,COALESCE(SUM(n.is_read=0),0) AS unread FROM notifications n WHERE {$where}", $binds)[0] ?? [];
        if ($f['status'] === 'unread') {
            $where .= ' AND n.is_read=0';
        }
        $filtered = (int) ($this->rows("SELECT COUNT(*) AS n FROM notifications n WHERE {$where}", $binds)[0]['n'] ?? 0);
        $size = $f['page_size'];
        $on = static fn (string $t, string $a) => " LEFT JOIN {$t} {$a} ON {$a}.id=n.entity_id AND {$a}.organization_id=n.organization_id";
        $items = $this->rows(
            'SELECT n.public_id AS id,n.notification_type AS type,n.title,n.message,n.created_at,n.is_read,n.read_at,sp.display_name AS sender_name,
                    e.entity_kind,e.public_id AS entity_id,
                    COALESCE(po.folio,r.folio,v.folio,f.folio,sq.folio,gr.folio,d.folio,i.folio,so.folio,cr.folio,rv.folio,pm.folio,c.legal_name,s.legal_name) AS entity_folio
             FROM notifications n
             LEFT JOIN users su ON su.id=n.sender_user_id AND su.organization_id=n.organization_id
             LEFT JOIN people sp ON sp.id=su.person_id AND sp.organization_id=su.organization_id
             LEFT JOIN business_entities e ON e.id=n.entity_id AND e.organization_id=n.organization_id'
            . $on('purchase_orders', 'po') . $on('requisitions', 'r') . $on('customer_quote_versions', 'v') . $on('rfqs', 'f') . $on('supplier_quotes', 'sq')
            . $on('goods_receipts', 'gr') . $on('deliveries', 'd') . $on('invoices', 'i') . $on('service_orders', 'so') . $on('requisition_change_requests', 'cr')
            . $on('requisition_reviews', 'rv') . $on('purchase_order_modification_requests', 'pm') . $on('clients', 'c') . $on('suppliers', 's')
            . " WHERE {$where} ORDER BY n.created_at DESC,n.id DESC LIMIT {$size} OFFSET " . (($f['page'] - 1) * $size),
            $binds
        );
        $out = array_map(static fn ($x) => [
            'id' => $x['id'], 'type' => $x['type'], 'kind' => self::kindOf((string) $x['type'], (string) $x['title']), 'title' => $x['title'], 'message' => $x['message'], 'created_at' => $x['created_at'],
            'is_read' => (bool) $x['is_read'], 'read_at' => $x['read_at'], 'sender_name' => $x['sender_name'],
            'entity' => $x['entity_kind'] === null ? null : ['kind' => $x['entity_kind'], 'id' => $x['entity_id'], 'folio' => $x['entity_folio']],
        ], $items);
        return ['items' => $out, 'total' => $filtered, 'page' => $f['page'], 'page_size' => $size,
            'summary' => ['total' => (int) ($counts['total'] ?? 0), 'unread' => (int) ($counts['unread'] ?? 0)]];
    }
}
