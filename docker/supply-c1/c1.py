#!/usr/bin/env python3
"""SupplyFlow · C1 (Contratista: tabla contractor_companies) — aplica la migración UNA sola vez y la verifica (3 dic 2026).

Uso (perfil Compose c1-tools, overlay compose.supply-c1.yml):
  inspect  Solo lectura: versión de MariaDB, número de tablas y si C1 ya está aplicada.
  apply    Exige 77 tablas y que contractor_companies NO exista; ejecuta migrations/manual/C1_contractor_companies.sql (verifica su
           SHA-256 antes de ejecutarlo) y comprueba el resultado. Si ya está aplicada responde ALREADY_APPLIED sin tocar nada.
  verify   Solo lectura: exige 78 tablas y la estructura exacta de contractor_companies (columnas, 4 llaves foráneas y 2 CHECK).
Garantías: no modifica tablas existentes ni filas, no crea ni cambia cuentas o permisos (eso lo hace el provision de catalogwrite),
no borra nada y no imprime contraseñas. El DDL no es transaccional: por eso se exige un respaldo previo (ver la guía).
"""
from __future__ import annotations
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
import pymysql

DB = 'supplyflow_dev'
SECRETS = Path('/run/supply-secrets')
SQL_FILE = Path('/migrations/C1_contractor_companies.sql')
# SHA-256 del DDL revisado con saltos de línea LF. Git en Windows (core.autocrlf=true) lo entrega con CRLF: se normaliza antes de
# comparar, así que solo cambian los saltos de línea; cualquier otra diferencia sigue bloqueando (MIGRATION_FILE_CHANGED).
SQL_SHA256 = '05261f4265711ccd6523ab0983117acf2666fd413600ab68fe1bc6dd9dfe93ce'
LOCK_NAME = 'supplyflow_c1_migration_v1'
TABLE = 'contractor_companies'
BEFORE, AFTER = 77, 78
COLUMNS = [('id', 'bigint(20) unsigned', 'NO'), ('organization_id', 'bigint(20) unsigned', 'NO'), ('public_id', 'char(36)', 'NO'),
           ('legal_name', 'varchar(255)', 'NO'), ('tax_identifier', 'varchar(64)', 'YES'), ('phone', 'varchar(80)', 'YES'),
           ('email', 'varchar(254)', 'YES'), ('postal_address', 'text', 'YES'), ('logo_file_id', 'bigint(20) unsigned', 'YES'),
           ('status_code', 'varchar(24)', 'NO'), ('row_version', 'bigint(20) unsigned', 'NO'), ('created_at', 'datetime(6)', 'NO'),
           ('updated_at', 'datetime(6)', 'NO'), ('created_by', 'bigint(20) unsigned', 'YES'), ('updated_by', 'bigint(20) unsigned', 'YES')]
FKS = {'fk_contractor_companies_org': 'organizations', 'fk_contractor_companies_logo': 'files',
       'fk_contractor_companies_creator': 'users', 'fk_contractor_companies_updater': 'users'}
CHECKS = {'ck_contractor_companies_status', 'ck_contractor_companies_version'}


class Blocked(Exception):
    pass


def require(ok: bool, code: str) -> None:
    if not ok:
        raise Blocked(code)


def query(conn, sql, args=None):
    with conn.cursor() as cur:
        cur.execute(sql, args)
        return cur.fetchall()


def normalized(raw: bytes) -> bytes:
    """Line endings CRLF/CR → LF (the only difference a Windows checkout introduces)."""
    return raw.replace(b'\r\n', b'\n').replace(b'\r', b'\n')


def state(conn) -> dict:
    tables = int(query(conn, "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=%s AND TABLE_TYPE='BASE TABLE'", (DB,))[0]['n'])
    has = bool(query(conn, 'SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=%s AND TABLE_NAME=%s', (DB, TABLE))[0]['n'])
    return {'tables': tables, 'c1_applied': has}


