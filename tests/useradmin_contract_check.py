#!/usr/bin/env python3
"""Cuenta useradmin · el contrato de permisos que usa la API debe ser idéntico al que concede docker/supply-useradmin/provision.py
(leído por AST, sin ejecutarlo):
 - base (gestión de acceso, 18) = UserAccessRepository::GRANTS + COLUMN_GRANTS = BASE_* de provision.py;
 - escritura (alta/edición de usuarios, +20 = 38) = UserWriteRepository::WRITE_GRANTS + WRITE_COLUMN_GRANTS = WRITE_* de provision.py;
 - roles (guardar/editar/eliminar roles, 10 dic 2026, +6 = 44) = RoleWriteRepository::ROLE_GRANTS + ROLE_COLUMN_GRANTS = ROLE_* de provision.py;
 - empresa / contratista (U1, 10 dic 2026, +2 = 46, solo con la migración U1) = UserWriteRepository::U1_GRANTS + U1_COLUMN_GRANTS = U1_* de provision.py;
 - la organización como opción propia (U2, 10 dic 2026, +1 = 47, solo con la migración U2) = UserWriteRepository::U2_COLUMN_GRANTS = U2_* de provision.py.
Además: sin UPDATE de tabla en users/people/roles/permissions, sin DELETE en users/people/files/permissions, UPDATE por columna solo en
users/people/auth_sessions/roles (en roles solo nombre y descripción) y ningún permiso fuera de SELECT/INSERT/UPDATE/DELETE. Estático.
Uso: python3 tests/useradmin_contract_check.py
"""
import ast, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []; check = lambda n, ok, d='': results.append((n, bool(ok), d))
prov = {}
for node in ast.parse(open(os.path.join(ROOT, 'docker', 'supply-useradmin', 'provision.py'), encoding='utf8').read()).body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        name = node.targets[0].id
        if re.fullmatch(r'(BASE|WRITE|ROLE|U1|U2)_(SELECT|INSERT|UPDATE|DELETE)_TABLES', name): prov[name] = set(ast.literal_eval(node.value))
        if re.fullmatch(r'(BASE|WRITE|ROLE|U1|U2)_UPDATE_COLUMNS', name): prov[name] = {k: set(v) for k, v in ast.literal_eval(node.value).items()}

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
role_t, role_c = tables('ROLE'), columns('ROLE')
pr_t, pr_c = php_grants('RoleWriteRepository.php', 'ROLE_GRANTS', 'ROLE_COLUMN_GRANTS')
all_t, all_c = base_t | write_t | role_t, base_c | write_c | role_c
check('provision.py base: 11 permisos de tabla y 7 de columna (18)', len(base_t) == 11 and len(base_c) == 7, f'{len(base_t)} {len(base_c)}')
check('provision.py escritura: 10 de tabla y 10 de columna (+20)', len(write_t) == 10 and len(write_c) == 10, f'{len(write_t)} {len(write_c)}')
check('provision.py roles: 4 de tabla y 2 de columna (+6)', len(role_t) == 4 and len(role_c) == 2, f'{len(role_t)} {len(role_c)}')
check('base, escritura y roles no se repiten; total 44 (25 tabla + 19 columna)', not (base_t & write_t) and not (base_c & write_c) and not ((base_t | write_t) & role_t)
      and not ((base_c | write_c) & role_c) and len(all_t) == 25 and len(all_c) == 19, f'{len(all_t)} {len(all_c)}')
