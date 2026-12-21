// Catálogos · ficha editable de Clientes, Proveedores y Suministros (el nombre del archivo es histórico).
// Se guarda SOLO al pulsar «Guardar …» (17 dic 2026, pedido del usuario: «guarda en automático y no manualmente»): el
// primer guardado crea el registro (POST) y los siguientes lo actualizan (PUT + If-Match). Mientras tanto la ficha muestra
// «Cambios sin guardar»; cambiar de pestaña conserva lo capturado, y limpiar, cargar otro registro, salir de la sección o
// cerrar la pestaña piden confirmar antes de descartarlo. Tras cada guardado se avisa a la vista (onSaved) para refrescar
// matriz, selectores e indicadores SIN recargar la ficha.
import React, { useEffect, useRef, useState } from 'react';
import { saveCatalogRecord, fetchCatalogLogo, compressLogo } from './writeApi';
import { WRITE_BLOCKING_CODES } from './writeStatus.mjs';
import { registerUnsaved, discardMessage } from './unsavedGuard.mjs';
const newKey = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

/**
 * @param {object} o
 * @param {'clients'|'suppliers'|'supplier-offerings'} o.kind
 * @param {{item:object|null}} o.ficha                     record loaded from GET /catalogs/{kind}/{id}
 * @param {(id:string)=>void} o.setSelectedId
 * @param {(saved:object)=>void} o.onSaved                  refresh lists (never the ficha)
 * @param {object} o.model  { emptyForm, formFromRecord, validateForm, toPayload, payloadSignature, missingRequired, serverField, saveErrorMessage }
 * @param {object} o.text   { created(code), updated(code, version), noChanges(code, version), notifyTitle, idle, entity }
 */
