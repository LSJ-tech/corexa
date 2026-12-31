import { dateAFecha, esMenorDeEdad, hoyEnChile, MENSAJE_FALTA_AUTORIZACION } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';
import { bloquearDatosSocio } from './codigos.js';

/**
 * Lo usan la revisión y el alta de socios. Aparte de `revision.ts`, que importa de
 * `socios/rutas.ts`: así no se importan en círculo.
 */

export const MENSAJE_REVISADO = 'Este envío ya fue revisado.';
export const MENSAJE_CAMBIO = 'Este envío cambió. Revísalo de nuevo.';

/**
 * Lo que anota la bitácora sobre quién autorizó los datos de un menor de edad: la autorización del
 * adulto o, en los envíos anteriores a que se le pidiera, la casilla que marcó al enviar (era
 * menor ese día; los envíos sin fecha son de cuando todos declaraban tener 14 años o más, o ser el
 * representante).
 */
export function declaracionDeEdad(
  envio: { fechaNacimiento: Date | null; enviadoEn: Date },
  autorizacionId: string | undefined,
): { autorizacionId?: string; declaroEdad?: true } {
  if (autorizacionId !== undefined) return { autorizacionId };
  const { fechaNacimiento, enviadoEn } = envio;
  const seLePidio =
    fechaNacimiento === null || esMenorDeEdad(dateAFecha(fechaNacimiento), hoyEnChile(enviadoEn));
  return seLePidio ? { declaroEdad: true } : {};
}

/** Quien cumplió 18 mientras esperaban la respuesta deja de necesitar la autorización. */
export function yaEsMayor(envio: { fechaNacimiento: Date | null }, ahora: Date): boolean {
  const { fechaNacimiento } = envio;
  return fechaNacimiento !== null && !esMenorDeEdad(dateAFecha(fechaNacimiento), hoyEnChile(ahora));
}

/**
 * No deja usar los datos de un menor sin la autorización de su adulto. Devuelve la que hay que
 * pasar al socio, o `null` si el envío no la necesita: de un mayor, o de antes de que se pidiera.
 * Se llama con el gimnasio bloqueado, así que la respuesta no puede cambiar mientras tanto.
 */
export async function exigirAutorizacion(
  tx: ClienteTx,
  envio: { id: string; fechaNacimiento: Date | null },
  ahora: Date,
): Promise<{ id: string; respondidaEn: Date } | null> {
  const peticion = await tx.autorizacion.findUnique({
    where: { envioId: envio.id },
    select: { id: true, estado: true, respondidaEn: true },
  });
  if (peticion === null) return null;
  const { id, estado, respondidaEn } = peticion;
  // Aceptada siempre trae su fecha (CHECK).
  if (estado === 'aceptada' && respondidaEn !== null) return { id, respondidaEn };
  if (estado === 'pendiente' && yaEsMayor(envio, ahora)) return null;
  throw conflicto(MENSAJE_FALTA_AUTORIZACION);
}

/** La constancia pasa del envío al socio. Desde aquí la aplicación ya no la puede cambiar. */
export async function pasarAlSocio(
  tx: ClienteTx,
  autorizacionId: string,
  socioId: string,
): Promise<void> {
  // updateMany: no relee la fila, que ya no admite cambios.
  await tx.autorizacion.updateMany({
    where: { id: autorizacionId },
    data: { envioId: null, socioId },
  });
}

/**
 * Toma el envío para revisarlo: primero el turno del gimnasio (así no se cruza con un reenvío ni
 * con otra revisión) y después la fila. Falla si ya no está o si cambió desde que se mostró.
 */
export async function tomarEnvio(tx: ClienteTx, gimnasioId: string, id: string, veces: number) {
  await bloquearDatosSocio(tx, gimnasioId);
  await tx.$queryRaw`SELECT id FROM envios_datos WHERE id = ${id}::uuid FOR UPDATE`;
  const envio = await tx.envioDatos.findUnique({ where: { id } });
  if (envio === null) throw noEncontrado(MENSAJE_REVISADO);
  if (envio.veces !== veces) throw conflicto(MENSAJE_CAMBIO);
  return envio;
}
