<?php

declare(strict_types=1);

namespace App\Libraries;

use InvalidArgumentException;

/**
 * Campana · validación de entrada (17 dic 2026). Aviso propio: {"title", "message"?, "kind"?}; marcar como leídas: {"ids": [...]}
 * o {"all": true}. Lanza InvalidArgumentException con el nombre del campo inválido.
 */
final class NotificationWriteInput
{
    public const TITLE_MAX = 160;
    public const MESSAGE_MAX = 2000;
    private const MESSAGES = [
        'body' => 'El aviso no tiene un formato válido.',
        'title' => 'El título del aviso es obligatorio (máximo 160 caracteres, sin caracteres de control).',
        'message' => 'El texto del aviso admite hasta 2,000 caracteres sin caracteres de control.',
        'kind' => 'El tipo de aviso debe ser info, success, warning o error.',
        'ids' => 'Indica las notificaciones a marcar (hasta 100 identificadores) o «all»: true.',
    ];

    public static function message(string $field): string
    {
        return self::MESSAGES[$field] ?? self::MESSAGES['body'];
    }

    private static function text(mixed $v, string $field, int $max, bool $required, bool $multiline): ?string
    {
        if ($v === null && ! $required) {
            return null;
        }
        if (! is_string($v) || ! mb_check_encoding($v, 'UTF-8')) {
            throw new InvalidArgumentException($field);
        }
        $v = trim(str_replace("\r\n", "\n", $v));
        $control = $multiline ? '/[\x00-\x08\x0B-\x1F\x7F]/u' : '/[\x00-\x1F\x7F]/u';
        if (preg_match($control, $v) === 1 || mb_strlen($v) > $max || ($required && $v === '')) {
            throw new InvalidArgumentException($field);
        }
        return $v === '' ? null : $v;
    }

    /** @return array{title:string,message:?string,kind:string} */
    public static function notice(mixed $j): array
    {
        if (! is_array($j) || ($j !== [] && array_is_list($j)) || array_diff(array_keys($j), ['title', 'message', 'kind']) !== []) {
            throw new InvalidArgumentException('body');
        }
        $kind = $j['kind'] ?? 'info';
        if (! is_string($kind) || ! in_array($kind, NotificationWriteRepository::KINDS, true)) {
            throw new InvalidArgumentException('kind');
        }
        return [
            'title' => (string) self::text($j['title'] ?? null, 'title', self::TITLE_MAX, true, false),
            'message' => self::text($j['message'] ?? null, 'message', self::MESSAGE_MAX, false, true),
            'kind' => $kind,
        ];
    }

    /** @return list<string>|null null = todas las no leídas */
    public static function ids(mixed $j): ?array
    {
        if (! is_array($j) || ($j !== [] && array_is_list($j))) {
            throw new InvalidArgumentException('body');
        }
        if (array_keys($j) === ['all']) {
            if ($j['all'] !== true) {
                throw new InvalidArgumentException('ids');
            }
            return null;
        }
        if (array_keys($j) !== ['ids'] || ! is_array($j['ids']) || ! array_is_list($j['ids']) || $j['ids'] === [] || count($j['ids']) > NotificationWriteRepository::MAX_IDS) {
            throw new InvalidArgumentException('ids');
        }
        $ids = [];
        foreach ($j['ids'] as $id) {
            if (! is_string($id) || preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/Di', $id) !== 1) {
                throw new InvalidArgumentException('ids');
            }
            $ids[$id] = true;
        }
        return array_keys($ids);
    }
}
