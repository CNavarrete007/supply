#!/usr/bin/env python3
"""INT03 · Contrato de cuentas 77/52 (sin base de datos). Uso: python3 -I tests/int03_accounts_contract_check.py"""
import ast
import importlib.util
import re
from pathlib import Path

r = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('acc', r / 'docker/supply-int03/accounts.py')
acc = importlib.util.module_from_spec(spec); spec.loader.exec_module(acc)
c = acc.contract(r / 'docker')
# Contrato INT03 = 01_schema + migraciones R3 (77 tablas). C1 (contractor_companies, 3 dic 2026) es una migración opcional posterior:
# se valida aparte (78 tablas con ella) y no forma parte del contrato 77/52 de las cuentas.
manual = sorted((r / 'migrations/manual').glob('*.sql'))
ddl = (r / 'docker/supply-db/sql/01_schema.sql').read_text() + ''.join(p.read_text() for p in manual if not p.name.startswith('C1_'))
schema_tables = set(re.findall(r'CREATE TABLE `?([a-z_0-9]+)`?', ddl))
c1_tables = set(re.findall(r'CREATE TABLE `?([a-z_0-9]+)`?', ''.join(p.read_text() for p in manual if p.name.startswith('C1_'))))
compose = (r / 'compose.supply-recovery.yml').read_text()
checks = {
    'recovery 52': len(c['supplyflow_recovery_local']['tables']) == 52,
    'reqwrite 27': len(c['supplyflow_reqwrite_local']['tables']) == 27,
    'auth 10+2': len(c['supplyflow_auth_local']['tables']) == 10 and len(c['supplyflow_auth_local']['columns']) == 2,
    'api schema SELECT': c['supplyflow_api_local']['schema'] == {'SELECT'} and not c['supplyflow_api_local']['tables'],
    'schema 77 tables': len(schema_tables) == 77,
    'C1 adds only contractor_companies (78 with it)': c1_tables == {'contractor_companies'} and not (c1_tables & schema_tables),
    'accounts/restore/dump_inspect accept C1 (78/260/57)': all(x in (r / 'docker/supply-int03' / f).read_text() for f, x in (('accounts.py', "C1_TABLE, C1_FKS, C1_CHECKS = 'contractor_companies', 4, 2"),
        ('restore.sh', 'TABLES_EXPECTED=78; FKS_EXPECTED=260; CHECKS_EXPECTED=57'), ('dump_inspect.py', "'contractor_companies' in tables"))),
    'all granted tables exist': all(t in schema_tables for s in c.values() for t, _ in s['tables']),
    'only SELECT/INSERT/UPDATE/DELETE': all(p in {'SELECT', 'INSERT', 'UPDATE', 'DELETE'} for s in c.values() for _, p in s['tables']),
    'no REVOKE/DROP in tool SQL': not any(re.search(r'REVOKE|DROP USER|DROP DATABASE|DROP TABLE|DELETE FROM|UPDATE `|TRUNCATE', n.value)
        for n in ast.walk(ast.parse((r / 'docker/supply-int03/accounts.py').read_text())) if isinstance(n, ast.Constant) and isinstance(n.value, str) and not n.value.startswith('SupplyFlow INT03 ·')),
    'restore drops only its own empty reference': (lambda t: re.findall(r'DROP \w+[^\n]*', t) == ['DROP DATABASE \\`$REF\\`"'] and 'REF=supplyflow_int03_reference' in t and not re.search(r'rm -|TRUNCATE|DELETE FROM', t))((r / 'docker/supply-int03/restore.sh').read_text()),
    'accounts/restore/dump_inspect accept U1 (78/261/57, requires C1)': all(x in (r / 'docker/supply-int03' / f).read_text() for f, x in (('accounts.py', 'U1_FKS = 1'),
        ('accounts.py', 'U1_WITHOUT_C1'), ('restore.sh', 'U1_people_contractor_company'), ('restore.sh', 'FKS_EXPECTED=$((FKS_EXPECTED + 1))'),
        ('dump_inspect.py', 'fk_people_contractor_company'))),
    'accounts/restore/dump_inspect accept U2 (78/261/58, requires U1)': all(x in (r / 'docker/supply-int03' / f).read_text() for f, x in (('accounts.py', 'U2_CHECKS = 1'),
        ('accounts.py', 'U2_WITHOUT_U1'), ('restore.sh', 'U2_people_contractor_organization'), ('restore.sh', 'CHECKS_EXPECTED=$((CHECKS_EXPECTED + 1))'),
        ('dump_inspect.py', 'U2_WITHOUT_U1'), ('dump_inspect.py', 'contractor_is_organization'))),
    'restore requires 55 CHECK and 256 FK': all(x in (r / 'docker/supply-int03/restore.sh').read_text() for x in ('CHECKS_EXPECTED=55', 'FKS_EXPECTED=256', 'TABLES_EXPECTED=77')),
    'tools isolated (network none)': compose.count('network_mode: none') >= 4,
    'tools behind profile': compose.count('profiles: ["int03-tools"]') == 3,
}
for name, ok in checks.items():
    print(('PASS' if ok else 'FAIL'), name)
print(f"INT03 contract: {sum(checks.values())}/{len(checks)} PASS")
raise SystemExit(0 if all(checks.values()) else 1)
