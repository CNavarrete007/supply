<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ModuleAccess;
use App\Libraries\CatalogReadRepository;
use App\Libraries\ClientInput;
use App\Libraries\ContractorInput;
use App\Libraries\ContractorReadRepository;
use App\Libraries\ContractorWriteRepository;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/**
 * Contratista (cuenta catalogwrite; Master Admin, CSRF, JSON e Idempotency-Key; mismas reglas de ContractorInput):
 * - POST /api/v1/contractors          alta de una empresa contratista dentro de la organización de la sesión (C1, 3 dic 2026:
 *                                      tabla contractor_companies; id, public_id y versión 1) → 201.
 * - PUT  /api/v1/contractors/{id}     edición de la empresa de la sesión (If-Match = versión de updated_at) o de una empresa
 *                                      registrada (If-Match = row_version).
 * - GET  /api/v1/contractors/{id}/logo logotipo guardado desde SupplyFlow.
 * No elimina empresas ni cambia el estatus o la empresa activa; nunca crea filas en `organizations`.
 */
final class ContractorWriteController extends CatalogWriteController
{
    protected const ROLE_SECTIONS = [ModuleAccess::CONTRACTOR];
    protected const ENTITY_KIND = 'organization';
    protected const INVALID_CODE = 'INVALID_CONTRACTOR';
    protected const INVALID_MESSAGE = 'Revisa los datos de la empresa.';
    protected const NOT_FOUND_MESSAGE = 'Empresa no encontrada.';
    protected const IF_MATCH_MESSAGE = 'Se necesita la versión vigente de los datos de la empresa.';
    protected const NOT_PROVISIONED_MESSAGE = 'El guardado de los datos de la empresa aún no está habilitado en este equipo (falta aprovisionar la cuenta de escritura del catálogo). No se guardaron cambios.';
    protected const UNAVAILABLE_CODE = 'CONTRACTOR_WRITE_UNAVAILABLE';
    protected const UNAVAILABLE_MESSAGE = 'No se pudieron guardar los datos de la empresa. No se confirmaron cambios parciales.';
    protected const VERSION_PATTERN = '/^"([1-9][0-9]{0,15})"$/D';

    protected function parse(mixed $json): array
    {
        return ContractorInput::payload($json);
    }

    protected function repository(): object
    {
        // C1 aplicada: lo comprueba la cuenta de lectura de la API (la de escritura no ve una tabla sobre la que aún no tiene permisos).
        return (new ContractorWriteRepository())->withCompanies((new ContractorReadRepository())->companiesEnabled());
    }

    /**
     * POST /api/v1/contractors · registra una empresa contratista nueva: sesión de Master Admin, CSRF, JSON validado con
     * ContractorInput (razón social obligatoria; RFC, teléfono, correo, domicilio y logotipo opcionales), Idempotency-Key.
     * Responde 201 con {id, version: 1, legal_name, status, replayed}; el reintento con la misma clave responde 200 sin duplicar.
     * Sin la migración C1: 409 C1_MIGRATION_REQUIRED (no se guarda nada).
     */
    public function create(): ResponseInterface
    {
        if ($denied = $this->authorize()) {
            return $denied;
        }
        $p = $this->input();
        if ($p instanceof ResponseInterface) {
            return $p;
        }
        if (! $key = $this->key()) {
            return $this->fail(422, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta la clave de solicitud.');
        }
        try {
            $saved = $this->repository()->create((int) $this->actor['organization_id'], (int) $this->actor['id'], $p, $key);
            return $this->reply($saved['replayed'] ? 200 : 201, $saved);
        } catch (Throwable $e) {
            return $this->handle($e);
        }
    }

    public function logo(string $id): ResponseInterface
    {
        if ($denied = $this->authorize(false)) {
            return $denied;
        }
        if (! ClientInput::uuidValid($id) || $this->request->getGet() !== []) {
            return $this->fail(404, 'NOT_FOUND', 'Logotipo no encontrado.');
        }
        try {
            return $this->serveLogo((new CatalogReadRepository())->organizationLogo((int) $this->actor['organization_id'], strtolower($id)));
        } catch (Throwable) {
            log_message('error', 'SupplyFlow contractor logo unavailable.');
            return $this->fail(503, 'LOGO_UNAVAILABLE', 'No se pudo consultar el logotipo.');
        }
    }
}
