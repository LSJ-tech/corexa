/**
 * Reconoce errores de la base sin depender del código generado de Prisma.
 * P2002: violación de una restricción única (por ejemplo, RUT repetido en el gimnasio).
 */
export function esViolacionDeUnicidad(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

function propiedad(objeto: unknown, nombre: string): unknown {
  if (typeof objeto !== 'object' || objeto === null) return undefined;
  return (objeto as Record<string, unknown>)[nombre];
}

/**
 * PostgreSQL deshizo la operación porque chocó con otra (deadlock, 40P01, o serialización, 40001).
 * El adaptador lo llama `TransactionWriteConflict` y Prisma lo entrega de tres formas: P2034 en
 * las operaciones de un modelo, P2010 con el error del adaptador en `meta` en `$queryRaw`, y el
 * error del adaptador tal cual si ocurre al confirmar.
 */
export function esBloqueoMutuo(error: unknown): boolean {
  if (propiedad(error, 'code') === 'P2034') return true;
  const delAdaptador = propiedad(propiedad(error, 'meta'), 'driverAdapterError') ?? error;
  return propiedad(propiedad(delAdaptador, 'cause'), 'kind') === 'TransactionWriteConflict';
}
