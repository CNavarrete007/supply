-- Servicios Operativos · verificación de integridad de lo REGISTRADO POR SUPPLYFLOW (solo lectura: únicamente SELECT; 2 dic 2026).
-- Revisa las requisiciones maestras de servicio (sección 2 «+ Nueva solicitud») y los expedientes (formulario «Nuevo servicio»)
-- creados en SupplyFlow con la cuenta servicewrite; no toca los expedientes importados del sistema original (imported_at / legacy_id).
-- Uso: phpMyAdmin → base supplyflow_dev → pestaña SQL → pegar y Continuar. Resultado: una fila por verificación con el número
-- de anomalías; TODAS deben ser 0 (las filas «00» son informativas). No modifica nada.
-- (Sandbox: bash $S/sqlq.sh < tests/sql/services_integrity_check.sql)
WITH
sf_req AS (SELECT r.* FROM requisitions r JOIN business_entities e ON e.id = r.id AND e.organization_id = r.organization_id
           WHERE e.imported_at IS NULL AND e.legacy_id IS NULL AND r.route_code = 'service'
             AND EXISTS (SELECT 1 FROM requisition_revision_snapshots s WHERE s.organization_id = r.organization_id AND s.requisition_id = r.id
                         AND JSON_VALUE(s.snapshot_json, '$.origin') = 'supplyflow_service_v1')),
sf_svc AS (SELECT so.* FROM service_orders so JOIN business_entities e ON e.id = so.id AND e.organization_id = so.organization_id
           WHERE e.imported_at IS NULL AND e.legacy_id IS NULL AND e.created_by IS NOT NULL) -- la API siempre registra quién lo creó
SELECT '00 · Requisiciones de servicio creadas en SupplyFlow (informativo)' AS verificacion, (SELECT COUNT(*) FROM sf_req) AS anomalias
UNION ALL SELECT '00 · Expedientes de servicio creados en SupplyFlow (informativo)', (SELECT COUNT(*) FROM sf_svc)
-- Requisición maestra de servicio
UNION ALL SELECT '01 · Requisición: no tiene exactamente una partida activa', (SELECT COUNT(*) FROM sf_req r
          WHERE (SELECT COUNT(*) FROM requisition_items i WHERE i.organization_id = r.organization_id AND i.requisition_id = r.id AND i.line_status = 'active') <> 1)
UNION ALL SELECT '02 · Requisición: la partida no es «1 servicio» con la categoría del tipo', (SELECT COUNT(*) FROM sf_req r JOIN requisition_items i ON i.organization_id = r.organization_id AND i.requisition_id = r.id
          LEFT JOIN service_types t ON t.id = r.service_type_id AND t.organization_id = r.organization_id
          WHERE i.quantity <> 1 OR i.unit_label <> 'servicio' OR i.category_id IS NOT NULL OR i.category_label_snapshot <> COALESCE(t.name, r.legacy_service_type))
UNION ALL SELECT '03 · Requisición: sin tipo de servicio (ni del catálogo ni de origen)', (SELECT COUNT(*) FROM sf_req WHERE service_type_id IS NULL AND (legacy_service_type IS NULL OR legacy_service_type = ''))
UNION ALL SELECT '04 · Requisición: también marcada como RF1 (sería editable en Registro y podría cambiar su ruta)', (SELECT COUNT(*) FROM sf_req r WHERE EXISTS (SELECT 1 FROM requisition_revision_snapshots s
          WHERE s.organization_id = r.organization_id AND s.requisition_id = r.id AND JSON_VALUE(s.snapshot_json, '$.origin') = 'supplyflow_recovery_rf1'))
UNION ALL SELECT '05 · Requisición: folio repetido en la organización (sin distinguir mayúsculas)', (SELECT COUNT(*) FROM sf_req r WHERE EXISTS (SELECT 1 FROM requisitions o
          WHERE o.organization_id = r.organization_id AND o.id <> r.id AND UPPER(o.folio) = UPPER(r.folio)))
UNION ALL SELECT '06 · Requisición: sin bitácora service.requisition.create', (SELECT COUNT(*) FROM sf_req r WHERE NOT EXISTS (SELECT 1 FROM audit_events a
          WHERE a.organization_id = r.organization_id AND a.subject_entity_id = r.id AND a.module_code = 'services' AND a.action_code = 'service.requisition.create'))
