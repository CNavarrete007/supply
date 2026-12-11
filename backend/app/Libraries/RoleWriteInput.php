<?php

declare(strict_types=1);

namespace App\Libraries;

use InvalidArgumentException;
use Normalizer;

/**
 * Usuarios y roles · guardar, editar y eliminar roles (autorizado por el usuario el 10 dic 2026): validación de los cuerpos JSON
 * y forma pública de un rol (la usan la lectura GET /roles con la cuenta API y la escritura con la cuenta useradmin).
 *
 * La configuración del rol del diseño original (secciones permitidas, «puede editar registros», «puede administrar usuarios y
 * roles») se guarda SIN migración como filas de role_permissions sobre códigos fijos del catálogo global `permissions`:
 * `section.<clave>` (19 secciones) y `role.edit_records` / `role.manage_users`. Otros códigos que un rol ya tenga (por ejemplo,
 * importados) se conservan intactos. Desde el 11 dic 2026 el servidor APLICA esta configuración (ModuleAccess); un rol sin
 * configuración conserva el comportamiento anterior (menú completo, módulos reservados a Master Admin).
 *
 * Los 4 roles del diseño original (Apps Script: Administrador, Compras, Operaciones y Consulta, con sus secciones y casillas) se
 * aplican de una vez con POST api/v1/roles/standard/apply (STANDARD, abajo; autorizado por el usuario el 11 dic 2026: «Renombrar
 * y crear»): Master Admin pasa a llamarse «Administrador» y «Comprador» (buyer) «Compras», conservando su código y sus usuarios.
 *
 * `roles` no tiene columna de versión: la versión es una huella del contenido (nombre, descripción y códigos de role_permissions).
 */
final class RoleWriteInput
{
    /** Las 19 secciones del diseño (misma clave y orden que src/views/usersRoles/model.mjs). */
    public const SECTIONS = [
        'inicioDashboard' => 'Inicio y Dashboard', 'flujoProceso' => 'Flujo del Proceso', 'clientes' => 'Clientes', 'proveedores' => 'Proveedores',
        'suministrosProveedores' => 'Suministros de proveedores', 'contratista' => 'Contratista', 'solicitudRequisicion' => 'Solicitud / Requisición',
        'gestionContratista' => 'Gestión del Contratista', 'cotizacionesComparativo' => 'Cotizaciones y Comparativo', 'ordenesCompra' => 'Órdenes de Compra',
        'recepcionEntrega' => 'Recepción y Entrega', 'factura' => 'Factura', 'serviciosOperativos' => 'Servicios Operativos',
        'automatizacionIA' => 'Automatización con IA', 'matrizGeneral' => 'Matriz General', 'reportes' => 'Reportes',
        'ayudaInstructivo' => 'Ayuda e Instructivo', 'usuariosRoles' => 'Usuarios y roles', 'configuracion' => 'Configuración',
    ];
    public const EDIT = 'role.edit_records';
    public const MANAGE = 'role.manage_users';
    public const MASTER = 'master_admin';
    private const KEYS = ['name', 'description', 'can_edit', 'can_manage_users', 'sections', 'reason', 'actor_password'];

    /**
     * Los 4 roles del diseño original (capturas del sistema Apps Script compartidas por el usuario el 11 dic 2026).
     * `code`: código preferido (se conserva el del rol existente; un rol nuevo se crea con él); `alt`: otros códigos equivalentes;
     * `except` / `only`: secciones excluidas o únicas permitidas.
     */
    public const STANDARD = [
        ['key' => 'administrador', 'code' => self::MASTER, 'alt' => [], 'name' => 'Administrador',
            'description' => 'Acceso total al sistema, configuración, usuarios y roles.', 'can_edit' => true, 'can_manage_users' => true, 'except' => []],
        ['key' => 'compras', 'code' => 'buyer', 'alt' => ['compras'], 'name' => 'Compras',
            'description' => 'Gestiona clientes, proveedores, cotizaciones, órdenes y seguimiento de compras.', 'can_edit' => true, 'can_manage_users' => false,
            'except' => ['usuariosRoles', 'configuracion']],
        ['key' => 'operaciones', 'code' => 'operaciones', 'alt' => [], 'name' => 'Operaciones',
            'description' => 'Gestiona requisiciones, validación, recepción, entrega y trazabilidad operativa.', 'can_edit' => true, 'can_manage_users' => false,
            'only' => ['inicioDashboard', 'flujoProceso', 'clientes', 'solicitudRequisicion', 'gestionContratista', 'recepcionEntrega', 'factura',
                'serviciosOperativos', 'matrizGeneral', 'reportes', 'ayudaInstructivo']],
        ['key' => 'consulta', 'code' => 'consulta', 'alt' => [], 'name' => 'Consulta',
            'description' => 'Consulta información y reportes sin modificar registros.', 'can_edit' => false, 'can_manage_users' => false,
            'except' => ['usuariosRoles', 'configuracion']],
    ];