def structure_ok(conn) -> list[str]:
    """Differences between contractor_companies and the C1 contract ([] = exact)."""
    problems = []
    cols = [(r['COLUMN_NAME'], r['COLUMN_TYPE'], r['IS_NULLABLE']) for r in query(conn,
            'SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=%s AND TABLE_NAME=%s ORDER BY ORDINAL_POSITION', (DB, TABLE))]
    if cols != COLUMNS:
        problems.append('COLUMNS_DIFFER')
    fks = {r['CONSTRAINT_NAME']: r['REFERENCED_TABLE_NAME'] for r in query(conn,
           'SELECT CONSTRAINT_NAME,REFERENCED_TABLE_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=%s AND TABLE_NAME=%s', (DB, TABLE))}
    if fks != FKS:
        problems.append('FOREIGN_KEYS_DIFFER')
    checks = {r['CONSTRAINT_NAME'] for r in query(conn,
              "SELECT CONSTRAINT_NAME FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=%s AND TABLE_NAME=%s AND LEVEL='Table'", (DB, TABLE))}
    if checks != CHECKS:
        problems.append('CHECKS_DIFFER')
    return problems


def main() -> int:
    action = sys.argv[1] if len(sys.argv) > 1 else ''
    report = {'kit': 'SupplyFlow C1 contractor_companies v1', 'action': action, 'result': 'FAIL', 'time_utc': datetime.now(timezone.utc).isoformat()}
    conn = None
    locked = False
    try:
        require(action in ('inspect', 'apply', 'verify'), 'ACTION_UNKNOWN')
        root = (SECRETS / 'mariadb-root.txt').read_text(encoding='utf8').strip()
        conn = pymysql.connect(unix_socket='/run/mysqld/mysqld.sock', user='root', password=root, database=DB,
                               charset='utf8mb4', cursorclass=pymysql.cursors.DictCursor, autocommit=True)
        version = query(conn, 'SELECT VERSION() AS v')[0]['v']
        require(version.startswith('11.8.9-MariaDB'), 'WRONG_DB_VERSION')
        before = state(conn)
        report.update(tables_before=before['tables'], c1_applied_before=before['c1_applied'])
        if action == 'inspect':
            require(before['tables'] in (BEFORE, AFTER), f"WRONG_SCHEMA_{before['tables']}_TABLES")
            require(before['c1_applied'] == (before['tables'] == AFTER), 'SCHEMA_INCONSISTENT')
            report.update(result='PASS', status='C1_APPLIED' if before['c1_applied'] else 'C1_PENDING')
            return 0
        if action == 'apply':
            locked = query(conn, 'SELECT GET_LOCK(%s,10) AS got', (LOCK_NAME,))[0]['got'] == 1
            require(locked, 'MIGRATION_LOCKED')
            if before['c1_applied']:
                require(before['tables'] == AFTER and not structure_ok(conn), 'C1_PRESENT_BUT_DIFFERENT')
                report.update(result='PASS', status='ALREADY_APPLIED', tables_after=before['tables'], source_rows_changed=False)
                return 0
            require(before['tables'] == BEFORE, f"WRONG_SCHEMA_{before['tables']}_TABLES_EXPECTED_77")
            ddl = normalized(SQL_FILE.read_bytes())
            require(hashlib.sha256(ddl).hexdigest() == SQL_SHA256, 'MIGRATION_FILE_CHANGED')
            statements = [s.strip() for s in '\n'.join(l for l in ddl.decode('utf8').splitlines() if not l.lstrip().startswith('--')).split(';') if s.strip()]
            require(len(statements) == 1 and statements[0].upper().startswith('CREATE TABLE CONTRACTOR_COMPANIES'), 'MIGRATION_FILE_UNEXPECTED')
            query(conn, statements[0])
        after = state(conn)
        report.update(tables_after=after['tables'], c1_applied=after['c1_applied'])
        require(after['tables'] == AFTER and after['c1_applied'], f"WRONG_SCHEMA_{after['tables']}_TABLES_EXPECTED_78")
        problems = structure_ok(conn)
        require(not problems, '_'.join(problems))
        report.update(result='PASS', status='C1_APPLIED' if action == 'apply' else 'C1_VERIFIED', source_rows_changed=False,
                      foreign_keys=len(FKS), checks=len(CHECKS))
        return 0
    except Blocked as error:
        report.update(error_code=str(error))
        return 1
    except Exception as error:
        report.update(error_code='C1_FAILED', error_type=type(error).__name__, sql_errno=getattr(error, 'args', [None])[0] if isinstance(error, pymysql.MySQLError) else None)
        return 1
    finally:
        if conn:
            if locked:
                try:
                    query(conn, 'SELECT RELEASE_LOCK(%s)', (LOCK_NAME,))
                except Exception:
                    pass
            conn.close()
        print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    sys.exit(main())
