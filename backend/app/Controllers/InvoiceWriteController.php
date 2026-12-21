<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ClientInput;
use App\Libraries\InvoiceConflict;
use App\Libraries\InvoiceInputError;
use App\Libraries\InvoiceReadRepository;
use App\Libraries\InvoiceWriteInput;
use App\Libraries\InvoiceWriteRepository;
use App\Libraries\InvoiceWriteUnavailable;
use App\Libraries\ReceptionReadRepository;
use App\Libraries\ModuleAccess;
use App\Libraries\SupplyAuthRepository;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/**
 * Factura · escrituras (Master Admin, cuenta supplyflow_invoicewrite_local; 8 dic 2026):
 * - GET    /api/v1/invoices/write-status    diagnóstico de solo lectura de la cuenta y del almacenamiento privado (sin secretos).
 * - POST   /api/v1/invoices                 registro (multipart/form-data: «payload» JSON + «file» PDF/XML/PNG/JPG ≤ 8 MB). La
 *                                            requisición debe estar recibida al 100 % y aceptada por el cliente.
 * - PUT    /api/v1/invoices/{id}            edición (JSON; «file» opcional en base64 = nueva revisión del documento; If-Match).
 * - PATCH  /api/v1/invoices/{id}/cancel     cancelación con motivo (If-Match).
 * - DELETE /api/v1/invoices/{id}            eliminación LÓGICA con número de confirmación y motivo (If-Match).
 * Sesión, CSRF (X-SF-CSRF + cookie + Origin), tamaño máximo, Idempotency-Key y errores comunes. Solo las facturas registradas
 * en SupplyFlow se editan, cancelan o eliminan; las importadas son de consulta. No hay ninguna validación de «modo consulta»:
 * la autorización la deciden la sesión, el rol y los permisos SQL de la cuenta.
 */
final class InvoiceWriteController extends BaseController
{
    /** Cuerpo máximo (por debajo de client_max_body_size 12m de Nginx y post_max_size 12M de PHP). */
    private const MAX_BODY = 12000000;
    private const VERSION = '/^"([1-9][0-9]{0,8})"$/D';
    private const UUID = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/Di';
    private array $actor = [];

    private function reply(int $status, array $data): ResponseInterface
    {
        return $this->response->setStatusCode($status)->setHeader('Cache-Control', 'private, no-store')->setHeader('X-Content-Type-Options', 'nosniff')->setJSON($data);
    }

    private function fail(int $status, string $code, string $message, array $extra = []): ResponseInterface
    {
        return $this->reply($status, ['error' => ['code' => $code, 'message' => $message] + $extra]);
    }

    /** Sección del rol dueña de estos registros (11 dic 2026, ModuleAccess). */
    private const ROLE_SECTIONS = [ModuleAccess::INVOICE];

    /** @param 'write'|'read'|'master' $mode */
    private function authorize(string $mode = 'write'): ?ResponseInterface
    {
        try {
            $user = (new SupplyAuthRepository())->currentUser($_COOKIE['sf_session'] ?? null);
        } catch (Throwable) {
            return $this->fail(503, 'AUTH_UNAVAILABLE', 'No es posible validar la sesión.');
        }
        if (! $user) {
            return $this->fail(401, 'NOT_AUTHENTICATED', 'Inicia sesión para continuar.');
        }
        // 11 dic 2026 (ModuleAccess): guardar = Master Admin o un rol con la sección y «Puede editar registros»; 'read' = la
        // sección; 'master' = solo Master Admin.
        $ok = match ($mode) {
            'master' => ModuleAccess::isMaster($user),
            'read' => ModuleAccess::canRead($user, self::ROLE_SECTIONS),
            default => ModuleAccess::canWrite($user, self::ROLE_SECTIONS),
        };
        if (! $ok) {
            [$code, $msg] = $mode === 'master' ? ModuleAccess::masterOnly('Esta operación') : ModuleAccess::denial($user, self::ROLE_SECTIONS, $mode !== 'read');
            return $this->fail(403, $code, $msg);
        }
        $this->actor = $user;
        return null;
    }

    private function csrfValid(): bool
    {
        $cookie = $_COOKIE['sf_csrf'] ?? '';
        $header = $this->request->getHeaderLine('X-SF-CSRF');
        $origin = $this->request->getHeaderLine('Origin');
        if ($origin !== '') {
            $parts = parse_url($origin);
            if (! is_array($parts) || ! isset($parts['host'])) {
                return false;
            }
            if (strtolower((string) $parts['host']) . (isset($parts['port']) ? ':' . $parts['port'] : '') !== strtolower($this->request->getHeaderLine('Host'))) {
                return false;
            }
        }
        return is_string($cookie) && preg_match('/^[a-f0-9]{64}$/D', $cookie) === 1 && preg_match('/^[a-f0-9]{64}$/D', $header) === 1 && hash_equals($cookie, $header);
    }

