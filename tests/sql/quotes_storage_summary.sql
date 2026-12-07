-- Cotizaciones y Comparativo · RESUMEN DE LO QUE CADA TARJETA HA GUARDADO EN MARIADB (solo lectura: únicamente SELECT; 7 dic 2026).
-- Sirve para comprobar, después de usar la aplicación, que cada guardado quedó almacenado: una fila por acción de escritura con
-- cuántos registros creó SupplyFlow, cuántos dejó la bitácora (audit_events) y la fecha/hora del último (UTC).
-- Solo cuenta lo creado en SupplyFlow (sin imported_at / legacy_id); los expedientes importados no se tocan ni se cuentan.
-- Uso: phpMyAdmin → base supplyflow_dev → pestaña SQL → pegar y Continuar. Para revisar coherencia (todas deben dar 0), usar
-- además tests/sql/quotes_integrity_check.sql. (Sandbox: bash $S/sqlq.sh < tests/sql/quotes_storage_summary.sql)
WITH
sf AS (SELECT e.id, e.organization_id, e.created_at, e.created_by FROM business_entities e WHERE e.imported_at IS NULL AND e.legacy_id IS NULL),
aud AS (SELECT a.action_code, COUNT(*) AS n, MAX(a.occurred_at) AS last_at FROM audit_events a WHERE a.module_code = 'quotes' AND a.result_code = 'success' GROUP BY a.action_code),
qf AS (SELECT f.retention_class, COUNT(*) AS n, MAX(f.created_at) AS last_at FROM files f WHERE f.storage_backend = 'supplyflow_quote_private_v1' GROUP BY f.retention_class)
SELECT '2 · Solicitud a proveedores (RFQ)' AS tarjeta, 'rfqs + rfq_items' AS tablas,
       (SELECT COUNT(*) FROM rfqs r JOIN sf ON sf.id = r.id AND sf.organization_id = r.organization_id) AS registros,
       (SELECT COUNT(*) FROM rfq_items i JOIN rfqs r ON r.id = i.rfq_id AND r.organization_id = i.organization_id JOIN sf ON sf.id = r.id AND sf.organization_id = r.organization_id) AS partidas,
       (SELECT n FROM aud WHERE action_code = 'rfq.create') AS bitacora,
       (SELECT MAX(sf.created_at) FROM rfqs r JOIN sf ON sf.id = r.id AND sf.organization_id = r.organization_id) AS ultimo_utc
UNION ALL SELECT '3 · Matriz de RFQ: «Marcar enviada»', 'rfqs.status_code = enviada',
       (SELECT COUNT(*) FROM rfqs r JOIN sf ON sf.id = r.id AND sf.organization_id = r.organization_id WHERE r.status_code = 'enviada'), NULL,
       (SELECT n FROM aud WHERE action_code = 'rfq.mark_sent'), (SELECT last_at FROM aud WHERE action_code = 'rfq.mark_sent')
UNION ALL SELECT '4 · Cotización del proveedor', 'supplier_quotes + supplier_quote_items',
       (SELECT COUNT(*) FROM supplier_quotes q JOIN sf ON sf.id = q.id AND sf.organization_id = q.organization_id WHERE q.rfq_id IS NOT NULL),
       (SELECT COUNT(*) FROM supplier_quote_items i JOIN supplier_quotes q ON q.id = i.supplier_quote_id AND q.organization_id = i.organization_id JOIN sf ON sf.id = q.id AND sf.organization_id = q.organization_id WHERE q.rfq_id IS NOT NULL),
       (SELECT n FROM aud WHERE action_code = 'supplier_quote.create'),
       (SELECT MAX(sf.created_at) FROM supplier_quotes q JOIN sf ON sf.id = q.id AND sf.organization_id = q.organization_id WHERE q.rfq_id IS NOT NULL)
UNION ALL SELECT '4 · Cotización del proveedor: ediciones', 'supplier_quotes (actualización)', NULL, NULL,
       (SELECT n FROM aud WHERE action_code = 'supplier_quote.update'), (SELECT last_at FROM aud WHERE action_code = 'supplier_quote.update')
UNION ALL SELECT '4 · PDF de la cotización del proveedor', 'files + entity_files (volumen supply_supplyflow_api_writable)',
       (SELECT n FROM qf WHERE retention_class = 'supplier_quote'), NULL, NULL, (SELECT last_at FROM qf WHERE retention_class = 'supplier_quote')
