<?php

declare(strict_types=1);

namespace App\Libraries;

use DateTimeImmutable;
use InvalidArgumentException;

/**
 * Servicios Operativos · validación de las escrituras (el servidor es la autoridad; mismas reglas que
 * src/views/services/newRequestModel.mjs y serviceFormModel.mjs):
 * - requisition(): requisición maestra de servicio (sección 2 «+ Nueva solicitud», paso 3).
 * - service(): expediente del servicio en service_orders (formulario «Nuevo servicio»).
 * Cada error lleva el campo (ServiceInputError::$field) para marcarlo en la interfaz.
 */
final class ServiceWriteInput
{
    /** Los 9 servicios del asistente original (se aceptan aunque no estén en service_types: quedan como tipo de origen). */
    public const ORIGINAL_TYPES = ['Suministro de agua', 'Transporte', 'Transporte de personal', 'Gestión Rise X', 'Servicio de grúa', 'Montacargas', 'Recarga de gasolina', 'Last Mile Deliveries', 'Otro servicio'];
    /** Estatus del expediente (diseño original; también se aceptan los registrados en service_orders.legacy_status). */
    public const STATUSES = ['Solicitado', 'Cotizado', 'Autorizado', 'Programado', 'En ejecución', 'Pendiente de información', 'Pendiente de aprobación', 'Completado', 'Listo para facturar', 'Facturado', 'Cancelado'];
    public const AUTH_TYPES = ['Orden de Compra (PO) del cliente', 'Orden de Servicio (SO) del cliente', 'Contrato / Call-off vigente', 'Correo de autorización', 'Confirmación en portal del cliente', 'Emergencia / autorización verbal'];
    public const AUTH_STATUSES = ['Pendiente de documento', 'Autorizada / recibida', 'Pendiente de regularización', 'Rechazada'];
    /** «Datos específicos» por tipo (claves de details_json del original); los demás tipos no admiten claves. */
    public const DETAIL_SCHEMAS = [
        'suministro de agua' => ['supplier', 'vehicle', 'plates', 'operator', 'volume', 'deliveryPlace', 'ticket', 'startTime', 'endTime'],
        'transporte' => ['origin', 'destination', 'vehicleType', 'vehicle', 'plates', 'operator', 'cargo', 'weight', 'pod', 'departure', 'arrival'],
        'last mile deliveries' => ['origin', 'destination', 'guide', 'packages', 'weight', 'vehicle', 'operator', 'recipient', 'pod', 'deliveryTime'],
        'gestion rise x' => ['site', 'platformUser', 'requestObject', 'subjectName', 'externalReference', 'captureDate', 'approvalDate', 'result', 'captureTime'],
    ];
    public const CURRENCIES = ['MXN', 'USD', 'EUR'];

    public static function uuid(mixed $v): bool
    {
        return is_string($v) && preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/Di', $v) === 1;
    }

    /** Minúsculas, sin acentos y con espacios simples (igual que fold() de la interfaz). */
    public static function fold(string $s): string
    {
        if (class_exists(\Normalizer::class)) {
            $s = preg_replace('/\p{Mn}/u', '', (string) \Normalizer::normalize($s, \Normalizer::FORM_D)) ?? $s;
        }
        return trim((string) preg_replace('/\s+/u', ' ', mb_strtolower($s, 'UTF-8')));
    }

    /** Código a partir de la etiqueta: «En ejecución» → en_ejecucion; «Gestión Rise X» → gestion_rise_x. */
    public static function slug(string $s): string
    {
        return trim((string) preg_replace('/[^a-z0-9]+/', '_', self::fold($s)), '_');
    }

    private static function bad(string $field, string $message): never
    {
        throw new ServiceInputError($field, $message);
    }

    private static function keys(array $v, array $allowed, string $field): void
    {
        foreach (array_keys($v) as $k) {
            if (! in_array($k, $allowed, true)) {
                self::bad($field, 'Campo no admitido: ' . $k);
            }
        }
    }

    private static function text(mixed $v, string $field, int $max, bool $required = false, bool $multiline = false, string $missing = ''): ?string
    {
        if ($v === null || $v === '') {
            if ($required) {
                self::bad($field, $missing ?: 'Este dato es obligatorio.');
            }
            return null;
        }
        if (! is_string($v) || preg_match('//u', $v) !== 1) {
            self::bad($field, 'Texto inválido.');
        }
        $t = trim($v);
        if ($t === '') {
            if ($required) {
                self::bad($field, $missing ?: 'Este dato es obligatorio.');
            }
            return null;
        }
        $control = $multiline ? '/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/' : '/[\x00-\x1f\x7f]/';
        if (mb_strlen($t, 'UTF-8') > $max || preg_match($control, $t) === 1) {
            self::bad($field, 'El campo admite hasta ' . number_format($max) . ' caracteres sin caracteres de control.');
        }
        return $t;
    }

