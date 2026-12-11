import type { ClienteTx } from '../../lib/db/index.js';

/**
 * Un aviso que se omitió por falta de canal autorizado no sale solo cuando el socio acepta
 * uno después: ese aviso cuenta para la espera de 7 días entre avisos de morosidad. Al
 * aceptar un canal se deja pendiente el último aviso omitido del ciclo vigente, y el cron lo
 * envía en su próxima corrida (revalida antes de enviar: si ya no corresponde, lo descarta).
 *
 * Solo se repone uno por membresía: reponer varios mandaría dos avisos de morosidad el mismo
 * día. Los avisos de pago recibido no se reponen (vencen a las 72 horas) ni los omitidos por
 * otro motivo.
 */

const TIPOS_REPONIBLES = ['preventivo', 'vencido', 'moroso'] as const;
const MOTIVO_REPONIBLE = 'sin canal autorizado';

/** Devuelve cuántos avisos quedaron pendientes (0 o 1). */
export async function reponerAvisoOmitido(
  tx: ClienteTx,
  socioId: string,
  ahora: Date,
): Promise<number> {
  const membresia = await tx.membresia.findFirst({
    where: { socioId, estado: 'activa' },
    select: { id: true, vencimiento: true },
  });
  if (membresia === null) return 0;

  const omitido = await tx.recordatorio.findFirst({
    where: {
      membresiaId: membresia.id,
      estado: 'omitido',
      motivoOmision: MOTIVO_REPONIBLE,
      tipo: { in: [...TIPOS_REPONIBLES] },
      cicloVencimiento: membresia.vencimiento,
    },
    orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  if (omitido === null) return 0;

  // Solo si sigue omitido: si el cron lo tomó mientras tanto, no se toca.
  const { count } = await tx.recordatorio.updateMany({
    where: { id: omitido.id, estado: 'omitido' },
    data: { estado: 'pendiente', motivoOmision: null, actualizadoEn: ahora },
  });
  return count;
}
