<?php

declare(strict_types=1);

namespace App\Libraries;

use InvalidArgumentException;

/**
 * Usuarios y roles · alta y actualización de usuarios (9 dic 2026): validación del cuerpo multipart.
 * Campo `payload` (JSON) + archivo opcional `photo`. La contraseña que escribe el administrador se guarda con Argon2id como
 * DEFINITIVA (credential_state local_validated): la persona inicia sesión con ella, sin cambiarla ni vencimiento (11 dic 2026,
 * autorizado por el usuario: «que el usuario entre ya con la contraseña definitiva, sin usar una temporalmente»). Ya no se
 * registran contraseñas temporales desde la ficha: `password_mode` es opcional y solo admite «permanent».
 * Nunca se registra en la bitácora ni en la huella de idempotencia.
 */
final class UserWriteInput
{
    public const STATUSES = ['active', 'inactive', 'blocked'];
    /** Permisos por documento de la ficha (catálogo global `permissions`, se registran solo estos códigos). */
    public const DOC_PERMISSIONS = [
        'customer_quote.prepare' => 'Cotización al cliente: elaborar cotización',
        'customer_quote.review' => 'Cotización al cliente: revisar cotización comercial',
        'customer_quote.authorize' => 'Cotización al cliente: autorizar cotización comercial',
        'purchase_order.prepare' => 'Orden de Compra: preparar / comprar',
        'purchase_order.review' => 'Orden de Compra: revisar',
        'purchase_order.authorize' => 'Orden de Compra: autorizar',
    ];
    /** Funciones operativas declaradas en SupplyFlow (las observadas en documentos no se guardan: se leen de los documentos). */
    public const FUNCTIONS = [
        'buyer' => ['function.buyer', 'Función operativa declarada: Comprador (comprador, responsable de compras y contacto de RFQ)'],
        'preparer' => ['function.preparer', 'Función operativa declarada: Preparó / Revisó (OC y cotizaciones)'],
        'authorizer' => ['function.authorizer', 'Función operativa declarada: Autorizó (órdenes y cotizaciones)'],
    ];
    /** Acciones de la matriz de usuarios (9 dic 2026). */
    public const LIFECYCLE = ['block', 'activate', 'delete'];
    public const PHOTO_MAX = 2 * 1024 * 1024;
    public const PASSWORD_MIN = UserAccessInput::MIN_LENGTH; // sin mínimo de complejidad (11 dic 2026)
    private const KEYS = ['name', 'email', 'position', 'phone', 'company', 'role', 'status', 'access', 'password', 'password_mode', 'functions', 'perms', 'remove_photo', 'actor_password', 'reason', 'distinct_person'];
    /** Contraseña que escribe el Master Admin (11 dic 2026): siempre definitiva (local_validated); la temporal ya no se registra. */
    public const PASSWORD_MODES = ['permanent'];

