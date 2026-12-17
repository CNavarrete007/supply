// Catálogos · cambios sin guardar (las fichas de Clientes, Proveedores y Suministros guardan solo con su botón).
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerUnsaved, hasUnsaved, confirmDiscard, discardMessage } from '../../src/views/catalog/unsavedGuard.mjs';

test('sin fichas con cambios: navegar no pregunta', () => {
  let asked = 0;
  assert.equal(hasUnsaved(), false);
  assert.equal(confirmDiscard(false, () => { asked += 1; return false; }), true);
  assert.equal(asked, 0);
});

test('con cambios sin guardar: pregunta y respeta la respuesta', () => {
  let dirty = true; const asked = [];
  const off = registerUnsaved(() => dirty);
  try {
    assert.equal(hasUnsaved(), true);
    assert.equal(confirmDiscard(false, m => { asked.push(m); return false; }), false, 'cancelar = quedarse');
    assert.equal(confirmDiscard(true, m => { asked.push(m); return true; }), true, 'aceptar = descartar y salir');
    assert.deepEqual(asked, [discardMessage(false), discardMessage(true)]);
    assert.match(asked[0], /^Hay cambios sin guardar en la ficha\. Si continúas, se descartarán\. ¿Continuar sin guardar\?$/);
    dirty = false;
    assert.equal(confirmDiscard(false, () => { throw new Error('no debe preguntar'); }), true, 'ya guardado: no pregunta');
  } finally { off(); }
  assert.equal(hasUnsaved(), false, 'al desmontar la ficha deja de contar');
});

test('un verificador con error nunca bloquea la navegación', () => {
  const off = registerUnsaved(() => { throw new Error('x'); });
  try { assert.equal(hasUnsaved(), false); } finally { off(); }
});
