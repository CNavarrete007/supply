<?php

declare(strict_types=1);
// Campana en tiempo real (17 dic 2026): reglas de las peticiones que generan una notificación propia (todos los formularios). Sin base de datos.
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

// 1) Toda ruta de escritura de Routes.php notifica, salvo las excluidas (sesión, campana y portal del cliente), y cada regla corresponde
//    a una ruta real («al guardar o dar de alta en cada formulario», 17 dic 2026).
$routes = file_get_contents(__DIR__ . '/../backend/app/Config/Routes.php');
preg_match_all("#\\\$routes->(post|put|patch|delete)\\('(api/v1/[^']+)'#", $routes, $m, PREG_SET_ORDER);
$covered = [];
$missing = [];
$excludedSeen = [];
foreach ($m as [, $method, $path]) {
    $key = strtoupper($method) . ' ' . $path;
    if (in_array($key, ActionNoticeRules::EXCLUDED, true)) {
        $excludedSeen[] = $key;
        if (ActionNoticeRules::match($method, $path) !== null) {
            $missing[] = $key . ' (excluida pero notifica)';
        }
        continue;
    }
    $sample = str_replace(['(:segment)', '(buyer|preparer|authorizer)', '(identity|parameters|approvals|conditions|email)'], [$U, 'buyer', 'identity'], $path);
    $sample = preg_replace('#/' . preg_quote($U, '#') . '/(commercial-executions)/' . preg_quote($U, '#') . '/#', '/' . $U . '/$1/' . $U2 . '/', $sample);
    $rule = ActionNoticeRules::match($method, '/' . $sample);
    if ($rule === null) {
        $missing[] = $key;
    } else {
        $covered[$rule['code']] = true;
    }
}
$check('toda escritura de Routes.php (salvo sesión, campana y portal del cliente) genera notificación propia', $missing === [], implode(', ', $missing));
$check('las 6 rutas excluidas existen en Routes.php', count(array_unique($excludedSeen)) === count(ActionNoticeRules::EXCLUDED), implode(', ', $excludedSeen));
$unused = array_values(array_filter(array_map(static fn ($r) => $r['code'], ActionNoticeRules::all()), static fn ($c) => ! isset($covered[$c])));
$links = array_values(array_filter(ActionNoticeRules::all(), static fn ($r) => in_array($r['area'], ['client', 'supplier'], true)
    && ActionNoticeRules::match($r['method'], str_replace('{u}', $U, $r['path']))['prefer'] !== 'none'));
$check('clientes y proveedores no se ligan a su registro (no cuenta como historial al eliminar)', $links === [], json_encode($links));
$check('ninguna regla sin ruta real (' . count(ActionNoticeRules::all()) . ' peticiones)', $unused === [], implode(', ', $unused));

