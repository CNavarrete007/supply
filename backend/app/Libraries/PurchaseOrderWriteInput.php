<?php

declare(strict_types=1);

namespace App\Libraries;

use InvalidArgumentException;

/**
 * Órdenes de Compra · validación de «Solicitud de modificación de Orden de Compra» (el servidor es la autoridad; mismas
 * reglas y catálogos que src/views/purchaseOrders/poMatrix.mjs: REQUEST_TYPES, URGENCIES, IMPACTS y validateRequest()).
 * Los catálogos son los del formulario original (mismo orden y textos); se guarda la etiqueta en español.
 */
final class PurchaseOrderWriteInput
{
    public const TYPES = ['quantity' => 'Cantidad', 'price' => 'Precio', 'items' => 'Partidas / alcance', 'item_cancel' => 'Cancelación de partida',
        'supplier' => 'Proveedor', 'date' => 'Fecha de entrega', 'terms' => 'Condiciones comerciales', 'currency_tax' => 'Moneda / impuestos',
        'spec' => 'Especificación', 'cancel' => 'Cancelación total', 'other' => 'Otro'];
    public const URGENCIES = ['normal' => 'Normal', 'alta' => 'Alta', 'critica' => 'Crítica'];
    public const IMPACTS = ['none' => 'Sin impacto económico confirmado', 'decrease' => 'Disminución de monto', 'increase' => 'Aumento de monto',
        'schedule' => 'Cambio de plazo', 'scope' => 'Cambio de alcance', 'partial_cancel' => 'Cancelación parcial', 'total_cancel' => 'Cancelación total',
        'tbd' => 'Por determinar'];
    private const KEYS = ['type', 'urgency', 'approver_id', 'reference', 'impact', 'reason'];

    public static function uuid(mixed $v): bool
    {
        return is_string($v) && preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/Di', $v) === 1;
    }

    private static function bad(string $field, string $message): never
    {
        throw new PurchaseOrderInputError($field, $message);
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

    /** «Solicitud de modificación de Orden de Compra» → valores normalizados (códigos del catálogo, textos recortados). */
    public static function modificationRequest(mixed $j): array
    {
        if (! is_array($j) || array_is_list($j)) {
            self::bad('form', 'El contenido de la solicitud no es válido.');
        }
        foreach (array_keys($j) as $k) {
            if (! in_array($k, self::KEYS, true)) {
                self::bad('form', 'Campo no admitido: ' . $k);
            }
        }
        $type = self::pick($j['type'] ?? null, self::TYPES, 'type', 'Selecciona el tipo de modificación.');
        $urgency = self::pick($j['urgency'] ?? null, self::URGENCIES, 'urgency', 'Selecciona la urgencia.');
        $approver = $j['approver_id'] ?? null;
        if (! self::uuid($approver)) {
            self::bad('approver', 'Selecciona quién autoriza la modificación.');
        }
        $reference = self::text($j['reference'] ?? null, 'reference', 255, false);
        $impact = self::pick($j['impact'] ?? null, self::IMPACTS, 'impact', 'Selecciona el impacto estimado.');
        $reason = self::text($j['reason'] ?? null, 'reason', 1000, true);
        if ($reason === null || mb_strlen($reason, 'UTF-8') < 10) {
            self::bad('reason', 'Describe el motivo / justificación (mínimo 10 caracteres).');
        }
        return ['type' => $type, 'urgency' => $urgency, 'approver_id' => strtolower($approver), 'reference' => $reference, 'impact' => $impact, 'reason' => $reason];
    }

    /** Imagen de firma: PNG (el navegador normaliza todo trazo, imagen pegada o cargada a PNG), de 1 B a 2 MB. */
    public const SIGNATURE_MAX = 2097152;

    /** Persona de cada firma de la tarjeta 6 (rol del cuerpo: buyer_id / preparer_id / authorizer_id). */
    private const SIGNERS = ['buyer' => 'el comprador', 'preparer' => 'quien preparó la OC', 'authorizer' => 'quien autoriza la OC'];

    /**
     * Tarjeta 6 «Compró / Comprador», «Preparó» o «Autorizó» → {signer_id, image (bytes PNG), sha256, size, width, height}. El cuerpo
     * trae la firma como data URL PNG, la persona que la pantalla mostró para ese rol ({rol}_id; se compara con la de la OC) y la
     * confirmación explícita (consent=true).
     */
    public static function signature(mixed $j, string $role): array
    {
        $who = self::SIGNERS[$role] ?? self::bad('form', 'Firma no reconocida.');
        if (! is_array($j) || array_is_list($j)) {
            self::bad('form', 'El contenido de la firma no es válido.');
        }
        foreach (array_keys($j) as $k) {
            if (! in_array($k, [$role . '_id', 'image', 'consent'], true)) {
                self::bad('form', 'Campo no admitido: ' . $k);
            }
        }
        $signer = $j[$role . '_id'] ?? null;
        if (! self::uuid($signer)) {
            self::bad($role, 'La OC no tiene identificado a ' . $who . ' para esta firma.');
        }
        if (($j['consent'] ?? null) !== true) {
            self::bad('consent', 'Confirma que la firma corresponde a ' . $who . ' y que cuentas con su autorización para registrarla.');
        }
        $url = $j['image'] ?? null;
        if (! is_string($url) || strlen($url) > 2900000 || preg_match('#^data:image/png;base64,([A-Za-z0-9+/]+={0,2})$#D', $url, $m) !== 1) {
            self::bad('image', 'Captura la firma (dibujada, pegada o cargada); se guarda como imagen PNG.');
        }
        $bytes = base64_decode($m[1], true);
        if (! is_string($bytes) || $bytes === '' || strlen($bytes) > self::SIGNATURE_MAX || ! str_starts_with($bytes, "\x89PNG\r\n\x1a\n")
            || ! str_ends_with($bytes, "IEND\xaeB`\x82")) {
            self::bad('image', 'La firma debe ser una imagen PNG válida de hasta 2 MB.');
        }
        $info = @getimagesizefromstring($bytes);
        if (! is_array($info) || ($info[2] ?? null) !== IMAGETYPE_PNG || $info[0] < 16 || $info[1] < 16 || $info[0] > 5000 || $info[1] > 5000) {
            self::bad('image', 'La firma debe ser una imagen PNG válida (de 16 a 5000 píxeles por lado).');
        }
        return ['signer_id' => strtolower($signer), 'image' => $bytes, 'sha256' => hash('sha256', $bytes), 'size' => strlen($bytes), 'width' => (int) $info[0], 'height' => (int) $info[1]];
    }
}

final class PurchaseOrderInputError extends InvalidArgumentException
{
    public function __construct(public readonly string $field, string $message)
    {
        parent::__construct($message);
    }
}
