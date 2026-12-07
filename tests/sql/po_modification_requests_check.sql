-- Órdenes de Compra · INTEGRIDAD DE LAS SOLICITUDES DE MODIFICACIÓN registradas desde SupplyFlow (solo lectura: únicamente SELECT;
-- 7 dic 2026). Revisa las solicitudes creadas con «Enviar para aprobación» (las que tienen su bitácora
-- po.modification_request.create) y la regla de una sola solicitud abierta por serie de OC. Las solicitudes importadas del
-- sistema anterior no tienen esa bitácora y solo cuentan en la regla de solicitud abierta.
-- Uso: phpMyAdmin → base supplyflow_dev → pestaña SQL → pegar y Continuar. (Sandbox: bash $S/sqlq.sh < tests/sql/po_modification_requests_check.sql)
-- Resultado esperado: «anomalias = 0» en todas las filas de la primera consulta.
WITH sf AS (
  SELECT m.*
  FROM purchase_order_modification_requests m
  WHERE EXISTS (SELECT 1 FROM audit_events a WHERE a.organization_id = m.organization_id AND a.subject_entity_id = m.id
                AND a.action_code = 'po.modification_request.create' AND a.result_code = 'success')
)
SELECT '01 · registro de negocio (business_entities) con el tipo correcto' AS verificacion,
       (SELECT COUNT(*) FROM sf WHERE NOT EXISTS (SELECT 1 FROM business_entities e WHERE e.id = sf.id AND e.organization_id = sf.organization_id
                                                   AND e.entity_kind = 'purchase_order_modification_request')) AS anomalias
UNION ALL SELECT '02 · quien solicita no es quien autoriza',
       (SELECT COUNT(*) FROM sf WHERE sf.requested_by_user_id = sf.assigned_approver_user_id)
UNION ALL SELECT '03 · una sola bitácora de alta por solicitud',
       (SELECT COUNT(*) FROM sf WHERE (SELECT COUNT(*) FROM audit_events a WHERE a.organization_id = sf.organization_id AND a.subject_entity_id = sf.id
                                       AND a.action_code = 'po.modification_request.create') <> 1)
UNION ALL SELECT '04 · evento en el historial de la OC (workflow_events po.modification.requested)',
       (SELECT COUNT(*) FROM sf WHERE NOT EXISTS (SELECT 1 FROM workflow_events w WHERE w.organization_id = sf.organization_id AND w.entity_id = sf.purchase_order_id
                                                   AND w.action_code = 'po.modification.requested' AND w.comment_text LIKE CONCAT(sf.folio, ' ·%')))
UNION ALL SELECT '05 · notificación a quien autoriza',
       (SELECT COUNT(*) FROM sf WHERE NOT EXISTS (SELECT 1 FROM notifications n WHERE n.organization_id = sf.organization_id AND n.recipient_user_id = sf.assigned_approver_user_id
                                                   AND n.title LIKE CONCAT('Solicitud de modificación ', sf.folio, ' ·%')))
UNION ALL SELECT '06 · folio MOD-AAAA-NNNN',
       (SELECT COUNT(*) FROM sf WHERE sf.folio NOT REGEXP '^MOD-[0-9]{4}-[0-9]{4,}$')
UNION ALL SELECT '07 · tipo, urgencia e impacto del catálogo del formulario',
       (SELECT COUNT(*) FROM sf WHERE sf.change_type NOT IN ('Cantidad','Precio','Partidas / alcance','Cancelación de partida','Proveedor','Fecha de entrega',
                                       'Condiciones comerciales','Moneda / impuestos','Especificación','Cancelación total','Otro')
                                   OR sf.urgency NOT IN ('Normal','Alta','Crítica')
                                   OR sf.impact_text NOT IN ('Sin impacto económico confirmado','Disminución de monto','Aumento de monto','Cambio de plazo',
                                       'Cambio de alcance','Cancelación parcial','Cancelación total','Por determinar'))
UNION ALL SELECT '08 · motivo de 10 a 1000 caracteres',
       (SELECT COUNT(*) FROM sf WHERE CHAR_LENGTH(TRIM(sf.reason)) NOT BETWEEN 10 AND 1000)
UNION ALL SELECT '09 · la solicitud pertenece a una OC de la misma serie',
       (SELECT COUNT(*) FROM sf WHERE NOT EXISTS (SELECT 1 FROM purchase_orders po WHERE po.id = sf.purchase_order_id AND po.organization_id = sf.organization_id
                                                   AND po.series_public_id = sf.series_public_id))
UNION ALL SELECT '10 · series de OC con más de una solicitud abierta (pendiente o aprobada), incluidas las importadas',
       (SELECT COUNT(*) FROM (SELECT organization_id, series_public_id FROM purchase_order_modification_requests
                              WHERE status_code IN ('pending','approved') GROUP BY organization_id, series_public_id HAVING COUNT(*) > 1) x);

-- Detalle de las solicitudes registradas desde SupplyFlow (más recientes primero). Las pendientes esperan a quien autoriza:
-- aprobar o rechazar y MODIFICAR OC siguen bloqueados en esta versión.
SELECT m.folio, po.folio AS oc, m.change_type AS tipo, m.urgency AS urgencia, m.status_code AS estatus, m.requested_at AS solicitada,
       JSON_UNQUOTE(JSON_EXTRACT(m.requester_snapshot, '$.name')) AS solicita,
       JSON_UNQUOTE(JSON_EXTRACT(m.approver_snapshot, '$.name')) AS autoriza
FROM purchase_order_modification_requests m
JOIN purchase_orders po ON po.id = m.purchase_order_id AND po.organization_id = m.organization_id
WHERE EXISTS (SELECT 1 FROM audit_events a WHERE a.organization_id = m.organization_id AND a.subject_entity_id = m.id
              AND a.action_code = 'po.modification_request.create')
ORDER BY m.requested_at DESC, m.id DESC
LIMIT 50;
