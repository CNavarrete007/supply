// Campana · cliente HTTP: lee las notificaciones del usuario en sesión y, desde el 17 dic 2026 («Habilitar campana», «Solo a quien
// lo hizo»), guarda sus avisos como notificaciones propias y marca como leídas (cuenta notifywrite; CSRF e Idempotency-Key).
// Campana en tiempo real (17 dic 2026): el servidor guarda una notificación propia al terminar bien cada petición de Requisiciones y
// cambios, Cotización al cliente, OC y Recepción/entrega/factura y responde X-SF-Notification; installActionWatcher la detecta en
// cualquier respuesta y refresca la campana al instante (aquí y en las demás pestañas); getPulse se consulta cada 3 s.
import { getCsrf } from '../../apiAuth';
import { noticeKind } from './model.mjs';

const BASE = '/api/v1/notifications';
const CHANNEL = 'sf-notifications';
/** Códigos con los que el guardado no está disponible en este equipo: se deja de intentar durante unos minutos. */
const UNAVAILABLE = new Set(['NOTIFY_WRITE_NOT_PROVISIONED', 'NOTIFY_WRITE_ACCOUNT_REJECTED', 'NOTIFY_WRITE_GRANTS_INCOMPLETE']);
const PAUSE_MS = 5 * 60 * 1000;
let pausedUntil = 0;

async function readJson(response) {
  return response.json().catch(() => ({}));
}

function failure(response, body, fallback) {
  const error = new Error(response.status === 401 ? 'Tu sesión expiró. Inicia sesión nuevamente.' : body?.error?.message || fallback);
  error.status = response.status; error.code = body?.error?.code || null;
  return error;
}

export async function getNotifications({ status = 'all', page = 1, page_size = 10 } = {}, signal) {
  const qs = new URLSearchParams({ status, page: String(page), page_size: String(page_size) });
  const response = await fetch(`${BASE}?${qs}`, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
  const body = await readJson(response);
  if (!response.ok) throw failure(response, body, 'No fue posible consultar las notificaciones.');
  return body;
}

/** Pulso ligero (total, no leídas y la más reciente) que la campana consulta cada 3 s; la lista se pide solo si cambia. */
export async function getPulse(signal) {
  const response = await fetch(`${BASE}/pulse`, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
  const body = await readJson(response);
  if (!response.ok) throw failure(response, body, 'No fue posible consultar las notificaciones.');
  return body;
}

/** Diagnóstico de solo lectura: ¿está habilitado el guardado de la campana en este equipo? */
export async function getWriteStatus(signal) {
  const response = await fetch(`${BASE}/write-status`, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
  const body = await readJson(response);
  if (!response.ok) throw failure(response, body, 'No fue posible consultar el guardado de la campana.');
  if (body.enabled) pausedUntil = 0;
  return body;
}

async function post(path, payload, extraHeaders = {}) {
  const csrf = await getCsrf();
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-SF-CSRF': csrf || '', ...extraHeaders },
    body: JSON.stringify(payload),
  });
  const body = await readJson(response);
  if (!response.ok) throw failure(response, body, 'No fue posible guardar los cambios. Intenta de nuevo.');
  return body;
}

let channel = null;
function bus() {
  if (channel === null) {
    try { channel = new BroadcastChannel(CHANNEL); } catch { channel = false; }
  }
  return channel || null;
}

/**
 * Avisa a la campana de esta pestaña (evento) y a las demás pestañas abiertas (BroadcastChannel; un mismo canal no se entrega a sí
 * mismo, así que esta pestaña no se refresca dos veces) que algo cambió.
 */
export function announce(detail = {}) {
  window.dispatchEvent(new CustomEvent('sf-notifications-changed', { detail }));
  try { bus()?.postMessage({ type: 'changed' }); } catch { /* las otras pestañas se actualizan en su siguiente consulta */ }
}

/** Suscripción a cambios hechos en OTRAS pestañas. Devuelve la función para cancelarla. */
export function onOtherTabs(callback) {
  const c = bus();
  if (!c) return () => {};
  const listener = () => callback();
  c.addEventListener('message', listener);
  return () => c.removeEventListener('message', listener);
}

let lastActionAt = 0;
/** Momento (ms) en que el servidor confirmó la última notificación de una petición en esta pestaña (0 = ninguna). */
export const lastActionNotice = () => lastActionAt;

let watching = false;
/**
 * Vigila las respuestas de la API (una sola vez por pestaña): si el servidor guardó la notificación de una petición (cabecera
 * X-SF-Notification), la campana se refresca al instante en esta pestaña y en las demás. No lee ni consume el cuerpo de la respuesta.
 */
export function installActionWatcher() {
  if (watching || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  watching = true;
  const original = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const response = await original(...args);
    try {
      const id = response?.headers?.get?.('X-SF-Notification');
      if (id) { lastActionAt = Date.now(); announce({ action: id }); }
    } catch { /* la campana se actualiza igual con su pulso */ }
    return response;
  };
}

function key() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Guarda un aviso de la pantalla como notificación propia del usuario en sesión. Si la respuesta se pierde, reintenta UNA vez con
 * la misma Idempotency-Key (el servidor no lo duplica). Lanza Error con status/code si no se guardó.
 */
export async function saveNotice(title, message, kind) {
  if (Date.now() < pausedUntil) {
    const error = new Error('El guardado de la campana no está disponible en este equipo.');
    error.code = 'NOTIFY_WRITE_PAUSED';
    throw error;
  }
  const payload = { title: String(title ?? '').trim().slice(0, 160) || 'Aviso', message: message == null ? null : String(message).slice(0, 2000), kind: noticeKind(kind) };
  const idempotencyKey = key();
  for (let attempt = 0; ; attempt += 1) {
    try {
      const body = await post('', payload, { 'Idempotency-Key': idempotencyKey });
      announce({ notification: body.notification, summary: body.summary });
      return body;
    } catch (error) {
      if (UNAVAILABLE.has(error.code)) pausedUntil = Date.now() + PAUSE_MS;
      if (error.status === undefined && attempt === 0) { await new Promise(r => setTimeout(r, 1500)); continue; }
      throw error;
    }
  }
}

/** Marca como leídas las notificaciones indicadas (ids públicos) o todas las no leídas ({ all: true }). */
export async function markRead({ ids = null, all = false } = {}) {
  const body = await post('/read', all ? { all: true } : { ids });
  announce({ summary: body.summary, read: all ? 'all' : ids });
  return body;
}
