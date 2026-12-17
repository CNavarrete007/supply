<?php

declare(strict_types=1);
// Campana en tiempo real (17 dic 2026): reglas de las peticiones que generan una notificación propia. Sin base de datos.
// php tests/action_notice_rules_test.php
require_once __DIR__ . '/../backend/app/Libraries/ActionNoticeRules.php';

use App\Libraries\ActionNoticeRules;

$pass = 0;
$fail = 0;
$check = static function (string $name, bool $ok, string $detail = '') use (&$pass, &$fail): void {
    $ok ? $pass++ : $fail++;
    printf("%s  %s%s\n", $ok ? 'PASS' : 'FAIL', $name, $ok || $detail === '' ? '' : '  → ' . $detail);
};
$U = '3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90';
$U2 = '11111111-2222-4333-8444-555555555555';

// 1) Cada ruta de escritura de las cuatro áreas autorizadas tiene regla, y cada regla corresponde a una ruta real.
$routes = file_get_contents(__DIR__ . '/../backend/app/Config/Routes.php');
preg_match_all("#\\\$routes->(post|put|patch|delete)\\('(api/v1/[^']+)'#", $routes, $m, PREG_SET_ORDER);
$areaRoute = '#^api/v1/(recovery/(requisitions|changes)|requisitions/drafts|quotes/customer-quotes|purchase-orders|reception/(receipts|deliveries)|invoices)#';
$covered = [];
$missing = [];
foreach ($m as [, $method, $path]) {
    if (! preg_match($areaRoute, $path)) {
        continue;
    }
    $sample = str_replace(['(:segment)', '(buyer|preparer|authorizer)'], [$U, 'buyer'], $path);
    $sample = preg_replace('#/' . preg_quote($U, '#') . '/(commercial-executions)/' . preg_quote($U, '#') . '/#', '/' . $U . '/$1/' . $U2 . '/', $sample);
    $rule = ActionNoticeRules::match($method, '/' . $sample);
    if ($rule === null) {
        $missing[] = strtoupper($method) . ' ' . $path;
    } else {
        $covered[$rule['code']] = true;
    }
}
$check('toda escritura de las 4 áreas genera notificación propia', $missing === [], implode(', ', $missing));
$unused = array_values(array_filter(array_map(static fn ($r) => $r['code'], ActionNoticeRules::all()), static fn ($c) => ! isset($covered[$c])));
$check('ninguna regla sin ruta real (' . count(ActionNoticeRules::all()) . ' peticiones)', $unused === [], implode(', ', $unused));

// 2) Lo que NO es una petición de esas áreas no genera notificación.
$none = [
    ['GET', "api/v1/recovery/requisitions/$U"], ['GET', 'api/v1/invoices'], ['POST', 'api/v1/notifications'], ['POST', 'api/v1/notifications/read'],
    ['POST', 'api/v1/auth/login'], ['POST', 'api/v1/catalogs/clients'], ['POST', "api/v1/users/$U"], ['POST', 'api/v1/settings/identity'],
    ['POST', 'api/v1/quotes/rfqs'], ['POST', 'api/v1/quotes/supplier-quotes'], ['POST', "api/v1/purchase-orders/$U/signatures/approver"],
    ['POST', "api/v1/purchase-orders/not-a-uuid/modification-requests"], ['POST', "api/v1/recovery/requisitions/$U/regularization/document"],
    ['DELETE', "api/v1/recovery/requisitions/$U"], ['POST', "api/v1/invoices/$U/cancel"],
];
$wrong = [];
foreach ($none as [$method, $path]) {
    if (ActionNoticeRules::match($method, $path) !== null) {
        $wrong[] = "$method $path";
    }
}
$check('consultas, avisos, catálogos, usuarios, RFQ y rutas inválidas no notifican', $wrong === [], implode(', ', $wrong));

// 3) Ids de la ruta en minúsculas; rol de la firma aparte.
$r = ActionNoticeRules::match('post', '/api/v1/purchase-orders/' . strtoupper($U) . '/signatures/preparer');
$check('firma: área OC, id en minúsculas y rol', $r !== null && $r['area'] === 'purchase_order' && $r['ids'] === [$U] && $r['role'] === 'preparer');
$r = ActionNoticeRules::match('POST', "api/v1/recovery/changes/$U/commercial-executions/$U2/review");
$check('revisión de constancia: dos ids en orden', $r !== null && $r['ids'] === [$U, $U2] && $r['prefer'] === 'url');
$r = ActionNoticeRules::match('POST', 'api/v1/reception/receipts');
$check('recepción: documento de la respuesta', $r !== null && $r['prefer'] === 'body' && $r['ids'] === []);

