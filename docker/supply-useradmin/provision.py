#!/usr/bin/env python3
"""SupplyFlow · Usuarios y roles: provision a least-privilege account for USER ADMINISTRATION on the local MariaDB socket.
Creates/verifies ONLY the SQL login supplyflow_useradmin_local and its grants. Additive: it grants what is missing and `verify`
requires the exact set (any unexpected privilege is rejected).
 - Base (25 nov 2026, 18): access management — temporary credential, Master Admin role, revoke the target's sessions, idempotency
   and audit. Column-level UPDATE on `users` (password_hash, credential_state, access_enabled, updated_at, row_version) and
   `auth_sessions` (revoked_at, revocation_reason).
 - Write (9 dic 2026, +20 = 38): create and update users authorized by the user — people/users INSERT, column-level UPDATE of the
   record (users: login_email, normalized_login_email, status_code; people: display_name, position_title, email, phone, active,
   photo_file_id, updated_at), user_permissions INSERT/DELETE (per-user overrides), permissions INSERT (only the fixed codes the
   API manages), files INSERT (staff photo). No DELETE on users/people/files.
 - Roles (10 dic 2026, +6 = 44): save, edit and delete roles authorized by the user — roles INSERT/DELETE, column-level UPDATE of
   roles (name, description; never code, is_system, legacy_id or organization_id) and role_permissions INSERT/DELETE (the role's
   configuration as fixed `section.*` / `role.*` codes). No UPDATE of permissions, no DELETE on users/people/files/permissions.
 - Empresa / contratista (U1, 10 dic 2026, +2 = 46, ONLY when the U1 migration is applied — column people.contractor_company_id):
   SELECT on contractor_companies (validate the company chosen in the user's record) and column-level UPDATE of
   people.contractor_company_id (assign it or return the person to «uso general»). Without U1 the contract stays at 44.
 - Organización como opción propia (U2, 10 dic 2026, +1 = 47, ONLY when the U2 migration is applied — column
   people.contractor_is_organization, requires U1): column-level UPDATE of people.contractor_is_organization (assign the person to
   the session organization —the active contractor, e.g. GRUPO GEREZ— or clear it). Without U2 the contract stays at 46 (44).
It does not modify the schema, business records or any other account (api/auth/reqwrite/recovery keep their 77/52 contract).
Re-running `provision` on an account with the previous contract (18, 38, 44 or 46) only adds what is missing.
Usage (profile useradmin-tools): provision | verify
"""
from __future__ import annotations
import json
import re
import sys
from pathlib import Path
from datetime import datetime, timezone
import pymysql

USER = 'supplyflow_useradmin_local'
HOST = '%'
DB = 'supplyflow_dev'
SECRETS = Path('/run/supply-secrets')
SECRET_FILE = 'useradmin-db-password.txt'
LOCK_NAME = 'supplyflow_useradmin_provision_v1'
TABLES_EXPECTED = (77, 78)  # 78 con la migración C1 (contractor_companies, ajena a esta cuenta)
# Base: gestión de acceso (25 nov 2026).
BASE_SELECT_TABLES = {'users', 'people', 'roles', 'user_roles', 'auth_sessions', 'idempotency_keys'}
BASE_INSERT_TABLES = {'user_roles', 'audit_events', 'idempotency_keys'}
BASE_UPDATE_TABLES = {'idempotency_keys'}
BASE_DELETE_TABLES = {'user_roles'}
BASE_UPDATE_COLUMNS = {
    'users': {'password_hash', 'credential_state', 'access_enabled', 'updated_at', 'row_version'},
    'auth_sessions': {'revoked_at', 'revocation_reason'},
}
# Escritura: alta y actualización de usuarios (9 dic 2026).
WRITE_SELECT_TABLES = {'files', 'permissions', 'role_permissions', 'user_permissions'}
WRITE_INSERT_TABLES = {'files', 'people', 'permissions', 'user_permissions', 'users'}
WRITE_DELETE_TABLES = {'user_permissions'}
WRITE_UPDATE_COLUMNS = {
    'users': {'login_email', 'normalized_login_email', 'status_code'},
    'people': {'display_name', 'position_title', 'email', 'phone', 'active', 'photo_file_id', 'updated_at'},
}
# Roles: guardar, editar y eliminar roles (10 dic 2026).
ROLE_INSERT_TABLES = {'roles', 'role_permissions'}
ROLE_DELETE_TABLES = {'roles', 'role_permissions'}
ROLE_UPDATE_COLUMNS = {
    'roles': {'name', 'description'},
}
# Empresa / contratista de la persona (U1, 10 dic 2026): solo si la migración U1 está aplicada.
U1_SELECT_TABLES = {'contractor_companies'}
U1_UPDATE_COLUMNS = {
    'people': {'contractor_company_id'},
}
SELECT_TABLES = BASE_SELECT_TABLES | WRITE_SELECT_TABLES
INSERT_TABLES = BASE_INSERT_TABLES | WRITE_INSERT_TABLES | ROLE_INSERT_TABLES
UPDATE_TABLES = BASE_UPDATE_TABLES
DELETE_TABLES = BASE_DELETE_TABLES | WRITE_DELETE_TABLES | ROLE_DELETE_TABLES
_COLUMN_SETS = (BASE_UPDATE_COLUMNS, WRITE_UPDATE_COLUMNS, ROLE_UPDATE_COLUMNS)
UPDATE_COLUMNS = {t: set().union(*(s.get(t, set()) for s in _COLUMN_SETS)) for t in set().union(*_COLUMN_SETS)}
EXPECTED = {(table, privilege) for privilege, tables in
            [('SELECT', SELECT_TABLES), ('INSERT', INSERT_TABLES), ('UPDATE', UPDATE_TABLES), ('DELETE', DELETE_TABLES)] for table in tables}