    /** Todos los códigos administrados desde la ficha: código => descripción. */
    public static function managedPermissions(): array
    {
        $out = self::DOC_PERMISSIONS;
        foreach (self::FUNCTIONS as [$code, $desc]) {
            $out[$code] = $desc;
        }
        return $out;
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

    private static function flags(mixed $v, array $keys, string $field): array
    {
        if (! is_array($v) || array_is_list($v) && $v !== [] || array_diff(array_keys($v), $keys) !== [] || array_diff($keys, array_keys($v)) !== []) {
            throw new InvalidArgumentException($field);
        }
        $out = [];
        foreach ($keys as $k) {
            if (! is_bool($v[$k])) {
                throw new InvalidArgumentException($field);
            }
            $out[$k] = $v[$k];
        }
        return $out;
    }

    /**
     * @return array{name:string,email:string,normalized_email:string,position:string,phone:?string,role:string,status:string,access:bool,
     *   password:?string,password_mode:string,functions:array<string,bool>,perms:array<string,bool>,remove_photo:bool,actor_password:?string,reason:?string,distinct_person:bool}
     */
    public static function payload(mixed $raw): array
    {
        if (! is_string($raw) || $raw === '' || strlen($raw) > 16384) {
            throw new InvalidArgumentException('body');
        }
        try {
            $j = json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new InvalidArgumentException('body');
        }
        if (! is_array($j) || array_is_list($j) || array_diff(array_keys($j), self::KEYS) !== []) {
            throw new InvalidArgumentException('body');
        }
        $name = self::text($j['name'] ?? null, 'name', 3, 255);
        $email = $j['email'] ?? null;
        if (! is_string($email) || ($email = trim($email)) === '' || strlen($email) > 254 || preg_match('/[\x00-\x20\x7F]/', $email)
            || ! preg_match('//u', $email) || ! preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/uD', $email)) {
            throw new InvalidArgumentException('email');
        }
        $position = self::text($j['position'] ?? null, 'position', 1, 255);
        $phone = self::text($j['phone'] ?? null, 'phone', 1, 80, false);
        if ($phone !== null) {
            $digits = strlen((string) preg_replace('/\D/', '', $phone));
            if (! preg_match('/^[+()\d\s.-]+$/D', $phone) || $digits < 7 || $digits > 15) {
                throw new InvalidArgumentException('phone');
            }
        }
        // Empresa / contratista (U1, 10 dic 2026): ausente = no cambia; '' = «uso general» (sin empresa específica);
        // el public_id (UUID) de una empresa registrada en Contratista (contractor_companies).
        $company = $j['company'] ?? null;
        if ($company !== null && (! is_string($company) || ($company !== '' && ! preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D', $company = strtolower(trim($company)))))) {
            throw new InvalidArgumentException('company');
        }
        $role = $j['role'] ?? null;
        if (! is_string($role) || ! preg_match('/^[a-z0-9][a-z0-9_.-]{0,63}$/D', $role)) {
            throw new InvalidArgumentException('role');
        }
        if (! in_array($j['status'] ?? null, self::STATUSES, true)) {
            throw new InvalidArgumentException('status');
        }
        foreach (['access', 'remove_photo', 'distinct_person'] as $b) {
            if (array_key_exists($b, $j) && ! is_bool($j[$b])) {
                throw new InvalidArgumentException($b);
            }
        }
        if (! array_key_exists('access', $j)) {
            throw new InvalidArgumentException('access');
        }
        $password = $j['password'] ?? null;
        if ($password === '') {
            $password = null;
        }
        if ($password !== null) {
            if (! is_string($password) || ! preg_match('//u', $password) || preg_match('/[\x00-\x1F\x7F]/', $password)
                || strlen($password) > UserAccessInput::MAX_BYTES) {
                throw new InvalidArgumentException('password');
            }
        }
        // Contraseña definitiva (11 dic 2026, autorizado por el usuario): sin el campo, «permanent»; «temporary» ya no se admite.
        // Sin restricciones de complejidad (11 dic 2026): solo no vacía, ≤ 128 bytes y sin caracteres de control.
        $mode = $j['password_mode'] ?? null;
        if ($mode === null || $mode === '') {
            $mode = 'permanent';
        }
        if (! in_array($mode, self::PASSWORD_MODES, true)) {
            throw new InvalidArgumentException('password_mode');
        }
        $functions = self::flags($j['functions'] ?? null, array_keys(self::FUNCTIONS), 'functions');
        $perms = self::flags($j['perms'] ?? null, array_keys(self::DOC_PERMISSIONS), 'perms');
        // Guardado directo (10 dic 2026, autorizado por el usuario): ni la contraseña del administrador ni el motivo son
        // obligatorios. Si un cliente envía la contraseña, se verifica igual; sin motivo, el controlador registra uno automático.
        $actor = $j['actor_password'] ?? null;
        if ($actor === '') {
            $actor = null;
        }
        if ($actor !== null && (! is_string($actor) || strlen($actor) > 1024)) {
            throw new InvalidArgumentException('actor_password');
        }
        $reason = self::text($j['reason'] ?? null, 'reason', 10, 500, false);
        return [
            'name' => $name, 'email' => $email, 'normalized_email' => mb_strtolower($email, 'UTF-8'), 'position' => $position, 'phone' => $phone, 'company' => $company,
            'role' => $role, 'status' => $j['status'], 'access' => $j['access'], 'password' => $password, 'password_mode' => $mode, 'functions' => $functions, 'perms' => $perms,
            'remove_photo' => (bool) ($j['remove_photo'] ?? false), 'actor_password' => $actor, 'reason' => $reason, 'distinct_person' => (bool) ($j['distinct_person'] ?? false),
        ];
    }

    /**
     * BLOQUEAR / ACTIVAR / ELIMINAR desde la matriz (9 dic 2026): cuerpo JSON {action, reason, actor_password, confirm_email}.
     * El correo de confirmación solo se admite (y se exige) al eliminar.
     * @return array{action:string,reason:string,actor_password:string,confirm_email:?string}
     */
    public static function status(mixed $raw): array
    {
        if (! is_string($raw) || $raw === '' || strlen($raw) > 8192) {
            throw new InvalidArgumentException('body');
        }
        try {
            $j = json_decode($raw, true, 4, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new InvalidArgumentException('body');
        }
        if (! is_array($j) || array_is_list($j) || array_diff(array_keys($j), ['action', 'reason', 'actor_password', 'confirm_email']) !== []) {
            throw new InvalidArgumentException('body');
        }
        $action = $j['action'] ?? null;
        if (! in_array($action, self::LIFECYCLE, true)) {
            throw new InvalidArgumentException('action');
        }
        $reason = self::text($j['reason'] ?? null, 'reason', 10, 500);
        $actor = $j['actor_password'] ?? null;
        if (! is_string($actor) || $actor === '' || strlen($actor) > 1024) {
            throw new InvalidArgumentException('actor_password');
        }
        $confirm = $j['confirm_email'] ?? null;
        if ($action === 'delete') {
            if (! is_string($confirm) || ($confirm = trim($confirm)) === '' || strlen($confirm) > 254 || ! preg_match('//u', $confirm) || preg_match('/[\x00-\x1F\x7F]/', $confirm)) {
                throw new InvalidArgumentException('confirm_email');
            }
            $confirm = mb_strtolower($confirm, 'UTF-8');
        } elseif ($confirm !== null) {
            throw new InvalidArgumentException('confirm_email');
        }
        return ['action' => $action, 'reason' => $reason, 'actor_password' => $actor, 'confirm_email' => $confirm];
    }

    /**
     * Fotografía: PNG, JPEG o WebP reconocida por su contenido (no por el nombre ni por el tipo declarado), ≤ 2 MB y legible como imagen.
     * @return array{bytes:string,size:int,sha256:string,mime:string,name:string,width:int,height:int}
     */
    public static function photo(string $bytes, string $name): array
    {
        $size = strlen($bytes);
        if ($size === 0) {
            throw new InvalidArgumentException('photo_empty');
        }
        if ($size > self::PHOTO_MAX) {
            throw new InvalidArgumentException('photo_size');
        }
        $mime = str_starts_with($bytes, "\x89PNG\r\n\x1a\n") ? 'image/png'
            : (str_starts_with($bytes, "\xFF\xD8\xFF") ? 'image/jpeg'
                : (strlen($bytes) >= 12 && substr($bytes, 0, 4) === 'RIFF' && substr($bytes, 8, 4) === 'WEBP' ? 'image/webp' : null));
        if ($mime === null) {
            throw new InvalidArgumentException('photo_type');
        }
        $info = @getimagesizefromstring($bytes);
        if (! is_array($info) || ($info['mime'] ?? '') !== $mime || (int) $info[0] < 16 || (int) $info[1] < 16 || (int) $info[0] > 8000 || (int) $info[1] > 8000) {
            throw new InvalidArgumentException('photo_type');
        }
        $clean = trim((string) preg_replace('/[\x00-\x1F\x7F\/\\\\]+/', '', basename(str_replace('\\', '/', $name))));
        return ['bytes' => $bytes, 'size' => $size, 'sha256' => hash('sha256', $bytes), 'mime' => $mime, 'name' => mb_substr($clean !== '' ? $clean : 'fotografia', 0, 255),
            'width' => (int) $info[0], 'height' => (int) $info[1]];
    }

    /** Mensaje en español de un campo rechazado. */
    public static function message(string $field): string
    {
        return [
            'body' => 'Datos no válidos.',
            'name' => 'Indica el nombre completo (3 a 255 caracteres).',
            'email' => 'Correo inválido (ej. nombre@grupogerez.com).',
            'position' => 'Indica el puesto de trabajo (máximo 255 caracteres).',
            'phone' => 'Teléfono inválido (7 a 15 dígitos; se permiten +, espacios, guiones y paréntesis).',
            'company' => 'Selecciona una empresa / contratista registrada o «uso general».',
            'role' => 'Selecciona el rol de acceso.',
            'status' => 'Selecciona el estatus.',
            'access' => 'Indica si la persona tendrá acceso al sistema.',
            'password' => 'La contraseña admite como máximo 128 caracteres y no puede contener caracteres de control.',
            'password_mode' => 'La contraseña temporal ya no se registra: escribe la contraseña definitiva con la que entrará la persona.',
            'functions' => 'Funciones operativas no válidas.',
            'perms' => 'Permisos por documento no válidos.',
            'remove_photo' => 'Datos no válidos.',
            'distinct_person' => 'Datos no válidos.',
            'actor_password' => 'Escribe tu contraseña para confirmar.',
            'reason' => 'Escribe el motivo (10 a 500 caracteres).',
            'action' => 'Acción no válida: se admite bloquear, activar o eliminar.',
            'confirm_email' => 'Escribe el correo exacto del usuario para confirmar la eliminación.',
            'photo_empty' => 'El archivo de la fotografía está vacío.',
            'photo_size' => 'La fotografía no debe exceder 2 MB.',
            'photo_type' => 'La fotografía debe ser una imagen PNG, JPG o WebP válida (mínimo 16×16 píxeles).',
            'photo' => 'No se recibió la fotografía completa. Vuelve a elegir el archivo.',
        ][$field] ?? 'Datos no válidos.';
    }
}
