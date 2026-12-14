<?php

declare(strict_types=1);

namespace App\Libraries;

/**
 * Acceso efectivo por rol (11 dic 2026, autorizado por el usuario: «Ver y guardar en sus secciones»).
 *
 * La configuración que guarda «Roles y permisos» (Usuarios y roles, tarjeta 3) en role_permissions se APLICA en el servidor:
 *  - Ver: un usuario consulta un módulo si alguno de sus roles tiene la sección (`section.<clave>`) que lo usa.
 *  - Guardar: además necesita «Puede editar registros» (`role.edit_records`) y la sección dueña del registro.
 *  - Siguen siendo SOLO de Master Admin: Usuarios y roles (altas, accesos, roles), las firmas registradas a nombre de otra
 *    persona (OC), las revisiones independientes (R3B, revisión de constancias R3C3) y los pasos de control interno de la
 *    cotización al cliente (validar comprador, revisar, autorizar, devolver).
 *  - Master Admin conserva todo. Desde el 14 dic 2026 «Administrador» (legacy_role_admin, importado del sistema original) es un rol
 *    ADMINISTRADOR con el mismo acceso total que Master Admin («Master Admin y Administrador vienen siendo lo mismo»).
 *  - Predeterminados (14 dic 2026): Compras, Operaciones y Consulta del sistema original aplican su configuración predeterminada
 *    (RoleWriteInput::defaults) mientras no tengan una registrada; la registrada manda.
 *  - Respaldo (11 dic 2026, elegido por el usuario): cualquier OTRO rol SIN configuración registrada conserva el comportamiento
 *    anterior: ve el menú completo (src/roleAccess.mjs) y el servidor sigue reservando los módulos a Master Admin (403 con la
 *    indicación de configurarlo en Usuarios y roles → Roles y permisos).
 * Las reglas de negocio (persona distinta, versión, idempotencia, bitácora) no cambian; esto solo decide quién entra.
 */
final class ModuleAccess
{
    public const MASTER = 'master_admin';
    /** Roles administradores (acceso total): Master Admin y «Administrador» del sistema original. */
    public const ADMIN_ROLES = RoleWriteInput::ADMIN_ROLES;
    public const EDIT = 'role.edit_records';
    public const MANAGE = 'role.manage_users';

    public const DASHBOARD = 'inicioDashboard';
    public const FLOW = 'flujoProceso';
    public const CLIENTS = 'clientes';
    public const SUPPLIERS = 'proveedores';
    public const SUPPLIES = 'suministrosProveedores';
    public const CONTRACTOR = 'contratista';
    public const REQUISITION = 'solicitudRequisicion';
    public const CONTRACTOR_MGMT = 'gestionContratista';
    public const QUOTES = 'cotizacionesComparativo';
    public const PURCHASE_ORDERS = 'ordenesCompra';
    public const RECEPTION = 'recepcionEntrega';
    public const INVOICE = 'factura';
    public const SERVICES = 'serviciosOperativos';
    public const AI = 'automatizacionIA';
    public const MATRIX = 'matrizGeneral';
    public const REPORTS = 'reportes';
    public const HELP = 'ayudaInstructivo';
    public const USERS = 'usuariosRoles';
    public const SETTINGS = 'configuracion';

    /** Cualquier sección: catálogos de referencia (monedas, categorías) y logotipos, sin datos operativos sensibles. */
    public const ANY = ['*'];

    /** Lectores de los datos de requisiciones (RF1/R2): las pantallas que los consultan. */
    public const REQUISITION_READERS = [self::REQUISITION, self::MATRIX, self::REPORTS, self::DASHBOARD, self::SERVICES, self::QUOTES];

    /** @return list<string> claves válidas (las 19 secciones de «Roles y permisos»). */
    public static function sections(): array
    {
        return array_keys(RoleWriteInput::SECTIONS);
    }

    public static function isAdminRole(string $code): bool
    {
        return in_array($code, self::ADMIN_ROLES, true);
    }

    /** @param list<string> $codes códigos de rol */
    public static function hasAdminRole(array $codes): bool
    {
        return array_intersect($codes, self::ADMIN_ROLES) !== [];
    }

