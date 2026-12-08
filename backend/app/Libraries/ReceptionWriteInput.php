<?php

declare(strict_types=1);

namespace App\Libraries;

use InvalidArgumentException;

/**
 * Recepción y Entrega · validación del servidor (la autoridad) para el «Registro de recepción» (tarjeta 1, por partida) y el
 * «Formato de entrega al cliente» (tarjeta 2). Mismos catálogos y reglas que src/views/reception/receptionForm.mjs y
 * deliveryForm.mjs; las reglas que dependen de la base (pendiente por partida, saldo por entregar, OC vigente y autorizada,
 * fecha no futura en la zona horaria de la organización) las aplica ReceptionWriteRepository dentro de la transacción.
 * Fotografías: JPEG (el navegador las comprime a JPG, lado mayor ≤ 1600 px). Firmas del formato: PNG (SignaturePad).
 */
final class ReceptionWriteInput
{
    public const RECEIPT_TYPES = ['total' => 'Total', 'partial' => 'Parcial'];
    public const QUALITY = ['conforme' => 'Conforme', 'observaciones' => 'Con observaciones', 'no_conforme' => 'No conforme'];
    public const DOCUMENTATION = ['completa' => 'Completa', 'incompleta' => 'Incompleta', 'no_recibida' => 'No recibida'];
    public const DELIVERY_TYPES = ['partial' => 'Parcial', 'complete' => 'Completa'];
    public const ACCEPTANCE = ['partial_open' => 'Recibido parcial sin cierre', 'accepted' => 'Aceptado de conformidad', 'accepted_obs' => 'Aceptado con observaciones',
        'rejected' => 'Rechazado / devuelto'];
    public const PHOTO_MAX = 8;
    /** Bytes por fotografía ya comprimida (JPG ≤ 1600 px); el navegador reduce la calidad hasta caber. */
    public const PHOTO_BYTES = 1572864;
    /** Suma de las fotografías de un registro (el cuerpo completo no excede 12 MB con el base64 y las firmas). */
    public const PHOTO_TOTAL_BYTES = 7340032;
    public const SIGNATURE_BYTES = 2097152;
    public const MAX_LINES = 500;
    private const RECEIPT_KEYS = ['purchase_order_id', 'receipt_date', 'type', 'quality', 'documentation', 'evidence', 'notes', 'lines', 'photos'];
    private const DELIVERY_KEYS = ['client_id', 'type', 'delivery_date', 'place', 'acceptance', 'lines', 'evidence', 'notes', 'delivered_by', 'received_by', 'signatures', 'photos'];

    public static function uuid(mixed $v): bool
    {
        return is_string($v) && preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/Di', $v) === 1;
    }

    private static function bad(string $field, string $message): never
    {
        throw new ReceptionInputError($field, $message);
    }

    private static function object(mixed $j, string $field, string $message, array $keys): array
    {
        if (! is_array($j) || ($j !== [] && array_is_list($j))) {
            self::bad($field, $message);
        }
        foreach (array_keys($j) as $k) {
            if (! in_array($k, $keys, true)) {
                self::bad($field, 'Campo no admitido: ' . $k);
            }
        }
        return $j;
    }

    private static function text(mixed $v, string $field, int $max, bool $multiline): ?string
    {
        if ($v === null || $v === '') {
            return null;
        }
        if (! is_string($v) || preg_match('//u', $v) !== 1) {
            self::bad($field, 'Texto inválido.');
        }
        $t = trim($v);
        if ($t === '') {
            return null;
        }
        $control = $multiline ? '/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/' : '/[\x00-\x1f\x7f]/';
        if (mb_strlen($t, 'UTF-8') > $max || preg_match($control, $t) === 1) {
            self::bad($field, 'El campo admite hasta ' . number_format($max) . ' caracteres sin caracteres de control.');
        }
        return $t;
    }

    private static function pick(mixed $v, array $catalog, string $field, string $message): string
    {
        if (! is_string($v) || ! array_key_exists($v, $catalog)) {
            self::bad($field, $message);
        }
        return $v;
    }

