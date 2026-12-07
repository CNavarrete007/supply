import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Search, RefreshCw, Loader2, AlertCircle, ChevronLeft, ChevronRight, Printer, Eye, X } from 'lucide-react';
import { listPurchaseOrders, poIssuance, poTasks, poDetail, createModificationRequest, poWriteStatus, recordSignature, signatureImage, resetPoWriteStatus } from './api';
import { poWriteNotice, requestPayload, requestSavedText, requestSaveError, PO_BLOCKING_CODES, newKey } from './poWrite.mjs';
import { PO_STATES, poState, buyerCardList, filterBuyers, buyersBadge, rangeText, buyerCaption, editBlock, requestBlock, modifyBlock, deleteBlock, folioConfirmed, REQUEST_TYPES, URGENCIES, IMPACTS, emptyRequest, approverOptions, approverGap, approverNote, urgencyLabel, validateRequest, validateEdit, editForm } from './poMatrix.mjs';
import { allUsers, authMe } from '../usersRoles/api.js';
import { buildPoPdf, pdfName, loadPoLogo } from './poPdf.mjs';
import { controlAlerts, partialNote, poLine, overdueDays, otherChecks } from './poControl.mjs';
import { AMEND_FILTERS, familyRow, amendKpis, filterFamilies, versionLine, familyRange } from './poAmend.mjs';
import { reviewKpis, flowCard, historyRow, pendingAction, validateTaskDecision, MOD_FILTERS, modKpis, filterMods, modPill, modKind, validateModDecision, stamp } from './poReview.mjs';
import { getCustomerQuote } from '../quotes/api';
import { SIGNATURE_SLOTS, SIGN_ROLES, poOptionLabel, registeredSignature, signatureStatus, saveSignaturesPlan, signBlock, signConsentText, signPayload, signSavedText, signError, poFormatHtml } from './poFormat.mjs';
import { SignaturePad } from './SignaturePad.jsx';
import { docModel, quoteDocHtml, docFileName } from '../quotes/quoteDocument.mjs';
import { money, opLabel, statusTone, progressOf, revLabel } from './model.mjs';
import { issuanceOptions, winningSuppliers, supplierTotal, toGenerate, validateIssuance, issuanceLockedText } from './poIssuance.mjs';

// Órdenes de Compra · diseño Grupo Gerez (6 tarjetas) conectado a MariaDB.
// GET /api/v1/purchase-orders[/issuance|/tasks|/{id}] (Master Admin). Única escritura habilitada (7 dic 2026, autorizada por el
// usuario): registrar la «Solicitud de modificación de Orden de Compra» (POST …/{id}/modification-requests, cuenta powrite), que
// queda pendiente y NO modifica la OC. Emitir, autorizar, aprobar/rechazar solicitudes, MODIFICAR OC, editar y eliminar siguen
// bloqueados: son escrituras comerciales que requieren validación integral (regla del proyecto).
const DASH = '—';
const show = v => (v === null || v === undefined || String(v).trim() === '' ? DASH : String(v));
const ymd = v => (v ? String(v).slice(0, 10) : DASH);

