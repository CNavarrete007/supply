-- Campana · verificación del guardado en MariaDB (cuenta supplyflow_notifywrite_local). SOLO LECTURA: no modifica nada.
-- Uso: phpMyAdmin → supplyflow_dev → SQL → pegar y ejecutar. Las filas 01-06 deben dar 0; las filas «00» son informativas.
SELECT '00 avisos propios guardados desde las pantallas (session.*)' AS chk, COUNT(*) AS n FROM notifications WHERE notification_type LIKE 'session.%'
UNION ALL SELECT '00 notificaciones marcadas como leídas (con read_at)', COUNT(*) FROM notifications WHERE is_read = 1 AND read_at IS NOT NULL
UNION ALL SELECT '01 aviso propio dirigido a otra persona (destinatario distinto del remitente)', COUNT(*) FROM notifications
  WHERE notification_type LIKE 'session.%' AND (sender_user_id IS NULL OR sender_user_id <> recipient_user_id)
UNION ALL SELECT '02 aviso propio con documento ligado u origen importado', COUNT(*) FROM notifications
  WHERE notification_type LIKE 'session.%' AND (entity_id IS NOT NULL OR legacy_id IS NOT NULL)
UNION ALL SELECT '03 tipo de aviso propio desconocido', COUNT(*) FROM notifications
  WHERE notification_type LIKE 'session.%' AND notification_type NOT IN ('session.info', 'session.success', 'session.warning', 'session.error')
UNION ALL SELECT '04 notificación leída sin fecha de lectura (o con fecha y sin leer)', COUNT(*) FROM notifications
  WHERE (is_read = 1 AND read_at IS NULL AND notification_type LIKE 'session.%') OR (is_read = 0 AND read_at IS NOT NULL)
UNION ALL SELECT '05 permiso DELETE en la cuenta notifywrite', COUNT(*) FROM information_schema.TABLE_PRIVILEGES
  WHERE GRANTEE LIKE '%supplyflow_notifywrite_local%' AND PRIVILEGE_TYPE = 'DELETE'
UNION ALL SELECT '06 permiso global o de esquema de notifywrite', (SELECT COUNT(*) FROM information_schema.USER_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_notifywrite_local%' AND PRIVILEGE_TYPE <> 'USAGE')
  + (SELECT COUNT(*) FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_notifywrite_local%')
UNION ALL SELECT '00 permisos de tabla de notifywrite (esperado 5)', COUNT(*) FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_notifywrite_local%'
UNION ALL SELECT '00 permisos de columna de notifywrite (esperado 2: is_read, read_at)', COUNT(*) FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE LIKE '%supplyflow_notifywrite_local%';
