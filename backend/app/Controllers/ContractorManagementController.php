<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ModuleAccess;
use App\Libraries\ContractorManagementReadRepository;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/**
 * Gestión del Contratista · read-only (Master Admin). Card 1 "Registro de validación" (requisitions to
 * validate, purchasing managers, context and registered validations) and card 2 "Estrategia y lotificación" (validated
 * requisitions, supplier catalog, latest sourcing plan and RFQs per lot). Registering validations, strategies, lots or
 * lot suppliers is NOT exposed (no write routes).
 */
final class ContractorManagementController extends ReadOnlyModuleController
{
    /** Secciones del rol que consultan este módulo (11 dic 2026). */
    protected function readSections(): array
    {
        return [ModuleAccess::CONTRACTOR_MGMT];
    }

    public function validationSetup(): ResponseInterface
    {
        try {
            if ($denied = $this->guard()) {
                return $denied;
            }
            if ($this->request->getGet() !== []) {
                return $this->fail(422, 'INVALID_FILTER', 'Este recurso no acepta parámetros.');
            }
            return $this->respond(200, (new ContractorManagementReadRepository())->setup((int) $this->actor['organization_id']));
        } catch (Throwable) {
            log_message('error', 'SupplyFlow contractor management setup unavailable.');
            return $this->fail(503, 'CONTRACTOR_MANAGEMENT_UNAVAILABLE', 'No se pudo consultar Gestión del Contratista.');
        }
    }

    public function requisition(string $id): ResponseInterface
    {
        try {
            if ($denied = $this->guard()) {
                return $denied;
            }
            if ($this->request->getGet() !== []) {
                return $this->fail(422, 'INVALID_FILTER', 'Este recurso no acepta parámetros.');
            }
            if (! preg_match(self::UUID, $id)) {
                return $this->fail(404, 'NOT_FOUND', 'Requisición no encontrada.');
            }
            $r = (new ContractorManagementReadRepository())->requisition((int) $this->actor['organization_id'], $id);
            return $r ? $this->respond(200, $r) : $this->fail(404, 'NOT_FOUND', 'Requisición no encontrada.');
        } catch (Throwable) {
            log_message('error', 'SupplyFlow contractor management requisition unavailable.');
            return $this->fail(503, 'CONTRACTOR_MANAGEMENT_UNAVAILABLE', 'No se pudo consultar la requisición.');
        }
    }
    public function strategySetup(): ResponseInterface
    {
        return $this->read(fn ($r, $o) => $r->strategySetup($o), 'No se pudo consultar la estrategia de abastecimiento.');
    }

    public function strategyRequisition(string $id): ResponseInterface
    {
        if (! preg_match(self::UUID, $id)) {
            return ($denied = $this->guard()) ? $denied : $this->fail(404, 'NOT_FOUND', 'Requisición validada no encontrada.');
        }
        return $this->read(fn ($r, $o) => $r->strategyRequisition($o, $id), 'No se pudo consultar la estrategia de la requisición.', 'Requisición validada no encontrada.');
    }

    public function validations(): ResponseInterface
    {
        try {
            if ($denied = $this->guard()) {
                return $denied;
            }
            $f = $this->query(['buyer' => ['/^(all|unassigned|legacy-[0-9a-f]{16}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/D', 'all'], 'q' => [self::TEXT, '']]);
            if ($f === null) {
                return $this->fail(422, 'INVALID_FILTER', 'Parámetros de consulta inválidos.');
            }
            return $this->respond(200, (new ContractorManagementReadRepository())->validations((int) $this->actor['organization_id'], $f));
        } catch (Throwable) {
            log_message('error', 'SupplyFlow contractor management validations unavailable.');
            return $this->fail(503, 'CONTRACTOR_MANAGEMENT_UNAVAILABLE', 'No se pudo consultar la matriz de validaciones.');
        }
    }

    public function rules(): ResponseInterface
    {
        return $this->read(fn ($r, $o) => $r->rules($o), 'No se pudieron consultar las reglas inteligentes.');
    }

    /** Guard + no query parameters + 404 when the repository returns null + safe 503. */
    private function read(callable $fn, string $error, string $notFound = ''): ResponseInterface
    {
        try {
            if ($denied = $this->guard()) {
                return $denied;
            }
            if ($this->request->getGet() !== []) {
                return $this->fail(422, 'INVALID_FILTER', 'Este recurso no acepta parámetros.');
            }
            $data = $fn(new ContractorManagementReadRepository(), (int) $this->actor['organization_id']);
            return $data === null ? $this->fail(404, 'NOT_FOUND', $notFound) : $this->respond(200, $data);
        } catch (Throwable) {
            log_message('error', 'SupplyFlow contractor management strategy unavailable.');
            return $this->fail(503, 'CONTRACTOR_MANAGEMENT_UNAVAILABLE', $error);
        }
    }
}
