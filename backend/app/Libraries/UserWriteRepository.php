<?php

declare(strict_types=1);

namespace App\Libraries;

use mysqli;
use mysqli_sql_exception;
use RuntimeException;
use Throwable;

/**
 * Usuarios y roles · alta y actualización de usuarios (autorizado por el usuario el 9 dic 2026) con la cuenta dedicada
 * supplyflow_useradmin_local y su contrato AMPLIADO (18 permisos base + 20 de escritura = 38).
 *
 * Una transacción por operación: people, users, user_roles, user_permissions (permisos por documento y funciones operativas
 * declaradas), files + fotografía privada (volumen de la API, direccionada por SHA-256), revocación de sesiones del usuario
 * afectado, idempotencia y bitácora (módulo users). La contraseña que escribe el administrador se guarda con Argon2id como
 * DEFINITIVA (local_validated): la persona inicia sesión con ella (autorizado el 11 dic 2026). Las cuentas con una contraseña
 * temporal anterior (reset_required, vence 72 h después de users.updated_at) conservan su regla hasta que se les escriba una
 * definitiva; la rama temporal de este código solo atiende ese estado heredado (UserWriteInput ya no admite «temporary»).
 * Nunca se guarda en la bitácora ni en la respuesta de idempotencia; la huella de la solicitud solo contiene
 * SHA-256(clave de idempotencia ‖ contraseña), que no permite recuperarla.
 *
 * BLOQUEAR / ACTIVAR / ELIMINAR desde la matriz (autorizado el 9 dic 2026, lifecycle()): con los mismos 38 permisos. ELIMINAR es
 * LÓGICO y solo procede sin historial (comprobado con la cuenta API de solo lectura): no borra filas de users, people ni files;
 * marca status_code='deleted', quita acceso, credencial, roles y excepciones de permisos, cierra sesiones y libera el correo
 * (normalized_login_email = 'deleted:<public_id>'; login_email conserva el original para la bitácora). Un usuario eliminado
 * no aparece en las listas ni se puede editar, activar ni consultar su fotografía.
 * No borra archivos y no toca roles ni role_permissions (el catálogo de roles sigue de consulta).
 * El servidor aún NO evalúa estos permisos en los demás módulos (todos exigen Master Admin): se registran para su uso posterior.
 *
 * EMPRESA / CONTRATISTA (U1, autorizada el 10 dic 2026): con la migración U1 (people.contractor_company_id → contractor_companies)
 * la ficha asigna a la persona una empresa registrada en Contratista o «uso general» (NULL). Usa 2 permisos propios
 * (U1_GRANTS + U1_COLUMN_GRANTS: SELECT contractor_companies, UPDATE people.contractor_company_id) que solo se exigen para
 * CAMBIAR la empresa: sin U1, o sin esos 2 permisos, el resto de la ficha se guarda igual y un cambio de empresa se rechaza.
 * U2 (autorizada el 10 dic 2026, people.contractor_is_organization, exige U1) separa «Sin empresa específica / uso general»
 * (NULL y 0) de la organización de la sesión —el contratista activo, p. ej. GRUPO GEREZ— como opción propia (NULL y 1; el
 * valor que envía la ficha es el public_id de la organización). Suma 1 permiso (U2_COLUMN_GRANTS) que, con U2 aplicada, también
 * se exige para cambiar la empresa (cada cambio escribe ambas columnas). La organización se lee con la cuenta API
 * (withOrganization): useradmin no tiene SELECT sobre organizations.
 */
final class UserWriteRepository
{
    public const WRITE_GRANTS = [
        'SELECT' => ['files', 'permissions', 'role_permissions', 'user_permissions'],
        'INSERT' => ['files', 'people', 'permissions', 'user_permissions', 'users'],
        'DELETE' => ['user_permissions'],
    ];
    public const WRITE_COLUMN_GRANTS = [
        'users' => ['login_email', 'normalized_login_email', 'status_code'],
        'people' => ['display_name', 'position_title', 'email', 'phone', 'active', 'photo_file_id', 'updated_at'],
    ];
    /** Empresa / contratista de la persona (U1): permisos que se conceden solo cuando la migración está aplicada. */
    public const U1_GRANTS = [
        'SELECT' => ['contractor_companies'],
    ];
    public const U1_COLUMN_GRANTS = [
        'people' => ['contractor_company_id'],
    ];
    /** La organización como opción propia (U2): permiso que se concede solo cuando la migración U2 está aplicada. */
    public const U2_COLUMN_GRANTS = [
        'people' => ['contractor_is_organization'],
    ];
    /** Almacenamiento privado de las fotografías del personal (volumen writable de la API). */
    public const STORAGE = 'supplyflow_user_photo_v1';
    private const BLOCKED = ['blocked', 'locked', 'suspended'];
    /** Estatus de un usuario eliminado lógicamente desde la matriz (users.status_code no tiene CHECK; sin migración). */
    public const DELETED = 'deleted';
    private mysqli $db;
    private string $root;

    /** Contrato completo (base de gestión de acceso + escritura de usuarios). */
    public static function grants(): array
    {
        $g = UserAccessRepository::GRANTS;
        foreach (self::WRITE_GRANTS as $p => $tables) {
            $g[$p] = array_values(array_unique(array_merge($g[$p] ?? [], $tables)));
        }
        return $g;
    }

    public static function columnGrants(): array
    {
        $c = UserAccessRepository::COLUMN_GRANTS;
        foreach (self::WRITE_COLUMN_GRANTS as $t => $cols) {
            $c[$t] = array_values(array_unique(array_merge($c[$t] ?? [], $cols)));
        }
        return $c;
    }

    public static function expectedGrants(): int
    {
        return array_sum(array_map('count', self::grants())) + array_sum(array_map('count', self::columnGrants()));
    }

    public static function storageRoot(): string
    {
        return (defined('WRITEPATH') ? WRITEPATH : sys_get_temp_dir() . '/') . 'supplyflow_users/photos';
    }

    public static function storageWritable(?string $root = null): bool
    {
        $root ??= self::storageRoot();
        return (is_dir($root) || @mkdir($root, 0750, true) || is_dir($root)) && is_writable($root);
    }

    public function __construct(?mysqli $test = null, ?string $testRoot = null)
    {
        $this->root = $testRoot ?? self::storageRoot();
        $this->db = $test ?? UserAccessRepository::connect();
    }

    public function __destruct()
    {
        if (isset($this->db)) {
            $this->db->close();
        }
    }

    public function missingGrants(): array
    {
        return UserAccessRepository::missingFor($this->db, self::grants(), self::columnGrants());
    }

    /** Whether U1 is applied (people.contractor_company_id). useradmin sees the column through its SELECT on people. */
    public function u1Applied(): bool
    {
        return $this->u1 ??= (int) ($this->one("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='people' AND COLUMN_NAME='contractor_company_id'")['n'] ?? 0) === 1;
    }

    /** Whether U2 is applied (people.contractor_is_organization; requires U1). */
    public function u2Applied(): bool
    {
        return $this->u2 ??= $this->u1Applied()
            && (int) ($this->one("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='people' AND COLUMN_NAME='contractor_is_organization'")['n'] ?? 0) === 1;
    }

