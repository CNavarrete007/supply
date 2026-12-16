// Pruebas de interfaz · la campana guarda los avisos de las pantallas en MariaDB desde el 17 dic 2026 (POST /api/v1/notifications y
// /api/v1/notifications/read). Las pruebas que no son de la campana responden a esos POST como si la cuenta notifywrite no
// estuviera activada (503): no escriben nada, no cuentan como escritura inesperada y el aviso queda en «En esta sesión».
// Registrar DESPUÉS de la ruta general '**/api/**' (Playwright evalúa primero la última ruta registrada).
const BELL_WRITE = /\/api\/v1\/notifications(\/read)?$/;
const BELL_OFF = {
  status: 503,
  contentType: 'application/json',
  body: JSON.stringify({ error: { code: 'NOTIFY_WRITE_NOT_PROVISIONED', message: 'Prueba de interfaz: el guardado de la campana está desactivado.' } }),
};

async function stubBell(target) {
  await target.route(url => BELL_WRITE.test(new URL(String(url)).pathname), route => (route.request().method() === 'POST' ? route.fulfill(BELL_OFF) : route.fallback()));
}

module.exports = { stubBell, BELL_WRITE };
