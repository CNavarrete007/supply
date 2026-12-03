<?php

declare(strict_types=1);

namespace App\Libraries;

use InvalidArgumentException;

/**
 * Cotizaciones › entrega al cliente (Fase 1, 3 dic 2026) · validación de entrada (sin base de datos):
 * - issue    (tarjeta 7): {document: {name, data}} — el PDF oficial generado en el navegador (base64, %PDF-, ≤ 8 MB).
 * - send     (tarjeta 9): {sent_date, sent_time, channel, recipient, recipient_contact, note} — envío hecho por el usuario
 *            (SupplyFlow no envía correos); fecha y hora locales del negocio.
 * - decision (tarjeta 9): {decision, date, time, channel, actor, note, evidence} — decisión del cliente, con evidencia opcional
 *            (PDF, PNG o JPG ≤ 8 MB, detectada por su contenido, no por la extensión).
 * Los límites de fecha (no futura, no anterior a la emisión o al envío) se aplican en el repositorio con la fecha del negocio.
 * Campo inválido → InvalidArgumentException(<campo>) → 422.
 */
final class CustomerQuoteClientInput
{
    /** 8 MB: límite de transporte del gateway (12 MB de cuerpo con base64), igual que el PDF de la tarjeta 4. */
    public const FILE_MAX_BYTES = 8388608;
    public const SEND_CHANNELS = ['email', 'messaging', 'in_person', 'other'];
    public const DECISION_CHANNELS = ['email', 'portal', 'phone', 'meeting', 'other'];
    public const DECISIONS = ['approved', 'change_requested', 'rejected'];

    private static function bad(string $field): never
    {
        throw new InvalidArgumentException($field);
    }

    /** @param list<string> $keys */
    private static function exact(mixed $j, array $keys): array
    {
        if (! is_array($j) || array_is_list($j) && $j !== [] || array_diff(array_keys($j), $keys) !== [] || array_diff($keys, array_keys($j)) !== []) {
            self::bad('body');
        }
        return $j;
    }

    /** One line of text (no control characters), trimmed and with collapsed spaces. */
    private static function line(mixed $v, string $field, int $max, bool $required): string
    {
        if ($v === null && ! $required) {
            return '';
        }
        if (! is_string($v) || preg_match('/[\x00-\x1F\x7F]/u', $v) === 1 || ! mb_check_encoding($v, 'UTF-8')) {
            self::bad($field);
        }
        $v = trim(preg_replace('/\s+/u', ' ', $v) ?? '');
        if (($required && $v === '') || mb_strlen($v) > $max) {
            self::bad($field);
        }
        return $v;
    }

    /** Free text (line breaks allowed), trimmed. */
    private static function block(mixed $v, string $field, int $max): string
    {
        if ($v === null) {
            return '';
        }
        if (! is_string($v) || ! mb_check_encoding($v, 'UTF-8')) {
            self::bad($field);
        }
        $v = trim(str_replace(["\r\n", "\r"], "\n", $v));
        if (preg_match('/[\x00-\x09\x0B-\x1F\x7F]/u', $v) === 1 || mb_strlen($v) > $max) {
            self::bad($field);
        }
        return $v;
    }

    private static function date(mixed $v, string $field): string
    {
        if (! is_string($v) || preg_match('/^\d{4}-\d{2}-\d{2}$/D', $v) !== 1) {
            self::bad($field);
        }
        [$y, $m, $d] = array_map('intval', explode('-', $v));
        if (! checkdate($m, $d, $y) || $y < 2000) {
            self::bad($field);
        }
        return $v;
    }

    private static function time(mixed $v, string $field): string
    {
        if ($v === null || $v === '') {
            return '';
        }
        if (! is_string($v) || preg_match('/^([01]\d|2[0-3]):[0-5]\d$/D', $v) !== 1) {
            self::bad($field);
        }
        return $v;
    }

