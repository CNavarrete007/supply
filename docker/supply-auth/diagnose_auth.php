<?php
// SupplyFlow - diagnostico del inicio de sesion (SOLO LECTURA). Se ejecuta DENTRO del contenedor api:
//   PowerShell:  Get-Content -Raw docker\supply-auth\diagnose_auth.php | docker exec -i supply-api-1 php
// Revisa, en el orden en que los usa el login: overlay de autenticacion, secreto, conexion a MariaDB con la cuenta
// supplyflow_auth_local, inicializacion de la sesion SQL, permisos de lectura de las tablas del login y la carpeta del
// limite de intentos. Nunca imprime contrasenas, hashes ni datos de usuarios: solo PASS/FAIL y codigos de error.
// (Archivo ASCII a proposito: PowerShell 5.1 lo envia por la tuberia sin problemas de codificacion.)
$out = [];
$say = function (string $step, bool $ok, string $detail = '') use (&$out) { $out[] = sprintf('%-4s %-46s %s', $ok ? 'PASS' : 'FAIL', $step, $detail); return $ok; };
$hint = [1045 => 'la cuenta no existe o su contrasena NO coincide con secrets\\auth-db-password.txt',
         1044 => 'la cuenta existe pero sin permiso sobre supplyflow_dev', 1049 => 'no existe la base supplyflow_dev',
         2002 => 'MariaDB no responde (contenedor db detenido, reiniciando o sin red)', 2005 => 'no se resuelve el host db (red de Compose)',
         2006 => 'MariaDB cerro la conexion', 1142 => 'falta un permiso SELECT de la cuenta auth', 1146 => 'falta una tabla del esquema'];
$user = (string) (getenv('AUTH_DB_USERNAME') ?: '');
$file = (string) (getenv('AUTH_DB_PASSWORD_FILE') ?: '');
$overlay = $say('1 Overlay compose.supply-auth.yml en la API', $user === 'supplyflow_auth_local' && $file === '/run/secrets/auth_db_password',
    $user === '' ? 'AUTH_DB_USERNAME vacio: la API se arranco SIN el overlay de autenticacion' : 'usuario ' . $user);
$readable = $file !== '' && is_readable($file);
$secret = $readable ? rtrim((string) file_get_contents($file), "\r\n") : '';
$fmt = $say('2 Secreto auth_db_password legible y valido', $readable && preg_match('/^[0-9a-f]{64}$/D', $secret) === 1,
    ! $readable ? 'no se puede leer /run/secrets/auth_db_password' : (preg_match('/^[0-9a-f]{64}$/D', $secret) === 1 ? '64 hex' : 'formato invalido (deben ser 64 caracteres hexadecimales)'));
$db = null;
if ($overlay && $fmt) {
    mysqli_report(MYSQLI_REPORT_OFF);
    $db = @new mysqli('db', $user, $secret, 'supplyflow_dev', 3306);
    $err = (int) $db->connect_errno;
    $say('3 Conexion a MariaDB como supplyflow_auth_local', $err === 0, $err === 0 ? 'host db:3306' : 'errno ' . $err . ' - ' . ($hint[$err] ?? 'ver docker logs supply-db-1'));
    if ($err !== 0) { $db = null; }
}
unset($secret);
if ($db) {
    $okInit = true;
    foreach (["SET NAMES utf8mb4", "SET SESSION time_zone = '+00:00'", 'SET SESSION check_constraint_checks = 1', 'SET SESSION innodb_strict_mode = 1'] as $q) {
        if ($db->query($q) !== true) { $okInit = false; break; }
    }
    $say('4 Inicializacion de la sesion SQL', $okInit, $okInit ? '' : 'errno ' . $db->errno);
    $v = $db->query('SELECT VERSION() AS v');
    $ver = $v ? (string) ($v->fetch_assoc()['v'] ?? '') : '';
    $say('5 Version de MariaDB', str_starts_with($ver, '11.8.9'), $ver === '' ? 'no se pudo leer' : $ver);
    foreach (['users', 'people', 'user_roles', 'roles', 'permissions', 'role_permissions', 'user_permissions', 'auth_sessions'] as $t) {
        $r = @$db->query("SELECT 1 FROM `$t` LIMIT 1");
        $say("6 Lectura de la tabla $t", $r !== false, $r !== false ? '' : 'errno ' . $db->errno . ' - ' . ($hint[$db->errno] ?? ''));
    }
    $db->close();
}
$cache = '/var/www/html/writable/cache';
$say('7 Carpeta writable/cache escribible (limite de intentos)', is_dir($cache) && is_writable($cache), $cache);
$logs = glob('/var/www/html/writable/logs/log-*.log') ?: [];
rsort($logs);
$codes = [];
foreach (array_slice($logs, 0, 3) as $l) {
    foreach (file($l, FILE_IGNORE_NEW_LINES) ?: [] as $line) {
        if (str_contains($line, 'auth login failed') && preg_match('/(AUTH_RUNTIME|AUTH_ERROR)/', $line, $m)) { $codes[] = substr($line, 0, 19) . ' ' . $m[1]; }
    }
}
$say('8 Fallos de login en el registro de la API', $codes === [], $codes === [] ? 'sin registros recientes' : count($codes) . ' (ultimo: ' . end($codes) . ')');
echo "SupplyFlow - diagnostico de autenticacion (solo lectura)\n" . implode("\n", $out) . "\n";
