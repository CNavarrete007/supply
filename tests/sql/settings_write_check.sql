-- Configuración · verificación del guardado en MariaDB (cuenta supplyflow_settingswrite_local). SOLO LECTURA: no modifica nada.
-- Uso: phpMyAdmin → supplyflow_dev → SQL → pegar y ejecutar. Las filas 01-07 deben dar 0; las filas «00» son informativas.
SELECT '00 guardados de Configuración en la bitácora (settings.<pestaña>.update)' AS chk, COUNT(*) AS n FROM audit_events
  WHERE module_code = 'settings' AND action_code LIKE 'settings.%.update'
UNION ALL SELECT '00 grupos de organization_settings guardados desde SupplyFlow (updated_by con usuario)', COUNT(*) FROM organization_settings WHERE updated_by IS NOT NULL
UNION ALL SELECT '00 versiones de la política de cotización creadas por Configuración', COUNT(*) FROM approval_policy_versions
  WHERE JSON_VALUE(rules_json, '$.source') = 'supplyflow_settings_v1'
UNION ALL SELECT '01 grupo de configuración que no es un objeto JSON', COUNT(*) FROM organization_settings WHERE JSON_TYPE(settings_json) <> 'OBJECT'
UNION ALL SELECT '02 versión repetida de la política (mismo ámbito y número)', COUNT(*) FROM (
  SELECT organization_id, applies_to, version_number FROM approval_policy_versions GROUP BY organization_id, applies_to, version_number HAVING COUNT(*) > 1) d
UNION ALL SELECT '03 versión de Configuración sin bitácora de la pestaña 3', COUNT(*) FROM approval_policy_versions p
  WHERE JSON_VALUE(p.rules_json, '$.source') = 'supplyflow_settings_v1' AND NOT EXISTS (SELECT 1 FROM audit_events a WHERE a.organization_id = p.organization_id
    AND a.action_code = 'settings.approvals.update' AND JSON_VALUE(a.changes_json, '$.policy.to_version') = p.version_number)
UNION ALL SELECT '04 logotipo guardado por Configuración sin archivo registrado', COUNT(*) FROM organization_settings s
  WHERE s.settings_group = 'legacy_organization' AND JSON_VALUE(s.settings_json, '$.contractorLogo._media.source') = 'supplyflow_settings_v1'
    AND NOT EXISTS (SELECT 1 FROM files f WHERE f.organization_id = s.organization_id AND f.id = JSON_VALUE(s.settings_json, '$.contractorLogo._media.file_id'))
UNION ALL SELECT '05 permiso DELETE en la cuenta settingswrite', COUNT(*) FROM information_schema.TABLE_PRIVILEGES
  WHERE GRANTEE LIKE '%supplyflow_settingswrite_local%' AND PRIVILEGE_TYPE = 'DELETE'
UNION ALL SELECT '06 permiso UPDATE de settingswrite sobre approval_policy_versions (las versiones no se modifican)', COUNT(*) FROM information_schema.TABLE_PRIVILEGES
  WHERE GRANTEE LIKE '%supplyflow_settingswrite_local%' AND TABLE_NAME = 'approval_policy_versions' AND PRIVILEGE_TYPE = 'UPDATE'
UNION ALL SELECT '07 permiso global o de esquema de settingswrite', (SELECT COUNT(*) FROM information_schema.USER_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_settingswrite_local%' AND PRIVILEGE_TYPE <> 'USAGE')
  + (SELECT COUNT(*) FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_settingswrite_local%')
UNION ALL SELECT '00 permisos de tabla de settingswrite (esperado 11)', COUNT(*) FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_settingswrite_local%'
UNION ALL SELECT '00 permisos de columna de settingswrite (esperado 3)', COUNT(*) FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_settingswrite_local%';
