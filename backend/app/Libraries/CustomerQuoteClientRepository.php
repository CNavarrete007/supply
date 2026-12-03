<?php

declare(strict_types=1);

namespace App\Libraries;

use DateTimeImmutable;
use DateTimeZone;
use Throwable;

/**
 * Cotizaciones › entrega al cliente (Fase 1, 3 dic 2026; autorizado por el usuario: «Registrar envío», solo cotizaciones de
 * SupplyFlow). Continúa el control interno (CustomerQuoteApprovalRepository) sobre la revisión VIGENTE de la serie:
 *
 *   Autorizada internamente ─issue→ PDF oficial emitido ─send→ Enviada al cliente ─decision→ Aprobada | Solicitud de modificación | Rechazada
 *
 * - issue (tarjeta 7): guarda el PDF oficial (privado, SHA-256) solo si el contenido sigue siendo el autorizado
 *   (approved_content_sha256); document_status='issued', issued_at = locked_at = ahora. Una sola vez por revisión.
 * - send (tarjeta 9): registra el envío que hizo el usuario (fecha, canal, destinatario; SupplyFlow no envía correos):
 *   document_status='sent', client_decision_status='pending'. Los datos del envío quedan en workflow_events (cq.sent).
 * - decision (tarjeta 9): customer_quote_decisions (quién la registra y con qué sesión, quién decide por el cliente, canal, motivo,
 *   evidencia opcional y la huella del PDF enviado); client_decision_status = la decisión. Una sola decisión por revisión.
 * No adjudica ni crea OC (Fase 2 / módulo de OC). Las importadas se conservan como expediente (IMPORTED_READ_ONLY).
 * Fechas declaradas (envío y decisión) en hora local del negocio; issued_at/recorded_at en UTC.
 */
final class CustomerQuoteClientRepository extends QuoteWriteBase
{
    public const ACTIONS = ['issue', 'send', 'decision'];
    public const DECISION_LABEL = ['approved' => 'Aprobada', 'change_requested' => 'Solicitud de modificación', 'rejected' => 'Rechazada'];
    private const ISSUED_ROLE = 'issuedDocument';

