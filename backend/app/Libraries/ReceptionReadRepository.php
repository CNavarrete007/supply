<?php

declare(strict_types=1);

namespace App\Libraries;

use CodeIgniter\Database\BaseConnection;
use Config\Database;
use RuntimeException;

/**
 * Recepción y Entrega · read-only queries (API account, schema SELECT). Registering receipts and deliveries is done by
 * ReceptionWriteRepository (account receptionwrite). Evidence files are listed by metadata (no storage key).
 *
 * Rules (documented in docs/frontend/MAPA_MODULOS_CONECTADOS.md):
 * - Receipt progress: legacy header receipts keep their recorded percent; line-item receipts = received / ordered quantity.
 *   A PO series' progress is the max of its legacy percents and the cumulative ACCEPTED (received − rejected) line-item percent
 *   against the current version: rejected units stay pending until replaced (same rule as the per-line receipt write).
 * - Images captured in SupplyFlow (receipt/delivery photos and delivery signatures) are served by file() from the private
 *   reception storage, only for the record they belong to; imported images are listed by metadata only.
 * - Receipt acceptance: the latest delivery linked to the receipt; without one, the legacy acceptance captured in the
 *   receipt (Apps Script "clientAccept").
 * - Ready to invoice mirrors stage 6 of the Apps Script matrix: every current, non-cancelled PO of the requisition is
 *   received at 100 % with accepted delivery, and the requisition has no non-cancelled invoice.
 * - Invoiceable (partial billing authorized by the user, 9 Dec 2026): ready, or at least one delivery accepted by the client
 *   (a non-cancelled delivery format with items of the requisition, or the accepted delivery/legacy acceptance of one of its
 *   POs). Invoicing before stage 6 is complete is recorded as «recepción parcial» in the invoice history.
 */
