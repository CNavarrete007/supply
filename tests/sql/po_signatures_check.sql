-- Órdenes de Compra · INTEGRIDAD DE LAS FIRMAS «Compró / Comprador», «Preparó» y «Autorizó» registradas desde SupplyFlow en la
-- tarjeta 6 (solo lectura: únicamente SELECT). Revisa las firmas con canonicalization_version='sf-po-sign-v1' (las capturadas por un
-- Master Admin a nombre de la persona asignada en la OC) y la regla de una sola firma por rol y OC, incluidas las importadas del
-- sistema anterior («buyer», «prepared», «approver»). La imagen vive en el almacenamiento privado de la API (volumen
-- supply_supplyflow_api_writable); aquí solo se revisa su registro.
-- Uso: phpMyAdmin → base supplyflow_dev → pestaña SQL → pegar y Continuar. (Sandbox: bash $S/sqlq.sh < tests/sql/po_signatures_check.sql)
-- Resultado esperado: «anomalias = 0» en todas las filas de la primera consulta.
WITH sf AS (
  SELECT s.*
  FROM signature_evidence s
  WHERE s.canonicalization_version = 'sf-po-sign-v1'
), roles AS (
  -- Rol de cada firma de OC (SupplyFlow o importada), con el mismo criterio de la pantalla y del servidor.
  SELECT s.organization_id, s.entity_id,
         CASE WHEN LOWER(s.signature_role) LIKE '%buy%' OR LOWER(s.signature_role) LIKE '%compr%' THEN 'buyer'
              WHEN LOWER(s.signature_role) LIKE '%prep%' OR LOWER(s.signature_role) LIKE '%revis%' OR LOWER(s.signature_role) LIKE '%review%' THEN 'preparer'
              WHEN LOWER(s.signature_role) LIKE '%auth%' OR LOWER(s.signature_role) LIKE '%autori%' OR LOWER(s.signature_role) LIKE '%approv%' OR LOWER(s.signature_role) LIKE '%aprob%' THEN 'authorizer'
         END AS rol
  FROM signature_evidence s
  JOIN business_entities e ON e.id = s.entity_id AND e.organization_id = s.organization_id AND e.entity_kind = 'purchase_order'
)
SELECT '01 · firma sobre una OC existente (entidad purchase_order de la misma organización)' AS revision,
       (SELECT COUNT(*) FROM sf WHERE NOT EXISTS (SELECT 1 FROM purchase_orders po JOIN business_entities e ON e.id = po.id AND e.organization_id = po.organization_id
                                                   WHERE po.id = sf.entity_id AND po.organization_id = sf.organization_id AND e.entity_kind = 'purchase_order')) AS anomalias
UNION ALL SELECT '02 · rol buyer/preparer/authorizer y firmante = persona asignada a ese rol en la OC',
       (SELECT COUNT(*) FROM sf JOIN purchase_orders po ON po.id = sf.entity_id AND po.organization_id = sf.organization_id
        WHERE sf.signer_user_id IS NULL OR NOT (CASE sf.signature_role WHEN 'buyer' THEN sf.signer_user_id <=> po.buyer_user_id
                                                                       WHEN 'preparer' THEN sf.signer_user_id <=> po.preparer_user_id
                                                                       WHEN 'authorizer' THEN sf.signer_user_id <=> po.authorizer_user_id ELSE 0 END))
UNION ALL SELECT '03 · capturada por un usuario con su sesión; el firmante no se autenticó (sesión del firmante vacía)',
       (SELECT COUNT(*) FROM sf WHERE sf.captured_by_user_id IS NULL OR sf.capture_auth_session_id IS NULL OR sf.signer_auth_session_id IS NOT NULL
                                   OR sf.signer_client_id IS NOT NULL)
UNION ALL SELECT '04 · imagen PNG en el almacenamiento privado de OC con la misma huella SHA-256',
       (SELECT COUNT(*) FROM sf LEFT JOIN files f ON f.id = sf.signature_file_id AND f.organization_id = sf.organization_id
        WHERE f.id IS NULL OR f.storage_backend <> 'supplyflow_po_private_v1' OR f.detected_mime <> 'image/png' OR f.size_bytes NOT BETWEEN 1 AND 2097152
           OR NOT (f.sha256 <=> sf.signature_sha256) OR f.storage_key <> CONCAT(sf.organization_id, '/', LOWER(HEX(f.sha256))))
