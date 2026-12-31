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
