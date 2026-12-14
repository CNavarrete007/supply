<?php

declare(strict_types=1);

namespace App\Libraries;

use CodeIgniter\Database\BaseConnection;
use Config\Database;
use RuntimeException;

/**
 * Read-only "Cotizaciones y Comparativo" through the SELECT-only API account: RFQs, supplier quotes, comparison per
 * requisition, client quotes (versions + decisions) and definitive awards. No RFQ, quote, award or decision is written.
 * Internal costs (customer_quote_items.cost_amount, extra, margin) are only returned by the internal endpoints.
 */
final class QuoteReadRepository
{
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
            throw new RuntimeException('QUOTE_QUERY_FAILED');
        }
        return $result->getResultArray();
    }

    private static function like(string $v): string
    {
        return '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $v) . '%';
    }

    /** @return array{0:string,1:array} */
    private static function search(string $q, array $fields): array
    {
        if ($q === '') {
            return ['', []];
        }
        return [' AND (' . implode(' OR ', array_map(static fn (string $x): string => $x . " LIKE ? ESCAPE '!'", $fields)) . ')', array_fill(0, count($fields), self::like($q))];
    }

    private function page(string $select, string $from, string $where, array $binds, string $order, array $f): array
    {
        $total = (int) ($this->rows('SELECT COUNT(*) AS n ' . $from . ' WHERE ' . $where, $binds)[0]['n'] ?? 0);
        $items = $this->rows('SELECT ' . $select . ' ' . $from . ' WHERE ' . $where . ' ORDER BY ' . $order . ' LIMIT ? OFFSET ?', [...$binds, $f['page_size'], ($f['page'] - 1) * $f['page_size']]);
        return ['items' => $items, 'total' => $total, 'page' => $f['page'], 'page_size' => $f['page_size']];
    }

    /** Current (latest) PO version and not cancelled/superseded — same rule as PurchaseOrderReadRepository. */
    private const PO_LATEST = 'NOT EXISTS (SELECT 1 FROM purchase_orders nx WHERE nx.organization_id=po.organization_id AND nx.series_public_id=po.series_public_id AND nx.version_number>po.version_number)';
    private const PO_CANCELLED = "LOWER(COALESCE(po.legacy_status,po.operational_status,'')) IN ('cancelada','sustituida','cancelled','superseded')";

    private const REQ = ' JOIN requisitions r ON r.id=%1$s.requisition_id AND r.organization_id=%1$s.organization_id JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id';
    private const SUP = ' JOIN suppliers s ON s.id=%1$s.supplier_id AND s.organization_id=%1$s.organization_id JOIN business_entities se ON se.id=s.id AND se.organization_id=s.organization_id';

    /** Today's date in the organization's business time zone (organizations.business_timezone, America/Mexico_City by default). */
    private function businessToday(int $org): string
    {
        $tz = $this->rows('SELECT business_timezone FROM organizations WHERE id=?', [$org])[0]['business_timezone'] ?? null;
        try {
            $zone = new \DateTimeZone(is_string($tz) && $tz !== '' ? $tz : 'America/Mexico_City');
        } catch (\Throwable) {
            $zone = new \DateTimeZone('America/Mexico_City');
        }
        return (new \DateTimeImmutable('now', $zone))->format('Y-m-d');
    }

    /** "Contacto de compras" of an RFQ: user (public id), historical name (legacy-<sha16>) or 'unassigned'. */
    private static function rfqContact(string $a = 'f'): array
    {
        $snap = "COALESCE(JSON_UNQUOTE(JSON_EXTRACT({$a}.contact_snapshot,'$.contactName')),". self::snapName("{$a}.contact_snapshot") . ')';
        $person = static fn (string $col): string => "(SELECT p.{$col} FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id={$a}.internal_contact_user_id AND u.organization_id={$a}.organization_id)";
        return [
            'key' => "CASE WHEN {$a}.internal_contact_user_id IS NOT NULL THEN CONVERT((SELECT u.public_id FROM users u WHERE u.id={$a}.internal_contact_user_id AND u.organization_id={$a}.organization_id) USING utf8mb4)
                WHEN NULLIF(TRIM({$snap}),'') IS NOT NULL THEN CONCAT('legacy-',LEFT(SHA2(TRIM({$snap}),256),16)) ELSE 'unassigned' END",
            // Snapshot keys: contactName/contactEmail/contactPhone (Apps Script and SupplyFlow RFQs) or name/email/phone.
            'name' => "COALESCE({$person('display_name')},NULLIF(TRIM({$snap}),''))",
            'email' => "COALESCE({$person('email')},JSON_UNQUOTE(JSON_EXTRACT({$a}.contact_snapshot,'$.contactEmail')),JSON_UNQUOTE(JSON_EXTRACT({$a}.contact_snapshot,'$.email')))",
            'phone' => "COALESCE({$person('phone')},JSON_UNQUOTE(JSON_EXTRACT({$a}.contact_snapshot,'$.contactPhone')),JSON_UNQUOTE(JSON_EXTRACT({$a}.contact_snapshot,'$.phone')))",
        ];
    }

    /** Tarjeta 3: RFQ grouped by purchasing contact (cards) plus the "Todas las RFQ" totals. Read-only. */
    public function rfqContacts(int $org): array
    {
        $c = self::rfqContact('f');
        $responded = 'EXISTS (SELECT 1 FROM supplier_quotes q WHERE q.organization_id=f.organization_id AND q.rfq_id=f.id)';
        $base = "SELECT {$c['key']} AS ck,{$c['name']} AS cname,{$c['email']} AS cemail,{$c['phone']} AS cphone,{$responded} AS answered,
            (f.deadline<? AND NOT {$responded}) AS late,f.supplier_id,f.requisition_id FROM rfqs f WHERE f.organization_id=?";
        $today = $this->businessToday($org); // «Vencidas»: misma fecha local que la matriz (no la fecha UTC del servidor)
        $rows = $this->rows("SELECT C.ck AS `key`,MAX(C.cname) AS name,MAX(C.cemail) AS email,MAX(C.cphone) AS phone,COUNT(*) AS rfqs,COALESCE(SUM(C.answered),0) AS responded,
            COALESCE(SUM(C.late),0) AS overdue,COUNT(DISTINCT C.supplier_id) AS suppliers,COUNT(DISTINCT C.requisition_id) AS requisitions
            FROM ({$base}) C GROUP BY C.ck ORDER BY rfqs DESC,C.ck='unassigned',name", [$today, $org]);
        foreach ($rows as &$r) { foreach (['rfqs', 'responded', 'overdue', 'suppliers', 'requisitions'] as $k) { $r[$k] = (int) $r[$k]; } }
        unset($r);
        $all = $this->rows("SELECT COUNT(*) AS rfqs,COALESCE(SUM(C.answered),0) AS responded,COALESCE(SUM(C.late),0) AS overdue,COUNT(DISTINCT C.supplier_id) AS suppliers,
            COUNT(DISTINCT C.requisition_id) AS requisitions FROM ({$base}) C", [$today, $org])[0] ?? [];
        return ['contacts' => $rows, 'all' => array_map('intval', $all) + ['contacts' => count($rows)]];
    }

    /** @param array{page:int,page_size:int,q:string,status:string,supplier:string,contact?:string} $f */
    public function rfqs(int $org, array $f): array
    {
        $ct = self::rfqContact('f');
        $from = 'FROM rfqs f JOIN business_entities e ON e.id=f.id AND e.organization_id=f.organization_id' . sprintf(self::REQ, 'f') . sprintf(self::SUP, 'f');
        $where = 'f.organization_id=?';
        $binds = [$org];
        if ($f['status'] !== 'all') { $where .= ' AND f.status_code=?'; $binds[] = $f['status']; }
        if ($f['supplier'] !== 'all') { $where .= ' AND se.public_id=?'; $binds[] = $f['supplier']; }
        if (($f['contact'] ?? 'all') !== 'all') { $where .= " AND ({$ct['key']})=?"; $binds[] = $f['contact']; }
        [$sq, $sb] = self::search($f['q'], ['f.folio', 'r.folio', 's.legal_name', 'c.legal_name', 'f.legacy_status', 'r.internal_reference']);
        $buyer = "(SELECT COALESCE((SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=rv.buyer_user_id AND u.organization_id=rv.organization_id)," . self::snapName('rv.buyer_snapshot') . ")
            FROM requisition_reviews rv WHERE rv.organization_id=f.organization_id AND rv.requisition_id=f.requisition_id ORDER BY rv.id DESC LIMIT 1)";
        $responded = 'EXISTS (SELECT 1 FROM supplier_quotes q WHERE q.organization_id=f.organization_id AND q.rfq_id=f.id)';
        $res = $this->page("e.public_id AS id,f.folio,f.request_date,f.deadline,f.required_date,f.currency_code AS currency,f.status_code AS status,f.legacy_status,
            r.folio AS requisition,c.legal_name AS client_name,se.public_id AS supplier_id,s.legal_name AS supplier_name,
            (SELECT COUNT(*) FROM rfq_items it WHERE it.organization_id=f.organization_id AND it.rfq_id=f.id) AS item_count,
            {$responded} AS responded,(SELECT q.folio FROM supplier_quotes q WHERE q.organization_id=f.organization_id AND q.rfq_id=f.id ORDER BY q.id LIMIT 1) AS quote_folio,
            {$ct['name']} AS contact_name,{$ct['key']} AS contact_key,r.internal_reference,r.project_reference_snapshot AS project,{$buyer} AS buyer_name,
            e.row_version AS version,(e.imported_at IS NOT NULL OR e.legacy_id IS NOT NULL) AS imported,
            (SELECT MAX(w.occurred_at) FROM workflow_events w WHERE w.entity_id=f.requisition_id AND w.organization_id=f.organization_id AND w.workflow_code='rfq'
              AND (w.action_code='rfq.sent' OR (w.action_code='rfq.recorded' AND w.to_state='enviada')) AND JSON_VALUE(w.payload_json,'$.rfq')=CONVERT(e.public_id USING utf8mb4)) AS sent_at",
            $from, $where . $sq, [...$binds, ...$sb], 'COALESCE(f.request_date,DATE(e.created_at)) DESC,f.id DESC', $f);
        foreach ($res['items'] as &$i) { $i['item_count'] = (int) $i['item_count']; $i['responded'] = (bool) $i['responded']; $i['version'] = (int) $i['version']; $i['imported'] = (bool) $i['imported']; }
        unset($i);
        $s = $this->rows("SELECT COUNT(*) AS total,COALESCE(SUM({$responded}),0) AS responded,COALESCE(SUM(f.deadline<? AND NOT {$responded}),0) AS overdue FROM rfqs f WHERE f.organization_id=?", [$this->businessToday($org), $org])[0] ?? [];
        $res['summary'] = array_map('intval', $s) + ['statuses' => $this->facet('SELECT f.status_code AS code,COUNT(*) AS count FROM rfqs f WHERE f.organization_id=? GROUP BY f.status_code ORDER BY count DESC', $org)];
        return $res;
    }

    public function rfq(int $org, string $id): ?array
    {
        $ct = self::rfqContact('f');
        $h = $this->rows('SELECT e.public_id AS id,f.id AS db_id,e.row_version AS version,(e.imported_at IS NOT NULL OR e.legacy_id IS NOT NULL) AS imported,f.folio,f.request_date,f.deadline,f.required_date,f.currency_code AS currency,f.status_code AS status,f.legacy_status,f.delivery_place,f.requested_documents_text,f.terms_text,
            r.folio AS requisition,c.legal_name AS client_name,s.legal_name AS supplier_name,s.code AS supplier_code,s.tax_identifier AS supplier_tax_id,
            r.internal_reference,r.project_reference_snapshot AS project,r.contract_reference_snapshot AS contract,
            ' . $ct['name'] . ' AS contact_name,' . $ct['email'] . ' AS contact_email,' . $ct['phone'] . ' AS contact_phone
            FROM rfqs f JOIN business_entities e ON e.id=f.id AND e.organization_id=f.organization_id' . sprintf(self::REQ, 'f') . sprintf(self::SUP, 'f') . ' WHERE f.organization_id=? AND e.public_id=? LIMIT 1', [$org, $id]);
        if (! $h) {
            return null;
        }
        $rfq = $h[0];
        $rfq['version'] = (int) $rfq['version']; $rfq['imported'] = (bool) $rfq['imported'];
        $items = $this->rows('SELECT line_number,description,specification,category_snapshot AS category,unit_label,quantity FROM rfq_items WHERE organization_id=? AND rfq_id=? ORDER BY line_number,id', [$org, (int) $rfq['db_id']]);
        unset($rfq['db_id']);
        return ['item' => $rfq, 'items' => $items];
    }

    // ---- Tarjeta 2 · Solicitud a proveedores (RFQ): catálogos y requisiciones validadas (solo lectura) ----
    /** Name inside a JSON snapshot ({"name"}, {"display_name"}, {"nombre"} or a plain JSON string). */
    private static function snapName(string $col): string
    {
        return "COALESCE(JSON_UNQUOTE(JSON_EXTRACT({$col},'$.name')),JSON_UNQUOTE(JSON_EXTRACT({$col},'$.display_name')),JSON_UNQUOTE(JSON_EXTRACT({$col},'$.nombre')),CASE WHEN JSON_TYPE({$col})='STRING' THEN JSON_UNQUOTE({$col}) END)";
    }

    /** Latest contractor validation (requisition_reviews) per requisition with its buyer key/name. */
    private static function validations(): string
    {
        $person = "(SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=rv.buyer_user_id AND u.organization_id=rv.organization_id)";
        $snap = self::snapName('rv.buyer_snapshot');
        return "SELECT rv.id AS rv_id,rv.organization_id AS org_id,rv.requisition_id,rv.folio AS review_folio,rv.deadline AS review_deadline,rv.strategy,rv.min_quotes,
            rv.technical_result,rv.contract_result,rv.budget_result,COALESCE({$person},{$snap}) AS buyer_name,
            (SELECT p.email FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=rv.buyer_user_id AND u.organization_id=rv.organization_id) AS buyer_email,
            CASE WHEN rv.buyer_user_id IS NOT NULL THEN CONVERT((SELECT u.public_id FROM users u WHERE u.id=rv.buyer_user_id AND u.organization_id=rv.organization_id) USING utf8mb4)
                 WHEN {$snap} IS NOT NULL AND TRIM({$snap})<>'' THEN CONCAT('legacy-',LEFT(SHA2(TRIM({$snap}),256),16)) ELSE 'unassigned' END AS buyer_key
            FROM requisition_reviews rv WHERE rv.organization_id=?
              AND NOT EXISTS (SELECT 1 FROM requisition_reviews n WHERE n.organization_id=rv.organization_id AND n.requisition_id=rv.requisition_id AND n.id>rv.id)";
    }

    /** Buyers (from the validations), invitable suppliers, purchasing contacts and the highest RFQ-YYYY-NNNN per year. */
    public function rfqSetup(int $org): array
    {
        $buyers = $this->rows('SELECT V.buyer_key AS `key`,MAX(V.buyer_name) AS name,MAX(V.buyer_email) AS email,COUNT(DISTINCT V.requisition_id) AS requisitions
            FROM (' . self::validations() . ') V GROUP BY V.buyer_key ORDER BY V.buyer_key=\'unassigned\',name', [$org]);
        foreach ($buyers as &$b) { $b['requisitions'] = (int) $b['requisitions']; }
        unset($b);
        $suppliers = $this->rows('SELECT se.public_id AS id,s.code,s.legal_name AS name,s.default_currency AS currency,s.status_code AS status
            FROM suppliers s JOIN business_entities se ON se.id=s.id AND se.organization_id=s.organization_id WHERE s.organization_id=? AND se.archived_at IS NULL ORDER BY s.legal_name,s.id', [$org]);
        $contacts = $this->rows("SELECT u.public_id AS id,p.display_name AS name,p.email,p.phone,p.position_title AS position,
                GROUP_CONCAT(DISTINCT ro.code ORDER BY ro.code SEPARATOR ',') AS roles
            FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id
            JOIN user_roles ur ON ur.user_id=u.id AND ur.organization_id=u.organization_id JOIN roles ro ON ro.id=ur.role_id AND ro.organization_id=ur.organization_id
            WHERE u.organization_id=? AND u.access_enabled=1 AND u.status_code='active' AND ro.code IN ('buyer','master_admin','legacy_role_admin')
            GROUP BY u.id,u.public_id,p.display_name,p.email,p.phone,p.position_title ORDER BY p.display_name", [$org]);
        $folios = [];
        foreach ($this->rows("SELECT SUBSTRING(folio,5,4) AS y,MAX(CAST(SUBSTRING(folio,10) AS UNSIGNED)) AS n FROM rfqs WHERE organization_id=? AND folio REGEXP '^RFQ-[0-9]{4}-[0-9]{1,9}$' GROUP BY y", [$org]) as $r) {
            $folios[(string) $r['y']] = (int) $r['n'];
        }
        return ['buyers' => $buyers, 'suppliers' => $suppliers, 'contacts' => $contacts, 'folios' => (object) $folios, 'currencies' => ['MXN', 'USD', 'EUR']];
    }

    private const RFQ_REQ_FIELDS = "re.public_id AS id,r.folio,c.legal_name AS client_name,r.internal_reference,r.client_reference,r.project_reference_snapshot AS project,r.contract_reference_snapshot AS contract,
        r.description,r.need_date,r.delivery_place,r.currency_code AS currency,V.review_folio,V.review_deadline,V.strategy,V.min_quotes,V.technical_result,V.contract_result,V.budget_result,
        V.buyer_key,V.buyer_name,
        (SELECT COUNT(*) FROM requisition_items i WHERE i.organization_id=r.organization_id AND i.requisition_id=r.id AND i.line_status='active') AS item_count,
        (SELECT COUNT(*) FROM rfqs f WHERE f.organization_id=r.organization_id AND f.requisition_id=r.id) AS rfq_count,
        (SELECT COUNT(*) FROM supplier_quotes q WHERE q.organization_id=r.organization_id AND q.requisition_id=r.id) AS quote_count,
        EXISTS(SELECT 1 FROM purchase_order_requisitions pr WHERE pr.organization_id=r.organization_id AND pr.requisition_id=r.id) AS has_po,
        (SELECT COUNT(*) FROM requisition_items i WHERE i.organization_id=r.organization_id AND i.requisition_id=r.id AND i.line_status='active'
          AND NOT EXISTS (SELECT 1 FROM awards aw WHERE aw.organization_id=i.organization_id AND aw.requisition_item_id=i.id AND aw.status_code='active' AND aw.superseded_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM supplier_quote_items it WHERE it.organization_id=i.organization_id AND it.requisition_item_id=i.id AND it.offered=1 AND it.unit_price IS NOT NULL)) AS unquoted_items,
        (SELECT JSON_OBJECT('folio',v.folio,'revision',COALESCE(v.legacy_revision_number,v.version_number-1),'status',COALESCE(v.legacy_status,v.document_status),'document_status',v.document_status,
            'internal_approval_status',v.internal_approval_status,'client_decision_status',v.client_decision_status,'imported',(ve.imported_at IS NOT NULL OR ve.legacy_id IS NOT NULL))
          FROM customer_quote_versions v JOIN business_entities ve ON ve.id=v.id AND ve.organization_id=v.organization_id
          WHERE v.organization_id=r.organization_id AND v.requisition_id=r.id ORDER BY (ve.imported_at IS NULL AND ve.legacy_id IS NULL AND v.document_status='draft' AND v.internal_approval_status='not_requested' AND v.client_decision_status='not_recorded') DESC,COALESCE(v.legacy_revision_number,v.version_number-1) DESC,v.version_number DESC,v.id DESC LIMIT 1) AS customer_quote";
    private const RFQ_REQ_FROM = ' JOIN requisitions r ON r.id=V.requisition_id AND r.organization_id=V.org_id JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id
        JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id';

    /** RFQ `fx` que puede recibir cotización: enviada (no borrador ni cancelada) y todavía sin cotización registrada. */
    private const RFQ_QUOTABLE = "LOWER(fx.status_code) NOT IN ('borrador','draft','cancelada','cancelled','canceled','anulada')
        AND NOT EXISTS (SELECT 1 FROM supplier_quotes qx WHERE qx.organization_id=fx.organization_id AND qx.rfq_id=fx.id)";

    private static function rfqReqRow(array $i): array
    {
        foreach (['item_count', 'rfq_count', 'quote_count', 'min_quotes', 'unquoted_items'] as $k) { $i[$k] = (int) $i[$k]; }
        $i['has_po'] = (bool) $i['has_po'];
        // Tarjeta 6: cotización al cliente de la requisición (null = ninguna; primero su borrador de SupplyFlow) y si es ese borrador editable.
        $cq = $i['customer_quote'] === null ? null : json_decode((string) $i['customer_quote'], true);
        if (is_array($cq)) {
            $cq['revision'] = (int) $cq['revision']; $cq['imported'] = (bool) $cq['imported'];
            $cq['editable_draft'] = ! $cq['imported'] && $cq['document_status'] === 'draft' && $cq['internal_approval_status'] === 'not_requested' && $cq['client_decision_status'] === 'not_recorded';
        }
        $i['customer_quote'] = is_array($cq) ? $cq : null;
        return $i;
    }

    /** Validated requisitions (latest contractor validation) of a buyer, without purchase order first. @param array{page:int,page_size:int,q:string,buyer:string} $f */
    public function rfqRequisitions(int $org, array $f): array
    {
        $from = 'FROM (' . self::validations() . ') V' . self::RFQ_REQ_FROM;
        $where = 're.archived_at IS NULL';
        $binds = [$org];
        if ($f['buyer'] !== 'all') { $where .= ' AND V.buyer_key=?'; $binds[] = $f['buyer']; }
        // Tarjeta 4 (registro de cotización) only lists validated requisitions that already have an RFQ.
        if (($f['rfq'] ?? 'any') === 'with') { $where .= ' AND EXISTS (SELECT 1 FROM rfqs fx WHERE fx.organization_id=r.organization_id AND fx.requisition_id=r.id)'; }
        // Tarjeta 6 (cotización al cliente) lists validated requisitions that already have supplier quotes.
        if (($f['rfq'] ?? 'any') === 'quoted') { $where .= ' AND EXISTS (SELECT 1 FROM supplier_quotes qx WHERE qx.organization_id=r.organization_id AND qx.requisition_id=r.id)'; }
        // Tarjeta 4 (registro de cotización): requisiciones con al menos una RFQ por cotizar (enviada, no cancelada y sin cotización).
        if (($f['rfq'] ?? 'any') === 'quotable') { $where .= ' AND EXISTS (SELECT 1 FROM rfqs fx WHERE fx.organization_id=r.organization_id AND fx.requisition_id=r.id AND ' . self::RFQ_QUOTABLE . ')'; }
        [$sq, $sb] = self::search($f['q'], ['r.folio', 'c.legal_name', 'r.internal_reference', 'r.description', 'V.review_folio']);
        $res = $this->page(self::RFQ_REQ_FIELDS, $from, $where . $sq, [...$binds, ...$sb], 'has_po,r.request_date DESC,r.id DESC', $f);
        $res['items'] = array_map(self::rfqReqRow(...), $res['items']);
        return $res;
    }

    /** One validated requisition with its active lines, the suppliers each line was already sent to and its RFQs. */
    public function rfqRequisition(int $org, string $id): ?array
    {
        $h = $this->rows('SELECT r.id AS db_id,' . self::RFQ_REQ_FIELDS . ' FROM (' . self::validations() . ') V' . self::RFQ_REQ_FROM . ' WHERE re.public_id=? AND re.archived_at IS NULL LIMIT 1', [$org, $id]);
        if (! $h) {
            return null;
        }
        $req = self::rfqReqRow($h[0]);
        $rid = (int) $req['db_id'];
        unset($req['db_id']);
        $items = $this->rows("SELECT i.id AS db_id,i.public_id AS id,i.line_number,i.description,i.category_label_snapshot AS category,i.quantity,i.unit_label AS unit
            FROM requisition_items i WHERE i.organization_id=? AND i.requisition_id=? AND i.line_status='active' ORDER BY i.line_number,i.id", [$org, $rid]);
        $sent = [];
        foreach ($this->rows('SELECT it.requisition_item_id AS item,f.folio,s.legal_name AS supplier_name FROM rfq_items it JOIN rfqs f ON f.id=it.rfq_id AND f.organization_id=it.organization_id
            JOIN suppliers s ON s.id=f.supplier_id AND s.organization_id=f.organization_id WHERE it.organization_id=? AND it.requisition_id=? AND it.requisition_item_id IS NOT NULL ORDER BY f.folio', [$org, $rid]) as $x) {
            $sent[(int) $x['item']][] = ['rfq' => $x['folio'], 'supplier_name' => $x['supplier_name']];
        }
        foreach ($items as &$i) { $i['sent_to'] = $sent[(int) $i['db_id']] ?? []; $i['line_number'] = (int) $i['line_number']; unset($i['db_id']); }
        unset($i);
        $rfqs = $this->rows('SELECT e.public_id AS id,f.folio,s.legal_name AS supplier_name,s.code AS supplier_code,f.status_code AS status,f.legacy_status,f.request_date,f.deadline,f.currency_code AS currency,
            (e.imported_at IS NOT NULL OR e.legacy_id IS NOT NULL) AS imported,
            (SELECT COUNT(*) FROM rfq_items it WHERE it.organization_id=f.organization_id AND it.rfq_id=f.id) AS item_count,
            (SELECT GROUP_CONCAT(q.folio ORDER BY q.id SEPARATOR \', \') FROM supplier_quotes q WHERE q.organization_id=f.organization_id AND q.rfq_id=f.id) AS quote_folios
            FROM rfqs f JOIN business_entities e ON e.id=f.id AND e.organization_id=f.organization_id JOIN suppliers s ON s.id=f.supplier_id AND s.organization_id=f.organization_id
            WHERE f.organization_id=? AND f.requisition_id=? ORDER BY f.folio', [$org, $rid]);
        foreach ($rfqs as &$x) { $x['item_count'] = (int) $x['item_count']; $x['imported'] = (bool) $x['imported']; }
        unset($x);
        return ['item' => $req, 'items' => $items, 'rfqs' => $rfqs];
    }

    /** Tarjeta 6: last exchange rates recorded on a client quote and the enabled approval policies (read-only). */
    public function customerQuoteSetup(int $org): array
    {
        $fx = $this->rows('SELECT v.usd_mxn_rate,v.eur_mxn_rate,v.exchange_rate_date,v.exchange_rate_source,v.folio FROM customer_quote_versions v
            WHERE v.organization_id=? AND (v.usd_mxn_rate IS NOT NULL OR v.eur_mxn_rate IS NOT NULL) ORDER BY v.exchange_rate_date DESC,v.id DESC LIMIT 1', [$org]);
        // Por cada ámbito, la versión vigente más reciente decide (14 dic 2026: Configuración guarda versiones nuevas); si está
        // desactivada, ese ámbito no tiene política («requerir siempre 3 firmas»).
        $policies = [];
        $seen = [];
        foreach ($this->rows('SELECT id,applies_to,version_number,enabled,currency_code AS currency,unit_price_limit,document_limit,total_basis,comparison_operator,rules_json,effective_from,effective_until
            FROM approval_policy_versions WHERE organization_id=? AND (effective_from IS NULL OR effective_from<=CURDATE()) AND (effective_until IS NULL OR effective_until>=CURDATE())
            ORDER BY applies_to,version_number DESC,id DESC', [$org]) as $p) {
            if (isset($seen[$p['applies_to']])) {
                continue;
            }
            $seen[$p['applies_to']] = true;
            if ((int) $p['enabled'] !== 1) {
                continue;
            }
            $p['version_number'] = (int) $p['version_number'];
            $p['rules'] = $p['rules_json'] === null ? null : json_decode((string) $p['rules_json'], true);
            unset($p['rules_json'], $p['id'], $p['enabled']);
            $policies[] = $p;
        }
        $issuer = $this->rows('SELECT legal_name,tax_identifier,phone,email,postal_address FROM organizations WHERE id=? LIMIT 1', [$org])[0] ?? null;
        // Tarjeta 6 · «Revisó» y «Autorizó»: usuarios activos con acceso (nombre y puesto).
        // can_sign: solo un Master Admin firma en SupplyFlow (validar, revisar y autorizar); se avisa al asignar a alguien más.
        $people = $this->rows("SELECT u.public_id AS id,p.display_name AS name,p.position_title AS position,
              EXISTS (SELECT 1 FROM user_roles ur JOIN roles ro ON ro.id=ur.role_id AND ro.organization_id=ur.organization_id WHERE ur.user_id=u.id AND ur.organization_id=u.organization_id AND ro.code IN ('master_admin','legacy_role_admin')) AS can_sign
            FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id
            WHERE u.organization_id=? AND u.access_enabled=1 AND u.status_code='active' ORDER BY p.display_name,u.id", [$org]);
        foreach ($people as &$pp) { $pp['can_sign'] = (bool) $pp['can_sign']; } unset($pp);
        return ['issuer' => $issuer, 'people' => $people, 'fx' => $fx ? ['usd_mxn' => $fx[0]['usd_mxn_rate'], 'eur_mxn' => $fx[0]['eur_mxn_rate'], 'date' => $fx[0]['exchange_rate_date'], 'source' => $fx[0]['exchange_rate_source'], 'folio' => $fx[0]['folio']] : null, 'policies' => $policies];
    }

    private function facet(string $sql, int $org): array
    {
        return array_map(static fn ($r) => ['code' => (string) $r['code'], 'count' => (int) $r['count']], $this->rows($sql, [$org]));
    }

    /** @param array{page:int,page_size:int,q:string,status:string,supplier:string} $f */
    public function supplierQuotes(int $org, array $f): array
    {
        $from = 'FROM supplier_quotes q JOIN business_entities e ON e.id=q.id AND e.organization_id=q.organization_id' . sprintf(self::REQ, 'q') . sprintf(self::SUP, 'q')
            . ' JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id';
        $where = 'q.organization_id=?';
        $binds = [$org];
        if ($f['status'] !== 'all') { $where .= ' AND q.status_code=?'; $binds[] = $f['status']; }
        if ($f['supplier'] !== 'all') { $where .= ' AND se.public_id=?'; $binds[] = $f['supplier']; }
        [$sq, $sb] = self::search($f['q'], ['q.folio', 'q.supplier_reference', 'r.folio', 's.legal_name', 'c.legal_name', 'q.legacy_status', 'r.internal_reference', 'r.client_reference']);
        // Tarjeta 11: archivos asociados a la cotización (vigentes; se excluyen los reemplazados o retirados).
        $files = "FROM entity_files ef WHERE ef.organization_id=q.organization_id AND ef.entity_id=q.id AND ef.file_role NOT LIKE '%Removed' AND ef.file_role NOT LIKE '%Replaced' AND ef.file_role NOT LIKE '%.history'";
        $awarded = "EXISTS (SELECT 1 FROM awards aw WHERE aw.organization_id=q.organization_id AND aw.supplier_quote_id=q.id AND aw.status_code='active' AND aw.superseded_at IS NULL)";
        $res = $this->page("e.public_id AS id,q.folio,q.supplier_reference,q.quote_date,q.valid_until,q.currency_code AS currency,q.subtotal_amount,q.tax_amount,q.total_amount,
            q.lead_days,q.payment_terms,q.technical_score,q.document_score,q.status_code AS status,q.legacy_status,q.source_kind,
            r.folio AS requisition,c.legal_name AS client_name,se.public_id AS supplier_id,s.code AS supplier_code,s.legal_name AS supplier_name,
            (SELECT f.folio FROM rfqs f WHERE f.id=q.rfq_id AND f.organization_id=q.organization_id) AS rfq_folio,
            (SELECT COUNT(*) FROM supplier_quote_items it WHERE it.organization_id=q.organization_id AND it.supplier_quote_id=q.id) AS item_count,{$awarded} AS awarded,
            re.public_id AS requisition_id,r.client_reference,r.internal_reference,(e.imported_at IS NOT NULL OR e.legacy_id IS NOT NULL) AS imported,
            (SELECT COUNT(*) FROM supplier_quote_items it WHERE it.organization_id=q.organization_id AND it.supplier_quote_id=q.id AND it.offered=1) AS offered_count,
            (SELECT COUNT(DISTINCT aw.requisition_item_id) FROM awards aw JOIN requisition_items li ON li.id=aw.requisition_item_id AND li.organization_id=aw.organization_id
              WHERE aw.organization_id=q.organization_id AND aw.supplier_quote_id=q.id AND li.line_status='active' AND aw.status_code='active' AND aw.superseded_at IS NULL) AS awarded_lines,
            (SELECT COUNT(*) FROM requisition_items li WHERE li.organization_id=r.organization_id AND li.requisition_id=r.id AND li.line_status='active') AS req_items,
            (SELECT COUNT(*) {$files}) AS file_count,(SELECT ef.original_filename {$files} ORDER BY ef.created_at DESC,ef.id DESC LIMIT 1) AS file_name",
            $from, $where . $sq, [...$binds, ...$sb], 'COALESCE(q.quote_date,DATE(e.created_at)) DESC,q.id DESC', $f);
        foreach ($res['items'] as &$i) {
            $i['item_count'] = (int) $i['item_count']; $i['awarded'] = (bool) $i['awarded']; $i['imported'] = (bool) $i['imported'];
            foreach (['offered_count', 'awarded_lines', 'req_items', 'file_count'] as $k) { $i[$k] = (int) $i[$k]; }
        }
        unset($i);
        $res['summary'] = [
            'statuses' => $this->facet('SELECT q.status_code AS code,COUNT(*) AS count FROM supplier_quotes q WHERE q.organization_id=? GROUP BY q.status_code ORDER BY count DESC', $org),
            'suppliers' => array_map(static fn ($r) => ['id' => $r['id'], 'code' => $r['code'], 'name' => $r['name'], 'total' => (int) $r['total'], 'awarded' => (int) $r['awarded'], 'active' => (int) $r['total'] - (int) $r['awarded']], $this->rows(
                "SELECT se.public_id AS id,s.code,s.legal_name AS name,COUNT(*) AS total,COALESCE(SUM({$awarded}),0) AS awarded FROM supplier_quotes q" . sprintf(self::SUP, 'q') . ' WHERE q.organization_id=? GROUP BY se.public_id,s.code,s.legal_name ORDER BY total DESC,s.legal_name LIMIT 500', [$org])),
        ];
        return $res;
    }

    /** Internal view of a supplier quote: header + priced items (Matriz interna de proveedores). */
    public function supplierQuote(int $org, string $id): ?array
    {
        $h = $this->rows('SELECT e.public_id AS id,q.id AS db_id,q.folio,q.supplier_reference,q.quote_date,q.valid_until,q.currency_code AS currency,q.subtotal_amount,q.tax_rate_pct,q.tax_amount,q.total_amount,q.lead_days,q.payment_terms,q.technical_score,q.document_score,q.notes,q.status_code AS status,q.legacy_status,
            r.folio AS requisition,c.legal_name AS client_name,s.legal_name AS supplier_name,s.code AS supplier_code,
            q.source_kind,e.row_version AS version,(e.imported_at IS NOT NULL OR e.legacy_id IS NOT NULL) AS imported,
            (SELECT fe.public_id FROM business_entities fe WHERE fe.id=q.rfq_id AND fe.organization_id=q.organization_id) AS rfq_id,(SELECT f.folio FROM rfqs f WHERE f.id=q.rfq_id AND f.organization_id=q.organization_id) AS rfq_folio,
            (SELECT re.public_id FROM business_entities re WHERE re.id=q.requisition_id AND re.organization_id=q.organization_id) AS requisition_id,
            EXISTS (SELECT 1 FROM awards aw WHERE aw.organization_id=q.organization_id AND aw.supplier_quote_id=q.id AND aw.status_code=\'active\' AND aw.superseded_at IS NULL) AS awarded
            FROM supplier_quotes q JOIN business_entities e ON e.id=q.id AND e.organization_id=q.organization_id' . sprintf(self::REQ, 'q') . sprintf(self::SUP, 'q') . ' WHERE q.organization_id=? AND e.public_id=? LIMIT 1', [$org, $id]);
        if (! $h) {
            return null;
        }
        $q = $h[0];
        $items = $this->rows('SELECT line_number,description,category_snapshot AS category,unit_label,requested_quantity,offered,quantity,unit_price,line_subtotal FROM supplier_quote_items WHERE organization_id=? AND supplier_quote_id=? ORDER BY line_number,id', [$org, (int) $q['db_id']]);
        foreach ($items as &$i) { $i['offered'] = (bool) $i['offered']; $i['line_number'] = (int) $i['line_number']; }
        $doc = $this->rows("SELECT ef.original_filename AS name,f.size_bytes AS size FROM entity_files ef JOIN files f ON f.id=ef.file_id AND f.organization_id=ef.organization_id
            WHERE ef.organization_id=? AND ef.entity_id=? AND ef.file_role='documentFile' ORDER BY ef.created_at DESC,ef.id DESC LIMIT 1", [$org, (int) $q['db_id']]);
        unset($i, $q['db_id']);
        $q['version'] = (int) $q['version']; $q['imported'] = (bool) $q['imported']; $q['awarded'] = (bool) $q['awarded'];
        $q['document'] = $doc ? ['name' => $doc[0]['name'], 'size' => (int) $doc[0]['size']] : null;
        // Tarjeta 4: solo se editan las registradas en SupplyFlow contra una RFQ, sin adjudicación vigente y en estatus «Recibida».
        $q['edit_block'] = $q['imported'] || $q['source_kind'] !== 'explicit' || $q['rfq_id'] === null ? 'imported' : ($q['awarded'] ? 'awarded' : ($q['status'] !== 'recibida' ? 'status' : null));
        $q['editable'] = $q['edit_block'] === null;
        return ['item' => $q, 'items' => $items];
    }

    /** Current PDF of a supplier quote for download: private path checked against its size and SHA-256, or null. */
    public function supplierQuoteDocument(int $org, string $id): ?array
    {
        $r = $this->rows("SELECT f.scan_status,f.storage_backend,f.storage_key,f.size_bytes,LOWER(HEX(f.sha256)) AS sha256,ef.original_filename AS name
            FROM supplier_quotes q JOIN business_entities e ON e.id=q.id AND e.organization_id=q.organization_id
            JOIN entity_files ef ON ef.entity_id=q.id AND ef.organization_id=q.organization_id AND ef.file_role='documentFile'
            JOIN files f ON f.id=ef.file_id AND f.organization_id=ef.organization_id
            WHERE q.organization_id=? AND e.public_id=? ORDER BY ef.created_at DESC,ef.id DESC LIMIT 1", [$org, $id]);
        if (! $r) {
            return null;
        }
        $f = $r[0];
        $path = $this->privatePath($f);
        $ok = $f['scan_status'] !== 'quarantined' && $path !== '' && is_file($path) && ! is_link($path) && filesize($path) === (int) $f['size_bytes'] && hash_equals((string) $f['sha256'], (string) hash_file('sha256', $path));
        return ['available' => $ok, 'path' => $ok ? $path : null, 'name' => $f['name'], 'size' => (int) $f['size_bytes']];
    }

    /** Path of a private quote file on this machine ('' when its storage is unknown). Needs storage_backend and storage_key. */
    private function privatePath(array $f): string
    {
        $path = '';
        if ($f['storage_backend'] === 'supplyflow_quote_private_v1' && preg_match('~^[1-9][0-9]*/[a-f0-9]{64}$~D', (string) $f['storage_key'])) {
            $path = WRITEPATH . 'supplyflow_quotes/files/' . $f['storage_key'];
        } elseif ($f['storage_backend'] === 'supplyflow_rf1_private' && preg_match('~^[1-9][0-9]*/[a-f0-9]{64}$~D', (string) $f['storage_key'])) {
            $path = WRITEPATH . 'supplyflow_rf1/files/' . $f['storage_key'];
        } elseif ($f['storage_backend'] === 'supplyflow_local_private_v1' && preg_match('~^imports/' . RequisitionRecoveryRepository::SOURCE_HASH . '/files/([a-f0-9]{64}\.(?:pdf|png|jpg|bin))$~D', (string) $f['storage_key'], $m)) {
            $path = '/run/supply-import-files/' . $m[1];
        }
        return $path;
    }

    /**
     * Private file of a client-quote version (Fase 1): the official PDF ('issued') or the evidence of the client's decision
     * ('evidence'). null when the quote does not exist or has no such file.
     */
    public function customerQuoteFile(int $org, string $id, string $kind): ?array
    {
        $sql = $kind === 'issued'
            ? "SELECT f.scan_status,f.storage_backend,f.storage_key,f.size_bytes,f.detected_mime AS mime,LOWER(HEX(f.sha256)) AS sha256,ef.original_filename AS name
               FROM customer_quote_versions v JOIN business_entities e ON e.id=v.id AND e.organization_id=v.organization_id
               JOIN entity_files ef ON ef.entity_id=v.id AND ef.organization_id=v.organization_id AND ef.file_role='issuedDocument'
               JOIN files f ON f.id=ef.file_id AND f.organization_id=ef.organization_id WHERE v.organization_id=? AND e.public_id=? ORDER BY ef.id DESC LIMIT 1"
            : "SELECT f.scan_status,f.storage_backend,f.storage_key,f.size_bytes,f.detected_mime AS mime,LOWER(HEX(f.sha256)) AS sha256,JSON_VALUE(d.external_actor_snapshot,'$.evidence_name') AS name
               FROM customer_quote_versions v JOIN business_entities e ON e.id=v.id AND e.organization_id=v.organization_id
               JOIN customer_quote_decisions d ON d.customer_quote_version_id=v.id AND d.organization_id=v.organization_id
               JOIN files f ON f.id=d.evidence_file_id AND f.organization_id=d.organization_id WHERE v.organization_id=? AND e.public_id=? ORDER BY d.id DESC LIMIT 1";
        $r = $this->rows($sql, [$org, $id]);
        if (! $r) {
            return null;
        }
        $f = $r[0];
        $path = $this->privatePath($f);
        $ok = $f['scan_status'] !== 'quarantined' && $path !== '' && is_file($path) && ! is_link($path) && filesize($path) === (int) $f['size_bytes'] && hash_equals((string) $f['sha256'], (string) hash_file('sha256', $path));
        return ['available' => $ok, 'path' => $ok ? $path : null, 'name' => (string) ($f['name'] ?: ($kind === 'issued' ? 'cotizacion.pdf' : 'evidencia')), 'mime' => (string) $f['mime'], 'size' => (int) $f['size_bytes']];
    }

    /** Without requisition: requisitions with supplier quotes. With requisition: items × offers (comparativo). */
    public function comparison(int $org, string $requisition): array
    {
        if ($requisition === 'all') {
            return ['requisitions' => array_map(static fn ($r) => ['id' => $r['id'], 'folio' => $r['folio'], 'client_name' => $r['client_name'], 'quotes' => (int) $r['quotes'], 'suppliers' => (int) $r['suppliers']], $this->rows(
                'SELECT re.public_id AS id,r.folio,c.legal_name AS client_name,COUNT(*) AS quotes,COUNT(DISTINCT q.supplier_id) AS suppliers FROM supplier_quotes q
                 JOIN requisitions r ON r.id=q.requisition_id AND r.organization_id=q.organization_id JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id
                 JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id WHERE q.organization_id=? GROUP BY re.public_id,r.folio,c.legal_name ORDER BY r.folio LIMIT 1000', [$org]))];
        }
        $req = $this->rows('SELECT r.id,r.folio,c.legal_name AS client_name,re.public_id AS public_id,r.internal_reference,r.project_reference_snapshot AS project,r.contract_reference_snapshot AS contract,
            r.budget_amount,r.currency_code AS currency,r.need_date,r.delivery_place,c.tax_identifier AS client_tax_id,c.code AS client_code,
            (SELECT rv.min_quotes FROM requisition_reviews rv WHERE rv.organization_id=r.organization_id AND rv.requisition_id=r.id ORDER BY rv.id DESC LIMIT 1) AS min_quotes,
            (SELECT rv.folio FROM requisition_reviews rv WHERE rv.organization_id=r.organization_id AND rv.requisition_id=r.id ORDER BY rv.id DESC LIMIT 1) AS review_folio
            FROM requisitions r JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id WHERE r.organization_id=? AND re.public_id=? LIMIT 1', [$org, $requisition]);
        if (! $req) {
            return ['requisition' => null, 'lines' => [], 'offers' => []];
        }
        $rid = (int) $req[0]['id'];
        $lines = $this->rows('SELECT li.id,li.public_id,li.line_number,li.description,li.quantity,li.unit_label,li.category_label_snapshot AS category,li.line_status FROM requisition_items li WHERE li.organization_id=? AND li.requisition_id=? ORDER BY li.line_number,li.id LIMIT 500', [$org, $rid]);
        $offers = $this->rows("SELECT it.requisition_item_id AS line_id,qe.public_id AS quote_id,q.folio AS quote_folio,s.legal_name AS supplier_name,q.currency_code AS currency,it.offered,it.quantity,it.unit_price,it.line_subtotal,q.lead_days,q.status_code AS status,q.legacy_status,
              EXISTS (SELECT 1 FROM awards aw WHERE aw.organization_id=it.organization_id AND aw.requisition_item_id=it.requisition_item_id AND aw.supplier_quote_id=q.id AND aw.status_code='active' AND aw.superseded_at IS NULL) AS awarded
            FROM supplier_quote_items it JOIN supplier_quotes q ON q.id=it.supplier_quote_id AND q.organization_id=it.organization_id JOIN business_entities qe ON qe.id=q.id AND qe.organization_id=q.organization_id
            JOIN suppliers s ON s.id=q.supplier_id AND s.organization_id=q.organization_id WHERE it.organization_id=? AND it.requisition_id=? AND it.requisition_item_id IS NOT NULL ORDER BY it.requisition_item_id,it.unit_price", [$org, $rid]);
        $map = [];
        foreach ($lines as $l) { $map[(int) $l['id']] = ['id' => $l['public_id'], 'line_number' => (int) $l['line_number'], 'description' => $l['description'], 'quantity' => $l['quantity'], 'unit_label' => $l['unit_label'], 'category' => $l['category'], 'line_status' => $l['line_status'], 'award' => null, 'offers' => []]; }
        foreach ($offers as $o) {
            $k = (int) $o['line_id'];
            if (! isset($map[$k])) { continue; }
            unset($o['line_id']);
            $o['offered'] = (bool) $o['offered']; $o['awarded'] = (bool) $o['awarded'];
            $map[$k]['offers'][] = $o;
        }
        // Additive (tarjeta 5): current definitive award per line, quote summary per supplier and current POs. Read-only.
        foreach ($this->rows("SELECT aw.requisition_item_id AS line_id,qe.public_id AS quote_id,s.legal_name AS supplier_name,aw.quantity,aw.unit_price,aw.subtotal_amount,aw.currency_code AS currency
            FROM awards aw JOIN suppliers s ON s.id=aw.supplier_id AND s.organization_id=aw.organization_id LEFT JOIN business_entities qe ON qe.id=aw.supplier_quote_id AND qe.organization_id=aw.organization_id
            WHERE aw.organization_id=? AND aw.requisition_id=? AND aw.status_code='active' AND aw.superseded_at IS NULL ORDER BY aw.id", [$org, $rid]) as $a) {
            $k = (int) $a['line_id'];
            if (isset($map[$k]) && $map[$k]['award'] === null) { unset($a['line_id']); $map[$k]['award'] = $a; }
        }
        $quotes = $this->rows("SELECT qe.public_id AS id,q.folio,se.public_id AS supplier_id,s.legal_name AS supplier_name,s.code AS supplier_code,q.supplier_reference,q.quote_date,q.valid_until,q.currency_code AS currency,
              q.subtotal_amount,q.tax_amount,q.total_amount,q.lead_days,q.payment_terms,q.technical_score,q.document_score,q.status_code AS status,q.legacy_status,
              (SELECT COUNT(*) FROM supplier_quote_items it WHERE it.organization_id=q.organization_id AND it.supplier_quote_id=q.id AND it.offered=1 AND it.requisition_item_id IS NOT NULL) AS offered_lines,
              (SELECT COUNT(DISTINCT aw.requisition_item_id) FROM awards aw WHERE aw.organization_id=q.organization_id AND aw.supplier_quote_id=q.id AND aw.status_code='active' AND aw.superseded_at IS NULL) AS awarded_lines
            FROM supplier_quotes q JOIN business_entities qe ON qe.id=q.id AND qe.organization_id=q.organization_id JOIN suppliers s ON s.id=q.supplier_id AND s.organization_id=q.organization_id
            JOIN business_entities se ON se.id=s.id AND se.organization_id=s.organization_id WHERE q.organization_id=? AND q.requisition_id=? ORDER BY q.total_amount,q.id", [$org, $rid]);
        foreach ($quotes as &$x) { foreach (['offered_lines', 'awarded_lines'] as $k) { $x[$k] = (int) $x[$k]; } $x['lead_days'] = $x['lead_days'] === null ? null : (float) $x['lead_days']; }
        unset($x);
        $orders = $this->rows("SELECT e.public_id AS id,po.folio,po.version_number,s.legal_name AS supplier_name,po.currency_code AS currency,po.total_amount,po.order_date,
              COALESCE(po.legacy_status,po.operational_status) AS status,(SELECT COUNT(*) FROM purchase_order_items it WHERE it.organization_id=po.organization_id AND it.purchase_order_id=po.id) AS item_count
            FROM purchase_order_requisitions pr JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id
            JOIN business_entities e ON e.id=po.id AND e.organization_id=po.organization_id JOIN suppliers s ON s.id=po.supplier_id AND s.organization_id=po.organization_id
            WHERE pr.organization_id=? AND pr.requisition_id=? AND " . self::PO_LATEST . " AND NOT " . self::PO_CANCELLED . " ORDER BY po.folio", [$org, $rid]);
        foreach ($orders as &$o) { $o['item_count'] = (int) $o['item_count']; $o['version_number'] = (int) $o['version_number']; }
        unset($o);
        $h = $req[0];
        $requisitionInfo = ['id' => $h['public_id'], 'folio' => $h['folio'], 'client_name' => $h['client_name'], 'internal_reference' => $h['internal_reference'], 'project' => $h['project'], 'contract' => $h['contract'],
            'budget_amount' => $h['budget_amount'], 'currency' => $h['currency'], 'need_date' => $h['need_date'], 'delivery_place' => $h['delivery_place'], 'client_tax_id' => $h['client_tax_id'], 'client_code' => $h['client_code'], 'min_quotes' => $h['min_quotes'] === null ? null : (int) $h['min_quotes'], 'review_folio' => $h['review_folio'],
            'item_count' => count(array_filter($map, static fn ($l) => $l['line_status'] === 'active'))];
        // Cotización al cliente de la requisición para la tarjeta 6 (lectura): primero su borrador interno de SupplyFlow, si existe (es
        // la que se edita; en expedientes importados una requisición puede tener varias familias), y si no, la de revisión más alta.
        $cqv = $this->rows("SELECT ve.public_id AS id,v.folio,v.version_number,COALESCE(v.legacy_revision_number,v.version_number-1) AS revision,v.document_status,v.client_decision_status,v.legacy_status,v.currency_code AS currency,v.total_amount,
              v.internal_approval_status,ve.row_version AS row_version,(ve.imported_at IS NOT NULL OR ve.legacy_id IS NOT NULL) AS imported,
              (SELECT COUNT(*) FROM customer_quote_versions x WHERE x.organization_id=v.organization_id AND x.customer_quote_id=v.customer_quote_id) AS versions
            FROM customer_quote_versions v JOIN business_entities ve ON ve.id=v.id AND ve.organization_id=v.organization_id
            WHERE v.organization_id=? AND v.requisition_id=? ORDER BY (ve.imported_at IS NULL AND ve.legacy_id IS NULL AND v.document_status='draft' AND v.internal_approval_status='not_requested' AND v.client_decision_status='not_recorded') DESC,COALESCE(v.legacy_revision_number,v.version_number-1) DESC,v.version_number DESC,v.id DESC LIMIT 1", [$org, $rid]);
        $customerQuote = $cqv ? ['revision' => (int) $cqv[0]['revision'], 'version_number' => (int) $cqv[0]['version_number'], 'versions' => (int) $cqv[0]['versions'], 'row_version' => (int) $cqv[0]['row_version'],
            'imported' => (bool) $cqv[0]['imported'],
            // Tarjeta 6: borrador interno registrado en SupplyFlow que aún no se envía a revisión, autoriza ni envía (se puede editar).
            'editable_draft' => ! $cqv[0]['imported'] && $cqv[0]['document_status'] === 'draft' && $cqv[0]['internal_approval_status'] === 'not_requested' && $cqv[0]['client_decision_status'] === 'not_recorded'] + $cqv[0] : null;
        return ['requisition' => $requisitionInfo, 'lines' => array_values($map), 'quotes' => $quotes, 'orders' => $orders, 'customer_quote' => $customerQuote];
    }

    /** @param array{page:int,page_size:int,q:string,decision:string,client:string,scope:string} $f */
    public function customerQuotes(int $org, array $f, int $actor = 0): array
    {
        $from = 'FROM customer_quote_versions v JOIN business_entities e ON e.id=v.id AND e.organization_id=v.organization_id JOIN customer_quotes cq ON cq.id=v.customer_quote_id AND cq.organization_id=v.organization_id'
            . sprintf(self::REQ, 'v') . ' JOIN business_entities ce ON ce.id=c.id AND ce.organization_id=c.organization_id JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id';
        $latest = 'NOT EXISTS (SELECT 1 FROM customer_quote_versions nx WHERE nx.organization_id=v.organization_id AND nx.customer_quote_id=v.customer_quote_id AND nx.version_number>v.version_number)';
        $scope = $f['scope'] === 'current' ? ' AND ' . $latest : '';
        $where = 'v.organization_id=?' . $scope;
        $binds = [$org];
        $key = self::STATUS_KEY;
        if ($f['decision'] !== 'all') { $where .= ' AND v.client_decision_status=?'; $binds[] = $f['decision']; }
        if ($f['client'] !== 'all') { $where .= ' AND ce.public_id=?'; $binds[] = $f['client']; }
        if (($f['status'] ?? 'all') !== 'all') { $where .= " AND ({$key})=?"; $binds[] = $f['status']; }
        if (($f['group'] ?? 'all') !== 'all') { $where .= " AND ({$key}) IN (" . self::groupKeys($f['group']) . ')'; }
        [$sq, $sb] = self::search($f['q'], ['v.folio', 'cq.series_reference', 'r.folio', 'c.legal_name', 'v.legacy_status', 'r.internal_reference', 'r.client_reference', self::statusKeyLabel()]);
        // Tarjeta 8: eligibility of MODIFICAR DESDE REQ. (R3A) for the current revision; superseded revisions point to the current one.
        $block = "CASE WHEN NOT {$latest} THEN 'superseded' ELSE " . self::changeBlock((string) $actor) . ' END';
        $person = static fn (string $col): string => "(SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id={$col} AND u.organization_id=v.organization_id)";
        $res = $this->page("e.public_id AS id,e.row_version,(e.imported_at IS NULL AND e.legacy_id IS NULL AND v.calculation_version='sf-cq-v1') AS supplyflow,
            (SELECT u.public_id FROM users u WHERE u.id=v.prepared_by AND u.organization_id=v.organization_id) AS preparer_id,
            JSON_VALUE(v.people_snapshots,'$.reviewerAssignedId') AS reviewer_assigned_id,JSON_VALUE(v.people_snapshots,'$.reviewerAssigned') AS reviewer_assigned,
            JSON_VALUE(v.people_snapshots,'$.approverAssignedId') AS approver_assigned_id,JSON_VALUE(v.people_snapshots,'$.approverAssigned') AS approver_assigned,
            v.folio,cq.series_reference AS series,v.version_number,COALESCE(v.legacy_revision_number,v.version_number-1) AS revision,r.client_reference,v.quote_date,v.valid_until,v.currency_code AS currency,v.subtotal_amount,v.tax_amount,v.total_amount,
            v.document_status,v.internal_approval_status,v.client_decision_status,v.legacy_status,v.legacy_client_decision,v.service_fee_enabled,v.issued_at,
            r.folio AS requisition,ce.public_id AS client_id,c.legal_name AS client_name,{$person('v.prepared_by')} AS prepared_by,{$person('v.approved_by')} AS approved_by,
            {$person('v.reviewed_by')} AS reviewed_by,(SELECT p.position_title FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=v.prepared_by AND u.organization_id=v.organization_id) AS prepared_by_position,
            r.internal_reference,re.public_id AS requisition_id,({$key}) AS status_key,JSON_VALUE(v.approval_evaluation_snapshot,'$.level') AS approval_level,IF({$latest},1,0) AS is_current,
            {$block} AS change_block,(SELECT k.folio FROM requisition_change_requests k WHERE k.organization_id=r.organization_id AND k.requisition_id=r.id AND k.status_code='pending_review' ORDER BY k.id DESC LIMIT 1) AS pending_change,
            (SELECT x.folio FROM customer_quote_versions x WHERE x.organization_id=v.organization_id AND x.customer_quote_id=v.customer_quote_id ORDER BY x.version_number DESC,x.id DESC LIMIT 1) AS current_folio,
            (SELECT COUNT(*) FROM requisition_items i WHERE i.organization_id=r.organization_id AND i.requisition_id=r.id AND i.line_status='active') AS item_count,
            (SELECT COUNT(DISTINCT aw.requisition_item_id) FROM awards aw JOIN requisition_items li ON li.id=aw.requisition_item_id AND li.organization_id=aw.organization_id
              WHERE aw.organization_id=r.organization_id AND aw.requisition_id=r.id AND li.line_status='active' AND aw.status_code='active' AND aw.superseded_at IS NULL) AS awarded_items,
            (SELECT GROUP_CONCAT(DISTINCT po.folio ORDER BY po.folio SEPARATOR ', ') FROM purchase_order_requisitions pr JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id
              WHERE pr.organization_id=r.organization_id AND pr.requisition_id=r.id AND " . self::PO_LATEST . ' AND NOT ' . self::PO_CANCELLED . ") AS purchase_orders,
            (SELECT COUNT(*) FROM customer_quote_versions x WHERE x.organization_id=v.organization_id AND x.customer_quote_id=v.customer_quote_id) AS versions,
            (SELECT d.decision_code FROM customer_quote_decisions d WHERE d.organization_id=v.organization_id AND d.customer_quote_version_id=v.id ORDER BY d.decision_at DESC,d.id DESC LIMIT 1) AS last_decision,
            (SELECT d.decision_at FROM customer_quote_decisions d WHERE d.organization_id=v.organization_id AND d.customer_quote_version_id=v.id ORDER BY d.decision_at DESC,d.id DESC LIMIT 1) AS last_decision_at",
            $from, $where . $sq, [...$binds, ...$sb], 'COALESCE(v.quote_date,DATE(e.created_at)) DESC,v.id DESC', $f);
        foreach ($res['items'] as &$i) {
            $i['version_number'] = (int) $i['version_number']; $i['revision'] = (int) $i['revision']; $i['versions'] = (int) $i['versions']; $i['service_fee_enabled'] = (bool) $i['service_fee_enabled'];
            $i['is_current'] = (bool) $i['is_current']; $i['approval_level'] = $i['approval_level'] !== null && ctype_digit((string) $i['approval_level']) ? (int) $i['approval_level'] : null;
            $i['can_request_change'] = $i['change_block'] === null;
            $i['item_count'] = (int) $i['item_count']; $i['awarded_items'] = (int) $i['awarded_items'];
            $i['row_version'] = (int) $i['row_version']; $i['supplyflow'] = (bool) $i['supplyflow'];
        }
        unset($i);
        $pendingKeys = "'draft','review','authorized','sent','change_requested'";
        $cardFrom = "FROM customer_quote_versions v JOIN requisitions r ON r.id=v.requisition_id AND r.organization_id=v.organization_id JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id
                 JOIN business_entities ce ON ce.id=c.id AND ce.organization_id=c.organization_id WHERE v.organization_id=?{$scope}";
        $res['summary'] = [
            'decisions' => $this->facet("SELECT v.client_decision_status AS code,COUNT(*) AS count FROM customer_quote_versions v WHERE v.organization_id=? AND {$latest} GROUP BY v.client_decision_status ORDER BY count DESC", $org),
            'clients' => array_map(static fn ($r) => ['id' => $r['id'], 'name' => $r['name'], 'total' => (int) $r['total'], 'pending' => (int) $r['pending']], $this->rows(
                "SELECT ce.public_id AS id,c.legal_name AS name,COUNT(*) AS total,COALESCE(SUM(v.client_decision_status IN ('pending','sent','issued','awaiting','change_requested')),0) AS pending
                 FROM customer_quote_versions v JOIN requisitions r ON r.id=v.requisition_id AND r.organization_id=v.organization_id JOIN clients c ON c.id=r.client_id AND c.organization_id=r.organization_id
                 JOIN business_entities ce ON ce.id=c.id AND ce.organization_id=c.organization_id WHERE v.organization_id=? AND {$latest} GROUP BY ce.public_id,c.legal_name ORDER BY total DESC,c.legal_name", [$org])),
            'money' => array_map(static fn ($r) => ['currency' => $r['currency'], 'amount' => $r['amount'], 'quotes' => (int) $r['quotes']], $this->rows("SELECT v.currency_code AS currency,SUM(v.total_amount) AS amount,COUNT(*) AS quotes FROM customer_quote_versions v WHERE v.organization_id=? AND {$latest} GROUP BY v.currency_code ORDER BY v.currency_code", [$org])),
            // Tarjeta 8 (same scope as the request, filters not applied): status facet and client cards.
            'statuses' => $this->facet("SELECT ({$key}) AS code,COUNT(*) AS count FROM customer_quote_versions v WHERE v.organization_id=?{$scope} GROUP BY code ORDER BY count DESC", $org),
            // Tarjeta 9 adds: attention (por atender), no_response (enviadas sin respuesta), change, requisitions and the primary contact.
            'client_cards' => array_map(static fn ($r) => ['id' => $r['id'], 'name' => $r['name'], 'total' => (int) $r['total'], 'approved' => (int) $r['approved'], 'pending' => (int) $r['pending'],
                'attention' => (int) $r['attention'], 'no_response' => (int) $r['no_response'], 'change' => (int) $r['change_requested'], 'requisitions' => (int) $r['requisitions'], 'contact' => $r['contact']], $this->rows(
                "SELECT ce.public_id AS id,c.legal_name AS name,COUNT(*) AS total,COALESCE(SUM(({$key})='approved'),0) AS approved,COALESCE(SUM(({$key}) IN ({$pendingKeys})),0) AS pending,
                 COALESCE(SUM(({$key}) IN (" . self::groupKeys('attention') . ")),0) AS attention,COALESCE(SUM(({$key}) IN (" . self::groupKeys('client') . ")),0) AS no_response,
                 COALESCE(SUM(({$key})='change_requested'),0) AS change_requested,COUNT(DISTINCT v.requisition_id) AS requisitions,
                 (SELECT pc.display_name FROM party_contacts pc WHERE pc.organization_id=c.organization_id AND pc.owner_entity_id=c.id ORDER BY pc.is_primary DESC,pc.source_ordinal,pc.id LIMIT 1) AS contact
                 {$cardFrom} GROUP BY ce.public_id,c.legal_name,c.id,c.organization_id ORDER BY c.legal_name", [$org])),
        ];
        return $res;
    }

    /** Client-facing quote version (no internal cost columns) + its decisions and the whole version history. */
    public function customerQuote(int $org, string $id): ?array
    {
        $h = $this->rows('SELECT e.public_id AS id,v.id AS db_id,v.customer_quote_id AS cq_id,v.folio,v.version_number,v.quote_date,v.valid_until,v.currency_code AS currency,v.subtotal_amount,v.discount_amount,v.tax_rate_pct,v.tax_amount,v.total_amount,
            v.service_fee_enabled,v.service_fee_total_amount,v.document_status,v.internal_approval_status,v.client_decision_status,v.legacy_status,v.delivery_place,v.lead_time_text,v.payment_terms,v.warranty_text,v.inclusions_text,v.exclusions_text,v.notes,
            r.folio AS requisition,c.legal_name AS client_name,c.tax_identifier AS client_tax_id,
            (SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=v.prepared_by AND u.organization_id=v.organization_id) AS prepared_by,
            (SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=v.reviewed_by AND u.organization_id=v.organization_id) AS reviewed_by,
            (SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=v.approved_by AND u.organization_id=v.organization_id) AS approved_by,
            COALESCE(v.legacy_revision_number,v.version_number-1) AS revision,v.third_party_taxable_amount,v.third_party_tax_amount,v.third_party_total_amount,
            v.service_fee_rate_pct,v.service_fee_subtotal_amount,v.service_fee_tax_rate_pct,v.service_fee_tax_amount,
            r.client_reference,r.internal_reference,r.project_reference_snapshot AS project,r.contract_reference_snapshot AS contract,
            (SELECT pc.display_name FROM party_contacts pc WHERE pc.organization_id=c.organization_id AND pc.owner_entity_id=c.id ORDER BY pc.is_primary DESC,pc.source_ordinal,pc.id LIMIT 1) AS client_contact,
            (SELECT cc.value FROM party_contact_channels cc WHERE cc.organization_id=c.organization_id AND cc.owner_entity_id=c.id AND cc.channel_type=\'email\' ORDER BY cc.is_primary DESC,cc.source_ordinal,cc.id LIMIT 1) AS client_email,
            (SELECT cc.value FROM party_contact_channels cc WHERE cc.organization_id=c.organization_id AND cc.owner_entity_id=c.id AND cc.channel_type=\'phone\' ORDER BY cc.is_primary DESC,cc.source_ordinal,cc.id LIMIT 1) AS client_phone,
            (SELECT p.position_title FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=v.prepared_by AND u.organization_id=v.organization_id) AS prepared_by_position,
            (SELECT p.position_title FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=v.reviewed_by AND u.organization_id=v.organization_id) AS reviewed_by_position,
            (SELECT p.position_title FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=v.approved_by AND u.organization_id=v.organization_id) AS approved_by_position,
            JSON_VALUE(v.people_snapshots,\'$.reviewerAssigned\') AS reviewer_assigned,JSON_VALUE(v.people_snapshots,\'$.reviewerAssignedPosition\') AS reviewer_assigned_position,
            JSON_VALUE(v.people_snapshots,\'$.approverAssigned\') AS approver_assigned,JSON_VALUE(v.people_snapshots,\'$.approverAssignedPosition\') AS approver_assigned_position,
            e.row_version AS version,(e.imported_at IS NULL AND e.legacy_id IS NULL AND v.calculation_version=\'sf-cq-v1\') AS supplyflow,v.issued_at,
            NOT EXISTS (SELECT 1 FROM customer_quote_versions nx WHERE nx.organization_id=v.organization_id AND nx.customer_quote_id=v.customer_quote_id AND nx.version_number>v.version_number) AS is_current
            FROM customer_quote_versions v JOIN business_entities e ON e.id=v.id AND e.organization_id=v.organization_id' . sprintf(self::REQ, 'v') . ' WHERE v.organization_id=? AND e.public_id=? LIMIT 1', [$org, $id]);
        if (! $h) {
            return null;
        }
        $v = $h[0];
        $vid = (int) $v['db_id']; $cq = (int) $v['cq_id'];
        unset($v['db_id'], $v['cq_id']);
        $v['service_fee_enabled'] = (bool) $v['service_fee_enabled'];
        $v['revision'] = (int) $v['revision'];
        $v['version'] = (int) $v['version']; $v['supplyflow'] = (bool) $v['supplyflow']; $v['is_current'] = (bool) $v['is_current'];
        $items = $this->rows('SELECT line_number,description,brand_model,unit_label,quantity,unit_price,line_subtotal FROM customer_quote_items WHERE organization_id=? AND customer_quote_version_id=? ORDER BY line_number,id', [$org, $vid]);
        // Registradas en SupplyFlow: «actor» es quien decide por el cliente (declarado) y «recorded_by» quien lo registró con su sesión.
        $decisions = $this->rows("SELECT d.decision_code,d.decision_at,d.decision_channel,d.note,d.provenance,
              COALESCE(JSON_VALUE(d.external_actor_snapshot,'$.client_actor'),(SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=d.actor_user_id AND u.organization_id=d.organization_id)) AS actor,
              (SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=d.actor_user_id AND u.organization_id=d.organization_id) AS recorded_by,
              d.recorded_at,(d.evidence_file_id IS NOT NULL) AS has_evidence,JSON_VALUE(d.external_actor_snapshot,'$.evidence_name') AS evidence_name,
              LOWER(HEX(d.document_sha256)) AS document_sha256,JSON_VALUE(d.external_actor_snapshot,'$.time_declared') AS time_declared
            FROM customer_quote_decisions d WHERE d.organization_id=? AND d.customer_quote_version_id=? ORDER BY d.decision_at,d.id", [$org, $vid]);
        foreach ($decisions as &$d) { $d['has_evidence'] = (bool) $d['has_evidence']; $d['time_declared'] = $d['time_declared'] === null ? null : $d['time_declared'] === 'true'; } unset($d);
        // PDF oficial (tarjeta 7) y registro del envío (tarjeta 9): solo existen en cotizaciones de SupplyFlow.
        $pdf = $this->rows("SELECT LOWER(HEX(f.sha256)) AS sha256,f.size_bytes AS size,ef.original_filename AS name,ef.created_at AS at FROM entity_files ef
            JOIN files f ON f.id=ef.file_id AND f.organization_id=ef.organization_id WHERE ef.organization_id=? AND ef.entity_id=? AND ef.file_role='issuedDocument' ORDER BY ef.id DESC LIMIT 1", [$org, $vid])[0] ?? null;
        $v['issued'] = $pdf === null ? null : ['at' => $v['issued_at'], 'sha256' => $pdf['sha256'], 'size' => (int) $pdf['size'], 'name' => $pdf['name']];
        $sent = $this->rows("SELECT w.payload_json,w.recorded_at,(SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=w.actor_user_id AND u.organization_id=w.organization_id) AS recorded_by
            FROM workflow_events w JOIN customer_quote_versions x ON x.id=? AND x.organization_id=w.organization_id
            WHERE w.organization_id=? AND w.entity_id=x.requisition_id AND w.workflow_code='customer_quote' AND w.action_code='cq.sent' AND JSON_VALUE(w.payload_json,'$.customer_quote')=? ORDER BY w.id DESC LIMIT 1", [$vid, $org, $id])[0] ?? null;
        if ($sent !== null) {
            $sp = json_decode((string) $sent['payload_json'], true) ?: [];
            $sent = ['at' => $sp['sent_at'] ?? null, 'channel' => $sp['channel'] ?? null, 'recipient' => $sp['recipient'] ?? null, 'recipient_contact' => $sp['recipient_contact'] ?? '',
                'note' => $sp['note'] ?? '', 'pdf_sha256' => $sp['pdf_sha256'] ?? null, 'recorded_by' => $sent['recorded_by'], 'recorded_at' => $sent['recorded_at']];
        }
        $v['sent'] = $sent;
        $versions = $this->rows('SELECT e.public_id AS id,x.folio,x.version_number,x.quote_date,x.total_amount,x.currency_code AS currency,x.client_decision_status,x.document_status FROM customer_quote_versions x JOIN business_entities e ON e.id=x.id AND e.organization_id=x.organization_id WHERE x.organization_id=? AND x.customer_quote_id=? ORDER BY x.version_number', [$org, $cq]);
        // Issuer block ("COTIZA") from the organization record; additive and read-only.
        $issuer = $this->rows('SELECT legal_name,tax_identifier,phone,email,postal_address FROM organizations WHERE id=? LIMIT 1', [$org])[0] ?? null;
        // Firmas electrónicas internas (validación del comprador, revisión, autorización) con la huella del contenido firmado.
        $signatures = $this->rows("SELECT s.signature_role AS role,s.signed_at,LOWER(HEX(s.document_sha256)) AS content_sha256,s.integrity_verification_status AS integrity,
              COALESCE((SELECT p.display_name FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.id=s.signer_user_id AND u.organization_id=s.organization_id),
                       JSON_VALUE(s.signer_snapshot,'$.name')) AS signer,JSON_VALUE(s.signer_snapshot,'$.position') AS position
            FROM signature_evidence s WHERE s.organization_id=? AND s.entity_id=? AND s.signature_role IN ('cq_buyer','cq_reviewer','cq_approver') ORDER BY s.signed_at,s.id", [$org, $vid]);
        return ['item' => $v, 'items' => $items, 'decisions' => $decisions, 'versions' => $versions, 'issuer' => $issuer, 'signatures' => $signatures];
    }

    /** Tarjeta 6: internal data of a SupplyFlow client-quote draft (costs, handling, margin) to keep editing it; null if not a draft. */
    /** Datos internos de un borrador de SupplyFlow (tarjeta 6 en modo edición); 404 para cualquier otra cotización. */
    public function customerQuoteDraft(int $org, string $id): ?array
    {
        return $this->customerQuoteInternal($org, $id, true);
    }

    /**
     * Datos internos (costos, gasto, margen, condiciones, responsables) de CUALQUIER versión, para abrirla en el formulario de la
     * tarjeta 6 como base de una nueva revisión. Solo lectura; uso interno (Master Admin).
     */
    public function customerQuoteInternal(int $org, string $id, bool $draftOnly = false): ?array
    {
        $h = $this->rows("SELECT ve.public_id AS id,v.id AS db_id,ve.row_version AS version,v.folio,COALESCE(v.legacy_revision_number,v.version_number-1) AS revision,re.public_id AS requisition_id,
              v.quote_date,v.valid_until,v.currency_code AS currency,v.exchange_rate_date,v.usd_mxn_rate,v.eur_mxn_rate,v.exchange_rate_source,
              (SELECT u.public_id FROM users u WHERE u.id=v.prepared_by AND u.organization_id=v.organization_id) AS preparer_id,
              COALESCE(JSON_VALUE(v.people_snapshots,'$.reviewerAssignedId'),(SELECT u.public_id FROM users u WHERE u.id=v.reviewed_by AND u.organization_id=v.organization_id)) AS reviewer_id,
              COALESCE(JSON_VALUE(v.people_snapshots,'$.approverAssignedId'),(SELECT u.public_id FROM users u WHERE u.id=v.approved_by AND u.organization_id=v.organization_id)) AS approver_id,
              (ve.imported_at IS NOT NULL OR ve.legacy_id IS NOT NULL) AS imported,COALESCE(v.legacy_status,v.document_status) AS status,v.document_status,v.internal_approval_status,v.client_decision_status,
              (SELECT se.public_id FROM business_entities se WHERE se.id=v.supersedes_version_id AND se.organization_id=v.organization_id) AS supersedes_id,v.delivery_place,v.lead_time_text,v.payment_terms,v.warranty_text,
              v.inclusions_text,v.exclusions_text,v.notes,v.discount_rate_pct,v.tax_rate_pct,v.service_fee_enabled,v.service_fee_rate_pct,v.service_fee_comments,v.total_amount,v.approval_evaluation_snapshot,
              NOT EXISTS (SELECT 1 FROM customer_quote_versions nx WHERE nx.organization_id=v.organization_id AND nx.customer_quote_id=v.customer_quote_id AND nx.version_number>v.version_number) AS is_current
            FROM customer_quote_versions v JOIN business_entities ve ON ve.id=v.id AND ve.organization_id=v.organization_id JOIN business_entities re ON re.id=v.requisition_id AND re.organization_id=v.organization_id
            WHERE v.organization_id=? AND ve.public_id=? AND ve.archived_at IS NULL" . ($draftOnly ? " AND ve.imported_at IS NULL AND ve.legacy_id IS NULL AND v.document_status='draft' AND v.internal_approval_status='not_requested'
              AND v.client_decision_status='not_recorded'" : '') . ' LIMIT 1', [$org, $id]);
        if (! $h) {
            return null;
        }
        $d = $h[0];
        $items = $this->rows('SELECT li.public_id AS line_id,i.line_number,i.brand_model,i.quantity,i.extra_amount AS handling,i.charge_pct AS margin,i.cost_source_text,i.cost_amount,i.original_cost_amount,i.original_cost_currency,i.unit_price,i.line_subtotal,(i.award_id IS NOT NULL) AS from_award
            FROM customer_quote_items i JOIN requisition_items li ON li.id=i.requisition_item_id AND li.organization_id=i.organization_id WHERE i.organization_id=? AND i.customer_quote_version_id=? ORDER BY i.line_number,i.id', [$org, (int) $d['db_id']]);
        unset($d['db_id']);
        $d['version'] = (int) $d['version']; $d['revision'] = (int) $d['revision']; $d['service_fee_enabled'] = (bool) $d['service_fee_enabled'];
        $d['imported'] = (bool) $d['imported']; $d['is_current'] = (bool) $d['is_current']; foreach ($items as &$it) { $it['from_award'] = (bool) $it['from_award']; } unset($it);
        $d['approval_evaluation'] = $d['approval_evaluation_snapshot'] === null ? null : json_decode((string) $d['approval_evaluation_snapshot'], true);
        unset($d['approval_evaluation_snapshot']);
        return ['item' => $d, 'items' => $items];
    }

    /** Spanish status label of a client quote version: the original (imported) label wins; otherwise derived from codes. */
    private const STATUS_LABEL = "COALESCE(NULLIF(TRIM(v.legacy_status),''),CASE WHEN v.document_status IN ('superseded','cancelled') THEN 'Sustituida'
        WHEN v.client_decision_status='approved' THEN 'Aprobada' WHEN v.client_decision_status='rejected' THEN 'Rechazada'
        WHEN v.client_decision_status='change_requested' THEN 'Cambios solicitados'
        WHEN v.document_status='draft' AND v.internal_approval_status='approved' THEN 'Autorizada internamente' WHEN v.document_status='draft' THEN 'Borrador'
        WHEN v.document_status IN ('issued','sent') THEN 'Enviada al cliente' WHEN v.internal_approval_status='approved' THEN 'Autorizada internamente' ELSE v.document_status END)";
    /**
     * Tarjeta 8: one of the nine statuses of the original matrix filter (draft, review, authorized, sent, approved, rejected,
     * change_requested, superseded, expired) or 'other'. A superseded/cancelled version always reads as superseded; otherwise the
     * imported (legacy) label wins and, without one, the status codes decide. "expired" without a legacy label means a quote sent to
     * the client whose validity date already passed and has no client decision; it is derived for display only (nothing is stored).
     */
    /** Status of a client quote version (alias v); public so Órdenes de Compra applies the same client-approval rule. */
    public const STATUS_KEY = "CASE WHEN v.document_status IN ('superseded','cancelled') THEN 'superseded'
        WHEN v.calculation_version='sf-cq-v1' AND v.document_status='sent' AND v.client_decision_status='pending' AND v.valid_until IS NOT NULL AND v.valid_until<CURDATE() THEN 'expired'
        WHEN NULLIF(TRIM(v.legacy_status),'') IS NOT NULL THEN CASE WHEN v.legacy_status LIKE '%borrador%' THEN 'draft'
          WHEN v.legacy_status LIKE '%revisi_n interna%' OR v.legacy_status LIKE 'en revisi_n%' THEN 'review' WHEN v.legacy_status LIKE '%autorizada%' THEN 'authorized'
          WHEN v.legacy_status LIKE '%enviada%' THEN 'sent' WHEN v.legacy_status LIKE '%modificaci_n%' OR v.legacy_status LIKE '%cambios%' THEN 'change_requested'
          WHEN v.legacy_status LIKE '%rechazada%' THEN 'rejected' WHEN v.legacy_status LIKE '%aprobada%' THEN 'approved'
          WHEN v.legacy_status LIKE '%sustituida%' OR v.legacy_status LIKE '%reemplazada%' THEN 'superseded' WHEN v.legacy_status LIKE '%vencida%' THEN 'expired' ELSE 'other' END
        WHEN v.client_decision_status='approved' THEN 'approved' WHEN v.client_decision_status='rejected' THEN 'rejected'
        WHEN v.client_decision_status='change_requested' THEN 'change_requested' WHEN v.document_status='expired' THEN 'expired'
        WHEN v.document_status IN ('issued','sent') AND v.valid_until IS NOT NULL AND v.valid_until<CURDATE() THEN 'expired'
        WHEN v.document_status IN ('issued','sent') THEN 'sent' WHEN v.internal_approval_status='approved' THEN 'authorized'
        WHEN v.document_status IN ('in_review','under_review','pending_approval','submitted') OR v.internal_approval_status IN ('in_review','under_review','pending_review','submitted') THEN 'review'
        WHEN v.document_status='draft' THEN 'draft' ELSE 'other' END";
    private const STATUS_KEY_ES = ['draft' => 'Borrador', 'review' => 'En revisión interna', 'authorized' => 'Autorizada internamente', 'sent' => 'Enviada al cliente', 'approved' => 'Aprobada',
        'rejected' => 'Rechazada', 'change_requested' => 'Solicitud de modificación', 'superseded' => 'Sustituida', 'expired' => 'Vencida'];

    /**
     * Tarjeta 9 (decisión del cliente): groups of STATUS_KEY. prep = preparación interna; client = enviadas sin respuesta
     * (incluye vencidas sin decisión); change = requieren nueva revisión; attention = prep + client + change (por atender).
     */
    private const GROUPS = ['prep' => ['draft', 'review', 'authorized'], 'client' => ['sent', 'expired'], 'approved' => ['approved'], 'change' => ['change_requested'],
        'rejected' => ['rejected'], 'attention' => ['draft', 'review', 'authorized', 'sent', 'expired', 'change_requested']];

    /** Quoted literal list of a group (constant values only, never user input). */
    private static function groupKeys(string $group): string
    {
        return implode(',', array_map(static fn ($k) => "'{$k}'", self::GROUPS[$group]));
    }

    /** Spanish label of STATUS_KEY, so the matrix search finds "aprobada", "vencida"… */
    private static function statusKeyLabel(): string
    {
        $when = implode(' ', array_map(static fn ($k, $v) => "WHEN '{$k}' THEN '{$v}'", array_keys(self::STATUS_KEY_ES), self::STATUS_KEY_ES));
        return '(CASE (' . self::STATUS_KEY . ") {$when} ELSE COALESCE(NULLIF(TRIM(v.legacy_status),''),v.document_status) END)";
    }

    /**
     * Why the signed-in Master Admin may not file a controlled modification (R3A) on requisition r/re (NULL = allowed).
     * Mirrors RequisitionChangeRepository::create, which stays the only authority. $actor is '?' (bound) or a literal int.
     */
    private static function changeBlock(string $actor): string
    {
        $pending = "(SELECT k.folio FROM requisition_change_requests k WHERE k.organization_id=r.organization_id AND k.requisition_id=r.id AND k.status_code='pending_review' ORDER BY k.id DESC LIMIT 1)";
        $rf1 = "EXISTS(SELECT 1 FROM requisition_revision_snapshots rs WHERE rs.organization_id=r.organization_id AND rs.requisition_id=r.id AND rs.provenance='system' AND rs.snapshot_schema_version=2
            AND JSON_UNQUOTE(JSON_EXTRACT(rs.snapshot_json,'$.origin'))='supplyflow_recovery_rf1')";
        return "CASE WHEN re.archived_at IS NOT NULL OR re.imported_at IS NOT NULL THEN 'imported' WHEN NOT {$rf1} THEN 'not_rf1' WHEN re.created_by<>{$actor} THEN 'not_owner'
            WHEN {$pending} IS NOT NULL THEN 'pending_change' ELSE NULL END";
    }

    /** pending | approved | closed (superseded, cancelled or rejected) — filter groups of the original design. */
    private const STATUS_GROUP = "CASE WHEN v.document_status IN ('superseded','cancelled') OR v.client_decision_status IN ('rejected','cancelled') THEN 'closed'
        WHEN v.client_decision_status='approved' THEN 'approved' ELSE 'pending' END";

    /**
     * "Revisiones / modificaciones": one row per client-quote family (customer_quotes) with its first (Rev. 0) and current
     * (Rev. N) versions, the linked Change Request and whether the signed-in Master Admin may file a controlled
     * modification (R3A) on the requisition. The eligibility mirrors RequisitionChangeRepository::create, which stays the
     * only authority; nothing is written here.
     *
     * @param array{page:int,page_size:int,q:string,status:string} $f
     */
    public function revisionFamilies(int $org, int $actor, array $f): array
    {
        $ver = static fn (string $order): string => "(SELECT x.id FROM customer_quote_versions x WHERE x.organization_id=cq.organization_id AND x.customer_quote_id=cq.id ORDER BY x.version_number {$order},x.id {$order} LIMIT 1)";
        $family = 'SELECT cq.id AS cq_id,cq.organization_id AS org_id,cq.series_reference,cq.requisition_id,cq.client_id,' . $ver('DESC') . ' AS cur_id,' . $ver('ASC') . ' AS first_id,
            (SELECT COUNT(*) FROM customer_quote_versions x WHERE x.organization_id=cq.organization_id AND x.customer_quote_id=cq.id) AS revisions,
            (SELECT COUNT(*) FROM customer_quote_versions x WHERE x.organization_id=cq.organization_id AND x.customer_quote_id=cq.id AND x.client_decision_status=\'approved\') AS approved_versions,
            COALESCE((SELECT x.change_request_id FROM customer_quote_versions x WHERE x.organization_id=cq.organization_id AND x.customer_quote_id=cq.id AND x.change_request_id IS NOT NULL ORDER BY x.version_number DESC,x.id DESC LIMIT 1),
              (SELECT k.id FROM requisition_change_requests k JOIN customer_quote_versions x ON x.id=k.resulting_customer_quote_version_id AND x.organization_id=k.organization_id
               WHERE k.organization_id=cq.organization_id AND x.customer_quote_id=cq.id ORDER BY x.version_number DESC,k.id DESC LIMIT 1)) AS cr_id
            FROM customer_quotes cq WHERE cq.organization_id=?';
        $from = "FROM ({$family}) fam JOIN customer_quotes cq ON cq.id=fam.cq_id AND cq.organization_id=fam.org_id JOIN business_entities qe ON qe.id=cq.id AND qe.organization_id=cq.organization_id
            JOIN customer_quote_versions v ON v.id=fam.cur_id AND v.organization_id=fam.org_id JOIN business_entities ve ON ve.id=v.id AND ve.organization_id=v.organization_id
            JOIN customer_quote_versions v0 ON v0.id=fam.first_id AND v0.organization_id=fam.org_id
            JOIN requisitions r ON r.id=cq.requisition_id AND r.organization_id=cq.organization_id JOIN business_entities re ON re.id=r.id AND re.organization_id=r.organization_id
            JOIN clients c ON c.id=cq.client_id AND c.organization_id=cq.organization_id JOIN business_entities ce ON ce.id=c.id AND ce.organization_id=c.organization_id
            LEFT JOIN requisition_change_requests cr ON cr.id=fam.cr_id AND cr.organization_id=fam.org_id";
        $label = self::STATUS_LABEL;
        $group = self::STATUS_GROUP;
        $where = '1=1';
        $binds = [$org];
        if ($f['status'] !== 'all') { $where .= " AND ({$group})=?"; $binds[] = $f['status']; }
        [$sq, $sb] = self::search($f['q'], ['v.folio', 'cq.series_reference', 'r.folio', 'c.legal_name', 'cr.folio', $label]);
        $pending = "(SELECT k.folio FROM requisition_change_requests k WHERE k.organization_id=r.organization_id AND k.requisition_id=r.id AND k.status_code='pending_review' ORDER BY k.id DESC LIMIT 1)";
        $block = self::changeBlock('?');
        $total = (int) ($this->rows("SELECT COUNT(*) AS n {$from} WHERE {$where}{$sq}", [...$binds, ...$sb])[0]['n'] ?? 0);
        $items = $this->rows("SELECT qe.public_id AS id,cq.series_reference AS series,ve.public_id AS current_id,v.folio AS current_folio,COALESCE(v.legacy_revision_number,v.version_number-1) AS current_rev,
            v.version_number AS current_version,v.quote_date AS current_quote_date,v.valid_until,v.currency_code AS currency,v.total_amount AS current_total,v.document_status,v.internal_approval_status,
            v.client_decision_status,v.legacy_status,{$label} AS status_label,{$group} AS status_group,v0.folio AS rev0_folio,COALESCE(v0.legacy_revision_number,v0.version_number-1) AS rev0_rev,
            v0.total_amount AS rev0_total,v0.currency_code AS rev0_currency,fam.revisions,fam.approved_versions,r.folio AS requisition,re.public_id AS requisition_id,ce.public_id AS client_id,c.legal_name AS client_name,
            cr.folio AS change_request,cr.status_code AS change_request_status,cr.change_type AS change_request_type,cr.request_date AS change_request_date,{$pending} AS pending_change,{$block} AS change_block
            {$from} WHERE {$where}{$sq} ORDER BY COALESCE(v.quote_date,DATE(ve.created_at)) DESC,v.id DESC LIMIT ? OFFSET ?",
            [$actor, ...$binds, ...$sb, $f['page_size'], ($f['page'] - 1) * $f['page_size']]);
        foreach ($items as &$i) {
            foreach (['current_rev', 'current_version', 'rev0_rev', 'revisions', 'approved_versions'] as $k) { $i[$k] = (int) $i[$k]; }
            $i['can_request_change'] = $i['change_block'] === null;
        }
        unset($i);
        $s = $this->rows("SELECT COUNT(*) AS families,COALESCE(SUM(fam.revisions>1),0) AS with_rev_n,COALESCE(SUM(fam.approved_versions>0),0) AS approved,COALESCE(SUM(fam.cr_id IS NOT NULL),0) AS linked_cr,
            COALESCE(SUM(({$group})='pending'),0) AS pending,COALESCE(SUM(({$group})='approved'),0) AS current_approved,COALESCE(SUM(({$group})='closed'),0) AS closed
            FROM ({$family}) fam JOIN customer_quote_versions v ON v.id=fam.cur_id AND v.organization_id=fam.org_id", [$org])[0] ?? [];
        return ['items' => $items, 'total' => $total, 'page' => $f['page'], 'page_size' => $f['page_size'], 'summary' => array_map('intval', $s)];
    }

    /** @param array{page:int,page_size:int,q:string,status:string} $f */
    public function awards(int $org, array $f): array
    {
        $from = 'FROM awards aw' . sprintf(self::REQ, 'aw') . sprintf(self::SUP, 'aw') . ' JOIN supplier_quotes q ON q.id=aw.supplier_quote_id AND q.organization_id=aw.organization_id JOIN requisition_items li ON li.id=aw.requisition_item_id AND li.organization_id=aw.organization_id';
        $where = 'aw.organization_id=?';
        $binds = [$org];
        if ($f['status'] === 'current') { $where .= " AND aw.status_code='active' AND aw.superseded_at IS NULL"; }
        elseif ($f['status'] !== 'all') { $where .= ' AND aw.status_code=?'; $binds[] = $f['status']; }
        [$sq, $sb] = self::search($f['q'], ['r.folio', 's.legal_name', 'q.folio', 'li.description', 'c.legal_name']);
        $res = $this->page("aw.public_id AS id,r.folio AS requisition,c.legal_name AS client_name,li.line_number,li.description,s.legal_name AS supplier_name,q.folio AS quote_folio,aw.quantity,aw.unit_price,aw.subtotal_amount,aw.currency_code AS currency,aw.status_code AS status,aw.source_kind,aw.superseded_at,aw.created_at,
            (SELECT GROUP_CONCAT(DISTINCT po.folio ORDER BY po.folio SEPARATOR ', ') FROM purchase_order_requisitions pr JOIN purchase_orders po ON po.id=pr.purchase_order_id AND po.organization_id=pr.organization_id WHERE pr.organization_id=aw.organization_id AND pr.requisition_id=aw.requisition_id AND po.supplier_id=aw.supplier_id) AS purchase_orders",
            $from, $where . $sq, [...$binds, ...$sb], 'r.folio,li.line_number,aw.id', $f);
        $res['summary'] = $this->facet('SELECT aw.status_code AS code,COUNT(*) AS count FROM awards aw WHERE aw.organization_id=? GROUP BY aw.status_code ORDER BY count DESC', $org);
        return $res;
    }
}