final class ReceptionReadRepository
{
    private const CANCELLED = "LOWER(COALESCE(po.legacy_status,po.operational_status,'')) IN ('cancelada','sustituida','cancelled','superseded')";
    private const LATEST = 'NOT EXISTS (SELECT 1 FROM purchase_orders nx WHERE nx.organization_id=po.organization_id AND nx.series_public_id=po.series_public_id AND nx.version_number>po.version_number)';
    private const ACCEPTED = '/^(accepted|aceptad)/i';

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
            throw new RuntimeException('RECEPTION_QUERY_FAILED');
        }
        return $result->getResultArray();
    }

    private static function like(string $v): string
    {
        return '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $v) . '%';
    }

    /** Name from a JSON person snapshot (object with a name-like key, or a JSON string). */
    private static function snapName(string $col): string
    {
        return "(CASE WHEN {$col} IS NULL OR NOT JSON_VALID({$col}) THEN NULL WHEN JSON_TYPE({$col})='STRING' THEN JSON_UNQUOTE({$col}) ELSE COALESCE(JSON_VALUE({$col},'$.name'),JSON_VALUE({$col},'$.nombre'),JSON_VALUE({$col},'$.displayName'),JSON_VALUE({$col},'$.fullName'),JSON_VALUE({$col},'$.full_name')) END)";
    }

    /** Position / job title inside a signer snapshot (JSON object); NULL when absent. */
    private static function snapPosition(string $col): string
    {
        return "(CASE WHEN {$col} IS NULL OR NOT JSON_VALID({$col}) OR JSON_TYPE({$col})<>'OBJECT' THEN NULL ELSE COALESCE(JSON_VALUE({$col},'$.position'),JSON_VALUE({$col},'$.puesto'),JSON_VALUE({$col},'$.cargo'),JSON_VALUE({$col},'$.title'),JSON_VALUE({$col},'$.jobTitle')) END)";
    }

    /** Photos linked to an entity (file roles such as deliveryPhoto / receiptPhoto / foto). */
    private static function photoCount(string $alias): string
    {
        return "(SELECT COUNT(*) FROM entity_files ef WHERE ef.organization_id={$alias}.organization_id AND ef.entity_id={$alias}.id AND (LOWER(ef.file_role) LIKE '%photo%' OR LOWER(ef.file_role) LIKE '%foto%'))";
    }

    private static function legacyAccept(string $alias = 'gr'): string
    {
        return "(CASE WHEN {$alias}.legacy_delivery_snapshot IS NOT NULL AND JSON_VALID({$alias}.legacy_delivery_snapshot) THEN NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT({$alias}.legacy_delivery_snapshot,'$.clientAccept'))),'') END)";
    }

    public static function isAccepted(?string $v): bool
    {
        return $v !== null && preg_match(self::ACCEPTED, trim($v)) === 1;
    }

    private static function num(array &$rows, array $ints, array $floats = []): void
    {
        foreach ($rows as &$r) {
            foreach ($ints as $k) {
                $r[$k] = $r[$k] === null ? null : (int) $r[$k];
            }
            foreach ($floats as $k) {
                $r[$k] = $r[$k] === null ? null : round((float) $r[$k], 2);
            }
        }
        unset($r);
    }

    /** Receipts with effective progress and acceptance. */
    private function receiptRows(int $org, string $where = '', array $binds = []): array
    {
        $accept = self::legacyAccept();
        $photos = self::photoCount('gr');
        $rows = $this->rows(<<<SQL
            SELECT e.public_id AS id,gr.id AS db_id,gr.folio,gr.receipt_date AS date,gr.capture_grain,gr.status_code AS status,gr.legacy_type,
                   gr.legacy_received_percent,gr.quality_result,gr.documentation_result,gr.notes,{$accept} AS legacy_acceptance,
                   po.id AS po_db_id,pe.public_id AS po_id,po.folio AS po_folio,po.version_number AS po_version,po.series_public_id AS series_id,
                   s.legal_name AS supplier_name,
                   (SELECT GROUP_CONCAT(DISTINCT r.folio ORDER BY r.folio SEPARATOR ', ') FROM purchase_order_requisitions pr JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id WHERE pr.organization_id=gr.organization_id AND pr.purchase_order_id=gr.purchase_order_id) AS requisitions,
                   (SELECT GROUP_CONCAT(DISTINCT c.legal_name ORDER BY c.legal_name SEPARATOR ', ') FROM purchase_order_requisitions pr JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id WHERE pr.organization_id=gr.organization_id AND pr.purchase_order_id=gr.purchase_order_id) AS client_name,
                   (SELECT COUNT(*) FROM goods_receipt_items gi WHERE gi.organization_id=gr.organization_id AND gi.goods_receipt_id=gr.id) AS item_count,
                   (SELECT SUM(gi.received_quantity) FROM goods_receipt_items gi WHERE gi.organization_id=gr.organization_id AND gi.goods_receipt_id=gr.id) AS received_qty,
                   (SELECT SUM(gi.rejected_quantity) FROM goods_receipt_items gi WHERE gi.organization_id=gr.organization_id AND gi.goods_receipt_id=gr.id) AS rejected_qty,
                   (SELECT SUM(pi.quantity) FROM purchase_order_items pi WHERE pi.organization_id=gr.organization_id AND pi.purchase_order_id=gr.purchase_order_id) AS ordered_qty,
                   (SELECT SUM(pi.quantity) FROM purchase_order_items pi WHERE pi.organization_id=gr.organization_id AND pi.purchase_order_id=gr.purchase_order_id AND pi.line_status='active') AS ordered_active,
                   (SELECT SUM(gi.received_quantity-gi.rejected_quantity) FROM goods_receipt_items gi JOIN goods_receipts g2 ON g2.id=gi.goods_receipt_id AND g2.organization_id=gi.organization_id
                     WHERE gi.organization_id=gr.organization_id AND g2.id<=gr.id AND g2.purchase_order_id IN (SELECT s2.id FROM purchase_orders s2 WHERE s2.organization_id=po.organization_id AND s2.series_public_id=po.series_public_id)) AS accepted_cumulative,
                   (SELECT COUNT(*) FROM entity_files ef WHERE ef.organization_id=gr.organization_id AND ef.entity_id=gr.id) AS file_count,
                   (SELECT COUNT(*) FROM signature_evidence sg WHERE sg.organization_id=gr.organization_id AND sg.entity_id=gr.id) AS signature_count,
                   (SELECT COUNT(DISTINCT ds.delivery_id) FROM delivery_sources ds WHERE ds.organization_id=gr.organization_id AND ds.goods_receipt_id=gr.id) AS delivery_count,
                   {$photos} AS photo_count,
                   (SELECT d.delivery_type FROM delivery_sources ds JOIN deliveries d ON d.id=ds.delivery_id AND d.organization_id=ds.organization_id WHERE ds.organization_id=gr.organization_id AND ds.goods_receipt_id=gr.id ORDER BY d.delivery_date DESC,d.id DESC LIMIT 1) AS delivery_type,
                   (SELECT (d.locked_at IS NOT NULL OR COALESCE(d.legacy_locked,0)=1) FROM delivery_sources ds JOIN deliveries d ON d.id=ds.delivery_id AND d.organization_id=ds.organization_id WHERE ds.organization_id=gr.organization_id AND ds.goods_receipt_id=gr.id ORDER BY d.delivery_date DESC,d.id DESC LIMIT 1) AS delivery_locked,
                   (SELECT MIN(ce.public_id) FROM purchase_order_requisitions pr JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id JOIN business_entities ce ON ce.id=r.client_id AND ce.organization_id=r.organization_id WHERE pr.organization_id=gr.organization_id AND pr.purchase_order_id=gr.purchase_order_id) AS client_id,
                   (SELECT d.acceptance_status FROM delivery_sources ds JOIN deliveries d ON d.id=ds.delivery_id AND d.organization_id=ds.organization_id WHERE ds.organization_id=gr.organization_id AND ds.goods_receipt_id=gr.id ORDER BY d.delivery_date DESC,d.id DESC LIMIT 1) AS delivery_acceptance
            FROM goods_receipts gr
            JOIN business_entities e ON e.id=gr.id AND e.organization_id=gr.organization_id
            JOIN purchase_orders po ON po.id=gr.purchase_order_id AND po.organization_id=gr.organization_id
            JOIN business_entities pe ON pe.id=po.id AND pe.organization_id=po.organization_id
            JOIN suppliers s ON s.id=po.supplier_id AND s.organization_id=po.organization_id
            WHERE gr.organization_id=? AND e.archived_at IS NULL {$where}
            ORDER BY gr.receipt_date DESC,gr.id DESC
            SQL, array_merge([$org], $binds));
        // Per-line receipts: cumulative accepted (received − rejected) of the PO series up to this receipt, over the active lines of
        // its PO — the same figure the write returns as received_percent and the same meaning as the legacy "% recibido".
        foreach ($rows as &$r) {
            $r['received_percent'] = $r['legacy_received_percent'] !== null ? round((float) $r['legacy_received_percent'], 2)
                : ($r['capture_grain'] === 'line_items' && (float) $r['ordered_active'] > 0 ? round(min(100, 100 * max(0, (float) $r['accepted_cumulative']) / (float) $r['ordered_active']), 2) : null);
            $r['acceptance'] = $r['delivery_acceptance'] ?? $r['legacy_acceptance'];
            $r['delivery_locked'] = $r['delivery_locked'] === null ? null : (bool) $r['delivery_locked'];
            $r['acceptance_source'] = $r['delivery_acceptance'] !== null ? 'delivery' : ($r['legacy_acceptance'] !== null ? 'legacy_receipt' : null);
            $r['pending_reasons'] = array_values(array_filter([
                $r['received_percent'] === null ? 'progress_unknown' : ($r['received_percent'] < 100 ? 'partial' : null),
                (float) $r['rejected_qty'] > 0 ? 'rejected' : null,
                $r['quality_result'] !== null && preg_match('/^(conforme|conformant|according)$/i', trim($r['quality_result'])) !== 1 ? 'quality' : null,
                $r['documentation_result'] !== null && preg_match('/^(completa|complete)$/i', trim($r['documentation_result'])) !== 1 ? 'documentation' : null,
            ]));
        }
        unset($r);
        foreach ($rows as &$r) {
            unset($r['ordered_active'], $r['accepted_cumulative']);
        }
        unset($r);
        self::num($rows, ['po_version', 'item_count', 'file_count', 'signature_count', 'delivery_count', 'photo_count'], ['received_qty', 'rejected_qty', 'ordered_qty']);
        return $rows;
    }

    private function deliveryRows(int $org, string $where = '', array $binds = []): array
    {
        $by = self::snapName('d.delivered_by_snapshot');
        $to = self::snapName('d.received_by_snapshot');
        $byPos = self::snapPosition('d.delivered_by_snapshot');
        $toPos = self::snapPosition('d.received_by_snapshot');
        $photos = self::photoCount('d');
        $rows = $this->rows(<<<SQL
            SELECT e.public_id AS id,d.id AS db_id,d.folio,d.delivery_date AS date,d.control_reference,d.delivery_type,d.acceptance_status,d.status_code AS status,
                   d.legacy_status,d.delivery_place,{$by} AS delivered_by,{$to} AS received_by,{$byPos} AS delivered_by_position,{$toPos} AS received_by_position,d.evidence_text,d.notes,{$photos} AS photo_count,
                   (d.locked_at IS NOT NULL OR COALESCE(d.legacy_locked,0)=1) AS locked,c.legal_name AS client_name,ce.public_id AS client_id,
                   (SELECT GROUP_CONCAT(DISTINCT po.folio ORDER BY po.folio SEPARATOR ', ') FROM delivery_sources ds JOIN purchase_orders po ON po.id=ds.purchase_order_id AND po.organization_id=ds.organization_id WHERE ds.organization_id=d.organization_id AND ds.delivery_id=d.id) AS po_folios,
                   (SELECT GROUP_CONCAT(DISTINCT gr.folio ORDER BY gr.folio SEPARATOR ', ') FROM delivery_sources ds JOIN goods_receipts gr ON gr.id=ds.goods_receipt_id AND gr.organization_id=ds.organization_id WHERE ds.organization_id=d.organization_id AND ds.delivery_id=d.id) AS receipt_folios,
                   (SELECT GROUP_CONCAT(DISTINCT r.folio ORDER BY r.folio SEPARATOR ', ') FROM delivery_items di JOIN requisitions r ON r.id=di.requisition_id AND r.organization_id=di.organization_id WHERE di.organization_id=d.organization_id AND di.delivery_id=d.id) AS requisitions,
                   (SELECT COUNT(*) FROM delivery_items di WHERE di.organization_id=d.organization_id AND di.delivery_id=d.id) AS item_count,
                   (SELECT SUM(di.delivery_quantity) FROM delivery_items di WHERE di.organization_id=d.organization_id AND di.delivery_id=d.id) AS delivered_qty,
                   (SELECT COUNT(*) FROM entity_files ef WHERE ef.organization_id=d.organization_id AND ef.entity_id=d.id) AS file_count,
                   (SELECT COUNT(*) FROM signature_evidence sg WHERE sg.organization_id=d.organization_id AND sg.entity_id=d.id) AS signature_count,
                   (SELECT LOWER(HEX(sg.document_sha256)) FROM signature_evidence sg WHERE sg.organization_id=d.organization_id AND sg.entity_id=d.id AND sg.document_sha256 IS NOT NULL ORDER BY sg.signed_at DESC,sg.id DESC LIMIT 1) AS document_sha256
            FROM deliveries d
            JOIN business_entities e ON e.id=d.id AND e.organization_id=d.organization_id
            JOIN clients c ON c.id=d.client_id AND c.organization_id=d.organization_id
            JOIN business_entities ce ON ce.id=c.id AND ce.organization_id=c.organization_id
            WHERE d.organization_id=? AND e.archived_at IS NULL {$where}
            ORDER BY d.delivery_date DESC,d.id DESC
            SQL, array_merge([$org], $binds));
        foreach ($rows as &$r) {
            $r['locked'] = (bool) $r['locked'];
        }
        unset($r);
        self::num($rows, ['item_count', 'file_count', 'signature_count', 'photo_count'], ['delivered_qty']);
        return $rows;
    }

    /** Matrix: receipts and deliveries in one list (newest first), filtered by kind, client and text. */
    public function matrix(int $org, array $f): array
    {
        $rw = ''; $rb = []; $dw = ''; $db = [];
        if ($f['client'] !== 'all') {
            $rw .= ' AND EXISTS (SELECT 1 FROM purchase_order_requisitions pr JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id JOIN business_entities ce ON ce.id=r.client_id AND ce.organization_id=r.organization_id WHERE pr.organization_id=gr.organization_id AND pr.purchase_order_id=gr.purchase_order_id AND ce.public_id=?)';
            $rb[] = $f['client'];
            $dw .= ' AND ce.public_id=?';
            $db[] = $f['client'];
        }
        if ($f['q'] !== '') {
            $l = self::like($f['q']);
            $rw .= " AND (gr.folio LIKE ? ESCAPE '!' OR po.folio LIKE ? ESCAPE '!' OR s.legal_name LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM purchase_order_requisitions pr JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id WHERE pr.organization_id=gr.organization_id AND pr.purchase_order_id=gr.purchase_order_id AND (r.folio LIKE ? ESCAPE '!' OR c.legal_name LIKE ? ESCAPE '!')))";
            array_push($rb, $l, $l, $l, $l, $l);
            $dw .= " AND (d.folio LIKE ? ESCAPE '!' OR d.control_reference LIKE ? ESCAPE '!' OR c.legal_name LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM delivery_sources ds JOIN purchase_orders po ON po.id=ds.purchase_order_id AND po.organization_id=ds.organization_id LEFT JOIN goods_receipts gr ON gr.id=ds.goods_receipt_id AND gr.organization_id=ds.organization_id WHERE ds.organization_id=d.organization_id AND ds.delivery_id=d.id AND (po.folio LIKE ? ESCAPE '!' OR gr.folio LIKE ? ESCAPE '!')) OR EXISTS (SELECT 1 FROM delivery_items di JOIN requisitions r ON r.id=di.requisition_id AND r.organization_id=di.organization_id WHERE di.organization_id=d.organization_id AND di.delivery_id=d.id AND r.folio LIKE ? ESCAPE '!'))";
            array_push($db, $l, $l, $l, $l, $l, $l);
        }
        $receipts = $f['kind'] === 'delivery' ? [] : array_map(static fn ($r) => ['kind' => 'receipt'] + $r, $this->receiptRows($org, $rw, $rb));
        $deliveries = $f['kind'] === 'receipt' ? [] : array_map(static fn ($r) => ['kind' => 'delivery'] + $r, $this->deliveryRows($org, $dw, $db));
        $all = array_merge($receipts, $deliveries);
        usort($all, static fn ($a, $b) => [(string) $b['date'], $b['db_id']] <=> [(string) $a['date'], $a['db_id']]);
        foreach ($all as &$r) {
            unset($r['db_id'], $r['po_db_id']);
        }
        unset($r);
        $size = $f['page_size'];
        return [
            'items' => array_slice($all, ($f['page'] - 1) * $size, $size),
            'total' => count($all), 'page' => $f['page'], 'page_size' => $size,
            'summary' => ['receipts' => count($receipts), 'deliveries' => count($deliveries), 'clients' => $this->clientCards($org)],
        ];
    }

    private function clientCards(int $org): array
    {
        $rows = $this->rows(<<<'SQL'
            SELECT ce.public_id AS id,c.legal_name AS name,
              (SELECT COUNT(DISTINCT gr.id) FROM goods_receipts gr JOIN purchase_order_requisitions pr ON pr.purchase_order_id=gr.purchase_order_id AND pr.organization_id=gr.organization_id JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id WHERE gr.organization_id=c.organization_id AND r.client_id=c.id) AS receipts,
              (SELECT COUNT(*) FROM deliveries d WHERE d.organization_id=c.organization_id AND d.client_id=c.id) AS deliveries
            FROM clients c JOIN business_entities ce ON ce.id=c.id AND ce.organization_id=c.organization_id
            WHERE c.organization_id=? AND ce.archived_at IS NULL
            HAVING receipts>0 OR deliveries>0 ORDER BY c.legal_name
            SQL, [$org]);
        self::num($rows, ['receipts', 'deliveries']);
        return $rows;
    }

    /** Current, non-cancelled POs with their reception progress across the series (card 1). */
    public function orders(int $org, array $f): array
    {
        $rows = $this->orderRows($org, $f['q']);
        $counts = ['pending' => 0, 'partial' => 0, 'complete' => 0];
        foreach ($rows as $r) {
            $counts[$r['reception']]++;
        }
        if ($f['status'] !== 'all') {
            $rows = array_values(array_filter($rows, static fn ($r) => $r['reception'] === $f['status']));
        }
        $size = $f['page_size'];
        $page = array_map(static function ($r) { unset($r['db_id']); return $r; }, array_slice($rows, ($f['page'] - 1) * $size, $size));
        return ['items' => $page, 'total' => count($rows), 'page' => $f['page'], 'page_size' => $size, 'summary' => $counts];
    }

    private function orderRows(int $org, string $q = ''): array
    {
        $where = '';
        $binds = [$org];
        if ($q !== '') {
            $l = self::like($q);
            $where = " AND (po.folio LIKE ? ESCAPE '!' OR s.legal_name LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM purchase_order_requisitions pr JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id WHERE pr.organization_id=po.organization_id AND pr.purchase_order_id=po.id AND (r.folio LIKE ? ESCAPE '!' OR c.legal_name LIKE ? ESCAPE '!')))";
            array_push($binds, $l, $l, $l, $l);
        }
        $series = '(SELECT s2.id FROM purchase_orders s2 WHERE s2.organization_id=po.organization_id AND s2.series_public_id=po.series_public_id)';
        $state = PurchaseOrderReadRepository::STATE;
        $rows = $this->rows(<<<SQL
            SELECT e.public_id AS id,po.id AS db_id,po.folio,po.version_number,po.commitment_date,po.series_public_id AS series_id,s.legal_name AS supplier_name,po.currency_code AS currency,po.total_amount,
                   (SELECT GROUP_CONCAT(DISTINCT r.folio ORDER BY r.folio SEPARATOR ', ') FROM purchase_order_requisitions pr JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id WHERE pr.organization_id=po.organization_id AND pr.purchase_order_id=po.id) AS requisitions,
                   (SELECT GROUP_CONCAT(DISTINCT c.legal_name ORDER BY c.legal_name SEPARATOR ', ') FROM purchase_order_requisitions pr JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id WHERE pr.organization_id=po.organization_id AND pr.purchase_order_id=po.id) AS client_name,
                   (SELECT COUNT(*) FROM goods_receipts gr WHERE gr.organization_id=po.organization_id AND gr.purchase_order_id IN {$series}) AS receipt_count,
                   (SELECT MAX(gr.legacy_received_percent) FROM goods_receipts gr WHERE gr.organization_id=po.organization_id AND gr.purchase_order_id IN {$series}) AS legacy_percent,
                   (SELECT SUM(gi.received_quantity-gi.rejected_quantity) FROM goods_receipt_items gi JOIN goods_receipts gr ON gr.id=gi.goods_receipt_id AND gr.organization_id=gi.organization_id WHERE gi.organization_id=po.organization_id AND gr.purchase_order_id IN {$series}) AS line_received,
                   (SELECT COUNT(*) FROM goods_receipts gr WHERE gr.organization_id=po.organization_id AND gr.purchase_order_id IN {$series} AND gr.capture_grain='legacy_header_only') AS header_receipts,
                   (po.approval_status IN ('approved','authorized_legacy') OR po.authorized_at IS NOT NULL OR {$state} IN ('issued','sent','accepted','partially_received','received')) AS authorized,
                   (SELECT SUM(pi.quantity) FROM purchase_order_items pi WHERE pi.organization_id=po.organization_id AND pi.purchase_order_id=po.id) AS ordered_qty
            FROM purchase_orders po
            JOIN business_entities e ON e.id=po.id AND e.organization_id=po.organization_id
            JOIN suppliers s ON s.id=po.supplier_id AND s.organization_id=po.organization_id
            WHERE po.organization_id=? AND e.archived_at IS NULL AND {$this->latest()} AND NOT {$this->cancelled()} {$where}
            ORDER BY po.order_date DESC,po.id DESC
            SQL, $binds);
        foreach ($rows as &$r) {
            $line = $r['line_received'] !== null && (float) $r['ordered_qty'] > 0 ? 100 * (float) $r['line_received'] / (float) $r['ordered_qty'] : null;
            $vals = array_filter([$r['legacy_percent'] === null ? null : (float) $r['legacy_percent'], $line], static fn ($v) => $v !== null);
            $r['received_percent'] = $vals ? round(max($vals), 2) : ((int) $r['receipt_count'] > 0 ? null : 0.0);
            $r['reception'] = (int) $r['receipt_count'] === 0 ? 'pending' : ($r['received_percent'] !== null && $r['received_percent'] >= 100 ? 'complete' : 'partial');
            $r['authorized'] = (bool) $r['authorized'];
            $r['header_receipts'] = (int) $r['header_receipts'];
            unset($r['legacy_percent'], $r['line_received']);
        }
        unset($r);
        self::num($rows, ['version_number', 'receipt_count'], ['ordered_qty', 'total_amount']);
        return $rows;
    }

    private function latest(): string { return self::LATEST; }
    private function cancelled(): string { return self::CANCELLED; }

    /**
     * Card 2 "Formato de entrega al cliente" (read-only). client=all → clients with received material (current, non-cancelled
     * POs with at least one receipt). client=<uuid> → its requisitions with, per requisition item: requested, received
     * (accepted = received − rejected on line receipts, matched by line number as in order(); header-only historical receipts
     * count their % of the ordered quantity), already delivered (non-cancelled deliveries) and the available balance.
     * PO lines map to requisition items through purchase_order_line_sources, else by line number. `deliveries` lists the
     * delivery formats already recorded per requisition (cancelled ones flagged; they do not reduce the balance).
     */
    public function deliverable(int $org, array $f): array
    {
        $latest = self::LATEST; $cancelled = self::CANCELLED;
        $withReceipt = "EXISTS (SELECT 1 FROM goods_receipts gr JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id WHERE gr.organization_id=po.organization_id AND s2.series_public_id=po.series_public_id)";
        $clients = $this->rows(<<<SQL
            SELECT ce.public_id AS id,c.legal_name AS name,COUNT(DISTINCT r.id) AS requisitions
            FROM purchase_order_requisitions pr
            JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id
            JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id
            JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id
            JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id
            JOIN business_entities ce ON ce.id=c.id AND ce.organization_id=c.organization_id
            WHERE pr.organization_id=? AND re.archived_at IS NULL AND {$latest} AND NOT {$cancelled} AND {$withReceipt}
            GROUP BY ce.public_id,c.legal_name ORDER BY c.legal_name
            SQL, [$org]);
        self::num($clients, ['requisitions']);
        if ($f['client'] === 'all') {
            return ['clients' => $clients, 'client' => null, 'requisitions' => []];
        }
        $reqs = $this->rows(<<<SQL
            SELECT r.id AS db_id,re.public_id AS id,r.folio,r.project_reference_snapshot AS project,r.client_reference,c.legal_name AS client_name,
              (SELECT GROUP_CONCAT(DISTINCT po.folio ORDER BY po.folio SEPARATOR ', ') FROM purchase_order_requisitions pr JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id
                 WHERE pr.organization_id=r.organization_id AND pr.requisition_id=r.id AND {$latest} AND NOT {$cancelled}) AS purchase_orders
            FROM requisitions r
            JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id
            JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id
            JOIN business_entities ce ON ce.id=c.id AND ce.organization_id=c.organization_id
            WHERE r.organization_id=? AND ce.public_id=? AND re.archived_at IS NULL
              AND EXISTS (SELECT 1 FROM purchase_order_requisitions pr JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id
                          WHERE pr.organization_id=r.organization_id AND pr.requisition_id=r.id AND {$latest} AND NOT {$cancelled} AND {$withReceipt})
            ORDER BY r.folio LIMIT 200
            SQL, [$org, $f['client']]);
        if ($reqs === []) {
            return ['clients' => $clients, 'client' => $f['client'], 'requisitions' => []];
        }
        $ids = array_map(static fn ($r) => (int) $r['db_id'], $reqs);
        $in = implode(',', array_fill(0, count($ids), '?'));
        $items = $this->rows("SELECT ri.id,ri.public_id,ri.requisition_id,ri.line_number,ri.description,ri.unit_label,ri.quantity FROM requisition_items ri WHERE ri.organization_id=? AND ri.requisition_id IN ({$in}) AND ri.cancelled_at IS NULL ORDER BY ri.requisition_id,ri.line_number,ri.id", [$org, ...$ids]);
        $lines = $this->rows(<<<SQL
            SELECT pr.requisition_id,po.folio,pi.id AS pi_id,pi.line_number,pi.description,pi.quantity,
              (SELECT SUM(gi.received_quantity-COALESCE(gi.rejected_quantity,0)) FROM goods_receipt_items gi JOIN goods_receipts gr ON gr.id=gi.goods_receipt_id AND gr.organization_id=gi.organization_id
                 JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id WHERE gi.organization_id=pi.organization_id AND s2.series_public_id=po.series_public_id AND gi.line_number=pi.line_number) AS accepted,
              (SELECT MAX(gr.legacy_received_percent) FROM goods_receipts gr JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id
                 WHERE gr.organization_id=po.organization_id AND s2.series_public_id=po.series_public_id AND gr.capture_grain='legacy_header_only') AS legacy_pct,
              (SELECT ls.requisition_item_id FROM purchase_order_line_sources ls WHERE ls.organization_id=pi.organization_id AND ls.purchase_order_item_id=pi.id AND ls.requisition_id=pr.requisition_id ORDER BY ls.source_ordinal LIMIT 1) AS src_item
            FROM purchase_order_requisitions pr
            JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id
            JOIN purchase_order_items pi ON pi.purchase_order_id=po.id AND pi.organization_id=po.organization_id
            WHERE pr.organization_id=? AND pr.requisition_id IN ({$in}) AND {$latest} AND NOT {$cancelled}
            ORDER BY po.folio,pi.line_number
            SQL, [$org, ...$ids]);
        $delivered = [];
        foreach ($this->rows("SELECT di.requisition_item_id,SUM(di.delivery_quantity) AS q FROM delivery_items di JOIN deliveries d ON d.id=di.delivery_id AND d.organization_id=di.organization_id"
            . " WHERE di.organization_id=? AND di.requisition_id IN ({$in}) AND LOWER(COALESCE(d.legacy_status,d.status_code,'')) NOT IN ('cancelada','cancelled') GROUP BY di.requisition_item_id", [$org, ...$ids]) as $d) {
            $delivered[(int) $d['requisition_item_id']] = (float) $d['q'];
        }
        $deliveries = [];
        foreach ($this->rows(<<<SQL
            SELECT DISTINCT di.requisition_id,e.public_id AS id,d.id AS db_id,d.folio,d.delivery_date AS date,d.acceptance_status,COALESCE(d.status_code,d.legacy_status) AS status,
                   (d.locked_at IS NOT NULL OR COALESCE(d.legacy_locked,0)=1) AS locked,
                   LOWER(COALESCE(d.legacy_status,d.status_code,'')) IN ('cancelada','cancelled') AS cancelled
            FROM delivery_items di JOIN deliveries d ON d.id=di.delivery_id AND d.organization_id=di.organization_id
            JOIN business_entities e ON e.id=d.id AND e.organization_id=d.organization_id
            WHERE di.organization_id=? AND di.requisition_id IN ({$in}) AND e.archived_at IS NULL
            ORDER BY d.delivery_date,d.id
            SQL, [$org, ...$ids]) as $d) {
            $deliveries[(int) $d['requisition_id']][] = ['id' => $d['id'], 'folio' => $d['folio'], 'date' => $d['date'], 'acceptance_status' => $d['acceptance_status'], 'status' => $d['status'], 'locked' => (bool) $d['locked'], 'cancelled' => (bool) $d['cancelled']];
        }
        $byReq = [];
        foreach ($items as $it) {
            $byReq[(int) $it['requisition_id']][] = $it;
        }
        $received = []; $folios = [];
        foreach ($lines as $l) {
            $rid = (int) $l['requisition_id'];
            $target = $l['src_item'] !== null ? (int) $l['src_item'] : null;
            if ($target === null) {
                foreach ($byReq[$rid] ?? [] as $it) {
                    if ((int) $it['line_number'] === (int) $l['line_number']) { $target = (int) $it['id']; break; }
                }
            }
            if ($target === null) {
                continue;
            }
            $qtyLine = (float) $l['quantity'];
            $acc = $l['accepted'] !== null ? (float) $l['accepted'] : null;
            $legacy = $l['legacy_pct'] !== null ? round($qtyLine * min(100.0, (float) $l['legacy_pct']) / 100, 6) : null;
            $got = max($acc ?? 0.0, $legacy ?? 0.0); // line receipts and header-only historical % may coexist in a series
            $received[$target] = ($received[$target] ?? 0.0) + min($qtyLine, $got);
            $folios[$target][$l['folio']] = true;
        }
        $out = [];
        foreach ($reqs as $r) {
            $rows = [];
            foreach ($byReq[(int) $r['db_id']] ?? [] as $it) {
                $rec = round($received[(int) $it['id']] ?? 0.0, 6); $del = round($delivered[(int) $it['id']] ?? 0.0, 6);
                $rows[] = ['id' => $it['public_id'], 'line_number' => (int) $it['line_number'], 'description' => $it['description'], 'unit_label' => $it['unit_label'],
                    'requested' => (float) $it['quantity'], 'received' => $rec, 'delivered' => $del, 'available' => max(0.0, round($rec - $del, 6)),
                    'purchase_orders' => implode(', ', array_keys($folios[(int) $it['id']] ?? []))];
            }
            $deliv = $deliveries[(int) $r['db_id']] ?? [];
            unset($r['db_id']);
            $out[] = $r + ['items' => $rows, 'deliveries' => $deliv];
        }
        return ['clients' => $clients, 'client' => $f['client'], 'requisitions' => $out];
    }

    /** PO header, ordered vs received per line (whole series) and its receipts (card 1 detail). */
    public function order(int $org, string $id): ?array
    {
        $po = $this->rows('SELECT po.id,po.series_public_id FROM purchase_orders po JOIN business_entities e ON e.id=po.id AND e.organization_id=po.organization_id WHERE po.organization_id=? AND e.public_id=? AND e.archived_at IS NULL', [$org, $id])[0] ?? null;
        if (! $po) {
            return null;
        }
        $head = array_values(array_filter($this->orderRows($org), static fn ($r) => $r['series_id'] === $po['series_public_id']))[0] ?? null;
        if (! $head) {
            return null; // cancelled / superseded series are not offered for reception
        }
        $items = $this->rows(<<<'SQL'
            SELECT pi.line_number,pi.description,pi.unit_label,pi.quantity,pi.line_status,
              (SELECT SUM(gi.received_quantity) FROM goods_receipt_items gi JOIN goods_receipts gr ON gr.id=gi.goods_receipt_id AND gr.organization_id=gi.organization_id JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id WHERE gi.organization_id=pi.organization_id AND s2.series_public_id=? AND gi.line_number=pi.line_number) AS received,
              (SELECT SUM(gi.rejected_quantity) FROM goods_receipt_items gi JOIN goods_receipts gr ON gr.id=gi.goods_receipt_id AND gr.organization_id=gi.organization_id JOIN purchase_orders s2 ON s2.id=gr.purchase_order_id AND s2.organization_id=gr.organization_id WHERE gi.organization_id=pi.organization_id AND s2.series_public_id=? AND gi.line_number=pi.line_number) AS rejected
            FROM purchase_order_items pi WHERE pi.organization_id=? AND pi.purchase_order_id=? ORDER BY pi.line_number
            SQL, [$po['series_public_id'], $po['series_public_id'], $org, $head['db_id']]);
        self::num($items, ['line_number'], ['quantity', 'received', 'rejected']);
        $receipts = $this->receiptRows($org, ' AND po.series_public_id=?', [$po['series_public_id']]);
        foreach ($receipts as &$r) {
            unset($r['db_id'], $r['po_db_id']);
        }
        unset($r, $head['db_id']);
        return ['item' => $head, 'items' => $items, 'receipts' => $receipts];
    }

    private function evidence(int $org, int $entity): array
    {
        $files = $this->rows('SELECT f.public_id AS id,ef.file_role AS role,ef.original_filename AS name,COALESCE(ef.declared_mime,f.detected_mime) AS mime,COALESCE(ef.declared_size_bytes,f.size_bytes) AS size_bytes,f.scan_status,ef.created_at,(f.storage_backend=?) AS viewable FROM entity_files ef JOIN files f ON f.id=ef.file_id AND f.organization_id=ef.organization_id WHERE ef.organization_id=? AND ef.entity_id=? ORDER BY ef.file_role,ef.id', [ReceptionWriteRepository::STORAGE, $org, $entity]);
        self::num($files, ['size_bytes']);
        foreach ($files as &$f) {
            $f['viewable'] = (bool) $f['viewable']; // only images saved by SupplyFlow in its private reception storage can be opened
        }
        unset($f);
        $name = self::snapName('sg.signer_snapshot');
        $signatures = $this->rows(<<<SQL
            SELECT sg.signature_role AS role,sg.method_label AS method,sg.signed_at,sg.integrity_verification_status AS integrity,sg.hashing_scope,
              LOWER(HEX(sg.document_sha256)) AS document_sha256,LOWER(HEX(sg.signature_sha256)) AS signature_sha256,(sg.signature_file_id IS NOT NULL) AS has_image,
              (SELECT f.public_id FROM files f WHERE f.id=sg.signature_file_id AND f.organization_id=sg.organization_id AND f.storage_backend=?) AS file_id,
              COALESCE((SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=sg.signer_user_id AND u.organization_id=sg.organization_id),
                       (SELECT c.legal_name FROM clients c WHERE c.id=sg.signer_client_id AND c.organization_id=sg.organization_id),{$name}) AS signer
            FROM signature_evidence sg WHERE sg.organization_id=? AND sg.entity_id=? ORDER BY sg.signed_at,sg.id
            SQL, [ReceptionWriteRepository::STORAGE, $org, $entity]);
        foreach ($signatures as &$sg) {
            $sg['has_image'] = (bool) $sg['has_image']; // legacy images stay in private storage; SupplyFlow captures are served by file()
        }
        unset($sg);
        return ['files' => $files, 'signatures' => $signatures];
    }

    /**
     * Image (photo or delivery signature) saved by SupplyFlow for a receipt/delivery: only when the file belongs to that record
     * (entity_files or signature_evidence) and lives in the private reception storage with the same SHA-256. → data URL or null.
     */
    public function file(int $org, string $kind, string $entityId, string $fileId): ?array
    {
        $entity = $this->rows('SELECT e.id FROM business_entities e WHERE e.organization_id=? AND e.public_id=? AND e.entity_kind=? AND e.archived_at IS NULL', [$org, $entityId, $kind])[0] ?? null;
        if (! $entity) {
            return null;
        }
        $f = $this->rows(<<<'SQL'
            SELECT f.storage_backend,f.storage_key,f.sha256,f.size_bytes,f.detected_mime,
              COALESCE((SELECT ef.original_filename FROM entity_files ef WHERE ef.organization_id=f.organization_id AND ef.entity_id=? AND ef.file_id=f.id LIMIT 1),
                       (SELECT CONCAT('firma-',sg.signature_role,'.png') FROM signature_evidence sg WHERE sg.organization_id=f.organization_id AND sg.entity_id=? AND sg.signature_file_id=f.id LIMIT 1)) AS name
            FROM files f
            WHERE f.organization_id=? AND f.public_id=? AND f.storage_backend=?
              AND (EXISTS (SELECT 1 FROM entity_files ef WHERE ef.organization_id=f.organization_id AND ef.entity_id=? AND ef.file_id=f.id)
                OR EXISTS (SELECT 1 FROM signature_evidence sg WHERE sg.organization_id=f.organization_id AND sg.entity_id=? AND sg.signature_file_id=f.id))
            SQL, [$entity['id'], $entity['id'], $org, $fileId, ReceptionWriteRepository::STORAGE, $entity['id'], $entity['id']])[0] ?? null;
        if (! $f || ! in_array($f['detected_mime'], ['image/jpeg', 'image/png'], true) || ! preg_match('#^\d+/[0-9a-f]{64}$#D', (string) $f['storage_key'])) {
            return null;
        }
        $path = ReceptionWriteRepository::storageRoot() . '/' . $f['storage_key'];
        $bytes = is_file($path) ? file_get_contents($path) : false;
        if (! is_string($bytes) || strlen($bytes) !== (int) $f['size_bytes'] || ! hash_equals((string) $f['sha256'], hash('sha256', $bytes, true))) {
            throw new RuntimeException('RECEPTION_FILE_UNAVAILABLE');
        }
        return ['name' => $f['name'], 'mime' => $f['detected_mime'], 'size_bytes' => (int) $f['size_bytes'], 'image' => 'data:' . $f['detected_mime'] . ';base64,' . base64_encode($bytes)];
    }

    public function receipt(int $org, string $id): ?array
    {
        $r = $this->receiptRows($org, ' AND e.public_id=?', [$id])[0] ?? null;
        if (! $r) {
            return null;
        }
        $items = $this->rows(<<<'SQL'
            SELECT gi.line_number,pi.description,gi.unit_label,pi.quantity AS ordered,gi.received_quantity AS received,gi.accepted_quantity AS accepted,gi.rejected_quantity AS rejected,gi.quality_note
            FROM goods_receipt_items gi LEFT JOIN purchase_order_items pi ON pi.id=gi.purchase_order_item_id AND pi.organization_id=gi.organization_id
            WHERE gi.organization_id=? AND gi.goods_receipt_id=? ORDER BY gi.line_number
            SQL, [$org, $r['db_id']]);
        self::num($items, ['line_number'], ['ordered', 'received', 'accepted', 'rejected']);
        $deliveries = $this->deliveryRows($org, ' AND EXISTS (SELECT 1 FROM delivery_sources ds WHERE ds.organization_id=d.organization_id AND ds.delivery_id=d.id AND ds.goods_receipt_id=?)', [$r['db_id']]);
        foreach ($deliveries as &$d) {
            unset($d['db_id']);
        }
        unset($d);
        $ev = $this->evidence($org, (int) $r['db_id']);
        unset($r['db_id'], $r['po_db_id']);
        return ['item' => $r, 'items' => $items, 'deliveries' => $deliveries] + $ev;
    }

    public function delivery(int $org, string $id): ?array
    {
        $d = $this->deliveryRows($org, ' AND e.public_id=?', [$id])[0] ?? null;
        if (! $d) {
            return null;
        }
        $items = $this->rows(<<<'SQL'
            SELECT di.line_number,di.description,di.unit_label,di.delivery_quantity AS delivered,di.requested_qty_snapshot AS requested,di.received_qty_snapshot AS received,
                   di.previous_delivered_qty_snapshot AS previously_delivered,di.balance_after_snapshot AS balance,r.folio AS requisition
            FROM delivery_items di JOIN requisitions r ON r.id=di.requisition_id AND r.organization_id=di.organization_id
            WHERE di.organization_id=? AND di.delivery_id=? ORDER BY di.line_number,di.id
            SQL, [$org, $d['db_id']]);
        self::num($items, ['line_number'], ['delivered', 'requested', 'received', 'previously_delivered', 'balance']);
        $sources = $this->rows(<<<'SQL'
            SELECT ds.source_ordinal AS ordinal,po.folio AS po_folio,po.version_number AS po_version,gr.folio AS receipt_folio,ge.public_id AS receipt_id,r.folio AS requisition
            FROM delivery_sources ds JOIN purchase_orders po ON po.id=ds.purchase_order_id AND po.organization_id=ds.organization_id
            LEFT JOIN goods_receipts gr ON gr.id=ds.goods_receipt_id AND gr.organization_id=ds.organization_id
            LEFT JOIN business_entities ge ON ge.id=gr.id AND ge.organization_id=gr.organization_id
            LEFT JOIN requisitions r ON r.id=ds.requisition_id AND r.organization_id=ds.organization_id
            WHERE ds.organization_id=? AND ds.delivery_id=? ORDER BY ds.source_ordinal
            SQL, [$org, $d['db_id']]);
        self::num($sources, ['ordinal', 'po_version']);
        $ev = $this->evidence($org, (int) $d['db_id']);
        unset($d['db_id']);
        return ['item' => $d, 'items' => $items, 'sources' => $sources] + $ev;
    }

    /**
     * Stage-6 readiness per requisition with current, non-cancelled POs: every PO series received at 100 % with an
     * accepted delivery. `invoiced` = the requisition has a non-cancelled invoice (stage 7). `orders` details each PO (received %,
     * receipts, accepted delivery, authorization) so the screen and the 409 can say what is missing and where.
     * @return list<array{id:string,folio:string,client_name:string,purchase_orders:string,ready:bool,invoiced:bool,received:bool,accepted:bool,orders:list<array{folio:string,received_percent:?float,receipts:int,received:bool,accepted:bool,authorized:bool}>}>
     */
    public function readiness(int $org, ?array $orders = null, ?array $receipts = null): array
    {
        $orders ??= $this->orderRows($org);
        $receipts ??= $this->receiptRows($org);
        $acceptedSeries = [];
        foreach ($receipts as $r) {
            if (self::isAccepted($r['acceptance'])) {
                $acceptedSeries[$r['series_id']] = true;
            }
        }
        $links = $this->rows(<<<SQL
            SELECT r.id AS req_id,re.public_id AS id,r.folio,c.legal_name AS client_name,po.series_public_id AS series_id,po.folio AS po_folio,
              EXISTS (SELECT 1 FROM invoices i WHERE i.organization_id=r.organization_id AND i.requisition_id=r.id AND NOT EXISTS (SELECT 1 FROM business_entities iae WHERE iae.id=i.id AND iae.archived_at IS NOT NULL) AND LOWER(COALESCE(i.legacy_status,i.status_code,'')) NOT IN ('cancelada','cancelled')) AS invoiced
            FROM purchase_order_requisitions pr JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id
            JOIN requisitions r ON r.id=pr.requisition_id AND r.organization_id=pr.organization_id
            JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id
            JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id
            WHERE pr.organization_id=? AND re.archived_at IS NULL AND {$this->latest()} AND NOT {$this->cancelled()}
            ORDER BY r.folio,po.folio
            SQL, [$org]);
        $bySeries = [];
        foreach ($orders as $o) {
            $bySeries[$o['series_id']] = $o;
        }
        // Accepted, non-cancelled delivery formats that carry items of each requisition (minimum to invoice with a partial receipt).
        $acceptedDeliveries = [];
        foreach ($this->rows(<<<'SQL'
            SELECT DISTINCT di.requisition_id,d.folio,d.acceptance_status,d.delivery_date,d.id
            FROM delivery_items di JOIN deliveries d ON d.id=di.delivery_id AND d.organization_id=di.organization_id
            JOIN business_entities e ON e.id=d.id AND e.organization_id=d.organization_id
            WHERE di.organization_id=? AND e.archived_at IS NULL AND LOWER(COALESCE(d.legacy_status,d.status_code,'')) NOT IN ('cancelada','cancelled')
            ORDER BY d.delivery_date,d.id
            SQL, [$org]) as $d) {
            if (self::isAccepted($d['acceptance_status'])) {
                $acceptedDeliveries[(int) $d['requisition_id']][] = (string) $d['folio'];
            }
        }
        $reqs = [];
        foreach ($links as $l) {
            $o = $bySeries[$l['series_id']] ?? null;
            $received = $o && $o['received_percent'] !== null && $o['received_percent'] >= 100;
            $accepted = isset($acceptedSeries[$l['series_id']]);
            $reqs[$l['req_id']] ??= ['id' => $l['id'], 'folio' => $l['folio'], 'client_name' => $l['client_name'], 'purchase_orders' => [], 'received' => true, 'accepted' => true, 'invoiced' => (bool) $l['invoiced']];
            $reqs[$l['req_id']]['purchase_orders'][] = $l['po_folio'];
            $reqs[$l['req_id']]['orders'][$l['po_folio']] = ['folio' => $l['po_folio'], 'received_percent' => $o ? $o['received_percent'] : null,
                'receipts' => $o ? (int) $o['receipt_count'] : 0, 'received' => $received, 'accepted' => $accepted, 'authorized' => $o ? (bool) $o['authorized'] : false];
            $reqs[$l['req_id']]['received'] = $reqs[$l['req_id']]['received'] && $received;
            $reqs[$l['req_id']]['accepted'] = $reqs[$l['req_id']]['accepted'] && $accepted;
        }
        $out = [];
        foreach ($reqs as $reqId => $r) {
            $orders = array_values($r['orders'] ?? []);
            $ready = $r['received'] && $r['accepted'];
            $deliveries = array_values(array_unique($acceptedDeliveries[$reqId] ?? []));
            // Invoiceable (user-authorized partial billing): ready, or at least one delivery accepted by the client — a delivery
            // format of this requisition, or the accepted delivery/legacy acceptance of one of its purchase orders.
            $invoiceable = $ready || $deliveries !== [] || array_filter($orders, static fn ($o) => $o['accepted']) !== [];
            $out[] = ['purchase_orders' => implode(', ', array_unique($r['purchase_orders'])), 'ready' => $ready, 'invoiceable' => $invoiceable,
                'accepted_deliveries' => $deliveries, 'orders' => $orders] + $r;
        }
        return $out;
    }

    /**
     * Reception snapshot stored with an invoice recorded in SupplyFlow: «complete» (stage 6 done) or «partial» (invoiced with
     * at least one accepted delivery while some purchase orders are still pending), with what was pending at that moment.
     */
    public static function receptionScope(array $ready): array
    {
        $accepted = array_values(array_map(static fn ($o) => $o['folio'], array_filter($ready['orders'] ?? [], static fn ($o) => $o['received'] && $o['accepted'])));
        return ['scope' => $ready['ready'] ? 'complete' : 'partial', 'accepted_deliveries' => $ready['accepted_deliveries'] ?? [],
            'complete_orders' => $accepted, 'pending' => $ready['ready'] ? [] : self::readinessIssues($ready)];
    }

    /**
     * What keeps a requisition from being invoiced, one phrase per purchase order (same wording as src/views/invoices/invoiceForm.mjs
     * readinessIssues): «OC-2026-0031: sin recepción», «OC-2026-0032: recibida al 40 %, entrega sin aceptación del cliente».
     * @return list<string>
     */
    public static function readinessIssues(?array $ready): array
    {
        if (! $ready) {
            return ['no tiene órdenes de compra vigentes'];
        }
        $out = [];
        foreach ($ready['orders'] ?? [] as $o) {
            $p = [];
            if (! $o['received']) {
                $p[] = $o['receipts'] === 0 ? ($o['authorized'] ? 'sin recepción' : 'sin autorizar y sin recepción')
                    : ($o['received_percent'] === null ? 'recepción sin porcentaje registrado' : 'recibida al ' . rtrim(rtrim(number_format((float) $o['received_percent'], 2, '.', ''), '0'), '.') . ' %');
            }
            if (! $o['accepted']) {
                $p[] = 'entrega sin aceptación del cliente';
            }
            if ($p) {
                $out[] = $o['folio'] . ': ' . implode(', ', $p);
            }
        }
        if (! $out) { // older shape without per-PO detail
            $out[] = trim((! $ready['received'] ? 'su recepción no está al 100 %' : '') . (! $ready['received'] && ! $ready['accepted'] ? ' y ' : '') . (! $ready['accepted'] ? 'su entrega no está aceptada por el cliente' : ''));
        }
        return $out;
    }

    /** Closing traffic light (card 4): five conditions with their documents. */
    public function closure(int $org): array
    {
        $orders = $this->orderRows($org);
        $receipts = $this->receiptRows($org);
        $deliveries = $this->deliveryRows($org);
        $poRef = static fn ($o) => ['id' => $o['id'], 'folio' => $o['folio'], 'version_number' => $o['version_number'], 'supplier_name' => $o['supplier_name'], 'requisitions' => $o['requisitions'], 'client_name' => $o['client_name'], 'commitment_date' => $o['commitment_date'], 'received_percent' => $o['received_percent']];
        $recRef = static fn ($r) => ['id' => $r['id'], 'folio' => $r['folio'], 'date' => $r['date'], 'po_folio' => $r['po_folio'], 'client_name' => $r['client_name'], 'received_percent' => $r['received_percent'], 'acceptance' => $r['acceptance'], 'pending_reasons' => $r['pending_reasons']];
        $withoutReceipt = array_values(array_map($poRef, array_filter($orders, static fn ($o) => $o['receipt_count'] === 0)));
        $pendingReceipts = array_values(array_map($recRef, array_filter($receipts, static fn ($r) => $r['pending_reasons'] !== [])));
        $notDelivered = array_values(array_map($recRef, array_filter($receipts, static fn ($r) => $r['acceptance'] === null)));
        $pendingAcceptance = array_values(array_merge(
            array_map(static fn ($d) => ['kind' => 'delivery', 'id' => $d['id'], 'folio' => $d['folio'], 'date' => $d['date'], 'client_name' => $d['client_name'], 'acceptance' => $d['acceptance_status'], 'references' => $d['po_folios']],
                array_filter($deliveries, static fn ($d) => ! self::isAccepted($d['acceptance_status']))),
            array_map(static fn ($r) => ['kind' => 'receipt', 'id' => $r['id'], 'folio' => $r['folio'], 'date' => $r['date'], 'client_name' => $r['client_name'], 'acceptance' => $r['acceptance'], 'references' => $r['po_folio']],
                array_filter($receipts, static fn ($r) => $r['acceptance_source'] === 'legacy_receipt' && ! self::isAccepted($r['acceptance']))),
        ));
        $ready = array_values(array_map(static fn ($r) => ['id' => $r['id'], 'folio' => $r['folio'], 'client_name' => $r['client_name'], 'purchase_orders' => $r['purchase_orders']],
            array_filter($this->readiness($org, $orders, $receipts), static fn ($r) => $r['ready'] && ! $r['invoiced'])));
        return [
            'counters' => ['po_without_receipt' => count($withoutReceipt), 'receipts_pending' => count($pendingReceipts), 'deliveries_missing' => count($notDelivered), 'acceptance_pending' => count($pendingAcceptance), 'ready_to_invoice' => count($ready)],
            'po_without_receipt' => $withoutReceipt, 'receipts_pending' => $pendingReceipts, 'deliveries_missing' => $notDelivered, 'acceptance_pending' => $pendingAcceptance, 'ready_to_invoice' => $ready,
        ];
    }
}
