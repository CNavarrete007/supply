<?php

declare(strict_types=1);

namespace App\Libraries;

use InvalidArgumentException;

/**
 * Factura · validación del servidor (la autoridad) para registrar, editar, cancelar y eliminar facturas. Mismos catálogos y
 * reglas que src/views/invoices/invoiceForm.mjs; las reglas que dependen de la base (requisición recibida al 100 % y aceptada,
 * número y UUID únicos, fecha no futura en la zona horaria de la organización, factura registrada en SupplyFlow, acuses) las
 * aplican InvoiceWriteController e InvoiceWriteRepository dentro de la transacción.
 * El archivo de la factura (PDF, XML del CFDI o imagen PNG/JPG, máx. 8 MB) se identifica por su CONTENIDO, no por el nombre.
 * Los campos con error usan los identificadores de la pantalla (requisition, number, uuid, issue, due, currency, status,
 * issuer, receiver, subtotal, taxes, total, terms, notes, file, reason, confirm).
 */
final class InvoiceWriteInput
{
    public const CURRENCIES = ['MXN', 'USD', 'EUR'];
    /** Estatus capturables (la cancelación es una acción aparte con motivo). */
    public const STATUSES = ['registered' => 'Registrada', 'pending_payment' => 'Pendiente de pago', 'paid' => 'Pagada'];
    public const CANCELLED = 'cancelled';
    /** 8 MiB: el límite de subida de PHP de la API (upload_max_filesize=8M). */
    public const FILE_MAX = 8388608;
    public const TYPES = ['pdf' => 'application/pdf', 'xml' => 'application/xml', 'png' => 'image/png', 'jpeg' => 'image/jpeg'];
    private const NUMBER = '/^[A-Za-z0-9][A-Za-z0-9 ._\/-]{0,39}$/D';
    private const UUID = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/Di';
    private const FIELDS = ['requisition_id' => 'requisition', 'invoice_number' => 'number', 'fiscal_uuid' => 'uuid', 'issue_date' => 'issue', 'due_date' => 'due',
        'currency' => 'currency', 'status' => 'status', 'issuer' => 'issuer', 'receiver' => 'receiver', 'subtotal' => 'subtotal', 'taxes' => 'taxes', 'total' => 'total',
        'payment_terms' => 'terms', 'notes' => 'notes'];

    private static function bad(string $field, string $message): never
    {
        throw new InvoiceInputError($field, $message);
    }

    /** Único límite de «UUID / Folio fiscal»: la columna invoices.fiscal_uuid es VARCHAR(64) en ASCII (cambiarlo requiere migración). */
    public const UUID_MAX = 64;

    private const UNI_SPACES = '/[\x{00A0}\x{1680}\x{2000}-\x{200A}\x{202F}\x{205F}\x{3000}]/u';
    private const INVISIBLE = '/[\x{180E}\x{200B}-\x{200D}\x{2060}\x{FEFF}]/u';
    private const DASHES = '/[\x{2010}-\x{2015}\x{2212}\x{2E3A}\x{2E3B}\x{FE58}\x{FE63}\x{FF0D}]/u';