    /** The «Empresa / contratista» grants still missing: the 2 of U1 and, with U2 applied, its 1 (empty when complete). */
    public function companyMissingGrants(): array
    {
        $missing = UserAccessRepository::missingFor($this->db, self::U1_GRANTS, self::U1_COLUMN_GRANTS);
        return $this->u2Applied() ? array_merge($missing, UserAccessRepository::missingFor($this->db, [], self::U2_COLUMN_GRANTS)) : $missing;
    }

    private ?bool $u1 = null;
    private ?bool $u2 = null;
    private ?string $companyMode = null;
    /** @var array{id:string,name:string,status:string}|null the session organization (active contractor), read with the API account */
    private ?array $organization = null;

    /** The session organization ({id: public_id, name, status}), read by the controller with the API account (U2 option). */
    public function withOrganization(?array $organization): self
    {
        $this->organization = $organization;
        return $this;
    }

    /** 'absent' (sin U1), 'grants' (faltan permisos de U1 o, con U2, el de U2) o 'enabled'. */
    private function companyMode(): string
    {
        return $this->companyMode ??= ! $this->u1Applied() ? 'absent' : ($this->companyMissingGrants() ? 'grants' : 'enabled');
    }

    /**
     * Current assignment of a person: registered company id (U1) and whether it is assigned to the organization (U2).
     * Both null/false = «Sin empresa específica / uso general».
     * @return array{company:?int,org:bool}
     */
    private function personCompany(int $org, int $person): array
    {
        if ($this->companyMode() === 'absent') {
            return ['company' => null, 'org' => false];
        }
        $r = $this->one('SELECT contractor_company_id AS c,' . ($this->u2Applied() ? 'contractor_is_organization' : '0') . ' AS o FROM people WHERE id=? AND organization_id=?', [$person, $org]) ?? [];
        return ['company' => isset($r['c']) ? (int) $r['c'] : null, 'org' => (int) ($r['o'] ?? 0) === 1];
    }

    private function organizationView(): array
    {
        return $this->organization
            ? ['id' => (string) $this->organization['id'], 'name' => (string) $this->organization['name'], 'status' => (string) $this->organization['status'], 'kind' => 'organization']
            : ['id' => null, 'name' => null, 'status' => 'unreadable', 'kind' => 'organization'];
    }

    /**
     * {id, name, status, kind} of the assignment: the organization (kind 'organization'), a registered company (kind
     * 'company') or null («uso general»). Without the grants a person WITH company is reported as status 'unreadable', never
     * as «uso general».
     * @param array{company:?int,org:bool} $a
     */
    private function companyById(int $org, array $a): ?array
    {
        if ($a['org']) {
            return $this->organizationView();
        }
        if ($a['company'] === null) {
            return null;
        }
        if ($this->companyMode() !== 'enabled') {
            return ['id' => null, 'name' => null, 'status' => 'unreadable', 'kind' => 'company'];
        }
        $c = $this->one('SELECT public_id,legal_name,status_code FROM contractor_companies WHERE id=? AND organization_id=?', [$a['company'], $org]);
        return $c ? ['id' => (string) $c['public_id'], 'name' => (string) $c['legal_name'], 'status' => (string) $c['status_code'], 'kind' => 'company'] : null;
    }

    /**
     * Resolve the requested assignment. $want: null = sin cambio; '' = uso general; public_id of the session organization =
     * the organization (U2); UUID = registered company.
     * @param array{company:?int,org:bool} $current
     * @return array{changed:bool,id:?int,org:bool,company:?array}
     */
    private function companyTarget(int $org, ?string $want, array $current): array
    {
        $keep = ['changed' => false, 'id' => $current['company'], 'org' => $current['org'], 'company' => $this->companyById($org, $current)];
        if ($want === null) {
            return $keep;
        }
        $mode = $this->companyMode();
        $grants = 'a la cuenta useradmin le faltan permisos de «Empresa / contratista» (migraciones U1/U2). Ejecuta «useradmin-db-tools provision» una vez (docs/usuarios/EMPRESA_CONTRATISTA.md).';
        if ($want === '') {
            if ($current['company'] === null && ! $current['org']) {
                return $keep;
            }
            if ($mode !== 'enabled') {
                throw new UserAccessConflict('COMPANY_ASSIGNMENT_UNAVAILABLE', 'No se pudo cambiar la empresa: ' . $grants, 409);
            }
            return ['changed' => true, 'id' => null, 'org' => false, 'company' => null];
        }
        if ($this->organization !== null && $want === strtolower((string) $this->organization['id'])) {
            if (! $this->u2Applied()) {
                throw new UserAccessConflict('U2_MIGRATION_REQUIRED', 'Asignar a ' . $this->organization['name'] . ' (la organización, contratista activo) como opción propia requiere aplicar una sola vez la migración U2 en este equipo (docs/usuarios/EMPRESA_CONTRATISTA.md). No se guardó nada.', 409);
            }
            if ($current['org']) {
                return $keep;
            }
            if ($mode !== 'enabled') {
                throw new UserAccessConflict('COMPANY_ASSIGNMENT_UNAVAILABLE', 'No se pudo asignar la empresa: ' . $grants, 409);
            }
            return ['changed' => true, 'id' => null, 'org' => true, 'company' => $this->organizationView()];
        }
        if ($mode === 'absent') {
            throw new UserAccessConflict('U1_MIGRATION_REQUIRED', 'Asignar una empresa requiere aplicar una sola vez la migración U1 en este equipo (docs/usuarios/EMPRESA_CONTRATISTA.md). No se guardó nada.', 409);
        }
        if ($mode !== 'enabled') {
            throw new UserAccessConflict('COMPANY_ASSIGNMENT_UNAVAILABLE', 'No se pudo asignar la empresa: ' . $grants, 409);
        }
        $c = $this->one('SELECT id,public_id,legal_name,status_code FROM contractor_companies WHERE organization_id=? AND public_id=? LOCK IN SHARE MODE', [$org, $want]);
        if (! $c) {
            throw new UserAccessConflict('COMPANY_UNKNOWN', 'La empresa / contratista elegida no existe en esta organización. Recarga la ficha.', 422);
        }
        $id = (int) $c['id'];
        if ($id === $current['company']) {
            return $keep;
        }
        if ($c['status_code'] !== 'active') {
            throw new UserAccessConflict('COMPANY_INACTIVE', 'La empresa / contratista elegida está inactiva: no se le pueden asignar personas.', 422);
        }
        return ['changed' => true, 'id' => $id, 'org' => false, 'company' => ['id' => (string) $c['public_id'], 'name' => (string) $c['legal_name'], 'status' => (string) $c['status_code'], 'kind' => 'company']];
    }

    /** Columns written for a changed assignment (both with U2, so the CHECK always holds). */
    private function companyColumns(array $co): array
    {
        return ['contractor_company_id' => $co['id']] + ($this->u2Applied() ? ['contractor_is_organization' => $co['org'] ? 1 : 0] : []);
    }

    // ---------------------------------------------------------------- utilidades SQL

