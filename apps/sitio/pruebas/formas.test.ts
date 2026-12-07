import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ESCALA,
  TRAZOS,
  aMundo,
  azarConSemilla,
  isotipo,
  planilla,
  type Punto,
} from '../escena/formas.ts';

const svg = readFileSync(new URL('../publico/marca/corexa-isotipo.svg', import.meta.url), 'utf8');

function distanciaAlTrazo([x, y]: Punto, puntos: readonly Punto[]): number {
  let menor = Infinity;
  for (let i = 1; i < puntos.length; i++) {
    const [ax, ay] = aMundo(puntos[i - 1] as Punto);
    const [bx, by] = aMundo(puntos[i] as Punto);
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    menor = Math.min(menor, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return menor;
}

void test('los trazos son los del isotipo oficial', () => {
  assert.match(svg, /M64 5 H30 C12 5 0 18 0 35 V45 C0 62 12 75 30 75 H64/);
  assert.match(svg, /M30 24 L30 56/);
  assert.match(svg, /M45 18 L45 62/);
  const [c, clara, violeta] = TRAZOS;
  assert.deepEqual(
    [c?.puntos.at(0), c?.puntos.at(-1)],
    [
      [64, 5],
      [64, 75],
    ],
  );
  assert.deepEqual(clara?.puntos, [
    [30, 24],
    [30, 56],
  ]);
  assert.deepEqual(violeta?.puntos, [
    [45, 18],
    [45, 62],
  ]);
  assert.deepEqual(
    TRAZOS.map((trazo) => trazo.ancho),
    [12, 8, 8],
  );
});

void test('reparte los cubos pedidos entre la C y las dos barras', () => {
  const cubos = isotipo(420, azarConSemilla(7));
  assert.equal(cubos.length, 420);
  const por = (nombre: string) => cubos.filter((cubo) => cubo.trazo === nombre).length;
  assert.ok(por('c') > 280, `C: ${por('c')}`);
  assert.ok(por('barraClara') >= 30);
  assert.ok(por('barraVioleta') >= 45);
});

void test('cada cubo queda dentro del grosor de su trazo', () => {
  for (const cubo of isotipo(760, azarConSemilla(1))) {
    const trazo = TRAZOS.find((t) => t.nombre === cubo.trazo);
    assert.ok(trazo);
    const distancia = distanciaAlTrazo([cubo.x, cubo.y], trazo.puntos);
    assert.ok(distancia <= (trazo.ancho / 2) * ESCALA + 1e-6, `${cubo.trazo}: ${distancia}`);
    assert.ok(cubo.lado > 0);
  }
});

void test('con la misma semilla da la misma figura', () => {
  assert.deepEqual(isotipo(50, azarConSemilla(3)), isotipo(50, azarConSemilla(3)));
});

void test('la planilla es una grilla centrada, con una celda por cubo', () => {
  const celdas = planilla(420, 14, azarConSemilla(5));
  assert.equal(celdas.length, 420);
  const columnas = new Set(celdas.map((c) => c.x.toFixed(3)));
  const filas = new Set(celdas.map((c) => c.y.toFixed(3)));
  assert.equal(columnas.size, 14);
  assert.equal(filas.size, 30);
  assert.ok(Math.abs(celdas.reduce((suma, c) => suma + c.x, 0)) < 1e-6);
  assert.ok(Math.abs(celdas.reduce((suma, c) => suma + c.y, 0)) < 1e-6);
  // Celdas planas que no se montan: más anchas que altas y casi sin fondo.
  for (const c of celdas) assert.ok(c.ancho > c.alto && c.alto > c.fondo);
});

void test('la primera fila es el encabezado y una de cada ocho celdas debe', () => {
  const celdas = planilla(756, 28, azarConSemilla(5));
  const arriba = Math.max(...celdas.map((c) => c.y));
  for (const c of celdas) assert.equal(c.tipo === 'encabezado', c.y === arriba);
  const deudas = celdas.filter((c) => c.tipo === 'deuda').length / celdas.length;
  assert.ok(deudas > 0.09 && deudas < 0.17, `deudas: ${deudas}`);
});