UNION ALL SELECT '05 · huellas del documento, de la firma y de la evidencia; origen server; alcance purchase_order_version',
       (SELECT COUNT(*) FROM sf WHERE sf.document_sha256 IS NULL OR sf.signature_sha256 IS NULL OR sf.evidence_sha256 IS NULL
                                   OR sf.hash_origin <> 'server' OR sf.hashing_scope <> 'purchase_order_version' OR sf.signed_at IS NULL)
UNION ALL SELECT '06 · confirmación registrada (texto y fecha) que nombra al firmante',
       (SELECT COUNT(*) FROM sf WHERE sf.consent_recorded_at IS NULL OR sf.consent_statement_snapshot IS NULL
                                   OR NOT JSON_VALID(sf.signer_snapshot) OR NOT JSON_VALID(sf.capture_actor_snapshot)
                                   OR LOCATE(JSON_UNQUOTE(JSON_EXTRACT(sf.signer_snapshot, '$.name')), sf.consent_statement_snapshot) = 0)
UNION ALL SELECT '07 · evento del rol en el historial de la OC y en la bitácora',
       (SELECT COUNT(*) FROM sf
        WHERE NOT EXISTS (SELECT 1 FROM workflow_events w WHERE w.organization_id = sf.organization_id AND w.entity_id = sf.entity_id
                          AND w.action_code = CONCAT('po.signature.', sf.signature_role, '.recorded') AND w.target_user_id <=> sf.signer_user_id)
           OR NOT EXISTS (SELECT 1 FROM audit_events a WHERE a.organization_id = sf.organization_id AND a.subject_entity_id = sf.entity_id
                          AND a.action_code = CONCAT('po.signature.', sf.signature_role, '.record') AND a.result_code = 'success'))
UNION ALL SELECT '08 · OC con más de una firma del mismo rol (SupplyFlow o importada): no se reemplazan',
       (SELECT COUNT(*) FROM (SELECT organization_id, entity_id, rol FROM roles WHERE rol IS NOT NULL GROUP BY organization_id, entity_id, rol HAVING COUNT(*) > 1) x)
UNION ALL SELECT '09 · «Autorizó» de SupplyFlow solo en OC con autorización otorgada (aprobada, autorizada antes, con fecha o emitida)',
       (SELECT COUNT(*) FROM sf JOIN purchase_orders po ON po.id = sf.entity_id AND po.organization_id = sf.organization_id
        WHERE sf.signature_role = 'authorizer'
          AND NOT (po.approval_status IN ('approved', 'authorized_legacy') OR po.authorized_at IS NOT NULL
                   OR (NULLIF(TRIM(po.legacy_status), '') IS NOT NULL AND LOWER(po.legacy_status) NOT LIKE '%cancel%'
                       AND (LOWER(po.legacy_status) LIKE '%emitid%' OR LOWER(po.legacy_status) LIKE '%enviad%' OR LOWER(po.legacy_status) LIKE '%acept%'
                            OR LOWER(po.legacy_status) LIKE '%parcial%' OR LOWER(po.legacy_status) LIKE '%recibid%' OR LOWER(po.legacy_status) LIKE '%cerrad%'))
                   OR (NULLIF(TRIM(po.legacy_status), '') IS NULL AND po.operational_status IN ('issued', 'sent', 'accepted', 'partially_received', 'received', 'closed'))))
UNION ALL SELECT '10 · «Autorizó» de SupplyFlow con autorizador distinto de quien preparó (sin autoaprobación)',
       (SELECT COUNT(*) FROM sf JOIN purchase_orders po ON po.id = sf.entity_id AND po.organization_id = sf.organization_id
        WHERE sf.signature_role = 'authorizer' AND po.preparer_user_id IS NOT NULL AND po.preparer_user_id = sf.signer_user_id);

-- Detalle de las firmas registradas desde SupplyFlow (más recientes primero).
SELECT po.folio AS oc, po.version_number AS version, sf.signature_role AS rol, sf.signed_at AS registrada,
       JSON_UNQUOTE(JSON_EXTRACT(sf.signer_snapshot, '$.name')) AS firmante,
       JSON_UNQUOTE(JSON_EXTRACT(sf.capture_actor_snapshot, '$.name')) AS capturo,
       LOWER(HEX(sf.signature_sha256)) AS sha256_imagen, sf.integrity_verification_status AS integridad
FROM signature_evidence sf
JOIN purchase_orders po ON po.id = sf.entity_id AND po.organization_id = sf.organization_id
WHERE sf.canonicalization_version = 'sf-po-sign-v1'
ORDER BY sf.signed_at DESC, sf.id DESC
LIMIT 50;