    /** Lista SQL de los roles administradores (constantes, sin datos del usuario): 'master_admin','legacy_role_admin'. */
    public static function adminRolesSql(): string
    {
        return "'" . implode("','", self::ADMIN_ROLES) . "'";
    }

    /**
     * Acceso efectivo a partir de los roles del usuario y de los códigos de configuración de CADA rol (registrados; sin ellos, los
     * predeterminados del sistema original).
     *
     * @param list<array{code:string}> $roles
     * @param array<string,list<string>> $codesByRole código de rol => códigos de role_permissions de ese rol
     * @return array{master:bool,sections:list<string>,can_edit:bool,can_manage_users:bool,configured:bool}
     */
    public static function compute(array $roles, array $codesByRole): array
    {
        $roleCodes = array_map('strval', array_column($roles, 'code'));
        if (self::hasAdminRole($roleCodes)) {
            return ['master' => true, 'sections' => self::sections(), 'can_edit' => true, 'can_manage_users' => true, 'configured' => true];
        }
        $codes = [];
        foreach ($roleCodes as $role) {
            array_push($codes, ...RoleWriteInput::effectiveCodes($role, $codesByRole[$role] ?? []));
        }
        $set = array_fill_keys($codes, true);
        $sections = array_values(array_filter(self::sections(), static fn (string $k): bool => isset($set['section.' . $k])));
        $configured = $sections !== [] || isset($set[self::EDIT]) || isset($set[self::MANAGE]);
        return ['master' => false, 'sections' => $sections, 'can_edit' => isset($set[self::EDIT]), 'can_manage_users' => isset($set[self::MANAGE]), 'configured' => $configured];
    }

    /** @param array<string,mixed> $actor */
    public static function isMaster(array $actor): bool
    {
        if (isset($actor['access']['master'])) {
            return (bool) $actor['access']['master'];
        }
        return self::hasAdminRole(array_map('strval', array_column($actor['roles'] ?? [], 'code')));
    }

    /**
     * @param array<string,mixed> $actor
     * @param list<string> $sections
     */
    public static function canRead(array $actor, array $sections): bool
    {
        if (self::isMaster($actor)) {
            return true;
        }
        $mine = $actor['access']['sections'] ?? [];
        if ($sections === self::ANY) {
            return $mine !== [];
        }
        return array_intersect($sections, $mine) !== [];
    }

    /**
     * @param array<string,mixed> $actor
     * @param list<string> $sections secciones dueñas del registro
     */
    public static function canWrite(array $actor, array $sections): bool
    {
        if (self::isMaster($actor)) {
            return true;
        }
        return ! empty($actor['access']['can_edit']) && self::canRead($actor, $sections);
    }

    /**
     * Motivo del rechazo (403) cuando canRead/canWrite es falso.
     *
     * @param array<string,mixed> $actor
     * @param list<string> $sections
     * @return array{0:string,1:string} [código, mensaje]
     */
    public static function denial(array $actor, array $sections, bool $write): array
    {
        if (! self::isMaster($actor) && isset($actor['access']) && empty($actor['access']['configured'])) {
            return ['FORBIDDEN', 'Tu rol aún no tiene secciones configuradas: un Master Admin puede configurarlo en Usuarios y roles → Roles y permisos.'];
        }
        if ($write && self::canRead($actor, $sections) && empty($actor['access']['can_edit'])) {
            return ['FORBIDDEN', 'Tu rol solo consulta esta sección: para guardar necesita «Puede editar registros» (Usuarios y roles → Roles y permisos).'];
        }
        return ['FORBIDDEN', 'Tu rol no tiene acceso a esta sección. Un Master Admin puede permitirla en Usuarios y roles → Roles y permisos.'];
    }

    /** Mensaje para las operaciones que siguen siendo solo de Master Admin. */
    public static function masterOnly(string $what): array
    {
        return ['FORBIDDEN', $what . ' solo la realiza un Administrador (Master Admin).'];
    }

    /** Resumen público para /auth/me (sin datos internos). */
    public static function publicView(array $access): array
    {
        return ['master' => (bool) ($access['master'] ?? false), 'sections' => array_values($access['sections'] ?? []), 'can_edit' => (bool) ($access['can_edit'] ?? false),
            'can_manage_users' => (bool) ($access['master'] ?? false), 'configured' => (bool) ($access['configured'] ?? false), 'enforced' => true];
    }
}
