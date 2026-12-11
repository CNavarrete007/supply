<?php

declare(strict_types=1);

namespace App\Libraries;

use mysqli;
use mysqli_sql_exception;
use RuntimeException;
use Throwable;

/**
 * Usuarios y roles · guardar, editar y eliminar roles (autorizado por el usuario el 10 dic 2026: «Habilita guardar, editar y
 * eliminar roles») con la cuenta supplyflow_useradmin_local y su contrato ampliado: 38 (usuarios) + 6 (roles) = 44.
 *
 *  - Crear: INSERT en roles (código derivado del nombre, is_system=0, sin legacy_id) + role_permissions de la configuración.
 *  - Editar: nombre y descripción (UPDATE por columna) y la configuración (role_permissions: solo se insertan o borran los códigos
 *    administrados `section.*` / `role.*` que cambian; cualquier otro código del rol se conserva). El código no cambia. Un rol del
 *    sistema conserva su nombre; Master Admin conserva edición, administración de usuarios y roles y la sección «Usuarios y roles».
 *  - Eliminar: solo un rol que no es del sistema, no es importado (legacy_id) y no tiene usuarios asignados, con el nombre exacto.
 *    Borra sus filas de role_permissions y la fila de roles (no hay columna de archivo y no se autorizó migración); la bitácora
 *    conserva su código, nombre, descripción y permisos.
 * Una transacción por operación con idempotencia, versión (huella del contenido, la fila del rol se bloquea con FOR UPDATE),
 * reautenticación en el controlador, motivo y bitácora (módulo roles). Nunca toca users, user_roles ni user_permissions.
 *  - Los 4 roles del diseño original (11 dic 2026, «Renombrar y crear»): standardPlan() muestra qué se haría y standard() lo aplica
 *    en una sola transacción (bitácora roles.standard). Cada rol se localiza primero por código (master_admin, buyer/compras,
 *    operaciones, consulta) y después por nombre; se renombra, se describe y se configura (o se crea si falta). No cambia códigos,
 *    usuarios ni user_roles, no elimina roles y conserva los códigos no administrados. Otro rol con uno de esos 4 nombres es un
 *    conflicto que se informa (409) en lugar de resolverse solo. Mismos 44 permisos, sin migraciones.
 * El servidor APLICA la configuración de los roles en los módulos (ModuleAccess, 11 dic 2026).
 */
final class RoleWriteRepository
{
    public const ROLE_GRANTS = [
        'INSERT' => ['roles', 'role_permissions'],
        'DELETE' => ['roles', 'role_permissions'],
    ];
    public const ROLE_COLUMN_GRANTS = [
        'roles' => ['name', 'description'],
    ];
    private mysqli $db;

    /** Contrato completo de la cuenta useradmin (gestión de acceso + usuarios + roles). */
    public static function grants(): array
    {
        $g = UserWriteRepository::grants();
        foreach (self::ROLE_GRANTS as $p => $tables) {
            $g[$p] = array_values(array_unique(array_merge($g[$p] ?? [], $tables)));
        }
        return $g;
    }

    public static function columnGrants(): array
    {
        $c = UserWriteRepository::columnGrants();
        foreach (self::ROLE_COLUMN_GRANTS as $t => $cols) {
            $c[$t] = array_values(array_unique(array_merge($c[$t] ?? [], $cols)));
        }
        return $c;
    }

    public static function expectedGrants(): int
    {
        return array_sum(array_map('count', self::grants())) + array_sum(array_map('count', self::columnGrants()));
    }