    private function rows(string $sql, array $args = []): array
    {
        $s = $this->db->prepare($sql);
        try {
            if ($args) {
                $s->bind_param(str_repeat('s', count($args)), ...$args);
            }
            $s->execute();
            $r = $s->get_result();
            return $r === false ? [] : $r->fetch_all(MYSQLI_ASSOC);
        } finally {
            $s->close();
        }
    }

    private function one(string $sql, array $args = []): ?array
    {
        return $this->rows($sql, $args)[0] ?? null;
    }

    private function run(string $sql, array $args = []): int
    {
        $s = $this->db->prepare($sql);
        try {
            if ($args) {
                $s->bind_param(str_repeat('s', count($args)), ...$args);
            }
            $s->execute();
            return $s->affected_rows;
        } finally {
            $s->close();
        }
    }

    private function insert(string $table, array $row): int
    {
        $cols = implode(',', array_map(static fn ($c) => "`$c`", array_keys($row)));
        $this->run("INSERT INTO `$table` ($cols) VALUES (" . implode(',', array_fill(0, count($row), '?')) . ')', array_values($row));
        return (int) $this->db->insert_id;
    }

    private static function uuid(): string
    {
        $v = bin2hex(random_bytes(16));
        $v[12] = '4';
        $v[16] = dechex((hexdec($v[16]) & 3) | 8);
        return substr($v, 0, 8) . '-' . substr($v, 8, 4) . '-' . substr($v, 12, 4) . '-' . substr($v, 16, 4) . '-' . substr($v, 20);
    }

