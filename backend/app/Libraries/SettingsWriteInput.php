<?php

declare(strict_types=1);

namespace App\Libraries;

use InvalidArgumentException;

/**
 * Configuración · validación de las cinco pestañas que se guardan en MariaDB (autorizado por el usuario el 14 dic 2026:
 * «ayudame a autorizar en mi pc guardar los datos en MariaDB»). Reglas del servidor; la pantalla aplica las mismas
 * (src/views/settings/settingsModel.mjs). Cada pestaña escribe solo las claves del sistema original que muestra, dentro de su
 * grupo de organization_settings; el resto del grupo se conserva tal cual.
 * Las excepciones llevan el nombre del campo (InvalidArgumentException::getMessage) y self::message() da el texto.
 */
final class SettingsWriteInput
{
    /** Pestaña → grupos de organization_settings que escribe (y con los que se calcula su versión). */
    public const SECTIONS = [
        'identity' => ['legacy_branding', 'legacy_localization', 'legacy_organization'],
        'parameters' => ['legacy_purchasing'],
        'approvals' => ['legacy_quote_policy'],
        'conditions' => ['legacy_quote_conditions'],
        'email' => ['legacy_email'],
    ];
    public const LANGS = ['es', 'en'];
    public const EMAIL_LANGS = ['es', 'en', 'document'];
    public const MAX_CONDITIONS = 8;
    public const LOGO_MAX = 2097152;
    /** Límite diario de destinatarios (pestaña 5, «Consultar cuota disponible»): rango admitido al guardarlo. */
    public const DAILY_LIMIT_MAX = 10000;
    private const BOOLS = ['internal_enabled', 'cc_buyer', 'cc_admin', 'client_enabled', 'req_created', 'process_updates', 'quote_client', 'delivery', 'invoice'];
    private const MESSAGES = [
        'payload' => 'Envía los datos de la pestaña en el formato esperado.',
        'system_name' => 'Captura el nombre mostrado en el sistema (hasta 120 caracteres, sin caracteres de control).',
        'slogan' => 'El texto inferior admite hasta 160 caracteres, sin caracteres de control.',
        'company' => 'Captura el nombre de la empresa contratista (hasta 255 caracteres, sin caracteres de control).',
        'document_language' => 'Selecciona el idioma predeterminado (Español o English).',
        'client_document_language' => 'Selecciona el idioma de los documentos para clientes (Español o English).',
        'supplier_document_language' => 'Selecciona el idioma de los documentos para proveedores (Español o English).',
        'logo' => 'Indica qué hacer con el logotipo: conservarlo, reemplazarlo con una imagen o eliminarlo.',
        'logo_file' => 'El logotipo debe ser una imagen PNG, JPEG o WebP válida de hasta 4096 × 4096 píxeles.',
        'logo_size' => 'El logotipo excede el límite de 2 MiB.',
        'currency' => 'Selecciona una moneda registrada en el sistema.',
        'req_prefix' => 'Prefijo requisición: de 1 a 12 caracteres en mayúsculas, números o guion.',
        'po_prefix' => 'Prefijo Orden de Compra: de 1 a 12 caracteres en mayúsculas, números o guion.',
        'alert_days' => 'Los días de alerta deben ser un entero entre 0 y 365.',
        'min_quotes' => 'Las cotizaciones mínimas deben ser un entero entre 1 y 10.',
        'tax_pct' => 'El IVA debe ser un porcentaje entre 0 y 100 con hasta 2 decimales.',
        'enabled' => 'Indica si se aplica la regla por monto.',
        'item_limit' => 'El límite por artículo debe ser mayor a cero, sin separadores y con hasta 2 decimales.',
        'total_limit' => 'El límite total de cotización debe ser mayor a cero, sin separadores y con hasta 2 decimales.',
        'conditions' => 'Se permiten hasta 8 condiciones, cada una con texto en español y en inglés de hasta 500 caracteres.',
        'sender_name' => 'Captura el nombre del remitente (hasta 120 caracteres).',
        'reply_to' => 'Captura un correo válido para responder o déjalo vacío.',
        'client_language' => 'Selecciona el idioma de los correos al cliente.',
        'max_recipients' => 'El máximo de destinatarios debe ser un entero entre 1 y 50.',
        'daily_limit' => 'El límite diario de destinatarios debe ser un entero entre 1 y 10,000.',
    ];

    public static function message(string $field): string
    {
        return self::MESSAGES[$field] ?? (str_starts_with($field, 'conditions') ? self::MESSAGES['conditions'] : 'Revisa los datos capturados.');
    }

