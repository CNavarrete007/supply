-- Órdenes de Compra · ¿QUIÉN PUEDE AUTORIZAR UNA «SOLICITUD DE MODIFICACIÓN»? (solo lectura: únicamente SELECT; 7 dic 2026).
-- La lista «Autoriza la modificación» se llena con GET /api/v1/users (MariaDB) y muestra solo a quien puede iniciar sesión:
-- usuario y persona activos, acceso habilitado y contraseña local validada (credential_state = 'local_validated'),
-- distinto de quien solicita. Si solo aparece tu cuenta en «0 · puede autorizar», la lista sale vacía.
-- Uso: phpMyAdmin → base supplyflow_dev → pestaña SQL → pegar y Continuar. (Sandbox: bash $S/sqlq.sh < tests/sql/po_approvers_check.sql)
SELECT CASE WHEN u.status_code <> 'active' OR p.active <> 1 THEN '3 · inactivo'
            WHEN u.access_enabled <> 1 THEN '2 · acceso deshabilitado'
            WHEN u.credential_state <> 'local_validated' THEN '1 · sin contraseña local (no puede iniciar sesión)'
            ELSE '0 · puede autorizar (inicia sesión)' END AS situacion,
       u.credential_state,
       COUNT(*) AS usuarios,
       GROUP_CONCAT(p.display_name ORDER BY p.display_name SEPARATOR ', ') AS personas
FROM users u
JOIN people p ON p.id = u.person_id AND p.organization_id = u.organization_id
GROUP BY 1, 2
ORDER BY 1, 2;

-- Nombres con un «?» literal guardado (p. ej. una Ñ o un acento que se perdió al cargar datos con una codificación equivocada).
-- Debe dar 0 filas; si aparece alguno, el «?» está en la base y no lo provoca la pantalla.
SELECT p.display_name AS persona_con_signo_interrogacion
FROM people p
WHERE LOCATE('?', p.display_name) > 0
ORDER BY p.display_name;