// 2) Lo que no es un formulario que guarda no genera notificación.
$none = [
    ['GET', "api/v1/recovery/requisitions/$U"], ['GET', 'api/v1/invoices'], ['GET', 'api/v1/catalogs/clients'], ['POST', 'api/v1/notifications'],
    ['POST', 'api/v1/notifications/read'], ['POST', 'api/v1/auth/login'], ['POST', 'api/v1/auth/logout'], ['POST', 'api/v1/portal/client/login'],
    ['POST', 'api/v1/portal/client/logout'], ['POST', 'api/v1/settings/backup'], ['POST', "api/v1/purchase-orders/$U/signatures/approver"],
    ['POST', "api/v1/purchase-orders/not-a-uuid/modification-requests"], ['POST', "api/v1/recovery/requisitions/$U/regularization/document"],
    ['DELETE', "api/v1/recovery/requisitions/$U"], ['POST', "api/v1/invoices/$U/cancel"], ['PUT', 'api/v1/catalogs/clients/not-a-uuid'],
    ['PUT', 'api/v1/catalogs/categories/-x'], ['DELETE', 'api/v1/users/' . $U],
];
$wrong = [];
foreach ($none as [$method, $path]) {
    if (ActionNoticeRules::match($method, $path) !== null) {
        $wrong[] = "$method $path";
    }
}
$check('consultas, sesión, campana, portal del cliente y rutas inválidas no notifican', $wrong === [], implode(', ', $wrong));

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
$a = $t('POST', 'api/v1/catalogs/clients', null, ['code' => 'C-0042', 'name' => 'ACME SA'], ['code' => 'C-0042']);
$check('cliente registrado: número y razón social', $a['title'] === 'Cliente C-0042 registrado' && $a['message'] === 'Registraste el cliente C-0042 · ACME SA.', json_encode($a, JSON_UNESCAPED_UNICODE));
$a = $t('DELETE', "api/v1/catalogs/suppliers/$U", null, [], ['code' => 'P-7', 'version' => 4]);
$check('proveedor eliminado: lógico y número reservado', $a['title'] === 'Proveedor P-7 eliminado' && str_contains($a['message'], 'el número queda reservado'), json_encode($a, JSON_UNESCAPED_UNICODE));
$a = $t('POST', 'api/v1/catalogs/clients/import', null, [], ['counts' => ['created' => 3, 'created_incomplete' => 1, 'updated' => 2, 'unchanged' => 0, 'invalid' => 2, 'reserved' => 1]]);
$check('importación de clientes: conteos', str_contains($a['message'], '3 nuevos, 1 nuevo incompleto (inactivo), 2 actualizados, 0 sin cambios y 3 filas no guardadas'), $a['message']);
$secret = 'K7QZ-SECRETO-9';
$a = $t('POST', "api/v1/catalogs/clients/$U/portal/key", null, [], ['code' => 'C-1', 'key' => $secret, 'access_key' => $secret, 'portal_key' => $secret]);
$b = $t('POST', "api/v1/users/$U/access", null, ['action' => 'reset_password'], ['name' => 'Ana QA', 'action' => 'reset_password', 'temporary_password' => $secret]);
$c = $t('POST', 'api/v1/users', null, ['password' => $secret], ['name' => 'Ana QA']);
$check('nunca se guarda la clave del portal ni una contraseña', ! str_contains(json_encode([$a, $b, $c]), $secret) && str_contains($a['message'], 'no se guarda en la campana')
    && $b['title'] === 'Usuario Ana QA: contraseña temporal generada', json_encode([$a, $b], JSON_UNESCAPED_UNICODE));
$a = $t('POST', "api/v1/users/$U/status", null, ['action' => 'block'], ['name' => 'Ana QA', 'action' => 'block']);
$check('usuario bloqueado', $a['title'] === 'Usuario Ana QA bloqueado' && str_contains($a['message'], 'se cerraron sus sesiones'), $a['title']);
$a = $t('POST', 'api/v1/roles/compras_norte', null, [], ['name' => 'Compras Norte', 'users_affected' => 2]);
$check('rol actualizado con usuarios afectados', $a['title'] === 'Rol «Compras Norte» actualizado' && str_contains($a['message'], '(2 usuarios con este rol)'), json_encode($a, JSON_UNESCAPED_UNICODE));
$a = $t('POST', 'api/v1/settings/approvals', null, [], ['section' => 'approvals', 'saved' => true, 'policy_version' => 5]);
$check('Configuración: pestaña y versión de la política', $a['title'] === 'Configuración guardada · Aprobaciones de cotización' && str_contains($a['message'], 'versión 5'), json_encode($a, JSON_UNESCAPED_UNICODE));
$check('guardado sin cambios (saved = false) no se notifica; la importación de clientes (saved = número) sí',
    ActionNoticeRules::nothingSaved(['section' => 'email', 'saved' => false]) && ! ActionNoticeRules::nothingSaved(['saved' => true])
    && ! ActionNoticeRules::nothingSaved(['saved' => 0, 'counts' => []]) && ! ActionNoticeRules::nothingSaved(['id' => $U]));