    /**
     * Versión de una pestaña: huella de los grupos tal como están guardados (texto JSON exacto, o ausente) y, en la pestaña de
     * aprobaciones, de la última versión de la política de cotización al cliente. La lectura (cuenta API) y el guardado
     * (cuenta settingswrite) la calculan igual: If-Match la compara para no sobrescribir cambios de otra sesión.
     * @param array<string,?string> $raw grupo → settings_json guardado (null si no existe)
     */
    public static function fingerprint(string $section, array $raw, int $policyVersion = 0): string
    {
        $parts = [$section];
        foreach (self::SECTIONS[$section] as $group) {
            $parts[] = $group . '=' . (array_key_exists($group, $raw) && $raw[$group] !== null ? $raw[$group] : "\0");
        }
        if ($section === 'approvals') {
            $parts[] = 'policy=' . $policyVersion;
        }
        return substr(hash('sha256', implode("\x1e", $parts)), 0, 32);
    }

    private static function text(array $j, string $k, int $max, bool $required, bool $multiline = false): string
    {
        $v = $j[$k] ?? '';
        if (! is_string($v)) {
            throw new InvalidArgumentException($k);
        }
        $v = trim(str_replace("\r\n", "\n", $v));
        $bad = $multiline ? '/[\x00-\x08\x0B-\x1F\x7F]/' : '/[\x00-\x1F\x7F]/';
        if (($required && $v === '') || mb_strlen($v, 'UTF-8') > $max || preg_match($bad, $v) === 1 || ! mb_check_encoding($v, 'UTF-8')) {
            throw new InvalidArgumentException($k);
        }
        return $v;
    }

    private static function choice(array $j, string $k, array $allowed): string
    {
        $v = $j[$k] ?? null;
        if (! is_string($v) || ! in_array($v, $allowed, true)) {
            throw new InvalidArgumentException($k);
        }
        return $v;
    }

    private static function int(array $j, string $k, int $min, int $max, int $digits = 4): int
    {
        $v = $j[$k] ?? null;
        if (is_string($v) && preg_match('/^\d{1,' . $digits . '}$/D', trim($v)) === 1) {
            $v = (int) trim($v);
        }
        if (! is_int($v) || $v < $min || $v > $max) {
            throw new InvalidArgumentException($k);
        }
        return $v;
    }

    /** Importe o porcentaje con hasta 2 decimales, como texto (sin separadores) o número. */
    private static function decimal(array $j, string $k, int $digits, float $min, float $max, bool $positive): float
    {
        $v = $j[$k] ?? null;
        $s = is_int($v) || is_float($v) ? (is_float($v) ? rtrim(rtrim(sprintf('%.6F', $v), '0'), '.') : (string) $v) : (is_string($v) ? trim($v) : '');
        if (preg_match('/^\d{1,' . $digits . '}(\.\d{1,2})?$/D', $s) !== 1) {
            throw new InvalidArgumentException($k);
        }
        $f = (float) $s;
        if ($f < $min || $f > $max || ($positive && $f <= 0)) {
            throw new InvalidArgumentException($k);
        }
        return $f;
    }

    private static function only(array $j, array $keys): void
    {
        if (array_is_list($j) && $j !== [] || array_diff(array_keys($j), $keys) !== []) {
            throw new InvalidArgumentException('payload');
        }
    }

    /** @return array<string,mixed> */
    public static function identity(mixed $j): array
    {
        if (! is_array($j)) {
            throw new InvalidArgumentException('payload');
        }
        self::only($j, ['system_name', 'slogan', 'company', 'document_language', 'client_document_language', 'supplier_document_language', 'logo']);
        $logo = $j['logo'] ?? 'keep';
        if (! in_array($logo, ['keep', 'replace', 'remove'], true)) {
            throw new InvalidArgumentException('logo');
        }
        return [
            'system_name' => self::text($j, 'system_name', 120, true), 'slogan' => self::text($j, 'slogan', 160, false), 'company' => self::text($j, 'company', 255, true),
            'document_language' => self::choice($j, 'document_language', self::LANGS), 'client_document_language' => self::choice($j, 'client_document_language', self::LANGS),
            'supplier_document_language' => self::choice($j, 'supplier_document_language', self::LANGS), 'logo' => $logo,
        ];
    }