    private static function date(mixed $v, string $field, bool $required, string $label): ?string
    {
        if ($v === null || $v === '') {
            if ($required) {
                self::bad($field, 'Captura ' . $label . ' válida.');
            }
            return null;
        }
        $d = is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/D', $v) === 1 ? DateTimeImmutable::createFromFormat('!Y-m-d', $v) : false;
        if (! $d || $d->format('Y-m-d') !== $v || $v < '1000-01-01') {
            self::bad($field, ucfirst($label) . ' no es válida.');
        }
        return $v;
    }

    private static function decimal(mixed $v, string $field, string $label, bool $positive = false): string
    {
        if ($v === null || $v === '') {
            $v = $positive ? '' : '0';
        }
        if (! is_string($v) || preg_match('/^(?:0|[1-9]\d{0,13})(?:\.\d{1,6})?$/D', $v) !== 1 || ($positive && preg_match('/^0(?:\.0+)?$/D', $v) === 1)) {
            self::bad($field, $positive ? 'La cantidad debe ser mayor a cero (hasta seis decimales, sin separadores).' : $label . ' debe ser un número mayor o igual a cero, sin separadores y con hasta seis decimales.');
        }
        return $v;
    }

    /** service_type_code (catálogo service_types) o, si no está en el catálogo, uno de los 9 servicios del original. */
    private static function serviceType(array $j): array
    {
        $code = $j['service_type_code'] ?? null;
        if ($code !== null && (! is_string($code) || preg_match('/^[A-Za-z0-9_.:-]{1,64}$/D', $code) !== 1)) {
            self::bad('service', 'Tipo de servicio inválido.');
        }
        $label = self::text($j['service_type'] ?? null, 'service', 255, true, false, 'Regresa al paso 2 y selecciona el servicio que se realizará.');
        return ['code' => $code, 'label' => $label];
    }

    private static function client(mixed $v): string
    {
        if (! self::uuid($v)) {
            self::bad('client_id', 'Selecciona el cliente.');
        }
        return strtolower($v);
    }

