#!/usr/bin/env python3
"""Cuenta useradmin · el contrato de permisos que usa la API debe ser idéntico al que concede docker/supply-useradmin/provision.py
(leído por AST, sin ejecutarlo):
 - base (gestión de acceso, 18) = UserAccessRepository::GRANTS + COLUMN_GRANTS = BASE_* de provision.py;
 - escritura (alta/edición de usuarios, +20 = 38) = UserWriteRepository::WRITE_GRANTS + WRITE_COLUMN_GRANTS = WRITE_* de provision.py.
Además: sin UPDATE de tabla en users/people/roles/permissions, sin DELETE en users/people/files/roles, UPDATE por columna solo en
users/people/auth_sessions y ningún permiso fuera de SELECT/INSERT/UPDATE/DELETE. Estático.
Uso: python3 tests/useradmin_contract_check.py
"""
import ast, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
prov = {}
for node in ast.parse(open(os.path.join(ROOT, 'docker', 'supply-useradmin', 'provision.py'), encoding='utf8').read()).body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        name = node.targets[0].id
        if re.fullmatch(r'(BASE|WRITE)_(SELECT|INSERT|UPDATE|DELETE)_TABLES', name): prov[name] = set(ast.literal_eval(node.value))
        if re.fullmatch(r'(BASE|WRITE)_UPDATE_COLUMNS', name): prov[name] = {k: set(v) for k, v in ast.literal_eval(node.value).items()}

def tables(kind):
    return {(t, p) for p in ('SELECT', 'INSERT', 'UPDATE', 'DELETE') for t in prov.get(f'{kind}_{p}_TABLES', set())}

def columns(kind):
    return {(t, c) for t, cs in prov.get(f'{kind}_UPDATE_COLUMNS', {}).items() for c in cs}

def php_grants(path, const, col_const):
    php = open(os.path.join(ROOT, 'backend', 'app', 'Libraries', path), encoding='utf8').read()
    g = re.search(r'public const ' + const + r' = \[(.*?)\n    \];', php, re.S); c = re.search(r'public const ' + col_const + r' = \[(.*?)\n    \];', php, re.S)
    grants = {(t, p) for p, ts in re.findall(r"'(SELECT|INSERT|UPDATE|DELETE)' => \[([^\]]*)\]", g.group(1)) for t in re.findall(r"'([a-z_]+)'", ts)} if g else set()
    cols = {(t, x) for t, xs in re.findall(r"'([a-z_]+)' => \[([^\]]*)\]", c.group(1)) for x in re.findall(r"'([a-z_]+)'", xs)} if c else set()
    return grants, cols

base_t, base_c, write_t, write_c = tables('BASE'), columns('BASE'), tables('WRITE'), columns('WRITE')
pb_t, pb_c = php_grants('UserAccessRepository.php', 'GRANTS', 'COLUMN_GRANTS')
pw_t, pw_c = php_grants('UserWriteRepository.php', 'WRITE_GRANTS', 'WRITE_COLUMN_GRANTS')
all_t, all_c = base_t | write_t, base_c | write_c
check('provision.py base: 11 permisos de tabla y 7 de columna (18)', len(base_t) == 11 and len(base_c) == 7, f'{len(base_t)} {len(base_c)}')
check('provision.py escritura: 10 de tabla y 10 de columna (+20)', len(write_t) == 10 and len(write_c) == 10, f'{len(write_t)} {len(write_c)}')
check('base y escritura no se repiten; total 38 (21 tabla + 17 columna)', not (base_t & write_t) and not (base_c & write_c) and len(all_t) == 21 and len(all_c) == 17, f'{len(all_t)} {len(all_c)}')
check('UserAccessRepository GRANTS = base de tabla de provision.py', pb_t == base_t, f'{sorted(base_t ^ pb_t)}')
check('UserAccessRepository COLUMN_GRANTS = base de columna de provision.py', pb_c == base_c, f'{sorted(base_c ^ pb_c)}')
check('UserWriteRepository WRITE_GRANTS = escritura de tabla de provision.py', pw_t == write_t, f'{sorted(write_t ^ pw_t)}')
check('UserWriteRepository WRITE_COLUMN_GRANTS = escritura de columna de provision.py', pw_c == write_c, f'{sorted(write_c ^ pw_c)}')
check('users por columna: credencial, acceso, versión, correo y estatus (nunca person_id, public_id ni legacy)',
      {c for t, c in all_c if t == 'users'} == {'password_hash', 'credential_state', 'access_enabled', 'updated_at', 'row_version', 'login_email', 'normalized_login_email', 'status_code'})
check('people por columna: ficha, foto, activo y fecha (nunca organization_id ni public_id)',
      {c for t, c in all_c if t == 'people'} == {'display_name', 'position_title', 'email', 'phone', 'active', 'photo_file_id', 'updated_at'})
check('UPDATE por columna solo en users, people y auth_sessions', {t for t, _ in all_c} == {'users', 'people', 'auth_sessions'})
check('sin UPDATE de tabla en users/people/roles/permissions/files', not ({('users', 'UPDATE'), ('people', 'UPDATE'), ('roles', 'UPDATE'), ('permissions', 'UPDATE'), ('files', 'UPDATE')} & all_t))
check('DELETE solo en user_roles y user_permissions', {t for t, p in all_t if p == 'DELETE'} == {'user_roles', 'user_permissions'})
check('sin escritura en roles ni role_permissions (catálogo de roles de consulta)', not ({('roles', 'INSERT'), ('role_permissions', 'INSERT'), ('role_permissions', 'DELETE')} & all_t))
check('sin privilegios fuera de SELECT/INSERT/UPDATE/DELETE', {p for _, p in all_t} <= {'SELECT', 'INSERT', 'UPDATE', 'DELETE'})
php_input = open(os.path.join(ROOT, 'backend', 'app', 'Libraries', 'UserWriteInput.php'), encoding='utf8').read()
codes = set(re.findall(r"'((?:customer_quote|purchase_order|function)\.[a-z_]+)'", php_input))
check('catálogo administrado: 6 permisos por documento + 3 funciones declaradas', codes == {'customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare',
      'purchase_order.review', 'purchase_order.authorize', 'function.buyer', 'function.preparer', 'function.authorizer'}, f'{sorted(codes)}')
w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nContrato useradmin: {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