export function PurchaseOrdersModule({ lang = 'es', language, isEnglish, onNotify }) {
  const en = Boolean(isEnglish || lang === 'en' || language === 'en');
  const tx = (es, e) => (en ? e : es);
  const notify = (t, m, k = 'info') => { if (typeof onNotify === 'function') onNotify(t, m, k); };
  const LOCK = tx('Conectado a MariaDB. SOLICITAR MODIFICACIÓN guarda la solicitud pendiente y no cambia la OC. En el Formato de Orden de Compra se guardan las firmas «Compró / Comprador», «Preparó» y «Autorizó» (esta solo en OC ya autorizadas) a nombre de la persona asignada, como evidencia: no cambian la OC y no se reemplazan. Emitir, autorizar, aprobar o rechazar solicitudes, MODIFICAR OC, reemplazar o borrar firmas, editar y eliminar órdenes de compra siguen bloqueados hasta su validación integral.', 'Connected to MariaDB. REQUEST CHANGE saves the pending request and does not change the PO. The Purchase Order format saves the "Purchased by / Buyer", "Prepared by" and "Authorized by" signatures (the latter only on already authorized POs) on behalf of the assigned person, as evidence: they do not change the PO and are not replaced. Issuing, authorizing, approving or rejecting requests, MODIFY PO, replacing or deleting signatures, editing and deleting purchase orders remain blocked until fully validated.');
  const cards = [
    [1, '🛒', tx('Emisión de orden de compra', 'Purchase Order Issuance'), tx('Adjudicaciones listas para OC y OC ya generadas.', 'Awards ready for PO and POs already generated.')],
    [2, '📋', tx('Matriz de órdenes', 'Orders Matrix'), tx('Consulta, imprime y da seguimiento a las OC.', 'View, print and track POs.')],
    [3, '✅', tx('Control de autorización', 'Authorization Control'), tx('Cotizaciones seleccionadas y órdenes pendientes.', 'Selected quotes and pending orders.')],
    [4, '🔁', tx('Modificaciones / Enmiendas', 'Modifications / Amendments'), tx('Rev. N de OC, historial y conciliaciones.', 'PO Rev. N, history and reconciliations.')],
    [5, '🔔', tx('Revisión y autorización', 'Review & Authorization'), tx('Mis tareas y solicitudes de modificación.', 'My tasks and modification requests.')],
    [6, '📰', tx('Formato de Orden de Compra', 'Purchase Order Format'), tx('Vista formal con partidas, montos y firmas.', 'Formal view with line items, amounts and signatures.')],
  ];
  const [tab, setTab] = useState(2);
  const [revision, setRevision] = useState(0);

  // Matriz (servidor): tarjetas por comprador → matriz paginada del comprador elegido
  const [buyerSel, setBuyerSel] = useState(null);
  const [bInput, setBInput] = useState('');
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [stF, setStF] = useState('all');
  const [sort, setSort] = useState('recent');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const pdfEn = en; // el PDF y el Formato usan el idioma de la aplicación (sin selector propio en la matriz)
  const [list, setList] = useState({ status: 'loading', error: null, data: null });
  useEffect(() => { const t = setTimeout(() => { const n = input.trim(); if (n !== q) { setQ(n); setPage(1); } }, 300); return () => clearTimeout(t); }, [input]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const c = new AbortController();
    setList(x => ({ ...x, status: 'loading', error: null }));
    listPurchaseOrders(buyerSel ? { page, pageSize, q, state: stF, buyer: buyerSel.id, sort } : { page: 1, pageSize: 1 }, c.signal)
      .then(d => { if (!c.signal.aborted) setList({ status: 'ready', error: null, data: d }); })
      .catch(e => { if (!c.signal.aborted) setList(x => ({ ...x, status: 'error', error: e })); });
    return () => c.abort();
  }, [page, q, stF, buyerSel?.id, sort, pageSize, revision]);
  const d = list.data; const sum = d?.summary; const ctr = sum?.counters || {};
  const lastPage = Math.max(1, Math.ceil((d?.total || 0) / pageSize));
  const bCards = useMemo(() => buyerCardList(sum, en), [sum, en]);
  const shownCards = useMemo(() => filterBuyers(bCards, bInput), [bCards, bInput]);
  const openBuyer = c => { setBuyerSel(c); setInput(''); setQ(''); setStF('all'); setPage(1); setActMsg(null); };
  const backToBuyers = () => { if (!buyerSel) setBInput(''); setBuyerSel(null); setInput(''); setQ(''); setStF('all'); setPage(1); setActMsg(null); };

  // Acciones por OC: PDF real en el navegador; editar/solicitar/modificar/eliminar se validan y no escriben.
  const [actMsg, setActMsg] = useState(null); const [pdfBusy, setPdfBusy] = useState('');
  const [reqDlg, setReqDlg] = useState(null); const [editDlg, setEditDlg] = useState(null); const [delDlg, setDelDlg] = useState(null);
  const pdfOf = async (po, mode) => {
    const w = mode === 'view' ? window.open('', '_blank') : null;
    setPdfBusy(`${po.id}:${mode}`);
    try {
      const [{ jsPDF }, det, logo] = await Promise.all([import('jspdf'), poDetail(po.id), loadPoLogo()]);
      const doc = buildPoPdf(jsPDF, det, pdfEn, logo);
      if (mode === 'download') doc.save(pdfName(det.item));
      else if (w) { w.location.href = URL.createObjectURL(doc.output('blob')); }
      else { notify(tx('Ver PDF', 'View PDF'), tx('El navegador bloqueó la ventana; se descargará el PDF.', 'The browser blocked the window; the PDF will be downloaded.'), 'warning'); doc.save(pdfName(det.item)); }
    } catch (e) { if (w) w.close(); setActMsg({ kind: 'error', text: e.message || tx('No se pudo generar el PDF.', 'The PDF could not be generated.') }); }
    finally { setPdfBusy(''); }
  };
  const onEdit = async po => {
    const b = editBlock(po, en); if (b) { setActMsg({ kind: 'info', folio: po.folio, text: b }); return; }
    setActMsg(null); setEditDlg({ po, det: null, form: null, msg: null });
    try { const det = await poDetail(po.id); setEditDlg(x => x && x.po.id === po.id ? { ...x, det: det.item, form: editForm(det.item) } : x); }
    catch (e) { setEditDlg(x => x && { ...x, msg: { kind: 'error', text: e.message } }); }
  };
  const saveEdit = () => setEditDlg(x => { const v = validateEdit(x.form, x.det, en); return { ...x, msg: v.ok ? { kind: 'locked', text: tx(`Datos validados, pero no se guardaron los cambios de ${x.po.folio} (${v.changed.join(', ')}): editar órdenes de compra es una escritura comercial bloqueada hasta su autorización.`, `Data validated, but the changes to ${x.po.folio} (${v.changed.join(', ')}) were not saved: editing purchase orders is a commercial write blocked until authorized.`) } : { kind: v.errors.none ? 'info' : 'error', text: v.first } }; });
  // Autorizadores de la solicitud (usuarios activos con acceso, sin quien solicita): se consultan una vez, al abrir el diálogo.
  const [people, setPeople] = useState({ status: 'idle', users: [], me: null, error: null });
  const loadPeople = () => {
    if (people.status === 'loading' || people.status === 'ready') return;
    setPeople(x => ({ ...x, status: 'loading', error: null }));
    Promise.all([allUsers(), authMe()]).then(([u, m]) => setPeople({ status: 'ready', users: u.items || [], me: m?.user || null, error: null }))
      .catch(e => setPeople({ status: 'error', users: [], me: null, error: e }));
  };
  const approvers = useMemo(() => approverOptions(people.users, people.me, reqDlg?.po), [people.users, people.me, reqDlg?.po]);
  useEffect(() => { // preselect the PO's current authorizer once the users are loaded
    if (!reqDlg || reqDlg.form.approver || !approvers[0]?.current) return;
    setReqDlg(x => (x && !x.form.approver ? { ...x, form: { ...x.form, approver: approvers[0].id } } : x));
  }, [approvers, reqDlg?.po?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Estado del guardado (cuenta powrite): aviso dentro del diálogo cuando no está habilitado en este equipo.
  const [poWst, setPoWst] = useState(null);
  const onRequest = po => {
    const b = requestBlock(po, en); if (b) { setActMsg({ kind: 'info', folio: po.folio, text: b }); return; }
    setActMsg(null); loadPeople(); poWriteStatus().then(setPoWst);
    setReqDlg({ po, form: emptyRequest(), msg: null, tried: false, key: null, busy: false });
  };
  // Cambiar un dato después de un envío sin confirmar inicia un envío nuevo (otra Idempotency-Key): si el anterior sí se guardó,
  // el servidor responde REQUEST_EXISTS y no se duplica.
  const setReq = (k, v) => setReqDlg(x => (x.busy ? x : { ...x, form: { ...x.form, [k]: v }, msg: null, key: null }));
  const sendRequest = async () => {
    const x = reqDlg; if (!x || x.busy) return;
    const v = validateRequest(x.form, { approvers, me: people.me }, en);
    if (!v.ok) { setReqDlg({ ...x, tried: true, errors: v.errors, msg: { kind: 'error', text: v.first } }); return; }
    const key = x.key || newKey(); // misma clave al reintentar sin cambios (red, BUSY, IDEMPOTENCY_PENDING)
    setReqDlg({ ...x, tried: true, errors: {}, key, busy: true, msg: null });
    let r;
    try { r = await createModificationRequest(x.po.id, { data: requestPayload(x.form), key }); } catch { r = { ok: false, status: 0, data: {} }; }
    if (r.ok) {
      const text = requestSavedText(r.data, en);
      setReqDlg(y => (y && y.key === key ? null : y));
      setActMsg({ kind: 'success', folio: null, text });
      notify(tx('Solicitud de modificación registrada', 'Change request recorded'), text, 'success');
      setRevision(n => n + 1); // la matriz, Enmiendas y Revisión muestran la solicitud pendiente
      return;
    }
    const e = requestSaveError(r.status, r.data, en);
    setReqDlg(y => (y && y.key === key ? { ...y, busy: false, key: e.retry ? key : null, errors: e.field ? { [e.field]: e.text } : {}, msg: { kind: e.kind, text: e.text } } : y));
    if (e.stale) setRevision(n => n + 1);
    if (PO_BLOCKING_CODES.includes(e.code)) { setPoWst({ enabled: false, code: e.code, missing_grants: [] }); notify(tx('Solicitud no registrada', 'Request not recorded'), e.text, 'warning'); }
  };
  const onModify = po => { const b = modifyBlock(po, en); setActMsg({ kind: b ? 'info' : 'locked', folio: po.folio, text: b || tx(`Solicitud ${po.mod_approved} aprobada, pero no se generó la nueva revisión de ${po.folio}: modificar OC es una escritura comercial bloqueada (la Rev. N volvería a revisión/autorización).`, `Request ${po.mod_approved} is approved, but the new revision of ${po.folio} was not generated: modifying POs is a commercial write blocked (Rev. N would go back to review/authorization).`) }); };
  const onDelete = po => { setActMsg(null); setDelDlg({ po, folio: '', reason: '', msg: null, block: deleteBlock(po, en) }); };
  const tryDelete = () => setDelDlg(x => {
    if (x.block) return { ...x, msg: { kind: 'error', text: x.block } };
    if (!folioConfirmed(x.po, x.folio)) return { ...x, msg: { kind: 'error', text: tx(`Escribe exactamente el folio (${x.po.folio}) para confirmar.`, `Type the exact folio (${x.po.folio}) to confirm.`) } };
    if (String(x.reason).trim().length < 10) return { ...x, msg: { kind: 'error', text: tx('Describe el motivo (mínimo 10 caracteres).', 'Describe the reason (minimum 10 characters).') } };
    return { ...x, msg: { kind: 'locked', text: tx(`Datos validados, pero no se eliminó ${x.po.folio}: eliminar órdenes de compra es una escritura comercial bloqueada hasta su autorización.`, `Data validated, but ${x.po.folio} was not deleted: deleting purchase orders is a commercial write blocked until authorized.`) } };
  });

  // Emisión, tareas y enmiendas (bajo demanda)
  const [iss, setIss] = useState({ status: 'idle', data: null, error: null });
  const [tasks, setTasks] = useState({ status: 'idle', data: null, error: null });
  const [fam, setFam] = useState({ status: 'idle', data: null, error: null });
  useEffect(() => {
    const c = new AbortController();
    if (tab === 1 || tab === 3) { setIss(x => ({ ...x, status: 'loading' })); poIssuance(c.signal).then(v => !c.signal.aborted && setIss({ status: 'ready', data: v, error: null })).catch(e => !c.signal.aborted && setIss({ status: 'error', data: null, error: e })); }
    if (tab === 5) { setTasks(x => ({ ...x, status: 'loading' })); poTasks(c.signal).then(v => !c.signal.aborted && setTasks({ status: 'ready', data: v, error: null })).catch(e => !c.signal.aborted && setTasks({ status: 'error', data: null, error: e })); }
    if (tab === 4 || tab === 6) { // todas las familias: versión vigente de cada serie (páginas de 50); la tarjeta 6 las usa en su selector
      setFam(x => ({ ...x, status: 'loading' }));
      (async () => { let items = []; let total = 0; for (let p = 1; p <= 40; p++) { const v = await listPurchaseOrders({ page: p, pageSize: 50, scope: 'current', sort: 'recent' }, c.signal); items = items.concat(v.items || []); total = v.total || 0; if (items.length >= total || !(v.items || []).length) break; } return { items, total }; })()
        .then(v => !c.signal.aborted && setFam({ status: 'ready', data: v, error: null })).catch(e => !c.signal.aborted && setFam({ status: 'error', data: null, error: e }));
    }
    return () => c.abort();
  }, [tab, revision]);
  // 3 · Control de autorización: alertas del servidor; al desplegarlas, los documentos que las originan.
  const [openAlert, setOpenAlert] = useState('');
  const alerts = useMemo(() => controlAlerts(ctr, iss.status === 'ready' ? iss.data : null, en), [ctr, iss, en]);
  const todayLocal = (() => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; })();
  // 1 · Emisión: requisición aprobada → proveedores ganadores (1 OC por proveedor). Crear OC valida y no escribe.
  const [issReq, setIssReq] = useState(''); const [issMsg, setIssMsg] = useState(null);
  const io = useMemo(() => issuanceOptions(iss.data || {}, en), [iss.data, en]);
  const issOpt = io.options.find(o => o.id === issReq && o.ready) || null;
  const winners = useMemo(() => winningSuppliers(iss.data || {}, issOpt ? issReq : ''), [iss.data, issReq, issOpt]);
  const createPOs = () => {
    const v = validateIssuance(issOpt, winners, en);
    if (!v.ok) { setIssMsg({ kind: 'error', items: v.errors, warnings: v.warnings }); return; }
    const text = issuanceLockedText(issOpt, v.orders, en);
    setIssMsg({ kind: 'locked', items: [text], warnings: v.warnings }); notify(tx('Emisión no habilitada', 'Issuance not enabled'), text, 'warning');
  };
  // 5 · Flujo de revisión y autorización: pestañas del diseño; decisiones validadas sin escribir.
  const [rtab, setRtab] = useState('mine'); const [modF, setModF] = useState('mine');
  const [flowDlg, setFlowDlg] = useState(null); // { kind: 'task'|'mod', item, decision, comment, msg }
  const [qBusy, setQBusy] = useState('');
  const rk = useMemo(() => reviewKpis(tasks.data || {}), [tasks.data]);
  const mods = tasks.data?.all_modification_requests || [];
  const mk = useMemo(() => modKpis(mods), [mods]);
  const quoteDoc = async id => { const d = await getCustomerQuote(id); const model = docModel(d, en); return { model, doc: quoteDocHtml(model, en, { logoUrl: `${window.location.origin}/image_923273.svg` }) }; };
  const viewQuote = async q => {
    const w = window.open('', '_blank'); setQBusy(`${q.id}:view`);
    try { const { doc } = await quoteDoc(q.id); if (w) { w.document.write(doc.html); w.document.close(); } else notify(tx('Ver cotización', 'View quote'), tx('El navegador bloqueó la ventana; permite ventanas emergentes.', 'The browser blocked the window; allow pop-ups.'), 'warning'); }
    catch (e) { if (w) w.close(); setFlowDlg({ kind: 'info', msg: { kind: 'error', text: e.message || tx('No se pudo abrir la cotización.', 'The quote could not be opened.') } }); }
    finally { setQBusy(''); }
  };
  const downloadQuote = async q => {
    setQBusy(`${q.id}:download`);
    try { const { model, doc } = await quoteDoc(q.id); const { default: html2pdf } = await import('html2pdf.js');
      await html2pdf().set({ margin: [6, 6, 6, 6], filename: docFileName(model), image: { type: 'jpeg', quality: 0.98 }, html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' }, jsPDF: { unit: 'mm', format: 'letter', orientation: 'portrait' }, pagebreak: { mode: ['css', 'legacy'] } })
        .from(`<div style="background:#fff;color:#0f172a"><style>${doc.css}</style>${doc.body}</div>`, 'string').save(); }
    catch (e) { setFlowDlg({ kind: 'info', msg: { kind: 'error', text: e.message || tx('No se pudo generar el PDF de la cotización.', 'The quote PDF could not be generated.') } }); }
    finally { setQBusy(''); }
  };
  const confirmFlow = () => setFlowDlg(x => {
    if (!x) return x;
    const v = x.kind === 'task' ? validateTaskDecision(x.item, x.decision, x.comment, en) : validateModDecision(x.item, x.decision, x.comment, en);
    if (!v.ok) return { ...x, msg: { kind: 'error', text: v.error } };
    const what = x.kind === 'task'
      ? (x.decision === 'authorize' ? tx(`la autorización de ${x.item.folio}`, `the authorization of ${x.item.folio}`) : tx(`la devolución de ${x.item.folio}`, `the return of ${x.item.folio}`))
      : (x.decision === 'approve' ? tx(`la aprobación de ${x.item.folio}`, `the approval of ${x.item.folio}`) : tx(`el rechazo de ${x.item.folio}`, `the rejection of ${x.item.folio}`));
    const text = tx(`Datos validados, pero no se registró ${what}: las decisiones del flujo de revisión y autorización son escrituras comerciales bloqueadas hasta su autorización.`, `Data validated, but ${what} was not recorded: review and authorization decisions are commercial writes blocked until authorized.`);
    notify(tx('Decisión no registrada', 'Decision not recorded'), text, 'warning');
    return { ...x, msg: { kind: 'locked', text } };
  });
  // 4 · Modificaciones / Enmiendas: familias (versión vigente), búsqueda/estado en el navegador, historial bajo demanda.
  const families = useMemo(() => (fam.data?.items || []).map(po => familyRow(po, en)), [fam.data, en]);
  const [amendQ, setAmendQ] = useState(''); const [amendF, setAmendF] = useState('all'); const [amendPage, setAmendPage] = useState(1);
  const shownFamilies = useMemo(() => filterFamilies(families, amendQ, amendF), [families, amendQ, amendF]);
  const AMEND_PAGE = 12; const amendLast = Math.max(1, Math.ceil(shownFamilies.length / AMEND_PAGE));
  const [hist, setHist] = useState({});
  const toggleHistory = f => {
    setOpenFamily(o => (o === f.id ? '' : f.id));
    if (hist[f.id]?.status === 'ready' || hist[f.id]?.status === 'loading') return;
    setHist(h => ({ ...h, [f.id]: { status: 'loading' } }));
    poDetail(f.id).then(d => setHist(h => ({ ...h, [f.id]: { status: 'ready', versions: (d.versions || []).map(v => versionLine(v, en)) } })))
      .catch(e => setHist(h => ({ ...h, [f.id]: { status: 'error', error: e } })));
  };
  const [openFamily, setOpenFamily] = useState('');

  // Detalle / formato
  const [detailId, setDetailId] = useState('');
  const [det, setDet] = useState({ status: 'idle', data: null, error: null });
  useEffect(() => {
    if (!detailId) { setDet({ status: 'idle', data: null, error: null }); return undefined; }
    const c = new AbortController();
    setDet({ status: 'loading', data: null, error: null });
    poDetail(detailId, c.signal).then(v => !c.signal.aborted && setDet({ status: 'ready', data: v, error: null })).catch(e => !c.signal.aborted && setDet({ status: 'error', data: null, error: e }));
    return () => c.abort();
  }, [detailId, revision]);
  const openFormat = id => { setDetailId(id); setTab(6); };
  // 6 · Formato: vista previa con el formato Grupo Gerez + firmas manuscritas. «Compró / Comprador», «Preparó» y «Autorizó» se registran
  // en MariaDB a nombre de la persona asignada (Master Admin, con confirmación por firma; evidencia que no cambia la OC ni reemplaza
  // una firma existente). «Autorizó» solo en una OC ya autorizada; una firma que no se puede registrar queda solo en la sesión.
  const fmtRef = useRef(null);
  const SIGN_IDLE = { consent: {}, keys: {}, busy: false };
  const [sigs, setSigs] = useState({}); const [sigMsg, setSigMsg] = useState(null);
  const [signSave, setSignSave] = useState(SIGN_IDLE);
  const [regImgs, setRegImgs] = useState({}); // imágenes de las firmas registradas en SupplyFlow (GET …/signatures/{rol})
  useEffect(() => { setSigs({}); setSigMsg(null); setSignSave(SIGN_IDLE); }, [detailId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === 6 && det.data) poWriteStatus().then(setPoWst); }, [tab, det.data]);
  const regRows = Object.fromEntries(SIGNATURE_SLOTS.map(([k]) => [k, det.data ? registeredSignature(det.data, k) : null]));
  const regKey = SIGNATURE_SLOTS.map(([k]) => (regRows[k]?.sf_image ? `${k}:${regRows[k].signed_at}` : '')).join('|');
  useEffect(() => {
    setRegImgs({});
    const roles = SIGNATURE_SLOTS.map(([k]) => k).filter(k => regRows[k]?.sf_image);
    if (!detailId || !roles.length) return undefined;
    const c = new AbortController();
    roles.forEach(k => signatureImage(detailId, k, c.signal).then(r => { if (!c.signal.aborted && r.ok) setRegImgs(x => ({ ...x, [k]: r.data })); }).catch(() => {}));
    return () => c.abort();
  }, [detailId, regKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const formatDoc = useMemo(() => (det.data ? poFormatHtml(det.data, pdfEn, { logoUrl: typeof window !== 'undefined' ? `${window.location.origin}/image_923273.svg` : '/image_923273.svg', signatures: sigs, registered: regImgs }) : null), [det.data, pdfEn, sigs, regImgs]);
  const signBlocks = Object.fromEntries(SIGNATURE_SLOTS.map(([k]) => [k, det.data ? signBlock(det.data, k, en) : '']));
  const setSig = (role, url) => { setSigs(x => ({ ...x, [role]: url })); setSigMsg(null); setSignSave(x => (x.busy ? x : { ...x, keys: { ...x.keys, [role]: null }, consent: { ...x.consent, [role]: false } })); };
  const saveSignatures = async () => {
    if (signSave.busy || !det.data) return;
    const plan = saveSignaturesPlan(det.data, sigs, signSave.consent, en);
    if (!plan.ok) { setSigMsg({ kind: plan.kind, text: plan.text, field: plan.field, role: plan.role }); return; }
    const po = det.data.item; const keys = { ...signSave.keys };
    plan.roles.forEach(k => { keys[k] = keys[k] || newKey(); }); // misma clave por firma al reintentar sin cambios
    setSignSave(x => ({ ...x, keys, busy: true })); setSigMsg(null);
    const saved = []; let fail = null;
    for (const role of plan.roles) { // una firma a la vez, en el orden del formato; se detiene en la primera que no se confirma
      let r;
      try { r = await recordSignature(po.id, role, { data: signPayload(po, role, sigs[role]), key: keys[role] }); } catch { r = { ok: false, status: 0, data: {} }; }
      if (r.ok) { saved.push({ ...r.data, role: r.data.role || role }); keys[role] = null; continue; }
      fail = { role, e: signError(r.status, r.data, en) };
      if (!fail.e.retry) keys[role] = null;
      break;
    }
    const done = saved.map(o => o.role);
    if (done.length) setSigs(x => { const y = { ...x }; done.forEach(k => { y[k] = null; }); return y; });
    setSignSave(x => ({ busy: false, keys, consent: Object.fromEntries(Object.entries(x.consent).filter(([k]) => !done.includes(k))) }));
    const savedText = signSavedText(saved, en);
    if (!fail) {
      const text = savedText + plan.skippedText;
      setSigMsg({ kind: 'success', text });
      notify(saved.length > 1 ? tx('Firmas registradas', 'Signatures recorded') : tx('Firma registrada', 'Signature recorded'), text, 'success');
      setRevision(n => n + 1); // el detalle trae las firmas registradas y el formato muestra sus imágenes
      return;
    }
    const lab = en ? SIGN_ROLES[fail.role].en : SIGN_ROLES[fail.role].es;
    const text = [savedText, `${plan.roles.length > 1 ? (en ? `"${lab}": ` : `«${lab}»: `) : ''}${fail.e.text}`].filter(Boolean).join(' ');
    setSigMsg({ kind: saved.length ? 'warn' : fail.e.kind, text, field: fail.e.field, role: fail.role });
    if (saved.length || fail.e.stale) setRevision(n => n + 1);
    if (fail.e.blocking) { resetPoWriteStatus(); setPoWst({ enabled: false, code: fail.e.code, missing_grants: [] }); notify(tx('Firma no registrada', 'Signature not recorded'), fail.e.text, 'warning'); }
  };
  const printFormat = () => {
    const w = fmtRef.current?.contentWindow;
    if (!w) return;
    try { w.focus(); w.print(); } catch { notify(tx('Imprimir / PDF', 'Print / PDF'), tx('El navegador no permitió imprimir la vista previa.', 'The browser did not allow printing the preview.'), 'warning'); }
  };

  const Err = ({ e }) => (e ? <p role="alert" className="text-xs text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" />{e.message}</p> : null);
  const Loading = ({ on }) => (on ? <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />{tx('Consultando MariaDB…', 'Loading from MariaDB…')}</p> : null);
  const pill = code => <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${statusTone(code)}`}>{opLabel(code, en)}</span>;
  const lockBtn = (label, cls = '') => <button type="button" disabled title={LOCK} className={`px-2.5 py-1 bg-slate-200 text-slate-400 text-[10px] font-black rounded-lg uppercase cursor-not-allowed flex items-center justify-center gap-1 ${cls}`}><Lock className="w-3 h-3" />{label}</button>;
  const box = 'bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5';

  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-black text-slate-900">{tx('Órdenes de Compra', 'Purchase Orders')}</h2><p className="text-xs text-slate-500">{tx('Administración de órdenes de compra, seguimiento de pedidos y proveedores.', 'Purchase orders administration, tracking and vendors.')}</p></div>
      <div className="flex items-center gap-2"><span className="px-3 py-1 bg-emerald-50 text-emerald-700 font-bold text-[10px] rounded-full border border-emerald-200">{tx('Fuente: MariaDB', 'Source: MariaDB')}</span><button type="button" onClick={() => setRevision(n => n + 1)} className="px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold text-xs rounded-xl shadow-xs flex items-center gap-2"><RefreshCw className="w-3.5 h-3.5" />{tx('Actualizar', 'Refresh')}</button></div>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
      {cards.map(([id, icon, title, desc]) => { const on = tab === id; return <button key={id} type="button" aria-pressed={on} onClick={() => { setTab(id); setActMsg(null); }} className={`p-4 rounded-2xl text-left transition-all duration-200 cursor-pointer flex flex-col justify-between min-h-[130px] border ${on ? 'bg-gradient-to-r from-[#2563eb] via-[#7c3aed] to-[#c026d3] text-white border-transparent shadow-lg shadow-purple-500/20 scale-[1.01]' : 'bg-white text-slate-800 border-slate-200/90 hover:border-[#60a5fa] hover:ring-1 hover:ring-[#60a5fa] hover:shadow-lg hover:shadow-blue-500/15'}`}>
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-base mb-3 ${on ? 'bg-white/20 text-white backdrop-blur-md' : 'bg-[#eef2ff] text-blue-600 border border-blue-100/50'}`}><span>{icon}</span></div>
        <div><h3 className={`text-xs font-bold leading-snug ${on ? 'text-white' : 'text-slate-900'}`}>{title}</h3><p className={`text-[11px] mt-1 leading-normal ${on ? 'text-white/80' : 'text-slate-400'}`}>{desc}</p></div>
      </button>; })}
    </div>
    <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 flex items-start gap-2 text-[11px] text-amber-900"><Lock className="w-4 h-4 shrink-0 mt-0.5" /><span>{LOCK}</span></div>

    {/* 1 · EMISIÓN (consulta) */}
    {tab === 1 && <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5" data-testid="po-issuance">
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="min-w-0 flex-1"><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Orden de compra', 'Purchase order')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Las nuevas OC se generan desde la adjudicación definitiva: una Orden de Compra por cada proveedor ganador, únicamente después de la aprobación del cliente.', 'New POs are generated from the definitive award: one Purchase Order per winning vendor, only after the client’s approval.')}</p></div>
        <span className="text-[10.5px] font-black text-amber-800 bg-amber-100/80 border border-amber-200 rounded-full px-3 py-1 shrink-0">{tx('Paso 5 · Orden de compra', 'Step 5 · Purchase order')}</span>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-slate-50/30 p-4 sm:p-5 space-y-5">
        <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-4 border-b border-slate-200/70">
          <div className="min-w-0 flex-1"><h4 className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2"><span aria-hidden="true">🛒</span>{tx('Órdenes de Compra por proveedor adjudicado', 'Purchase Orders by awarded vendor')}</h4><p className="text-[11px] text-slate-500 mt-0.5">{tx('SupplyFlow muestra únicamente requisiciones con Cotización al Cliente APROBADA y únicamente proveedores con adjudicación definitiva. Las cotizaciones perdedoras no aparecen aquí.', 'SupplyFlow only shows requisitions with an APPROVED client quote and only vendors with a definitive award. Losing quotes do not appear here.')}</p></div>
          <span className="text-[10.5px] font-black text-purple-800 bg-purple-100/80 border border-purple-200 rounded-full px-3 py-1 shrink-0">{tx('1 requisición → 1 OC por proveedor', '1 requisition → 1 PO per vendor')}</span>
        </div>
        <Loading on={iss.status === 'loading'} /><Err e={iss.error} />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block"><span className="block text-[11px] font-black text-slate-900 mb-1.5">{tx('Requisición aprobada por el cliente', 'Requisition approved by the client')} *</span>
            <select aria-label={tx('Requisición aprobada por el cliente', 'Requisition approved by the client')} value={issReq} onChange={e => { setIssReq(e.target.value); setIssMsg(null); }} className="w-full px-3.5 py-3 bg-white border border-blue-300 rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500">
              <option value="">{tx('Seleccionar requisición...', 'Select requisition...')}</option>
              {io.options.map(o => <option key={o.id} value={o.id} disabled={!o.ready}>{o.label}</option>)}
            </select>
            <span className="block text-[11px] text-slate-600 mt-1.5">{tx('La requisición debe tener aprobación del cliente y adjudicación definitiva por partida.', 'The requisition must have the client’s approval and a definitive award per item.')}</span></label>
          <label className="block"><span className="block text-[11px] font-black text-slate-900 mb-1.5">{tx('Regla de emisión', 'Issuance rule')}</span>
            <input type="text" readOnly aria-label={tx('Regla de emisión', 'Issuance rule')} value={tx('Agrupar todas las partidas ganadas del mismo proveedor en una sola OC', 'Group all items won by the same vendor into a single PO')} className="w-full px-3.5 py-3 bg-slate-100 border border-slate-200 rounded-xl text-sm text-slate-600 cursor-default" />
            <span className="block text-[11px] text-slate-600 mt-1.5">{tx('No se seleccionan cotizaciones individuales. Se utiliza el proveedor ganador de cada partida.', 'Individual quotes are not selected. The winning vendor of each item is used.')}</span></label>
        </div>
        {io.waiting.length > 0 && <p data-testid="po-iss-waiting" className="text-[11px] text-slate-500">{tx(`${io.waiting.length} requisición(es) con adjudicación esperan la aprobación del cliente y no se muestran: ${io.waiting.map(r => r.folio).join(', ')}.`, `${io.waiting.length} requisition(s) with an award are awaiting the client’s approval and are not shown: ${io.waiting.map(r => r.folio).join(', ')}.`)}</p>}
        {iss.status === 'ready' && !io.options.some(o => o.ready) && <p className="text-[11px] text-amber-800">{tx('No hay requisiciones aprobadas por el cliente con adjudicación definitiva.', 'There are no client-approved requisitions with a definitive award.')}</p>}

        {!issOpt ? <div data-testid="po-iss-empty" className="max-w-sm p-6 border border-dashed border-slate-300 rounded-2xl bg-white text-center text-sm text-slate-600 leading-relaxed">{tx(`Selecciona una requisición aprobada. Aquí no se muestran las ${io.quotesReceived} cotizaciones recibidas: solo aparecerán los proveedores ganadores de la adjudicación definitiva.`, `Select an approved requisition. The ${io.quotesReceived} quotes received are not shown here: only the winning vendors of the definitive award will appear.`)}</div>
          : <div className="space-y-4">
            <div data-testid="po-iss-context" className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3.5 rounded-xl bg-emerald-50/70 border-l-4 border-emerald-500 text-xs text-emerald-900">
              <span className="font-black">{issOpt.req.folio}</span><span>{issOpt.req.client_name}</span>{issOpt.req.project && <span>{tx('Proyecto', 'Project')}: {issOpt.req.project}</span>}
              <span>{tx('Cotización al cliente aprobada', 'Approved client quote')}: <strong>{issOpt.req.customer_quote}</strong></span>
              <span>{tx(`${issOpt.req.quotes_received} cotización(es) recibida(s) · ${winners.length} proveedor(es) ganador(es)`, `${issOpt.req.quotes_received} quote(s) received · ${winners.length} winning vendor(s)`)}</span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">{winners.map(sp => <div key={sp.id} data-testid="po-iss-supplier" data-supplier={sp.name} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><div className="text-[10px] font-black text-slate-400 uppercase tracking-wider">{tx('Proveedor ganador', 'Winning vendor')}</div><div className="text-sm font-black text-slate-900 truncate" title={sp.name}>{sp.name}</div></div>
                {sp.generated ? <span className="text-[10.5px] font-black text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1">✓ {tx('OC generada', 'PO generated')}: {sp.po}</span> : <span className="text-[10.5px] font-black text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-1">{tx('OC por generar', 'PO to generate')}</span>}</div>
              <div className="overflow-x-auto rounded-xl border border-slate-100"><table className="w-full text-left text-[11px] min-w-[420px]"><thead><tr className="bg-slate-50 text-[9.5px] font-extrabold text-slate-500 uppercase">{['#', tx('Descripción', 'Description'), tx('Cant.', 'Qty'), tx('P. unitario', 'Unit price'), tx('Importe', 'Amount')].map(h => <th key={h} className="py-2 px-2.5">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">{sp.lines.map(l => <tr key={`${l.line_number}-${l.quote_folio}`}><td className="py-2 px-2.5">{l.line_number}</td><td className="py-2 px-2.5">{l.description}</td><td className="py-2 px-2.5 whitespace-nowrap">{Number(l.quantity)} {l.unit_label}</td><td className="py-2 px-2.5 whitespace-nowrap">{money(l.unit_price, l.currency, en)}</td><td className="py-2 px-2.5 whitespace-nowrap font-bold">{money(l.subtotal, l.currency, en)}</td></tr>)}</tbody></table></div>
              <div className="flex flex-wrap justify-between gap-2 text-[11px]"><span className="text-slate-500">{tx('Cotización ganadora', 'Winning quote')}: {sp.quotes.join(', ') || DASH} · {sp.lines.length} {tx('partida(s)', 'item(s)')}</span><span className="font-black text-slate-900">Total: {supplierTotal(sp, en) || DASH}</span></div>
            </div>)}</div>
          </div>}

        {issMsg && <div data-testid="po-iss-msg" role={issMsg.kind === 'error' ? 'alert' : 'status'} className={`p-3 rounded-xl border text-xs space-y-1 ${issMsg.kind === 'locked' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>{issMsg.items.map(t => <p key={t} className="flex items-start gap-2">{issMsg.kind === 'locked' && <Lock className="w-4 h-4 shrink-0 mt-0.5" />}<span>{t}</span></p>)}{issMsg.warnings.map(w => <p key={w} className="text-amber-800">⚠ {w}</p>)}</div>}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200/70">
          <span data-testid="po-iss-count" className="text-xs text-slate-700"><strong className="font-black">{issOpt ? toGenerate(winners) : 0}</strong> {tx('OC por generar', 'POs to generate')}</span>
          <span className="text-sm font-black"><button type="button" onClick={createPOs} className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-md flex items-center gap-2"><span aria-hidden="true">🛒</span>{tx('Crear una OC por cada proveedor', 'Create one PO per vendor')}</button></span>
        </div>
      </div>
    </div>}

    {/* 2 · MATRIZ */}
    {tab === 2 && <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5" data-testid="po-matrix">
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="min-w-0 flex-1"><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Matriz de órdenes de compra', 'Purchase orders matrix')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Organiza las órdenes primero por comprador y abre después la matriz paginada del responsable seleccionado.', 'Organizes orders first by buyer and then opens the paginated matrix of the selected owner.')}</p></div>
        <span className="text-sm font-black shrink-0"><button type="button" onClick={() => setTab(1)} title={tx('Las nuevas OC se generan desde la adjudicación definitiva (Emisión de orden de compra).', 'New POs are generated from the definitive award (Purchase Order Issuance).')} className="px-5 py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white rounded-xl shadow-md">+ {tx('Nueva orden', 'New order')}</button></span>
      </div>
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3">
        <div><h4 className="text-sm sm:text-base font-black text-slate-900">{tx('Órdenes de compra por comprador', 'Purchase orders by buyer')}</h4><p className="text-[11px] text-slate-500 mt-0.5">{tx('Selecciona un comprador para consultar únicamente sus órdenes de compra.', 'Select a buyer to view only their purchase orders.')}</p></div>
        <span className="text-xs font-black self-start"><button type="button" onClick={backToBuyers} className="px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl shadow-2xs">← {tx('Volver a compradores', 'Back to buyers')}</button></span>
      </div>
      <Loading on={list.status === 'loading'} /><Err e={list.error} />

      {!buyerSel && <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <input type="search" aria-label={tx('Buscar comprador', 'Search buyer')} value={bInput} onChange={e => setBInput(e.target.value)} maxLength={120} placeholder={tx('Buscar comprador, correo, teléfono o puesto...', 'Search buyer, email, phone or position...')} className="flex-1 min-w-0 px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500" />
          <span data-testid="po-buyer-badge" className="px-3 py-1 bg-amber-50 text-amber-900 font-black text-[11px] rounded-full border border-amber-200 self-start sm:self-auto whitespace-nowrap">{sum ? buyersBadge(sum, en) : '…'}</span>
        </div>
        {sum && <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
          {shownCards.map(c => <button key={c.id} type="button" data-testid="po-buyer-card" data-buyer={c.name} aria-label={`${tx('Abrir órdenes de', 'Open orders of')} ${c.name}`} onClick={() => openBuyer(c)} className={`relative text-left bg-white rounded-2xl border border-slate-200/90 p-3.5 pl-4 shadow-2xs hover:shadow-md transition-all overflow-hidden flex flex-col justify-between ${c.isAll && !c.isNone ? 'bg-gradient-to-br from-white to-purple-50/60' : ''}`}>
            <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-gradient-to-b from-amber-500 via-orange-500 to-purple-600" />
            <div>
              <div className="flex items-start gap-3 mb-3"><div className="w-10 h-10 rounded-xl text-white font-black text-xs flex items-center justify-center shrink-0 shadow-sm bg-gradient-to-br from-amber-500 to-orange-600">{c.tag}</div>
                <div className="min-w-0"><div className={`text-xs font-black text-slate-900 leading-tight ${c.isAll ? '' : 'uppercase'}`}>{c.name}</div><div className="text-[10px] text-slate-500 truncate" title={c.sub}>{c.sub || ' '}</div></div></div>
              <div className="grid grid-cols-3 gap-1.5">{[[c.count, 'OC'], [c.pending ?? DASH, tx('Pendientes', 'Pending')], [c.received ?? DASH, tx('Recibidas', 'Received')]].map(([n, l]) => <div key={l} className="bg-white border border-slate-200 rounded-xl px-2 py-1.5"><span className="block text-sm font-black text-slate-900 tabular-nums">{n}</span><span className="block text-[9px] text-slate-500">{l}</span></div>)}</div>
            </div>
            {c.isAll ? <div className="flex justify-between text-[10px] text-slate-600 mt-3 pt-2"><span>{c.isNone ? tx('Órdenes sin comprador', 'Orders without buyer') : tx('Vista general', 'Overview')}</span><span aria-hidden="true">→</span></div>
              : <div className="mt-3 space-y-1.5"><div className="flex justify-between gap-2 text-[10px] text-slate-600"><span>{c.meta}</span><span className="font-bold text-slate-800 whitespace-nowrap">{c.amount}</span></div>
                <div className="flex items-center gap-2"><div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden"><div className="h-full bg-gradient-to-r from-amber-500 to-purple-600" style={{ width: `${c.pct}%` }} /></div><span className="text-[10px] font-black text-slate-700 whitespace-nowrap">{c.pct}% {tx('recibido', 'received')}</span></div></div>}
          </button>)}
          {shownCards.every(c => c.isAll) && bInput.trim() && <div className="col-span-full p-6 border border-dashed border-slate-300 rounded-2xl text-center text-sm text-slate-600">{tx(`Ningún comprador coincide con "${bInput.trim()}".`, `No buyer matches "${bInput.trim()}".`)}</div>}
        </div>}
      </div>}

      {buyerSel && <div className="space-y-4">
        <div data-testid="po-buyer-head" className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50/80 via-white to-purple-50/50">
          <div><h4 className="text-sm font-black text-slate-900">{buyerSel.name}</h4><p className="text-[10.5px] text-slate-600">{buyerCaption(buyerSel, d?.total ?? 0, sum?.buyers?.length ?? 0, en)}</p></div>
          <span className="text-xs font-black"><button type="button" onClick={backToBuyers} className="px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl shadow-2xs">← {tx('Cambiar comprador', 'Change buyer')}</button></span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <input type="search" aria-label={tx('Buscar órdenes', 'Search orders')} value={input} onChange={e => setInput(e.target.value)} maxLength={120} placeholder={tx('Buscar OC, requisición, referencia, proveedor o responsable...', 'Search PO, requisition, reference, vendor or responsible...')} className="md:col-span-5 px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500" />
          <select aria-label={tx('Estatus', 'Status')} value={stF} onChange={e => { setStF(e.target.value); setPage(1); }} className="md:col-span-3 px-3 py-3 bg-white border border-slate-300 rounded-xl text-sm text-slate-800"><option value="all">{tx('Todos los estatus', 'All statuses')}</option>{PO_STATES.map(([k, es, e2]) => <option key={k} value={k}>{en ? e2 : es} ({sum?.states?.find(x => x.code === k)?.count ?? 0})</option>)}</select>
          <select aria-label={tx('Orden', 'Sort')} value={sort} onChange={e => { setSort(e.target.value); setPage(1); }} className="md:col-span-3 px-3 py-3 bg-white border border-slate-300 rounded-xl text-sm text-slate-800"><option value="recent">{tx('Más recientes primero', 'Most recent first')}</option><option value="oldest">{tx('Más antiguas primero', 'Oldest first')}</option><option value="amount">{tx('Mayor monto primero', 'Highest amount first')}</option></select>
          <label className="md:col-span-1 flex items-center gap-2 text-[10px] font-black text-slate-700">{tx('Filas', 'Rows')}<select aria-label={tx('Filas por página', 'Rows per page')} value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }} className="flex-1 px-2 py-3 bg-white border border-slate-300 rounded-xl text-xs">{[15, 25, 50].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        </div>
        <div className="p-3.5 rounded-xl border border-blue-100 bg-blue-50/50 text-[10.5px] text-slate-700 leading-relaxed">
          <strong>{tx('Vista por comprador:', 'Buyer view:')}</strong> <strong>{tx('VER PDF', 'VIEW PDF')}</strong> {tx('genera el formato de la Orden de Compra.', 'generates the Purchase Order format.')} <strong>{tx('EDITAR', 'EDIT')}</strong> {tx('aparece solo en órdenes aún no autorizadas;', 'appears only on orders not yet authorized;')} <strong>{tx('Solo consulta', 'View only')}</strong> {tx('indica que la OC ya está autorizada, cancelada o sustituida (púlsalo para ver el motivo).', 'means the PO is already authorized, cancelled or superseded (click it to see why).')} <strong>{tx('AVANCE', 'PROGRESS')}</strong> {tx('refleja el porcentaje recibido de la OC.', 'reflects the received percentage of the PO.')} <strong>{tx('ELIMINAR OC', 'DELETE PO')}</strong> {tx('pide confirmar el folio y el motivo; hoy no borra nada (escritura bloqueada).', 'asks to confirm the folio and the reason; it deletes nothing today (write blocked).')}<br />
          <strong>{tx('SOLICITAR MODIFICACIÓN', 'REQUEST CHANGE')}</strong> {tx('registra en MariaDB una solicitud pendiente para quien autoriza (la OC no cambia) y requiere su aprobación previa. Solo después se habilita', 'records a pending request in MariaDB for the approver (the PO does not change) and requires their prior approval. Only then is')} <strong>{tx('MODIFICAR OC', 'MODIFY PO')}</strong>{tx('; la Rev. N vuelve a revisión/autorización.', ' enabled; Rev. N goes back to review/authorization.')}
        </div>
        {actMsg && <div data-testid="po-action-msg" role={actMsg.kind === 'error' ? 'alert' : 'status'} className={`flex items-start justify-between gap-3 p-3 rounded-xl border text-xs ${actMsg.kind === 'locked' ? 'bg-amber-50 border-amber-200 text-amber-900' : actMsg.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : actMsg.kind === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-blue-50 border-blue-200 text-blue-900'}`}><span className="flex items-start gap-2">{actMsg.kind === 'locked' && <Lock className="w-4 h-4 shrink-0 mt-0.5" />}<span>{actMsg.folio ? <strong>{actMsg.folio}: </strong> : null}{actMsg.text}</span></span><button type="button" aria-label={tx('Cerrar aviso', 'Close notice')} onClick={() => setActMsg(null)} className="p-1 rounded hover:bg-white/60"><X className="w-3.5 h-3.5" /></button></div>}
        <div className="overflow-auto max-h-[70vh] rounded-2xl border border-slate-200/80"><table className="w-full text-left border-collapse min-w-[1700px]">
          <thead className="sticky top-0 z-10"><tr className="bg-slate-50 text-[10px] font-extrabold text-slate-600 uppercase tracking-wider border-b border-slate-200">{[tx('OC', 'PO'), tx('Requisición', 'Requisition'), tx('Referencia interna', 'Internal ref.'), tx('Proveedor', 'Vendor'), tx('Comprador', 'Buyer'), tx('Preparó / Revisó', 'Prepared / Reviewed'), tx('Autorizó', 'Authorized'), tx('Partidas', 'Items'), tx('Monto', 'Amount'), tx('Emisión', 'Issued'), tx('Compromiso', 'Commitment'), tx('Estatus', 'Status'), tx('PDF automático', 'Automatic PDF'), tx('Avance', 'Progress')].map(h => <th key={h} className="py-3 px-3 bg-slate-50">{h}</th>)}<th className="py-3 px-3 text-center sticky right-0 bg-slate-50 shadow-[-6px_0_8px_-6px_rgba(15,23,42,0.15)]">{tx('Acciones', 'Actions')}</th></tr></thead>
          <tbody className="divide-y divide-slate-100 text-[11px] text-slate-700">
            {(d?.items || []).map(po => { const pr = progressOf(po); const st = poState(po, en); const busy = k => pdfBusy === `${po.id}:${k}`; return <tr key={po.id} data-folio={po.folio} className="align-top hover:bg-slate-50/70">
              <td className="py-3 px-3 whitespace-nowrap"><div className="font-black text-slate-900">{po.folio}</div><span className="inline-block mt-1 text-[9px] font-black text-purple-700 bg-purple-50 border border-purple-100 rounded-full px-1.5 py-0.5">{revLabel(po)}</span>{po.auto_generated && <div className="text-[10px] text-slate-400">{tx('Generada automáticamente', 'Auto-generated')}</div>}</td>
              <td className="py-3 px-3 min-w-[130px]"><div>{show(po.requisitions)}</div><div className="text-[10px] text-slate-400">{show(po.clients)}</div></td>
              <td className="py-3 px-3">{show(po.internal_reference)}</td>
              <td className="py-3 px-3 min-w-[150px] uppercase">{po.supplier_name}</td>
              <td className="py-3 px-3 font-bold min-w-[120px]">{show(po.buyer_name)}</td><td className="py-3 px-3 font-bold min-w-[120px]">{show(po.preparer_name)}</td><td className="py-3 px-3 font-bold min-w-[120px]">{show(po.authorizer_name)}</td>
              <td className="py-3 px-3 min-w-[130px]"><div className="font-black text-slate-900">{po.item_count}</div><div className="text-[9.5px] text-slate-500 uppercase leading-snug">{show(po.item_summary)}</div></td>
              <td className="py-3 px-3 whitespace-nowrap font-bold">{money(po.total_amount, po.currency, en)}</td>
              <td className="py-3 px-3 whitespace-nowrap">{ymd(po.order_date)}</td><td className="py-3 px-3 whitespace-nowrap">{ymd(po.commitment_date)}</td>
              <td className="py-3 px-3"><span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${st.tone}`}>{st.text}</span>{po.mod_pending && <div className="text-[9.5px] text-amber-700 font-bold mt-1">{tx('Modificación pendiente', 'Change pending')}: {po.mod_pending}</div>}</td>
              <td className="py-3 px-3"><div className="flex flex-col gap-1.5 min-w-[118px] text-[10px] font-black">
                <span className="text-[9.5px]"><button type="button" onClick={() => openFormat(po.id)} className="px-2 py-0.5 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-100 rounded-full">{tx('Formato PDF', 'PDF format')}</button></span>
                <button type="button" disabled={!!pdfBusy} onClick={() => pdfOf(po, 'view')} className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg uppercase flex items-center justify-center gap-1 disabled:opacity-60">{busy('view') ? <Loader2 className="w-3 h-3 animate-spin" /> : <Eye className="w-3 h-3" />}{tx('Ver PDF', 'View PDF')}</button>
                <button type="button" disabled={!!pdfBusy} onClick={() => pdfOf(po, 'download')} className="px-2.5 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-lg uppercase whitespace-nowrap disabled:opacity-60">{busy('download') ? '…' : '↓'} {tx('Descargar PDF', 'Download PDF')}</button></div></td>
              <td className="py-3 px-3 min-w-[100px]">{pr.pct === null ? <span className="text-[10px] text-slate-500">{po.receipt_count} {tx('recepción(es)', 'receipt(s)')}</span> : <><div className="h-1.5 bg-slate-100 rounded-full overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${pr.pct}%` }} /></div><div className="text-[10px] text-slate-500 mt-0.5">{Math.round(pr.pct)}% {tx('recibido', 'received')}</div></>}</td>
              <td className="py-3 px-3 sticky right-0 bg-white shadow-[-6px_0_8px_-6px_rgba(15,23,42,0.15)]"><div data-testid="po-row-actions" className="flex flex-col items-start gap-1.5 min-w-[236px] text-[10px] font-black">
                <div className="flex items-center gap-1.5">
                  {editBlock(po, en)
                    ? <button type="button" onClick={() => onEdit(po)} title={editBlock(po, en)} className="px-3 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold whitespace-nowrap cursor-help">{tx('Solo consulta', 'View only')}</button>
                    : <button type="button" onClick={() => onEdit(po)} className="px-3 py-1.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white rounded-xl uppercase whitespace-nowrap shadow-xs flex items-center gap-1.5"><span aria-hidden="true">✏️</span>{tx('Editar', 'Edit')}</button>}
                  <button type="button" onClick={() => onDelete(po)} className="px-3 py-1.5 bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-700 hover:to-rose-800 text-white rounded-xl uppercase whitespace-nowrap shadow-xs flex items-center gap-1.5"><span aria-hidden="true">🗑</span>{tx('Eliminar OC', 'Delete PO')}</button>
                </div>
                {modifyBlock(po, en)
                  ? <button type="button" onClick={() => onRequest(po)} title={requestBlock(po, en) || ''} className="px-3 py-1.5 bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white rounded-xl uppercase whitespace-nowrap shadow-xs flex items-center gap-1.5"><span aria-hidden="true">🔐</span>{tx('Solicitar modificación', 'Request change')}</button>
                  : <button type="button" onClick={() => onModify(po)} className="px-3 py-1.5 bg-gradient-to-r from-purple-600 to-fuchsia-600 hover:from-purple-700 hover:to-fuchsia-700 text-white rounded-xl uppercase whitespace-nowrap shadow-xs flex items-center gap-1.5"><span aria-hidden="true">🛠</span>{tx('Modificar OC', 'Modify PO')}</button>}
              </div></td>
            </tr>; })}
            {list.status === 'ready' && !d?.items?.length && <tr><td colSpan={15} className="py-12 text-center text-xs text-slate-400 font-semibold">{tx('No hay órdenes de compra para el filtro.', 'No purchase orders for the filter.')}</td></tr>}
          </tbody></table></div>
        <div className="flex flex-wrap justify-between items-center gap-2 text-xs text-slate-600"><span data-testid="po-range" className="font-bold text-blue-900">{rangeText(page, pageSize, d?.total ?? 0, en)}</span>
          <div className="flex items-center gap-2"><span>{tx('Página', 'Page')} {page} / {lastPage}</span><button type="button" aria-label={tx('Página anterior', 'Previous page')} disabled={page <= 1} onClick={() => setPage(n => n - 1)} className="p-2 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft size={16} /></button><button type="button" aria-label={tx('Página siguiente', 'Next page')} disabled={page >= lastPage} onClick={() => setPage(n => n + 1)} className="p-2 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight size={16} /></button></div></div>
        <p className="text-[10.5px] text-slate-500">{tx('Monto vigente por moneda', 'Current amount per currency')}: {(sum?.money || []).map(m => `${money(m.amount, m.currency, en)} · ${m.orders} OC`).join('  |  ') || DASH}</p>
      </div>}
    </div>}

    {reqDlg && <div role="dialog" aria-modal="true" aria-label={tx('Solicitud de modificación de Orden de Compra', 'Purchase Order change request')} className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4" onClick={() => setReqDlg(null)}>
      <div data-testid="po-request" className="bg-slate-50 rounded-3xl w-full max-w-4xl max-h-[94vh] overflow-auto text-left shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 sm:px-6 py-4 bg-gradient-to-r from-blue-600 via-indigo-600 to-fuchsia-600 text-white rounded-t-3xl">
          <div><h3 className="text-base sm:text-lg font-black">{tx('Solicitud de modificación de Orden de Compra', 'Purchase Order change request')}</h3><p className="text-[11px] text-white/85">{tx('La OC permanece bloqueada hasta que la solicitud sea aprobada.', 'The PO stays locked until the request is approved.')}</p></div>
          <span className="text-xs font-black shrink-0"><button type="button" onClick={() => setReqDlg(null)} className="px-3 py-2 rounded-xl border border-white/40 bg-white/15 hover:bg-white/25 flex items-center gap-1.5"><X className="w-4 h-4" />{tx('Cerrar', 'Close')}</button></span>
        </div>
        <div className="p-4 sm:p-6 space-y-4">
          {(() => { const n = poWriteNotice(poWst, en); return n && <div role="alert" data-testid="po-write-status" data-code={n.code} className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-start gap-2.5"><span aria-hidden="true" className="text-base leading-none">⚠️</span><div className="space-y-1"><p className="font-bold">{n.title}</p><p>{n.text}</p>{n.action && <p className="text-amber-800">{n.action}</p>}</div></div>; })()}
          <div data-testid="po-request-context" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">{[
            [reqDlg.po.folio, `${revLabel(reqDlg.po)} · ${poState(reqDlg.po, en).text}`],
            [show(reqDlg.po.requisitions), show(reqDlg.po.clients)],
            [String(reqDlg.po.supplier_name || DASH).toUpperCase(), `${reqDlg.po.currency || ''} · ${money(reqDlg.po.total_amount, reqDlg.po.currency, en)}`],
            [String(reqDlg.po.authorizer_name || DASH).toUpperCase(), tx('Autorizador actual de la OC', 'Current PO authorizer')],
          ].map(([a, b], i) => <div key={i} className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 min-w-0"><div className="text-[11px] font-black text-slate-900 truncate" title={a}>{a}</div><div className="text-[9.5px] font-bold text-slate-500 truncate" title={b}>{b}</div></div>)}</div>
          <div className="p-3 rounded-xl bg-amber-50 border-l-4 border-amber-500 text-[10.5px] text-amber-900 leading-relaxed"><strong>{tx('Control obligatorio:', 'Mandatory control:')}</strong> {tx('enviar esta solicitud', 'sending this request')} <u>{tx('no modifica', 'does not modify')}</u> {tx('la OC. La persona autorizadora primero decide si permite el cambio. Después de aprobarse se habilita MODIFICAR OC y la nueva Rev. N deberá pasar nuevamente por el flujo normal de revisión y autorización.', 'the PO. The approver first decides whether to allow the change. Once approved, MODIFY PO is enabled and the new Rev. N must go through the normal review and authorization flow again.')}</div>
          {(() => { const err = k => reqDlg.tried && reqDlg.errors?.[k]; const ctl = k => `w-full px-3.5 py-3 bg-white border rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 ${err(k) ? 'border-rose-400' : 'border-slate-300'}`;
            const lbl = (t, req, k, child, cls = '') => <label className={`block ${cls}`}><span className="block text-[11px] font-black text-slate-900 mb-1.5">{t}{req ? ' *' : ''}</span>{child}{err(k) && <span role="alert" className="block text-[10.5px] text-rose-600 font-semibold mt-1">{reqDlg.errors[k]}</span>}</label>;
            return <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {lbl(tx('Tipo de modificación', 'Change type'), true, 'type', <select aria-label={tx('Tipo de modificación', 'Change type')} value={reqDlg.form.type} onChange={e => setReq('type', e.target.value)} className={ctl('type')}>{REQUEST_TYPES.map(([k, es, e2]) => <option key={k} value={k}>{en ? e2 : es}</option>)}</select>)}
              {lbl(tx('Urgencia', 'Urgency'), true, 'urgency', <select aria-label={tx('Urgencia', 'Urgency')} value={reqDlg.form.urgency} onChange={e => setReq('urgency', e.target.value)} className={ctl('urgency')}>{URGENCIES.map(([k, es, e2]) => <option key={k} value={k}>{en ? e2 : es}</option>)}</select>)}
              {lbl(tx('Autoriza la modificación', 'Change approved by'), true, 'approver', <select aria-label={tx('Autoriza la modificación', 'Change approved by')} value={reqDlg.form.approver} onChange={e => setReq('approver', e.target.value)} disabled={people.status === 'loading'} className={ctl('approver')}><option value="">{people.status === 'loading' ? tx('Consultando usuarios…', 'Loading users…') : tx('Seleccionar autorizador...', 'Select approver...')}</option>{approvers.map(a => <option key={a.id} value={a.id}>{String(a.name).toUpperCase()} · {a.email}</option>)}</select>)}
              {lbl(tx('Referencia / evidencia', 'Reference / evidence'), false, 'reference', <input type="text" aria-label={tx('Referencia / evidencia', 'Reference / evidence')} value={reqDlg.form.reference} maxLength={255} placeholder={tx('Correo, Change Request, PO cliente, minuta, ticket...', 'Email, Change Request, client PO, minutes, ticket...')} onChange={e => setReq('reference', e.target.value)} className={ctl('reference')} />, 'md:col-span-2')}
              {lbl(tx('Impacto estimado', 'Estimated impact'), false, 'impact', <select aria-label={tx('Impacto estimado', 'Estimated impact')} value={reqDlg.form.impact} onChange={e => setReq('impact', e.target.value)} className={ctl('impact')}>{IMPACTS.map(([k, es, e2]) => <option key={k} value={k}>{en ? e2 : es}</option>)}</select>)}
              {lbl(tx('Motivo / justificación', 'Reason / justification'), true, 'reason', <textarea rows={4} aria-label={tx('Motivo / justificación', 'Reason / justification')} maxLength={1100} value={reqDlg.form.reason} placeholder={tx('Explica por qué se solicita autorización para modificar la OC y qué instrucción o evento originó el cambio.', 'Explain why authorization to modify the PO is requested and which instruction or event caused the change.')} onChange={e => setReq('reason', e.target.value)} className={ctl('reason')} />, 'md:col-span-3')}
            </div>; })()}
          {people.status === 'error' && <p role="alert" className="text-xs text-rose-700 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" />{tx('No se pudo consultar la lista de autorizadores', 'The approver list could not be loaded')}: {people.error?.message}</p>}
          {(() => { const note = approverNote(approvers.find(a => a.id === reqDlg.form.approver), en); return note && <p data-testid="po-request-approver-note" role="status" className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><span>{note}</span></p>; })()}
          {people.status === 'ready' && !approvers.length && <p data-testid="po-request-noapprover" role="status" className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><span>{approverGap(people.users, people.me, en).text}</span></p>}
          {reqDlg.msg && <p data-testid="po-request-msg" data-kind={reqDlg.msg.kind} role={reqDlg.msg.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${reqDlg.msg.kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><span>{reqDlg.msg.text}</span></p>}
          <div className="flex flex-wrap justify-end gap-3 text-sm font-black"><button type="button" onClick={() => setReqDlg(null)} className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl">{tx('Cancelar', 'Cancel')}</button><button type="button" onClick={sendRequest} disabled={reqDlg.busy} aria-busy={reqDlg.busy ? 'true' : undefined} className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-wait text-white rounded-xl shadow-md flex items-center gap-2">{reqDlg.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <span aria-hidden="true">📨</span>}{reqDlg.busy ? tx('Registrando…', 'Recording…') : tx('Enviar para aprobación', 'Send for approval')}</button></div>
        </div>
      </div>
    </div>}

    {editDlg && <div role="dialog" aria-modal="true" aria-label={tx('Editar orden de compra', 'Edit purchase order')} className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onClick={() => setEditDlg(null)}>
      <div data-testid="po-edit" className="bg-white rounded-2xl w-full max-w-xl p-5 space-y-4 text-left" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between"><h3 className="text-sm font-black text-amber-700">{tx('Editar', 'Edit')} {editDlg.po.folio} · {revLabel(editDlg.po)}</h3><button type="button" aria-label={tx('Cerrar', 'Close')} onClick={() => setEditDlg(null)} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button></div>
        {!editDlg.form ? <Loading on={!editDlg.msg} /> : <div className="grid grid-cols-2 gap-3">
          {[['commitment', tx('Fecha compromiso', 'Commitment date'), 'date'], ['reference', tx('Referencia interna', 'Internal reference'), 'text'], ['place', tx('Lugar de entrega', 'Delivery place'), 'text']].map(([k, l, t]) => <label key={k} className={`block ${k === 'place' ? 'col-span-2' : ''}`}><span className="block text-[11px] font-black mb-1">{l}</span><input type={t} aria-label={l} value={editDlg.form[k]} onChange={e => { const v = e.target.value; setEditDlg(x => ({ ...x, form: { ...x.form, [k]: v }, msg: null })); }} className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm" /></label>)}
          {[['terms', tx('Condiciones', 'Terms')], ['notes', tx('Notas', 'Notes')]].map(([k, l]) => <label key={k} className="block col-span-2"><span className="block text-[11px] font-black mb-1">{l}</span><textarea rows={2} aria-label={l} value={editDlg.form[k]} onChange={e => { const v = e.target.value; setEditDlg(x => ({ ...x, form: { ...x.form, [k]: v }, msg: null })); }} className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm" /></label>)}
        </div>}
        {editDlg.msg && <p data-testid="po-edit-msg" role={editDlg.msg.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${editDlg.msg.kind === 'locked' ? 'bg-amber-50 border-amber-200 text-amber-900' : editDlg.msg.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>{editDlg.msg.kind === 'locked' && <Lock className="w-4 h-4 shrink-0 mt-0.5" />}<span>{editDlg.msg.text}</span></p>}
        <div className="flex justify-end gap-2 text-xs font-black"><button type="button" onClick={() => setEditDlg(null)} className="px-4 py-2 border border-slate-200 rounded-xl">{tx('Cancelar', 'Cancel')}</button><button type="button" disabled={!editDlg.form} onClick={saveEdit} className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl disabled:opacity-50">{tx('Guardar cambios', 'Save changes')}</button></div>
      </div>
    </div>}

    {delDlg && <div role="dialog" aria-modal="true" aria-label={tx('Eliminar orden de compra', 'Delete purchase order')} className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onClick={() => setDelDlg(null)}>
      <div data-testid="po-delete" className="bg-white rounded-2xl w-full max-w-lg p-5 space-y-4 text-left" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between"><h3 className="text-sm font-black text-rose-700">{tx('Eliminar', 'Delete')} {delDlg.po.folio} · {revLabel(delDlg.po)}</h3><button type="button" aria-label={tx('Cerrar', 'Close')} onClick={() => setDelDlg(null)} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button></div>
        <p className="text-xs text-slate-600">{delDlg.po.supplier_name} · {money(delDlg.po.total_amount, delDlg.po.currency, en)} · {poState(delDlg.po, en).text}</p>
        {delDlg.block ? <p role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">{delDlg.block}</p> : <>
          <label className="block"><span className="block text-[11px] font-black mb-1">{tx(`Escribe el folio (${delDlg.po.folio}) para confirmar`, `Type the folio (${delDlg.po.folio}) to confirm`)}</span><input type="text" aria-label={tx('Folio a eliminar', 'Folio to delete')} value={delDlg.folio} onChange={e => { const v = e.target.value; setDelDlg(x => ({ ...x, folio: v, msg: null })); }} className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm" /></label>
          <label className="block"><span className="block text-[11px] font-black mb-1">{tx('Motivo', 'Reason')} *</span><textarea rows={3} aria-label={tx('Motivo de la eliminación', 'Deletion reason')} value={delDlg.reason} onChange={e => { const v = e.target.value; setDelDlg(x => ({ ...x, reason: v, msg: null })); }} className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm" /></label></>}
        {delDlg.msg && <p data-testid="po-delete-msg" role={delDlg.msg.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${delDlg.msg.kind === 'locked' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>{delDlg.msg.kind === 'locked' && <Lock className="w-4 h-4 shrink-0 mt-0.5" />}<span>{delDlg.msg.text}</span></p>}
        <div className="flex justify-end gap-2 text-xs font-black"><button type="button" onClick={() => setDelDlg(null)} className="px-4 py-2 border border-slate-200 rounded-xl">{tx('Cancelar', 'Cancel')}</button>{!delDlg.block && <button type="button" onClick={tryDelete} className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl">{tx('Eliminar', 'Delete')}</button>}</div>
      </div>
    </div>}

    {/* 3 · CONTROL DE AUTORIZACIÓN */}
    {tab === 3 && <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4" data-testid="po-control">
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="min-w-0 flex-1"><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Control de autorización', 'Authorization control')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Revisiones previas y alertas para la emisión de órdenes.', 'Prior reviews and alerts for issuing orders.')}</p></div>
        <span className="text-sm font-black shrink-0"><button type="button" onClick={() => setTab(2)} className="px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl shadow-2xs flex items-center gap-2"><span aria-hidden="true">📋</span>{tx('Ver órdenes', 'View orders')}</button></span>
      </div>
      <Loading on={list.status === 'loading' && !d} /><Err e={list.error} />
      <div className="space-y-2.5">{alerts.map(a => { const on = openAlert === a.key; const tone = { emerald: 'border-l-emerald-600 bg-emerald-50/80 hover:bg-emerald-50', amber: 'border-l-amber-500 bg-amber-50/80 hover:bg-amber-50', blue: 'border-l-blue-600 bg-blue-50/80 hover:bg-blue-50', rose: 'border-l-rose-600 bg-rose-50/80 hover:bg-rose-50' }[a.tone];
        return <div key={a.key} data-testid={`po-alert-${a.key}`} className={`rounded-xl border-l-4 ${tone}`}>
          <button type="button" aria-expanded={on} onClick={() => setOpenAlert(on ? '' : a.key)} className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left text-sm text-slate-800">
            <span><strong className="font-black tabular-nums text-slate-900">{d ? a.count : '…'}</strong> {a.text}</span>
            <span className="text-[11px] font-bold text-slate-500 shrink-0">{on ? tx('Ocultar', 'Hide') : tx('Ver detalle', 'View details')} {on ? '▴' : '▾'}</span>
          </button>
          {on && <div className="px-4 pb-4 space-y-2" data-testid={`po-alert-detail-${a.key}`}>
            {!a.rows ? <Loading on /> : !a.rows.length ? <p className="text-xs text-slate-500">{tx('Sin documentos en esta alerta.', 'No documents in this alert.')}</p> : <>
              {a.key === 'preselected' && a.rows.map(q => <div key={q.folio} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-white border border-slate-100 text-xs"><span><strong className="font-black">{q.folio}</strong> · {q.supplier_name} · {q.requisition}</span><span className="flex items-center gap-2"><span className="text-slate-500">{show(q.status)}</span>{q.awarded && <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">{tx('Adjudicada', 'Awarded')}</span>}<strong className="tabular-nums">{money(q.total_amount, q.currency, en)}</strong></span></div>)}
              {a.key === 'awards' && a.rows.map(r => <div key={r.key} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-white border border-slate-100 text-xs"><span><strong className="font-black">{r.requisition}</strong> · {r.client} · {r.supplier} · {r.items} {tx('partida(s)', 'item(s)')} · <strong>{money(r.amount, r.currencies, en)}</strong>{r.cancelledPo && <span className="text-slate-500"> · {tx('OC cancelada/sustituida', 'cancelled/superseded PO')}: {r.cancelledPo}</span>}</span>
                {r.approved ? <span className="text-[11px] font-black"><button type="button" onClick={() => { setIssReq(r.requisitionId); setIssMsg(null); setTab(1); }} className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg">{tx('Emitir OC →', 'Issue PO →')}</button></span> : <span className="text-[10.5px] font-bold text-amber-800 bg-amber-100 border border-amber-200 rounded-full px-2.5 py-1">{tx('Espera aprobación del cliente', 'Awaiting client approval')}</span>}</div>)}
              {(a.key === 'auto' || a.key === 'overdue') && a.rows.map(po => { const late = overdueDays(po.commitment_date, todayLocal); const busy = pdfBusy === `${po.id}:view`; return <div key={po.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-white border border-slate-100 text-xs"><span>{poLine(po, en)}{po.buyer_name ? ` · ${po.buyer_name}` : ''}{a.key === 'overdue' ? <span className="text-rose-700 font-bold"> · {tx('Compromiso', 'Commitment')} {ymd(po.commitment_date)} ({late} {tx('días', 'days')})</span> : <span className="text-slate-500"> · {tx('Emisión', 'Issued')} {ymd(po.order_date)}</span>}</span>
                <span className="text-[11px] font-black"><button type="button" disabled={busy} onClick={() => pdfOf(po, 'view')} className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">{busy ? '…' : tx('Ver PDF', 'View PDF')}</button></span></div>; })}
              {partialNote(a, en) && <p className="text-[11px] text-amber-700">{partialNote(a, en)}</p>}
            </>}
          </div>}
        </div>; })}</div>
      {otherChecks(ctr, en).length > 0 && <div className="flex flex-wrap gap-2 text-[11px]">{otherChecks(ctr, en).map(c => <span key={c.text} className="px-3 py-1.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700"><strong className="tabular-nums">{c.count}</strong> {c.text}</span>)}</div>}
      <p className="text-[10.5px] text-slate-400">{tx('Conteos sobre la versión vigente de cada OC; las canceladas y sustituidas no cuentan como vencidas ni como OC generada. Una adjudicación solo se emite cuando el cliente aprobó la cotización.', 'Counts over the current version of each PO; cancelled and superseded POs count neither as overdue nor as generated. An award is only issued once the client approved the quote.')}</p>
    </div>}

    {/* 4 · ENMIENDAS */}
    {tab === 4 && <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4" data-testid="po-amend">
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="min-w-0 flex-1"><h3 className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2"><span aria-hidden="true">🔁</span>{tx('Modificaciones / Enmiendas de Orden de Compra', 'Purchase Order modifications / amendments')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Crea Rev. N sin borrar la OC anterior. Incluye cambios del cliente, cancelaciones y conciliación con recepción/factura.', 'Creates Rev. N without deleting the previous PO. Includes client changes, cancellations and reconciliation with receipt/invoice.')}</p></div>
        <span className="text-sm font-black shrink-0"><button type="button" onClick={() => { setHist({}); setRevision(n => n + 1); }} className="px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl shadow-2xs flex items-center gap-2"><RefreshCw className="w-4 h-4" />{tx('Actualizar', 'Refresh')}</button></span>
      </div>
      <div className="space-y-2.5 text-xs text-slate-800">
        <p className="p-3.5 rounded-xl border-l-4 border-l-amber-500 bg-amber-50/80"><strong>{tx('Nuevo control:', 'New control:')}</strong> {tx('una OC emitida no se modifica directamente. Primero usa', 'an issued PO is not modified directly. First use')} <strong>{tx('SOLICITAR MODIFICACIÓN', 'REQUEST CHANGE')}</strong> {tx('y espera su aprobación. La aprobación permite una sola enmienda; después la nueva Rev. N vuelve al flujo normal de revisión/autorización.', 'and wait for its approval. The approval allows a single amendment; afterwards the new Rev. N returns to the normal review/authorization flow.')}</p>
        <p className="p-3.5 rounded-xl border-l-4 border-l-amber-500 bg-amber-50/80"><strong>{tx('OC emitida:', 'Issued PO:')}</strong> {tx('primero utiliza', 'first use')} <strong>{tx('SOLICITAR MODIFICACIÓN', 'REQUEST CHANGE')}</strong>. {tx('Solo después de la aprobación previa se habilita', 'Only after the prior approval is')} <strong>{tx('MODIFICAR OC', 'MODIFY PO')}</strong>{tx('; la revisión anterior queda histórica/Sustituida y la nueva inicia como Borrador para pasar nuevamente por revisión y autorización.', ' enabled; the previous revision stays historical/Superseded and the new one starts as Draft to go through review and authorization again.')}</p>
      </div>
      <Loading on={fam.status === 'loading'} /><Err e={fam.error} />
      {(() => { const k = amendKpis(families); return <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[['families', k.families, tx('Familias de OC', 'PO families'), 'bg-blue-600'], ['amended', k.amended, tx('Con revisión / enmienda', 'With revision / amendment'), 'bg-purple-600'], ['pending', k.pending, tx('Cambios pendientes', 'Pending changes'), 'bg-amber-500'], ['reconciliation', k.reconciliation, tx('Conciliación requerida', 'Reconciliation required'), 'bg-rose-600']].map(([key, n, l, bar]) =>
        <div key={key} data-testid={`po-amend-kpi-${key}`} className="relative overflow-hidden bg-white rounded-2xl border border-slate-200/80 px-4 pt-5 pb-3 shadow-2xs"><div className={`absolute top-0 left-0 right-0 h-1.5 ${bar}`} /><div className="text-xl font-black text-slate-900 tabular-nums">{fam.status === 'ready' ? n : '…'}</div><div className="text-[10.5px] font-bold text-slate-600">{l}</div></div>)}</div>; })()}
      <input type="search" aria-label={tx('Buscar familias de OC', 'Search PO families')} value={amendQ} onChange={e => { setAmendQ(e.target.value); setAmendPage(1); }} maxLength={120} placeholder={tx('Buscar OC, proveedor, requisición, CR o estatus...', 'Search PO, supplier, requisition, CR or status...')} className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500" />
      <select aria-label={tx('Estado de la familia', 'Family state')} value={amendF} onChange={e => { setAmendF(e.target.value); setAmendPage(1); }} className="w-full px-4 py-3 bg-white border border-blue-300 rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20">{AMEND_FILTERS.map(([v, es, e2]) => <option key={v} value={v}>{en ? e2 : es}</option>)}</select>
      {actMsg && <div data-testid="po-amend-msg" role={actMsg.kind === 'error' ? 'alert' : 'status'} className={`flex items-start justify-between gap-3 p-3 rounded-xl border text-xs ${actMsg.kind === 'locked' ? 'bg-amber-50 border-amber-200 text-amber-900' : actMsg.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : actMsg.kind === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-blue-50 border-blue-200 text-blue-900'}`}><span className="flex items-start gap-2">{actMsg.kind === 'locked' && <Lock className="w-4 h-4 shrink-0 mt-0.5" />}<span>{actMsg.folio ? <strong>{actMsg.folio}: </strong> : null}{actMsg.text}</span></span><button type="button" aria-label={tx('Cerrar aviso', 'Close notice')} onClick={() => setActMsg(null)} className="p-1 rounded hover:bg-white/60"><X className="w-3.5 h-3.5" /></button></div>}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">{shownFamilies.slice((amendPage - 1) * AMEND_PAGE, amendPage * AMEND_PAGE).map(f => { const on = openFamily === f.id; const h = hist[f.id]; const busy = pdfBusy === `${f.id}:view`;
        return <div key={f.id} data-testid="po-family" data-folio={f.folio} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col gap-3">
          <div><h4 className="text-[12.5px] font-black text-slate-900 uppercase leading-snug">{f.folio} · {f.supplier}</h4><p className="text-[10.5px] text-slate-500 mt-1.5">{f.reference} · {f.cr}</p></div>
          <span className={`self-start px-2.5 py-0.5 rounded-full text-[10px] font-black border ${f.tone}`}>{f.badge}</span>
          <div className="grid grid-cols-2 gap-2">{[[f.original, tx('Monto original', 'Original amount')], [f.current, tx('Monto vigente', 'Current amount')], [f.reception, tx('Recepción', 'Receipt')], [f.invoice, tx('Factura vigente', 'Active invoice')]].map(([v, l]) =>
            <div key={l} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/40 min-w-0"><div className="text-[13px] font-black text-slate-900 tabular-nums break-words leading-tight">{v}</div><div className="text-[9.5px] font-bold text-slate-500">{l}</div></div>)}</div>
          {f.modPending && <p className="text-[10.5px] font-bold text-amber-800">{tx('Solicitud pendiente', 'Pending request')}: {f.modPending}</p>}
          {f.flags.reconciliation && <p className="text-[10.5px] font-bold text-rose-700">{tx('Conciliación requerida con recepción/factura', 'Reconciliation required with receipt/invoice')}</p>}
          <div className="mt-auto flex flex-wrap gap-2 text-[10.5px] font-black uppercase">
            <button type="button" aria-expanded={on} onClick={() => toggleHistory(f)} className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl uppercase">{on ? tx('Ocultar', 'Hide') : tx('Historial', 'History')}</button>
            <button type="button" disabled={busy} onClick={() => pdfOf(f.po, 'view')} className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl uppercase disabled:opacity-50">{busy ? '…' : tx('Ver PDF', 'View PDF')}</button>
            {f.canRequest && <button type="button" onClick={() => onRequest(f.po)} className="px-3 py-2 bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white rounded-xl uppercase flex items-center gap-1.5"><Lock className="w-3.5 h-3.5" />{tx('Solicitar modificación', 'Request change')}</button>}
            {f.canModify && <button type="button" onClick={() => onModify(f.po)} className="px-3 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl uppercase">{tx('Modificar OC', 'Modify PO')}</button>}
          </div>
          {on && <div data-testid="po-family-history" className="pt-3 border-t border-slate-100 space-y-1.5">{!h || h.status === 'loading' ? <Loading on /> : h.status === 'error' ? <Err e={h.error} /> : h.versions.map(v =>
            <div key={v.id} className="p-2 rounded-lg bg-slate-50 border border-slate-100 text-[10.5px]"><div className="flex justify-between gap-2"><strong>{v.title}</strong><strong className="tabular-nums">{v.amount}</strong></div><div className="flex justify-between gap-2 text-slate-500"><span>{v.status} · {v.amend}</span><button type="button" disabled={pdfBusy === `${v.id}:view`} onClick={() => pdfOf({ id: v.id, folio: f.folio }, 'view')} className="text-blue-700 font-black shrink-0">{tx('Ver PDF', 'View PDF')}</button></div></div>)}</div>}
        </div>; })}</div>
      {fam.status === 'ready' && !shownFamilies.length && <div className="p-8 border border-dashed border-slate-300 rounded-2xl text-center text-sm text-slate-500">{families.length ? tx('Ninguna familia coincide con la búsqueda o el estado.', 'No family matches the search or state.') : tx('No hay órdenes de compra registradas.', 'No purchase orders recorded.')}</div>}
      {shownFamilies.length > 0 && <div className="flex flex-wrap justify-between items-center gap-2 text-xs text-slate-600"><span data-testid="po-amend-range" className="font-bold text-blue-900">{familyRange(amendPage, AMEND_PAGE, shownFamilies.length, en)}</span>{amendLast > 1 && <div className="flex gap-2"><button type="button" aria-label={tx('Página anterior', 'Previous page')} disabled={amendPage <= 1} onClick={() => setAmendPage(n => n - 1)} className="p-2 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft size={16} /></button><button type="button" aria-label={tx('Página siguiente', 'Next page')} disabled={amendPage >= amendLast} onClick={() => setAmendPage(n => n + 1)} className="p-2 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight size={16} /></button></div>}</div>}
    </div>}

    {/* 5 · REVISIÓN Y AUTORIZACIÓN (mis tareas) */}
    {tab === 5 && <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5" data-testid="po-review">
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="min-w-0 flex-1"><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Flujo de revisión y autorización', 'Review and authorization flow')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('El comprador envía a Preparó/Revisó y posteriormente la persona revisora envía a quien autoriza.', 'The buyer sends to Prepared/Reviewed and then the reviewer sends to whoever authorizes.')}</p></div>
        <span className="text-[10.5px] font-black text-blue-900 bg-blue-100/80 border border-blue-200 rounded-full px-3 py-1 shrink-0">{tx('Segregación de funciones', 'Segregation of duties')}</span>
      </div>
      <Loading on={tasks.status === 'loading'} /><Err e={tasks.error} />
      <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-[repeat(4,minmax(0,15rem))] gap-3">{[['pendingMine', rk.pendingMine, tx('Pendientes para mí', 'Pending for me'), 'bg-rose-600'], ['related', rk.related, tx('Enviadas / relacionadas', 'Sent / related'), 'bg-blue-600'], ['authorized', rk.authorized, tx('Autorizadas', 'Authorized'), 'bg-emerald-600'], ['unread', rk.unread, tx('Notificaciones sin leer', 'Unread notifications'), 'bg-purple-600']].map(([k, n, l, bar]) =>
        <div key={k} data-testid={`po-review-kpi-${k}`} className="relative overflow-hidden bg-white rounded-2xl border border-slate-200/80 px-4 pt-6 pb-4 shadow-sm"><div className={`absolute top-0 left-0 right-0 h-1.5 ${bar}`} /><div className="text-2xl font-black text-slate-900 tabular-nums">{tasks.data ? n : '…'}</div><div className="text-[11px] text-slate-500 mt-1">{l}</div></div>)}</div>
      <div role="tablist" aria-label={tx('Vistas del flujo', 'Flow views')} className="grid grid-cols-2 lg:grid-cols-4 gap-2 p-2 rounded-2xl border border-slate-200 bg-white">{[['mine', tx('Mis tareas pendientes', 'My pending tasks')], ['sent', tx('Enviadas por mí', 'Sent by me')], ['history', tx('Historial', 'History')], ['mods', tx('Solicitudes de modificación', 'Modification requests')]].map(([k, l]) => { const on = rtab === k;
        return <span key={k} className="text-[13.5px] font-black"><button type="button" role="tab" aria-selected={on} onClick={() => { setRtab(k); setFlowDlg(null); }} className={`w-full h-full px-4 py-3 rounded-xl text-left flex items-center gap-2 transition-colors ${on ? 'bg-gradient-to-r from-blue-600 via-indigo-600 to-fuchsia-600 text-white shadow-md' : 'bg-slate-100/80 hover:bg-slate-200/70 text-slate-800'}`}>{k === 'mods' && <span aria-hidden="true">🔐</span>}{l}{k === 'mods' && <span className={`ml-1 text-[10px] rounded-full px-2 py-0.5 ${on ? 'bg-white/90 text-amber-700' : 'bg-amber-100 text-amber-800 border border-amber-200'}`}>{mk.pendingMine}</span>}</button></span>; })}</div>

      {flowDlg?.msg && flowDlg.kind === 'info' && <p role="alert" className="p-3 rounded-xl border bg-rose-50 border-rose-200 text-rose-800 text-xs">{flowDlg.msg.text}</p>}

      {(rtab === 'mine' || rtab === 'sent') && (() => { const list = rtab === 'mine' ? (tasks.data?.my_tasks || []).filter(pendingAction) : (tasks.data?.related || []);
        if (tasks.data && !list.length) return <div data-testid="po-review-empty" className="p-8 border border-dashed border-slate-300 rounded-2xl bg-slate-50/40 text-center text-sm text-slate-600">{rtab === 'mine' ? tx('No tienes tareas pendientes de revisión o autorización.', 'You have no pending review or authorization tasks.') : tx('No hay órdenes enviadas o relacionadas contigo.', 'There are no orders sent by or related to you.')}</div>;
        return <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">{list.map(po => { const c = flowCard(po, en); const dlg = flowDlg?.kind === 'task' && flowDlg.item.id === po.id ? flowDlg : null;
          return <div key={po.id} data-testid="po-flow-card" data-folio={po.folio} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3 shadow-2xs">
            <div className="flex items-start justify-between gap-2"><h4 className="text-base font-black text-slate-900">{c.folio}{c.rev !== 'Rev. 0' && <span className="text-[11px] font-bold text-purple-700"> · {c.rev}</span>}</h4><span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-black border ${c.status.tone}`}>{c.status.text}</span></div>
            <p className="text-xs text-slate-600 -mt-1">{c.subtitle}</p>
            <div className="grid grid-cols-3 gap-2">{c.people.map(([k, v]) => <div key={k} className="p-2.5 rounded-xl border border-slate-200 min-w-0"><div className="text-[10px] font-black text-blue-900">{k}</div><div className="text-[10.5px] text-slate-700 truncate" title={v}>{v}</div></div>)}</div>
            {c.quote ? <div data-testid="po-flow-quote" className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-emerald-200 bg-emerald-50/70">
                <div className="flex items-start gap-3 min-w-0"><span className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center shrink-0" aria-hidden="true">✅</span><div className="min-w-0"><div className="text-xs font-black text-slate-900">{c.quote.title}</div><div className="text-[10.5px] text-slate-600">{c.quote.line}</div><div className="text-[10.5px] text-slate-500">{c.quote.approved}</div></div></div>
                <span className="flex gap-2 text-[11px] font-black"><button type="button" disabled={qBusy === `${c.quote.id}:view`} onClick={() => viewQuote(c.quote)} className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl flex items-center gap-1.5 disabled:opacity-50"><Eye className="w-3.5 h-3.5" />{tx('Ver cotización aprobada', 'View approved quote')}</button><button type="button" disabled={qBusy === `${c.quote.id}:download`} onClick={() => downloadQuote(c.quote)} className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl disabled:opacity-50">⬇ {qBusy === `${c.quote.id}:download` ? '…' : tx('Descargar', 'Download')}</button></span>
              </div> : <div className="p-3 rounded-xl border border-dashed border-slate-200 text-[11px] text-slate-500">{tx('Sin cotización al cliente aprobada vinculada a esta OC.', 'No approved client quote linked to this PO.')}</div>}
            <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-dashed border-slate-200 text-[11px] text-slate-600"><span>{tx('Monto OC', 'PO amount')}: <strong className="text-slate-900">{c.amount}</strong></span><span>{tx('Actualizado', 'Updated')}: <strong className="text-slate-900">{c.updated}</strong></span></div>
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-dashed border-slate-200 text-[11px] font-black">
              {c.readOnly ? <span className="px-3 py-2 rounded-full bg-slate-100 text-slate-700">{tx('Solo consulta', 'Read only')}</span>
                : <><button type="button" onClick={() => setFlowDlg({ kind: 'task', item: po, decision: 'authorize', comment: '', msg: null })} className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl">{tx('Aprobar / enviar', 'Approve / send')}</button><button type="button" onClick={() => setFlowDlg({ kind: 'task', item: po, decision: 'return', comment: '', msg: null })} className="px-3 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl">{tx('Devolver', 'Return')}</button></>}
              <button type="button" disabled={pdfBusy === `${po.id}:view`} onClick={() => pdfOf(po, 'view')} className="flex-1 min-w-[8rem] px-3 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl flex items-center justify-center gap-1.5 disabled:opacity-50"><Eye className="w-3.5 h-3.5" />{tx('Ver PDF OC', 'View PO PDF')}</button>
              <button type="button" onClick={() => onDelete(po)} className="flex-1 min-w-[8rem] px-3 py-2 bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-700 hover:to-rose-800 text-white rounded-xl uppercase">🗑 {tx('Eliminar OC', 'Delete PO')}</button>
            </div>
            {dlg && <div data-testid="po-flow-decision" className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2"><label className="block text-[11px] font-black text-slate-900">{dlg.decision === 'authorize' ? tx('Comentario (opcional)', 'Comment (optional)') : tx('Motivo de la devolución *', 'Return reason *')}<textarea rows={2} aria-label={tx('Comentario de la decisión', 'Decision comment')} value={dlg.comment} maxLength={1100} onChange={e => setFlowDlg(x => ({ ...x, comment: e.target.value, msg: null }))} className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-normal bg-white" /></label>
              {dlg.msg && <p role={dlg.msg.kind === 'error' ? 'alert' : 'status'} data-testid="po-flow-msg" className={`text-[11px] p-2 rounded-lg border ${dlg.msg.kind === 'locked' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>{dlg.msg.text}</p>}
              <div className="flex justify-end gap-2 text-[11px] font-black"><button type="button" onClick={() => setFlowDlg(null)} className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg">{tx('Cancelar', 'Cancel')}</button><button type="button" onClick={confirmFlow} className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg">{tx('Confirmar', 'Confirm')}</button></div></div>}
          </div>; })}</div>; })()}

      {rtab === 'history' && <div data-testid="po-review-history" className="space-y-2.5">{(tasks.data?.history || []).map((h, i) => { const r = historyRow(h, en); return <div key={`${h.occurred_at}-${i}`} className="grid grid-cols-1 sm:grid-cols-[9rem_1fr] gap-2"><div className="text-[11px] text-slate-500 pt-2">{r.when}</div><div className="p-3 rounded-r-xl border-l-4 border-l-blue-600 bg-slate-50/80"><div className="text-xs font-black text-slate-900">{r.title}</div><div className="text-[11px] text-slate-700">{r.actor}</div>{r.comment && <div className="text-[10.5px] text-slate-600 mt-0.5">{r.comment}</div>}</div></div>; })}
        {tasks.data && !(tasks.data.history || []).length && <div className="p-8 border border-dashed border-slate-300 rounded-2xl text-center text-sm text-slate-600">{tx('Sin movimientos registrados en el flujo de tus órdenes.', 'No movements recorded in the flow of your orders.')}</div>}</div>}

      {rtab === 'mods' && <div data-testid="po-review-mods" className="space-y-4">
        <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-3 border-b border-slate-100"><div><h4 className="text-base font-black text-slate-900 flex items-center gap-2"><span aria-hidden="true">🔐</span>{tx('Solicitudes de modificación de OC', 'PO modification requests')}</h4><p className="text-[11px] text-slate-500 mt-0.5">{tx('Primero se autoriza el derecho a modificar. Después se genera la Rev. N y esa nueva revisión vuelve a pasar por revisión/autorización.', 'First the right to modify is authorized. Then Rev. N is generated and that new revision goes through review/authorization again.')}</p></div><span className="text-[10.5px] font-black text-purple-800 bg-purple-100/80 border border-purple-200 rounded-full px-3 py-1 shrink-0">{tx('Control previo obligatorio', 'Mandatory prior control')}</span></div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[['pendingMine', mk.pendingMine, tx('Pendientes para mí', 'Pending for me')], ['pending', mk.pending, tx('Pendientes totales', 'Total pending')], ['approved', mk.approved, tx('Aprobadas sin ejecutar', 'Approved not executed')], ['executed', mk.executed, tx('Ejecutadas / consumidas', 'Executed / consumed')]].map(([k, n, l]) =>
          <div key={k} data-testid={`po-mod-kpi-${k}`} className="p-3.5 rounded-xl border border-slate-200 bg-white"><div className="text-lg font-black text-slate-900 tabular-nums">{tasks.data ? n : '…'}</div><div className="text-[9.5px] font-black text-slate-600 uppercase tracking-wide">{l}</div></div>)}</div>
        <select aria-label={tx('Filtro de solicitudes', 'Request filter')} value={modF} onChange={e => { setModF(e.target.value); setFlowDlg(null); }} className="w-full px-4 py-3 bg-white border border-blue-300 rounded-xl text-sm text-slate-800">{MOD_FILTERS.map(([v, es, e2]) => <option key={v} value={v}>{en ? e2 : es}</option>)}</select>
        <span className="text-sm font-black inline-block"><button type="button" onClick={() => { setFlowDlg(null); setRevision(n => n + 1); }} className="px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl flex items-center gap-2"><RefreshCw className="w-4 h-4" />{tx('Actualizar', 'Refresh')}</button></span>
        {(() => { const list = filterMods(mods, modF); if (tasks.data && !list.length) return <div data-testid="po-mods-empty" className="p-8 border border-dashed border-slate-300 rounded-2xl text-center text-sm text-slate-600">{tx('No hay solicitudes en este filtro.', 'There are no requests in this filter.')}</div>;
          return <div className="space-y-3">{list.map(r => { const pill = modPill(r, en); const dlg = flowDlg?.kind === 'mod' && flowDlg.item.folio === r.folio ? flowDlg : null; const kind = modKind(r);
            return <div key={r.folio} data-testid="po-mod" data-folio={r.folio} className="p-4 rounded-2xl border border-slate-200 bg-white space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm font-black text-slate-900">{r.folio} · {r.purchase_order_folio} · {revLabel(r)}</strong><span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-black border ${pill.tone}`}>{pill.text}</span></div>
              <div className="text-slate-600">{r.supplier_name} · {show(r.change_type)} · {tx('Urgencia', 'Urgency')}: {show(urgencyLabel(r.urgency, en))}</div>
              <div className="text-slate-800">{show(r.reason)}</div>
              <div className="text-[11px] text-slate-500">{tx('Solicitó', 'Requested by')}: {show(r.requested_by)} · {stamp(r.requested_at, en) || DASH} · {tx('Autoriza', 'Approver')}: {show(r.approver)}{r.decision_at ? ` · ${tx('Decidió', 'Decided')}: ${show(r.decided_by)} ${stamp(r.decision_at, en)}` : ''}{r.decision_comment ? ` · “${r.decision_comment}”` : ''}</div>
              <div className="flex flex-wrap gap-2 text-[11px] font-black">
                {kind === 'pending' && r.assigned_to_me && <><button type="button" onClick={() => setFlowDlg({ kind: 'mod', item: r, decision: 'approve', comment: '', msg: null })} className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg">{tx('Aprobar', 'Approve')}</button><button type="button" onClick={() => setFlowDlg({ kind: 'mod', item: r, decision: 'reject', comment: '', msg: null })} className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg">{tx('Rechazar / devolver', 'Reject / return')}</button></>}
                {kind === 'approved' && <button type="button" onClick={() => onModify({ folio: r.purchase_order_folio, mod_approved: r.folio, state_key: 'issued', version_number: r.version_number, legacy_revision_number: r.legacy_revision_number })} className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg">{tx('Modificar OC', 'Modify PO')}</button>}
              </div>
              {dlg && <div data-testid="po-mod-decision" className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2"><label className="block text-[11px] font-black text-slate-900">{dlg.decision === 'approve' ? tx('Comentario (opcional)', 'Comment (optional)') : tx('Motivo del rechazo / devolución *', 'Rejection / return reason *')}<textarea rows={2} aria-label={tx('Comentario de la decisión', 'Decision comment')} value={dlg.comment} maxLength={1100} onChange={e => setFlowDlg(x => ({ ...x, comment: e.target.value, msg: null }))} className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-normal bg-white" /></label>
                {dlg.msg && <p role={dlg.msg.kind === 'error' ? 'alert' : 'status'} data-testid="po-mod-msg" className={`text-[11px] p-2 rounded-lg border ${dlg.msg.kind === 'locked' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>{dlg.msg.text}</p>}
                <div className="flex justify-end gap-2 text-[11px] font-black"><button type="button" onClick={() => setFlowDlg(null)} className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg">{tx('Cancelar', 'Cancel')}</button><button type="button" onClick={confirmFlow} className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg">{tx('Confirmar', 'Confirm')}</button></div></div>}
            </div>; })}</div>; })()}
        {actMsg && <div data-testid="po-review-msg" role="status" className="flex items-start justify-between gap-3 p-3 rounded-xl border text-xs bg-amber-50 border-amber-200 text-amber-900"><span className="flex items-start gap-2"><Lock className="w-4 h-4 shrink-0 mt-0.5" /><span>{actMsg.folio ? <strong>{actMsg.folio}: </strong> : null}{actMsg.text}</span></span><button type="button" aria-label={tx('Cerrar aviso', 'Close notice')} onClick={() => setActMsg(null)} className="p-1 rounded hover:bg-white/60"><X className="w-3.5 h-3.5" /></button></div>}
      </div>}
    </div>}

    {/* 6 · FORMATO */}
    {tab === 6 && <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4" data-testid="po-format-card">
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="min-w-0 flex-1"><h3 className="text-base sm:text-lg font-black text-slate-900">{tx('Formato de Orden de Compra', 'Purchase Order format')}</h3><p className="text-[11px] text-slate-500 mt-0.5">{tx('Documento formal con información del contratista, cliente, proveedor, requisición y partidas.', 'Formal document with contractor, client, supplier, requisition and line item information.')}</p></div>
        <span className="text-sm font-black shrink-0"><button type="button" onClick={printFormat} disabled={!formatDoc} className="px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl shadow-2xs flex items-center gap-2 disabled:opacity-40"><Printer className="w-4 h-4" />{tx('Imprimir / PDF', 'Print / PDF')}</button></span>
      </div>
      <select aria-label={tx('Orden de compra', 'Purchase order')} value={detailId} onChange={e => setDetailId(e.target.value)} className="w-full px-4 py-3 bg-white border border-blue-300 rounded-xl text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
        <option value="">{tx('Seleccionar orden de compra…', 'Select purchase order…')}</option>
        {detailId && !(fam.data?.items || []).some(po => po.id === detailId) && det.data?.item && <option value={detailId}>{poOptionLabel(det.data.item)}</option>}
        {(fam.data?.items || []).map(po => <option key={po.id} value={po.id}>{poOptionLabel(po)}</option>)}
      </select>
      <span className="text-sm font-black inline-block"><button type="button" disabled={!detailId} onClick={() => setRevision(n => n + 1)} className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-md disabled:opacity-40">{tx('Actualizar formato', 'Refresh format')}</button></span>
      <Loading on={det.status === 'loading' || fam.status === 'loading'} /><Err e={det.error || fam.error} />
      {!detailId && <div className="p-12 border border-dashed border-slate-200 rounded-2xl text-center text-sm text-slate-500">{tx('Selecciona una orden de compra para ver su formato.', 'Select a purchase order to view its format.')}</div>}
      {det.data && <>
        <div data-testid="po-signatures" className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row items-start justify-between gap-3 pb-3 border-b border-slate-100"><div><h4 className="text-base font-black text-slate-900">{tx('Firmas digitales manuscritas', 'Handwritten digital signatures')}</h4><p className="text-[11px] text-slate-500 mt-0.5">{tx('Firma directamente con mouse, pluma táctil o dedo. Las firmas se incorporan a la Orden de Compra seleccionada.', 'Sign directly with mouse, touch pen or finger. Signatures are added to the selected Purchase Order.')}</p></div><span className="text-[10.5px] font-black text-purple-800 bg-purple-100/80 border border-purple-200 rounded-full px-3 py-1 shrink-0">{tx('Mouse · Stylus · Touch · Pegar imagen', 'Mouse · Stylus · Touch · Paste image')}</span></div>
          {(() => { const n = poWriteNotice(poWst, en, 'sign'); return n && <div role="alert" data-testid="po-sign-write-status" data-code={n.code} className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-start gap-2.5"><span aria-hidden="true" className="text-base leading-none">⚠️</span><div className="space-y-1"><p className="font-bold">{n.title}</p><p>{n.text}</p>{n.action && <p className="text-amber-800">{n.action}</p>}</div></div>; })()}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">{SIGNATURE_SLOTS.map(([role, es, e2, des, dee]) => <SignaturePad key={`${detailId}:${role}`} role={role} en={en} title={en ? e2 : es} description={en ? dee : des} value={sigs[role] || null}
            status={signatureStatus(!!sigs[role], regRows[role] && regImgs[role] ? { ...regRows[role], captured_by: regImgs[role].captured_by } : regRows[role], en)} onChange={url => setSig(role, url)} onError={text => setSigMsg({ kind: 'error', text })} />)}</div>
          {SIGNATURE_SLOTS.filter(([k]) => sigs[k]).map(([role]) => (signBlocks[role]
            ? <p key={role} data-testid="po-sign-block" data-role={role} className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700">{signBlocks[role]} {tx('La firma capturada se usa solo en la vista previa e impresión de esta sesión.', 'The captured signature is only used in this session\'s preview and print.')}</p>
            : <label key={role} data-testid="po-sign-consent" data-role={role} className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer ${sigMsg?.field === 'consent' && sigMsg?.role === role ? 'border-rose-300 bg-rose-50 text-rose-900' : 'border-purple-200 bg-purple-50/60 text-slate-800'}`}>
              <input type="checkbox" className="mt-0.5 w-4 h-4 accent-purple-600" checked={signSave.consent[role] === true} disabled={signSave.busy} onChange={e => { const v = e.target.checked; setSignSave(x => ({ ...x, consent: { ...x.consent, [role]: v }, keys: { ...x.keys, [role]: null } })); setSigMsg(null); }} />
              <span><strong>{en ? SIGN_ROLES[role].en : SIGN_ROLES[role].es}:</strong> {signConsentText(det.data.item, role, en)} {tx('Se registra en MariaDB con tu nombre como quien la capturó, la fecha y la huella del contenido de la OC; una vez registrada no se reemplaza.', 'It is recorded in MariaDB with your name as the person who captured it, the date and the fingerprint of the PO content; once recorded it is not replaced.')}</span>
            </label>))}
          {sigMsg && <p data-testid="po-sign-msg" data-kind={sigMsg.kind} role={sigMsg.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${sigMsg.kind === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : sigMsg.kind === 'locked' || sigMsg.kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>{sigMsg.kind === 'locked' && <Lock className="w-4 h-4 shrink-0 mt-0.5" />}<span>{sigMsg.text}</span></p>}
          <div className="flex flex-wrap gap-3 text-sm font-black">
            <button type="button" data-testid="po-sign-save" onClick={saveSignatures} disabled={signSave.busy} aria-busy={signSave.busy ? 'true' : undefined} className="px-5 py-2.5 bg-gradient-to-r from-purple-600 to-fuchsia-600 hover:from-purple-700 hover:to-fuchsia-700 disabled:opacity-60 disabled:cursor-wait text-white rounded-xl shadow-md flex items-center gap-2">{signSave.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <span aria-hidden="true">💾</span>}{signSave.busy ? tx('Registrando…', 'Recording…') : tx('Guardar firmas digitales', 'Save digital signatures')}</button>
            <button type="button" disabled={signSave.busy} onClick={() => { setSigs({}); setSigMsg(null); setSignSave(SIGN_IDLE); }} className="px-5 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl flex items-center gap-2 disabled:opacity-60"><span aria-hidden="true">🧹</span>{tx('Limpiar todas las firmas', 'Clear all signatures')}</button>
          </div>
          <p className="p-3 rounded-xl border-l-4 border-l-blue-600 bg-blue-50/70 text-xs text-slate-700">{tx('Las firmas se incorporan automáticamente a la vista previa e impresión. Para pegar una firma: selecciona su recuadro y presiona Ctrl+V, o usa “Pegar firma”. También puedes cargar una imagen. «Compró / Comprador», «Preparó» y «Autorizó» se guardan en MariaDB a nombre de la persona asignada en la OC (las registra un Master Admin con la confirmación de cada una) como evidencia: no cambian la OC y, una vez registradas, no se reemplazan. «Autorizó» solo se registra en una OC ya autorizada (autorizar la OC sigue bloqueado); una firma que no se puede registrar se usa solo en la vista previa e impresión de esta sesión y el documento lo indica.', 'Signatures are automatically added to the preview and print. To paste a signature: select its box and press Ctrl+V, or use “Paste signature”. You can also upload an image. "Purchased by / Buyer", "Prepared by" and "Authorized by" are saved in MariaDB on behalf of the person assigned in the PO (recorded by a Master Admin with the confirmation of each one) as evidence: they do not change the PO and, once recorded, they are not replaced. "Authorized by" is only recorded on an already authorized PO (authorizing the PO remains blocked); a signature that cannot be recorded is only used in this session\'s preview and print and the document says so.')}</p>
        </div>
        <iframe ref={fmtRef} data-testid="po-format" title={tx('Formato de OC', 'PO format')} srcDoc={formatDoc.html} sandbox="allow-same-origin allow-modals" className="w-full h-[1180px] rounded-2xl border border-slate-200 bg-white shadow-sm" />
      </>}
    </div>}
  </div>;
}