EXPECTED_COLUMNS = {(table, column, 'UPDATE') for table, columns in UPDATE_COLUMNS.items() for column in columns}
# La organización (contratista activo) como opción propia (U2, 10 dic 2026): solo si la migración U2 está aplicada (exige U1).
U2_UPDATE_COLUMNS = {
    'people': {'contractor_is_organization'},
}
U1_EXPECTED = {(table, 'SELECT') for table in U1_SELECT_TABLES}
U1_EXPECTED_COLUMNS = {(table, column, 'UPDATE') for table, columns in U1_UPDATE_COLUMNS.items() for column in columns}
U2_EXPECTED_COLUMNS = {(table, column, 'UPDATE') for table, columns in U2_UPDATE_COLUMNS.items() for column in columns}

class Blocked(Exception):
    pass

def require(value: bool, code: str):
    if not value:
        raise Blocked(code)

def query(conn, sql, args=None):
    with conn.cursor() as cursor:
        cursor.execute(sql, args)
        return cursor.fetchall()

def main():
    report = {'kit': 'SupplyFlow User admin v5', 'action': sys.argv[1] if len(sys.argv) > 1 else '',
              'result': 'FAIL', 'time_utc': datetime.now(timezone.utc).isoformat()}
    conn = None
    try:
        require(report['action'] in ('provision', 'verify'), 'ACTION_UNKNOWN')
        root = (SECRETS / 'mariadb-root.txt').read_text(encoding='utf8').strip()
        password = (SECRETS / SECRET_FILE).read_text(encoding='utf8').strip()
        require(bool(re.fullmatch(r'[0-9a-f]{64}', password)), 'PASSWORD_FILE_INVALID')
        conn = pymysql.connect(unix_socket='/run/mysqld/mysqld.sock', user='root', password=root,
                               charset='utf8mb4', cursorclass=pymysql.cursors.DictCursor, autocommit=True)
        version = query(conn, 'SELECT VERSION() AS v')[0]['v']
        require(version.startswith('11.8.9-MariaDB'), 'WRONG_DB_VERSION')
        schema = query(conn, "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=%s AND table_type='BASE TABLE'", (DB,))[0]['n']
        require(int(schema) in TABLES_EXPECTED, 'WRONG_SCHEMA')
        require(int(query(conn, "SELECT COUNT(*) AS n FROM supplyflow_dev.roles WHERE code='master_admin'")[0]['n']) >= 1, 'MASTER_ADMIN_ROLE_MISSING')
        u1 = int(query(conn, "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=%s AND TABLE_NAME='people' AND COLUMN_NAME='contractor_company_id'", (DB,))[0]['n']) == 1
        require(not u1 or int(schema) == 78, 'U1_WITHOUT_C1')
        u2 = int(query(conn, "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=%s AND TABLE_NAME='people' AND COLUMN_NAME='contractor_is_organization'", (DB,))[0]['n']) == 1
        require(not u2 or u1, 'U2_WITHOUT_U1')
        expected = EXPECTED | (U1_EXPECTED if u1 else set())
        expected_cols = EXPECTED_COLUMNS | (U1_EXPECTED_COLUMNS if u1 else set()) | (U2_EXPECTED_COLUMNS if u2 else set())
        locked = query(conn, 'SELECT GET_LOCK(%s,10) AS got', (LOCK_NAME,))[0]['got']
        require(locked == 1, 'PROVISION_LOCKED')
        exists = query(conn, 'SELECT Host FROM mysql.global_priv WHERE User=%s', (USER,))
        require(not exists or (len(exists) == 1 and exists[0]['Host'] == HOST), 'UNEXPECTED_SQL_ACCOUNT')
        if not exists:
            require(report['action'] == 'provision', 'SQL_ACCOUNT_MISSING')
            query(conn, 'CREATE USER %s@%s IDENTIFIED VIA mysql_native_password USING PASSWORD(%s)', (USER, HOST, password))
        auth = query(conn, "SELECT JSON_VALUE(Priv,'$.plugin') AS plugin,JSON_VALUE(Priv,'$.authentication_string')=PASSWORD(%s) AS matches FROM mysql.global_priv WHERE User=%s AND Host=%s", (password, USER, HOST))
        require(len(auth) == 1 and auth[0]['plugin'] == 'mysql_native_password' and int(auth[0]['matches']) == 1, 'SQL_CREDENTIAL_MISMATCH')
        grantee = "'" + USER + "'@'%'"
        require(all(x['PRIVILEGE_TYPE'] == 'USAGE' for x in query(conn, 'SELECT PRIVILEGE_TYPE FROM information_schema.USER_PRIVILEGES WHERE GRANTEE=%s', (grantee,))), 'GLOBAL_PRIVILEGES_FORBIDDEN')
        require(not query(conn, 'SELECT * FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE=%s', (grantee,)), 'SCHEMA_PRIVILEGES_FORBIDDEN')
        def privileges():
            rows = query(conn, 'SELECT TABLE_SCHEMA,TABLE_NAME,PRIVILEGE_TYPE,IS_GRANTABLE FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE=%s', (grantee,))
            cols = query(conn, 'SELECT TABLE_SCHEMA,TABLE_NAME,COLUMN_NAME,PRIVILEGE_TYPE,IS_GRANTABLE FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE=%s', (grantee,))
            require(all(r['TABLE_SCHEMA'] == DB and r['IS_GRANTABLE'] == 'NO' for r in rows + cols), 'OTHER_DB_PRIVILEGES_FORBIDDEN')
            actual = {(r['TABLE_NAME'], r['PRIVILEGE_TYPE']) for r in rows}
            actual_cols = {(r['TABLE_NAME'], r['COLUMN_NAME'], r['PRIVILEGE_TYPE']) for r in cols}
            require(actual <= expected, 'UNEXPECTED_TABLE_PRIVILEGES')
            require(actual_cols <= expected_cols, 'UNEXPECTED_COLUMN_PRIVILEGES')
            return actual, actual_cols
        current, current_cols = privileges()
        if report['action'] == 'provision':
            for table, priv in sorted(expected - current):
                query(conn, f'GRANT {priv} ON `{DB}`.`{table}` TO %s@%s', (USER, HOST))
            for table, column, priv in sorted(expected_cols - current_cols):
                query(conn, f'GRANT {priv} (`{column}`) ON `{DB}`.`{table}` TO %s@%s', (USER, HOST))
        current, current_cols = privileges()
        require(current == expected and current_cols == expected_cols, 'PRIVILEGES_INCOMPLETE')
        report.update(result='PASS', status='USERADMIN_PROVISIONED', account=USER, grants=len(expected), column_grants=len(expected_cols),
                      total=len(expected) + len(expected_cols), u1_people_contractor_company=u1, u2_people_contractor_organization=u2,
                      database=DB, source_rows_changed=False, account_status='EXISTING_VERIFIED' if exists else 'CREATED')
    except Blocked as error:
        report.update(error_code=str(error))
    except Exception as error:
        report.update(error_code='SQL_PROVISION_FAILED', error_type=type(error).__name__, sql_errno=getattr(error, 'args', [None])[0] if isinstance(error, pymysql.MySQLError) else None)
    finally:
        if conn:
            try: query(conn, 'SELECT RELEASE_LOCK(%s)', (LOCK_NAME,))
            except Exception: pass
            conn.close()
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report['result'] == 'PASS' else 1

if __name__ == '__main__':
    sys.exit(main())
