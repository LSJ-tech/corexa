// Cuánto se ha avanzado por la página y desde dónde mira la cámara en cada punto.

export type Vector = readonly [number, number, number];

export interface Camara {
  posicion: Vector;
  mira: Vector;
  /** Cuánto se corre la imagen hacia la derecha, en fracción del ancho. */
  encuadre: number;
}

const limitar = (x: number, minimo = 0, maximo = 1) => Math.min(maximo, Math.max(minimo, x));

/** Entrada y salida suaves entre 0 y 1. */
export function suave(x: number): number {
  const t = limitar(x);
  return t * t * (3 - 2 * t);
}

export type Figura = 'isotipo' | 'planilla' | 'torres';

/** La figura de cada sección: portada, "Adiós al Excel", cobros y cierre. */
const FIGURAS: readonly Figura[] = ['isotipo', 'planilla', 'torres', 'isotipo'];
/**
 * En qué parte de cada tramo ocurre el cambio. Las torres se arman pronto y se
 * desarman tarde, para que la cámara alcance a recorrer el pasillo y a salir de
 * él. La C del cierre queda armada antes de que llegue el formulario.
 */
const VENTANAS: readonly (readonly [number, number])[] = [
  [0, 1],
  [0.1, 0.7],
  [0.62, 0.87],
];

/** Entre qué dos figuras se está, y cuánto se ha avanzado de una a otra. */
export function tramo(seccion: number): { desde: Figura; hasta: Figura; fraccion: number } {
  const i = limitar(Math.floor(seccion), 0, FIGURAS.length - 2);
  const [empieza, termina] = VENTANAS[i] as readonly [number, number];
  return {
    desde: FIGURAS[i] as Figura,
    hasta: FIGURAS[i + 1] as Figura,
    fraccion: limitar((seccion - i - empieza) / (termina - empieza)),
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

const ANCHA = 1.15;

/** La cámara frente a una figura plana (isotipo o planilla). `lado`: 1 la deja a la derecha. */
function frente(aspecto: number, lado: number, maximo: number, factor: number): Camara {
  if (aspecto > ANCHA) {
    const x = -Math.min(maximo, aspecto * factor) * lado;
    return { posicion: [x, 0, 11], mira: [x, 0, 0], encuadre: 0 };
  }
  const lejos = alejar(aspecto);
  const y = -(lejos - 1) * 3.6;
  return { posicion: [0, y, 9.5 * lejos], mira: [0, y, 0], encuadre: 0 };
}

// Pantalla angosta: más lejos y mirando más abajo, para que la figura quede arriba.
// En un teléfono, como mínimo 1,9: en los más bajos la figura pisaba el título.
const alejar = (aspecto: number) => limitar(0.95 / aspecto, aspecto < 0.75 ? 1.9 : 1, 2.1);

/**
 * La portada lleva titular y botones. En pantallas angostas la C se aleja y sube para
 * quedar sobre ellos.
 */
function portada(aspecto: number): Camara {
  const camara = frente(aspecto, 1, 4.7, 2.9);
  if (aspecto > ANCHA) return camara;
  const z = camara.posicion[2] * 1.25;
  const y = -z * 0.23;
  return { posicion: [0, y, z], mira: [0, y, 0], encuadre: 0 };
}

/**
 * Los puntos por los que pasa la cámara: portada, planilla, sube sobre las
 * torres, entra al pasillo, llega al fondo, retrocede y se queda ante la C.
 */
function recorrido(aspecto: number, fondo: number): [number, Camara][] {
  const ancha = aspecto > ANCHA;
  const lejos = ancha ? 1 : alejar(aspecto);
  const bajada = (lejos - 1) * 0.8;
  // En el pasillo el texto va a la izquierda: la imagen se corre a la derecha.
  const corrida = ancha ? 0.18 : 0;
  const cierre = frente(aspecto, -1, 4.2, 2.5);
  // Sale del pasillo por el centro y recién después se acomoda a un lado.
  const mitad = cierre.posicion[0] / 2;
  const retirada: Camara = ancha
    ? { posicion: [mitad, 3.2, 11], mira: [mitad, -0.2, -2], encuadre: 0 }
    : { posicion: [0, 1, 13], mira: [0, -1.5, 0], encuadre: 0 };
  return [
    // En escritorio se corre más: el título es más ancho que los paneles.
    [0, portada(aspecto)],
    [1, frente(aspecto, -1, 4.2, 2.5)],
    [
      1.5,
      {
        posicion: [0, 3.4 - bajada, 7.5 * (1 + (lejos - 1) * 0.5)],
        mira: [0, -0.4 - bajada, -3],
        encuadre: corrida / 2,
      },
    ],
    [2, { posicion: [0, 0.5, ancha ? 2.2 : 3.2], mira: [0, 0.4, fondo], encuadre: corrida }],
    [
      2.5,
      { posicion: [0, 0.9, fondo + (ancha ? 7 : 7.5)], mira: [0, 0.3, fondo], encuadre: corrida },
    ],
    [2.75, retirada],
    [2.9, cierre],
    [3, cierre],
  ];
}

/** `fondo` es donde termina el pasillo (ver `fondoDelPasillo`). */
export function camaraEn(seccion: number, aspecto: number, fondo: number): Camara {
  const puntos = recorrido(aspecto, fondo);
  let i = 0;
  while (i < puntos.length - 2 && seccion > (puntos[i + 1] as [number, Camara])[0]) i++;
  const [desde, a] = puntos[i] as [number, Camara];
  const [hasta, b] = puntos[i + 1] as [number, Camara];
  const t = suave((seccion - desde) / (hasta - desde));
  const entre = (u: number, v: number) => u + (v - u) * t;
  const punto = (u: Vector, v: Vector): Vector => [
    entre(u[0], v[0]),
    entre(u[1], v[1]),
    entre(u[2], v[2]),
  ];
  return {
    posicion: punto(a.posicion, b.posicion),
    mira: punto(a.mira, b.mira),
    encuadre: entre(a.encuadre, b.encuadre),
  };
}
