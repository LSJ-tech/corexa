import type { FechaISO } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';

export const MENSAJE_MEMBRESIA_CAMBIO = 'El plan del socio cambió desde que se pidió.';
export const MENSAJE_OTRO_VENCIMIENTO =
  'El vencimiento cambió mientras mirabas esta página. Recárgala y revisa antes de guardar.';

/**
 * Quién cambia la membresía vigente de un socio: precio especial, congelar, reactivar y mover el
 * vencimiento. Los usan la ruta directa y la aprobación de una solicitud: es la misma regla en los dos caminos. Con
 * `membresiaEsperadaId` (una solicitud aprobada) se exige que la membresía siga siendo la que
 * se vio al pedir; con `solicitadoPorId` la auditoría guarda también a quien lo pidió.
 */
export interface Quien {
  socioId: string;
  gimnasioId: string;
  usuarioId: string;
  membresiaEsperadaId?: string;
  solicitadoPorId?: string;
}

export function conSolicitante(p: Quien): { solicitadoPorId?: string } {
  return p.solicitadoPorId === undefined ? {} : { solicitadoPorId: p.solicitadoPorId };
}

export function exigirLaMisma(membresiaId: string, esperada: string | undefined): void {
  if (esperada !== undefined && esperada !== membresiaId) {
    throw conflicto(MENSAJE_MEMBRESIA_CAMBIO);
  }
}

/** No se cambia nada si la pantalla mostraba otro vencimiento. */
export function exigirMismoVencimiento(actual: FechaISO, esperado: FechaISO): void {
  if (actual !== esperado) throw conflicto(MENSAJE_OTRO_VENCIMIENTO);
}

/** La membresía vigente del socio, bloqueada: un pago a la vez no puede cruzarse. */
export async function membresiaBloqueada(tx: ClienteTx, socioId: string) {
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { id: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  await tx.$queryRaw`
    SELECT 1 FROM membresias
    WHERE socio_id = ${socioId}::uuid AND estado <> 'terminada'
    FOR UPDATE`;
  const membresia = await tx.membresia.findFirst({
    where: { socioId, estado: { not: 'terminada' } },
  });
  if (membresia === null) throw conflicto('Este socio no tiene un plan vigente.');
  return membresia;
}
