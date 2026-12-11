<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Libraries\ModuleAccess;
use App\Libraries\InvoiceReadRepository;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

/** Factura · consultas y descarga del archivo privado (Master Admin). Las escrituras están en InvoiceWriteController (cuenta invoicewrite). */
final class InvoiceController extends ReadOnlyModuleController
{
    /** Secciones del rol que consultan este módulo (11 dic 2026). */
    protected function readSections(): array
    {
        return [ModuleAccess::INVOICE];
    }

    private function run(array $spec, callable $fn, bool $paged = true): ResponseInterface
    {
        try {
            if ($denied = $this->guard()) {
                return $denied;
            }
            $f = $this->query($spec, $paged);
            if ($f === null) {
                return $this->fail(422, 'INVALID_FILTER', 'Parámetros de consulta inválidos.');
            }
            return $this->respond(200, $fn(new InvoiceReadRepository(), (int) $this->actor['organization_id'], $f));
        } catch (Throwable) {
            log_message('error', 'SupplyFlow invoices unavailable.');
            return $this->fail(503, 'INVOICES_UNAVAILABLE', 'No se pudo consultar Factura.');
        }
    }

    private function one(string $id, callable $fn): ResponseInterface
    {
        try {
            if ($denied = $this->guard()) {
                return $denied;
            }
            if ($this->request->getGet() !== []) {
                return $this->fail(422, 'INVALID_FILTER', 'Este recurso no acepta parámetros.');
            }
            if (! preg_match(self::UUID, $id)) {
                return $this->fail(404, 'NOT_FOUND', 'Registro no encontrado.');
            }
            $r = $fn(new InvoiceReadRepository(), (int) $this->actor['organization_id'], $id);
            return $r ? $this->respond(200, $r) : $this->fail(404, 'NOT_FOUND', 'Registro no encontrado.');
        } catch (Throwable) {
            log_message('error', 'SupplyFlow invoice detail unavailable.');
            return $this->fail(503, 'INVOICES_UNAVAILABLE', 'No se pudo consultar el registro.');
        }
    }

    public function index(): ResponseInterface
    {
        return $this->run(['q' => [self::TEXT, ''], 'client' => [self::UUID_OR_ALL, 'all'], 'state' => ['/^(all|active|pending|overdue|paid|cancelled)$/D', 'all']], fn ($r, $o, $f) => $r->list($o, $f));
    }
    public function show(string $id): ResponseInterface { return $this->one($id, fn ($r, $o, $i) => $r->show($o, $i)); }
    public function requisitions(): ResponseInterface { return $this->run([], fn ($r, $o) => $r->requisitions($o), false); }
    public function requisition(string $id): ResponseInterface { return $this->one($id, fn ($r, $o, $i) => $r->context($o, $i)); }
    public function control(): ResponseInterface { return $this->run([], fn ($r, $o) => $r->control($o), false); }

    /**
     * GET /api/v1/invoices/{id}/file · archivo vigente (PDF, XML o imagen) de una factura registrada en SupplyFlow, verificado contra
     * su SHA-256. El XML se entrega como texto plano y nada se interpreta en el origen de la aplicación (nosniff + CSP sandbox).
     */
    public function file(string $id = ''): ResponseInterface
    {
        try {
            if ($denied = $this->guard()) {
                return $denied;
            }
            if ($this->request->getGet() !== []) {
                return $this->fail(422, 'INVALID_FILTER', 'Este recurso no acepta parámetros.');
            }
            if (! preg_match(self::UUID, $id)) {
                return $this->fail(404, 'NOT_FOUND', 'Factura no encontrada.');
            }
            $f = (new InvoiceReadRepository())->file((int) $this->actor['organization_id'], strtolower($id));
            if (! $f) {
                return $this->fail(404, 'NOT_FOUND', 'Factura no encontrada.');
            }
            if (! $f['stored']) {
                return $this->fail(409, 'FILE_NOT_STORED', 'El archivo de ' . $f['folio'] . ' proviene del sistema anterior y no está en el almacenamiento privado de SupplyFlow: solo se conservan sus datos.');
            }
            $ext = ['application/pdf' => 'pdf', 'application/xml' => 'xml', 'image/png' => 'png', 'image/jpeg' => 'jpg'][$f['mime']];
            $name = $f['name'] !== '' ? $f['name'] : $f['folio'] . '.' . $ext;
            $type = $f['mime'] === 'application/xml' ? 'text/plain; charset=utf-8' : $f['mime'];
            $r = $this->response->setStatusCode(200)->setHeader('Content-Type', $type)->setHeader('Cache-Control', 'private, no-store')->setHeader('X-Content-Type-Options', 'nosniff')
                ->setHeader('X-SF-Document-Revision', (string) $f['revision'])
                ->setHeader('Content-Disposition', 'inline; filename="' . $f['folio'] . '.' . $ext . "\"; filename*=UTF-8''" . rawurlencode($name));
            if ($f['mime'] !== 'application/pdf') {
                $r->setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
            }
            return $r->setBody($f['bytes']);
        } catch (Throwable $e) {
            if ($e->getMessage() === 'INVOICE_FILE_UNAVAILABLE') {
                return $this->fail(409, 'INVOICE_FILE_UNAVAILABLE', 'El archivo registrado no está disponible en este equipo o no coincide con su huella.');
            }
            log_message('error', 'SupplyFlow invoice file unavailable.');
            return $this->fail(503, 'INVOICES_UNAVAILABLE', 'No se pudo consultar el archivo.');
        }
    }
}
