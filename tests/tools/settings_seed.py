#!/usr/bin/env python3
"""Configuración SINTÉTICA para las pruebas del guardado de Configuración (14 dic 2026).

Crea en la base SINTÉTICA, para la organización del administrador de pruebas, los grupos de organization_settings que importó el
sistema original (legacy_branding, legacy_localization, legacy_organization, legacy_purchasing, legacy_quote_policy,
legacy_quote_conditions, legacy_email, legacy_counters) con la forma del original, una clave marcadora «_qa_seed» y claves extra
(p. ej. datos de contacto del contratista) para comprobar que el guardado las conserva; además la versión 1 de la política de
cotización al cliente (approval_policy_versions). Los JSON se escriben con espacios (como un respaldo importado) para comprobar que un
guardado sin cambios no reescribe el grupo.
`clean` quita los grupos marcados y las versiones de la política de esa organización SOLO si la versión 1 es la sintética.
Se NIEGA a tocar nada si encuentra un grupo o una versión de política sin la marca sintética (serían datos reales).

Uso: SF_ROOT_SQL_CMD='<comando que ejecuta SQL de stdin como root en la base sintética>' python3 tests/tools/settings_seed.py seed|clean|status
Salida: una línea JSON {"ok": bool, ...}; código 0 si ok, 2 si está bloqueado, 1 si falla.
"""
import json, os, subprocess, sys

ROOT_SQL = os.environ.get('SF_ROOT_SQL_CMD', '')
ADMIN_EMAIL = os.environ.get('SF_USER', 'qa.admin.a@supplyflow.invalid')
MARK = 'qa-settings-v1'
GROUPS = {
    'legacy_branding': {'systemName': 'SupplyFlow QA', 'systemSlogan': 'Compras sintéticas', 'company': 'Empresa QA S.A.', 'themeColor': '#1e40af'},
    'legacy_localization': {'documentLanguage': 'es', 'clientDocumentLanguage': 'es', 'supplierDocumentLanguage': 'en'},
    'legacy_organization': {'contractorName': 'Empresa QA', 'contractorPhone': '000 000 0000', 'contractorAddress': 'Calle Sintética 1', 'contractorLogo': None},
    'legacy_purchasing': {'currency': 'MXN', 'reqPrefix': 'REQ', 'poPrefix': 'OC', 'alertDays': 3, 'minQuotes': 3, 'tax': 16},
    'legacy_quote_policy': {'customerQuoteApprovalEnabled': True, 'customerQuoteApprovalCurrency': 'MXN', 'customerQuoteItemApprovalLimit': 50000,
                            'customerQuoteTotalApprovalLimit': 250000, 'customerQuoteApprovalTotalBase': 'beforeTaxAfterDiscount',
                            'customerQuoteApprovalUpdatedAt': '2026-01-01T00:00:00Z', 'customerQuoteApprovalUpdatedBy': 'qa@supplyflow.invalid'},
    'legacy_quote_conditions': {'customerQuoteDefaultConditions': [{'active': True, 'es': 'Precios en MXN.', 'en': 'Prices in MXN.'},
                                                                   {'active': False, 'es': 'Entrega LAB planta.', 'en': 'FOB plant delivery.'}]},
    'legacy_email': {'emailInternalEnabled': True, 'emailCcBuyer': True, 'emailCcAdmin': False, 'emailClientEnabled': False, 'emailReqCreated': True,
                     'emailProcessUpdates': True, 'emailQuoteClient': False, 'emailDelivery': True, 'emailInvoice': False, 'emailSenderName': 'SupplyFlow QA',
                     'emailReplyTo': '', 'emailClientLanguage': 'document', 'emailMaxRecipients': 10},
    'legacy_counters': {'REQ': 12, 'OC': 4},
}


def sql(text):
    out = subprocess.run(ROOT_SQL, shell=True, input=text, capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError('SF_ROOT_SQL_CMD falló (código %d)' % out.returncode)
    return [line.split('\t') for line in out.stdout.strip().splitlines()[1:] if line.strip()]


def q(s):
    return "'" + s.replace('\\', '\\\\').replace("'", "''") + "'"


def org():
    rows = sql(f"SELECT organization_id,id FROM users WHERE login_email={q(ADMIN_EMAIL)}")
    if not rows:
        raise RuntimeError('No existe el administrador de pruebas')
    return int(rows[0][0]), int(rows[0][1])


def state(o):
    groups = {g: m == '1' for g, m in sql(f"SELECT settings_group,JSON_VALUE(settings_json,'$._qa_seed')='{MARK}' FROM organization_settings WHERE organization_id={o}")}
    policies = [(int(v), m == '1') for v, m in sql(f"SELECT version_number,COALESCE(JSON_VALUE(rules_json,'$.qa_seed')='{MARK}' OR JSON_VALUE(rules_json,'$.source')='supplyflow_settings_v1',0) "
                                                   f"FROM approval_policy_versions WHERE organization_id={o} ORDER BY version_number")]
    return groups, policies


def main(action):
    if not ROOT_SQL:
        print(json.dumps({'ok': False, 'error': 'Falta SF_ROOT_SQL_CMD'})); return 2
    o, admin = org()
    groups, policies = state(o)
    real = sorted(g for g, m in groups.items() if not m) + [f'policy v{v}' for v, m in policies if not m]
    if action == 'status':
        print(json.dumps({'ok': True, 'groups': groups, 'policies': policies}, ensure_ascii=False)); return 0
    if real:
        print(json.dumps({'ok': False, 'blocked': 'Hay configuración sin la marca sintética; no se toca nada.', 'rows': real}, ensure_ascii=False)); return 2
    if action == 'clean':
        sql(f"DELETE FROM approval_policy_versions WHERE organization_id={o}; DELETE FROM organization_settings WHERE organization_id={o} AND JSON_VALUE(settings_json,'$._qa_seed')='{MARK}'; SELECT 1;")
        print(json.dumps({'ok': True, 'cleaned': True})); return 0
    if action == 'seed':
        stmts = [f"DELETE FROM approval_policy_versions WHERE organization_id={o}", f"DELETE FROM organization_settings WHERE organization_id={o}"]
        for g, data in GROUPS.items():
            text = json.dumps({**data, '_qa_seed': MARK}, ensure_ascii=False)  # separadores con espacio, como un respaldo importado
            stmts.append(f"INSERT INTO organization_settings (organization_id,settings_group,schema_version,settings_json,updated_by,updated_at) VALUES ({o},{q(g)},1,{q(text)},NULL,'2026-01-01 00:00:00')")
        stmts.append(f"INSERT INTO approval_policy_versions (organization_id,applies_to,version_number,enabled,currency_code,unit_price_limit,document_limit,total_basis,comparison_operator,rules_json,effective_from,effective_until,created_by) "
                     f"VALUES ({o},'customer_quote',1,1,'MXN',50000,250000,'beforeTaxAfterDiscount','>','{{\"qa_seed\": \"{MARK}\"}}','2026-01-01 00:00:00',NULL,NULL)")
        sql(';\n'.join(stmts) + ';\nSELECT 1;')
        print(json.dumps({'ok': True, 'seeded': sorted(GROUPS), 'policy_version': 1}, ensure_ascii=False)); return 0
    print(json.dumps({'ok': False, 'error': 'Acción desconocida'})); return 2


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else 'status'))
    except Exception as e:  # noqa: BLE001
        print(json.dumps({'ok': False, 'error': type(e).__name__ + ': ' + str(e)[:200]})); sys.exit(1)
