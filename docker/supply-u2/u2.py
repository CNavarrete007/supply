#!/usr/bin/env python3
"""SupplyFlow · U2 (Usuarios y roles: la organización —contratista activo, p. ej. GRUPO GEREZ— como opción propia de «Empresa /
contratista») — aplica la migración UNA sola vez y la verifica (10 dic 2026, autorizada por el usuario).

Uso (perfil Compose u2-tools, overlay compose.supply-u2.yml):
  inspect  Solo lectura: versión de MariaDB, tablas, llaves, CHECK y si U2 ya está aplicada (people.contractor_is_organization).
  apply    Exige U1 aplicada (78 tablas, people.contractor_company_id con su llave) y people sin la columna nueva; ejecuta
           migrations/manual/U2_people_contractor_organization.sql (verifica su SHA-256 antes) y comprueba que no cambien las
           filas de people (huella de sus 12 columnas previas), las tablas, las llaves, los índices ni los permisos, que solo se
           sume UNA regla CHECK y que todas las personas queden en 0 («uso general»). Si ya está aplicada responde
           ALREADY_APPLIED sin tocar nada.
  verify   Solo lectura: exige la columna BOOLEAN NOT NULL DEFAULT 0 después de contractor_company_id y la regla
           ck_people_contractor_assignment (0/1 y nunca organización y empresa a la vez).
Garantías: solo agrega una columna (0 en todas las personas) y una regla; no agrega ni borra filas, no crea ni cambia cuentas o
permisos, no imprime contraseñas ni datos. El DDL no es transaccional: por eso se exige un respaldo previo (ver
docs/usuarios/EMPRESA_CONTRATISTA.md).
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
SQL_FILE = Path('/migrations/U2_people_contractor_organization.sql')
# SHA-256 del DDL revisado con saltos de línea LF (Git en Windows puede entregarlo con CRLF: se normaliza antes de comparar).
SQL_SHA256 = 'c7ab2a684cbf63e7a53ff8eef5f5c8fdb132b700b370e007b54f327e925821bb'
LOCK_NAME = 'supplyflow_u2_migration_v1'
TABLES_REQUIRED = 78  # U2 depende de U1 (y esta de C1).
COLUMN = 'contractor_is_organization'
POSITION = 13  # después de contractor_company_id (12, U1)
SHAPES = (('tinyint(1)', 'NO', '0'), ('tinyint(1)', 'NO', 0))
CHECK = 'ck_people_contractor_assignment'
# Cláusula normalizada (minúsculas, sin acentos graves ni espacios) tal como MariaDB 11.8.9 la guarda.
CHECK_CLAUSE = 'contractor_is_organizationin(0,1)and(contractor_is_organization=0orcontractor_company_idisnull)'
U1_FK = 'fk_people_contractor_company'
PEOPLE_COLUMNS = ('id', 'organization_id', 'public_id', 'display_name', 'position_title', 'email', 'phone', 'active', 'created_at',
                  'updated_at', 'photo_file_id', 'contractor_company_id')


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


def clause(text) -> str:
    return ''.join(str(text or '').replace('`', '').lower().split())


def u1_applied(conn) -> bool:
    col = query(conn, "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=%s AND TABLE_NAME='people' "
                      "AND COLUMN_NAME='contractor_company_id'", (DB,))[0]['n']
    fk = query(conn, "SELECT COUNT(*) AS n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=%s "
                     "AND TABLE_NAME='people' AND CONSTRAINT_NAME=%s AND REFERENCED_TABLE_NAME='contractor_companies'", (DB, U1_FK))[0]['n']
    return int(col) == 1 and int(fk) == 1


def state(conn) -> dict:
    cols = query(conn, "SELECT COLUMN_TYPE AS t, IS_NULLABLE AS n, COLUMN_DEFAULT AS d, ORDINAL_POSITION AS p FROM information_schema.COLUMNS "
                       "WHERE TABLE_SCHEMA=%s AND TABLE_NAME='people' AND COLUMN_NAME=%s", (DB, COLUMN))
    ck = query(conn, "SELECT LEVEL AS l, CHECK_CLAUSE AS c FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=%s "
                     "AND TABLE_NAME='people' AND CONSTRAINT_NAME=%s", (DB, CHECK))
    if not cols and not ck:
        return {'state': 'U2_PENDING'}
    ok = (len(cols) == 1 and (str(cols[0]['t']).lower(), cols[0]['n'], cols[0]['d']) in SHAPES and int(cols[0]['p']) == POSITION
          and len(ck) == 1 and ck[0]['l'] == 'Table' and clause(ck[0]['c']) == CHECK_CLAUSE)
    return {'state': 'U2_APPLIED' if ok else 'UNEXPECTED'}


def snapshot(conn) -> dict:
    """What U2 must NOT change (people rows, tables, FKs, indexes, grants) and what it adds (one CHECK)."""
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
    report = {'kit': 'SupplyFlow U2 people.contractor_is_organization v1', 'action': action, 'result': 'FAIL', 'time_utc': datetime.now(timezone.utc).isoformat()}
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
        report.update(u2_before=st['state'], before=public(before))
        require(before['tables'] == TABLES_REQUIRED, f"WRONG_SCHEMA_{before['tables']}_TABLES_EXPECTED_78")
        require(u1_applied(conn), 'U1_REQUIRED')
        require(st['state'] != 'UNEXPECTED', 'PEOPLE_CONTRACTOR_ORGANIZATION_UNEXPECTED')
        if action == 'inspect':
            report.update(result='PASS', status=st['state'])
            return 0
        if action == 'verify':
            require(st['state'] == 'U2_APPLIED', 'U2_NOT_APPLIED')
            report.update(result='PASS', status='U2_VERIFIED', column='people.contractor_is_organization BOOLEAN NOT NULL DEFAULT 0',
                          check=CHECK)
            return 0
        locked = query(conn, 'SELECT GET_LOCK(%s,10) AS got', (LOCK_NAME,))[0]['got'] == 1
        require(locked, 'MIGRATION_LOCKED')
        if st['state'] == 'U2_APPLIED':
            report.update(result='PASS', status='ALREADY_APPLIED', source_rows_changed=False)
            return 0
        ddl = normalized(SQL_FILE.read_bytes())
        require(hashlib.sha256(ddl).hexdigest() == SQL_SHA256, 'MIGRATION_FILE_CHANGED')
        statements = [s.strip() for s in '\n'.join(l for l in ddl.decode('utf8').splitlines() if not l.lstrip().startswith('--')).split(';') if s.strip()]
        require(len(statements) == 1 and ' '.join(statements[0].split()).upper().startswith(
            'ALTER TABLE PEOPLE ADD COLUMN CONTRACTOR_IS_ORGANIZATION BOOLEAN NOT NULL DEFAULT FALSE'), 'MIGRATION_FILE_UNEXPECTED')
        query(conn, statements[0])
        st_after = state(conn)
        after = snapshot(conn)
        report.update(u2_after=st_after['state'], after=public(after))
        require(st_after['state'] == 'U2_APPLIED', 'U2_COLUMN_NOT_AS_EXPECTED')
        for key in ('people', 'people_sha256', 'tables', 'foreign_keys', 'people_indexes', 'grants'):
            require(before[key] == after[key], f'CHANGED_{key.upper()}')
        require(after['checks'] == before['checks'] + 1, 'CHECKS_NOT_PLUS_ONE')
        require(int(query(conn, f'SELECT COUNT(*) AS n FROM people WHERE {COLUMN} <> 0')[0]['n']) == 0, 'PEOPLE_NOT_ALL_GENERAL_USE')
        report.update(result='PASS', status='U2_APPLIED', source_rows_changed=False,
                      column='people.contractor_is_organization BOOLEAN NOT NULL DEFAULT 0', check=CHECK)
        return 0
    except Blocked as error:
        report.update(error_code=str(error))
        return 1
    except Exception as error:
        report.update(error_code='U2_FAILED', error_type=type(error).__name__, sql_errno=getattr(error, 'args', [None])[0] if isinstance(error, pymysql.MySQLError) else None)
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
