// Cuánto se ha avanzado por la página y desde dónde mira la cámara en cada punto.

export type Vector = readonly [number, number, number];

export interface Camara {
  posicion: Vector;
  mira: Vector;
}

const limitar = (x: number, minimo = 0, maximo = 1) => Math.min(maximo, Math.max(minimo, x));

/** Entrada y salida suaves entre 0 y 1. */
export function suave(x: number): number {
  const t = limitar(x);
  return t * t * (3 - 2 * t);
}

export type Figura = 'isotipo' | 'planilla';

/** La figura de cada sección: portada, "Adiós al Excel", cobros y cierre. */
const FIGURAS: readonly Figura[] = ['isotipo', 'planilla', 'planilla', 'isotipo'];

/** Entre qué dos figuras se está, y cuánto se ha avanzado de una a otra. */
export function tramo(seccion: number): { desde: Figura; hasta: Figura; fraccion: number } {
  const i = limitar(Math.floor(seccion), 0, FIGURAS.length - 2);
  return {
    desde: FIGURAS[i] as Figura,
    hasta: FIGURAS[i + 1] as Figura,
    fraccion: limitar(seccion - i),
  };
}

/** Cuánto hay de una figura en este punto de la página, de 0 a 1. */
export function presencia(seccion: number, figura: Figura): number {
  const { desde, hasta, fraccion } = tramo(seccion);
  return (desde === figura ? 1 - fraccion : 0) + (hasta === figura ? fraccion : 0);
}

/** Avance de un cubo entre dos figuras: cada uno cambia con su propio desfase. */
export function mezcla(fraccion: number, desfase: number): number {
  return suave((fraccion - desfase * 0.35) / 0.65);
}

/** Cuánto lleva un cubo de su vuelo: cada uno parte un poco después que otros. */
export function llegada(progreso: number, desfase: number): number {
  return suave(progreso * 1.5 - desfase * 0.5);
}

/**
 * Índice de sección, con decimales, según el centro de cada una y la mitad de la
 * pantalla: 0 en la primera, 1 en la segunda, 1,5 a medio camino de la tercera.
 */
export function avance(centros: readonly number[], mitad: number): number {
  const primero = centros[0];
  if (primero === undefined || mitad <= primero) return 0;
  for (let i = 0; i < centros.length - 1; i++) {
    const desde = centros[i] as number;
    const hasta = centros[i + 1] as number;
    if (mitad < hasta) return i + (mitad - desde) / (hasta - desde);
  }
  return centros.length - 1;
}

/** Lado en que se ve la figura en cada sección: el contrario al texto. */
const LADOS = [1, -1, 1, -1];

function puntoClave(seccion: number, aspecto: number): Camara {
  if (aspecto > 1.15) {
    // En la portada se corre más: el título es más ancho que los paneles.
    const corrido = seccion === 0 ? Math.min(4.7, aspecto * 2.9) : Math.min(4.2, aspecto * 2.5);
    const x = -corrido * (LADOS[seccion] ?? 1);
    return { posicion: [x, 0, 11], mira: [x, 0, 0] };
  }
  // Pantalla angosta: más lejos y mirando más abajo, para que la figura quede arriba.
  // En un teléfono, como mínimo 1,9: en los más bajos la figura pisaba el título.
  const lejos = limitar(0.95 / aspecto, aspecto < 0.75 ? 1.9 : 1, 2.1);
  const y = -(lejos - 1) * 3.6;
  return { posicion: [0, y, 9.5 * lejos], mira: [0, y, 0] };
}

export function camaraEn(seccion: number, aspecto: number): Camara {
  const desde = limitar(Math.floor(seccion), 0, LADOS.length - 1);
  const a = puntoClave(desde, aspecto);
  const b = puntoClave(Math.min(desde + 1, LADOS.length - 1), aspecto);
  const t = suave(seccion - desde);
  const entre = (u: Vector, v: Vector): Vector => [
    u[0] + (v[0] - u[0]) * t,
    u[1] + (v[1] - u[1]) * t,
    u[2] + (v[2] - u[2]) * t,
  ];
  return { posicion: entre(a.posicion, b.posicion), mira: entre(a.mira, b.mira) };
}
