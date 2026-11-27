import { argon2id, hash, needsRehash, verify } from 'argon2';

/**
 * Contraseñas con Argon2id. Parámetros mínimos recomendados por OWASP: 19 MiB de
 * memoria, 2 iteraciones y 1 hilo. Si se suben, `necesitaRehash` avisa al iniciar
 * sesión para volver a hashear con los nuevos.
 */
const PARAMETROS = { type: argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const LARGO_MINIMO_PASSWORD = 10;
/** El máximo evita que contraseñas enormes se usen para cargar el servidor. */
export const LARGO_MAXIMO_PASSWORD = 128;

export async function hashearPassword(password: string): Promise<string> {
  if (password.length < LARGO_MINIMO_PASSWORD || password.length > LARGO_MAXIMO_PASSWORD) {
    throw new RangeError(
      `La contraseña debe tener entre ${LARGO_MINIMO_PASSWORD} y ${LARGO_MAXIMO_PASSWORD} caracteres.`,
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
