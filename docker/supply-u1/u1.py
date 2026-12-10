#!/usr/bin/env python3
"""SupplyFlow · U1 (Usuarios y roles: empresa contratista de cada persona) — aplica la migración UNA sola vez y la verifica
(10 dic 2026, autorizada por el usuario).

Uso (perfil Compose u1-tools, overlay compose.supply-u1.yml):
  inspect  Solo lectura: versión de MariaDB, tablas, llaves, CHECK y si U1 ya está aplicada (people.contractor_company_id).
  apply    Exige C1 aplicada (78 tablas, tabla contractor_companies) y people sin la columna; ejecuta
           migrations/manual/U1_people_contractor_company.sql (verifica su SHA-256 antes) y comprueba que no cambien las filas de
           people (huella de todas sus columnas), las tablas, los CHECK ni los permisos, y que solo se sume UNA llave foránea y su
           índice. Si ya está aplicada responde ALREADY_APPLIED sin tocar nada.
  verify   Solo lectura: exige la columna BIGINT UNSIGNED NULL después de photo_file_id, su índice y la llave
           fk_people_contractor_company → contractor_companies (id, organization_id).
Garantías: solo agrega una columna opcional (todas las personas quedan en NULL = «uso general»), un índice y una llave; no agrega
ni borra filas, no crea ni cambia cuentas o permisos, no imprime contraseñas ni datos. El DDL no es transaccional: por eso se
exige un respaldo previo (ver docs/usuarios/EMPRESA_CONTRATISTA.md).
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
SQL_FILE = Path('/migrations/U1_people_contractor_company.sql')
# SHA-256 del DDL revisado con saltos de línea LF (Git en Windows puede entregarlo con CRLF: se normaliza antes de comparar).
SQL_SHA256 = '8495fc000e300cc60c81344d6406f6f5c9590466a0bf0cc4b537daad23d81f70'
LOCK_NAME = 'supplyflow_u1_migration_v1'
TABLES_REQUIRED = 78  # U1 depende de C1 (contractor_companies).
COLUMN = 'contractor_company_id'
POSITION = 12  # después de photo_file_id (11)
SHAPE = ('bigint(20) unsigned', 'YES', None)
FK = 'fk_people_contractor_company'
PEOPLE_COLUMNS = ('id', 'organization_id', 'public_id', 'display_name', 'position_title', 'email', 'phone', 'active', 'created_at',
                  'updated_at', 'photo_file_id')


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
    cols = query(conn, "SELECT COLUMN_TYPE AS t, IS_NULLABLE AS n, COLUMN_DEFAULT AS d, ORDINAL_POSITION AS p FROM information_schema.COLUMNS "
                       "WHERE TABLE_SCHEMA=%s AND TABLE_NAME='people' AND COLUMN_NAME=%s", (DB, COLUMN))
    fk = query(conn, "SELECT k.COLUMN_NAME AS c, k.REFERENCED_TABLE_NAME AS rt, k.REFERENCED_COLUMN_NAME AS rc, r.UPDATE_RULE AS u, r.DELETE_RULE AS d "
                     "FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r "
                     "ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME "
                     "WHERE k.TABLE_SCHEMA=%s AND k.TABLE_NAME='people' AND k.CONSTRAINT_NAME=%s ORDER BY k.ORDINAL_POSITION", (DB, FK))
    idx = query(conn, "SELECT COLUMN_NAME AS c FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=%s AND TABLE_NAME='people' AND INDEX_NAME=%s "
                      "ORDER BY SEQ_IN_INDEX", (DB, FK))
    if not cols and not fk and not idx:
        return {'state': 'U1_PENDING'}
    ok = (len(cols) == 1 and (str(cols[0]['t']).lower(), cols[0]['n'], cols[0]['d']) in (SHAPE, ('bigint(20) unsigned', 'YES', 'NULL'))
          and int(cols[0]['p']) == POSITION
          and [(r['c'], r['rt'], r['rc'], r['u'], r['d']) for r in fk] == [
              (COLUMN, 'contractor_companies', 'id', 'RESTRICT', 'RESTRICT'),
              ('organization_id', 'contractor_companies', 'organization_id', 'RESTRICT', 'RESTRICT')]
          and [r['c'] for r in idx] == [COLUMN, 'organization_id'])
    return {'state': 'U1_APPLIED' if ok else 'UNEXPECTED'}


def snapshot(conn) -> dict:
    """What U1 must NOT change (people rows, tables, CHECK, grants) and what it adds (FKs, people indexes)."""
    query(conn, 'SET SESSION group_concat_max_len = 268435456')
    cols = ', '.join(f"COALESCE(HEX(`{c}`), 'NULL')" for c in PEOPLE_COLUMNS)
    data = query(conn, f"SELECT COUNT(*) AS n, SHA2(GROUP_CONCAT(CONCAT_WS(':', {cols}) ORDER BY id SEPARATOR '|'), 256) AS h FROM people")[0]
    one = lambda sql: int(query(conn, sql, (DB,))[0]['n'])
    return {
        'people': int(data['n']), 'people_sha256': data['h'],
        'tables': one("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=%s AND TABLE_TYPE='BASE TABLE'"),
        'checks': one("SELECT COUNT(*) AS n FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=%s AND LEVEL='Table'"),
        'foreign_keys': one('SELECT COUNT(*) AS n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=%s'),
        'people_indexes': one("SELECT COUNT(DISTINCT INDEX_NAME) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=%s AND TABLE_NAME='people'"),
        'grants': sorted(f"{r['g']} {r['t']} {r['c']} {r['p']}" for r in query(conn,
            "SELECT GRANTEE AS g, TABLE_NAME AS t, '' AS c, PRIVILEGE_TYPE AS p FROM information_schema.TABLE_PRIVILEGES WHERE TABLE_SCHEMA=%s "
            "UNION ALL SELECT GRANTEE, TABLE_NAME, COLUMN_NAME, PRIVILEGE_TYPE FROM information_schema.COLUMN_PRIVILEGES WHERE TABLE_SCHEMA=%s", (DB, DB))),
    }


def public(s: dict) -> dict:
    """What the report prints (no grantee names, no data)."""
    return {'people': s['people'], 'tables': s['tables'], 'foreign_keys': s['foreign_keys'], 'checks': s['checks'],
            'people_indexes': s['people_indexes'], 'grants': len(s['grants'])}


def main() -> int:
    action = sys.argv[1] if len(sys.argv) > 1 else ''
    report = {'kit': 'SupplyFlow U1 people.contractor_company_id v1', 'action': action, 'result': 'FAIL', 'time_utc': datetime.now(timezone.utc).isoformat()}
    conn = None
    locked = False
    try:
        require(action in ('inspect', 'apply', 'verify'), 'ACTION_UNKNOWN')
        root = (SECRETS / 'mariadb-root.txt').read_text(encoding='utf8').strip()
        conn = pymysql.connect(unix_socket='/run/mysqld/mysqld.sock', user='root', password=root, database=DB,
                               charset='utf8mb4', cursorclass=pymysql.cursors.DictCursor, autocommit=True)
        version = query(conn, 'SELECT VERSION() AS v')[0]['v']
        require(version.startswith('11.8.9-MariaDB'), 'WRONG_DB_VERSION')
        st = state(conn)
        before = snapshot(conn)
        report.update(u1_before=st['state'], before=public(before))
        c1 = int(query(conn, "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=%s AND TABLE_NAME='contractor_companies'", (DB,))[0]['n'])
        require(c1 == 1, 'C1_REQUIRED')
        require(before['tables'] == TABLES_REQUIRED, f"WRONG_SCHEMA_{before['tables']}_TABLES_EXPECTED_78")
        require(st['state'] != 'UNEXPECTED', 'PEOPLE_CONTRACTOR_COMPANY_UNEXPECTED')
        if action == 'inspect':
            report.update(result='PASS', status=st['state'])
            return 0
        if action == 'verify':
            require(st['state'] == 'U1_APPLIED', 'U1_NOT_APPLIED')
            report.update(result='PASS', status='U1_VERIFIED', column='people.contractor_company_id BIGINT UNSIGNED NULL → contractor_companies')
            return 0
        locked = query(conn, 'SELECT GET_LOCK(%s,10) AS got', (LOCK_NAME,))[0]['got'] == 1
        require(locked, 'MIGRATION_LOCKED')
        if st['state'] == 'U1_APPLIED':
            report.update(result='PASS', status='ALREADY_APPLIED', source_rows_changed=False)
            return 0
        ddl = normalized(SQL_FILE.read_bytes())
        require(hashlib.sha256(ddl).hexdigest() == SQL_SHA256, 'MIGRATION_FILE_CHANGED')
        statements = [s.strip() for s in '\n'.join(l for l in ddl.decode('utf8').splitlines() if not l.lstrip().startswith('--')).split(';') if s.strip()]
        require(len(statements) == 1 and ' '.join(statements[0].split()).upper().startswith('ALTER TABLE PEOPLE ADD COLUMN CONTRACTOR_COMPANY_ID BIGINT UNSIGNED NULL'),
                'MIGRATION_FILE_UNEXPECTED')
        query(conn, statements[0])
        st_after = state(conn)
        after = snapshot(conn)
        report.update(u1_after=st_after['state'], after=public(after))
        require(st_after['state'] == 'U1_APPLIED', 'U1_COLUMN_NOT_AS_EXPECTED')
        for key in ('people', 'people_sha256', 'tables', 'checks', 'grants'):
            require(before[key] == after[key], f'CHANGED_{key.upper()}')
        require(after['foreign_keys'] == before['foreign_keys'] + 1, 'FOREIGN_KEYS_NOT_PLUS_ONE')
        require(after['people_indexes'] == before['people_indexes'] + 1, 'PEOPLE_INDEXES_NOT_PLUS_ONE')
        require(int(query(conn, f'SELECT COUNT(*) AS n FROM people WHERE {COLUMN} IS NOT NULL')[0]['n']) == 0, 'PEOPLE_NOT_ALL_GENERAL_USE')
        report.update(result='PASS', status='U1_APPLIED', source_rows_changed=False,
                      column='people.contractor_company_id BIGINT UNSIGNED NULL → contractor_companies')
        return 0
    except Blocked as error:
        report.update(error_code=str(error))
        return 1
    except Exception as error:
        report.update(error_code='U1_FAILED', error_type=type(error).__name__, sql_errno=getattr(error, 'args', [None])[0] if isinstance(error, pymysql.MySQLError) else None)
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
