// La escena en un hilo aparte: armarla y dibujarla no congela la página.

import type { Calidad } from './calidad.ts';
import { iniciar } from './escena.ts';
import { aplicar, type Motor, type Orden } from './ordenes.ts';

export interface Arranque {
  lienzo: OffscreenCanvas;
  nivel: Calidad;
  quieto: boolean;
}

let motor: Motor | undefined;

self.onmessage = ({ data }: MessageEvent<Arranque | Orden>) => {
  if (Array.isArray(data)) {
    if (motor) aplicar(motor, data);
    return;
  }
  try {
    motor = iniciar(data.lienzo, data.nivel, data.quieto, () => {
      self.postMessage('dibujada');
    });
    self.postMessage('creada');
  } catch {
    self.postMessage('fallo');
  }
};
