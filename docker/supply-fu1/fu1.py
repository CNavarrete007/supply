#!/usr/bin/env python3
"""SupplyFlow · FU1 (Factura: «UUID / Folio fiscal» sin límite) — aplica la migración UNA sola vez y la verifica (9 dic 2026).

Uso (perfil Compose fu1-tools, overlay compose.supply-fu1.yml):
  inspect  Solo lectura: versión de MariaDB, número de tablas y si FU1 ya está aplicada (tipo de invoices.fiscal_uuid).
  apply    Exige 77 o 78 tablas y la columna en su forma original (VARCHAR(64) ASCII); ejecuta
           migrations/manual/FU1_invoice_fiscal_uuid_text.sql (verifica su SHA-256 antes) y comprueba que no cambien las filas,
           los valores de fiscal_uuid (huella byte a byte), las tablas, llaves, CHECK, índices de invoices ni los permisos de
           columna sobre fiscal_uuid. Si ya está aplicada responde ALREADY_APPLIED sin tocar nada.
  verify   Solo lectura: exige la columna MEDIUMTEXT utf8mb4 (utf8mb4_nopad_bin, NULL) en la misma posición.
Garantías: solo cambia el tipo de una columna; no agrega ni borra filas, no crea ni cambia cuentas o permisos, no imprime
contraseñas. El DDL no es transaccional: por eso se exige un respaldo previo (ver docs/facturas/GUARDADO_FACTURAS.md).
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
SQL_FILE = Path('/migrations/FU1_invoice_fiscal_uuid_text.sql')
# SHA-256 del DDL revisado con saltos de línea LF (Git en Windows puede entregarlo con CRLF: se normaliza antes de comparar).
SQL_SHA256 = 'd58a10790917528fe3158414706dfacaa397054fbdf89b7f78e51cd1a1e4f596'
LOCK_NAME = 'supplyflow_fu1_migration_v1'
TABLES_OK = (77, 78)  # 77/52 de INT03, o 78 con la migración opcional C1.
POSITION = 11
BEFORE = ('varchar(64)', 'ascii', 'ascii_bin', 'YES')
AFTER = ('mediumtext', 'utf8mb4', 'utf8mb4_nopad_bin', 'YES')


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


def column(conn) -> dict:
    rows = query(conn, "SELECT COLUMN_TYPE AS t, CHARACTER_SET_NAME AS cs, COLLATION_NAME AS co, IS_NULLABLE AS n, ORDINAL_POSITION AS p "
                       "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=%s AND TABLE_NAME='invoices' AND COLUMN_NAME='fiscal_uuid'", (DB,))
    require(len(rows) == 1, 'INVOICES_FISCAL_UUID_MISSING')
    r = rows[0]
    shape = (str(r['t']).lower(), r['cs'], r['co'], r['n'])
    return {'shape': shape, 'position': int(r['p']), 'state': 'FU1_APPLIED' if shape == AFTER else 'FU1_PENDING' if shape == BEFORE else 'UNEXPECTED'}


def snapshot(conn) -> dict:
    """Everything FU1 must NOT change: rows, the exact bytes of every fiscal_uuid, schema counts, invoices indexes, column grants."""
    query(conn, 'SET SESSION group_concat_max_len = 268435456')
    data = query(conn, "SELECT COUNT(*) AS n, COUNT(fiscal_uuid) AS u, COALESCE(SUM(LENGTH(fiscal_uuid)),0) AS b, "
                       "SHA2(GROUP_CONCAT(id, ':', COALESCE(HEX(fiscal_uuid), 'NULL') ORDER BY id SEPARATOR '|'), 256) AS h FROM invoices")[0]
    one = lambda sql: int(query(conn, sql, (DB,))[0]['n'])
    return {
        'invoices': int(data['n']), 'with_uuid': int(data['u']), 'uuid_bytes': int(data['b']), 'uuid_sha256': data['h'],
        'tables': one("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=%s AND TABLE_TYPE='BASE TABLE'"),
        'foreign_keys': one('SELECT COUNT(*) AS n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=%s'),
        'checks': one("SELECT COUNT(*) AS n FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=%s AND LEVEL='Table'"),
        'invoices_indexes': [tuple(r.values()) for r in query(conn, "SELECT INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE FROM information_schema.STATISTICS "
                                                               "WHERE TABLE_SCHEMA=%s AND TABLE_NAME='invoices' ORDER BY INDEX_NAME, SEQ_IN_INDEX", (DB,))],
        'fiscal_uuid_column_grants': sorted(f"{r['g']} {r['p']}" for r in query(conn,
            "SELECT GRANTEE AS g, PRIVILEGE_TYPE AS p FROM information_schema.COLUMN_PRIVILEGES WHERE TABLE_SCHEMA=%s AND TABLE_NAME='invoices' AND COLUMN_NAME='fiscal_uuid'", (DB,))),
    }


def public(s: dict) -> dict:
    """What the report prints (no grantee names, no data)."""
    return {'invoices': s['invoices'], 'with_uuid': s['with_uuid'], 'tables': s['tables'], 'foreign_keys': s['foreign_keys'],
            'checks': s['checks'], 'invoices_indexes': len(s['invoices_indexes']), 'fiscal_uuid_column_grants': len(s['fiscal_uuid_column_grants'])}


def main() -> int:
    action = sys.argv[1] if len(sys.argv) > 1 else ''
    report = {'kit': 'SupplyFlow FU1 invoices.fiscal_uuid MEDIUMTEXT v1', 'action': action, 'result': 'FAIL', 'time_utc': datetime.now(timezone.utc).isoformat()}
    conn = None
    locked = False
    try:
        require(action in ('inspect', 'apply', 'verify'), 'ACTION_UNKNOWN')
        root = (SECRETS / 'mariadb-root.txt').read_text(encoding='utf8').strip()
        conn = pymysql.connect(unix_socket='/run/mysqld/mysqld.sock', user='root', password=root, database=DB,
                               charset='utf8mb4', cursorclass=pymysql.cursors.DictCursor, autocommit=True)
        version = query(conn, 'SELECT VERSION() AS v')[0]['v']
        require(version.startswith('11.8.9-MariaDB'), 'WRONG_DB_VERSION')
        col = column(conn)
        before = snapshot(conn)
        report.update(column_before=col['state'], **{'before': public(before)})
        require(before['tables'] in TABLES_OK, f"WRONG_SCHEMA_{before['tables']}_TABLES")
        require(col['state'] != 'UNEXPECTED', 'FISCAL_UUID_COLUMN_UNEXPECTED')
        require(col['position'] == POSITION, 'FISCAL_UUID_POSITION_UNEXPECTED')
        if action == 'inspect':
            report.update(result='PASS', status=col['state'])
            return 0
        if action == 'verify':
            require(col['state'] == 'FU1_APPLIED', 'FU1_NOT_APPLIED')
            report.update(result='PASS', status='FU1_VERIFIED', column='MEDIUMTEXT utf8mb4 (utf8mb4_nopad_bin) NULL')
            return 0
        locked = query(conn, 'SELECT GET_LOCK(%s,10) AS got', (LOCK_NAME,))[0]['got'] == 1
        require(locked, 'MIGRATION_LOCKED')
        if col['state'] == 'FU1_APPLIED':
            report.update(result='PASS', status='ALREADY_APPLIED', source_rows_changed=False)
            return 0
        ddl = normalized(SQL_FILE.read_bytes())
        require(hashlib.sha256(ddl).hexdigest() == SQL_SHA256, 'MIGRATION_FILE_CHANGED')
        statements = [s.strip() for s in '\n'.join(l for l in ddl.decode('utf8').splitlines() if not l.lstrip().startswith('--')).split(';') if s.strip()]
        require(len(statements) == 1 and statements[0].upper().startswith('ALTER TABLE INVOICES MODIFY COLUMN FISCAL_UUID MEDIUMTEXT'), 'MIGRATION_FILE_UNEXPECTED')
        query(conn, statements[0])
        col_after = column(conn)
        after = snapshot(conn)
        report.update(column_after=col_after['state'], after=public(after))
        require(col_after['state'] == 'FU1_APPLIED' and col_after['position'] == POSITION, 'FU1_COLUMN_NOT_AS_EXPECTED')
        for key in before:
            require(before[key] == after[key], f'CHANGED_{key.upper()}')
        report.update(result='PASS', status='FU1_APPLIED', source_rows_changed=False, column='MEDIUMTEXT utf8mb4 (utf8mb4_nopad_bin) NULL')
        return 0
    except Blocked as error:
        report.update(error_code=str(error))
        return 1
    except Exception as error:
        report.update(error_code='FU1_FAILED', error_type=type(error).__name__, sql_errno=getattr(error, 'args', [None])[0] if isinstance(error, pymysql.MySQLError) else None)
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
