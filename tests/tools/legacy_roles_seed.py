#!/usr/bin/env python3
"""Roles del sistema original SINTÉTICOS para las pruebas de los roles predeterminados (14 dic 2026).

Crea en la base SINTÉTICA los 4 roles importados del sistema original con los mismos códigos que en la base del usuario
(legacy_role_admin «Administrador», legacy_role_compras «Compras», legacy_role_operaciones «Operaciones», legacy_role_consulta
«Consulta»), marcados como importados con legacy_id 'qa-legacy-*' y SIN configuración registrada; `clean` los quita (sus filas de
role_permissions y la fila del rol) solo si ya no tienen usuarios. Se NIEGA a tocar nada si encuentra un rol legacy_role_* cuyo
legacy_id no sea 'qa-legacy-*' (sería un rol importado real).

Uso: SF_ROOT_SQL_CMD='<comando que ejecuta SQL de stdin como root en la base sintética>' python3 tests/tools/legacy_roles_seed.py seed|clean|status
Salida: una línea JSON {"ok": bool, ...}; código 0 si ok, 2 si está bloqueado, 1 si falla.
"""
import json, os, subprocess, sys

ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
ADMIN_EMAIL = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
ROLES = [
    ('legacy_role_admin', 'qa-legacy-admin', 'Administrador', 'Acceso total al sistema, configuración, usuarios y roles.'),
    ('legacy_role_compras', 'qa-legacy-compras', 'Compras', 'Gestiona clientes, proveedores, cotizaciones, órdenes y seguimiento de compras.'),
    ('legacy_role_operaciones', 'qa-legacy-operaciones', 'Operaciones', 'Gestiona requisiciones, validación, recepción, entrega y trazabilidad operativa.'),
    ('legacy_role_consulta', 'qa-legacy-consulta', 'Consulta', 'Consulta información y reportes sin modificar registros.'),
]
CODES = "','".join(r[0] for r in ROLES)


def sql(text):
    out = subprocess.run(ROOT_SQL, shell=True, input=text, capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError('SF_ROOT_SQL_CMD falló (código %d)' % out.returncode)
    return [line.split('\t') for line in out.stdout.strip().splitlines()[1:] if line.strip()]


def state():
    rows = sql(f"SELECT r.code,COALESCE(r.legacy_id,''),(SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id=r.id),(SELECT COUNT(*) FROM role_permissions rp WHERE rp.role_id=r.id) "
               f"FROM roles r JOIN users u ON u.organization_id=r.organization_id AND u.login_email='{ADMIN_EMAIL}' WHERE r.code IN ('{CODES}')")
    return {c: {'legacy_id': l, 'users': int(n), 'permissions': int(p)} for c, l, n, p in rows}


def main(action):
    if not ROOT_SQL:
        return 2, {'ok': False, 'blocked': 'Falta SF_ROOT_SQL_CMD (solo base sintética).'}
    st = state()
    real = [c for c, v in st.items() if not v['legacy_id'].startswith('qa-legacy-')]
    if real:
        return 2, {'ok': False, 'blocked': 'Hay roles importados reales; no se toca nada.', 'roles': real}
    if action == 'status':
        return 0, {'ok': True, 'roles': st}
    if action == 'seed':
        values = ',\n'.join(f"(@org,'{lid}','{code}','{name}','{desc}',0)" for code, lid, name, desc in ROLES if code not in st)
        stmts = [f"SET @org=(SELECT organization_id FROM users WHERE login_email='{ADMIN_EMAIL}' LIMIT 1);"]
        if values:
            stmts.append(f'INSERT INTO roles (organization_id,legacy_id,code,name,description,is_system) VALUES\n{values};')
        # Sin configuración registrada: la prueba parte de la predeterminada.
        stmts.append(f"DELETE rp FROM role_permissions rp JOIN roles r ON r.id=rp.role_id AND r.organization_id=rp.organization_id WHERE r.organization_id=@org AND r.code IN ('{CODES}') AND r.legacy_id LIKE 'qa-legacy-%';")
        sql('\n'.join(stmts) + '\nSELECT 1;')
        return 0, {'ok': True, 'roles': state()}
    if action == 'clean':
        busy = [c for c, v in st.items() if v['users']]
        sql(f"SET @org=(SELECT organization_id FROM users WHERE login_email='{ADMIN_EMAIL}' LIMIT 1);\n"
            f"DELETE rp FROM role_permissions rp JOIN roles r ON r.id=rp.role_id AND r.organization_id=rp.organization_id WHERE r.organization_id=@org AND r.code IN ('{CODES}') AND r.legacy_id LIKE 'qa-legacy-%'"
            f" AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.role_id=r.id);\n"
            f"DELETE r FROM roles r WHERE r.organization_id=@org AND r.code IN ('{CODES}') AND r.legacy_id LIKE 'qa-legacy-%' AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.role_id=r.id);\nSELECT 1;")
        left = state()
        return (0 if not left else 1), {'ok': not left, 'kept_with_users': busy, 'roles': left}
    return 1, {'ok': False, 'error': 'Acción no válida: seed | clean | status'}


if __name__ == '__main__':
    try:
        code, out = main(sys.argv[1] if len(sys.argv) > 1 else 'status')
    except Exception as e:  # sin detalles del comando (puede incluir rutas de secretos)
        code, out = 1, {'ok': False, 'error': type(e).__name__ + ': ' + str(e)}
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(code)