check('UserAccessRepository GRANTS = base de tabla de provision.py', pb_t == base_t, f'{sorted(base_t ^ pb_t)}')
check('UserAccessRepository COLUMN_GRANTS = base de columna de provision.py', pb_c == base_c, f'{sorted(base_c ^ pb_c)}')
check('UserWriteRepository WRITE_GRANTS = escritura de tabla de provision.py', pw_t == write_t, f'{sorted(write_t ^ pw_t)}')
check('UserWriteRepository WRITE_COLUMN_GRANTS = escritura de columna de provision.py', pw_c == write_c, f'{sorted(write_c ^ pw_c)}')
check('RoleWriteRepository ROLE_GRANTS = roles de tabla de provision.py', pr_t == role_t, f'{sorted(role_t ^ pr_t)}')
check('RoleWriteRepository ROLE_COLUMN_GRANTS = roles de columna de provision.py', pr_c == role_c, f'{sorted(role_c ^ pr_c)}')
check('roles por columna: solo nombre y descripción (nunca code, is_system, legacy_id ni organization_id)', {c for t, c in all_c if t == 'roles'} == {'name', 'description'})
check('users por columna: credencial, acceso, versión, correo y estatus (nunca person_id, public_id ni legacy)',
      {c for t, c in all_c if t == 'users'} == {'password_hash', 'credential_state', 'access_enabled', 'updated_at', 'row_version', 'login_email', 'normalized_login_email', 'status_code'})
check('people por columna: ficha, foto, activo y fecha (nunca organization_id ni public_id)',
      {c for t, c in all_c if t == 'people'} == {'display_name', 'position_title', 'email', 'phone', 'active', 'photo_file_id', 'updated_at'})
check('UPDATE por columna solo en users, people, auth_sessions y roles', {t for t, _ in all_c} == {'users', 'people', 'auth_sessions', 'roles'})
check('sin UPDATE de tabla en users/people/roles/permissions/files', not ({('users', 'UPDATE'), ('people', 'UPDATE'), ('roles', 'UPDATE'), ('permissions', 'UPDATE'), ('files', 'UPDATE')} & all_t))
check('DELETE solo en user_roles, user_permissions, roles y role_permissions', {t for t, p in all_t if p == 'DELETE'} == {'user_roles', 'user_permissions', 'roles', 'role_permissions'})
check('roles: INSERT/DELETE en roles y role_permissions, sin UPDATE de tabla ni escritura en permissions fuera de INSERT', {('roles', 'INSERT'), ('roles', 'DELETE'), ('role_permissions', 'INSERT'), ('role_permissions', 'DELETE')} <= all_t
      and not ({('permissions', 'UPDATE'), ('permissions', 'DELETE'), ('role_permissions', 'UPDATE')} & all_t))
check('sin privilegios fuera de SELECT/INSERT/UPDATE/DELETE', {p for _, p in all_t} <= {'SELECT', 'INSERT', 'UPDATE', 'DELETE'})
u1_t, u1_c = tables('U1'), columns('U1')
pu_t, pu_c = php_grants('UserWriteRepository.php', 'U1_GRANTS', 'U1_COLUMN_GRANTS')
check('provision.py U1: SELECT contractor_companies + UPDATE people.contractor_company_id (+2 = 46: 26 tabla + 20 columna)',
      u1_t == {('contractor_companies', 'SELECT')} and u1_c == {('people', 'contractor_company_id')} and not (u1_t & all_t) and not (u1_c & all_c)
      and len(all_t | u1_t) == 26 and len(all_c | u1_c) == 20, f'{sorted(u1_t)} {sorted(u1_c)}')
check('UserWriteRepository U1_GRANTS/U1_COLUMN_GRANTS = U1 de provision.py', pu_t == u1_t and pu_c == u1_c, f'{sorted(u1_t ^ pu_t)} {sorted(u1_c ^ pu_c)}')
u2_t, u2_c = tables('U2'), columns('U2')
_, pu2_c = php_grants('UserWriteRepository.php', 'U2_GRANTS', 'U2_COLUMN_GRANTS')
check('provision.py U2: solo UPDATE people.contractor_is_organization (+1 = 47: 26 tabla + 21 columna)',
      not u2_t and u2_c == {('people', 'contractor_is_organization')} and not (u2_c & (all_c | u1_c)) and len(all_c | u1_c | u2_c) == 21,
      f'{sorted(u2_t)} {sorted(u2_c)}')
