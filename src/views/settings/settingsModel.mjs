// Configuración · pestañas 1 a 5 conectadas a MariaDB (GET /api/v1/settings y /settings/email-log) y, desde el 14 dic 2026
// (autorizado por el usuario: «ayudame a autorizar en mi pc guardar los datos en MariaDB»), guardado por pestaña con
// POST /api/v1/settings/{identity|parameters|approvals|conditions|email} (cuenta settingswrite, If-Match, Idempotency-Key).
// Lógica pura (node --test): mapeo de los grupos de organization_settings del original a los formularios del diseño,
// validación (la misma que aplica el servidor), detección de cambios, cargas útiles y textos de estado.

export const LANGS = [['en', 'English'], ['es', 'Español']];
export const langLabel = code => (LANGS.find(l => l[0] === code)?.[1]) || '';
export const langCode = label => (LANGS.find(l => l[1] === label)?.[0]) || '';
// Idioma de correos al cliente: opciones del diseño ↔ código del original (emailClientLanguage).
export const EMAIL_LANGS = [['es', 'Español'], ['en', 'Inglés'], ['document', 'Usar el idioma de documentos para clientes']];
export const RULE_YES = 'Sí, aplicar automáticamente';
export const RULE_NO = 'No, requerir siempre 3 firmas';
export const MAX_CONDITIONS = 8;
/**
 * Identidad institucional de Grupo Gerez (la misma que muestran la barra lateral y los formatos): identidad PREDETERMINADA de la
 * pestaña 1 (pedido del usuario, 14 dic 2026: «que por default ya aparezca la identidad de Grupo Gerez»). Se guarda con «Guardar
 * identidad e idiomas». El logotipo es src/assets/grupo-gerez-logo.png (globo de image_923273.svg, 512 px, PNG sin metadatos).
 */
export const GEREZ_IDENTITY = Object.freeze({ nombreSistema: 'GRUPO GEREZ', textoInferior: 'Customs & Logistics Worldwide', empresaContratista: 'Trámites Aduanales Gerez S.C.' });
export const GEREZ_LOGO_NAME = 'grupo-gerez-logo.png';
/** Límite diario de destinatarios (pestaña 5): predeterminado mientras no se guarde otro (MailApp con Google Workspace) y máximo admitido. */
export const DAILY_LIMIT_DEFAULT = 1500;
export const DAILY_LIMIT_MAX = 10000;
export const TOTAL_BASES = { beforeTaxAfterDiscount: 'Subtotal después de descuento y antes de IVA', subtotal: 'Subtotal antes de IVA', total: 'Total con IVA' };
const str = v => (v === null || v === undefined ? '' : String(v));
const chars = s => [...String(s ?? '')].length;
const CONTROL = /[\x00-\x1f\x7f]/;
const CONTROL_MULTILINE = /[\x00-\x08\x0b-\x1f\x7f]/; // las condiciones admiten saltos de línea y tabuladores
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export function identityFrom(s) {
  const i = s?.identity || {};
  return { nombreSistema: str(i.system_name), textoInferior: str(i.slogan), empresaContratista: str(i.company),
    idiomaPredeterminado: langLabel(i.document_language), idiomaClientes: langLabel(i.client_document_language), idiomaProveedores: langLabel(i.supplier_document_language), logotipoUrl: null };
}
/**
 * La identidad nunca se guardó desde SupplyFlow: es la configuración importada del sistema original (Supply Base), sin usuario en
 * `organization_settings.updated_by` del grupo legacy_branding (o el grupo no existe). Entonces la pestaña 1 abre con Grupo Gerez.
 */
