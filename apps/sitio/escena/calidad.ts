// Cuánto se dibuja según la pantalla. La mayoría llega desde el celular.

export interface Calidad {
  celular: boolean;
  cubos: number;
  /** Columnas de la planilla: en el celular, angosta y alta. */
  columnas: number;
  pixelRatio: number;
  /** Fracción de la resolución a la que se calcula el resplandor. */
  escalaBloom: number;
  fuerzaBloom: number;
  /** Torres a izquierda y derecha del pasillo, y cuántas filas hacia el fondo. */
  calles: readonly number[];
  filas: number;
  /** Avisos que suben desde las torres y estelas de luz del pasillo. */
  particulas: number;
  estelas: number;
  /** La barra olímpica del fondo, más chica en el celular, y los discos sueltos. */
  escalaBarra: number;
  discos: number;
}

export function calidad(ancho: number, densidad: number): Calidad {
  const celular = ancho < 700;
  return {
    celular,
    cubos: celular ? 420 : 756,
    columnas: celular ? 14 : 28,
    pixelRatio: Math.min(densidad, celular ? 1.5 : 2),
    escalaBloom: celular ? 0.5 : 1,
    fuerzaBloom: celular ? 0.55 : 0.45,
    calles: celular ? [-2.3, -1.25, 1.25, 2.3] : [-3.7, -2.55, -1.4, 1.4, 2.55, 3.7],
    filas: celular ? 4 : 5,
    particulas: celular ? 60 : 140,
    estelas: celular ? 30 : 70,
    escalaBarra: celular ? 0.6 : 1,
    discos: celular ? 3 : 5,
  };
}
