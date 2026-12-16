<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ClientHasHistory;
use App\Libraries\ClientHistoryReadRepository;
use App\Libraries\ModuleAccess;
use App\Libraries\ClientInput;
use App\Libraries\ClientWriteRepository;
use CodeIgniter\HTTP\ResponseInterface;
use InvalidArgumentException;
use Throwable;

/**
 * Catálogo de clientes · POST /api/v1/catalogs/clients, PUT /api/v1/catalogs/clients/{id} (If-Match) y
 * GET /api/v1/catalogs/clients/{id}/logo. 16 dic 2026 (autorizado por el usuario): DELETE /api/v1/catalogs/clients/{id} (eliminación
 * lógica solo sin historial; If-Match, {code, reason?}) y POST /api/v1/catalogs/clients/import (importación de Excel en una
 * transacción). El portal del cliente se administra en ClientPortalAccessController.
 */
final class ClientWriteController extends CatalogWriteController
{
    protected const ROLE_SECTIONS = [ModuleAccess::CLIENTS];
    protected const ENTITY_KIND = 'client';
    protected const LOGO_ROLE = 'clientLogo';
    protected const INVALID_CODE = 'INVALID_CLIENT';
    protected const INVALID_MESSAGE = 'Revisa los datos del cliente.';
    protected const NOT_FOUND_MESSAGE = 'Cliente no encontrado.';
    protected const IF_MATCH_MESSAGE = 'Se necesita la versión vigente del cliente.';
    protected const NOT_PROVISIONED_MESSAGE = 'El guardado de clientes aún no está habilitado en este equipo (falta aprovisionar la cuenta de escritura del catálogo). No se guardaron cambios.';
    protected const UNAVAILABLE_CODE = 'CLIENT_WRITE_UNAVAILABLE';
    protected const UNAVAILABLE_MESSAGE = 'No se pudo guardar el cliente. No se confirmaron cambios parciales.';

    protected function parse(mixed $json): array
    {
        return ClientInput::payload($json);
    }

    protected function repository(): object
    {
        return new ClientWriteRepository();
    }

    /** Cuerpo JSON pequeño (eliminar) con CSRF; devuelve el arreglo o la respuesta de error. */
    private function smallJson(int $max): array|ResponseInterface
    {
        if (! $this->csrfValid()) {
            return $this->fail(403, 'CSRF_INVALID', 'Solicitud no autorizada.');
        }
        if (! str_starts_with(strtolower($this->request->getHeaderLine('Content-Type')), 'application/json')) {
            return $this->fail(415, 'JSON_REQUIRED', 'Se requiere JSON.');
        }
        $raw = (string) $this->request->getBody();
        if (strlen($raw) > $max) {
            return $this->fail(413, 'PAYLOAD_TOO_LARGE', 'Solicitud demasiado grande.');
        }
        try {
            $j = json_decode($raw, true, 64, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return $this->fail(422, self::INVALID_CODE, self::INVALID_MESSAGE, ['field' => 'body']);
        }
        return is_array($j) && ! array_is_list($j) ? $j : $this->fail(422, self::INVALID_CODE, self::INVALID_MESSAGE, ['field' => 'body']);
    }

    public function delete(string $id): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! ClientInput::uuidValid($id)) {
            return $this->fail(404, 'NOT_FOUND', self::NOT_FOUND_MESSAGE);
        }
        $j = $this->smallJson(4000);
        if ($j instanceof ResponseInterface) {
            return $j;
        }
        $code = $j['code'] ?? null;
        $reason = $j['reason'] ?? '';
        if (array_diff(array_keys($j), ['code', 'reason']) !== [] || ! is_string($code) || trim($code) === '' || mb_strlen($code) > 80) {
            return $this->fail(422, self::INVALID_CODE, 'Escribe el número de cliente para confirmar la eliminación.', ['field' => 'code']);
        }
        if (! is_string($reason) || mb_strlen(trim($reason)) > 500 || preg_match('/[\x00-\x09\x0B-\x1F\x7F]/u', $reason) === 1) {
            return $this->fail(422, self::INVALID_CODE, 'Revisa el motivo (hasta 500 caracteres).', ['field' => 'reason']);
        }
        if (! $key = $this->key()) {
            return $this->fail(422, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta la clave de solicitud.');
        }
        if (! preg_match(static::VERSION_PATTERN, $this->request->getHeaderLine('If-Match'), $m)) {
            return $this->fail(428, 'IF_MATCH_REQUIRED', self::IF_MATCH_MESSAGE);
        }
        try {
            $history = static fn (int $org, string $public): ?array => (new ClientHistoryReadRepository())->history($org, $public);
            return $this->reply(200, (new ClientWriteRepository())->delete((int) $this->actor['organization_id'], (int) $this->actor['id'], strtolower($id), (int) $m[1], trim($code), trim($reason), $key, $history));
        } catch (ClientHasHistory $e) {
            return $this->fail(409, 'CLIENT_HAS_HISTORY', 'No se puede eliminar: el cliente tiene historial (' . ClientHistoryReadRepository::text($e->items) . '). Cámbialo a «Inactivo» en su ficha para que ya no se use; su historial se conserva.', ['history' => $e->items]);
        } catch (Throwable $e) {
            if ($e instanceof \RuntimeException && $e->getMessage() === 'CLIENT_HISTORY_SCHEMA_UNAVAILABLE') {
                log_message('error', 'SupplyFlow client delete: history schema not visible to the API account.');
                return $this->fail(503, 'CLIENT_HISTORY_UNAVAILABLE', 'No se pudo comprobar el historial del cliente; no se eliminó.');
            }
            return $this->handle($e);
        }
    }

    public function import(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        $j = $this->smallJson(6 * 1024 * 1024);
        if ($j instanceof ResponseInterface) {
            return $j;
        }
        try {
            $p = ClientInput::import($j);
        } catch (InvalidArgumentException $e) {
            return $this->fail(422, 'INVALID_IMPORT', 'El contenido de la importación no es válido. Vuelve a cargar el archivo.', ['field' => $e->getMessage()]);
        }
        if (! $key = $this->key()) {
            return $this->fail(422, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta la clave de solicitud.');
        }
        try {
            @set_time_limit(300);
            $out = (new ClientWriteRepository())->import((int) $this->actor['organization_id'], (int) $this->actor['id'], $p, $key);
            return $this->reply($out['replayed'] ? 200 : 201, $out);
        } catch (Throwable $e) {
            return $this->handle($e);
        }
    }
}