    /** Current revision of a SupplyFlow client quote, locked for update by the caller's transaction. */
    private function version(int $org, string $public): array
    {
        $v = $this->one("SELECT v.*,ve.row_version,ve.imported_at,ve.legacy_id,r.folio AS requisition,
              NOT EXISTS (SELECT 1 FROM customer_quote_versions nx WHERE nx.organization_id=v.organization_id AND nx.customer_quote_id=v.customer_quote_id AND nx.version_number>v.version_number) AS is_current
            FROM customer_quote_versions v
            JOIN business_entities ve ON ve.id=v.id AND ve.organization_id=v.organization_id AND ve.entity_kind='customer_quote_version'
            JOIN requisitions r ON r.id=v.requisition_id AND r.organization_id=v.organization_id
            WHERE v.organization_id=? AND ve.public_id=? AND ve.archived_at IS NULL", [$org, $public]);
        if (! $v) {
            throw new QuoteConflict('NOT_FOUND', 'Cotización al cliente no encontrada.', 404);
        }
        if ($v['imported_at'] !== null || $v['legacy_id'] !== null || $v['calculation_version'] !== CustomerQuoteWriteRepository::CALCULATION) {
            throw new QuoteConflict('IMPORTED_READ_ONLY', "{$v['folio']} no se creó en SupplyFlow: se conserva como expediente. Para continuarla crea su nueva revisión con EDITAR (tarjeta 8 o 9).");
        }
        if (! (int) $v['is_current'] || in_array($v['document_status'], ['superseded', 'cancelled'], true)) {
            throw new QuoteConflict('SUPERSEDED', "{$v['folio']} ya tiene una revisión posterior: se trabaja sobre la revisión vigente.");
        }
        return $v;
    }

    /** The official PDF of the version (sha256 hex, size, name) or null. */
    private function issuedPdf(int $org, int $vid): ?array
    {
        return $this->one("SELECT LOWER(HEX(f.sha256)) AS sha256,f.size_bytes AS size,ef.original_filename AS name FROM entity_files ef JOIN files f ON f.id=ef.file_id AND f.organization_id=ef.organization_id
            WHERE ef.organization_id=? AND ef.entity_id=? AND ef.file_role=? ORDER BY ef.id DESC LIMIT 1", [$org, $vid, self::ISSUED_ROLE]);
    }

    /** Local business date of a UTC timestamp. */
    private static function localDate(string $utc, string $tz): string
    {
        return (new DateTimeImmutable($utc, new DateTimeZone('UTC')))->setTimezone(new DateTimeZone($tz))->format('Y-m-d');
    }

    /**
     * @param array{id:int,session_id:int,public_id:string,name?:string} $actor
     * @param array{today:string,tz:string} $clock
     */
    public function run(int $org, array $actor, string $public, int $version, string $action, array $p, string $key, array $clock): array
    {
        $endpoint = 'quotes.customer_quote.' . $action . ':' . $public;
        $hash = hash('sha256', self::json(['v' => $version, 'a' => $action, 'p' => CustomerQuoteClientInput::fingerprint($p)]), true);
        $lock = 'supplyflow.quotes.customer.' . $org;
        $actorId = (int) $actor['id'];
        $this->lock($lock);
        $this->db->begin_transaction();
        try {
            if ($again = $this->claim($org, $actorId, $endpoint, $key, $hash)) {
                $this->db->commit();
                return $again;
            }
            $v = $this->version($org, $public);
            $out = match ($action) {
                'issue' => $this->issue($org, $actorId, $v, $version, $p, $public),
                'send' => $this->send($org, $actorId, $v, $version, $p, $public, $clock),
                'decision' => $this->decide($org, $actor, $v, $version, $p, $public, $clock),
                default => throw new \InvalidArgumentException('action'),
            };
            $this->finish($org, $actorId, $endpoint, $key, 200, $out);
            $this->db->commit();
            return $out;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        } finally {
            $this->unlock($lock);
        }
    }

    private function bump(int $org, int $actor, array $v, int $version): void
    {
        if ((int) $v['row_version'] !== $version || $this->exec('UPDATE business_entities SET row_version=row_version+1,updated_at=UTC_TIMESTAMP(6),updated_by=? WHERE organization_id=? AND id=? AND row_version=?',
            [$actor, $org, $v['id'], $version]) !== 1) {
            throw new QuoteStale('La cotización cambió desde que se abrió. Vuelve a cargarla.');
        }
    }

    private function issue(int $org, int $actor, array $v, int $version, array $p, string $public): array
    {
        if ($v['document_status'] !== 'draft' || $v['client_decision_status'] !== 'not_recorded') {
            throw new QuoteConflict('ALREADY_ISSUED', "{$v['folio']} ya tiene su PDF oficial emitido" . ($v['document_status'] === 'sent' ? ' y se registró su envío.' : '.'));
        }
        if ($v['internal_approval_status'] !== 'approved' || $v['approved_content_sha256'] === null) {
            throw new QuoteConflict('NOT_AUTHORIZED', "{$v['folio']} aún no está autorizada internamente: el PDF oficial se emite después de «Autorizar» (tarjeta 9).");
        }
        $this->bump($org, $actor, $v, $version);
        $content = $this->customerQuoteContentHash($org, $v);
        if (! hash_equals((string) $v['approved_content_sha256'], $content)) {
            throw new QuoteConflict('CONTENT_CHANGED', "El contenido de {$v['folio']} ya no coincide con el que se autorizó; no se emitió. Crea una nueva revisión con EDITAR.");
        }
        $doc = $p['document'];
        $file = $this->privateFile($org, $actor, $doc, 'application/pdf', 'customer_quote_issued', 'document');
        $this->insert('entity_files', ['organization_id' => $org, 'entity_id' => (int) $v['id'], 'file_id' => $file['id'], 'association_key' => 'sf-cq-issued-v1', 'file_role' => self::ISSUED_ROLE,
            'original_filename' => $doc['name'], 'declared_mime' => 'application/pdf', 'declared_size_bytes' => $doc['size'], 'created_at' => gmdate('Y-m-d H:i:s')]);
        $now = gmdate('Y-m-d H:i:s');
        $this->exec("UPDATE customer_quote_versions SET document_status='issued',issued_at=?,locked_at=? WHERE organization_id=? AND id=?", [$now, $now, $org, $v['id']]);
        $detail = ['folio' => $v['folio'], 'requisition' => $v['requisition'], 'from' => 'draft', 'to' => 'issued', 'pdf_sha256' => $doc['sha256'], 'pdf_size' => $doc['size'],
            'pdf_name' => $doc['name'], 'content_sha256' => bin2hex($content)];
        $this->event($org, (int) $v['requisition_id'], $actor, 'customer_quote', 'cq.issued', 'issued', ['customer_quote' => $public] + $detail, "PDF oficial de {$v['folio']} emitido.");
        $this->audit($org, (int) $v['id'], $actor, 'customer_quote.issue', $detail);
        return ['id' => $public, 'folio' => $v['folio'], 'status' => (string) $v['legacy_status'], 'document_status' => 'issued', 'issued_at' => $now,
            'pdf_sha256' => $doc['sha256'], 'pdf_size' => $doc['size'], 'version' => $version + 1, 'replayed' => false];
    }

    private function send(int $org, int $actor, array $v, int $version, array $p, string $public, array $clock): array
    {
        if ($v['document_status'] === 'sent' || $v['client_decision_status'] !== 'not_recorded') {
            throw new QuoteConflict('ALREADY_SENT', "{$v['folio']} ya se registró como enviada al cliente.");
        }
        if ($v['internal_approval_status'] !== 'approved') {
            throw new QuoteConflict('NOT_AUTHORIZED', "{$v['folio']} aún no está autorizada internamente.");
        }
        $pdf = $v['document_status'] === 'issued' ? $this->issuedPdf($org, (int) $v['id']) : null;
        if (! $pdf || $v['issued_at'] === null) {
            throw new QuoteConflict('NOT_ISSUED', "Primero emite el PDF oficial de {$v['folio']} en la tarjeta 7 (Formato para el cliente); ese es el documento que se registra como enviado.");
        }
        $issued = self::localDate((string) $v['issued_at'], $clock['tz']);
        if ($p['sent_date'] > $clock['today']) {
            throw new QuoteConflict('INVALID_DATE', 'El envío no puede tener fecha futura.', 422, 'sent_date');
        }
        if ($p['sent_date'] < $issued) {
            throw new QuoteConflict('INVALID_DATE', "El envío no puede ser anterior a la emisión del PDF oficial ({$issued}).", 422, 'sent_date');
        }
        $this->bump($org, $actor, $v, $version);
        $this->exec("UPDATE customer_quote_versions SET document_status='sent',client_decision_status='pending',legacy_status='Enviada al cliente' WHERE organization_id=? AND id=?", [$org, $v['id']]);
        $sentAt = $p['sent_date'] . ($p['sent_time'] !== '' ? ' ' . $p['sent_time'] : '');
        $detail = ['folio' => $v['folio'], 'requisition' => $v['requisition'], 'from' => 'issued', 'to' => 'sent', 'sent_at' => $sentAt, 'sent_date' => $p['sent_date'],
            'time_declared' => $p['sent_time'] !== '', 'timezone' => $clock['tz'], 'channel' => $p['channel'], 'recipient' => $p['recipient'],
            'recipient_contact' => $p['recipient_contact'], 'note' => $p['note'], 'pdf_sha256' => $pdf['sha256']];
        $this->event($org, (int) $v['requisition_id'], $actor, 'customer_quote', 'cq.sent', 'sent', ['customer_quote' => $public] + $detail,
            "Envío de {$v['folio']} a {$p['recipient']} registrado ({$sentAt}).");
        $this->audit($org, (int) $v['id'], $actor, 'customer_quote.send', $detail);
        return ['id' => $public, 'folio' => $v['folio'], 'status' => 'Enviada al cliente', 'document_status' => 'sent', 'client_decision_status' => 'pending', 'sent_at' => $sentAt,
            'version' => $version + 1, 'replayed' => false];
    }

    private function decide(int $org, array $actor, array $v, int $version, array $p, string $public, array $clock): array
    {
        $actorId = (int) $actor['id'];
        if (in_array($v['client_decision_status'], self::DECISIONS_DONE, true)) {
            throw new QuoteConflict('ALREADY_DECIDED', "{$v['folio']} ya tiene registrada la decisión del cliente; un cambio posterior se atiende con una nueva revisión.");
        }
        if ($v['document_status'] !== 'sent' || $v['client_decision_status'] !== 'pending') {
            throw new QuoteConflict('NOT_SENT', "Primero registra el envío de {$v['folio']} al cliente (ENVIAR AL CLIENTE).");
        }
        $sent = $this->one("SELECT JSON_VALUE(payload_json,'$.sent_date') AS d,JSON_VALUE(payload_json,'$.pdf_sha256') AS pdf FROM workflow_events
            WHERE organization_id=? AND entity_id=? AND workflow_code='customer_quote' AND action_code='cq.sent' AND JSON_VALUE(payload_json,'$.customer_quote')=? ORDER BY id DESC LIMIT 1",
            [$org, $v['requisition_id'], $public]);
        if (! $sent || ! preg_match('/^[a-f0-9]{64}$/D', (string) $sent['pdf'])) {
            throw new QuoteConflict('NOT_SENT', "No se encontró el registro del envío de {$v['folio']}.");
        }
        if ($p['date'] > $clock['today']) {
            throw new QuoteConflict('INVALID_DATE', 'La decisión no puede tener fecha futura.', 422, 'date');
        }
        if ($p['date'] < (string) $sent['d']) {
            throw new QuoteConflict('INVALID_DATE', "La decisión no puede ser anterior al envío ({$sent['d']}).", 422, 'date');
        }
        $this->bump($org, $actorId, $v, $version);
        $evidence = null;
        if ($p['evidence'] !== null) {
            $f = $this->privateFile($org, $actorId, $p['evidence'], $p['evidence']['mime'], 'customer_quote_decision_evidence', 'evidence');
            $evidence = ['id' => $f['id'], 'name' => $p['evidence']['name'], 'mime' => $p['evidence']['mime'], 'sha256' => $p['evidence']['sha256'], 'size' => $p['evidence']['size']];
        }
        $at = $p['date'] . ' ' . ($p['time'] !== '' ? $p['time'] : '00:00') . ':00';
        $expired = $v['valid_until'] !== null && $p['date'] > (string) $v['valid_until'];
        $this->insert('customer_quote_decisions', ['organization_id' => $org, 'customer_quote_version_id' => (int) $v['id'], 'decision_code' => $p['decision'], 'decision_at' => $at,
            'recorded_at' => gmdate('Y-m-d H:i:s'), 'actor_user_id' => $actorId, 'actor_client_id' => null, 'auth_session_id' => (int) $actor['session_id'],
            'external_actor_snapshot' => self::json(['client_actor' => $p['actor'], 'identity_status' => 'declared_by_internal_user', 'recorded_by' => (string) $actor['public_id'],
                'time_declared' => $p['time'] !== '', 'timezone' => $clock['tz'], 'evidence_name' => $evidence['name'] ?? null, 'valid_until_exceeded' => $expired]),
            'decision_channel' => $p['channel'], 'note' => $p['note'] === '' ? null : $p['note'], 'evidence_file_id' => $evidence['id'] ?? null,
            'document_sha256' => hex2bin((string) $sent['pdf']), 'provenance' => 'internal_recorded']);
        $label = self::DECISION_LABEL[$p['decision']];
        $this->exec('UPDATE customer_quote_versions SET client_decision_status=?,legacy_status=? WHERE organization_id=? AND id=?', [$p['decision'], $label, $org, $v['id']]);
        $detail = ['folio' => $v['folio'], 'requisition' => $v['requisition'], 'from' => 'pending', 'to' => $p['decision'], 'decision_at' => substr($at, 0, 16), 'time_declared' => $p['time'] !== '',
            'channel' => $p['channel'], 'client_actor' => $p['actor'], 'note' => $p['note'], 'pdf_sha256' => $sent['pdf'], 'valid_until_exceeded' => $expired,
            'evidence' => $evidence ? ['name' => $evidence['name'], 'mime' => $evidence['mime'], 'sha256' => $evidence['sha256'], 'size' => $evidence['size']] : null];
        $this->event($org, (int) $v['requisition_id'], $actorId, 'customer_quote', 'cq.client_decided', $p['decision'], ['customer_quote' => $public] + $detail,
            "Decisión del cliente sobre {$v['folio']}: {$label} ({$p['actor']}).");
        $this->audit($org, (int) $v['id'], $actorId, 'customer_quote.decision', $detail);
        return ['id' => $public, 'folio' => $v['folio'], 'decision' => $p['decision'], 'status' => $label, 'client_decision_status' => $p['decision'],
            'evidence' => $evidence !== null, 'valid_until_exceeded' => $expired, 'version' => $version + 1, 'replayed' => false];
    }

    private const DECISIONS_DONE = ['approved', 'change_requested', 'rejected', 'approved_legacy'];
}