    private static function json(mixed $v): string
    {
        return json_encode($v, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    private static function now(): string
    {
        return gmdate('Y-m-d H:i:s') . '.' . sprintf('%06d', (int) (microtime(true) * 1e6) % 1000000);
    }

    private static function statusKind(string $s): string
    {
        return $s === 'active' ? 'active' : (in_array($s, self::BLOCKED, true) ? 'blocked' : 'inactive');
    }

    // ---------------------------------------------------------------- idempotencia

    /** [key_sha256, request_sha256]. La contraseña solo entra como SHA-256(clave ‖ contraseña): un reintento con otra contraseña es un conflicto. */
    private static function fingerprint(array $in, ?array $photo, string $key, ?int $version): array
    {
        $req = $in;
        unset($req['actor_password'], $req['password']);
        $req['password_digest'] = $in['password'] === null ? null : hash('sha256', $key . "\0" . $in['password']);
        $req['photo_sha256'] = $photo['sha256'] ?? null;
        $req['version'] = $version;
        return [hash('sha256', $key, true), hash('sha256', self::json($req), true)];
    }

    private function claim(int $org, int $actor, string $endpoint, string $keyHash, string $reqHash): ?array
    {
        $old = $this->one('SELECT request_sha256,state_code,response_json FROM idempotency_keys WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=? FOR UPDATE', [$org, $actor, $endpoint, $keyHash]);
        if ($old) {
            if (! hash_equals((string) $old['request_sha256'], $reqHash)) {
                throw new UserAccessConflict('IDEMPOTENCY_CONFLICT', 'La clave de la solicitud ya se usó con otro contenido. Recarga la ficha y vuelve a guardar.');
            }
            if ($old['state_code'] !== 'done' || $old['response_json'] === null) {
                throw new UserAccessConflict('IDEMPOTENCY_IN_PROGRESS', 'La misma solicitud todavía se está procesando. Espera un momento.');
            }
            $replay = json_decode((string) $old['response_json'], true, 512, JSON_THROW_ON_ERROR);
            $replay['replayed'] = true;
            return $replay;
        }
        $this->run("INSERT INTO idempotency_keys (organization_id,actor_user_id,endpoint_code,key_sha256,request_sha256,state_code,created_at,expires_at) VALUES (?,?,?,?,?,'processing',UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 30 DAY))",
            [$org, $actor, $endpoint, $keyHash, $reqHash]);
        return null;
    }

    private function finish(int $org, int $actor, string $endpoint, string $keyHash, int $status, array $response): void
    {
        $this->run("UPDATE idempotency_keys SET state_code='done',response_status=?,response_json=? WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=?",
            [$status, self::json($response), $org, $actor, $endpoint, $keyHash]);
    }

    // ---------------------------------------------------------------- reglas compartidas

    private function audit(int $org, int $actor, int $subject, string $action, array $changes): void
    {
        $this->run("INSERT INTO audit_events (organization_id,public_id,subject_user_id,actor_user_id,module_code,action_code,result_code,occurred_at,recorded_at,changes_json,source_kind) VALUES (?,?,?,?,'users',?,'success',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,'system')",
            [$org, self::uuid(), $subject, $actor, $action, self::json($changes)]);
    }

    private function revokeSessions(int $org, int $user, string $reason): int
    {
        return $this->run('UPDATE auth_sessions SET revoked_at=UTC_TIMESTAMP(6),revocation_reason=? WHERE organization_id=? AND user_id=? AND revoked_at IS NULL AND expires_at>UTC_TIMESTAMP(6)', [$reason, $org, $user]);
    }

    private function role(int $org, string $code): array
    {
        $r = $this->one('SELECT id,code,name FROM roles WHERE organization_id=? AND code=?', [$org, $code]);
        if (! $r) {
            throw new UserAccessConflict('ROLE_UNKNOWN', 'El rol seleccionado no existe en MariaDB. Recarga la pantalla.', 422);
        }
        return ['id' => (int) $r['id'], 'code' => (string) $r['code'], 'name' => (string) $r['name']];
    }

    private function emailFree(string $normalized, ?int $self): void
    {
        $taken = $this->one('SELECT id FROM users WHERE normalized_login_email=?' . ($self ? ' AND id<>?' : '') . ' LIMIT 1', $self ? [$normalized, $self] : [$normalized]);
        if ($taken) {
            throw new UserAccessConflict('EMAIL_TAKEN', 'Ya existe un usuario con ese correo.', 409);
        }
    }

    /** Códigos administrados que otorgan los roles indicados (role_permissions). */
    private function roleCodes(int $org, array $roleIds): array
    {
        if (! $roleIds) {
            return [];
        }
        $managed = array_keys(UserWriteInput::managedPermissions());
        $rows = $this->rows('SELECT DISTINCT p.code FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.organization_id=? AND rp.role_id IN ('
            . implode(',', array_fill(0, count($roleIds), '?')) . ')', [$org, ...$roleIds]);
        return array_values(array_intersect($managed, array_column($rows, 'code')));
    }

    /** code => allow|deny de las excepciones del usuario sobre los códigos administrados. */
    private function overrides(int $org, int $user): array
    {
        $managed = UserWriteInput::managedPermissions();
        $out = [];
        foreach ($this->rows('SELECT p.code,up.effect FROM user_permissions up JOIN permissions p ON p.id=up.permission_id WHERE up.organization_id=? AND up.user_id=?', [$org, $user]) as $r) {
            if (isset($managed[$r['code']])) {
                $out[(string) $r['code']] = (string) $r['effect'];
            }
        }
        ksort($out);
        return $out;
    }

    /** Códigos administrados efectivos = rol ∪ allow − deny. */
    private static function effective(array $fromRole, array $overrides): array
    {
        $set = array_fill_keys($fromRole, true);
        foreach ($overrides as $code => $effect) {
            if ($effect === 'allow') {
                $set[$code] = true;
            } else {
                unset($set[$code]);
            }
        }
        $codes = array_keys($set);
        sort($codes);
        return $codes;
    }

    private static function desired(array $in): array
    {
        $codes = [];
        foreach ($in['perms'] as $code => $on) {
            if ($on) {
                $codes[] = $code;
            }
        }
        foreach (UserWriteInput::FUNCTIONS as $k => [$code]) {
            if ($in['functions'][$k]) {
                $codes[] = $code;
            }
        }
        sort($codes);
        return $codes;
    }

    private function permissionId(string $code): int
    {
        $r = $this->one('SELECT id FROM permissions WHERE code=?', [$code]);
        if ($r) {
            return (int) $r['id'];
        }
        $desc = UserWriteInput::managedPermissions()[$code] ?? null;
        if ($desc === null) {
            throw new RuntimeException('PERMISSION_NOT_MANAGED');
        }
        try {
            return $this->insert('permissions', ['code' => $code, 'description' => $desc]);
        } catch (mysqli_sql_exception $e) {
            if ($e->getCode() !== 1062) {
                throw $e;
            }
            return (int) ($this->one('SELECT id FROM permissions WHERE code=?', [$code])['id'] ?? 0);
        }
    }

    /**
     * Ajusta las excepciones del usuario para que sus códigos administrados efectivos sean exactamente $desired:
     * deseado y no otorgado por el rol → allow; no deseado pero otorgado por el rol → deny; si coincide con el rol, sin excepción.
     * Solo inserta o borra las filas que cambian (las demás conservan quién y cuándo las otorgó).
     */
    private function syncPermissions(int $org, int $actor, int $user, array $fromRole, array $current, array $desired, string $reason, string $now): void
    {
        $target = [];
        foreach (array_keys(UserWriteInput::managedPermissions()) as $code) {
            $want = in_array($code, $desired, true);
            $role = in_array($code, $fromRole, true);
            if ($want && ! $role) {
                $target[$code] = 'allow';
            } elseif (! $want && $role) {
                $target[$code] = 'deny';
            }
        }
        foreach (array_keys(UserWriteInput::managedPermissions()) as $code) {
            $have = $current[$code] ?? null;
            $want = $target[$code] ?? null;
            if ($have === $want) {
                continue;
            }
            $id = $this->permissionId($code);
            if ($have !== null) {
                $this->run('DELETE FROM user_permissions WHERE organization_id=? AND user_id=? AND permission_id=?', [$org, $user, $id]);
            }
            if ($want !== null) {
                $this->insert('user_permissions', ['organization_id' => $org, 'user_id' => $user, 'permission_id' => $id, 'effect' => $want,
                    'reason' => mb_substr($reason, 0, 500), 'granted_by' => $actor, 'granted_at' => $now]);
            }
        }
    }

    /** Administradores (Master Admin o «Administrador», 14 dic 2026) con acceso efectivo (cuenta activa, acceso, credencial validada y persona activa). */
    private function otherActiveAdmins(int $org, int $except): int
    {
        return (int) ($this->one("SELECT COUNT(DISTINCT x.id) AS n FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.organization_id=ur.organization_id AND r.code IN (" . ModuleAccess::adminRolesSql() . ")
            JOIN users x ON x.id=ur.user_id AND x.organization_id=ur.organization_id JOIN people p ON p.id=x.person_id AND p.organization_id=x.organization_id
            WHERE ur.organization_id=? AND ur.user_id<>? AND x.status_code='active' AND x.access_enabled=1 AND x.credential_state='local_validated' AND p.active=1", [$org, $except])['n'] ?? 0);
    }

    /** Guarda la imagen una vez (contenido direccionado por SHA-256) y devuelve la fila de `files`; reutiliza la misma imagen. */
    private function storePhoto(int $org, int $actor, array $f, string $now): array
    {
        $file = $this->one('SELECT id,public_id,storage_backend,scan_status FROM files WHERE organization_id=? AND sha256=? AND size_bytes=?', [$org, hex2bin($f['sha256']), $f['size']]);
        if ($file && ($file['storage_backend'] !== self::STORAGE || $file['scan_status'] === 'quarantined')) {
            throw new UserAccessConflict('PHOTO_IN_OTHER_MODULE', 'Esa misma imagen ya está registrada como documento de otro módulo de SupplyFlow. Elige otra fotografía.', 409);
        }
        $key = $org . '/' . $f['sha256'];
        $path = $this->root . '/' . $key;
        if (! is_file($path) || filesize($path) !== $f['size'] || ! hash_equals($f['sha256'], (string) hash_file('sha256', $path))) {
            $dir = dirname($path);
            if (! is_dir($dir) && ! @mkdir($dir, 0750, true) && ! is_dir($dir)) {
                throw new RuntimeException('USER_PHOTO_STORAGE_UNAVAILABLE');
            }
            $tmp = $dir . '/.' . bin2hex(random_bytes(8)) . '.tmp';
            if (@file_put_contents($tmp, $f['bytes'], LOCK_EX) !== $f['size'] || ! @chmod($tmp, 0640) || ! @rename($tmp, $path)) {
                @unlink($tmp);
                throw new RuntimeException('USER_PHOTO_STORAGE_UNAVAILABLE');
            }
        }
        if ($file) {
            return ['id' => (int) $file['id'], 'public_id' => (string) $file['public_id']];
        }
        $public = self::uuid();
        $id = $this->insert('files', ['organization_id' => $org, 'public_id' => $public, 'storage_backend' => self::STORAGE, 'storage_key' => $key, 'detected_mime' => $f['mime'],
            'size_bytes' => $f['size'], 'sha256' => hex2bin($f['sha256']), 'scan_status' => 'pending', 'retention_class' => 'user_photo', 'created_by' => $actor, 'created_at' => $now]);
        return ['id' => $id, 'public_id' => $public];
    }

    /** Usuario tal como lo devuelve la matriz (GET /users) más datos de la operación. */
    private function present(int $org, int $user): array
    {
        $r = $this->one("SELECT u.public_id,u.row_version,u.login_email,u.status_code,u.access_enabled,u.credential_state,u.password_hash IS NOT NULL AS credential_set,
            p.display_name,p.position_title,p.phone,p.photo_file_id IS NOT NULL AS has_photo,p.active AS person_active,
            DATE_FORMAT(DATE_ADD(u.updated_at,INTERVAL " . UserAccessRepository::TEMP_HOURS . " HOUR),'%Y-%m-%dT%H:%i:%sZ') AS temp_expires
            FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.organization_id=? AND u.id=?", [$org, $user]);
        $roles = $this->rows('SELECT r.code,r.name FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.organization_id=ur.organization_id WHERE ur.organization_id=? AND ur.user_id=? ORDER BY r.name', [$org, $user]);
        $over = [];
        foreach ($this->rows('SELECT p.code,up.effect FROM user_permissions up JOIN permissions p ON p.id=up.permission_id WHERE up.organization_id=? AND up.user_id=? ORDER BY p.code', [$org, $user]) as $o) {
            $over[] = ['code' => (string) $o['code'], 'effect' => (string) $o['effect']];
        }
        return [
            'id' => (string) $r['public_id'], 'version' => (int) $r['row_version'], 'name' => (string) $r['display_name'], 'email' => (string) $r['login_email'],
            'position' => $r['position_title'], 'phone' => $r['phone'], 'status' => (string) $r['status_code'], 'person_active' => (bool) $r['person_active'],
            'access_enabled' => (bool) $r['access_enabled'], 'credential_state' => (string) $r['credential_state'], 'credential_set' => (bool) $r['credential_set'], 'photo' => (bool) $r['has_photo'],
            'roles' => array_column($roles, 'name'), 'role_codes' => array_column($roles, 'code'), 'permission_overrides' => $over,
            'temporary_password_expires_at' => $r['credential_state'] === 'reset_required' && $r['credential_set'] ? $r['temp_expires'] : null,
            'company' => $this->companyById($org, $this->personCompany($org, (int) $this->one('SELECT person_id FROM users WHERE id=? AND organization_id=?', [$user, $org])['person_id'])),
        ];
    }

    // ---------------------------------------------------------------- alta

    /** Alta de una persona y su usuario (con o sin acceso al sistema). */
    public function create(int $org, int $actor, array $in, ?array $photo, string $key): array
    {
        $endpoint = 'users.create';
        [$keyHash, $reqHash] = self::fingerprint($in, $photo, $key, null);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->claim($org, $actor, $endpoint, $keyHash, $reqHash)) {
                $this->db->commit();
                return $replay;
            }
            if ($in['access'] && $in['password'] === null) {
                throw new UserAccessConflict('PASSWORD_REQUIRED', 'Escribe la contraseña: es obligatoria al habilitar el acceso al sistema.', 422);
            }
            if (! $in['access'] && $in['password'] !== null) {
                throw new UserAccessConflict('PASSWORD_NOT_ALLOWED', 'Sin acceso al sistema no se registra contraseña.', 422);
            }
            $role = $this->role($org, $in['role']);
            if (ModuleAccess::isAdminRole((string) $role['code']) && $in['access'] && $in['status'] === 'active' && ! $in['distinct_person']) {
                throw new UserAccessConflict('DISTINCT_PERSON_REQUIRED', 'Confirma que el nuevo Master Admin es una persona distinta de ti (revisión independiente).', 422);
            }
            $this->emailFree($in['normalized_email'], null);
            $co = $this->companyTarget($org, $in['company'], ['company' => null, 'org' => false]);
            $now = self::now();
            $permanent = $in['password'] !== null && $in['password_mode'] === 'permanent';
            $file = $photo ? $this->storePhoto($org, $actor, $photo, $now) : null;
            $personId = $this->insert('people', ['organization_id' => $org, 'public_id' => self::uuid(), 'display_name' => $in['name'], 'position_title' => $in['position'],
                'email' => $in['email'], 'phone' => $in['phone'], 'active' => $in['status'] === 'inactive' ? 0 : 1, 'created_at' => $now, 'updated_at' => $now, 'photo_file_id' => $file['id'] ?? null]
                + ($co['changed'] ? $this->companyColumns($co) : []));
            $public = self::uuid();
            try {
                $userId = $this->insert('users', ['organization_id' => $org, 'person_id' => $personId, 'public_id' => $public, 'login_email' => $in['email'],
                    'normalized_login_email' => $in['normalized_email'], 'password_hash' => $in['password'] === null ? null : UserAccessInput::hash($in['password']),
                    'credential_state' => $permanent ? 'local_validated' : 'reset_required', 'status_code' => $in['status'], 'access_enabled' => $in['access'] ? 1 : 0, 'created_at' => $now, 'updated_at' => $now, 'row_version' => 1]);
            } catch (mysqli_sql_exception $e) {
                if ($e->getCode() === 1062) {
                    throw new UserAccessConflict('EMAIL_TAKEN', 'Ya existe un usuario con ese correo.', 409);
                }
                throw $e;
            }
            $this->run('INSERT INTO user_roles (organization_id,user_id,role_id) VALUES (?,?,?)', [$org, $userId, $role['id']]);
            $fromRole = $this->roleCodes($org, [$role['id']]);
            $desired = self::desired($in);
            $this->syncPermissions($org, $actor, $userId, $fromRole, [], $desired, $in['reason'], $now);
            $out = $this->present($org, $userId);
            // Bitácora (tarjeta 5): un campo por valor, sin contraseñas; la fotografía se identifica por su huella en `files`.
            $this->audit($org, $actor, $userId, 'users.create', [
                'reason' => $in['reason'], 'name' => $in['name'], 'email' => $in['email'], 'position' => $in['position'], 'phone' => $in['phone'],
                'company' => $co['company'] ? ['id' => $co['company']['id'], 'name' => $co['company']['name'], 'kind' => $co['company']['kind']] : null, 'role' => $role['code'],
                'status' => $in['status'], 'access_enabled' => $in['access'],
                'credential_mode' => $in['password'] !== null ? $in['password_mode'] : null, 'permissions' => $desired,
                'photo_file' => $file['public_id'] ?? null, 'master_admin_distinct_person' => ModuleAccess::isAdminRole((string) $role['code']) ? $in['distinct_person'] : null, 'user' => $public,
            ]);
            $response = $out + ['action' => 'create', 'changed' => [], 'sessions_revoked' => 0, 'temporary_password_set' => $in['password'] !== null && ! $permanent,
                'credential_mode' => $in['password'] !== null ? $in['password_mode'] : null, 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $keyHash, 201, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    // ---------------------------------------------------------------- actualización

    /** Actualiza la ficha completa de OTRO usuario (o, del propio, solo nombre, puesto, teléfono y fotografía). */
    public function update(int $org, int $actor, string $publicId, int $version, array $in, ?array $photo, string $key): array
    {
        $endpoint = 'users.update:' . $publicId;
        [$keyHash, $reqHash] = self::fingerprint($in, $photo, $key, $version);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->claim($org, $actor, $endpoint, $keyHash, $reqHash)) {
                $this->db->commit();
                return $replay;
            }
            $u = $this->one('SELECT u.id,u.public_id,u.person_id,u.login_email,u.normalized_login_email,u.password_hash IS NOT NULL AS has_hash,u.credential_state,u.status_code,u.access_enabled,u.row_version,
                p.display_name,p.position_title,p.phone,p.active AS person_active,p.photo_file_id,LOWER(HEX(f.sha256)) AS photo_sha
                FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id LEFT JOIN files f ON f.id=p.photo_file_id AND f.organization_id=p.organization_id
                WHERE u.organization_id=? AND u.public_id=? FOR UPDATE', [$org, $publicId]);
            if (! $u || $u['status_code'] === self::DELETED) {
                throw new UserAccessConflict('NOT_FOUND', 'Usuario no encontrado.', 404);
            }
            $target = (int) $u['id'];
            if ((int) $u['row_version'] !== $version) {
                throw new UserAccessConflict('STALE_VERSION', 'El usuario cambió desde que se abrió. Recarga la ficha.', 412);
            }
            $self = $target === $actor;
            $currentRoles = $this->rows('SELECT r.id,r.code FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.organization_id=ur.organization_id WHERE ur.organization_id=? AND ur.user_id=? ORDER BY r.id', [$org, $target]);
            $currentCodes = array_column($currentRoles, 'code');
            $currentIds = array_map('intval', array_column($currentRoles, 'id'));
            $roleChanged = ! in_array($in['role'], $currentCodes, true);
            $newRole = $roleChanged ? $this->role($org, $in['role']) : null;
            $afterIds = $roleChanged ? [$newRole['id']] : $currentIds;
            $afterCodes = $roleChanged ? [$newRole['code']] : $currentCodes;

            $overrides = $this->overrides($org, $target);
            $beforePerms = self::effective($this->roleCodes($org, $currentIds), $overrides);
            $afterFromRole = $this->roleCodes($org, $afterIds);
            $desired = self::desired($in);

            $wasActiveKind = self::statusKind((string) $u['status_code']);
            $statusChanged = $wasActiveKind !== $in['status'];
            $accessBefore = (int) $u['access_enabled'] === 1;
            $photoChanged = ($photo && $photo['sha256'] !== $u['photo_sha']) || (! $photo && $in['remove_photo'] && $u['photo_file_id'] !== null);
            $companyBefore = $this->personCompany($org, (int) $u['person_id']);
            $co = $this->companyTarget($org, $in['company'], $companyBefore);
            $changed = [];
            foreach ([['name', $in['name'], $u['display_name']], ['email', $in['email'], $u['login_email']], ['position', $in['position'], $u['position_title']],
                ['phone', $in['phone'], $u['phone']]] as [$k, $new, $old]) {
                if ((string) $new !== (string) $old) {
                    $changed[] = $k;
                }
            }
            if ($co['changed']) {
                $changed[] = 'company';
            }
            if ($roleChanged) {
                $changed[] = 'role';
            }
            if ($statusChanged) {
                $changed[] = 'status';
            }
            if ($in['access'] !== $accessBefore) {
                $changed[] = 'access';
            }
            if ($in['password'] !== null) {
                $changed[] = 'password';
            }
            if ($photoChanged) {
                $changed[] = 'photo';
            }
            if ($desired !== $beforePerms) {
                $changed[] = 'permissions';
            }
            if (! $changed) {
                throw new UserAccessConflict('NO_CHANGES', 'No hay cambios que guardar.', 409);
            }
            if ($self && array_diff($changed, ['name', 'position', 'phone', 'photo']) !== []) {
                throw new UserAccessConflict('SELF_NOT_ALLOWED', 'En tu propia cuenta solo puedes cambiar nombre, puesto, teléfono y fotografía: empresa, rol, estatus, acceso, correo, contraseña y permisos los cambia otro Master Admin.');
            }
            if ($u['credential_state'] === 'external' && $in['password'] !== null) {
                throw new UserAccessConflict('EXTERNAL_IDENTITY', 'El usuario se autentica con un proveedor externo; su contraseña no se administra aquí.');
            }
            if (! $in['access'] && $in['password'] !== null) {
                throw new UserAccessConflict('PASSWORD_NOT_ALLOWED', 'Sin acceso al sistema no se registra contraseña.', 422);
            }
            if ($in['access'] && $in['password'] === null && $u['credential_state'] !== 'external'
                && (! (int) $u['has_hash'] || (! $accessBefore && $u['credential_state'] !== 'local_validated'))) {
                throw new UserAccessConflict('PASSWORD_REQUIRED', 'Escribe una contraseña: la cuenta no tiene una contraseña activa para habilitar su acceso.', 422);
            }
            $newCred = $in['password_mode'] === 'permanent' ? 'local_validated' : 'reset_required';
            $credAfter = $in['password'] !== null ? $newCred : (string) $u['credential_state'];
            $isAdminBefore = ModuleAccess::hasAdminRole($currentCodes);
            $isAdminAfter = ModuleAccess::hasAdminRole($afterCodes);
            $effectiveBefore = $isAdminBefore && $wasActiveKind === 'active' && $accessBefore && $u['credential_state'] === 'local_validated' && (int) $u['person_active'] === 1;
            $effectiveAfter = $isAdminAfter && $in['status'] === 'active' && $in['access'] && $credAfter === 'local_validated';
            if ($effectiveBefore && ! $effectiveAfter && $this->otherActiveAdmins($org, $target) < 1) {
                throw new UserAccessConflict('LAST_ADMIN', 'No se puede guardar: quedaría sin ningún Master Admin activo con acceso al sistema.');
            }
            $grantsAdmin = $isAdminAfter && $in['access'] && $in['status'] === 'active' && ! ($isAdminBefore && $accessBefore && $wasActiveKind === 'active');
            if ($grantsAdmin && ! $in['distinct_person']) {
                throw new UserAccessConflict('DISTINCT_PERSON_REQUIRED', 'Confirma que el nuevo Master Admin es una persona distinta de ti (revisión independiente).', 422);
            }
            if (in_array('email', $changed, true)) {
                $this->emailFree($in['normalized_email'], $target);
            }
            $now = self::now();

            // users: columnas que cambian + versión. updated_at marca el inicio de las 72 h de una contraseña temporal:
            // se actualiza al fijar una contraseña o si la credencial no es temporal (editar a un pendiente no le alarga el plazo).
            $set = [];
            if (in_array('email', $changed, true)) {
                $set['login_email'] = $in['email'];
                $set['normalized_login_email'] = $in['normalized_email'];
            }
            if ($statusChanged) {
                $set['status_code'] = $in['status'];
            }
            if ($in['access'] !== $accessBefore) {
                $set['access_enabled'] = $in['access'] ? 1 : 0;
            }
            if ($in['password'] !== null) {
                $set['password_hash'] = UserAccessInput::hash($in['password']);
                $set['credential_state'] = $newCred;
            }
            if ($in['password'] !== null || $u['credential_state'] !== 'reset_required') {
                $set['updated_at'] = $now;
            }
            $cols = '';
            $args = [];
            foreach ($set as $k => $v) {
                $cols .= "`$k`=?,";
                $args[] = $v;
            }
            try {
                if ($this->run('UPDATE users SET ' . $cols . 'row_version=row_version+1 WHERE id=? AND organization_id=? AND row_version=?', [...$args, $target, $org, $version]) !== 1) {
                    throw new UserAccessConflict('STALE_VERSION', 'El usuario cambió desde que se abrió. Recarga la ficha.', 412);
                }
            } catch (mysqli_sql_exception $e) {
                if ($e->getCode() === 1062) {
                    throw new UserAccessConflict('EMAIL_TAKEN', 'Ya existe un usuario con ese correo.', 409);
                }
                throw $e;
            }

            // people: datos de la ficha, fotografía y persona activa (inactiva solo con estatus «Inactivo»).
            $pset = [];
            foreach ([['name', 'display_name', $in['name']], ['position', 'position_title', $in['position']], ['phone', 'phone', $in['phone']], ['email', 'email', $in['email']]] as [$k, $col, $v]) {
                if (in_array($k, $changed, true)) {
                    $pset[$col] = $v;
                }
            }
            $personActive = (int) $u['person_active'];
            $wantActive = $in['status'] === 'inactive' ? 0 : 1;
            if (($statusChanged && $personActive !== $wantActive) || ($personActive === 0 && $in['status'] === 'active' && $in['access'])) {
                $pset['active'] = $wantActive;
            }
            $file = null;
            if ($photoChanged) {
                $file = $photo ? $this->storePhoto($org, $actor, $photo, $now) : null;
                $pset['photo_file_id'] = $file['id'] ?? null;
            }
            if ($co['changed']) {
                $pset += $this->companyColumns($co);
            }
            if ($pset) {
                $pset['updated_at'] = $now;
                $pcols = '';
                $pargs = [];
                foreach ($pset as $k => $v) {
                    $pcols .= "`$k`=?,";
                    $pargs[] = $v;
                }
                $this->run('UPDATE people SET ' . rtrim($pcols, ',') . ' WHERE id=? AND organization_id=?', [...$pargs, (int) $u['person_id'], $org]);
            }
            if ($roleChanged) {
                $this->run('DELETE FROM user_roles WHERE organization_id=? AND user_id=?', [$org, $target]);
                $this->run('INSERT INTO user_roles (organization_id,user_id,role_id) VALUES (?,?,?)', [$org, $target, $newRole['id']]);
            }
            $this->syncPermissions($org, $actor, $target, $afterFromRole, $overrides, $desired, $in['reason'], $now);

            $revoke = array_intersect($changed, ['email', 'role', 'password']) !== [] || ($accessBefore && ! $in['access']) || ($statusChanged && $in['status'] !== 'active');
            $revoked = $revoke ? $this->revokeSessions($org, $target, 'user_updated') : 0;
            $out = $this->present($org, $target);
            // Bitácora (tarjeta 5): cada campo cambiado como {before, after}; nunca contraseñas ni hashes (solo «temporary_credential»).
            $diff = ['reason' => $in['reason']];
            $pairs = ['name' => [$u['display_name'], $out['name']], 'email' => [$u['login_email'], $out['email']], 'position' => [$u['position_title'], $out['position']],
                'phone' => [$u['phone'], $out['phone']], 'role' => [implode(',', $currentCodes), implode(',', $out['role_codes'])], 'status' => [$u['status_code'], $out['status']],
                'access_enabled' => [$accessBefore, $out['access_enabled']], 'permissions' => [$beforePerms, $desired],
                'photo_file' => [$u['photo_file_id'] !== null ? 'registrada' : null, $out['photo'] ? ($file['public_id'] ?? 'registrada') : null]];
            foreach ($pairs as $k => [$b, $a]) {
                if ($b !== $a && ($k !== 'photo_file' || $photoChanged)) {
                    $diff[$k] = ['before' => $b, 'after' => $a];
                }
            }
            if ($co['changed']) {
                $name = static fn (?array $c) => $c ? ['id' => $c['id'], 'name' => $c['name'], 'kind' => $c['kind']] : null;
                $diff['company'] = ['before' => $name($this->companyById($org, $companyBefore)), 'after' => $name($co['company'])];
            }
            if ((int) $personActive !== (int) $out['person_active']) {
                $diff['person_active'] = ['before' => (bool) $personActive, 'after' => $out['person_active']];
            }
            if ($in['password'] !== null && $newCred === 'local_validated') {
                $diff['permanent_credential'] = ['before' => $u['credential_state'], 'after' => 'local_validated'];
            } elseif ($in['password'] !== null) {
                $diff['temporary_credential'] = ['before' => $u['credential_state'], 'after' => 'reset_required'];
                $diff['temporary_credential_expires_at'] = $out['temporary_password_expires_at'];
            }
            $this->audit($org, $actor, $target, 'users.update', $diff + ['logins_closed' => $revoked, 'master_admin_distinct_person' => $grantsAdmin ? true : null,
                'changed' => $changed, 'user' => $u['public_id']]);
            $response = $out + ['action' => 'update', 'changed' => $changed, 'sessions_revoked' => $revoked, 'temporary_password_set' => $in['password'] !== null && $newCred === 'reset_required',
                'credential_mode' => $in['password'] !== null ? $in['password_mode'] : null, 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $keyHash, 200, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    // ---------------------------------------------------------------- matriz: bloquear, activar, eliminar

    /**
     * BLOQUEAR (estatus blocked), ACTIVAR (blocked/inactivo → active) o ELIMINAR (lógico, sin historial) a OTRO usuario.
     * @param array{action:string,reason:string,confirm_email:?string} $in
     * @param callable(int):array{items:list<array{source:string,label:string,count:int}>} $history historial (cuenta API), consultado con la fila bloqueada
     */
    public function lifecycle(int $org, int $actor, string $publicId, int $version, array $in, string $key, callable $history): array
    {
        $action = $in['action'];
        $endpoint = 'users.status:' . $publicId; // una clave por usuario: reutilizarla para otra acción es conflicto
        $keyHash = hash('sha256', $key, true);
        $reqHash = hash('sha256', self::json(['action' => $action, 'reason' => $in['reason'], 'confirm_email' => $in['confirm_email'], 'version' => $version]), true);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->claim($org, $actor, $endpoint, $keyHash, $reqHash)) {
                $this->db->commit();
                return $replay;
            }
            $u = $this->one('SELECT u.id,u.public_id,u.person_id,u.login_email,u.credential_state,u.status_code,u.access_enabled,u.row_version,u.password_hash IS NOT NULL AS has_hash,
                p.display_name,p.position_title,p.phone,p.active AS person_active,p.photo_file_id
                FROM users u JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id WHERE u.organization_id=? AND u.public_id=? FOR UPDATE', [$org, $publicId]);
            if (! $u || $u['status_code'] === self::DELETED) {
                throw new UserAccessConflict('NOT_FOUND', 'Usuario no encontrado.', 404);
            }
            $target = (int) $u['id'];
            if ($target === $actor) {
                throw new UserAccessConflict('SELF_NOT_ALLOWED', ['block' => 'No puedes bloquear tu propia cuenta.', 'activate' => 'Tu cuenta ya está activa.',
                    'delete' => 'No puedes eliminar tu propia cuenta.'][$action]);
            }
            if ((int) $u['row_version'] !== $version) {
                throw new UserAccessConflict('STALE_VERSION', 'El usuario cambió desde que se abrió la matriz. Recarga y vuelve a intentarlo.', 412);
            }
            $kind = self::statusKind((string) $u['status_code']);
            $roles = $this->rows('SELECT r.code FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.organization_id=ur.organization_id WHERE ur.organization_id=? AND ur.user_id=? ORDER BY r.code', [$org, $target]);
            $roleCodes = array_column($roles, 'code');
            $access = (int) $u['access_enabled'] === 1;
            $effectiveAdmin = ModuleAccess::hasAdminRole($roleCodes) && $kind === 'active' && $access && $u['credential_state'] === 'local_validated' && (int) $u['person_active'] === 1;
            $now = self::now();
            // updated_at marca el inicio de las 72 h de una contraseña temporal: no se mueve si la credencial está pendiente.
            $touch = $u['credential_state'] !== 'reset_required' ? ',updated_at=?' : '';
            $touchArg = $touch ? [$now] : [];
            $diff = ['reason' => $in['reason']];
            $extra = [];
            $revoked = 0;

            if ($action === 'block') {
                if ($kind !== 'active') {
                    throw new UserAccessConflict('INVALID_TRANSITION', 'El usuario no está activo (ya está bloqueado o inactivo): usa ACTIVAR.');
                }
                if ($effectiveAdmin && $this->otherActiveAdmins($org, $target) < 1) {
                    throw new UserAccessConflict('LAST_ADMIN', 'Es el único Master Admin activo: debe quedar al menos uno con acceso.');
                }
                $this->versioned("UPDATE users SET status_code='blocked'{$touch},row_version=row_version+1 WHERE id=? AND organization_id=? AND row_version=?", [...$touchArg, $target, $org, $version]);
                $revoked = $this->revokeSessions($org, $target, 'user_blocked');
                $diff['status'] = ['before' => $u['status_code'], 'after' => 'blocked'];
            } elseif ($action === 'activate') {
                if ($kind === 'active') {
                    throw new UserAccessConflict('INVALID_TRANSITION', 'El usuario ya está activo.');
                }
                $this->versioned("UPDATE users SET status_code='active'{$touch},row_version=row_version+1 WHERE id=? AND organization_id=? AND row_version=?", [...$touchArg, $target, $org, $version]);
                $diff['status'] = ['before' => $u['status_code'], 'after' => 'active'];
                if ((int) $u['person_active'] !== 1) {
                    $this->run('UPDATE people SET active=1,updated_at=? WHERE id=? AND organization_id=?', [$now, (int) $u['person_id'], $org]);
                    $diff['person_active'] = ['before' => false, 'after' => true];
                }
            } else {
                if ($in['confirm_email'] !== mb_strtolower((string) $u['login_email'], 'UTF-8')) {
                    throw new UserAccessConflict('EMAIL_CONFIRMATION_MISMATCH', 'El correo escrito no coincide con el del usuario. No se eliminó.', 422);
                }
                if ($effectiveAdmin && $this->otherActiveAdmins($org, $target) < 1) {
                    throw new UserAccessConflict('LAST_ADMIN', 'Es el único Master Admin activo: debe quedar al menos uno con acceso.');
                }
                $h = $history($target);
                if (($h['items'] ?? null) === null) {
                    throw new RuntimeException('USER_HISTORY_UNAVAILABLE');
                }
                if ($h['items'] !== []) {
                    throw new UserAccessConflict('USER_HAS_HISTORY', 'No se elimina: ' . $u['display_name'] . ' tiene historial que debe conservarse para auditoría ('
                        . UserActivityReadRepository::historyText($h['items']) . '). Para retirarle el acceso usa BLOQUEAR.', 409, ['history' => $h['items']]);
                }
                $over = [];
                foreach ($this->rows('SELECT p.code,up.effect FROM user_permissions up JOIN permissions p ON p.id=up.permission_id WHERE up.organization_id=? AND up.user_id=? ORDER BY p.code', [$org, $target]) as $o) {
                    $over[] = $o['code'] . ':' . $o['effect'];
                }
                $cred = $u['credential_state'] === 'external' ? '' : ",password_hash=NULL,credential_state='reset_required'";
                $this->versioned("UPDATE users SET status_code='deleted',access_enabled=0,normalized_login_email=?{$cred},updated_at=?,row_version=row_version+1 WHERE id=? AND organization_id=? AND row_version=?",
                    ['deleted:' . $u['public_id'], $now, $target, $org, $version]);
                $this->run('UPDATE people SET active=0,updated_at=? WHERE id=? AND organization_id=?', [$now, (int) $u['person_id'], $org]);
                $this->run('DELETE FROM user_permissions WHERE organization_id=? AND user_id=?', [$org, $target]);
                $this->run('DELETE FROM user_roles WHERE organization_id=? AND user_id=?', [$org, $target]);
                $revoked = $this->revokeSessions($org, $target, 'user_deleted');
                $diff += ['name' => $u['display_name'], 'email' => $u['login_email'], 'position' => $u['position_title'], 'phone' => $u['phone'],
                    'role' => implode(',', $roleCodes), 'status' => ['before' => $u['status_code'], 'after' => self::DELETED],
                    'access_enabled' => ['before' => $access, 'after' => false], 'permission_overrides_removed' => $over,
                    'temporary_credential_removed' => (bool) (int) $u['has_hash'] && $cred !== '', 'photo_file_kept' => $u['photo_file_id'] !== null,
                    'email_released' => true, 'history_checked' => 'sin historial'];
                $extra = ['deleted' => true, 'email_released' => true];
            }
            $this->audit($org, $actor, $target, 'users.' . $action, $diff + ['logins_closed' => $revoked, 'user' => $u['public_id']]);
            $out = $this->present($org, $target);
            $response = $out + $extra + ['action' => $action, 'sessions_revoked' => $revoked, 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $keyHash, 200, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    private function versioned(string $sql, array $args): void
    {
        if ($this->run($sql, $args) !== 1) {
            throw new UserAccessConflict('STALE_VERSION', 'El usuario cambió desde que se abrió la matriz. Recarga y vuelve a intentarlo.', 412);
        }
    }

    // ---------------------------------------------------------------- fotografía

    /**
     * Bytes de la fotografía del usuario (solo las guardadas por SupplyFlow, verificadas por SHA-256).
     * @return array{mime:string,bytes:string,sha256:string}
     */
    public function photo(int $org, string $publicId): array
    {
        $f = $this->one('SELECT f.storage_backend,f.storage_key,f.detected_mime,f.size_bytes,LOWER(HEX(f.sha256)) AS sha,f.scan_status FROM users u
            JOIN people p ON p.id=u.person_id AND p.organization_id=u.organization_id JOIN files f ON f.id=p.photo_file_id AND f.organization_id=p.organization_id
            WHERE u.organization_id=? AND u.public_id=? AND u.status_code<>\'deleted\'', [$org, $publicId]);
        if (! $f) {
            throw new UserAccessConflict('PHOTO_NOT_FOUND', 'El usuario no tiene fotografía registrada.', 404);
        }
        if ($f['storage_backend'] !== self::STORAGE || $f['scan_status'] === 'quarantined' || ! in_array($f['detected_mime'], ['image/png', 'image/jpeg', 'image/webp'], true)) {
            throw new UserAccessConflict('PHOTO_NOT_AVAILABLE', 'La fotografía registrada no está disponible en este equipo.', 404);
        }
        $root = realpath($this->root);
        $path = $root === false ? false : realpath($this->root . '/' . $f['storage_key']);
        if ($path === false || ! str_starts_with($path, $root . DIRECTORY_SEPARATOR) || ! is_file($path)) {
            throw new UserAccessConflict('PHOTO_MISSING', 'No se encontró el archivo de la fotografía en el almacenamiento privado.', 404);
        }
        $bytes = (string) file_get_contents($path);
        if (strlen($bytes) !== (int) $f['size_bytes'] || ! hash_equals((string) $f['sha'], hash('sha256', $bytes))) {
            throw new RuntimeException('USER_PHOTO_INTEGRITY');
        }
        return ['mime' => (string) $f['detected_mime'], 'bytes' => $bytes, 'sha256' => (string) $f['sha']];
    }
}
