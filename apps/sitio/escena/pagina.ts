// Escucha la página (desplazamiento, tamaño, puntero, pestaña) y se lo cuenta al
// motor. Va siempre en el hilo de la página y no carga Three.js.

import type { Motor } from './ordenes.ts';
import { avance } from './recorrido.ts';

export function conectar(lienzo: HTMLCanvasElement, motor: Motor): void {
  const secciones = [...document.querySelectorAll<HTMLElement>('[data-escena]')];
  // Bajo los capítulos hay secciones opacas: ahí no tiene sentido seguir dibujando.
  const vistas = new Set<Element>();
  const activar = () => {
    motor.activar(vistas.size > 0 && !document.hidden);
  };

  const medir = () => {
    const centros = secciones.map((s) => s.offsetTop + s.offsetHeight / 2);
    motor.avanzar(avance(centros, window.scrollY + window.innerHeight / 2));
  };

  window.addEventListener('scroll', medir, { passive: true });
  window.addEventListener(
    'pointermove',
    (evento) => {
      motor.apuntar(
        evento.clientX / window.innerWidth - 0.5,
        evento.clientY / window.innerHeight - 0.5,
      );
    },
    { passive: true },
  );
  document.addEventListener('visibilitychange', activar);

  const mirador = new IntersectionObserver((entradas) => {
    for (const e of entradas) {
      if (e.isIntersecting) vistas.add(e.target);
      else vistas.delete(e.target);
    }
    activar();
  });
  for (const seccion of secciones) mirador.observe(seccion);

  new ResizeObserver(() => {
    motor.ajustar(lienzo.clientWidth, lienzo.clientHeight);
    medir();
  }).observe(lienzo);
  // La altura de la página cambia al abrir una pregunta o cargar una imagen.
  new ResizeObserver(medir).observe(document.body);
}