UNION ALL SELECT '6 · Cotización al cliente (borrador y nuevas revisiones)', 'customer_quotes + customer_quote_versions + customer_quote_items',
       (SELECT COUNT(*) FROM customer_quote_versions v JOIN sf ON sf.id = v.id AND sf.organization_id = v.organization_id WHERE v.calculation_version = 'sf-cq-v1'),
       (SELECT COUNT(*) FROM customer_quote_items i JOIN customer_quote_versions v ON v.id = i.customer_quote_version_id AND v.organization_id = i.organization_id JOIN sf ON sf.id = v.id AND sf.organization_id = v.organization_id WHERE v.calculation_version = 'sf-cq-v1'),
       (SELECT n FROM aud WHERE action_code = 'customer_quote.draft_create'),
       (SELECT MAX(sf.created_at) FROM customer_quote_versions v JOIN sf ON sf.id = v.id AND sf.organization_id = v.organization_id WHERE v.calculation_version = 'sf-cq-v1')
UNION ALL SELECT '6 · Cotización al cliente: ediciones del borrador', 'customer_quote_versions/items (actualización)', NULL, NULL,
       (SELECT n FROM aud WHERE action_code = 'customer_quote.draft_update'), (SELECT last_at FROM aud WHERE action_code = 'customer_quote.draft_update')
UNION ALL SELECT '8 · Validar comprador (firma)', 'signature_evidence + customer_quote_versions', NULL, NULL,
       (SELECT n FROM aud WHERE action_code = 'customer_quote.validate_buyer'), (SELECT last_at FROM aud WHERE action_code = 'customer_quote.validate_buyer')
UNION ALL SELECT '9 · Revisión interna (firma)', 'signature_evidence + customer_quote_versions', NULL, NULL,
       (SELECT n FROM aud WHERE action_code = 'customer_quote.review'), (SELECT last_at FROM aud WHERE action_code = 'customer_quote.review')
UNION ALL SELECT '9 · Autorización interna (firma)', 'signature_evidence + customer_quote_versions', NULL, NULL,
       (SELECT n FROM aud WHERE action_code = 'customer_quote.authorize'), (SELECT last_at FROM aud WHERE action_code = 'customer_quote.authorize')
UNION ALL SELECT '9 · Devolver a borrador (motivo)', 'customer_quote_versions + workflow_events', NULL, NULL,
       (SELECT n FROM aud WHERE action_code = 'customer_quote.return'), (SELECT last_at FROM aud WHERE action_code = 'customer_quote.return')
UNION ALL SELECT '7 · PDF oficial emitido', 'files + entity_files (volumen supply_supplyflow_api_writable)',
       (SELECT n FROM qf WHERE retention_class = 'customer_quote_issued'), NULL,
       (SELECT n FROM aud WHERE action_code = 'customer_quote.issue'), (SELECT last_at FROM aud WHERE action_code = 'customer_quote.issue')
UNION ALL SELECT '9 · Envío al cliente registrado', 'customer_quote_versions + workflow_events (cq.sent)',
       (SELECT COUNT(*) FROM customer_quote_versions v JOIN sf ON sf.id = v.id AND sf.organization_id = v.organization_id WHERE v.calculation_version = 'sf-cq-v1' AND v.document_status = 'sent'), NULL,
       (SELECT n FROM aud WHERE action_code = 'customer_quote.send'), (SELECT last_at FROM aud WHERE action_code = 'customer_quote.send')
UNION ALL SELECT '9 · Decisión del cliente registrada', 'customer_quote_decisions',
       (SELECT COUNT(*) FROM customer_quote_decisions d JOIN customer_quote_versions v ON v.id = d.customer_quote_version_id AND v.organization_id = d.organization_id JOIN sf ON sf.id = v.id AND sf.organization_id = v.organization_id WHERE v.calculation_version = 'sf-cq-v1'), NULL,
       (SELECT n FROM aud WHERE action_code = 'customer_quote.decision'), (SELECT last_at FROM aud WHERE action_code = 'customer_quote.decision')
UNION ALL SELECT '9 · Evidencia de la decisión', 'files (volumen supply_supplyflow_api_writable)',
       (SELECT n FROM qf WHERE retention_class = 'customer_quote_decision_evidence'), NULL, NULL, (SELECT last_at FROM qf WHERE retention_class = 'customer_quote_decision_evidence')
UNION ALL SELECT '5 · Selección preliminar (bloqueada: debe ser 0)', 'awards', NULL, NULL,
       (SELECT COUNT(*) FROM audit_events a WHERE a.module_code = 'quotes' AND a.action_code LIKE 'award%'), NULL
UNION ALL SELECT '10 · Adjudicación definitiva (bloqueada: debe ser 0)', 'awards',
       (SELECT COUNT(*) FROM awards aw JOIN sf ON sf.id = aw.id AND sf.organization_id = aw.organization_id WHERE sf.created_by IS NOT NULL), NULL, NULL, NULL;
