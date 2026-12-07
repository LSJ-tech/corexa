// Dónde va cada cubo. La geometría sale de publico/marca/corexa-isotipo.svg, sin cambios.

export type Punto = readonly [number, number];

export interface Trazo {
  nombre: 'c' | 'barraClara' | 'barraVioleta';
  /** Grosor del trazo, en unidades del SVG. */
  ancho: number;
  puntos: readonly Punto[];
}

export interface Cubo {
  trazo: Trazo['nombre'];
  x: number;
  y: number;
  z: number;
  lado: number;
}

/** Unidades de la escena por unidad del SVG: el isotipo mide unas 6 de alto. */
export const ESCALA = 6 / 80;

/** Del SVG (y hacia abajo, centro en 32,40) a la escena (y hacia arriba, centro en 0,0). */
export function aMundo([x, y]: Punto): Punto {
  return [(x - 32) * ESCALA, (40 - y) * ESCALA];
}

function curva(a: Punto, b: Punto, c: Punto, d: Punto, partes = 24): Punto[] {
  return Array.from({ length: partes }, (_, i) => {
    const t = (i + 1) / partes;
    const u = 1 - t;
    const mezcla = (eje: 0 | 1) =>
      u * u * u * a[eje] + 3 * u * u * t * b[eje] + 3 * u * t * t * c[eje] + t * t * t * d[eje];
    return [mezcla(0), mezcla(1)];
  });
}

export const TRAZOS: readonly Trazo[] = [
  {
    nombre: 'c',
    ancho: 12,
    // M64 5 H30 C12 5 0 18 0 35 V45 C0 62 12 75 30 75 H64
    puntos: [
      [64, 5],
      [30, 5],
      ...curva([30, 5], [12, 5], [0, 18], [0, 35]),
      [0, 45],
      ...curva([0, 45], [0, 62], [12, 75], [30, 75]),
      [64, 75],
    ],
  },
  {
    nombre: 'barraClara',
    ancho: 8,
    puntos: [
      [30, 24],
      [30, 56],
    ],
  },
  {
    nombre: 'barraVioleta',
    ancho: 8,
    puntos: [
      [45, 18],
      [45, 62],
    ],
  },
];