$a = $t('PUT', "api/v1/contractor-management/strategy/$U", 'REQ-9', [], ['plan_version' => 2, 'lots' => 3, 'suppliers' => 1]);
$check('estrategia: versión, lotes y proveedores', $a['title'] === 'Estrategia de REQ-9 guardada (versión 2)' && str_contains($a['message'], '3 lotes, 1 proveedor seleccionado'), json_encode($a, JSON_UNESCAPED_UNICODE));
$a = $t('PUT', 'api/v1/contractors/' . $U, null, ['legal_name' => 'Constructora QA'], ['version' => 3]);
$check('empresa contratista: nombre de la petición', $a['title'] === 'Empresa contratista Constructora QA actualizada', $a['title']);
$a = $t('POST', 'api/v1/auth/password/change', null, ['current_password' => $secret, 'new_password' => $secret], ['status' => 'password_changed']);
$check('cambio de contraseña: sin la contraseña', $a['title'] === 'Cambiaste tu contraseña' && ! str_contains(json_encode($a), $secret));
$all = [];
$noName = ['client.import', 'settings.save', 'account.password'];
$sampleRes = ['code' => 'F-1', 'name' => 'F-1', 'legal_name' => 'F-1', 'requisition' => 'F-1', 'counts' => ['created' => 1], 'section' => 'identity'];
foreach (ActionNoticeRules::all() as $rule) {
    $path = str_replace(['{u}', '{role}', '{tab}', '{code}'], [$U, 'buyer', 'identity', 'F-1'], $rule['path']);
    $x = ActionNoticeRules::text(ActionNoticeRules::match($rule['method'], $path), 'F-1', [], $sampleRes);
    $named = in_array($rule['code'], $noName, true) || str_contains($x['title'] . $x['message'], 'F-1');
    if ($x['title'] === '' || $x['message'] === '' || ! $named || $x['title'] === 'Petición registrada' || mb_strlen($x['title']) > 255) {
        $all[] = $rule['code'];
    }
}
$check('cada petición tiene título y mensaje propios con su documento o nombre', $all === [], implode(', ', $all));
$check('áreas: las 5 iniciales y las de todos los formularios', array_keys(ActionNoticeRules::AREAS) === ['requisition', 'customer_quote', 'purchase_order', 'reception', 'invoice',
    'client', 'supplier', 'offering', 'category', 'contractor', 'contractor_mgmt', 'service', 'rfq', 'users', 'settings', 'account']);
$areasUsed = array_unique(array_map(static fn ($r) => $r['area'], ActionNoticeRules::all()));
$check('cada área tiene peticiones y ninguna regla usa un área sin etiqueta', count($areasUsed) === count(ActionNoticeRules::AREAS) && array_diff($areasUsed, array_keys(ActionNoticeRules::AREAS)) === []);
$model = file_get_contents(__DIR__ . '/../src/views/notifications/model.mjs');
$noLabel = array_values(array_filter(array_keys(ActionNoticeRules::AREAS), static fn ($k) => ! preg_match('/^\s*' . $k . ": \\['/m", $model)));
$check('la campana (model.mjs) tiene etiqueta para cada área', $noLabel === [], implode(', ', $noLabel));

// Sin repetición (17 dic 2026, «aun sigue notificando el guardado repetitivamente»): el alta y las ediciones de un mismo registro comparten
// la llave de su sesión de captura (familia + id del registro, igual aunque el nombre o la versión cambien); eliminar, cancelar, decidir,
// firmar o generar la clave del portal nunca se agrupan.
$codes = array_map(static fn ($r) => $r['code'], ActionNoticeRules::all());
$check('agrupación: 28 códigos, todos con regla', count(ActionNoticeRules::COALESCE) === 28 && array_diff(array_keys(ActionNoticeRules::COALESCE), $codes) === [],
    implode(', ', array_diff(array_keys(ActionNoticeRules::COALESCE), $codes)));
$check('agrupación: solo altas, ediciones y guardado de configuración (nunca eliminar, cancelar, decidir, firmar ni la clave del portal)',
    array_filter(array_keys(ActionNoticeRules::COALESCE), static fn ($c) => ! preg_match('/\.(create|history|update|review_create|review_update|save)$/', $c)) === []);
