/**
 * Reconoce errores de la base sin depender del código generado de Prisma.
 * P2002: violación de una restricción única (por ejemplo, RUT repetido en el gimnasio).
 */
export function esViolacionDeUnicidad(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}