    /** Los 4 roles del diseño original con sus 19 secciones como booleanos y sus códigos administrados. */
    public static function standardRoles(): array
    {
        $out = [];
        foreach (self::STANDARD as $t) {
            $sections = [];
            foreach (array_keys(self::SECTIONS) as $k) {
                $sections[$k] = isset($t['only']) ? in_array($k, $t['only'], true) : ! in_array($k, $t['except'], true);
            }
            $t['sections'] = $sections;
            $t['codes'] = self::codes($t);
            unset($t['only'], $t['except']);
            $out[] = $t;
        }
        return $out;
    }

    /**
     * Aplicar los 4 roles: {reason, actor_password}.
     * @return array{reason:string,actor_password:string}
     */
    public static function standardPayload(mixed $raw): array
    {
        $j = self::decode($raw, 4096, ['reason', 'actor_password']);
        $reason = self::text($j['reason'] ?? null, 'reason', 10, 500);
        return ['reason' => $reason, 'actor_password' => self::actor($j['actor_password'] ?? null)];
    }

    /** Códigos administrados de la configuración de un rol: código => descripción (se registran en `permissions` al usarse). */
    public static function managed(): array
    {
        $out = [];
        foreach (self::SECTIONS as $k => $label) {
            $out['section.' . $k] = 'Rol: sección permitida «' . $label . '»';
        }
        $out[self::EDIT] = 'Rol: puede crear, editar, seleccionar, continuar y eliminar registros';
        $out[self::MANAGE] = 'Rol: puede administrar usuarios y roles';
        return $out;
    }

    /** Código del rol derivado del nombre (igual que roleCodeOf en roleForm.mjs): «Compras Norte» → compras_norte. */
    public static function codeOf(string $name): string
    {
        $s = Normalizer::normalize(trim($name), Normalizer::FORM_D);
        $s = mb_strtolower(preg_replace('/[\x{0300}-\x{036F}]+/u', '', is_string($s) ? $s : '') ?? '', 'UTF-8');
        $s = trim((string) preg_replace('/[^a-z0-9]+/', '_', $s), '_');
        return substr($s, 0, 64);
    }

    /** Huella de versión: SHA-256 de nombre, descripción y códigos (ordenados) de role_permissions; 16 hex. */
    public static function version(string $name, ?string $description, array $codes): string
    {
        sort($codes, SORT_STRING);
        return substr(hash('sha256', json_encode([$name, (string) ($description ?? ''), array_values($codes)], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)), 0, 16);
    }

    /** Configuración registrada a partir de los códigos del rol. */
    public static function config(array $codes): array
    {
        $set = array_fill_keys($codes, true);
        $sections = [];
        foreach (array_keys(self::SECTIONS) as $k) {
            $sections[$k] = isset($set['section.' . $k]);
        }
        return ['configured' => (bool) array_intersect_key($set, self::managed()), 'can_edit' => isset($set[self::EDIT]),
            'can_manage_users' => isset($set[self::MANAGE]), 'sections' => $sections];
    }

    /** Códigos administrados que corresponden a una configuración validada. */
    public static function codes(array $in): array
    {
        $codes = [];
        foreach ($in['sections'] as $k => $on) {
            if ($on) {
                $codes[] = 'section.' . $k;
            }
        }
        if ($in['can_edit']) {
            $codes[] = self::EDIT;
        }
        if ($in['can_manage_users']) {
            $codes[] = self::MANAGE;
        }
        sort($codes, SORT_STRING);
        return $codes;
    }

    /** Forma pública de un rol (GET /roles y respuestas de escritura). */
    public static function shape(array $r, array $permissions, int $users): array
    {
        $codes = array_column($permissions, 'code');
        $cfg = self::config($codes);
        return ['code' => (string) $r['code'], 'name' => (string) $r['name'], 'users' => $users, 'description' => $r['description'],
            'is_system' => (bool) (int) $r['is_system'], 'imported' => $r['legacy_id'] !== null, 'permissions' => $permissions,
            'version' => self::version((string) $r['name'], $r['description'], $codes), 'configured' => $cfg['configured'],
            'config' => ['can_edit' => $cfg['can_edit'], 'can_manage_users' => $cfg['can_manage_users'], 'sections' => $cfg['sections']]];
    }

