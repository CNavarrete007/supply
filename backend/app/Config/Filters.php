<?php

namespace Config;

use App\Filters\ActionNotice;
use App\Filters\ApiBoundary;
use CodeIgniter\Config\Filters as BaseFilters;

class Filters extends BaseFilters
{
    public array $aliases = ['apiBoundary' => ApiBoundary::class, 'actionNotice' => ActionNotice::class];
    public array $required = ['before' => ['apiBoundary'], 'after' => ['apiBoundary']];
    // Campana en tiempo real (17 dic 2026): notificación propia al terminar bien una petición de ActionNoticeRules (todos los formularios).
    // «before» identifica a la persona al inicio de la petición (el cambio de contraseña cierra su sesión antes de «after»).
    public array $globals = ['before' => ['actionNotice'], 'after' => ['actionNotice']];
    public array $methods = [];
    public array $filters = [];
}