check('UserWriteRepository U2_COLUMN_GRANTS = U2 de provision.py', pu2_c == u2_c, f'{sorted(u2_c ^ pu2_c)}')
prov_src = open(os.path.join(ROOT, 'docker', 'supply-useradmin', 'provision.py'), encoding='utf8').read()
check('provision.py concede y exige el permiso U2 SOLO si existe people.contractor_is_organization (exige U1; sin U2 sigue en 46)',
      "COLUMN_NAME='contractor_is_organization'" in prov_src and 'U2_EXPECTED_COLUMNS if u2 else set()' in prov_src and "'U2_WITHOUT_U1'" in prov_src)
ps1 = open(os.path.join(ROOT, 'SupplyFlow-Activate-U2.ps1'), encoding='utf8').read()
u2_src = open(os.path.join(ROOT, 'docker', 'supply-u2', 'u2.py'), encoding='utf8').read()
check('SupplyFlow-Activate-U2.ps1: total esperado = base + escritura + roles + U1 + U2 de provision.py (47)',
      f'$TotalU2 = {len(all_t | u1_t | u2_t) + len(all_c | u1_c | u2_c)}' in ps1 and ps1.isascii(), 'total distinto o caracteres no ASCII (PS 5.1)')
check('SupplyFlow-Activate-U2.ps1: estados de u2.py, overlay U2, respaldo con fin comprobado y Apply solo con -Confirmar',
      all(f"'{s}'" in u2_src and f"'{s}'" in ps1 for s in ('U2_PENDING', 'U2_APPLIED', 'U2_VERIFIED', 'ALREADY_APPLIED', 'U1_REQUIRED'))
      and "'compose.supply-u2.yml'" in ps1 and 'Dump completed' in ps1 and 'if (-not $Confirmar)' in ps1
      and ps1.index('$backup = New-Backup') > ps1.index('if (-not $Confirmar)') and ps1.index("'u2-db-tools' 'apply'") > ps1.index('$backup = New-Backup'))
check('provision.py concede y exige los permisos U1 SOLO si existe people.contractor_company_id (sin U1 sigue en 44)',
      "COLUMN_NAME='contractor_company_id'" in prov_src and 'U1_EXPECTED if u1 else set()' in prov_src and 'U1_EXPECTED_COLUMNS if u1 else set()' in prov_src)
php_input = open(os.path.join(ROOT, 'backend', 'app', 'Libraries', 'UserWriteInput.php'), encoding='utf8').read()
codes = set(re.findall(r"'((?:customer_quote|purchase_order|function)\.[a-z_]+)'", php_input))
check('catálogo administrado: 6 permisos por documento + 3 funciones declaradas', codes == {'customer_quote.prepare', 'customer_quote.review', 'customer_quote.authorize', 'purchase_order.prepare',
      'purchase_order.review', 'purchase_order.authorize', 'function.buyer', 'function.preparer', 'function.authorizer'}, f'{sorted(codes)}')
role_input = open(os.path.join(ROOT, 'backend', 'app', 'Libraries', 'RoleWriteInput.php'), encoding='utf8').read()
sections = re.findall(r"'([a-zA-Z]+)' => '[^']+'", role_input.split('public const SECTIONS = [')[1].split('];')[0])
js = open(os.path.join(ROOT, 'src', 'views', 'usersRoles', 'model.mjs'), encoding='utf8').read()
check('roles: las 19 secciones del servidor coinciden con las de la pantalla (mismo orden)', sections == re.findall(r"\['([a-zA-Z]+)', '", js.split('export const SECTIONS = [')[1].split('];')[0]), f'{sections}')
w = max(len(n) for n, _, _ in results)
for n, ok, d in results: print(f"{'PASS' if ok else 'FAIL'}  {n.ljust(w)}  {'' if ok else d}")
failed = sum(1 for _, ok, _ in results if not ok); print(f'\nContrato useradmin: {len(results) - failed}/{len(results)} PASS'); sys.exit(1 if failed else 0)
