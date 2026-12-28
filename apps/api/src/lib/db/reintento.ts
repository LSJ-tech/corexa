import { randomInt } from 'node:crypto';
import { esBloqueoMutuo } from './errores-bd.js';

const REINTENTOS = 2;

async function intentar<T>(operacion: () => Promise<T>, quedan: number): Promise<T> {
  try {
    return await operacion();
  } catch (error) {
    if (quedan === 0 || !esBloqueoMutuo(error)) throw error;
    // Al azar, para que las dos que chocaron no vuelvan a partir juntas.
    await new Promise((listo) => setTimeout(listo, randomInt(20, 100)));
    return intentar(operacion, quedan - 1);
  }
}

/**
 * Repite `operacion` si PostgreSQL la deshizo por un bloqueo mutuo. Debe ser una transacción
 * entera (o una sola sentencia) sin efectos fuera de la base: se ejecuta de nuevo desde cero.
 */
export function reintentarBloqueo<T>(operacion: () => Promise<T>): Promise<T> {
  return intentar(operacion, REINTENTOS);
}