// 4) Textos.
$t = static fn (string $method, string $path, ?string $folio, array $req = [], array $res = []) => ActionNoticeRules::text(ActionNoticeRules::match($method, $path), $folio, $req, $res);
$a = $t('POST', 'api/v1/recovery/requisitions', 'REQ-2026-0012', [], ['line_count' => 3]);
$check('requisición registrada con folio y partidas', $a['title'] === 'Requisición REQ-2026-0012 registrada' && str_contains($a['message'], 'con 3 partidas'), json_encode($a, JSON_UNESCAPED_UNICODE));
$a = $t('POST', "api/v1/recovery/changes/$U/decision", 'CR-1', ['decision' => 'approve'], ['status' => 'applied']);
$check('decisión R3B aprobada y aplicada', $a['title'] === 'Solicitud de cambio CR-1 aprobada y aplicada', $a['title']);
$a = $t('POST', "api/v1/recovery/changes/$U/decision", 'CR-1', ['decision' => 'reject'], ['status' => 'rejected']);
$check('decisión R3B rechazada', str_ends_with($a['title'], 'rechazada'), $a['title']);
$a = $t('POST', "api/v1/quotes/customer-quotes/$U/decision", 'COT-7', ['decision' => 'change_requested'], []);
$check('decisión del cliente: cambios solicitados', str_contains($a['title'], 'el cliente solicitó cambios'), $a['title']);
$a = $t('POST', "api/v1/quotes/customer-quotes/$U/send", 'COT-7');
$check('envío: aclara que SupplyFlow no envía correos', str_contains($a['message'], 'no envía correos'));
$a = $t('POST', "api/v1/purchase-orders/$U/signatures/authorizer", 'OC-2026-0032');
$check('firma «Autorizó»: es evidencia, la OC no cambia', $a['title'] === 'Firma «Autorizó» registrada · OC OC-2026-0032' && str_contains($a['message'], 'no cambian'), $a['title']);
$a = $t('POST', "api/v1/purchase-orders/$U/modification-requests", 'MOD-2026-0004', [], ['purchase_order_folio' => 'OC-2026-0031', 'approver' => ['name' => 'Persona QA']]);
$check('solicitud de modificación: folio, OC y autorizador', $a['title'] === 'Solicitud de modificación MOD-2026-0004 registrada · OC-2026-0031' && str_contains($a['message'], 'de Persona QA'), json_encode($a, JSON_UNESCAPED_UNICODE));
$a = $t('POST', 'api/v1/reception/receipts', 'REC-0009', [], ['purchase_order_folio' => 'OC-1', 'received_percent' => '62.50']);
$check('recepción: OC y porcentaje', str_contains($a['message'], 'de la OC OC-1 (62.5 % recibido)'), $a['message']);
$a = $t('POST', 'api/v1/invoices', null, [], ['folio' => 'FAC-0001', 'invoice_number' => 'A 123']);
$check('factura: usa el folio de la respuesta si no hay documento ligado', $a['title'] === 'Factura FAC-0001 registrada' && str_contains($a['message'], '(número A 123)'), json_encode($a, JSON_UNESCAPED_UNICODE));
$a = $t('DELETE', "api/v1/invoices/$U", 'FAC-0001');
$check('factura eliminada: lógica', str_contains($a['message'], 'eliminación lógica'));
$a = $t('POST', 'api/v1/recovery/requisitions', "REQ\n<b>1</b>\x07", [], []);
$check('sin caracteres de control', ! preg_match('/[\x00-\x1F]/', $a['title'] . $a['message']), json_encode($a));
$a = $t('POST', 'api/v1/recovery/requisitions', str_repeat('X', 400), [], []);
$check('folio largo se recorta (título ≤ 255)', mb_strlen($a['title']) <= 255, (string) mb_strlen($a['title']));
$all = [];
foreach (ActionNoticeRules::all() as $rule) {
    $path = str_replace(['{u}', '{role}'], [$U, 'buyer'], $rule['path']);
    $x = ActionNoticeRules::text(ActionNoticeRules::match($rule['method'], $path), 'F-1', [], []);
    if ($x['title'] === '' || $x['message'] === '' || ! str_contains($x['title'] . $x['message'], 'F-1') || $x['title'] === 'Petición registrada') {
        $all[] = $rule['code'];
    }
}
$check('cada petición tiene título y mensaje propios con el folio', $all === [], implode(', ', $all));
$check('áreas autorizadas', array_keys(ActionNoticeRules::AREAS) === ['requisition', 'customer_quote', 'purchase_order', 'reception', 'invoice']);

printf("\nReglas de la campana en tiempo real: %d/%d PASS\n", $pass, $pass + $fail);
exit($fail === 0 ? 0 : 1);
