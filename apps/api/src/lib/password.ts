import { randomInt } from 'node:crypto';
import { LARGO_MAXIMO_PASSWORD, LARGO_MINIMO_PASSWORD } from '@corexa/shared';
import { argon2id, hash, needsRehash, verify } from 'argon2';

/**
 * Contraseñas con Argon2id. Parámetros mínimos recomendados por OWASP: 19 MiB de
 * memoria, 2 iteraciones y 1 hilo. Si se suben, `necesitaRehash` avisa al iniciar
 * sesión para volver a hashear con los nuevos. El largo máximo (de packages/shared)
 * evita que contraseñas enormes se usen para cargar el servidor.
 */
const PARAMETROS = { type: argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export { LARGO_MAXIMO_PASSWORD, LARGO_MINIMO_PASSWORD };

export function hashearPassword(password: string): Promise<string> {
  if (password.length < LARGO_MINIMO_PASSWORD || password.length > LARGO_MAXIMO_PASSWORD) {
    return Promise.reject(
      new RangeError(
        `La contraseña debe tener entre ${LARGO_MINIMO_PASSWORD} y ${LARGO_MAXIMO_PASSWORD} caracteres.`,
      ),
    );
  }
  return hash(password, PARAMETROS);
}

/** Nunca lanza error: un hash inválido o una contraseña demasiado larga simplemente no coinciden. */
export async function verificarPassword(hashGuardado: string, password: string): Promise<boolean> {
  if (password.length > LARGO_MAXIMO_PASSWORD) return false;
  try {
    return await verify(hashGuardado, password);
  } catch {
    return false;
  }
}

export function necesitaRehash(hashGuardado: string): boolean {
  return needsRehash(hashGuardado, PARAMETROS);
}

/** Sin caracteres que se confunden al leerlos o dictarlos (0/O, 1/l/I). */
const ALFABETO_TEMPORAL = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Contraseña temporal para un usuario nuevo: se muestra una sola vez a quien lo crea y
 * el usuario debe cambiarla en su primer inicio de sesión. 14 caracteres (~80 bits).
 */
export function generarPasswordTemporal(): string {
  let resultado = '';
  for (let i = 0; i < 14; i++) {
    resultado += ALFABETO_TEMPORAL.charAt(randomInt(ALFABETO_TEMPORAL.length));
  }
  return resultado;
}
