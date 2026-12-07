-- Órdenes de Compra · ¿QUIÉN APARECE EN «AUTORIZA LA MODIFICACIÓN»? (solo lectura: únicamente SELECT; 7 dic 2026).
-- La lista se llena con GET /api/v1/users (MariaDB) y, como en el formulario original, muestra a todo usuario activo con acceso
-- habilitado, distinto de quien solicita. Quien aún no tiene contraseña local (usuarios importados) aparece con un aviso: podrá
-- decidir la solicitud cuando se le habilite el acceso (Usuarios y roles › «Habilitar como Master Admin»).
-- Uso: phpMyAdmin → base supplyflow_dev → pestaña SQL → pegar y Continuar. (Sandbox: bash $S/sqlq.sh < tests/sql/po_approvers_check.sql)
SELECT CASE WHEN u.status_code <> 'active' OR p.active <> 1 THEN '3 · fuera de la lista: inactivo'
            WHEN u.access_enabled <> 1 THEN '2 · fuera de la lista: acceso deshabilitado'
            WHEN u.credential_state <> 'local_validated' THEN '1 · en la lista, sin contraseña local (aún no inicia sesión)'
            ELSE '0 · en la lista, inicia sesión' END AS situacion,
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
