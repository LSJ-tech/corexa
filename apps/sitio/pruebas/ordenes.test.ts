import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aplicar, motorRemoto, type Motor, type Orden } from '../escena/ordenes.ts';

void test('lo que la página le pide al motor llega igual al otro hilo', () => {
  const recibido: unknown[][] = [];
  const real: Motor = {
    ajustar: (...datos) => recibido.push(['ajustar', ...datos]),
    avanzar: (...datos) => recibido.push(['avanzar', ...datos]),
    apuntar: (...datos) => recibido.push(['apuntar', ...datos]),
    activar: (...datos) => recibido.push(['activar', ...datos]),
  };
  const enviadas: Orden[] = [];
  const remoto = motorRemoto((orden) => enviadas.push(orden));

  remoto.ajustar(390, 780);
  remoto.avanzar(2.5);
  remoto.apuntar(-0.2, 0.4);
  remoto.activar(false);
  // Como viajan entre hilos: copiadas, sin funciones ni referencias.
  for (const orden of structuredClone(enviadas)) aplicar(real, orden);

  assert.deepEqual(recibido, [
    ['ajustar', 390, 780],
    ['avanzar', 2.5],
    ['apuntar', -0.2, 0.4],
    ['activar', false],
  ]);
});
