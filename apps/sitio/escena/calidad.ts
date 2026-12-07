// Cuánto se dibuja según la pantalla. La mayoría llega desde el celular.

export interface Calidad {
  celular: boolean;
  cubos: number;
  /** Columnas de la planilla: en el celular, angosta y alta. */
  columnas: number;
  pixelRatio: number;
  antialias: boolean;
  /** Fracción de la resolución a la que se calcula el resplandor. */
  escalaBloom: number;
  fuerzaBloom: number;
}

export function calidad(ancho: number, densidad: number): Calidad {
  const celular = ancho < 700;
  return {
    celular,
    cubos: celular ? 420 : 756,
    columnas: celular ? 14 : 28,
    pixelRatio: Math.min(densidad, celular ? 1.5 : 2),
    antialias: !celular,
    escalaBloom: celular ? 0.5 : 1,
    fuerzaBloom: celular ? 0.55 : 0.45,
  };
}
