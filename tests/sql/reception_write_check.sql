-- Recepción y Entrega · INTEGRIDAD de las recepciones por partida y de los formatos de entrega firmados registrados desde
-- SupplyFlow (cuenta receptionwrite). Solo lectura: únicamente SELECT. Se identifican por su bitácora (audit_events del módulo
-- reception: reception.receipt.create / reception.delivery.create); los registros importados del sistema anterior no se revisan
-- aquí. Las fotografías y firmas viven en el almacenamiento privado de la API (volumen supply_supplyflow_api_writable,
-- writable/supplyflow_reception/files); aquí solo se revisa su registro.
-- Uso: phpMyAdmin → base supplyflow_dev → pestaña SQL → pegar y Continuar. (Sandbox: bash $S/sqlq.sh -t < tests/sql/reception_write_check.sql)
-- Resultado esperado: «anomalias = 0» en las filas 01-12. Las filas «00» son informativas (cuántos registros se han creado).
WITH sf_rec AS (
  SELECT gr.* FROM goods_receipts gr
  WHERE EXISTS (SELECT 1 FROM audit_events a WHERE a.organization_id = gr.organization_id AND a.subject_entity_id = gr.id
                AND a.module_code = 'reception' AND a.action_code = 'reception.receipt.create')
), sf_del AS (
  SELECT d.* FROM deliveries d
  WHERE EXISTS (SELECT 1 FROM audit_events a WHERE a.organization_id = d.organization_id AND a.subject_entity_id = d.id
                AND a.module_code = 'reception' AND a.action_code = 'reception.delivery.create')
)
SELECT '00 recepciones por partida creadas en SupplyFlow (informativo)' AS verificacion, COUNT(*) AS anomalias FROM sf_rec
UNION ALL
SELECT '00 formatos de entrega firmados creados en SupplyFlow (informativo)', COUNT(*) FROM sf_del
UNION ALL
SELECT '01 recepción de SupplyFlow que no es por partida o sin partidas', COUNT(*) FROM sf_rec r
  WHERE r.capture_grain <> 'line_items' OR NOT EXISTS (SELECT 1 FROM goods_receipt_items gi WHERE gi.organization_id = r.organization_id AND gi.goods_receipt_id = r.id)
UNION ALL
SELECT '02 partida recibida con rechazo mayor a lo recibido o aceptado ≠ recibido − rechazado', COUNT(*) FROM goods_receipt_items gi
  JOIN sf_rec r ON r.id = gi.goods_receipt_id AND r.organization_id = gi.organization_id
  WHERE gi.rejected_quantity > gi.received_quantity OR gi.received_quantity <= 0 OR gi.accepted_quantity <> gi.received_quantity - gi.rejected_quantity
UNION ALL
SELECT '03 partida de OC con más aceptado que lo ordenado (suma de recepciones por partida)', COUNT(*) FROM (
  SELECT gi.purchase_order_item_id, SUM(gi.received_quantity - gi.rejected_quantity) AS acc, MAX(pi.quantity) AS qty
  FROM goods_receipt_items gi JOIN purchase_order_items pi ON pi.id = gi.purchase_order_item_id AND pi.organization_id = gi.organization_id
  WHERE gi.purchase_order_item_id IN (SELECT g2.purchase_order_item_id FROM goods_receipt_items g2 JOIN sf_rec r ON r.id = g2.goods_receipt_id AND r.organization_id = g2.organization_id)
  GROUP BY gi.purchase_order_item_id HAVING acc > qty
) x
UNION ALL
SELECT '04 recepción de SupplyFlow sin evento de flujo', COUNT(*) FROM sf_rec r
  WHERE NOT EXISTS (SELECT 1 FROM workflow_events w WHERE w.organization_id = r.organization_id AND w.entity_id = r.id)
UNION ALL
SELECT '05 fotografía o firma de SupplyFlow fuera del almacenamiento privado de Recepción', COUNT(*) FROM entity_files ef
  JOIN files f ON f.id = ef.file_id AND f.organization_id = ef.organization_id
  WHERE (ef.entity_id IN (SELECT id FROM sf_rec) OR ef.entity_id IN (SELECT id FROM sf_del)) AND f.storage_backend <> 'supplyflow_reception_private_v1'
UNION ALL
SELECT '06 entrega de SupplyFlow sin firmar o sin bloquear', COUNT(*) FROM sf_del d WHERE d.status_code <> 'signed' OR d.locked_at IS NULL
UNION ALL
SELECT '07 entrega de SupplyFlow sin exactamente 2 firmas (entregó y recibió)', COUNT(*) FROM sf_del d
  WHERE (SELECT COUNT(*) FROM signature_evidence s WHERE s.organization_id = d.organization_id AND s.entity_id = d.id AND s.signature_role IN ('deliverer', 'receiver')) <> 2
     OR (SELECT COUNT(DISTINCT s.signature_role) FROM signature_evidence s WHERE s.organization_id = d.organization_id AND s.entity_id = d.id) <> 2
UNION ALL
SELECT '08 entrega con la misma imagen de firma para quien entrega y quien recibe', COUNT(*) FROM sf_del d
  WHERE (SELECT COUNT(DISTINCT s.signature_sha256) FROM signature_evidence s WHERE s.organization_id = d.organization_id AND s.entity_id = d.id) < 2
UNION ALL
SELECT '09 firma de entrega sin imagen, sin huellas o con huella de documento distinta entre las dos firmas', COUNT(*) FROM sf_del d
  WHERE EXISTS (SELECT 1 FROM signature_evidence s WHERE s.organization_id = d.organization_id AND s.entity_id = d.id
                AND (s.signature_file_id IS NULL OR s.document_sha256 IS NULL OR s.signature_sha256 IS NULL OR s.evidence_sha256 IS NULL))
     OR (SELECT COUNT(DISTINCT s.document_sha256) FROM signature_evidence s WHERE s.organization_id = d.organization_id AND s.entity_id = d.id) <> 1
UNION ALL
SELECT '10 entrega de SupplyFlow sin partidas o sin fuentes (OC / recepción)', COUNT(*) FROM sf_del d
  WHERE NOT EXISTS (SELECT 1 FROM delivery_items di WHERE di.organization_id = d.organization_id AND di.delivery_id = d.id)
     OR NOT EXISTS (SELECT 1 FROM delivery_sources ds WHERE ds.organization_id = d.organization_id AND ds.delivery_id = d.id)
UNION ALL
SELECT '11 partida de entrega con cantidad ≤ 0 o saldo posterior negativo', COUNT(*) FROM delivery_items di
  JOIN sf_del d ON d.id = di.delivery_id AND d.organization_id = di.organization_id
  WHERE di.delivery_quantity <= 0 OR di.balance_after_snapshot < 0
UNION ALL
SELECT '12 operación de Recepción con llave de idempotencia sin terminar (más de 1 hora)', COUNT(*) FROM idempotency_keys k
  WHERE k.endpoint_code LIKE 'reception.%' AND k.state_code <> 'done' AND k.created_at < UTC_TIMESTAMP() - INTERVAL 1 HOUR;
