// Renderizador, luces, resplandor y bucle de dibujo.

import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector2,
  WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { crearAmbiente } from './ambiente.ts';
import { calidad } from './calidad.ts';
import { crearCubos } from './cubos.ts';
import { fondoDelPasillo } from './formas.ts';
import { crearGimnasio } from './gimnasio.ts';
import { avance, camaraEn, presencia } from './recorrido.ts';

const FONDO = 0x0b1120;
const SEGUNDOS_DE_ENTRADA = 2.4;

/**
 * Dibuja la escena en `lienzo`. Con `quieto` (movimiento reducido) no hay
 * animaciones propias: solo se redibuja cuando la persona se desplaza.
 */
export function iniciar(lienzo: HTMLCanvasElement, quieto: boolean): void {
  const nivel = calidad(window.innerWidth, window.devicePixelRatio);
  // Sin suavizado: todo se dibuja en búferes aparte (por el resplandor) y a la
  // pantalla llega la imagen terminada, así que solo gastaría memoria.
  const pintor = new WebGLRenderer({ canvas: lienzo, powerPreference: 'high-performance' });
  pintor.setPixelRatio(nivel.pixelRatio);

  const escena = new Scene();
  // Como fondo de la escena y no como color de limpieza, que saldría aclarado
  // al pasar por el resplandor.
  escena.background = new Color(FONDO);
  const niebla = new Fog(FONDO, 9, 34);
  escena.fog = niebla;
  const camara = new PerspectiveCamera(50, 1, 0.1, 100);

  const principal = new PointLight(0x8b5cf6, 40, 20);
  const relleno = new DirectionalLight(0xffffff, 1.1);
  relleno.position.set(4, 6, 8);
  escena.add(new AmbientLight(0x5a5580, 1.2), principal, relleno);

  const cubos = crearCubos(nivel);
  const fondo = fondoDelPasillo(nivel.filas);
  const ambiente = crearAmbiente(nivel, cubos.cimas, fondo);
  const gimnasio = crearGimnasio(nivel, fondo);
  escena.add(cubos.grupo, ambiente.grupo, gimnasio.grupo);

  const compositor = new EffectComposer(pintor);
  const bloom = new UnrealBloomPass(new Vector2(1, 1), nivel.fuerzaBloom, 0.4, 0.45);
  compositor.addPass(new RenderPass(escena, camara));
  compositor.addPass(bloom);
  compositor.addPass(new OutputPass());

  const secciones = [...document.querySelectorAll<HTMLElement>('[data-escena]')];
  let objetivo = 0;
  let actual = 0;
  let punteroX = 0;
  let punteroY = 0;
  let inicio = 0;
  let cuadro = 0;
  let aLaVista = true;
  let ancho = 0;
  let alto = 0;

  const medir = () => {
    const centros = secciones.map((s) => s.offsetTop + s.offsetHeight / 2);
    objetivo = avance(centros, window.scrollY + window.innerHeight / 2);
  };

  const dibujar = (ahora: number) => {
    cuadro = 0;
    if (ancho === 0 || alto === 0) return;
    inicio ||= ahora;
    const tiempo = (ahora - inicio) / 1000;
    // Sin movimiento se salta de una figura a otra: nada de volar por el pasillo.
    if (quieto) actual = Math.round(objetivo);
    else actual += (objetivo - actual) * 0.07;

    const entrada = quieto ? 1 : Math.min(1, tiempo / SEGUNDOS_DE_ENTRADA);
    cubos.animar(tiempo, entrada, actual, quieto);
    ambiente.animar(quieto ? 0 : tiempo, actual);
    gimnasio.animar(quieto ? 0 : tiempo, actual);

    // La C gira y brilla; la planilla se queda de frente, para que se lea, y las
    // torres quietas, para que el pasillo no se tuerza.
    const enLaC = presencia(actual, 'isotipo');
    const giro = 1 - presencia(actual, 'torres');
    principal.intensity = 8 + 32 * enLaC;
    if (!quieto) {
      cubos.grupo.rotation.y =
        (Math.sin(tiempo * 0.3) * 0.22 + punteroX * 0.22) * enLaC + punteroX * 0.08 * giro;
      cubos.grupo.rotation.x = punteroY * (0.1 * enLaC + 0.05 * giro);
    }

    const vista = camaraEn(actual, camara.aspect, fondo);
    camara.position.set(...vista.posicion);
    camara.lookAt(...vista.mira);
    camara.setViewOffset(ancho, alto, -vista.encuadre * ancho, 0, ancho, alto);
    // La niebla acompaña a la cámara: en el celular está más lejos.
    niebla.near = Math.max(1, camara.position.z - 2);
    niebla.far = Math.max(24, camara.position.z + 23);
    compositor.render();
    if (!quieto) seguir();
  };

  /** Pide un cuadro, solo si la escena se ve. */
  const seguir = () => {
    if (cuadro === 0 && aLaVista && !document.hidden) cuadro = requestAnimationFrame(dibujar);
  };

  const ajustar = () => {
    ancho = lienzo.clientWidth;
    alto = lienzo.clientHeight;
    if (ancho === 0 || alto === 0) return;
    pintor.setSize(ancho, alto, false);
    compositor.setSize(ancho, alto);
    bloom.setSize(
      ancho * nivel.pixelRatio * nivel.escalaBloom,
      alto * nivel.pixelRatio * nivel.escalaBloom,
    );
    camara.aspect = ancho / alto;
    medir();
    seguir();
  };

  window.addEventListener(
    'scroll',
    () => {
      medir();
      seguir();
    },
    { passive: true },
  );
  window.addEventListener(
    'pointermove',
    (evento) => {
      punteroX = evento.clientX / window.innerWidth - 0.5;
      punteroY = evento.clientY / window.innerHeight - 0.5;
    },
    { passive: true },
  );
  document.addEventListener('visibilitychange', seguir);

  // Bajo los capítulos hay secciones opacas: ahí no tiene sentido seguir dibujando.
  const vistas = new Set<Element>();
  const mirador = new IntersectionObserver((entradas) => {
    for (const e of entradas) {
      if (e.isIntersecting) vistas.add(e.target);
      else vistas.delete(e.target);
    }
    aLaVista = vistas.size > 0;
    seguir();
  });
  for (const seccion of secciones) mirador.observe(seccion);

  new ResizeObserver(ajustar).observe(lienzo);
  // La altura de la página cambia al abrir una pregunta o cargar una imagen.
  new ResizeObserver(medir).observe(document.body);
  ajustar();
  lienzo.classList.add('visible');
}