    public function __construct(?mysqli $test = null)
    {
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

    private static function json(mixed $v): string
    {
        return json_encode($v, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    private static function uuid(): string
    {
        $v = bin2hex(random_bytes(16));
        $v[12] = '4';
        $v[16] = dechex((hexdec($v[16]) & 3) | 8);
        return substr($v, 0, 8) . '-' . substr($v, 8, 4) . '-' . substr($v, 12, 4) . '-' . substr($v, 16, 4) . '-' . substr($v, 20);
    }

    // ---------------------------------------------------------------- idempotencia y bitácora

    private function claim(int $org, int $actor, string $endpoint, string $keyHash, string $reqHash): ?array
    {
        $old = $this->one('SELECT request_sha256,state_code,response_json FROM idempotency_keys WHERE organization_id=? AND actor_user_id=? AND endpoint_code=? AND key_sha256=? FOR UPDATE', [$org, $actor, $endpoint, $keyHash]);
        if ($old) {
            if (! hash_equals((string) $old['request_sha256'], $reqHash)) {
                throw new UserAccessConflict('IDEMPOTENCY_CONFLICT', 'La clave de la solicitud ya se usó con otro contenido. Recarga los roles y vuelve a intentarlo.');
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

    private function audit(int $org, int $actor, string $action, array $changes): void
    {
        $this->run("INSERT INTO audit_events (organization_id,public_id,actor_user_id,module_code,action_code,result_code,occurred_at,recorded_at,changes_json,source_kind) VALUES (?,?,?,'roles',?,'success',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,'system')",
            [$org, self::uuid(), $actor, $action, self::json($changes)]);
    }

    /** [key_sha256, request_sha256] sin la contraseña del administrador. */
    private static function fingerprint(array $in, string $key, string $code, ?string $version): array
    {
        $req = $in;
        unset($req['actor_password']);
        $req['role'] = $code;
        $req['version'] = $version;
        return [hash('sha256', $key, true), hash('sha256', self::json($req), true)];
    }

    // ---------------------------------------------------------------- lectura dentro de la transacción

    private function locked(int $org, string $code): array
    {
        $r = $this->one('SELECT id,code,name,description,is_system,legacy_id FROM roles WHERE organization_id=? AND code=? FOR UPDATE', [$org, $code]);
        if (! $r) {
            throw new UserAccessConflict('NOT_FOUND', 'El rol no existe en MariaDB (pudo eliminarse). Recarga los roles.', 404);
        }
        return $r;
    }

    private function permissions(int $org, int $role): array
    {
        return array_map(static fn ($p) => ['code' => (string) $p['code'], 'description' => (string) $p['description']],
            $this->rows('SELECT p.code,p.description FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.organization_id=? AND rp.role_id=? ORDER BY p.code', [$org, $role]));
    }

    private function users(int $org, int $role): int
    {
        return (int) ($this->one('SELECT COUNT(*) AS n FROM user_roles WHERE organization_id=? AND role_id=?', [$org, $role])['n'] ?? 0);
    }

    private function present(int $org, int $role): array
    {
        $r = $this->one('SELECT id,code,name,description,is_system,legacy_id FROM roles WHERE organization_id=? AND id=?', [$org, $role]);
        if (! $r) {
            throw new RuntimeException('ROLE_NOT_READABLE');
        }
        return RoleWriteInput::shape($r, $this->permissions($org, $role), $this->users($org, $role));
    }

    private function nameFree(int $org, string $name, int $self = 0): void
    {
        $taken = $this->one('SELECT code FROM roles WHERE organization_id=? AND name=? AND id<>? LIMIT 1', [$org, $name, $self]);
        if ($taken) {
            throw new UserAccessConflict('ROLE_NAME_TAKEN', 'Ya existe un rol con ese nombre (' . $taken['code'] . ').', 409, ['field' => 'name']);
        }
    }

    private function permissionId(string $code): int
    {
        $r = $this->one('SELECT id FROM permissions WHERE code=?', [$code]);
        if ($r) {
            return (int) $r['id'];
        }
        $desc = RoleWriteInput::managed()[$code] ?? null;
        if ($desc === null) {
            throw new RuntimeException('PERMISSION_NOT_MANAGED');
        }
        try {
            $this->run('INSERT INTO permissions (code,description) VALUES (?,?)', [$code, $desc]);
            return (int) $this->db->insert_id;
        } catch (mysqli_sql_exception $e) {
            if ($e->getCode() !== 1062) {
                throw $e;
            }
            return (int) ($this->one('SELECT id FROM permissions WHERE code=?', [$code])['id'] ?? 0);
        }
    }

    /** Deja los códigos ADMINISTRADOS del rol exactamente en $desired; otros códigos del rol no se tocan. [añadidos, retirados]. */
    private function sync(int $org, int $role, array $current, array $desired): array
    {
        $managed = RoleWriteInput::managed();
        $have = array_values(array_filter($current, static fn ($c) => isset($managed[$c])));
        $add = array_values(array_diff($desired, $have));
        $remove = array_values(array_diff($have, $desired));
        foreach ($remove as $code) {
            $this->run('DELETE FROM role_permissions WHERE organization_id=? AND role_id=? AND permission_id=?', [$org, $role, $this->permissionId($code)]);
        }
        foreach ($add as $code) {
            $this->run('INSERT INTO role_permissions (organization_id,role_id,permission_id) VALUES (?,?,?)', [$org, $role, $this->permissionId($code)]);
        }
        sort($add, SORT_STRING);
        sort($remove, SORT_STRING);
        return [$add, $remove];
    }

    private static function summary(array $cfg): array
    {
        return ['sections' => array_keys(array_filter($cfg['sections'])), 'can_edit' => $cfg['can_edit'], 'can_manage_users' => $cfg['can_manage_users']];
    }

    // ---------------------------------------------------------------- operaciones

    public function create(int $org, int $actor, array $in, string $key): array
    {
        $endpoint = 'roles.create';
        [$keyHash, $reqHash] = self::fingerprint($in, $key, $in['code'], null);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->claim($org, $actor, $endpoint, $keyHash, $reqHash)) {
                $this->db->commit();
                return $replay;
            }
            if ($in['code'] === RoleWriteInput::MASTER || $this->one('SELECT id FROM roles WHERE organization_id=? AND code=?', [$org, $in['code']])) {
                throw new UserAccessConflict('ROLE_CODE_TAKEN', 'El código «' . $in['code'] . '» ya existe; usa otro nombre.', 409, ['field' => 'name']);
            }
            $this->nameFree($org, $in['name']);
            try {
                $this->run('INSERT INTO roles (organization_id,code,name,description,is_system) VALUES (?,?,?,?,0)', [$org, $in['code'], $in['name'], $in['description']]);
            } catch (mysqli_sql_exception $e) {
                if ($e->getCode() === 1062) {
                    throw new UserAccessConflict('ROLE_CODE_TAKEN', 'El código «' . $in['code'] . '» ya existe; usa otro nombre.', 409, ['field' => 'name']);
                }
                throw $e;
            }
            $id = (int) $this->db->insert_id;
            $codes = RoleWriteInput::codes($in);
            $this->sync($org, $id, [], $codes);
            $this->audit($org, $actor, 'roles.create', ['role' => $in['code'], 'name' => $in['name'], 'description' => $in['description'],
                'reason' => $in['reason'], 'permissions' => $codes] + self::summary(RoleWriteInput::config($codes)));
            $response = $this->present($org, $id) + ['action' => 'create', 'users_affected' => 0, 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $keyHash, 201, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    public function update(int $org, int $actor, string $code, string $version, array $in, string $key): array
    {
        $endpoint = 'roles.update:' . $code;
        [$keyHash, $reqHash] = self::fingerprint($in, $key, $code, $version);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->claim($org, $actor, $endpoint, $keyHash, $reqHash)) {
                $this->db->commit();
                return $replay;
            }
            $r = $this->locked($org, $code);
            $id = (int) $r['id'];
            $current = array_column($this->permissions($org, $id), 'code');
            if (! hash_equals(RoleWriteInput::version((string) $r['name'], $r['description'], $current), $version)) {
                throw new UserAccessConflict('STALE_VERSION', 'El rol cambió desde que se abrió. Recarga los roles y vuelve a intentarlo.', 412);
            }
            $system = (int) $r['is_system'] === 1 || $r['code'] === RoleWriteInput::MASTER;
            if ($system && $in['name'] !== (string) $r['name']) {
                throw new UserAccessConflict('SYSTEM_ROLE_NAME', 'Es un rol del sistema: su nombre no se cambia.', 422, ['field' => 'name']);
            }
            if ($r['code'] === RoleWriteInput::MASTER && (! $in['can_edit'] || ! $in['can_manage_users'] || ! $in['sections']['usuariosRoles'])) {
                throw new UserAccessConflict('MASTER_ROLE_REQUIRED', 'Master Admin debe conservar la edición, la administración de usuarios y roles y la sección «Usuarios y roles».', 422, ['field' => 'master']);
            }
            $before = RoleWriteInput::config($current);
            $desired = RoleWriteInput::codes($in);
            $managed = RoleWriteInput::managed();
            $haveManaged = array_values(array_filter($current, static fn ($c) => isset($managed[$c])));
            sort($haveManaged, SORT_STRING);
            $nameChanged = $in['name'] !== (string) $r['name'];
            $descChanged = (string) ($in['description'] ?? '') !== (string) ($r['description'] ?? '');
            if (! $nameChanged && ! $descChanged && $haveManaged === $desired) {
                throw new UserAccessConflict('NO_CHANGES', 'No hay cambios que guardar.', 422);
            }
            if ($nameChanged) {
                $this->nameFree($org, $in['name'], $id);
            }
            if ($nameChanged || $descChanged) {
                $this->run('UPDATE roles SET name=?,description=? WHERE id=? AND organization_id=?', [$in['name'], $in['description'], $id, $org]);
            }
            [$added, $removed] = $this->sync($org, $id, $current, $desired);
            $users = $this->users($org, $id);
            $diff = ['role' => $code, 'reason' => $in['reason'], 'users_affected' => $users];
            if ($nameChanged) {
                $diff['name'] = ['before' => $r['name'], 'after' => $in['name']];
            }
            if ($descChanged) {
                $diff['description'] = ['before' => $r['description'], 'after' => $in['description']];
            }
            if ($added || $removed) {
                $diff['permissions'] = ['added' => $added, 'removed' => $removed];
                $diff['config'] = ['before' => self::summary($before), 'after' => self::summary(RoleWriteInput::config($desired))];
            }
            $this->audit($org, $actor, 'roles.update', $diff);
            $response = $this->present($org, $id) + ['action' => 'update', 'users_affected' => $users, 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $keyHash, 200, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    // ---------------------------------------------------------------- los 4 roles del diseño original

    /** Plan para aplicar los 4 roles del diseño original (solo lectura). */
    public function standardPlan(int $org): array
    {
        return $this->standardState($org, false);
    }

    /**
     * Estado y plan: qué rol existente corresponde a cada uno de los 4 (por código y luego por nombre), qué cambiaría, conflictos
     * de nombre y los demás roles (se conservan). `version` es la huella del estado que el plan describe (If-Match al aplicar).
     */
    private function standardState(int $org, bool $lock): array
    {
        $roles = $this->rows('SELECT id,code,name,description,is_system,legacy_id FROM roles WHERE organization_id=? ORDER BY id' . ($lock ? ' FOR UPDATE' : ''), [$org]);
        $codes = [];
        foreach ($this->rows('SELECT rp.role_id,p.code FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.organization_id=?', [$org]) as $r) {
            $codes[(int) $r['role_id']][] = (string) $r['code'];
        }
        $users = [];
        foreach ($this->rows('SELECT role_id,COUNT(*) AS n FROM user_roles WHERE organization_id=? GROUP BY role_id', [$org]) as $r) {
            $users[(int) $r['role_id']] = (int) $r['n'];
        }
        $managed = RoleWriteInput::managed();
        $fold = static fn ($v): string => RoleWriteInput::codeOf((string) $v);
        $standard = RoleWriteInput::standardRoles();
        $match = [];
        $by = [];
        $claimed = [];
        // 1) por código (preferido y equivalentes), 2) por nombre (sin distinguir mayúsculas ni acentos); master_admin solo por código.
        foreach ($standard as $i => $t) {
            foreach (array_merge([$t['code']], $t['alt']) as $c) {
                foreach ($roles as $r) {
                    if ($r['code'] === $c && ! isset($claimed[(int) $r['id']])) {
                        [$match[$i], $by[$i], $claimed[(int) $r['id']]] = [$r, 'code', true];
                        break 2;
                    }
                }
            }
        }
        foreach ($standard as $i => $t) {
            if (isset($match[$i]) || $t['code'] === RoleWriteInput::MASTER) {
                continue;
            }
            foreach ($roles as $r) {
                if ($r['code'] !== RoleWriteInput::MASTER && ! isset($claimed[(int) $r['id']]) && $fold($r['name']) === $fold($t['name'])) {
                    [$match[$i], $by[$i], $claimed[(int) $r['id']]] = [$r, 'name', true];
                    break;
                }
            }
        }
        $targets = [];
        $hash = [];
        $conflicts = [];
        $taken = array_column($roles, 'code');
        foreach ($standard as $i => $t) {
            $r = $match[$i] ?? null;
            if ($r === null && $t['code'] === RoleWriteInput::MASTER) {
                throw new UserAccessConflict('MASTER_ROLE_MISSING', 'No existe el rol Master Admin (master_admin) en MariaDB; no se aplicó nada.', 409);
            }
            $id = $r ? (int) $r['id'] : 0;
            $current = $id ? ($codes[$id] ?? []) : [];
            $have = array_values(array_filter($current, static fn ($c) => isset($managed[$c])));
            sort($have, SORT_STRING);
            $add = array_values(array_diff($t['codes'], $have));
            $remove = array_values(array_diff($have, $t['codes']));
            $nameChange = $r && (string) $r['name'] !== $t['name'];
            $descChange = $r && (string) ($r['description'] ?? '') !== $t['description'];
            $action = ! $r ? 'create' : (($nameChange || $descChange || $add || $remove) ? 'update' : 'none');
            if ($action === 'create' && in_array($t['code'], $taken, true)) {
                $conflicts[] = ['type' => 'code', 'target' => $t['name'], 'code' => $t['code'], 'name' => null, 'users' => 0];
            }
            $targets[] = ['key' => $t['key'], 'code' => $r ? (string) $r['code'] : $t['code'], 'action' => $action, 'matched_by' => $by[$i] ?? null,
                'name_before' => $r ? (string) $r['name'] : null, 'name' => $t['name'], 'description_before' => $r ? $r['description'] : null, 'description' => $t['description'],
                'users' => $id ? ($users[$id] ?? 0) : 0, 'imported' => $r ? $r['legacy_id'] !== null : false, 'is_system' => $r ? (bool) (int) $r['is_system'] : false,
                'config_before' => $r ? self::summary(RoleWriteInput::config($current)) + ['configured' => RoleWriteInput::config($current)['configured']] : null,
                'config' => ['sections' => array_keys(array_filter($t['sections'])), 'can_edit' => $t['can_edit'], 'can_manage_users' => $t['can_manage_users']],
                'permissions' => ['added' => $add, 'removed' => $remove]];
            $hash[] = [$t['key'], $r ? $r['code'] : null, $r ? $r['name'] : null, $r ? (string) ($r['description'] ?? '') : null, $have, $action];
        }
        $names = array_map(static fn ($t) => $fold($t['name']), $standard);
        $others = [];
        foreach ($roles as $r) {
            if (isset($claimed[(int) $r['id']])) {
                continue;
            }
            $n = (int) ($users[(int) $r['id']] ?? 0);
            $k = array_search($fold($r['name']), $names, true);
            if ($k !== false) {
                $conflicts[] = ['type' => 'name', 'target' => $standard[$k]['name'], 'code' => (string) $r['code'], 'name' => (string) $r['name'], 'users' => $n];
            }
            $cfg = RoleWriteInput::config($codes[(int) $r['id']] ?? []);
            $others[] = ['code' => (string) $r['code'], 'name' => (string) $r['name'], 'users' => $n, 'configured' => $cfg['configured'],
                'imported' => $r['legacy_id'] !== null, 'is_system' => (bool) (int) $r['is_system'], 'can_delete' => $n === 0 && $r['legacy_id'] === null && (int) $r['is_system'] !== 1];
            $hash[] = ['other', $r['code'], $r['name']];
        }
        $pending = array_values(array_filter($targets, static fn ($t) => $t['action'] !== 'none'));
        return ['version' => substr(hash('sha256', self::json($hash)), 0, 16), 'applied' => $pending === [] && $conflicts === [], 'can_apply' => $pending !== [] && $conflicts === [],
            'changes' => count($pending), 'users_affected' => array_sum(array_column($pending, 'users')), 'targets' => $targets, 'conflicts' => $conflicts, 'others' => $others];
    }

    /** Aplica los 4 roles del diseño original en una sola transacción (If-Match = versión del plan revisado). */
    public function standard(int $org, int $actor, string $version, array $in, string $key): array
    {
        $endpoint = 'roles.standard';
        [$keyHash, $reqHash] = self::fingerprint($in, $key, 'standard', $version);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->claim($org, $actor, $endpoint, $keyHash, $reqHash)) {
                $this->db->commit();
                return $replay;
            }
            $plan = $this->standardState($org, true);
            if (! hash_equals($plan['version'], $version)) {
                throw new UserAccessConflict('STALE_VERSION', 'Los roles cambiaron desde que se revisó el plan. Recarga los roles y revísalo de nuevo; no se aplicó nada.', 412);
            }
            if ($plan['conflicts']) {
                throw new UserAccessConflict('STANDARD_ROLE_CONFLICT', 'Otro rol ya usa uno de los 4 nombres (o códigos) del diseño original. Renómbralo o elimínalo en «Roles y permisos» y vuelve a aplicar; no se aplicó nada.',
                    409, ['conflicts' => $plan['conflicts']]);
            }
            if ($plan['applied']) {
                throw new UserAccessConflict('NO_CHANGES', 'Los 4 roles del diseño original ya están aplicados: no hay cambios.', 422);
            }
            $standard = RoleWriteInput::standardRoles();
            $log = [];
            foreach ($plan['targets'] as $i => $t) {
                if ($t['action'] === 'none') {
                    continue;
                }
                $want = $standard[$i];
                if ($t['action'] === 'create') {
                    $this->nameFree($org, $want['name']);
                    try {
                        $this->run('INSERT INTO roles (organization_id,code,name,description,is_system) VALUES (?,?,?,?,0)', [$org, $want['code'], $want['name'], $want['description']]);
                    } catch (mysqli_sql_exception $e) {
                        if ($e->getCode() === 1062) {
                            throw new UserAccessConflict('STANDARD_ROLE_CONFLICT', 'El código «' . $want['code'] . '» ya existe. Recarga los roles y revisa el plan; no se aplicó nada.', 409);
                        }
                        throw $e;
                    }
                    $id = (int) $this->db->insert_id;
                    [$added, $removed] = $this->sync($org, $id, [], $want['codes']);
                    $log[] = ['role' => $want['code'], 'action' => 'create', 'name' => $want['name'], 'description' => $want['description'], 'permissions' => ['added' => $added, 'removed' => $removed],
                        'config' => self::summary(RoleWriteInput::config($want['codes'])), 'users' => 0];
                    continue;
                }
                $r = $this->locked($org, $t['code']);
                $id = (int) $r['id'];
                $current = array_column($this->permissions($org, $id), 'code');
                $entry = ['role' => $t['code'], 'action' => 'update', 'matched_by' => $t['matched_by'], 'users' => $this->users($org, $id)];
                if ((string) $r['name'] !== $want['name'] || (string) ($r['description'] ?? '') !== $want['description']) {
                    if ((string) $r['name'] !== $want['name']) {
                        $this->nameFree($org, $want['name'], $id);
                        $entry['name'] = ['before' => $r['name'], 'after' => $want['name']];
                    }
                    if ((string) ($r['description'] ?? '') !== $want['description']) {
                        $entry['description'] = ['before' => $r['description'], 'after' => $want['description']];
                    }
                    $this->run('UPDATE roles SET name=?,description=? WHERE id=? AND organization_id=?', [$want['name'], $want['description'], $id, $org]);
                }
                [$added, $removed] = $this->sync($org, $id, $current, $want['codes']);
                if ($added || $removed) {
                    $entry['permissions'] = ['added' => $added, 'removed' => $removed];
                    $entry['config'] = ['before' => self::summary(RoleWriteInput::config($current)), 'after' => self::summary(RoleWriteInput::config($want['codes']))];
                }
                $log[] = $entry;
            }
            $this->audit($org, $actor, 'roles.standard', ['reason' => $in['reason'], 'roles' => $log, 'users_affected' => $plan['users_affected'],
                'others_kept' => array_column($plan['others'], 'code')]);
            $after = $this->standardState($org, false);
            $response = ['action' => 'standard', 'changed' => $log, 'users_affected' => $plan['users_affected'], 'plan' => $after, 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $keyHash, 200, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }

    public function delete(int $org, int $actor, string $code, string $version, array $in, string $key): array
    {
        $endpoint = 'roles.delete:' . $code;
        [$keyHash, $reqHash] = self::fingerprint($in, $key, $code, $version);
        $this->db->begin_transaction();
        try {
            if ($replay = $this->claim($org, $actor, $endpoint, $keyHash, $reqHash)) {
                $this->db->commit();
                return $replay;
            }
            $r = $this->locked($org, $code);
            $id = (int) $r['id'];
            $perms = $this->permissions($org, $id);
            $current = array_column($perms, 'code');
            if (! hash_equals(RoleWriteInput::version((string) $r['name'], $r['description'], $current), $version)) {
                throw new UserAccessConflict('STALE_VERSION', 'El rol cambió desde que se abrió. Recarga los roles y vuelve a intentarlo.', 412);
            }
            if ((int) $r['is_system'] === 1 || $r['code'] === RoleWriteInput::MASTER) {
                throw new UserAccessConflict('SYSTEM_ROLE', 'Es un rol del sistema: no puede eliminarse.');
            }
            if ($r['legacy_id'] !== null) {
                throw new UserAccessConflict('ROLE_IMPORTED', 'Es un rol importado del sistema anterior: se conserva para la trazabilidad y no puede eliminarse.');
            }
            $users = $this->users($org, $id);
            if ($users > 0) {
                throw new UserAccessConflict('ROLE_IN_USE', 'Rol en uso por ' . $users . ' usuario(s): los roles en uso no pueden eliminarse. Reasigna a esos usuarios primero.', 409, ['users' => $users]);
            }
            if ($in['confirm_name'] !== (string) $r['name']) {
                throw new UserAccessConflict('NAME_CONFIRMATION_MISMATCH', 'El nombre escrito no coincide con el del rol. No se eliminó.', 422, ['field' => 'confirm_name']);
            }
            $this->run('DELETE FROM role_permissions WHERE organization_id=? AND role_id=?', [$org, $id]);
            if ($this->run('DELETE FROM roles WHERE id=? AND organization_id=?', [$id, $org]) !== 1) {
                throw new RuntimeException('ROLE_DELETE_FAILED');
            }
            $this->audit($org, $actor, 'roles.delete', ['role' => $code, 'name' => $r['name'], 'description' => $r['description'], 'reason' => $in['reason'],
                'permissions_removed' => $current, 'users' => 0] + self::summary(RoleWriteInput::config($current)));
            $response = ['code' => $code, 'name' => (string) $r['name'], 'deleted' => true, 'action' => 'delete', 'replayed' => false];
            $this->finish($org, $actor, $endpoint, $keyHash, 200, $response);
            $this->db->commit();
            return $response;
        } catch (Throwable $e) {
            $this->db->rollback();
            throw $e;
        }
    }
}
