import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pestanaPara } from '../publico/js/navegacion.js';

test('las flechas recorren las pestañas y dan la vuelta', () => {
  assert.equal(pestanaPara('ArrowRight', 0, 5), 1);
  assert.equal(pestanaPara('ArrowRight', 4, 5), 0);
  assert.equal(pestanaPara('ArrowLeft', 0, 5), 4);
});

test('Inicio y Fin van a los extremos; otras teclas no hacen nada', () => {
  assert.equal(pestanaPara('Home', 3, 5), 0);
  assert.equal(pestanaPara('End', 1, 5), 4);
  assert.equal(pestanaPara('a', 1, 5), null);
});