export const identityIsImported = s => !!s && !s.meta?.legacy_branding?.updated_by;
/** Formulario inicial de la pestaña 1: lo guardado en SupplyFlow o, si la identidad es la importada, la predeterminada de Grupo Gerez. */
export function identityInitial(s) {
  const f = identityFrom(s);
  return identityIsImported(s) ? { ...f, ...GEREZ_IDENTITY } : f;
}
export function paramsFrom(s) {
  const p = s?.parameters || {};
  return { monedaBase: str(p.currency), prefijoRequisicion: str(p.req_prefix), prefijoOrdenCompra: str(p.po_prefix), diasAlerta: str(p.alert_days), cotizacionesMinimas: str(p.min_quotes), ivaDefecto: str(p.tax_pct) };
}
export function approvalFrom(s) {
  const a = s?.approvals || {};
  return { activarRegla: a.enabled === false ? RULE_NO : a.enabled === true ? RULE_YES : '', monedaRegla: str(a.currency), limiteArticulo: str(a.item_limit), limiteTotal: str(a.total_limit) };
}
export const conditionsFrom = s => (s?.conditions || []).map((c, i) => ({ id: i + 1, activa: !!c.active, es: str(c.es), en: str(c.en) }));
export function emailFrom(s) {
  const e = s?.email || {};
  return { activarInternos: !!e.internal_enabled, copiarComprador: !!e.cc_buyer, copiarAdministradores: !!e.cc_admin, activarCliente: !!e.client_enabled,
    confirmarRequisicion: !!e.req_created, avisarAvances: !!e.process_updates, avisarCotizacion: !!e.quote_client, avisarEntrega: !!e.delivery, avisarFactura: !!e.invoice,
    nombreRemitente: str(e.sender_name), correoResponder: str(e.reply_to), idiomaCliente: (EMAIL_LANGS.find(l => l[0] === e.client_language)?.[1]) || '', maxDestinatarios: str(e.max_recipients),
    limiteDiario: s ? str(e.daily_limit ?? e.daily_limit_default ?? DAILY_LIMIT_DEFAULT) : '' };
}

const LABELS = {
  nombreSistema: 'Nombre mostrado en el sistema', textoInferior: 'Texto inferior / descripción', empresaContratista: 'Nombre de la empresa contratista', idiomaPredeterminado: 'Idioma predeterminado',
  idiomaClientes: 'Documentos para clientes', idiomaProveedores: 'Documentos para proveedores', logotipoUrl: 'Logotipo principal',
  monedaBase: 'Moneda base', prefijoRequisicion: 'Prefijo requisición', prefijoOrdenCompra: 'Prefijo Orden de Compra', diasAlerta: 'Días de alerta previos', cotizacionesMinimas: 'Cotizaciones mínimas', ivaDefecto: 'IVA por defecto %',
  activarRegla: 'Activar regla por monto', monedaRegla: 'Moneda de la regla', limiteArticulo: 'Límite por artículo', limiteTotal: 'Límite total de cotización',
  activarInternos: 'Activar correos internos', copiarComprador: 'Copiar al comprador', copiarAdministradores: 'Copiar a administradores', activarCliente: 'Activar correos al cliente',
  confirmarRequisicion: 'Confirmar requisición registrada', avisarAvances: 'Avisar avances del proceso', avisarCotizacion: 'Avisar cotización enviada', avisarEntrega: 'Avisar entrega', avisarFactura: 'Avisar factura',
  nombreRemitente: 'Nombre del remitente', correoResponder: 'Correo para responder', idiomaCliente: 'Idioma de correos al cliente', maxDestinatarios: 'Máximo de destinatarios por evento',
  limiteDiario: 'Límite diario de destinatarios',
};
export const fieldLabel = k => LABELS[k] || k;

/** Campos modificados respecto de lo leído de MariaDB (comparación de texto normalizado). */
export function changedFields(original = {}, current = {}) {
  return Object.keys(current).filter(k => str(original[k]).trim() !== str(current[k]).trim()).map(fieldLabel);
}
export function changedConditions(original = [], current = []) {
  if (original.length !== current.length) return [`Número de condiciones (${original.length} → ${current.length})`];
  const out = [];
  current.forEach((c, i) => { const o = original[i] || {}; if (!!o.activa !== !!c.activa || str(o.es).trim() !== str(c.es).trim() || str(o.en).trim() !== str(c.en).trim()) out.push(`Condición ${i + 1}`); });
  return out;
}

const num = v => (str(v).trim() === '' ? NaN : Number(str(v).replace(/,/g, '')));
const bad = (field, message) => ({ field, message });

export function validateIdentity(f, { logoFile } = {}) {
  for (const [k, max, req] of [['nombreSistema', 120, true], ['textoInferior', 160, false], ['empresaContratista', 255, true]]) {
    const v = str(f[k]).trim();
    if (req && !v) return bad(k, `Captura ${fieldLabel(k).toLowerCase()}.`);
    if (chars(v) > max || CONTROL.test(v)) return bad(k, `${fieldLabel(k)} admite hasta ${max} caracteres sin caracteres de control.`);
  }
  for (const k of ['idiomaPredeterminado', 'idiomaClientes', 'idiomaProveedores']) if (!langCode(f[k])) return bad(k, `Selecciona el idioma de «${fieldLabel(k)}».`);
  if (logoFile) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(logoFile.type)) return bad('logotipoUrl', 'El logotipo debe ser PNG, JPEG o WebP.');
    if (logoFile.size > 2 * 1024 * 1024) return bad('logotipoUrl', 'El logotipo excede el límite técnico local de 2 MiB.');
  }
  return null;
}

