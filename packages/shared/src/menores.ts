import type { FechaISO } from './fechas.js';

/**
 * Quién es menor de edad (diseño 2026-12-31). Se calcula siempre con la fecha de nacimiento y el
 * día de Chile; nunca se guarda.
 */

export const EDAD_MAYOR = 18;

/** Años cumplidos. Quien nació un 29 de febrero cumple el 1 de marzo en un año no bisiesto. */
export function edadEn(nacimiento: FechaISO, hoy: FechaISO): number {
  const anios = Number(hoy.slice(0, 4)) - Number(nacimiento.slice(0, 4));
  // Comparar "MM-DD" como texto deja el 29-02 después del 28-02 y antes del 01-03.
  return hoy.slice(5) < nacimiento.slice(5) ? anios - 1 : anios;
}

/** Sin fecha no se sabe: no se marca como menor. */
export function esMenorDeEdad(nacimiento: FechaISO | null, hoy: FechaISO): boolean {
  return nacimiento !== null && edadEn(nacimiento, hoy) < EDAD_MAYOR;
}

/** La fecha de nacimiento más reciente que ya es mayor de edad: el límite para filtrar. */
export function ultimoNacimientoMayor(hoy: FechaISO): FechaISO {
  const anio = String(Number(hoy.slice(0, 4)) - EDAD_MAYOR);
  // Dieciocho años antes de un año bisiesto nunca hay 29 de febrero.
  const dia = hoy.slice(5) === '02-29' ? '02-28' : hoy.slice(5);
  return `${anio}-${dia}` as FechaISO;
}

export function textoEdad(nacimiento: FechaISO, hoy: FechaISO): string {
  const anios = edadEn(nacimiento, hoy);
  return anios === 1 ? '1 año' : `${String(anios)} años`;
}
