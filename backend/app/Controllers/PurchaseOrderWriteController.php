<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ClientInput;
use App\Libraries\PurchaseOrderConflict;
use App\Libraries\PurchaseOrderInputError;
use App\Libraries\PurchaseOrderWriteInput;
use App\Libraries\PurchaseOrderWriteRepository;
use App\Libraries\PurchaseOrderWriteUnavailable;
use App\Libraries\ModuleAccess;
use App\Libraries\SupplyAuthRepository;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/**
 * Órdenes de Compra · escrituras (Master Admin, cuenta supplyflow_powrite_local; 7 dic 2026):
 * - GET  /api/v1/purchase-orders/write-status                       diagnóstico de solo lectura de la cuenta (sin secretos).
 * - POST /api/v1/purchase-orders/{id}/modification-requests         «Solicitud de modificación de Orden de Compra» (tarjeta 2).
 * - POST /api/v1/purchase-orders/{id}/signatures/{rol}              firmas de la tarjeta 6, rol buyer («Compró / Comprador»),
 *                                                                    preparer («Preparó») o authorizer («Autorizó», solo en una OC
 *                                                                    ya autorizada): Master Admin a nombre de la persona asignada;
 *                                                                    no reemplaza una firma existente; no cambia la OC.
 * - GET  /api/v1/purchase-orders/{id}/signatures/{rol}              imagen privada de esa firma para el formato (solo lectura).
 * Sesión, CSRF (X-SF-CSRF), JSON, Idempotency-Key y errores comunes. No aprueba ni rechaza solicitudes, no genera la Rev. N
 * (MODIFICAR OC) y no autoriza, emite, edita, cancela ni elimina OC.
 */
final class PurchaseOrderWriteController extends BaseController
{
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
    private const ROLE_SECTIONS = [ModuleAccess::PURCHASE_ORDERS];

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

