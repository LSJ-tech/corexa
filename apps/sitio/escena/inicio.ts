// Lo único que se carga con la página. La escena (y Three.js) se pide después:
// en un hilo aparte si el navegador puede, y si no, en el de la página. Si el
// equipo no puede dibujarla, queda el fondo con degradado.

import { calidad, type Calidad } from './calidad.ts';
import type { Arranque } from './obrero.ts';
import { motorRemoto, type Motor } from './ordenes.ts';
import { conectar } from './pagina.ts';

const lienzo = document.querySelector<HTMLCanvasElement>('#escena');

function enHiloAparte(destino: HTMLCanvasElement, nivel: Calidad, quieto: boolean): Promise<Motor> {
  return new Promise((resolver, rechazar) => {
    const obrero = new Worker(new URL('./obrero.js', import.meta.url), { type: 'module' });
    const rendirse = () => {
      obrero.terminate();
      rechazar(new Error('La escena no pudo partir en un hilo aparte.'));
    };
    obrero.onerror = rendirse;
    obrero.onmessage = ({ data }: MessageEvent<'creada' | 'dibujada' | 'fallo'>) => {
      if (data === 'creada')
        resolver(
          motorRemoto((orden) => {
            obrero.postMessage(orden);
          }),
        );
      else if (data === 'dibujada') destino.classList.add('visible');
      else rendirse();
    };
    const afuera = destino.transferControlToOffscreen();
    const arranque: Arranque = { lienzo: afuera, nivel, quieto };
    obrero.postMessage(arranque, [afuera]);
  });
}

async function enLaPagina(
  destino: HTMLCanvasElement,
  nivel: Calidad,
  quieto: boolean,
): Promise<Motor> {
  const { iniciar } = await import('./escena.ts');
  return iniciar(destino, nivel, quieto, () => {
    destino.classList.add('visible');
  });
}

async function cargar(original: HTMLCanvasElement): Promise<void> {
  const nivel = calidad(window.innerWidth, window.devicePixelRatio);
  const quieto = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let destino = original;
  try {
    if ('transferControlToOffscreen' in original) {
      try {
        conectar(destino, await enHiloAparte(destino, nivel, quieto));
        return;
      } catch {
        // El lienzo ya se entregó al otro hilo: para dibujar aquí hace falta uno nuevo.
        destino = original.cloneNode() as HTMLCanvasElement;
        original.replaceWith(destino);
      }
    }
    conectar(destino, await enLaPagina(destino, nivel, quieto));
  } catch (error) {
    document.documentElement.classList.remove('con-escena');
    console.warn('No se pudo mostrar la escena 3D.', error);
  }
}

// Solo se pregunta si el navegador conoce WebGL 2: probarlo creando un contexto
// congelaba la página casi medio segundo. Si no resulta, la escena falla y avisa.
if (lienzo && 'WebGL2RenderingContext' in window) {
  // Antes de que cargue la escena, para que la página no salte cuando llegue.
  document.documentElement.classList.add('con-escena');
  const partir = () => void cargar(lienzo);
  if (document.readyState === 'complete') partir();
  else window.addEventListener('load', partir, { once: true });
}