export function validateParams(f, currencies = []) {
  if (!currencies.some(c => c.code === f.monedaBase)) return bad('monedaBase', 'Selecciona una moneda registrada en MariaDB.');
  for (const k of ['prefijoRequisicion', 'prefijoOrdenCompra']) if (!/^[A-Z0-9][A-Z0-9-]{0,11}$/.test(str(f[k]).trim())) return bad(k, `${fieldLabel(k)}: de 1 a 12 caracteres en mayúsculas, números o guion.`);
  const d = num(f.diasAlerta), q = num(f.cotizacionesMinimas), t = num(f.ivaDefecto);
  if (!Number.isInteger(d) || d < 0 || d > 365) return bad('diasAlerta', 'Los días de alerta deben ser un entero entre 0 y 365.');
  if (!Number.isInteger(q) || q < 1 || q > 10) return bad('cotizacionesMinimas', 'Las cotizaciones mínimas deben ser un entero entre 1 y 10.');
  if (!(t >= 0 && t <= 100) || !/^\d{1,3}(\.\d{1,2})?$/.test(str(f.ivaDefecto).trim())) return bad('ivaDefecto', 'El IVA debe ser un porcentaje entre 0 y 100 con hasta 2 decimales.');
  return null;
}

export function validateApprovals(f, currencies = []) {
  if (![RULE_YES, RULE_NO].includes(f.activarRegla)) return bad('activarRegla', 'Indica si se aplica la regla por monto.');
  if (!currencies.some(c => c.code === f.monedaRegla)) return bad('monedaRegla', 'Selecciona la moneda de la regla.');
  for (const k of ['limiteArticulo', 'limiteTotal']) {
    const v = num(f[k]);
    if (!(v > 0) || !/^\d{1,14}(\.\d{1,2})?$/.test(str(f[k]).trim())) return bad(k, `${fieldLabel(k)} debe ser mayor a cero, sin separadores y con hasta 2 decimales.`);
  }
  return null;
}

export function validateConditions(list = []) {
  if (list.length > MAX_CONDITIONS) return bad('conditions', `Se permiten como máximo ${MAX_CONDITIONS} condiciones para conservar el diseño del documento.`);
  const i = list.findIndex(c => !str(c.es).trim() || !str(c.en).trim());
  if (i >= 0) return bad('conditions', `La condición ${i + 1} requiere texto en español y en inglés.`);
  const clean = v => str(v).replace(/\r\n/g, '\n').trim();
  const j = list.findIndex(c => chars(clean(c.es)) > 500 || chars(clean(c.en)) > 500 || CONTROL_MULTILINE.test(clean(c.es)) || CONTROL_MULTILINE.test(clean(c.en)));
  if (j >= 0) return bad('conditions', `La condición ${j + 1} admite hasta 500 caracteres por idioma, sin caracteres de control.`);
  return null;
}

export function validateEmail(f) {
  const n = str(f.nombreRemitente).trim();
  if (!n) return bad('nombreRemitente', 'Captura el nombre del remitente.');
  if (chars(n) > 120 || CONTROL.test(n)) return bad('nombreRemitente', 'El nombre del remitente admite hasta 120 caracteres.');
  const r = str(f.correoResponder).trim();
  if (r && (!EMAIL.test(r) || chars(r) > 254)) return bad('correoResponder', 'Captura un correo válido para responder o déjalo vacío.');
  if (!EMAIL_LANGS.some(l => l[1] === f.idiomaCliente)) return bad('idiomaCliente', 'Selecciona el idioma de los correos al cliente.');
  const m = num(f.maxDestinatarios);
  if (!Number.isInteger(m) || m < 1 || m > 50) return bad('maxDestinatarios', 'El máximo de destinatarios debe ser un entero entre 1 y 50.');
  const d = num(f.limiteDiario);
  if (!Number.isInteger(d) || d < 1 || d > DAILY_LIMIT_MAX) return bad('limiteDiario', 'El límite diario de destinatarios debe ser un entero entre 1 y 10,000.');
  return null;
}

/** Avisos no bloqueantes de la pestaña 3 (la política versionada es la que usa Cotizaciones). */
export function approvalWarnings(f, policy) {
  const out = [];
  if (num(f.limiteTotal) < num(f.limiteArticulo)) out.push('El límite total es menor que el límite por artículo.');
  if (policy) {
    if (policy.currency && policy.currency !== f.monedaRegla) out.push(`La política versionada v${policy.version_number} está en ${policy.currency}.`);
    if (policy.unit_price_limit !== null && Number(policy.unit_price_limit) !== num(f.limiteArticulo)) out.push(`El límite por artículo difiere de la política versionada v${policy.version_number} (${policy.unit_price_limit}).`);
    if (policy.document_limit !== null && Number(policy.document_limit) !== num(f.limiteTotal)) out.push(`El límite total difiere de la política versionada v${policy.version_number} (${policy.document_limit}).`);
  }
  return out;
}