    /** Imagen del logotipo (≤ 2 MiB; PNG, JPEG o WebP reconocidos por su contenido). @return array{bytes:string,mime:string,ext:string,size:int,sha256:string} */
    public static function logo(string $bytes): array
    {
        if (strlen($bytes) > self::LOGO_MAX) {
            throw new InvalidArgumentException('logo_size');
        }
        $info = $bytes !== '' ? ClientInput::image($bytes) : null;
        if (! $info) {
            throw new InvalidArgumentException('logo_file');
        }
        return ['bytes' => $bytes, 'mime' => $info['mime'], 'ext' => $info['ext'], 'size' => strlen($bytes), 'sha256' => hash('sha256', $bytes)];
    }

    /** @param list<string> $currencies códigos registrados en MariaDB */
    public static function parameters(mixed $j, array $currencies): array
    {
        if (! is_array($j)) {
            throw new InvalidArgumentException('payload');
        }
        self::only($j, ['currency', 'req_prefix', 'po_prefix', 'alert_days', 'min_quotes', 'tax_pct']);
        $out = ['currency' => self::choice($j, 'currency', $currencies)];
        foreach (['req_prefix', 'po_prefix'] as $k) {
            $v = is_string($j[$k] ?? null) ? trim($j[$k]) : '';
            if (preg_match('/^[A-Z0-9][A-Z0-9-]{0,11}$/D', $v) !== 1) {
                throw new InvalidArgumentException($k);
            }
            $out[$k] = $v;
        }
        return $out + ['alert_days' => self::int($j, 'alert_days', 0, 365), 'min_quotes' => self::int($j, 'min_quotes', 1, 10), 'tax_pct' => self::decimal($j, 'tax_pct', 3, 0, 100, false)];
    }

    /** @param list<string> $currencies */
    public static function approvals(mixed $j, array $currencies): array
    {
        if (! is_array($j)) {
            throw new InvalidArgumentException('payload');
        }
        self::only($j, ['enabled', 'currency', 'item_limit', 'total_limit']);
        if (! is_bool($j['enabled'] ?? null)) {
            throw new InvalidArgumentException('enabled');
        }
        return ['enabled' => $j['enabled'], 'currency' => self::choice($j, 'currency', $currencies),
            'item_limit' => self::decimal($j, 'item_limit', 14, 0, 1e15, true), 'total_limit' => self::decimal($j, 'total_limit', 14, 0, 1e15, true)];
    }

    /** @return list<array{active:bool,es:string,en:string}> */
    public static function conditions(mixed $j): array
    {
        if (! is_array($j)) {
            throw new InvalidArgumentException('payload');
        }
        self::only($j, ['conditions']);
        $list = $j['conditions'] ?? null;
        if (! is_array($list) || ! array_is_list($list) || count($list) > self::MAX_CONDITIONS) {
            throw new InvalidArgumentException('conditions');
        }
        $out = [];
        foreach ($list as $i => $c) {
            if (! is_array($c) || array_diff(array_keys($c), ['active', 'es', 'en']) !== [] || ! is_bool($c['active'] ?? null)) {
                throw new InvalidArgumentException('conditions.' . $i);
            }
            try {
                $out[] = ['active' => $c['active'], 'es' => self::text($c, 'es', 500, true, true), 'en' => self::text($c, 'en', 500, true, true)];
            } catch (InvalidArgumentException) {
                throw new InvalidArgumentException('conditions.' . $i);
            }
        }
        return $out;
    }

    public static function email(mixed $j): array
    {
        if (! is_array($j)) {
            throw new InvalidArgumentException('payload');
        }
        self::only($j, [...self::BOOLS, 'sender_name', 'reply_to', 'client_language', 'max_recipients', 'daily_limit']);
        $out = [];
        foreach (self::BOOLS as $k) {
            if (! is_bool($j[$k] ?? null)) {
                throw new InvalidArgumentException('payload');
            }
            $out[$k] = $j[$k];
        }
        $reply = self::text($j, 'reply_to', 254, false);
        if ($reply !== '' && preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]+$/uD', $reply) !== 1) {
            throw new InvalidArgumentException('reply_to');
        }
        return $out + ['sender_name' => self::text($j, 'sender_name', 120, true), 'reply_to' => $reply,
            'client_language' => self::choice($j, 'client_language', self::EMAIL_LANGS), 'max_recipients' => self::int($j, 'max_recipients', 1, 50),
            // Límite diario de destinatarios (pedido del usuario, 14 dic 2026: «Haz que el límite se guarde en la pestaña 5»).
            // Ausente = sin cambio (una pantalla anterior no lo envía).
            'daily_limit' => array_key_exists('daily_limit', $j) ? self::int($j, 'daily_limit', 1, self::DAILY_LIMIT_MAX, 5) : null];
    }
}