    /**
     * «UUID / Folio fiscal» de captura LIBRE (8 dic 2026, a petición del usuario), con el mismo criterio que la pantalla
     * (invoiceForm.mjs normalizeUuid/uuidPayload): se guarda lo escrito, sin espacios en los extremos. Solo se adapta lo que la columna
     * ASCII no guarda (saltos de línea y espacios Unicode → espacio, invisibles → nada, guiones tipográficos → «-», acentos fuera) y, si
     * el texto es un UUID del CFDI (también pegado del PDF con espacios o en minúsculas), queda 8-4-4-4-12 en MAYÚSCULAS. Únicos rechazos:
     * más de 64 caracteres o símbolos fuera de ASCII. Vacío → null.
     */
    public static function uuid(mixed $v): ?string
    {
        if ($v === null || $v === '') {
            return null;
        }
        if (! is_string($v) || preg_match('//u', $v) !== 1) {
            self::bad('uuid', 'El UUID / Folio fiscal debe ser texto.');
        }
        if (strlen($v) > 1024) {
            self::bad('uuid', 'Máximo ' . self::UUID_MAX . ' caracteres (límite de la base de datos).');
        }
        $s = (string) preg_replace([self::UNI_SPACES, self::INVISIBLE, self::DASHES, '/[\x00-\x1F\x7F]+/'], [' ', '', '-', ' '], $v);
        if (class_exists(\Normalizer::class)) {
            $d = \Normalizer::normalize($s, \Normalizer::FORM_D);
            if (is_string($d)) {
                $s = (string) preg_replace('/[\x{0300}-\x{036F}]+/u', '', $d);
            }
        }
        $s = trim($s);
        if ($s === '') {
            return null;
        }
        $key = self::uuidKey($s);
        if ($key !== null) {
            return $key;
        }
        if (preg_match_all('/[^\x20-\x7E]/u', $s, $m) > 0) {
            $bad = array_slice(array_values(array_unique($m[0])), 0, 6);
            self::bad('uuid', 'Este campo se guarda solo con letras sin acento, números y signos comunes (la base de datos lo guarda en ASCII); revisa: «'
                . implode('», «', $bad) . '».');
        }
        if (strlen($s) > self::UUID_MAX) {
            self::bad('uuid', 'Máximo ' . self::UUID_MAX . ' caracteres (límite de la base de datos); tiene ' . strlen($s) . '.');
        }
        return $s;
    }

