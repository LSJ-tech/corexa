import type { ClienteTx } from '../../lib/db/index.js';
import { noEncontrado } from '../../lib/errores.js';
import { INCLUIR_SUSCRIPCION } from './mapeo.js';

export const gimnasioNoEncontrado = () => noEncontrado('No encontramos ese gimnasio.');
export const sinSuscripcion = () => noEncontrado('Este gimnasio todavía no tiene una suscripción.');

export function leerSuscripcion(tx: ClienteTx, gimnasioId: string) {
  return tx.suscripcion.findUnique({ where: { gimnasioId }, include: INCLUIR_SUSCRIPCION });
}

/** Bloquea la suscripción: dos pagos o cambios a la vez no pueden pisarse. */
export async function bloquear(tx: ClienteTx, gimnasioId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM suscripciones WHERE gimnasio_id = ${gimnasioId}::uuid FOR UPDATE`;
}

export async function exigirSuscripcion(tx: ClienteTx, gimnasioId: string) {
  await bloquear(tx, gimnasioId);
  const suscripcion = await leerSuscripcion(tx, gimnasioId);
  if (suscripcion === null) throw sinSuscripcion();
  return suscripcion;
}
