// Catálogos · cambios sin guardar. Las fichas de Clientes, Proveedores y Suministros guardan SOLO con su botón «Guardar …»
// (sin guardado automático). Cada ficha montada registra aquí cómo saber si tiene cambios sin guardar, para que la
// navegación entre secciones (App.jsx) pida confirmación antes de descartarlos.
const checkers = new Set();

/** Registers a checker `() => boolean` (true = there are unsaved changes). Returns the unregister function. */
export function registerUnsaved(check) {
  checkers.add(check);
  return () => { checkers.delete(check); };
}

/** True when any mounted catalog form has unsaved changes. */
export function hasUnsaved() {
  for (const check of checkers) {
    try { if (check()) return true; } catch { /* a broken checker never blocks navigation */ }
  }
  return false;
}

export const discardMessage = en => (en
  ? 'There are unsaved changes in the form. If you continue they will be discarded. Continue without saving?'
  : 'Hay cambios sin guardar en la ficha. Si continúas, se descartarán. ¿Continuar sin guardar?');

/** Asks before discarding unsaved changes. `ask` defaults to window.confirm (injectable for tests). */
export function confirmDiscard(en = false, ask = typeof window !== 'undefined' ? m => window.confirm(m) : () => true) {
  return !hasUnsaved() || Boolean(ask(discardMessage(en)));
}
