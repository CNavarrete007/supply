<?php

declare(strict_types=1);

namespace App\Libraries;

use Throwable;

/**
 * Cotizaciones › control interno de la cotización al cliente (30 nov 2026, autorizado por el usuario: «Revisión y autorización»).
 * Borrador → «Validar comprador» (Comprador) → «Registrar revisión» (Revisó asignado) → «Autorizar» (Autorizó asignado).
 * Mientras está en revisión, cualquiera de los tres responsables puede «Devolver a borrador» con un motivo.
 *
 * - Solo cotizaciones creadas en SupplyFlow (calculation_version sf-cq-v1); las importadas se conservan como expediente.
 * - Cada firma la registra la persona asignada con SU sesión (signature_evidence: firmante, sesión, fecha y SHA-256 del contenido
 *   exacto que firma). Revisión y autorización comprueban que el contenido es idéntico al que validó el comprador.
 * - Segregación de funciones: Comprador, Revisó y Autorizó son tres personas distintas.
 * - No envía ni emite la cotización (document_status sigue en «draft», client_decision_status en «not_recorded»): el envío al
 *   cliente y su decisión siguen bloqueados. Cuenta quotewrite (UPDATE solo de las columnas de aprobación interna).
 */
final class CustomerQuoteApprovalRepository extends QuoteWriteBase
{
    public const ACTIONS = ['validate_buyer', 'review', 'authorize', 'return'];
    private const LABEL = ['validate_buyer' => 'Validación del comprador', 'review' => 'Revisión', 'authorize' => 'Autorización', 'return' => 'Devolución a borrador'];