export function useCatalogAutosave({ kind, ficha, setSelectedId, onSaved, notify, tx, en, model, text }) {
  const { emptyForm, formFromRecord, validateForm, toPayload, payloadSignature, missingRequired, serverField, saveErrorMessage } = model;
  const [form, setForm] = useState(emptyForm);
  const formRef = useRef(form);
  formRef.current = form;
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState(null);
  const [auto, setAuto] = useState({ state: 'idle' }); // idle | dirty | saving | saved | error
  const [lastSaved, setLastSaved] = useState(null);
  const [logoUrl, setLogoUrl] = useState(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const savedSig = useRef(payloadSignature(emptyForm()));
  const savedForm = useRef(null); // última versión guardada o cargada (para descartar cambios); null = ficha nueva vacía
  const keyFor = useRef({ sig: '', key: '' }); // misma clave al reintentar el mismo contenido (el servidor no duplica)
  const inFlight = useRef(null);
  const isDirty = () => Boolean(inFlight.current) || payloadSignature(formRef.current) !== savedSig.current;

  // Aplica la ficha cargada salvo que el formulario ya tenga esa versión (la produjo el propio guardado).
  useEffect(() => {
    const it = ficha.item;
    if (!it) return;
    const cur = formRef.current;
    if (cur.id === it.id && cur.version >= Number(it.version || 1)) return;
    const next = formFromRecord(it);
    savedSig.current = payloadSignature(next); savedForm.current = next; keyFor.current = { sig: '', key: '' };
    setForm(next); setErrors({}); setAuto({ state: 'saved', version: next.version, loaded: true });
  }, [ficha.item]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ficha.item?.id || !ficha.item?.logo) { if (!formRef.current.logo.next) setLogoUrl(null); return undefined; }
    const c = new AbortController(); let url = null;
    fetchCatalogLogo(kind, ficha.item.id, c.signal).then(u => { url = u; if (!c.signal.aborted) setLogoUrl(u); else if (u) URL.revokeObjectURL(u); }).catch(() => {});
    return () => { c.abort(); if (url) URL.revokeObjectURL(url); };
  }, [ficha.item, kind]);

  const touch = k => setErrors(e => (e[k] ? { ...e, [k]: undefined } : e));
  const set = (k, v) => { setForm(x => ({ ...x, [k]: v })); touch(k); };
  const setNested = (group, k, v) => { setForm(x => ({ ...x, [group]: { ...x[group], [k]: v } })); touch(k); };
  const setRow = (k, i, v) => { setForm(x => ({ ...x, [k]: x[k].map((r, j) => (j === i ? v : r)) })); touch(k); };
  const addRow = k => { setForm(x => (x[k].length >= 20 ? x : { ...x, [k]: [...x[k], ''] })); touch(k); };
  const removeRow = (k, i) => { setForm(x => { const rows = x[k].filter((_, j) => j !== i); return { ...x, [k]: rows.length ? rows : [''] }; }); touch(k); };
  const fieldCls = 'w-full px-3.5 py-2.5 text-xs bg-white border border-slate-200 rounded-xl outline-none text-slate-800 focus:ring-2 focus:ring-purple-500/20 focus:border-purple-400';
  const inp = k => `${fieldCls} ${errors[k] ? 'border-rose-400 bg-rose-50/30' : ''}`;
  const err = k => (errors[k] ? React.createElement('p', { className: 'text-[10px] text-rose-600 mt-1', role: 'alert' }, errors[k]) : null);
  const onLogo = async file => {
    if (!file) return;
    setLogoBusy(true); touch('logo');
    try {
      const next = await compressLogo(file);
      setForm(x => ({ ...x, logo: { ...x.logo, next, remove: false } }));
    } catch (e) {
      setErrors(x => ({ ...x, logo: e.message === 'TYPE' ? tx('Solo se permiten imágenes PNG, JPG o WEBP.', 'Only PNG, JPG or WEBP images are allowed.') : e.message === 'SIZE' ? tx('La imagen es demasiado grande (máx. 8 MB antes de comprimir).', 'The image is too large (max 8 MB before compression).') : tx('No se pudo leer la imagen.', 'The image could not be read.') }));
    } finally { setLogoBusy(false); }
  };

  /** Saves the form (button «Guardar …»). Returns 'clean'|'saved'|'invalid'|'failed'. */
  const save = async () => {
    if (inFlight.current) { await inFlight.current; return save(); }
    const cur = formRef.current;
    const sig = payloadSignature(cur);
    if (cur.id && sig === savedSig.current) {
      setSaveMsg({ kind: 'ok', text: text.noChanges(cur.code, cur.version) });
      return 'clean';
    }
    const v = validateForm(cur, en);
    if (!v.ok) {
      setErrors(v.errors); setSaveMsg({ kind: 'error', text: tx('Revisa los campos marcados.', 'Check the highlighted fields.') });
      return 'invalid';
    }
    if (keyFor.current.sig !== sig) keyFor.current = { sig, key: newKey() };
    const payload = toPayload(cur);
    const sentLogo = cur.logo;
    setSaving(true); setAuto({ state: 'saving' });
    const job = (async () => {
      try {
        const r = await saveCatalogRecord(kind, { id: cur.id, version: cur.version, payload, key: keyFor.current.key });
        if (r.ok) {
          const created = !cur.id;
          const logo = { current: sentLogo.next ? { name: sentLogo.next.name, mime: sentLogo.next.type, size: sentLogo.next.size } : sentLogo.remove ? null : sentLogo.current, next: null, remove: false };
          savedSig.current = payloadSignature({ ...cur, logo: { current: null, next: null, remove: false } });
          savedForm.current = { ...cur, id: r.data.id, version: r.data.version, logo };
          setForm(x => ({ ...x, id: r.data.id, version: r.data.version, logo: x.logo === sentLogo ? logo : x.logo }));
          if (sentLogo.next) setLogoUrl(sentLogo.next.dataUrl); else if (sentLogo.remove) setLogoUrl(null);
          const at = new Date();
          const saved = { id: r.data.id, code: r.data.code, name: payload.name, version: r.data.version, at, created };
          setLastSaved(saved);
          setAuto({ state: 'saved', version: r.data.version, at });
          setSaveMsg({ kind: 'ok', text: created ? text.created(r.data.code) : text.updated(r.data.code, r.data.version) });
          notify(text.notifyTitle, created ? tx(`Alta de ${r.data.code}`, `Created ${r.data.code}`) : tx(`Actualización de ${r.data.code}`, `Updated ${r.data.code}`), 'success');
          if (created) setSelectedId(r.data.id);
          onSaved(saved);
          return 'saved';
        }
        const code = r.data?.error?.code;
        if (r.status === 422 && r.data?.error?.field) setErrors(x => ({ ...x, [serverField(r.data.error.field)]: tx('Valor no aceptado; revisa este campo.', 'Value not accepted; check this field.') }));
        if (code === 'CODE_TAKEN') setErrors(x => ({ ...x, code: tx('Número ya registrado.', 'Number already registered.') }));
        // 4xx: el contenido debe corregirse (nueva clave); 5xx/en proceso: se reintenta con la misma clave.
        if (r.status < 500 && !String(code).startsWith('IDEMPOTENCY')) keyFor.current = { sig: '', key: '' };
        setAuto({ state: 'error' });
        setSaveMsg({ kind: WRITE_BLOCKING_CODES.includes(code) ? 'warn' : 'error', text: r.status === 422 && r.data?.error?.message && code === 'INVALID_VALUE' ? r.data.error.message : saveErrorMessage(r.status, code, en), reload: r.status === 412 });
        return 'failed';
      } catch {
        setAuto({ state: 'error' });
        setSaveMsg({ kind: 'error', text: tx('No fue posible guardar en este momento. Intenta de nuevo con el botón Guardar: no se duplicará el registro.', 'Could not save right now. Please try again with the Save button: the record will not be duplicated.') });
        return 'failed';
      } finally {
        setSaving(false); inFlight.current = null;
      }
    })();
    inFlight.current = job;
    return job;
  };
  // Estado de la ficha: sin guardado automático; solo indica si hay cambios por guardar con el botón.
  useEffect(() => {
    if (payloadSignature(form) === savedSig.current) { if (!form.id) setAuto({ state: 'idle' }); return; }
    setAuto({ state: 'dirty' });
  }, [form]); // eslint-disable-line react-hooks/exhaustive-deps
  // Salir de la sección (App.jsx) o cerrar la pestaña con cambios sin guardar pide confirmación.
  useEffect(() => registerUnsaved(isDirty), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const warn = e => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** True when leaving this record is fine: nothing unsaved, or the user agreed to discard it. */
  const canDiscard = () => {
    if (inFlight.current) { setSaveMsg({ kind: 'warn', text: tx('Espera a que termine el guardado en curso.', 'Wait for the save in progress to finish.') }); return false; }
    if (payloadSignature(formRef.current) === savedSig.current) return true;
    return window.confirm(discardMessage(en));
  };
  const reset = next => {
    savedSig.current = payloadSignature(next); keyFor.current = { sig: '', key: '' };
    setForm(next); setErrors({}); setSaveMsg(null);
  };
  /** Blank form; `preset` (e.g. the supplier filtered in Suministros) is part of the starting point, not an unsaved change. */
  const newRecord = preset => { setSelectedId(''); savedForm.current = null; reset({ ...emptyForm(), ...(preset && !preset.nativeEvent ? preset : {}) }); setLogoUrl(null); setAuto({ state: 'idle' }); };
  const clearForm = () => { if (canDiscard()) newRecord(); };
  const pickRecord = id => {
    if (id && id === formRef.current.id) return true; // el mismo registro: se conserva lo que se está capturando
    if (!canDiscard()) return false;
    if (!id) { newRecord(); return true; }
    reset(savedForm.current || emptyForm()); setAuto({ state: 'idle' }); // lo no guardado se descarta antes de cargar el otro registro
    setSelectedId(id);
    return true;
  };
  const autoText = (() => {
    const hhmm = d => d.toLocaleTimeString(en ? 'en-US' : 'es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const btn = en ? 'Save' : `Guardar ${text.entity}`;
    switch (auto.state) {
      case 'saving': return tx('Guardando…', 'Saving…');
      case 'dirty': {
        const m = missingRequired(form, en);
        return m.length ? tx(`Cambios sin guardar · para guardar completa: ${m.join(', ')}.`, `Unsaved changes · to save, fill in: ${m.join(', ')}.`)
          : tx(`Cambios sin guardar · pulsa «${btn}» para guardarlos en la matriz.`, `Unsaved changes · press «${btn}» to save them to the matrix.`);
      }
      case 'saved': return auto.loaded ? tx(`Ficha cargada de la matriz (versión ${auto.version}). Los cambios se guardan al pulsar «${btn}».`, `Record loaded from the matrix (version ${auto.version}). Changes are saved when you press «${btn}».`) : tx(`✓ Guardado en la matriz · versión ${auto.version} · ${hhmm(auto.at)}`, `✓ Saved to the matrix · version ${auto.version} · ${hhmm(auto.at)}`);
      case 'error': return tx('No se guardó; revisa el aviso.', 'Not saved; check the notice.');
      default: return text.idle;
    }
  })();
  return { form, setForm, errors, setErrors, saving, saveMsg, setSaveMsg, auto, lastSaved, logoUrl, logoBusy, set, setNested, setRow, addRow, removeRow,
    onLogo, save, canDiscard, newRecord, clearForm, pickRecord, autoText, inp, err, fieldCls };
}