UNION ALL SELECT '07 · Requisición: cliente sin instantánea o sin solicitante', (SELECT COUNT(*) FROM sf_req WHERE client_snapshot IS NULL OR requester_name IS NULL OR requester_email IS NULL OR project_reference_snapshot IS NULL)
-- Expediente (service_orders)
UNION ALL SELECT '10 · Expediente: sin requisición o vinculado a una requisición que no es de la ruta Servicio', (SELECT COUNT(*) FROM sf_svc s
          LEFT JOIN requisitions r ON r.id = s.requisition_id AND r.organization_id = s.organization_id WHERE r.id IS NULL OR r.route_code <> 'service')
UNION ALL SELECT '11 · Expediente: más de uno para la misma requisición', (SELECT COUNT(*) FROM (SELECT 1 FROM sf_svc GROUP BY organization_id, requisition_id HAVING COUNT(*) > 1) d)
UNION ALL SELECT '12 · Expediente: folio fuera del formato SRV-AÑO-00000 o con año distinto al de la solicitud', (SELECT COUNT(*) FROM sf_svc
          WHERE folio NOT REGEXP '^SRV-[0-9]{4}-[0-9]{5,}$' OR SUBSTRING(folio, 5, 4) <> DATE_FORMAT(request_date, '%Y'))
UNION ALL SELECT '13 · Expediente: estatus sin etiqueta o código mal formado', (SELECT COUNT(*) FROM sf_svc WHERE legacy_status IS NULL OR status_code NOT REGEXP '^[a-z0-9_]+$')
UNION ALL SELECT '14 · Expediente: ejecución interna con proveedor u OC, o OC sin proveedor', (SELECT COUNT(*) FROM sf_svc
          WHERE (requires_supplier = 0 AND (supplier_id IS NOT NULL OR supplier_purchase_order_id IS NOT NULL)) OR (supplier_purchase_order_id IS NOT NULL AND supplier_id IS NULL))
UNION ALL SELECT '15 · Expediente: la OC vinculada es de otro proveedor', (SELECT COUNT(*) FROM sf_svc s JOIN purchase_orders po ON po.id = s.supplier_purchase_order_id AND po.organization_id = s.organization_id
          WHERE po.supplier_id <> s.supplier_id)
UNION ALL SELECT '16 · Expediente: referencia interna distinta de la de su requisición', (SELECT COUNT(*) FROM sf_svc s JOIN requisitions r ON r.id = s.requisition_id AND r.organization_id = s.organization_id
          WHERE NOT (s.internal_reference <=> r.internal_reference))
UNION ALL SELECT '17 · Expediente: datos específicos que no son un objeto JSON o esquema sin prefijo legacy_', (SELECT COUNT(*) FROM sf_svc
          WHERE JSON_TYPE(details_json) <> 'OBJECT' OR detail_schema_code NOT LIKE 'legacy\_%' OR detail_schema_version <> 1)
UNION ALL SELECT '18 · Expediente: importes negativos o cantidad no positiva', (SELECT COUNT(*) FROM sf_svc WHERE quantity <= 0 OR cost_amount < 0 OR price_amount < 0 OR authorization_amount < 0)
UNION ALL SELECT '19 · Expediente: sin evento service.created', (SELECT COUNT(*) FROM sf_svc s WHERE NOT EXISTS (SELECT 1 FROM workflow_events w
          WHERE w.organization_id = s.organization_id AND w.entity_id = s.id AND w.action_code = 'service.created'))
UNION ALL SELECT '20 · Expediente: sin bitácora service.create', (SELECT COUNT(*) FROM sf_svc s WHERE NOT EXISTS (SELECT 1 FROM audit_events a
          WHERE a.organization_id = s.organization_id AND a.subject_entity_id = s.id AND a.module_code = 'services' AND a.action_code = 'service.create'))
-- Idempotencia
UNION ALL SELECT '30 · Claves de idempotencia de Servicios sin completar (> 1 h)', (SELECT COUNT(*) FROM idempotency_keys k WHERE k.endpoint_code IN ('service.requisition.create', 'service.create')
          AND k.state_code <> 'done' AND k.created_at < UTC_TIMESTAMP() - INTERVAL 1 HOUR);