    private static function date(mixed $v, string $field, string $message): string
    {
        if (! is_string($v) || preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $v, $m) !== 1 || ! checkdate((int) $m[2], (int) $m[3], (int) $m[1]) || (int) $m[1] < 2000) {
            self::bad($field, $message);
        }
        return $v;
    }

    /** Cantidad decimal no negativa (hasta 12 enteros y 6 decimales) en millonésimas (entero exacto, sin flotantes); null si viene vacía. */
    private static function quantity(mixed $v, string $field, string $what): ?int
    {
        if ($v === null || $v === '') {
            return null;
        }
        if (is_int($v)) {
            $v = (string) $v;
        } elseif (is_float($v)) {
            $v = number_format($v, 6, '.', '');
        }
        if (! is_string($v) || preg_match('/^(\d{1,12})(?:\.(\d{1,6}))?$/D', trim($v), $m) !== 1) {
            self::bad($field, $what . ': cantidad inválida (hasta 6 decimales).');
        }
        return (int) $m[1] * 1000000 + (int) str_pad($m[2] ?? '', 6, '0');
    }

    /** Millonésimas → decimal canónico para MariaDB DECIMAL(20,6) («12.5», «3»). */
    public static function decimal(int $micros): string
    {
        $s = intdiv($micros, 1000000) . '.' . str_pad((string) ($micros % 1000000), 6, '0', STR_PAD_LEFT);
        return rtrim(rtrim($s, '0'), '.');
    }

    /** DECIMAL de MariaDB («3.500000») → millonésimas. */
    public static function micros(mixed $v): int
    {
        if ($v === null || $v === '') {
            return 0;
        }
        $neg = str_starts_with((string) $v, '-');
        [$i, $f] = array_pad(explode('.', ltrim((string) $v, '-'), 2), 2, '');
        $n = (int) $i * 1000000 + (int) str_pad(substr($f, 0, 6), 6, '0');
        return $neg ? -$n : $n;
    }

    /** Fotografías JPEG (data URL) → [{name, bytes, sha256, size, width, height}], sin repetir la misma imagen. */
    private static function photos(mixed $list): array
    {
        if ($list === null) {
            return [];
        }
        if (! is_array($list) || ! array_is_list($list)) {
            self::bad('photos', 'Las fotografías no son válidas.');
        }
        if (count($list) > self::PHOTO_MAX) {
            self::bad('photos', 'Máximo ' . self::PHOTO_MAX . ' fotografías por registro.');
        }
        $out = [];
        $seen = [];
        $total = 0;
        foreach ($list as $i => $ph) {
            $n = $i + 1;
            $ph = self::object($ph, 'photos', 'Fotografía ' . $n . ': contenido inválido.', ['name', 'image']);
            $name = self::text($ph['name'] ?? null, 'photos', 200, false) ?? ('fotografia-' . $n . '.jpg');
            $url = $ph['image'] ?? null;
            if (! is_string($url) || strlen($url) > 2200000 || preg_match('#^data:image/jpeg;base64,([A-Za-z0-9+/]+={0,2})$#D', $url, $m) !== 1) {
                self::bad('photos', 'Fotografía ' . $n . ' (' . $name . '): debe ser una imagen JPG comprimida.');
            }
            $bytes = base64_decode($m[1], true);
            if (! is_string($bytes) || $bytes === '' || strlen($bytes) > self::PHOTO_BYTES || ! str_starts_with($bytes, "\xff\xd8\xff")) {
                self::bad('photos', 'Fotografía ' . $n . ' (' . $name . '): debe ser una imagen JPG válida de hasta 1.5 MB.');
            }
            $info = @getimagesizefromstring($bytes);
            if (! is_array($info) || ($info[2] ?? null) !== IMAGETYPE_JPEG || $info[0] < 16 || $info[1] < 16 || $info[0] > 4000 || $info[1] > 4000) {
                self::bad('photos', 'Fotografía ' . $n . ' (' . $name . '): imagen JPG inválida (de 16 a 4000 píxeles por lado).');
            }
            $sha = hash('sha256', $bytes);
            if (isset($seen[$sha])) {
                self::bad('photos', 'Fotografía ' . $n . ' (' . $name . '): es la misma imagen que otra fotografía del registro.');
            }
            $seen[$sha] = true;
            $total += strlen($bytes);
            if ($total > self::PHOTO_TOTAL_BYTES) {
                self::bad('photos', 'Las fotografías suman más de 7 MB: quita alguna y vuelve a guardar.');
            }
            $out[] = ['name' => $name, 'bytes' => $bytes, 'sha256' => $sha, 'size' => strlen($bytes), 'width' => (int) $info[0], 'height' => (int) $info[1]];
        }
        return $out;
    }

    /**
     * Tarjeta 1 «Registro de recepción» por partida → valores normalizados. lines = [{line_number, received, rejected, note}]:
     * lo recibido en ESTA recepción (aceptado = recibido − rechazado), en millonésimas. Al menos una partida con cantidad recibida.
     */
    public static function receipt(mixed $j): array
    {
        $j = self::object($j, 'form', 'El contenido de la recepción no es válido.', self::RECEIPT_KEYS);
        $po = $j['purchase_order_id'] ?? null;
        if (! self::uuid($po)) {
            self::bad('po', 'Selecciona la orden de compra.');
        }
        $date = self::date($j['receipt_date'] ?? null, 'date', 'Indica una fecha de recepción válida.');
        $type = self::pick($j['type'] ?? null, self::RECEIPT_TYPES, 'type', 'Selecciona el tipo de recepción.');
        $quality = self::pick($j['quality'] ?? null, self::QUALITY, 'quality', 'Selecciona el resultado de la inspección.');
        $docs = self::pick($j['documentation'] ?? null, self::DOCUMENTATION, 'docs', 'Selecciona la documentación recibida.');
        $evidence = self::text($j['evidence'] ?? null, 'evidence', 255, false);
        $notes = self::text($j['notes'] ?? null, 'notes', 2000, true);
        if ($quality !== 'conforme' && ($notes === null || mb_strlen($notes, 'UTF-8') < 10)) {
            self::bad('notes', 'Describe las observaciones o la no conformidad (mínimo 10 caracteres).');
        }
        $lines = $j['lines'] ?? null;
        if (! is_array($lines) || ! array_is_list($lines) || $lines === [] || count($lines) > self::MAX_LINES) {
            self::bad('lines', 'Captura lo recibido de al menos una partida.');
        }
        $out = [];
        $anyRejected = false;
        foreach ($lines as $l) {
            $l = self::object($l, 'lines', 'Partida inválida.', ['line_number', 'received', 'rejected', 'note']);
            $n = $l['line_number'] ?? null;
            if (! is_int($n) || $n < 1 || $n > 100000) {
                self::bad('lines', 'Número de partida inválido.');
            }
            if (isset($out[$n])) {
                self::bad('lines', 'La partida ' . $n . ' viene repetida.');
            }
            $rec = self::quantity($l['received'] ?? null, 'line:' . $n, 'Partida ' . $n) ?? 0;
            $rej = self::quantity($l['rejected'] ?? null, 'line:' . $n, 'Partida ' . $n) ?? 0;
            if ($rej > $rec) {
                self::bad('line:' . $n, 'Partida ' . $n . ': lo rechazado no puede exceder lo recibido.');
            }
            $note = self::text($l['note'] ?? null, 'line:' . $n, 500, true);
            if ($rec === 0) {
                if ($rej > 0 || $note !== null) {
                    self::bad('line:' . $n, 'Partida ' . $n . ': captura la cantidad recibida.');
                }
                continue;
            }
            $anyRejected = $anyRejected || $rej > 0;
            $out[$n] = ['line_number' => $n, 'received' => $rec, 'rejected' => $rej, 'accepted' => $rec - $rej, 'note' => $note];
        }
        if ($out === []) {
            self::bad('lines', 'Captura lo recibido de al menos una partida.');
        }
        if ($anyRejected && $quality === 'conforme') {
            self::bad('quality', 'Hay piezas rechazadas: la inspección no puede ser «Conforme».');
        }
        if ($quality === 'no_conforme' && ! $anyRejected) {
            self::bad('lines', 'No conforme: indica la cantidad rechazada en las partidas afectadas.');
        }
        ksort($out);
        return ['purchase_order_id' => strtolower($po), 'receipt_date' => $date, 'type' => $type, 'quality' => $quality, 'documentation' => $docs,
            'evidence' => $evidence, 'notes' => $notes, 'lines' => array_values($out), 'photos' => self::photos($j['photos'] ?? null)];
    }

    /** Firma manuscrita del formato de entrega (PNG de SignaturePad) con su confirmación explícita. */
    private static function signature(mixed $s, string $field, string $who): array
    {
        $s = self::object($s, $field, 'Falta la firma de ' . $who . '.', ['image', 'consent']);
        $url = $s['image'] ?? null;
        if (! is_string($url) || strlen($url) > 2900000 || preg_match('#^data:image/png;base64,([A-Za-z0-9+/]+={0,2})$#D', $url, $m) !== 1) {
            self::bad($field, 'Falta la firma de ' . $who . ' (se guarda como imagen PNG).');
        }
        if (($s['consent'] ?? null) !== true) {
            self::bad($field, ucfirst($who) . ' debe confirmar su firma electrónica.');
        }
        $bytes = base64_decode($m[1], true);
        if (! is_string($bytes) || $bytes === '' || strlen($bytes) > self::SIGNATURE_BYTES || ! str_starts_with($bytes, "\x89PNG\r\n\x1a\n") || ! str_ends_with($bytes, "IEND\xaeB`\x82")) {
            self::bad($field, 'La firma de ' . $who . ' debe ser una imagen PNG válida de hasta 2 MB.');
        }
        $info = @getimagesizefromstring($bytes);
        if (! is_array($info) || ($info[2] ?? null) !== IMAGETYPE_PNG || $info[0] < 16 || $info[1] < 16 || $info[0] > 5000 || $info[1] > 5000) {
            self::bad($field, 'La firma de ' . $who . ' debe ser una imagen PNG válida (de 16 a 5000 píxeles por lado).');
        }
        return ['bytes' => $bytes, 'sha256' => hash('sha256', $bytes), 'size' => strlen($bytes), 'width' => (int) $info[0], 'height' => (int) $info[1]];
    }

    private static function fold(string $v): string
    {
        $t = \Normalizer::normalize(mb_strtolower(trim($v), 'UTF-8'), \Normalizer::FORM_D);
        return preg_replace('/\p{Mn}+/u', '', is_string($t) ? $t : mb_strtolower(trim($v), 'UTF-8')) ?? '';
    }

    /**
     * Tarjeta 2 «Formato de entrega al cliente» → valores normalizados. lines = [{requisition_id, item_id, quantity}] (partidas
     * de requisición del cliente con saldo); firmas de quien entrega y quien recibe (personas distintas) con su confirmación.
     */
    public static function delivery(mixed $j): array
    {
        $j = self::object($j, 'form', 'El contenido del formato de entrega no es válido.', self::DELIVERY_KEYS);
        $client = $j['client_id'] ?? null;
        if (! self::uuid($client)) {
            self::bad('client', 'Selecciona el cliente.');
        }
        $type = self::pick($j['type'] ?? null, self::DELIVERY_TYPES, 'type', 'Selecciona el tipo de entrega.');
        $date = self::date($j['delivery_date'] ?? null, 'date', 'Indica una fecha de entrega válida.');
        $place = self::text($j['place'] ?? null, 'place', 255, false);
        if ($place === null) {
            self::bad('place', 'Indica el lugar de entrega.');
        }
        $acceptance = self::pick($j['acceptance'] ?? null, self::ACCEPTANCE, 'acceptance', 'Selecciona la aceptación o condición de recepción.');
        if ($type === 'complete' && $acceptance === 'partial_open') {
            self::bad('acceptance', 'Una entrega completa no puede quedar como «Recibido parcial sin cierre».');
        }
        $evidence = self::text($j['evidence'] ?? null, 'evidence', 255, false);
        $notes = self::text($j['notes'] ?? null, 'notes', 2000, true);
        if (in_array($acceptance, ['accepted_obs', 'rejected'], true) && ($notes === null || mb_strlen($notes, 'UTF-8') < 10)) {
            self::bad('notes', 'Describe las observaciones o el motivo del rechazo (mínimo 10 caracteres).');
        }
        $lines = $j['lines'] ?? null;
        if (! is_array($lines) || ! array_is_list($lines) || $lines === [] || count($lines) > self::MAX_LINES) {
            self::bad('items', 'Captura la cantidad a entregar de al menos una partida.');
        }
        $out = [];
        foreach ($lines as $l) {
            $l = self::object($l, 'items', 'Partida inválida.', ['requisition_id', 'item_id', 'quantity']);
            if (! self::uuid($l['requisition_id'] ?? null) || ! self::uuid($l['item_id'] ?? null)) {
                self::bad('items', 'Partida de requisición inválida.');
            }
            $item = strtolower($l['item_id']);
            if (isset($out[$item])) {
                self::bad('items', 'Una partida viene repetida.');
            }
            $q = self::quantity($l['quantity'] ?? null, 'items', 'Cantidad a entregar');
            if ($q === null || $q <= 0) {
                self::bad('items', 'Cada partida incluida debe tener una cantidad a entregar mayor a 0.');
            }
            $out[$item] = ['requisition_id' => strtolower($l['requisition_id']), 'item_id' => $item, 'quantity' => $q];
        }
        $by = self::object($j['delivered_by'] ?? null, 'deliverer', 'Indica quién entregó por el contratista.', ['name', 'position']);
        $to = self::object($j['received_by'] ?? null, 'receiver', 'Indica quién recibió por el cliente.', ['name', 'position', 'company', 'email']);
        $byName = self::text($by['name'] ?? null, 'deliverer', 128, false) ?? self::bad('deliverer', 'Indica quién entregó por el contratista.');
        $byPos = self::text($by['position'] ?? null, 'delivererPosition', 128, false) ?? self::bad('delivererPosition', 'Indica el puesto de quien entrega.');
        $toName = self::text($to['name'] ?? null, 'receiver', 128, false) ?? self::bad('receiver', 'Indica quién recibió por el cliente.');
        $toPos = self::text($to['position'] ?? null, 'receiverPosition', 128, false) ?? self::bad('receiverPosition', 'Indica el puesto de quien recibe.');
        $toCompany = self::text($to['company'] ?? null, 'receiverCompany', 255, false);
        $toEmail = self::text($to['email'] ?? null, 'receiverEmail', 190, false);
        if ($toEmail !== null && preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/D', $toEmail) !== 1) {
            self::bad('receiverEmail', 'Correo inválido.');
        }
        if (self::fold($byName) === self::fold($toName)) {
            self::bad('receiver', 'Quien entrega y quien recibe deben ser personas distintas.');
        }
        $sigs = self::object($j['signatures'] ?? null, 'sigDeliverer', 'Faltan las firmas del formato.', ['deliverer', 'receiver']);
        $sigBy = self::signature($sigs['deliverer'] ?? null, 'sigDeliverer', 'quien entrega');
        $sigTo = self::signature($sigs['receiver'] ?? null, 'sigReceiver', 'quien recibe');
        if (hash_equals($sigBy['sha256'], $sigTo['sha256'])) {
            self::bad('sigReceiver', 'Las firmas de quien entrega y de quien recibe son idénticas: cada persona firma por separado.');
        }
        return ['client_id' => strtolower($client), 'type' => $type, 'delivery_date' => $date, 'place' => $place, 'acceptance' => $acceptance,
            'lines' => array_values($out), 'evidence' => $evidence, 'notes' => $notes,
            'delivered_by' => ['name' => $byName, 'position' => $byPos], 'received_by' => ['name' => $toName, 'position' => $toPos, 'company' => $toCompany, 'email' => $toEmail],
            'signatures' => ['deliverer' => $sigBy, 'receiver' => $sigTo], 'photos' => self::photos($j['photos'] ?? null)];
    }

    /** Contenido de la solicitud sin los bytes de las imágenes (huella de idempotencia y bitácora). */
    public static function fingerprint(array $p): array
    {
        $p['photos'] = array_map(static fn ($ph) => ['name' => $ph['name'], 'sha256' => $ph['sha256']], $p['photos'] ?? []);
        if (isset($p['signatures'])) {
            $p['signatures'] = array_map(static fn ($s) => $s['sha256'], $p['signatures']);
        }
        return $p;
    }
}

final class ReceptionInputError extends InvalidArgumentException
{
    public function __construct(public readonly string $field, string $message)
    {
        parent::__construct($message);
    }
}
