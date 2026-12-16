// Clientes · escrituras adicionales de la ficha y la matriz (16 dic 2026), todas con sesión, CSRF e Idempotency-Key:
//  - Eliminación LÓGICA sin historial: DELETE /api/v1/catalogs/clients/{id} (If-Match = versión; JSON {code, reason}).
//  - Importación de Excel: POST /api/v1/catalogs/clients/import (JSON; el servidor reclasifica cada fila).
//  - Portal del cliente (Master Admin): GET …/{id}/portal, POST …/{id}/portal/key (clave generada por el sistema, se muestra UNA
//    vez) y POST …/{id}/portal/disable. La clave nunca se guarda en el navegador ni se escribe en la consola.
import { csrf } from '../catalog/writeApi';

const base = id => `/api/v1/catalogs/clients/${encodeURIComponent(String(id || ''))}`;
async function send(url, { method = 'POST', key, version, body }) {
  const token = await csrf();
  const r = await fetch(url, {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-SF-CSRF': token, 'Idempotency-Key': key, ...(version ? { 'If-Match': `"${version}"` } : {}) },
    body: JSON.stringify(body ?? {}),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

export const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`);

export const deleteClient = (id, { version, code, reason, key }) => send(base(id), { method: 'DELETE', key, version, body: { code, ...(reason ? { reason } : {}) } });
export const importClients = (payload, key) => send('/api/v1/catalogs/clients/import', { key, body: payload });

export async function portalStatus(id, signal) {
  const r = await fetch(`${base(id)}/portal`, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}
export const issuePortalKey = (id, key) => send(`${base(id)}/portal/key`, { key, body: {} });
export const disablePortal = (id, reason, key) => send(`${base(id)}/portal/disable`, { key, body: reason ? { reason } : {} });