    /** Canonical content of the version that is signed (amounts, conditions, people and items), SHA-256. */
    private function contentHash(int $org, array $v): string
    {
        $items = $this->rows('SELECT line_number,requisition_item_id,description,brand_model,unit_label,quantity,unit_price,line_subtotal FROM customer_quote_items
            WHERE organization_id=? AND customer_quote_version_id=? ORDER BY line_number,id', [$org, $v['id']]);
        $people = json_decode((string) ($v['people_snapshots'] ?? '{}'), true) ?: [];
        $doc = ['schema' => 'sf-cq-sign-v1', 'folio' => $v['folio'], 'version_number' => (int) $v['version_number'], 'requisition_id' => (int) $v['requisition_id'],
            'currency' => $v['currency_code'], 'quote_date' => $v['quote_date'], 'valid_until' => $v['valid_until'], 'usd_mxn' => $v['usd_mxn_rate'], 'eur_mxn' => $v['eur_mxn_rate'],
            'subtotal' => $v['subtotal_amount'], 'discount' => $v['discount_amount'], 'tax' => $v['tax_amount'], 'service_fee' => $v['service_fee_total_amount'], 'total' => $v['total_amount'],
            'conditions' => [$v['delivery_place'], $v['lead_time_text'], $v['payment_terms'], $v['warranty_text'], $v['inclusions_text'], $v['exclusions_text'], $v['notes']],
            'prepared_by' => (int) $v['prepared_by'], 'reviewer' => $people['reviewerAssignedId'] ?? null, 'approver' => $people['approverAssignedId'] ?? null, 'items' => $items];
        return hash('sha256', self::json($doc), true);
    }

    private function person(int $org, int $id): array
    {
        return $this->one('SELECT u.id,u.public_id,p.display_name AS name,p.position_title AS position FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id
            WHERE u.organization_id=? AND u.id=? LIMIT 1', [$org, $id]) ?? ['id' => $id, 'public_id' => '', 'name' => '', 'position' => ''];
    }

    /**
     * @param array{id:int,session_id:int,public_id:string} $actor
     * @return array{id:string,folio:string,status:string,internal_approval_status:string,version:int,replayed:bool}
     */
    public function transition(int $org, array $actor, string $public, int $version, string $action, string $reason, string $key): array
    {
        $endpoint = 'quotes.customer_quote.' . $action . ':' . $public;
        $hash = hash('sha256', self::json(['v' => $version, 'a' => $action, 'r' => $reason]), true);
        $lock = 'supplyflow.quotes.customer.' . $org;
        $actorId = (int) $actor['id'];
        $this->lock($lock);
        $this->db->begin_transaction();
        try {
            if ($again = $this->claim($org, $actorId, $endpoint, $key, $hash)) {
                $this->db->commit();
                return $again;
            }
            $v = $this->one("SELECT v.*,ve.row_version,ve.imported_at,ve.legacy_id,r.folio AS requisition FROM customer_quote_versions v
                JOIN business_entities ve ON ve.id=v.id AND ve.organization_id=v.organization_id AND ve.entity_kind='customer_quote_version'
                JOIN requisitions r ON r.id=v.requisition_id AND r.organization_id=v.organization_id
                WHERE v.organization_id=? AND ve.public_id=? AND ve.archived_at IS NULL", [$org, $public]);
            if (! $v) {
                throw new QuoteConflict('NOT_FOUND', 'Cotización al cliente no encontrada.', 404);
            }
            // Creada en SupplyFlow: no importada y calculada por la tarjeta 6 (calculation_version del borrador interno).
            if ($v['imported_at'] !== null || $v['legacy_id'] !== null || $v['calculation_version'] !== CustomerQuoteWriteRepository::CALCULATION) {
                throw new QuoteConflict('IMPORTED_READ_ONLY', "{$v['folio']} no se creó en SupplyFlow: se conserva como expediente y no se firma aquí.");
            }
            if ($v['document_status'] !== 'draft' || $v['client_decision_status'] !== 'not_recorded') {
                throw new QuoteConflict('INVALID_STATE', "{$v['folio']} ya salió de la preparación interna.");
            }
            if ((int) $v['row_version'] !== $version) {
                throw new QuoteStale('La cotización cambió desde que se abrió. Vuelve a cargarla.');
            }
            $people = json_decode((string) ($v['people_snapshots'] ?? '{}'), true) ?: [];
            $reviewerId = (string) ($people['reviewerAssignedId'] ?? ''); $approverId = (string) ($people['approverAssignedId'] ?? '');
            if ($reviewerId === '' || $approverId === '') {
                throw new QuoteConflict('ASSIGNEES_REQUIRED', "{$v['folio']} no tiene asignados «Revisó» y «Autorizó»: ábrela en la tarjeta 6 y guárdala con ambos.");
            }
            $preparer = $this->person($org, (int) $v['prepared_by']);
            $me = (string) $actor['public_id'];
            $state = (string) $v['internal_approval_status'];
            $need = static function (bool $ok, string $who) use ($v): void {
                if (! $ok) {
                    throw new QuoteConflict('NOT_ASSIGNED_SIGNER', "Solo {$who} puede hacer este paso en {$v['folio']}. Inicia sesión con esa cuenta.");
                }
            };
            $names = function (string $pub): string { $u = $this->one('SELECT p.display_name AS n FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.public_id=? LIMIT 1', [$pub]); return $u['n'] ?? 'la persona asignada'; };
            $set = []; $role = null; $to = $state; $label = (string) $v['legacy_status'];
            $content = $this->contentHash($org, $v);
            $buyerHash = function () use ($org, $v): ?string {
                $s = $this->one("SELECT document_sha256 FROM signature_evidence WHERE organization_id=? AND entity_id=? AND signature_role='cq_buyer' ORDER BY signed_at DESC,id DESC LIMIT 1", [$org, $v['id']]);
                return $s['document_sha256'] ?? null;
            };
            if ($action === 'validate_buyer') {
                if ($state !== 'not_requested') {
                    throw new QuoteConflict('INVALID_STATE', "{$v['folio']} ya fue validada por el comprador.");
                }
                $need($me === $preparer['public_id'], ($preparer['name'] ?: 'el comprador') . ' (Comprador)');
                [$role, $to, $label] = ['cq_buyer', 'under_review', 'En revisión interna'];
            } elseif ($action === 'review') {
                if ($state !== 'under_review' || $v['reviewed_by'] !== null) {
                    throw new QuoteConflict('INVALID_STATE', $state === 'not_requested' ? "{$v['folio']} aún no la valida el comprador." : "{$v['folio']} ya fue revisada.");
                }
                $need($me === $reviewerId && $me !== $preparer['public_id'], $names($reviewerId) . ' (Revisó)');
                if (! hash_equals((string) $buyerHash(), $content)) {
                    throw new QuoteConflict('CONTENT_CHANGED', "El contenido de {$v['folio']} no coincide con el que validó el comprador; devuélvela a borrador y vuelve a validarla.");
                }
                [$role, $to] = ['cq_reviewer', 'reviewed'];
                $set['reviewed_by'] = $actorId;
            } elseif ($action === 'authorize') {
                if ($state !== 'reviewed' || $v['reviewed_by'] === null || $v['approved_by'] !== null) {
                    throw new QuoteConflict('INVALID_STATE', $state === 'approved' ? "{$v['folio']} ya está autorizada." : "{$v['folio']} primero debe revisarla quien está asignado en «Revisó».");
                }
                $reviewer = $this->person($org, (int) $v['reviewed_by']);
                $need($me === $approverId && $me !== $preparer['public_id'] && $me !== $reviewer['public_id'], $names($approverId) . ' (Autorizó)');
                if (! hash_equals((string) $buyerHash(), $content)) {
                    throw new QuoteConflict('CONTENT_CHANGED', "El contenido de {$v['folio']} no coincide con el que validó el comprador; devuélvela a borrador y vuelve a validarla.");
                }
                [$role, $to, $label] = ['cq_approver', 'approved', 'Autorizada internamente'];
                $set['approved_by'] = $actorId;
                $set['approved_content_sha256'] = $content;
            } elseif ($action === 'return') {
                if (! in_array($state, ['under_review', 'reviewed'], true)) {
                    throw new QuoteConflict('INVALID_STATE', $state === 'approved' ? "{$v['folio']} ya está autorizada: un cambio se solicita con «Solicitar modificación»." : "{$v['folio']} no está en revisión.");
                }
                $need(in_array($me, [$preparer['public_id'], $reviewerId, $approverId], true), 'el Comprador, Revisó o Autorizó asignados');
                [$to, $label] = ['not_requested', 'Borrador'];
                $set += ['reviewed_by' => null, 'approved_by' => null, 'approved_content_sha256' => null];
            } else {
                throw new \InvalidArgumentException('action');
            }
            $set['internal_approval_status'] = $to;
            $set['legacy_status'] = $label;
            $this->exec('UPDATE customer_quote_versions SET `' . implode('`=?,`', array_keys($set)) . '`=? WHERE organization_id=? AND id=?', [...array_values($set), $org, $v['id']]);
            if ($this->exec('UPDATE business_entities SET row_version=row_version+1,updated_at=UTC_TIMESTAMP(6),updated_by=? WHERE organization_id=? AND id=? AND row_version=?', [$actorId, $org, $v['id'], $version]) !== 1) {
                throw new QuoteStale('La cotización cambió desde que se abrió. Vuelve a cargarla.');
            }
            $signer = $this->person($org, $actorId);
            if ($role !== null) {
                $this->insert('signature_evidence', ['organization_id' => $org, 'entity_id' => (int) $v['id'], 'signature_role' => $role,
                    'method_label' => 'Firma electrónica interna SupplyFlow (sesión autenticada)', 'signer_user_id' => $actorId, 'signer_auth_session_id' => (int) $actor['session_id'],
                    'captured_by_user_id' => $actorId, 'capture_auth_session_id' => (int) $actor['session_id'],
                    'capture_actor_snapshot' => self::json(['public_id' => $me, 'name' => $signer['name']]),
                    'signer_snapshot' => self::json(['public_id' => $me, 'name' => $signer['name'], 'position' => $signer['position'], 'role' => self::LABEL[$action]]),
                    'signed_at' => gmdate('Y-m-d H:i:s'), 'document_sha256' => $content, 'hash_origin' => 'server', 'hashing_scope' => 'customer_quote_version',
                    'canonicalization_version' => 'sf-cq-sign-v1', 'integrity_verification_status' => 'verified',
                    'consent_statement_snapshot' => mb_substr("{$signer['name']} firma electrónicamente la " . mb_strtolower(self::LABEL[$action]) . " de la cotización al cliente {$v['folio']} (Rev. "
                        . (int) ($v['legacy_revision_number'] ?? ((int) $v['version_number'] - 1)) . ') en SupplyFlow.', 0, 1000), 'consent_recorded_at' => gmdate('Y-m-d H:i:s')]);
            }
            $hex = bin2hex($content);
            $detail = ['folio' => $v['folio'], 'requisition' => $v['requisition'], 'from' => $state, 'to' => $to, 'content_sha256' => $hex] + ($reason !== '' ? ['reason' => $reason] : []);
            $this->event($org, (int) $v['requisition_id'], $actorId, 'customer_quote', ['validate_buyer' => 'cq.buyer_validated', 'review' => 'cq.reviewed', 'authorize' => 'cq.authorized', 'return' => 'cq.returned'][$action],
                $to, ['customer_quote' => $public] + $detail, self::LABEL[$action] . " de {$v['folio']} por {$signer['name']}" . ($reason !== '' ? ": {$reason}" : '.'));
            $this->audit($org, (int) $v['id'], $actorId, 'customer_quote.' . $action, $detail);
            $out = ['id' => $public, 'folio' => $v['folio'], 'status' => $label, 'internal_approval_status' => $to, 'content_sha256' => $hex, 'version' => $version + 1, 'replayed' => false];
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
}