    /**
     * {name, data(base64)} → {name, bytes, sha256, size, mime}. The type comes from the content (magic bytes), never from the name.
     * @param list<string> $types
     */
    private static function file(mixed $f, array $types, string $field): array
    {
        if (! is_array($f) || array_keys($f) !== ['name', 'data'] || ! is_string($f['name']) || ! is_string($f['data'])) {
            self::bad($field);
        }
        if (strlen($f['data']) > (int) ceil(self::FILE_MAX_BYTES / 3) * 4 + 4) {
            self::bad($field);
        }
        $bytes = base64_decode($f['data'], true);
        if ($bytes === false || $bytes === '' || strlen($bytes) > self::FILE_MAX_BYTES) {
            self::bad($field);
        }
        $mime = str_starts_with($bytes, '%PDF-') ? 'application/pdf' : (str_starts_with($bytes, "\x89PNG\r\n\x1a\n") ? 'image/png' : (str_starts_with($bytes, "\xFF\xD8\xFF") ? 'image/jpeg' : ''));
        if (! in_array($mime, $types, true)) {
            self::bad($field);
        }
        $name = basename(str_replace('\\', '/', self::line($f['name'], $field, 180, true)));
        $ext = ['application/pdf' => 'pdf', 'image/png' => 'png', 'image/jpeg' => 'jpg'][$mime];
        if (preg_match('/\.(pdf|png|jpe?g)$/i', $name) !== 1) {
            $name .= '.' . $ext;
        }
        return ['name' => $name, 'bytes' => $bytes, 'sha256' => hash('sha256', $bytes), 'size' => strlen($bytes), 'mime' => $mime];
    }

    /** @return array{document:array} */
    public static function issue(mixed $j): array
    {
        $j = self::exact($j, ['document']);
        return ['document' => self::file($j['document'], ['application/pdf'], 'document')];
    }

    /** @return array{sent_date:string,sent_time:string,channel:string,recipient:string,recipient_contact:string,note:string} */
    public static function send(mixed $j): array
    {
        $j = self::exact($j, ['sent_date', 'sent_time', 'channel', 'recipient', 'recipient_contact', 'note']);
        if (! in_array($j['channel'], self::SEND_CHANNELS, true)) {
            self::bad('channel');
        }
        return ['sent_date' => self::date($j['sent_date'], 'sent_date'), 'sent_time' => self::time($j['sent_time'], 'sent_time'), 'channel' => $j['channel'],
            'recipient' => self::line($j['recipient'], 'recipient', 120, true), 'recipient_contact' => self::line($j['recipient_contact'], 'recipient_contact', 254, false),
            'note' => self::block($j['note'], 'note', 1000)];
    }

    /** @return array{decision:string,date:string,time:string,channel:string,actor:string,note:string,evidence:?array} */
    public static function decision(mixed $j): array
    {
        $j = self::exact($j, ['decision', 'date', 'time', 'channel', 'actor', 'note', 'evidence']);
        if (! in_array($j['decision'], self::DECISIONS, true)) {
            self::bad('decision');
        }
        if (! in_array($j['channel'], self::DECISION_CHANNELS, true)) {
            self::bad('channel');
        }
        $note = self::block($j['note'], 'note', 1000);
        if ($j['decision'] !== 'approved' && mb_strlen($note) < 10) {
            self::bad('note'); // rechazo o solicitud de cambios: motivo de al menos 10 caracteres
        }
        return ['decision' => $j['decision'], 'date' => self::date($j['date'], 'date'), 'time' => self::time($j['time'], 'time'), 'channel' => $j['channel'],
            'actor' => self::line($j['actor'], 'actor', 120, true), 'note' => $note,
            'evidence' => $j['evidence'] === null ? null : self::file($j['evidence'], ['application/pdf', 'image/png', 'image/jpeg'], 'evidence')];
    }

    /** Request fingerprint for Idempotency-Key (file bytes by their hash). */
    public static function fingerprint(array $p): array
    {
        foreach (['document', 'evidence'] as $k) {
            if (isset($p[$k]) && is_array($p[$k])) {
                $p[$k] = ['name' => $p[$k]['name'], 'sha256' => $p[$k]['sha256']];
            }
        }
        return $p;
    }
}