const SECTION = { identity: 'la identidad e idiomas', params: 'la matriz de parámetros', approvals: 'los límites de aprobación', conditions: 'las condiciones de cotización', email: 'la configuración de correos' };
const SECTION_EN = { identity: 'identity and languages', params: 'the parameter matrix', approvals: 'the approval limits', conditions: 'the quote conditions', email: 'the email settings' };
/** Pestaña de la pantalla → recurso del servidor (POST /api/v1/settings/{recurso}). */
export const API_SECTION = Object.freeze({ identity: 'identity', params: 'parameters', approvals: 'approvals', conditions: 'conditions', email: 'email' });

/**
 * Modo de guardado según GET /api/v1/settings/write-status: 'enabled' (guarda en MariaDB), 'disabled' (falta activar la cuenta
 * settingswrite en este equipo), 'role' (el rol solo consulta Configuración), 'checking' (aún sin respuesta) o 'unknown' (error).
 */
export function writeMode(ws) {
  if (!ws) return 'checking';
  if (ws.error) return 'unknown';
  if (ws.can_write === false) return 'role';
  return ws.enabled ? 'enabled' : 'disabled';
}

/**
 * Resultado de "Guardar" antes de enviar: sin cambios (info), bloqueado (con el motivo y la lista de cambios) o 'save' (se envía).
 * Sin `mode` se comporta como antes del 14 dic 2026 (validado y no guardado).
 */
export function saveResult(section, changes, mode = 'disabled') {
  if (!changes.length) return { kind: 'info', text: 'Sin cambios por guardar: los valores coinciden con MariaDB.' };
  if (mode === 'enabled') return { kind: 'save', text: '' };
  const why = mode === 'role' ? 'tu rol solo consulta Configuración (se necesita «Puede crear, editar…» en Usuarios y roles → Roles y permisos)'
    : mode === 'checking' ? 'aún se está comprobando si el guardado está habilitado; espera un momento y vuelve a presionar «Guardar»'
      : mode === 'unknown' ? 'no se pudo comprobar si el guardado está habilitado (recarga la página)'
        : 'el guardado de Configuración no está habilitado en este equipo (falta activar la cuenta de escritura settingswrite: SupplyFlow-Activate-Settings.ps1, guía docs/configuracion/GUARDADO_CONFIGURACION.md)';
  return { kind: 'locked', text: `Datos validados, pero no se guardó ${SECTION[section]}: ${why}. Cambios detectados: ${changes.join(', ')}. No se guardó nada en MariaDB.` };
}

/** Texto del resultado del servidor (POST /api/v1/settings/{recurso}). */
export function savedText(section, out, en = false) {
  if (!out?.saved) return en ? 'No changes to save: the values already match MariaDB.' : 'Sin cambios por guardar: los valores ya coinciden con MariaDB.';
  const policy = (out.changed || []).includes('approvalPolicyVersion') && out.policy_version
    ? (en ? ` New version v${out.policy_version} of the quote approval policy (Quotes applies it from today).` : ` Nueva versión v${out.policy_version} de la política de aprobación de cotizaciones (Cotizaciones la aplica desde hoy).`) : '';
  return en ? `Saved in MariaDB: ${SECTION_EN[section]}.${policy}${out.replayed ? ' (repeated request: it was not saved twice).' : ''}`
    : `Guardado en MariaDB: ${SECTION[section]}.${policy}${out.replayed ? ' (solicitud repetida: no se guardó dos veces).' : ''}`;
}

// ---- Cargas útiles del guardado (mismos nombres y reglas que SettingsWriteInput.php) ----
export const identityPayload = (f, logo = 'keep') => ({ system_name: str(f.nombreSistema).trim(), slogan: str(f.textoInferior).trim(), company: str(f.empresaContratista).trim(),
  document_language: langCode(f.idiomaPredeterminado), client_document_language: langCode(f.idiomaClientes), supplier_document_language: langCode(f.idiomaProveedores), logo });
export const paramsPayload = f => ({ currency: str(f.monedaBase), req_prefix: str(f.prefijoRequisicion).trim(), po_prefix: str(f.prefijoOrdenCompra).trim(),
  alert_days: Number(str(f.diasAlerta).trim()), min_quotes: Number(str(f.cotizacionesMinimas).trim()), tax_pct: str(f.ivaDefecto).trim() });
