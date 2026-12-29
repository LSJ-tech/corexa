import { dateAFecha, hoyEnChile, TIPOS_REFUERZO, type UltimoRecordatorio } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';

/** El último aviso de un socio, como lo muestran su ficha y Morosos. */

export interface FilaAviso {
  tipo: UltimoRecordatorio['tipo'];
  estado: UltimoRecordatorio['estado'];
  canal: UltimoRecordatorio['canal'];
  motivoOmision: string | null;
  fechaObjetivo: Date;
  enviadoEn: Date | null;
  entregadoEn: Date | null;
  falloEntrega: string | null;
}

/**
 * Lo que Meta avisó. Una fila que quedó como correo conserva la falla (para contarla), pero no
 * dice que no llegó.
 */
function entregaDe(fila: FilaAviso): UltimoRecordatorio['entrega'] {
  if (fila.entregadoEn !== null) return 'entregado';
  return fila.falloEntrega !== null && fila.canal === 'whatsapp' ? 'no_llego' : null;
}

export function aUltimoRecordatorio(fila: FilaAviso): UltimoRecordatorio {
  const { tipo, estado, canal } = fila;
  const fecha = fila.enviadoEn ? hoyEnChile(fila.enviadoEn) : dateAFecha(fila.fechaObjetivo);
  const motivoOmision = estado === 'omitido' ? fila.motivoOmision : null;
  return { fecha, canal, estado, tipo, motivoOmision, entrega: entregaDe(fila) };
}

/** El aviso más reciente del socio, de cualquiera de sus membresías. RLS limita al gimnasio. */
export async function ultimoRecordatorioDeSocio(
  tx: ClienteTx,
  socioId: string,
): Promise<UltimoRecordatorio | null> {
  const fila = await tx.recordatorio.findFirst({
    where: {
      membresia: { socioId },
      // Un refuerzo que no salió no le dice nada a recepción.
      NOT: { estado: 'omitido', tipo: { in: [...TIPOS_REFUERZO] } },
    },
    orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
  });
  return fila === null ? null : aUltimoRecordatorio(fila);
}