    /** Sesión, rol, CSRF, tamaño e Idempotency-Key comunes. Devuelve la clave o una respuesta de error. */
    private function common(): string|ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if ((int) $this->request->getHeaderLine('Content-Length') > self::MAX_BODY) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'La solicitud excede 12 MB: el archivo de la factura admite hasta 8 MB.');
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (! ClientInput::uuidValid($key)) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud. Actualiza la pantalla y vuelve a intentarlo.');
        }
        return strtolower($key);
    }

    /** JSON + If-Match (editar, cancelar, eliminar) → [json, key, version] o una respuesta de error. */
    private function jsonBoundary(string $id): array|ResponseInterface
    {
        $key = $this->common();
        if ($key instanceof ResponseInterface) {
            return $key;
        }
        if (! preg_match(self::UUID, $id)) {
            return $this->fail(404, 'NOT_FOUND', 'La factura no existe o ya fue eliminada.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        if (! preg_match(self::VERSION, $this->request->getHeaderLine('If-Match'), $m)) {
            return $this->fail(428, 'IF_MATCH_REQUIRED', 'Se necesita la versión vigente de la factura. Actualiza la pantalla.');
        }
        $body = (string) $this->request->getBody();
        if (strlen($body) > self::MAX_BODY) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'La solicitud excede 12 MB: el archivo de la factura admite hasta 8 MB.');
        }
        try {
            $json = json_decode($body, true, 8, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            $json = null;
        }
        return [$json, $key, (int) $m[1]];
    }

    private function handle(Throwable $e, string $invalid): ResponseInterface
    {
        if ($e instanceof InvoiceInputError) {
            return $this->fail(422, $invalid, $e->getMessage(), ['field' => $e->field]);
        }
        if ($e instanceof InvoiceConflict) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage(), $e->field ? ['field' => $e->field] : []);
        }
        if ($e instanceof InvoiceWriteUnavailable) {
            $messages = [
                'INVOICE_WRITE_NOT_PROVISIONED' => 'El guardado de Factura no está disponible en este equipo. Para habilitarlo, contacta al administrador del sistema. No se guardó nada.',
                'INVOICE_WRITE_ACCOUNT_REJECTED' => 'El guardado de Factura no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.',
            ];
            $code = $e->getMessage();
            return $this->fail(503, $code, $messages[$code] ?? 'No fue posible guardar en este momento. Intenta de nuevo; no se guardó nada.');
        }
        $errno = $e instanceof \mysqli_sql_exception ? (int) $e->getCode() : 0;
        if (in_array($errno, [1142, 1143, 1044], true)) {
            return $this->fail(503, 'INVOICE_WRITE_GRANTS_INCOMPLETE', 'El guardado de Factura no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.');
        }
        if ($errno === 1062) {
            return $this->fail(409, 'DUPLICATE_INVOICE', 'Otro registro tomó el mismo folio o número de factura al mismo tiempo. No se guardó nada; vuelve a intentarlo.');
        }
        if ($e instanceof \RuntimeException && $e->getMessage() === 'INVOICE_STORAGE_UNAVAILABLE') {
            log_message('error', 'SupplyFlow invoice private storage unavailable.');
            return $this->fail(503, 'INVOICE_STORAGE_UNAVAILABLE', 'No fue posible guardar el archivo de la factura. Contacta al administrador del sistema. No se guardó nada.');
        }
        log_message('error', 'SupplyFlow invoice write failed: ' . get_class($e) . ' errno ' . $errno);
        return $this->fail(503, 'INVOICE_WRITE_UNAVAILABLE', 'No se pudo completar el guardado. No se confirmaron cambios parciales.');
    }

    public function writeStatus(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_FILTER', 'Parámetros de consulta inválidos.');
        }
        $body = ['enabled' => false, 'code' => 'INVOICE_WRITE_UNAVAILABLE', 'expected_grants' => InvoiceWriteRepository::expectedGrants(), 'missing_grants' => [], 'read_only' => true];
        try {
            $repo = new InvoiceWriteRepository();
            $missing = $repo->missingGrants();
            $body['missing_grants'] = $missing;
            // «UUID / Folio fiscal»: capacidad real de la columna (sin límite propio de la aplicación; antes de FU1, 64 caracteres ASCII).
            $body['fiscal_uuid'] = $repo->uuidCapacity();
            $storage = InvoiceWriteRepository::storageWritable();
            $body['enabled'] = $missing === [] && $storage;
            $body['code'] = $missing !== [] ? 'INVOICE_WRITE_GRANTS_INCOMPLETE' : ($storage ? 'OK' : 'INVOICE_STORAGE_UNAVAILABLE');
        } catch (InvoiceWriteUnavailable $e) {
            $body['code'] = $e->getMessage();
        } catch (Throwable) {
            log_message('error', 'SupplyFlow invoice write status check failed.');
        }
        return $this->reply(200, $body);
    }

    private function actorRef(): array
    {
        return ['id' => (int) $this->actor['id'], 'session_id' => (int) $this->actor['session_id'], 'public_id' => (string) $this->actor['public_id']];
    }

    /** Tarjeta 1 · registro de factura con su archivo (FormData). */
    public function create(): ResponseInterface
    {
        $key = $this->common();
        if ($key instanceof ResponseInterface) {
            return $key;
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'multipart/form-data')) {
            return $this->fail(415, 'MULTIPART_REQUIRED', 'Se requiere multipart/form-data con los datos («payload») y el archivo («file»).');
        }
        $post = $this->request->getPost();
        if (! is_array($post) || $post === []) {
            // PHP descarta el cuerpo completo cuando excede post_max_size.
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'La solicitud excede el tamaño permitido: el archivo de la factura admite hasta 8 MB.');
        }
        if (array_keys($post) !== ['payload'] || array_diff(array_keys($_FILES), ['file']) !== []) {
            return $this->fail(422, 'INVALID_INVOICE', 'Campos no admitidos: se envían solo «payload» y «file».', ['field' => 'payload']);
        }
        try {
            $json = json_decode((string) $post['payload'], true, 8, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            $json = null;
        }
        $upload = $this->request->getFile('file');
        try {
            $p = InvoiceWriteInput::create($json);
            if (! $upload || $upload->getError() === UPLOAD_ERR_NO_FILE) {
                return $this->fail(422, 'INVALID_INVOICE', 'Adjunta el archivo de la factura (PDF, XML o imagen).', ['field' => 'file']);
            }
            if (in_array($upload->getError(), [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
                return $this->fail(413, 'FILE_TOO_LARGE', 'El archivo de la factura no debe exceder 8 MB.', ['field' => 'file']);
            }
            if (! $upload->isValid()) {
                return $this->fail(422, 'INVALID_INVOICE', 'El archivo no se recibió completo. Vuelve a adjuntarlo.', ['field' => 'file']);
            }
            $bytes = file_get_contents($upload->getTempName());
            $p['file'] = InvoiceWriteInput::file(is_string($bytes) ? $bytes : '', $upload->getClientName(), $upload->getClientMimeType());
            $org = (int) $this->actor['organization_id'];
            $ctx = (new InvoiceReadRepository())->context($org, $p['requisition_id']);
            if (! $ctx) {
                return $this->fail(404, 'REQUISITION_NOT_FOUND', 'La requisición no existe o ya no está disponible.', ['field' => 'requisition']);
            }
            $ready = $ctx['readiness'] ?? null;
            if (! $ready) {
                return $this->fail(409, 'REQUISITION_NOT_READY', 'La requisición ' . $ctx['requisition']['folio'] . ' aún no puede facturarse: no tiene órdenes de compra vigentes.', ['field' => 'requisition']);
            }
            if (! ($ready['invoiceable'] ?? false)) {
                // Mínimo autorizado: al menos una entrega aceptada por el cliente (la recepción al 100 % ya no se exige); el motivo se da por OC.
                $why = implode('; ', ReceptionReadRepository::readinessIssues($ready));
                return $this->fail(409, 'REQUISITION_NOT_READY', 'La requisición ' . $ctx['requisition']['folio'] . ' aún no puede facturarse: no tiene ninguna entrega aceptada por el cliente (' . $why
                    . '). Registra la recepción y el formato de entrega firmado y aceptado por el cliente en Recepción y Entrega.', ['field' => 'requisition']);
            }
            // Recepción parcial (no todas las OC recibidas al 100 % y aceptadas): se factura y queda marcada en el historial.
            $out = (new InvoiceWriteRepository())->create($org, $this->actorRef(), $p, $key, ReceptionReadRepository::receptionScope($ready));
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_INVOICE');
        }
    }

    /** Edición (If-Match); un archivo nuevo crea la revisión siguiente del documento. */
    public function update(string $id = ''): ResponseInterface
    {
        $b = $this->jsonBoundary($id);
        if ($b instanceof ResponseInterface) {
            return $b;
        }
        [$json, $key, $version] = $b;
        try {
            $p = InvoiceWriteInput::update($json);
            $out = (new InvoiceWriteRepository())->update((int) $this->actor['organization_id'], $this->actorRef(), strtolower($id), $version, $p, $key);
            return $this->reply(200, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_INVOICE');
        }
    }

    /** Cancelación con motivo (If-Match). */
    public function cancel(string $id = ''): ResponseInterface
    {
        $b = $this->jsonBoundary($id);
        if ($b instanceof ResponseInterface) {
            return $b;
        }
        [$json, $key, $version] = $b;
        try {
            $p = InvoiceWriteInput::cancel($json);
            $out = (new InvoiceWriteRepository())->cancel((int) $this->actor['organization_id'], $this->actorRef(), strtolower($id), $version, $p, $key);
            return $this->reply(200, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_CANCELLATION');
        }
    }

    /** Eliminación lógica con confirmación y motivo (If-Match). */
    public function delete(string $id = ''): ResponseInterface
    {
        $b = $this->jsonBoundary($id);
        if ($b instanceof ResponseInterface) {
            return $b;
        }
        [$json, $key, $version] = $b;
        try {
            $p = InvoiceWriteInput::delete($json);
            $out = (new InvoiceWriteRepository())->delete((int) $this->actor['organization_id'], $this->actorRef(), strtolower($id), $version, $p, $key);
            return $this->reply(200, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_DELETION');
        }
    }
}
