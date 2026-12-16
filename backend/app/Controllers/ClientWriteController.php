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

    public function delete(string $id): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! ClientInput::uuidValid($id)) {
            return $this->fail(404, 'NOT_FOUND', self::NOT_FOUND_MESSAGE);
        }
        $req = $this->deleteRequest('número de cliente');
        if ($req instanceof ResponseInterface) {
            return $req;
        }
        [$code, $reason, $key, $version] = $req;
        try {
            $history = static fn (int $org, string $public): ?array => (new ClientHistoryReadRepository())->history($org, $public);
            return $this->reply(200, (new ClientWriteRepository())->delete((int) $this->actor['organization_id'], (int) $this->actor['id'], strtolower($id), $version, $code, $reason, $key, $history));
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
