import { agruparMiles } from './internos/miles.js';

/**
 * Los montos son pesos chilenos enteros (number entero, nunca decimales).
 * Ejemplo: 25000 se muestra como "$25.000".
 */
export function formatearPesos(monto: number): string {
  if (!Number.isSafeInteger(monto)) {
    throw new RangeError('El monto debe ser un número entero de pesos.');
  }
  const signo = monto < 0 ? '-' : '';
  return `${signo}$${agruparMiles(Math.abs(monto))}`;
}

// "$25.000", "25.000" o "25000". Los puntos solo pueden separar miles.
const MONTO_ESCRITO = /^\$?\s*(\d{1,3}(?:\.\d{3})+|\d+)$/;

/** Lee un monto escrito por una persona. Devuelve null si no es un monto entero válido. */
export function parsearPesos(texto: string): number | null {
  const cifras = MONTO_ESCRITO.exec(texto.trim())?.[1];
  if (cifras === undefined) return null;
  const monto = Number(cifras.replaceAll('.', ''));
  return Number.isSafeInteger(monto) ? monto : null;
}
