import {
  avisoQueCorresponde,
  dateAFecha,
  fechaADate,
  hoyEnChile,
  type AvisoPendiente,
  type FechaISO,
} from '@corexa/shared';
import { enContexto, type ClienteBD, type ContextoBD } from '../../lib/db/index.js';

/**
 * Reserva de los avisos de cobranza (CLAUDE.md §12). Cada aviso es una fila con una clave
 * de idempotencia única: insertarla es reservarlo, y si la clave ya existe no se crea otro,
 * cualquiera sea el estado de la anterior. Por eso un aviso omitido o que falló
 * definitivamente no se vuelve a crear; en moroso, además, detiene los siguientes del
 * mismo ciclo (solo los enviados con éxito avanzan el número).
 */

/** La tarea no tiene usuario: este identificador solo cumple el formato del contexto. */
const USUARIO_SISTEMA = '00000000-0000-0000-0000-000000000000';

export function contextoDeSistema(gimnasioId: string): ContextoBD {
  return { usuarioId: USUARIO_SISTEMA, gimnasioId };
}

export function claveCobranza(
  membresiaId: string,
  aviso: AvisoPendiente,
  cicloVencimiento: FechaISO,
): string {
  return `${membresiaId}:${aviso.tipo}:${cicloVencimiento}:${aviso.numero}`;
}

const PREFIJO_PAGO = 'pago:';

/** Un solo aviso `pago_recibido` por pago. De la clave sale también qué pago informar. */
export function clavePagoRecibido(pagoId: string): string {
  return `${PREFIJO_PAGO}${pagoId}`;
}

export function pagoDeLaClave(clave: string): string | null {
  return clave.startsWith(PREFIJO_PAGO) ? clave.slice(PREFIJO_PAGO.length) : null;
}

/**
 * Crea como `pendiente` los avisos que tocan hoy en un gimnasio. Devuelve cuántos son
 * nuevos.
 */
export async function generarAvisos(
  prisma: ClienteBD,
  gimnasioId: string,
  ahora: Date,
): Promise<number> {
  const hoy = hoyEnChile(ahora);
  return enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    const { diasAviso, diasGracia } = await tx.gimnasio.findUniqueOrThrow({
      where: { id: gimnasioId },
      select: { diasAviso: true, diasGracia: true },
    });
    const membresias = await tx.membresia.findMany({
      where: { estado: 'activa', socio: { activo: true } },
      select: {
        id: true,
        vencimiento: true,
        recordatorios: {
          select: { tipo: true, estado: true, cicloVencimiento: true, enviadoEn: true },
        },
      },
    });

    const nuevos = membresias.flatMap((membresia) => {
      const vencimiento = dateAFecha(membresia.vencimiento);
      const enviados = membresia.recordatorios
        .filter((r) => dateAFecha(r.cicloVencimiento) === vencimiento)
        // Moroso cuenta solo los enviados con éxito; los demás, cualquiera que exista.
        .filter((r) => r.tipo !== 'moroso' || r.estado === 'enviado')
        .map((r) => ({ tipo: r.tipo, fecha: r.enviadoEn ? hoyEnChile(r.enviadoEn) : hoy }));
      const aviso = avisoQueCorresponde({ vencimiento, hoy, diasAviso, diasGracia, enviados });
      if (aviso === null) return [];
      return [
        {
          gimnasioId,
          membresiaId: membresia.id,
          tipo: aviso.tipo,
          numero: aviso.numero,
          fechaObjetivo: fechaADate(hoy),
          cicloVencimiento: membresia.vencimiento,
          claveIdempotencia: claveCobranza(membresia.id, aviso, vencimiento),
          creadoEn: ahora,
          actualizadoEn: ahora,
        },
      ];
    });

    if (nuevos.length === 0) return 0;
    // ON CONFLICT DO NOTHING: lo ya reservado (por otra ejecución o antes) no se repite.
    const { count } = await tx.recordatorio.createMany({ data: nuevos, skipDuplicates: true });
    return count;
  });
}