    /** Common write boundary: session, role, CSRF, JSON, size and Idempotency-Key. Returns [json, key] or an error response. */
    private function boundary(int $maxBytes = 65536): array|ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        if (strlen((string) $this->request->getBody()) > $maxBytes) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'Solicitud demasiado grande.');
        }
        $key = $this->request->getHeaderLine('Idempotency-Key');
        if (! ClientInput::uuidValid($key)) {
            return $this->fail(422, 'IDEMPOTENCY_REQUIRED', 'Falta la identificación de la solicitud. Actualiza la pantalla y vuelve a intentarlo.');
        }
        try {
            $json = json_decode((string) $this->request->getBody(), true, 8, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            $json = null;
        }
        return [$json, strtolower($key)];
    }

    private function handle(Throwable $e, string $invalid): ResponseInterface
    {
        if ($e instanceof PurchaseOrderInputError) {
            return $this->fail(422, $invalid, $e->getMessage(), ['field' => $e->field]);
        }
        if ($e instanceof PurchaseOrderConflict) {
            return $this->fail($e->status, $e->errorCode, $e->getMessage(), $e->field ? ['field' => $e->field] : []);
        }
        if ($e instanceof PurchaseOrderWriteUnavailable) {
            $messages = [
                'PO_WRITE_NOT_PROVISIONED' => 'El guardado de Órdenes de Compra no está disponible en este equipo. Para habilitarlo, contacta al administrador del sistema. No se guardó nada.',
                'PO_WRITE_ACCOUNT_REJECTED' => 'El guardado de Órdenes de Compra no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.',
            ];
            $code = $e->getMessage();
            return $this->fail(503, $code, $messages[$code] ?? 'No fue posible guardar en este momento. Intenta de nuevo; no se guardó nada.');
        }
        $errno = $e instanceof \mysqli_sql_exception ? (int) $e->getCode() : 0;
        if (in_array($errno, [1142, 1143, 1044], true)) {
            return $this->fail(503, 'PO_WRITE_GRANTS_INCOMPLETE', 'El guardado de Órdenes de Compra no está disponible por un problema de configuración. Contacta al administrador del sistema. No se guardó nada.');
        }
        if ($errno === 1062) {
            return $this->fail(409, 'DUPLICATE_FOLIO', 'Otra solicitud tomó el mismo folio al mismo tiempo. No se guardó nada; vuelve a intentarlo.');
        }
        if ($e instanceof \RuntimeException && $e->getMessage() === 'PO_STORAGE_UNAVAILABLE') {
            log_message('error', 'SupplyFlow purchase orders signature storage unavailable.');
            return $this->fail(503, 'PO_STORAGE_UNAVAILABLE', 'No fue posible guardar la imagen de la firma en este momento. Intenta de nuevo; no se guardó nada.');
        }
        log_message('error', 'SupplyFlow purchase orders write failed: ' . get_class($e) . ' errno ' . $errno);
        return $this->fail(503, 'PO_WRITE_UNAVAILABLE', 'No se pudo completar el guardado. No se confirmaron cambios parciales.');
    }

    public function writeStatus(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_FILTER', 'Parámetros de consulta inválidos.');
        }
        $body = ['enabled' => false, 'code' => 'PO_WRITE_UNAVAILABLE', 'expected_grants' => PurchaseOrderWriteRepository::expectedGrants(), 'missing_grants' => [], 'read_only' => true];
        try {
            $missing = (new PurchaseOrderWriteRepository())->missingGrants();
            $body['missing_grants'] = $missing;
            $body['enabled'] = $missing === [];
            $body['code'] = $missing === [] ? 'OK' : 'PO_WRITE_GRANTS_INCOMPLETE';
        } catch (PurchaseOrderWriteUnavailable $e) {
            $body['code'] = $e->getMessage();
        } catch (Throwable) {
            log_message('error', 'SupplyFlow purchase orders write status check failed.');
        }
        return $this->reply(200, $body);
    }

    public function createModificationRequest(string $id = ''): ResponseInterface
    {
        $b = $this->boundary();
        if ($b instanceof ResponseInterface) {
            return $b;
        }
        [$json, $key] = $b;
        if (! PurchaseOrderWriteInput::uuid($id)) {
            return $this->fail(404, 'PO_NOT_FOUND', 'La orden de compra no existe o ya no está disponible.');
        }
        try {
            $p = PurchaseOrderWriteInput::modificationRequest($json);
            $out = (new PurchaseOrderWriteRepository())->createModificationRequest((int) $this->actor['organization_id'], (int) $this->actor['id'], strtolower($id), $p, $key);
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_MODIFICATION_REQUEST');
        }
    }

    /**
     * Tarjeta 6 «Formato de Orden de Compra»: firma «Compró / Comprador», «Preparó» o «Autorizó» capturada por un Master Admin a
     * nombre de la persona asignada en la OC. La ruta solo admite los roles buyer|preparer|authorizer.
     */
    public function recordSignature(string $id = '', string $role = ''): ResponseInterface
    {
        $b = $this->boundary(3145728);
        if ($b instanceof ResponseInterface) {
            return $b;
        }
        if (! ModuleAccess::isMaster($this->actor)) { // firma registrada a nombre de otra persona: solo Master Admin (11 dic 2026)
            [$code, $msg] = ModuleAccess::masterOnly('El registro de firmas «Compró», «Preparó» y «Autorizó»');
            return $this->fail(403, $code, $msg);
        }
        [$json, $key] = $b;
        if (! PurchaseOrderWriteInput::uuid($id)) {
            return $this->fail(404, 'PO_NOT_FOUND', 'La orden de compra no existe o ya no está disponible.');
        }
        try {
            if (! isset(PurchaseOrderWriteRepository::SIGN_ROLES[$role])) {
                return $this->fail(404, 'SIGNATURE_ROLE_UNKNOWN', 'Firma no reconocida.');
            }
            $p = PurchaseOrderWriteInput::signature($json, $role);
            $actor = ['id' => (int) $this->actor['id'], 'session_id' => (int) $this->actor['session_id'], 'public_id' => (string) $this->actor['public_id']];
            $out = (new PurchaseOrderWriteRepository())->recordSignature((int) $this->actor['organization_id'], $actor, $role, strtolower($id), $p, $key);
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_SIGNATURE');
        }
    }

    /** Imagen de la firma de un rol registrada en SupplyFlow (data URL) para la vista previa y la impresión. */
    public function signature(string $id = '', string $role = ''): ResponseInterface
    {
        if ($denied = $this->authorize('read')) {
            return $denied;
        }
        if ($this->request->getGet() !== []) {
            return $this->fail(422, 'INVALID_FILTER', 'Parámetros de consulta inválidos.');
        }
        if (! PurchaseOrderWriteInput::uuid($id)) {
            return $this->fail(404, 'PO_NOT_FOUND', 'La orden de compra no existe o ya no está disponible.');
        }
        try {
            if (! isset(PurchaseOrderWriteRepository::SIGN_ROLES[$role])) {
                return $this->fail(404, 'SIGNATURE_ROLE_UNKNOWN', 'Firma no reconocida.');
            }
            return $this->reply(200, (new PurchaseOrderWriteRepository())->signature((int) $this->actor['organization_id'], strtolower($id), $role));
        } catch (Throwable $e) {
            return $this->handle($e, 'INVALID_SIGNATURE');
        }
    }
}