    /**
     * UUID del CFDI (8-4-4-4-12, MAYÚSCULAS) si TODO el texto lo es, aunque traiga espacios, saltos de línea, minúsculas, guiones de más
     * o de menos, o «UUID:» / «Folio fiscal» delante (como se copia del PDF); null si es texto libre. Es la llave para comparar
     * duplicados y el timbre del XML. Mismo criterio que la pantalla (invoiceForm.mjs uuidKey).
     */
    public static function uuidKey(?string $v): ?string
    {
        if ($v === null || $v === '') {
            return null;
        }
        $s = (string) preg_replace([self::INVISIBLE, self::DASHES, '/[\s\x{00A0}\x{1680}\x{2000}-\x{200A}\x{202F}\x{205F}\x{3000}]+/u', '/^(?:uuid|folio-?fiscal)[:.#-]?/i'], ['', '-', '', ''], $v);
        $hex = preg_match('/^[0-9A-Fa-f-]+$/D', $s) === 1 ? str_replace('-', '', $s) : '';
        return strlen($hex) === 32
            ? strtoupper(substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4) . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20))
            : null;
    }

    private static function object(mixed $j, array $keys): array
    {
        if (! is_array($j) || ($j !== [] && array_is_list($j))) {
            self::bad('payload', 'Los datos de la factura no son válidos.');
        }
        foreach (array_keys($j) as $k) {
            if (! in_array($k, $keys, true)) {
                self::bad(self::FIELDS[$k] ?? 'payload', 'Campo no admitido: ' . $k);
            }
        }
        return $j;
    }

    private static function text(mixed $v, string $field, int $max, bool $multiline = false): ?string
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
            self::bad($field, 'Máximo ' . number_format($max) . ' caracteres, sin caracteres de control.');
        }
        return $t;
    }

    private static function date(mixed $v, string $field, bool $required): ?string
    {
        if (($v === null || $v === '') && ! $required) {
            return null;
        }
        if (! is_string($v) || preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $v, $m) !== 1 || ! checkdate((int) $m[2], (int) $m[3], (int) $m[1]) || (int) $m[1] < 2000) {
            self::bad($field, $required && ($v === null || $v === '') ? 'Indica la fecha de emisión.' : 'Fecha inválida.');
        }
        return $v;
    }

    /** Importe con hasta 15 enteros y 2 decimales (comas de miles permitidas) → centavos (entero exacto); null si viene vacío. */
    public static function cents(mixed $v, string $field): ?int
    {
        if ($v === null || $v === '') {
            return null;
        }
        if (is_int($v)) {
            $v = (string) $v;
        } elseif (is_float($v)) {
            $v = number_format($v, 2, '.', '');
        }
        if (! is_string($v) || preg_match('/^(\d{1,15})(?:\.(\d{1,2}))?$/D', str_replace(',', '', trim($v)), $m) !== 1) {
            self::bad($field, 'Importe inválido (hasta 2 decimales).');
        }
        return (int) $m[1] * 100 + (int) str_pad($m[2] ?? '', 2, '0');
    }

    /** Centavos → DECIMAL canónico («1234.50»). */
    public static function decimal(int $cents): string
    {
        return intdiv($cents, 100) . '.' . str_pad((string) ($cents % 100), 2, '0', STR_PAD_LEFT);
    }

    /** DECIMAL(20,6) de MariaDB → centavos (redondeo a 2 decimales). */
    public static function fromDecimal(mixed $v): int
    {
        return (int) round(((float) $v) * 100);
    }

    /** Número de factura para la unicidad: mayúsculas, solo letras y dígitos («a-0001» y «A 0001» son el mismo número). */
    public static function normalizedNumber(string $number): string
    {
        return strtoupper((string) preg_replace('/[^A-Za-z0-9]/', '', $number));
    }

    /**
     * Datos fiscales comunes a registrar y editar → arreglo canónico.
     * @return array{invoice_number:string,normalized:string,fiscal_uuid:?string,issue_date:string,due_date:?string,currency:string,status:string,
     *   issuer:?string,receiver:?string,subtotal:int,taxes:int,total:int,payment_terms:?string,notes:?string,subtotal_given:bool}
     */
    private static function fiscal(array $j): array
    {
        $number = self::text($j['invoice_number'] ?? null, 'number', 40);
        if ($number === null) {
            self::bad('number', 'Indica el número de factura.');
        }
        if (preg_match(self::NUMBER, $number) !== 1) {
            self::bad('number', 'Número inválido (letras, números, espacio, punto, guion o diagonal; máximo 40).');
        }
        $uuid = self::uuid($j['fiscal_uuid'] ?? null);
        $issue = self::date($j['issue_date'] ?? null, 'issue', true);
        $due = self::date($j['due_date'] ?? null, 'due', false);
        if ($due !== null && $due < $issue) {
            self::bad('due', 'El vencimiento no puede ser anterior a la emisión.');
        }
        $currency = $j['currency'] ?? 'MXN';
        if (! is_string($currency) || ! in_array($currency, self::CURRENCIES, true)) {
            self::bad('currency', 'Selecciona la moneda (MXN, USD o EUR).');
        }
        $status = $j['status'] ?? 'registered';
        if ($status === self::CANCELLED) {
            self::bad('status', 'Para cancelar una factura usa la acción CANCELAR (requiere el motivo); no se registra ni se edita como Cancelada.');
        }
        if (! is_string($status) || ! array_key_exists($status, self::STATUSES)) {
            self::bad('status', 'Selecciona el estatus.');
        }
        $total = self::cents($j['total'] ?? null, 'total');
        if ($total === null) {
            self::bad('total', 'Indica el total de la factura.');
        }
        if ($total <= 0) {
            self::bad('total', 'El total debe ser mayor a cero.');
        }
        $taxes = self::cents($j['taxes'] ?? null, 'taxes') ?? 0;
        $subtotal = self::cents($j['subtotal'] ?? null, 'subtotal');
        $given = $subtotal !== null;
        if ($given) {
            if (abs($subtotal + $taxes - $total) > 1) {
                self::bad('total', 'El total no coincide con subtotal + impuestos (' . self::decimal($subtotal + $taxes) . '); usa Calcular total.');
            }
        } else {
            // Sin subtotal capturado se registra total − impuestos (la tabla exige subtotal e impuestos).
            if ($taxes > $total) {
                self::bad('taxes', 'Los impuestos no pueden exceder el total.');
            }
            $subtotal = $total - $taxes;
        }
        return ['invoice_number' => $number, 'normalized' => self::normalizedNumber($number), 'fiscal_uuid' => $uuid,
            'issue_date' => $issue, 'due_date' => $due, 'currency' => $currency, 'status' => $status,
            'issuer' => self::text($j['issuer'] ?? null, 'issuer', 255), 'receiver' => self::text($j['receiver'] ?? null, 'receiver', 255),
            'subtotal' => $subtotal, 'taxes' => $taxes, 'total' => $total, 'subtotal_given' => $given,
            'payment_terms' => self::text($j['payment_terms'] ?? null, 'terms', 255), 'notes' => self::text($j['notes'] ?? null, 'notes', 2000, true)];
    }

    /** POST /api/v1/invoices · campo «payload» (JSON) del FormData. */
    public static function create(mixed $j): array
    {
        $j = self::object($j, array_keys(self::FIELDS));
        $req = $j['requisition_id'] ?? null;
        if (! is_string($req) || ! ClientInput::uuidValid($req)) {
            self::bad('requisition', 'Selecciona la requisición entregada y aceptada.');
        }
        return ['requisition_id' => strtolower($req)] + self::fiscal($j);
    }

    /** PUT /api/v1/invoices/{id} · JSON con los datos y, opcionalmente, el archivo nuevo (base64) que crea otra revisión. */
    public static function update(mixed $j): array
    {
        $keys = array_values(array_diff(array_keys(self::FIELDS), ['requisition_id']));
        $j = self::object($j, [...$keys, 'file']);
        $p = self::fiscal($j);
        $p['file'] = null;
        if (isset($j['file']) && $j['file'] !== null) {
            $f = $j['file'];
            if (! is_array($f) || array_is_list($f) || array_diff(array_keys($f), ['name', 'type', 'data']) !== [] || ! is_string($f['data'] ?? null)) {
                self::bad('file', 'El archivo no es válido.');
            }
            if (strlen($f['data']) > (int) ceil(self::FILE_MAX / 3) * 4 + 4) {
                self::bad('file', 'El archivo no debe exceder 8 MB.');
            }
            $bytes = base64_decode($f['data'], true);
            if (! is_string($bytes)) {
                self::bad('file', 'El archivo no es válido (base64).');
            }
            $p['file'] = self::file($bytes, $f['name'] ?? null, $f['type'] ?? null);
        }
        return $p;
    }

    /** PATCH /api/v1/invoices/{id}/cancel · motivo obligatorio. */
    public static function cancel(mixed $j): array
    {
        $j = self::object($j, ['reason']);
        return ['reason' => self::reason($j['reason'] ?? null)];
    }

    /** DELETE /api/v1/invoices/{id} · número de factura escrito para confirmar y motivo. */
    public static function delete(mixed $j): array
    {
        $j = self::object($j, ['confirm_number', 'reason']);
        $confirm = self::text($j['confirm_number'] ?? null, 'confirm', 40);
        if ($confirm === null) {
            self::bad('confirm', 'Escribe el número de factura para confirmar.');
        }
        return ['confirm_number' => $confirm, 'reason' => self::reason($j['reason'] ?? null)];
    }

    private static function reason(mixed $v): string
    {
        $r = self::text($v, 'reason', 500, true);
        if ($r === null || mb_strlen($r, 'UTF-8') < 10) {
            self::bad('reason', 'Describe el motivo (mínimo 10 caracteres).');
        }
        return $r;
    }

    /**
     * Archivo de la factura → {bytes, sha256, size, mime, kind, name, xml_uuid}. El tipo se determina por el contenido (firma de
     * PDF/PNG/JPEG; el XML debe ser UTF-8 bien formado y sin DOCTYPE/ENTITY) y debe coincidir con la extensión y el tipo declarado.
     */
    public static function file(string $bytes, mixed $name, mixed $declared): array
    {
        $size = strlen($bytes);
        if ($size === 0) {
            self::bad('file', 'El archivo está vacío.');
        }
        if ($size > self::FILE_MAX) {
            self::bad('file', 'El archivo no debe exceder 8 MB.');
        }
        $name = is_string($name) ? trim((string) preg_replace('/[\x00-\x1f\x7f\/\\\\]+/', '_', $name)) : '';
        if ($name === '' || preg_match('//u', $name) !== 1 || mb_strlen($name, 'UTF-8') > 200) {
            self::bad('file', 'El nombre del archivo no es válido (máximo 200 caracteres).');
        }
        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        $byExt = ['pdf' => 'pdf', 'xml' => 'xml', 'png' => 'png', 'jpg' => 'jpeg', 'jpeg' => 'jpeg'][$ext] ?? null;
        $kind = self::sniff($bytes);
        if ($kind === null || $byExt === null) {
            self::bad('file', 'El archivo debe ser PDF, XML o imagen (PNG/JPG).');
        }
        $declared = is_string($declared) ? strtolower(trim($declared)) : '';
        $allowedDeclared = ['pdf' => ['application/pdf'], 'xml' => ['application/xml', 'text/xml'], 'png' => ['image/png'], 'jpeg' => ['image/jpeg']][$kind];
        if ($byExt !== $kind || ($declared !== '' && $declared !== 'application/octet-stream' && ! in_array($declared, $allowedDeclared, true))) {
            self::bad('file', 'El contenido del archivo no corresponde a su tipo o extensión (' . $name . ').');
        }
        $xmlUuid = null;
        if ($kind === 'xml') {
            $xmlUuid = self::checkXml($bytes);
        }
        return ['bytes' => $bytes, 'sha256' => hash('sha256', $bytes), 'size' => $size, 'mime' => self::TYPES[$kind], 'kind' => $kind, 'name' => $name, 'xml_uuid' => $xmlUuid];
    }

    private static function sniff(string $b): ?string
    {
        if (str_starts_with($b, "\x89PNG\r\n\x1a\n")) {
            return 'png';
        }
        if (str_starts_with($b, "\xFF\xD8\xFF")) {
            return 'jpeg';
        }
        if (strpos(substr($b, 0, 1024), '%PDF-') !== false) {
            return 'pdf';
        }
        $t = ltrim(str_starts_with($b, "\xEF\xBB\xBF") ? substr($b, 3) : $b);
        return str_starts_with($t, '<') ? 'xml' : null;
    }

    /** XML del CFDI: UTF-8, sin DOCTYPE/ENTITY (sin entidades externas) y bien formado → UUID del timbre fiscal, si lo trae. */
    private static function checkXml(string $bytes): ?string
    {
        if (preg_match('//u', $bytes) !== 1) {
            self::bad('file', 'El XML debe estar codificado en UTF-8.');
        }
        if (preg_match('/<!(DOCTYPE|ENTITY)/i', $bytes) === 1) {
            self::bad('file', 'El XML no puede declarar DOCTYPE ni entidades.');
        }
        $prev = libxml_use_internal_errors(true);
        try {
            $doc = new \DOMDocument();
            if (! $doc->loadXML($bytes, LIBXML_NONET | LIBXML_COMPACT) || ! $doc->documentElement) {
                self::bad('file', 'El XML no está bien formado.');
            }
            foreach ($doc->getElementsByTagNameNS('*', 'TimbreFiscalDigital') as $tfd) {
                $u = $tfd instanceof \DOMElement ? $tfd->getAttribute('UUID') : '';
                if (preg_match(self::UUID, $u) === 1) {
                    return strtoupper($u);
                }
            }
            return null;
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
        }
    }

    /** Huella del contenido para la idempotencia (el archivo se representa por su SHA-256). */
    public static function fingerprint(array $p): array
    {
        if (isset($p['file']) && is_array($p['file'])) {
            $p['file'] = ['name' => $p['file']['name'], 'sha256' => $p['file']['sha256']];
        }
        return $p;
    }
}

final class InvoiceInputError extends InvalidArgumentException
{
    public function __construct(public readonly string $field, string $message)
    {
        parent::__construct($message);
    }
}