/** Números repetibles (mulberry32): la figura es la misma en cada visita. */
export function azarConSemilla(semilla: number): () => number {
  let estado = semilla >>> 0;
  return () => {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Tramo {
  desde: Punto;
  hasta: Punto;
  largo: number;
}

function tramos(trazo: Trazo): Tramo[] {
  return trazo.puntos.slice(1).map((hasta, i) => {
    const desde = trazo.puntos[i] ?? hasta;
    return { desde, hasta, largo: Math.hypot(hasta[0] - desde[0], hasta[1] - desde[1]) };
  });
}

const largoDe = (trazo: Trazo) => tramos(trazo).reduce((suma, t) => suma + t.largo, 0);

/** Punto a `recorrido` unidades del inicio, corrido `lateral` hacia el costado. */
function enElTrazo(trazo: Trazo, recorrido: number, lateral: number): Punto {
  let falta = recorrido;
  for (const { desde, hasta, largo } of tramos(trazo)) {
    if (falta <= largo) {
      const dx = (hasta[0] - desde[0]) / largo;
      const dy = (hasta[1] - desde[1]) / largo;
      return [desde[0] + dx * falta - dy * lateral, desde[1] + dy * falta + dx * lateral];
    }
    falta -= largo;
  }
  // Solo por redondeo se llega aquí: el recorrido nunca supera el largo del trazo.
  return trazo.puntos[trazo.puntos.length - 1] ?? [0, 0];
}

/** Los cubos del isotipo: a cada trazo le toca según su superficie. */
export function isotipo(cantidad: number, azar: () => number): Cubo[] {
  const superficies = TRAZOS.map((trazo) => largoDe(trazo) * trazo.ancho);
  const total = superficies.reduce((suma, s) => suma + s, 0);
  const cupos = superficies.map((s) => Math.floor((cantidad * s) / total));
  cupos[0] = (cupos[0] ?? 0) + cantidad - cupos.reduce((suma, c) => suma + c, 0);

  return TRAZOS.flatMap((trazo, indice) => {
    const cupo = cupos[indice] ?? 0;
    const largo = largoDe(trazo);
    return Array.from({ length: cupo }, (_, i) => {
      // Un tramo del trazo para cada cubo: sin huecos ni montones.
      const recorrido = ((i + azar()) / cupo) * largo;
      const lateral = (azar() - 0.5) * trazo.ancho * 0.8;
      const [x, y] = aMundo(enElTrazo(trazo, recorrido, lateral));
      return {
        trazo: trazo.nombre,
        x,
        y,
        z: (azar() - 0.5) * 0.7,
        lado: 0.11 + azar() * 0.13,
      };
    });
  });
}

export interface Celda {
  tipo: 'encabezado' | 'dato' | 'deuda';
  x: number;
  y: number;
  z: number;
  ancho: number;
  alto: number;
  fondo: number;
}

const PASO_X = 0.24;
const PASO_Y = 0.17;

function tipoDeCelda(fila: number, sorteo: number): Celda['tipo'] {
  if (fila === 0) return 'encabezado';
  return sorteo < 0.13 ? 'deuda' : 'dato';
}

/** La planilla de Excel: una celda por cubo, de izquierda a derecha y de arriba abajo. */
export function planilla(cantidad: number, columnas: number, azar: () => number): Celda[] {
  const filas = Math.ceil(cantidad / columnas);
  return Array.from({ length: cantidad }, (_, i) => {
    const fila = Math.floor(i / columnas);
    return {
      tipo: tipoDeCelda(fila, azar()),
      x: ((i % columnas) - (columnas - 1) / 2) * PASO_X,
      y: ((filas - 1) / 2 - fila) * PASO_Y,
      z: (azar() - 0.5) * 0.06,
      ancho: 0.21,
      alto: 0.14,
      fondo: 0.03,
    };
  });
}

export interface Bloque {
  x: number;
  y: number;
  z: number;
  ancho: number;
  alto: number;
  fondo: number;
  /** De 0 (en el piso) a 1 (el nivel más alto). */
  altura: number;
  /** El de más arriba de su torre. */
  cima: boolean;
}

const PISO = -2.3;
const PRIMERA_FILA = 1;
const PASO_FILA = 1.7;

/** Dónde termina el pasillo, detrás de la última fila de torres. */
export const fondoDelPasillo = (filas: number) => -filas * PASO_FILA - 2.2;

/**
 * Los cubos apilados en torres, con el pasillo al centro: `calles` son las
 * posiciones a izquierda y derecha, repetidas en cada fila hacia el fondo.
 */
export function torres(
  cantidad: number,
  calles: readonly number[],
  filas: number,
  azar: () => number,
): Bloque[] {
  const total = calles.length * filas;
  // Cada torre tiene su propia altura de bloque: así quedan unas más altas.
  const pasos = Array.from({ length: total }, () => 0.2 * (0.45 + azar() * 0.6));
  const niveles = Math.ceil(cantidad / total);
  return Array.from({ length: cantidad }, (_, i) => {
    const torre = i % total;
    const nivel = Math.floor(i / total);
    const paso = pasos[torre] as number;
    return {
      x: calles[torre % calles.length] as number,
      y: PISO + nivel * paso,
      z: PRIMERA_FILA - Math.floor(torre / calles.length) * PASO_FILA,
      ancho: 0.44,
      alto: paso * 0.92,
      fondo: 0.44,
      altura: niveles > 1 ? nivel / (niveles - 1) : 1,
      cima: i + total >= cantidad,
    };
  });
}

/** Desde el centro de la barra olímpica hasta la punta de cada extremo. */
export const MEDIO_LARGO_BARRA = 2.475;

export interface Disco {
  x: number;
  y: number;
  z: number;
  radio: number;
  /** Radio del anillo que lo rodea. */
  aro: number;
  fase: number;
  velocidad: number;
}

/** Discos sueltos, alternados a cada lado y repartidos desde el fondo hacia la entrada. */
export function discos(cantidad: number, fondo: number, azar: () => number): Disco[] {
  const desde = fondo + 2.5;
  const tramo = -desde / cantidad;
  return Array.from({ length: cantidad }, (_, i) => {
    const radio = 0.35 + azar() * 0.25;
    const aro = radio + 0.2 + azar() * 0.15;
    return {
      // Nunca al centro: por ahí pasa la cámara.
      x: (i % 2 === 0 ? 1 : -1) * (aro + 0.3 + azar() * 1.2),
      y: 0.8 + azar() * 2.2,
      z: desde + (i + azar()) * tramo,
      radio,
      aro,
      fase: azar() * Math.PI * 2,
      velocidad: 0.3 + azar() * 0.5,
    };
  });
}
