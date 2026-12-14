import { DIA_COBRO_POR_DEFECTO } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { noEncontrado } from '../../lib/errores.js';
import { INCLUIR_SUSCRIPCION } from './mapeo.js';

/** Clave del ajuste con el día de cobro de la plataforma. */
export const CLAVE_DIA_COBRO = 'dia_cobro';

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

/**
 * El día de cobro de la plataforma (ajuste editable por el superadmin). Si falta o no es un día
 * válido de 1 a 28, vale el de por defecto.
 */
export function diaCobroDeAjuste(valor: string | null | undefined): number {
  const dia = Number(valor);
  return Number.isInteger(dia) && dia >= 1 && dia <= 28 ? dia : DIA_COBRO_POR_DEFECTO;
}

export async function diaCobroDeLaPlataforma(tx: ClienteTx): Promise<number> {
  const ajuste = await tx.ajustePlataforma.findUnique({ where: { clave: CLAVE_DIA_COBRO } });
  return diaCobroDeAjuste(ajuste?.valor);
}