    private static function decode(mixed $raw, int $max, array $keys): array
    {
        if (! is_string($raw) || $raw === '' || strlen($raw) > $max) {
            throw new InvalidArgumentException('body');
        }
        try {
            $j = json_decode($raw, true, 4, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new InvalidArgumentException('body');
        }
        if (! is_array($j) || array_is_list($j) || array_diff(array_keys($j), $keys) !== []) {
            throw new InvalidArgumentException('body');
        }
        return $j;
    }

    private static function text(mixed $v, string $field, int $min, int $max, bool $required = true): ?string
    {
        if ($v === null || $v === '') {
            if ($required) {
                throw new InvalidArgumentException($field);
            }
            return null;
        }
        if (! is_string($v) || ! preg_match('//u', $v)) {
            throw new InvalidArgumentException($field);
        }
        $v = trim(preg_replace('/\s+/u', ' ', $v) ?? '');
        if ($v === '') {
            if ($required) {
                throw new InvalidArgumentException($field);
            }
            return null;
        }
        $len = mb_strlen($v);
        if ($len < $min || $len > $max || preg_match('/[\x00-\x1F\x7F]/', $v)) {
            throw new InvalidArgumentException($field);
        }
        return $v;
    }

    private static function actor(mixed $v): string
    {
        if (! is_string($v) || $v === '' || strlen($v) > 1024) {
            throw new InvalidArgumentException('actor_password');
        }
        return $v;
    }

    /**
     * Crear o editar: {name, description, can_edit, can_manage_users, sections{19 claves booleanas}, reason, actor_password}.
     * @return array{name:string,code:string,description:?string,can_edit:bool,can_manage_users:bool,sections:array<string,bool>,reason:string,actor_password:string}
     */
    public static function payload(mixed $raw): array
    {
        $j = self::decode($raw, 8192, self::KEYS);
        $name = self::text($j['name'] ?? null, 'name', 3, 128);
        $code = self::codeOf($name);
        if (strlen($code) < 3) {
            throw new InvalidArgumentException('name_code');
        }
        $description = self::text($j['description'] ?? null, 'description', 1, 500, false);
        foreach (['can_edit', 'can_manage_users'] as $k) {
            if (! is_bool($j[$k] ?? null)) {
                throw new InvalidArgumentException('flags');
            }
        }
        $s = $j['sections'] ?? null;
        $keys = array_keys(self::SECTIONS);
        if (! is_array($s) || array_is_list($s) || array_diff(array_keys($s), $keys) !== [] || array_diff($keys, array_keys($s)) !== []) {
            throw new InvalidArgumentException('sections');
        }
        $sections = [];
        foreach ($keys as $k) {
            if (! is_bool($s[$k])) {
                throw new InvalidArgumentException('sections');
            }
            $sections[$k] = $s[$k];
        }
        if (! in_array(true, $sections, true)) {
            throw new InvalidArgumentException('sections_none');
        }
        if ($j['can_manage_users'] && ! $sections['usuariosRoles']) {
            throw new InvalidArgumentException('sections_users');
        }
        $reason = self::text($j['reason'] ?? null, 'reason', 10, 500);
        return ['name' => $name, 'code' => $code, 'description' => $description, 'can_edit' => $j['can_edit'], 'can_manage_users' => $j['can_manage_users'],
            'sections' => $sections, 'reason' => $reason, 'actor_password' => self::actor($j['actor_password'] ?? null)];
    }

    /**
     * Eliminar: {reason, actor_password, confirm_name} (nombre exacto del rol).
     * @return array{reason:string,actor_password:string,confirm_name:string}
     */
    public static function deletion(mixed $raw): array
    {
        $j = self::decode($raw, 4096, ['reason', 'actor_password', 'confirm_name']);
        $confirm = $j['confirm_name'] ?? null;
        if (! is_string($confirm) || ($confirm = trim($confirm)) === '' || mb_strlen($confirm) > 128 || ! preg_match('//u', $confirm) || preg_match('/[\x00-\x1F\x7F]/', $confirm)) {
            throw new InvalidArgumentException('confirm_name');
        }
        $reason = self::text($j['reason'] ?? null, 'reason', 10, 500);
        return ['reason' => $reason, 'actor_password' => self::actor($j['actor_password'] ?? null), 'confirm_name' => $confirm];
    }

    /** Campo del formulario al que corresponde un error de validación. */
    public static function field(string $error): string
    {
        return ['name_code' => 'name', 'flags' => 'flags', 'sections_none' => 'sections', 'sections_users' => 'sections'][$error] ?? $error;
    }

    public static function message(string $error): string
    {
        return [
            'body' => 'Datos no válidos.',
            'name' => 'Indica el nombre del rol (3 a 128 caracteres).',
            'name_code' => 'El nombre debe contener letras o números para generar el código del rol.',
            'description' => 'La descripción admite hasta 500 caracteres.',
            'flags' => 'Indica si el rol puede editar registros y administrar usuarios y roles.',
            'sections' => 'Secciones no válidas.',
            'sections_none' => 'Selecciona al menos una sección permitida.',
            'sections_users' => 'Para administrar usuarios y roles, permite la sección «Usuarios y roles».',
            'reason' => 'Escribe el motivo (10 a 500 caracteres).',
            'actor_password' => 'Escribe tu contraseña para confirmar.',
            'confirm_name' => 'Escribe el nombre exacto del rol para confirmar la eliminación.',
        ][$error] ?? 'Datos no válidos.';
    }
}
