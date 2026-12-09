-- Factura · verificación del guardado en MariaDB (cuenta supplyflow_invoicewrite_local). SOLO LECTURA: no modifica nada.
-- Uso: phpMyAdmin → supplyflow_dev → SQL → pegar y ejecutar. Las filas 01-14 deben dar 0; las filas «00» son informativas.
-- Solo revisa facturas registradas en SupplyFlow (calculation_version = 'sf-inv-v1'); las importadas no se tocan.
SELECT '00 facturas SupplyFlow vigentes' AS chk, COUNT(*) AS n FROM invoices i JOIN business_entities e ON e.id = i.id
  WHERE i.calculation_version = 'sf-inv-v1' AND e.archived_at IS NULL AND i.status_code <> 'cancelled'
UNION ALL SELECT '00 facturas SupplyFlow con recepción parcial (9 dic 2026: facturadas con al menos una entrega aceptada)' AS chk, COUNT(*) AS n
  FROM invoices i JOIN business_entities e ON e.id = i.id JOIN workflow_events we ON we.organization_id = i.organization_id AND we.entity_id = i.id
   AND we.workflow_code = 'invoice' AND we.action_code = 'invoice.recorded'
  WHERE i.calculation_version = 'sf-inv-v1' AND e.archived_at IS NULL AND JSON_VALUE(we.payload_json, '$.reception.scope') = 'partial';
SELECT '00 facturas SupplyFlow canceladas', COUNT(*) FROM invoices i JOIN business_entities e ON e.id = i.id
  WHERE i.calculation_version = 'sf-inv-v1' AND e.archived_at IS NULL AND i.status_code = 'cancelled'
UNION ALL SELECT '00 facturas SupplyFlow eliminadas (lógicas)', COUNT(*) FROM invoices i JOIN business_entities e ON e.id = i.id
  WHERE i.calculation_version = 'sf-inv-v1' AND e.archived_at IS NOT NULL
UNION ALL SELECT '00 archivos privados de facturas', COUNT(*) FROM files WHERE storage_backend = 'supplyflow_invoice_private_v1'
UNION ALL SELECT '01 sin OC ligada (invoice_purchase_orders)', COUNT(*) FROM invoices i
  WHERE i.calculation_version = 'sf-inv-v1' AND NOT EXISTS (SELECT 1 FROM invoice_purchase_orders p WHERE p.invoice_id = i.id)
UNION ALL SELECT '02 OC principal distinta de la marcada is_primary', COUNT(*) FROM invoices i
  WHERE i.calculation_version = 'sf-inv-v1' AND NOT EXISTS (SELECT 1 FROM invoice_purchase_orders p WHERE p.invoice_id = i.id AND p.is_primary = 1 AND p.purchase_order_id = i.primary_purchase_order_id)
UNION ALL SELECT '03 sin archivo o archivo fuera del almacenamiento privado', COUNT(*) FROM invoices i LEFT JOIN files f ON f.id = i.document_file_id
  WHERE i.calculation_version = 'sf-inv-v1' AND (f.id IS NULL OR f.storage_backend <> 'supplyflow_invoice_private_v1' OR f.retention_class <> 'invoice_document')
UNION ALL SELECT '04 revisión vigente sin entity_files', COUNT(*) FROM invoices i
  WHERE i.calculation_version = 'sf-inv-v1' AND NOT EXISTS (SELECT 1 FROM entity_files ef WHERE ef.entity_id = i.id AND ef.file_id = i.document_file_id
    AND ef.file_role = 'invoiceDocument' AND ef.association_key = CONCAT('document:r', i.document_revision_number))
UNION ALL SELECT '05 sin evento invoice.recorded', COUNT(*) FROM invoices i
  WHERE i.calculation_version = 'sf-inv-v1' AND NOT EXISTS (SELECT 1 FROM workflow_events w WHERE w.entity_id = i.id AND w.workflow_code = 'invoice' AND w.action_code = 'invoice.recorded')
UNION ALL SELECT '06 sin bitácora invoice.create', COUNT(*) FROM invoices i
  WHERE i.calculation_version = 'sf-inv-v1' AND NOT EXISTS (SELECT 1 FROM audit_events a WHERE a.subject_entity_id = i.id AND a.module_code = 'invoices' AND a.action_code = 'invoice.create')
UNION ALL SELECT '07 UUID del CFDI repetido entre facturas no eliminadas (el texto libre puede repetirse)', COUNT(*) FROM (SELECT i.organization_id, UPPER(i.fiscal_uuid) AS u FROM invoices i JOIN business_entities e ON e.id = i.id
  WHERE i.fiscal_uuid REGEXP '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$' AND e.archived_at IS NULL GROUP BY i.organization_id, UPPER(i.fiscal_uuid) HAVING COUNT(*) > 1 AND SUM(i.calculation_version = 'sf-inv-v1') > 0) d
UNION ALL SELECT '08 total distinto de subtotal + impuestos', COUNT(*) FROM invoices i
  WHERE i.calculation_version = 'sf-inv-v1' AND ABS(i.total_amount - (COALESCE(i.subtotal_amount, 0) + COALESCE(i.tax_amount, 0))) > 0.01
UNION ALL SELECT '09 eliminada sin liberar su número', COUNT(*) FROM invoices i JOIN business_entities e ON e.id = i.id
  WHERE i.calculation_version = 'sf-inv-v1' AND e.archived_at IS NOT NULL AND i.normalized_invoice_number NOT LIKE '~%'
UNION ALL SELECT '10 eliminada sin evento invoice.deleted', COUNT(*) FROM invoices i JOIN business_entities e ON e.id = i.id
  WHERE i.calculation_version = 'sf-inv-v1' AND e.archived_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM workflow_events w WHERE w.entity_id = i.id AND w.action_code = 'invoice.deleted')
UNION ALL SELECT '11 cancelada sin evento invoice.cancelled', COUNT(*) FROM invoices i
  WHERE i.calculation_version = 'sf-inv-v1' AND i.status_code = 'cancelled' AND NOT EXISTS (SELECT 1 FROM workflow_events w WHERE w.entity_id = i.id AND w.action_code = 'invoice.cancelled')
UNION ALL SELECT '12 factura SupplyFlow marcada como importada', COUNT(*) FROM invoices i JOIN business_entities e ON e.id = i.id
  WHERE i.calculation_version = 'sf-inv-v1' AND (e.imported_at IS NOT NULL OR e.legacy_id IS NOT NULL)
UNION ALL SELECT '13 archivo privado con huella o tamaño vacío', COUNT(*) FROM files
  WHERE storage_backend = 'supplyflow_invoice_private_v1' AND (sha256 IS NULL OR size_bytes IS NULL OR size_bytes = 0)
UNION ALL SELECT '14 permiso DELETE en la cuenta invoicewrite', COUNT(*) FROM information_schema.TABLE_PRIVILEGES
  WHERE GRANTEE LIKE '%supplyflow_invoicewrite_local%' AND PRIVILEGE_TYPE = 'DELETE'
UNION ALL SELECT '00 permisos de tabla de invoicewrite (esperado 23)', COUNT(*) FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_invoicewrite_local%'
UNION ALL SELECT '00 permisos de columna de invoicewrite (esperado 20)', COUNT(*) FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_invoicewrite_local%';