$byFamily = [];
foreach (ActionNoticeRules::COALESCE as $code => [$family]) {
    $byFamily[$family][] = $code;
}
$check('cada familia tiene su edición (y su alta, salvo Configuración)', array_filter($byFamily, static fn ($c, $f) => $f !== 'settings'
    && (count(array_filter($c, static fn ($x) => str_contains($x, 'update'))) !== 1 || count($c) < 2), ARRAY_FILTER_USE_BOTH) === [], json_encode($byFamily));
$keyOf = static function (string $code, string $id, array $res = []) use ($U) {
    foreach (ActionNoticeRules::all() as $r) {
        if ($r['code'] === $code) {
            $path = str_replace(['{u}', '{code}', '{tab}', '{role}'], [$id, $id, 'approvals', 'buyer'], $r['path']);
            return ActionNoticeRules::sessionKey(ActionNoticeRules::match($r['method'], $path), $res + ['id' => $id, 'code' => $id]);
        }
    }
    return 'NO_RULE';
};
$mismatch = [];
foreach ($byFamily as $family => $list) {
    $id = $family === 'category' || $family === 'role' ? 'Compras_Norte' : strtoupper($U);
    $keys = array_unique(array_map(static fn ($c) => $keyOf($c, $id, ['name' => 'N-' . $c, 'version' => random_int(1, 99)]), $list));
    if (count($keys) !== 1 || in_array(null, $keys, true) || ! str_starts_with((string) reset($keys), $family . '|')) {
        $mismatch[] = $family . ': ' . json_encode($keys);
    }
}
$check('alta y edición del mismo registro: la misma llave (id en minúsculas; sin nombre ni versión)', $mismatch === [], implode(' | ', $mismatch));
$check('registros distintos: llaves distintas', $keyOf('client.update', $U) !== $keyOf('client.update', $U2) && $keyOf('client.update', $U) !== $keyOf('supplier.update', $U));
$none = array_values(array_filter($codes, static fn ($c) => ! isset(ActionNoticeRules::COALESCE[$c]) && $keyOf($c, $U) !== null));
$check('las demás peticiones no se agrupan (sin llave)', $none === [], implode(', ', $none));
$check('Aprobaciones de cotización: una versión nueva de la política es otra notificación', $keyOf('settings.save', $U, ['policy_version' => 5]) !== $keyOf('settings.save', $U, ['policy_version' => 6])
    && $keyOf('settings.save', $U, ['policy_version' => 5]) === $keyOf('settings.save', $U, ['policy_version' => 5]));
$check('sin id del registro (respuesta incompleta): no se agrupa', ActionNoticeRules::sessionKey(ActionNoticeRules::match('POST', 'api/v1/catalogs/clients'), []) === null);
$verMsg = [];
foreach (ActionNoticeRules::all() as $r) {
    if (isset(ActionNoticeRules::COALESCE[$r['code']])) {
        $t = ActionNoticeRules::text(['area' => $r['area'], 'code' => $r['code'], 'prefer' => 'none', 'ids' => [], 'role' => null, 'param' => 'x'], 'DOC-1',
            ['name' => 'N', 'legal_name' => 'N', 'code' => 'C-1'], ['code' => 'C-1', 'name' => 'N', 'version' => 7, 'tab' => 'email', 'saved' => true]);
        if (preg_match('/versi[oó]n|\bv7\b|\b7\b/u', $t['title'] . ' ' . $t['message'])) {
            $verMsg[] = $r['code'] . ': ' . $t['title'] . ' / ' . $t['message'];
        }
    }
}
$check('agrupadas: ni el título ni el mensaje llevan la versión (no quedaría al día)', $verMsg === [], implode(' | ', $verMsg));

printf("\nReglas de la campana en tiempo real: %d/%d PASS\n", $pass, $pass + $fail);
exit($fail === 0 ? 0 : 1);
