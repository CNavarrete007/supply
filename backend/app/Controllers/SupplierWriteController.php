<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ClientHistoryReadRepository;
use App\Libraries\ClientInput;
use App\Libraries\ModuleAccess;
use App\Libraries\SupplierHasHistory;
use App\Libraries\SupplierHistoryReadRepository;
use App\Libraries\SupplierInput;
use App\Libraries\SupplierWriteRepository;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/**
 * Catálogo de proveedores · POST /api/v1/catalogs/suppliers, PUT /api/v1/catalogs/suppliers/{id} (If-Match) y
 * GET /api/v1/catalogs/suppliers/{id}/logo (ver CatalogWriteController). 17 dic 2026 (autorizado por el usuario: «Habilitar eliminar»):
 * DELETE /api/v1/catalogs/suppliers/{id} (eliminación lógica solo sin historial; If-Match, {code, reason?}), igual que en Clientes.
 */
final class SupplierWriteController extends CatalogWriteController
{
    protected const ROLE_SECTIONS = [ModuleAccess::SUPPLIERS];
    protected const ENTITY_KIND = 'supplier';
    protected const LOGO_ROLE = 'supplierLogo';
    protected const INVALID_CODE = 'INVALID_SUPPLIER';
    protected const INVALID_MESSAGE = 'Revisa los datos del proveedor.';
    protected const NOT_FOUND_MESSAGE = 'Proveedor no encontrado.';
    protected const IF_MATCH_MESSAGE = 'Se necesita la versión vigente del proveedor.';
    protected const NOT_PROVISIONED_MESSAGE = 'El guardado de proveedores aún no está habilitado en este equipo (falta aprovisionar la cuenta de escritura del catálogo). No se guardaron cambios.';
    protected const UNAVAILABLE_CODE = 'SUPPLIER_WRITE_UNAVAILABLE';
    protected const UNAVAILABLE_MESSAGE = 'No se pudo guardar el proveedor. No se confirmaron cambios parciales.';

    protected function parse(mixed $json): array
    {
        return SupplierInput::payload($json);
    }

    protected function repository(): object
    {
        return new SupplierWriteRepository();
    }

    public function delete(string $id): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        if (! ClientInput::uuidValid($id)) {
            return $this->fail(404, 'NOT_FOUND', self::NOT_FOUND_MESSAGE);
        }
        $req = $this->deleteRequest('número de proveedor');
        if ($req instanceof ResponseInterface) {
            return $req;
        }
        [$code, $reason, $key, $version] = $req;
        try {
            $history = static fn (int $org, string $public): ?array => (new SupplierHistoryReadRepository())->history($org, $public);
            return $this->reply(200, (new SupplierWriteRepository())->delete((int) $this->actor['organization_id'], (int) $this->actor['id'], strtolower($id), $version, $code, $reason, $key, $history));
        } catch (SupplierHasHistory $e) {
            return $this->fail(409, 'SUPPLIER_HAS_HISTORY', 'No se puede eliminar: el proveedor tiene historial (' . ClientHistoryReadRepository::text($e->items) . '). Cámbialo a «Inactivo» en su ficha para que ya no se use; su historial se conserva.', ['history' => $e->items]);
        } catch (Throwable $e) {
            if ($e instanceof \RuntimeException && $e->getMessage() === 'SUPPLIER_HISTORY_SCHEMA_UNAVAILABLE') {
                log_message('error', 'SupplyFlow supplier delete: history schema not visible to the API account.');
                return $this->fail(503, 'SUPPLIER_HISTORY_UNAVAILABLE', 'No se pudo comprobar el historial del proveedor; no se eliminó.');
            }
            return $this->handle($e);
        }
    }
}
