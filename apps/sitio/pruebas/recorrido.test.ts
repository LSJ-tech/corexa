import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calidad } from '../escena/calidad.ts';
import { avance, camaraEn, llegada, mezcla, presencia, tramo } from '../escena/recorrido.ts';

const centros = [400, 1400, 2400, 3800];

void test('el avance cuenta secciones según la mitad de la pantalla', () => {
  assert.equal(avance(centros, 100), 0);
  assert.equal(avance(centros, 900), 0.5);
  assert.equal(avance(centros, 1400), 1);
  assert.equal(avance(centros, 3100), 2.5);
  assert.equal(avance(centros, 9000), 3);
  assert.equal(avance([], 100), 0);
});

void test('en pantallas anchas la figura queda al lado contrario del texto', () => {
  // Cámara a la izquierda: la figura se ve a la derecha.
  const lados = [0, 1, 2, 3].map((s) => Math.sign(camaraEn(s, 1.6).posicion[0]));
  assert.deepEqual(lados, [-1, 1, -1, 1]);
});

void test('en el celular va centrada, más lejos y hacia arriba', () => {
  const camara = camaraEn(0, 0.5);
  assert.equal(camara.posicion[0], 0);
  assert.ok(camara.posicion[2] > camaraEn(0, 1.6).posicion[2]);
  assert.ok(camara.mira[1] < 0);
});

void test('entre dos secciones la cámara está a medio camino', () => {
  const [a, medio, b] = [0, 0.5, 1].map((s) => camaraEn(s, 1.6).posicion[0]);
  assert.ok(a !== undefined && medio !== undefined && b !== undefined);
  assert.ok(Math.abs(medio - (a + b) / 2) < 1e-9);
});

void test('todos los cubos parten dispersos y todos llegan', () => {
  for (const desfase of [0, 0.4, 0.999]) {
    assert.equal(llegada(0, desfase), 0);
    assert.equal(llegada(1, desfase), 1);
  }
  assert.ok(llegada(0.5, 0) > llegada(0.5, 0.9));
});

void test('el celular dibuja menos y más liviano', () => {
  assert.deepEqual(calidad(390, 3), {
    celular: true,
    cubos: 420,
    columnas: 14,
    pixelRatio: 1.5,
    antialias: false,
    escalaBloom: 0.5,
    fuerzaBloom: 0.55,
  });
  const escritorio = calidad(1280, 1);
  // Un rectángulo exacto: 28 columnas por 27 filas.
  assert.equal(escritorio.cubos, 756);
  assert.equal(escritorio.columnas, 28);
  assert.equal(escritorio.pixelRatio, 1);
});

void test('cada sección tiene su figura y entre dos se pasa de una a otra', () => {
  assert.deepEqual(tramo(0), { desde: 'isotipo', hasta: 'planilla', fraccion: 0 });
  assert.deepEqual(tramo(0.25), { desde: 'isotipo', hasta: 'planilla', fraccion: 0.25 });
  assert.deepEqual(tramo(2.5), { desde: 'planilla', hasta: 'isotipo', fraccion: 0.5 });
  assert.deepEqual(tramo(3), { desde: 'planilla', hasta: 'isotipo', fraccion: 1 });
});

void test('la presencia de la C va de 1 a 0 y vuelve al final', () => {
  assert.deepEqual(
    [0, 0.5, 1, 2, 2.5, 3].map((s) => presencia(s, 'isotipo')),
    [1, 0.5, 0, 0, 0.5, 1],
  );
});

void test('los cubos no cambian todos a la vez, pero todos terminan', () => {
  for (const desfase of [0, 0.5, 0.999]) {
    assert.equal(mezcla(0, desfase), 0);
    assert.equal(mezcla(1, desfase), 1);
  }
  assert.ok(mezcla(0.4, 0) > mezcla(0.4, 0.9));
});