    /** Sección 2 «+ Nueva solicitud» → requisición maestra de servicio (ruta service, una partida «1 servicio»). */
    public static function requisition(mixed $j): array
    {
        if (! is_array($j) || array_is_list($j)) {
            self::bad('form', 'Se requiere la requisición del servicio.');
        }
        self::keys($j, ['service_type_code', 'service_type', 'client_id', 'folio', 'internal_reference', 'project', 'contract', 'request_date', 'need_date',
            'requester_name', 'requester_email', 'delivery_place', 'description'], 'form');
        $type = self::serviceType($j);
        $out = [
            'service_type_code' => $type['code'], 'service_type' => $type['label'], 'client_id' => self::client($j['client_id'] ?? null),
            'folio' => self::text($j['folio'] ?? null, 'folio', 128, true, false, 'Captura el folio / requisición del cliente o usa ⚙ Generar.'),
            'internal_reference' => self::text($j['internal_reference'] ?? null, 'reference', 255),
            'project' => self::text($j['project'] ?? null, 'project', 255, true, false, 'Captura el proyecto / instalación.'),
            'contract' => self::text($j['contract'] ?? null, 'contract', 255),
            'request_date' => self::date($j['request_date'] ?? null, 'request_date', true, 'una fecha de solicitud'),
            'need_date' => self::date($j['need_date'] ?? null, 'need_date', false, 'la fecha requerida'),
            'requester_name' => self::text($j['requester_name'] ?? null, 'requester_name', 255, true, false, 'Captura el nombre del solicitante del cliente.'),
            'requester_email' => self::text($j['requester_email'] ?? null, 'requester_email', 254, true, false, 'Captura el correo del solicitante.'),
            'delivery_place' => self::text($j['delivery_place'] ?? null, 'place', 16000, false, true),
            'description' => self::text($j['description'] ?? null, 'description', 16000, false, true),
        ];
        if (preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]+$/uD', $out['requester_email']) !== 1) {
            self::bad('requester_email', 'Captura un correo válido del solicitante.');
        }
        return $out;
    }

    /** Formulario «Nuevo servicio» → expediente en service_orders, vinculado a su requisición maestra. */
    public static function service(mixed $j): array
    {
        if (! is_array($j) || array_is_list($j)) {
            self::bad('form', 'Se requiere el expediente del servicio.');
        }
        self::keys($j, ['requisition_id', 'service_type_code', 'service_type', 'client_id', 'project', 'contract', 'request_date', 'required_date', 'responsible', 'status',
            'authorization', 'requires_supplier', 'supplier_id', 'purchase_order_id', 'quantity', 'unit', 'cost', 'price', 'details', 'description', 'notes'], 'form');
        if (! self::uuid($j['requisition_id'] ?? null)) {
            self::bad('requisition', 'Falta la requisición maestra del servicio: créala en «+ Nueva solicitud».');
        }
        $type = self::serviceType($j);
        $a = $j['authorization'] ?? [];
        if (! is_array($a) || ($a !== [] && array_is_list($a))) {
            self::bad('auth_type', 'Autorización inválida.');
        }
        self::keys($a, ['type', 'status', 'reference', 'date', 'amount', 'currency', 'valid_until'], 'auth_type');
        $currency = $a['currency'] ?? 'MXN';
        if (! in_array($currency, self::CURRENCIES, true)) {
            self::bad('auth_currency', 'Selecciona la moneda.');
        }
        $requires = $j['requires_supplier'] ?? false;
        if (! is_bool($requires)) {
            self::bad('requires', 'Indica si requiere proveedor externo.');
        }
        $supplier = $j['supplier_id'] ?? null;
        $po = $j['purchase_order_id'] ?? null;
        if ($supplier !== null && $supplier !== '' && ! self::uuid($supplier)) {
            self::bad('supplier_id', 'El proveedor seleccionado ya no está disponible.');
        }
        if ($po !== null && $po !== '' && ! self::uuid($po)) {
            self::bad('po_id', 'La OC seleccionada no corresponde al proveedor.');
        }
        $supplier = $requires && $supplier ? strtolower($supplier) : null;
        $po = $supplier && $po ? strtolower($po) : null;
        $details = $j['details'] ?? [];
        if (! is_array($details) || ($details !== [] && array_is_list($details))) {
            self::bad('details', 'Datos específicos inválidos.');
        }
        $schema = self::DETAIL_SCHEMAS[self::fold($type['label'])] ?? [];
        $clean = [];
        foreach ($details as $k => $v) {
            if (! in_array($k, $schema, true)) {
                self::bad('detail-' . $k, 'Dato específico no admitido para este tipo de servicio: ' . $k);
            }
            if (! is_string($v) || mb_strlen(trim($v), 'UTF-8') > 500 || preg_match('/[\x00-\x1f\x7f]/', $v) === 1) {
                self::bad('detail-' . $k, 'Los datos específicos admiten hasta 500 caracteres por campo.');
            }
        }
        foreach ($schema as $k) {
            $clean[$k] = trim((string) ($details[$k] ?? ''));
        }
        $status = self::text($j['status'] ?? null, 'status', 128, true, false, 'Selecciona el estatus.');
        $unit = self::text($j['unit'] ?? null, 'unit', 128, true, false, 'Captura la unidad (p. ej. servicio, viaje, hora).');
        return [
            'requisition_id' => strtolower($j['requisition_id']), 'service_type_code' => $type['code'], 'service_type' => $type['label'],
            'client_id' => self::client($j['client_id'] ?? null),
            'project' => self::text($j['project'] ?? null, 'project', 255), 'contract' => self::text($j['contract'] ?? null, 'contract', 255),
            'request_date' => self::date($j['request_date'] ?? null, 'request_date', true, 'una fecha de solicitud'),
            'required_date' => self::date($j['required_date'] ?? null, 'need_date', false, 'la fecha requerida'),
            'responsible' => self::text($j['responsible'] ?? null, 'responsible', 255), 'status' => $status,
            'authorization' => [
                'type' => self::text($a['type'] ?? null, 'auth_type', 128), 'status' => self::text($a['status'] ?? null, 'auth_status', 128) ?? 'Pendiente de documento',
                'reference' => self::text($a['reference'] ?? null, 'auth_reference', 255),
                'date' => self::date($a['date'] ?? null, 'auth_date', false, 'la fecha de autorización'),
                'amount' => self::decimal($a['amount'] ?? null, 'auth_amount', 'El monto autorizado'), 'currency' => $currency,
                'valid_until' => self::date($a['valid_until'] ?? null, 'auth_valid_until', false, 'la vigencia / fecha límite'),
            ],
            'requires_supplier' => $requires, 'supplier_id' => $supplier, 'purchase_order_id' => $po,
            'quantity' => self::decimal($j['quantity'] ?? null, 'quantity', 'La cantidad', true), 'unit' => $unit,
            'cost' => self::decimal($j['cost'] ?? null, 'cost', 'El costo interno'), 'price' => self::decimal($j['price'] ?? null, 'price', 'El precio al cliente'),
            'details' => $clean, 'detail_schema_code' => 'legacy_' . self::slug($type['label']),
            'description' => self::text($j['description'] ?? null, 'description', 16000, false, true), 'notes' => self::text($j['notes'] ?? null, 'notes', 16000, false, true),
        ];
    }
}

final class ServiceInputError extends InvalidArgumentException
{
    public function __construct(public readonly string $field, string $message)
    {
        parent::__construct($message);
    }
}