export const approvalsPayload = f => ({ enabled: f.activarRegla === RULE_YES, currency: str(f.monedaRegla), item_limit: str(f.limiteArticulo).trim(), total_limit: str(f.limiteTotal).trim() });
export const conditionsPayload = list => ({ conditions: (list || []).map(c => ({ active: !!c.activa, es: str(c.es).replace(/\r\n/g, '\n').trim(), en: str(c.en).replace(/\r\n/g, '\n').trim() })) });
export const emailPayload = f => ({ internal_enabled: !!f.activarInternos, cc_buyer: !!f.copiarComprador, cc_admin: !!f.copiarAdministradores, client_enabled: !!f.activarCliente,
  req_created: !!f.confirmarRequisicion, process_updates: !!f.avisarAvances, quote_client: !!f.avisarCotizacion, delivery: !!f.avisarEntrega, invoice: !!f.avisarFactura,
  sender_name: str(f.nombreRemitente).trim(), reply_to: str(f.correoResponder).trim(), client_language: (EMAIL_LANGS.find(l => l[1] === f.idiomaCliente)?.[0]) || '',
  max_recipients: Number(str(f.maxDestinatarios).trim()), daily_limit: Number(str(f.limiteDiario).replace(/,/g, '').trim()) });

export const statusTone = s => (/enviad|sent/i.test(s) ? 'green' : /omit|skip/i.test(s) ? 'amber' : /error|fail|fall/i.test(s) ? 'red' : 'gray');
export function utcText(v, en = false) {
  if (!v) return '—';
  const d = new Date(String(v).replace(' ', 'T').replace(/(\.\d{3})\d+$/, '$1') + (/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString(en ? 'en-US' : 'es-MX', { dateStyle: 'short', timeStyle: 'short' });
}
export const recipientLines = list => (list || []).map(r => `${r.kind}: ${r.address}`);

/** Exportar configuración: copia JSON de lo leído de MariaDB (solo lectura; no incluye el archivo del logotipo). */
export function exportConfig(settings, now = new Date()) {
  const { identity, parameters, approvals, conditions, email, currencies } = settings || {};
  return { source: 'MariaDB · organization_settings', exported_at: now.toISOString(), note: 'Copia de consulta de la configuración. No es un respaldo de la base de datos.',
    identity: identity ? { ...identity, logo: identity.logo?.configured ? 'registrado' : 'sin logotipo' } : null, parameters, approvals, conditions, email, currencies };
}

/** Importar: solo verifica el archivo; nunca lo aplica a MariaDB. */
export function importCheck(text) {
  let j;
  try { j = JSON.parse(text); } catch { return { ok: false, message: 'El archivo seleccionado contiene un formato JSON inválido.' }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, message: 'El archivo no contiene un objeto JSON.' };
  const keys = Object.keys(j);
  return { ok: true, keys, message: `Archivo JSON válido (${keys.length} sección(es): ${keys.slice(0, 6).join(', ')}${keys.length > 6 ? '…' : ''}). No se aplicó: la restauración de la base se hace con el procedimiento de respaldo y restauración (INT03) fuera de la interfaz.` };
}

/** Texto del aviso de la esquina de «Consultar cuota disponible» (GET /settings/email-quota). */
export function quotaView(q, en = false) {
  const n = v => Number(v || 0).toLocaleString(en ? 'en-US' : 'es-MX');
  const [y, m, d] = String(q?.date || '').split('-');
  const date = y && m && d ? (en ? `${m}/${d}/${y}` : `${d}/${m}/${y}`) : '';
  return {
    main: en ? `${n(q?.available)} recipients available` : `${n(q?.available)} destinatarios disponibles`,
    detail: (en ? `Used today: ${n(q?.used_today)} of ${n(q?.daily_limit)}` : `Usados hoy: ${n(q?.used_today)} de ${n(q?.daily_limit)}`) + (date ? ` · ${date}` : ''),
    note: q?.limit_source === 'saved'
      ? (en ? 'Daily limit saved in tab 5 minus the recipients recorded today in MariaDB.' : 'Límite diario guardado en la pestaña 5 menos los destinatarios registrados hoy en MariaDB.')
      : (en ? 'Default limit (MailApp quota with Google Workspace) minus the recipients recorded today in MariaDB. Change it in «Daily recipient limit».'
        : 'Límite predeterminado (cuota de MailApp con Google Workspace) menos los destinatarios registrados hoy en MariaDB. Cámbialo en «Límite diario de destinatarios».'),
  };
}
