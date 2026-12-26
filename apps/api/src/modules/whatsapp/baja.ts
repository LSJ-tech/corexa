import { ACCIONES_AUDITORIA } from '@corexa/shared';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { cadaUnoEnSerie } from '../../lib/serie.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { contextoDeSistema } from '../recordatorios/generar.js';

/** Responder BAJA (diseño 2026-12-25, §6). */

/** Más largo que esto no es la palabra sola, aunque venga con signos. */
const LARGO_MAXIMO = 40;

/** El mensaje dice solo "baja": sin mirar espacios, tildes, mayúsculas ni signos. */
export function esPedidoDeBaja(texto: unknown): boolean {
  if (typeof texto !== 'string' || texto.length > LARGO_MAXIMO) return false;
  return (
    texto
      .normalize('NFD')
      .replaceAll(/[^\p{L}\p{N}]/gu, '')
      .toLowerCase() === 'baja'
  );
}

/** La hora del mensaje según Meta; sin ella o si viene del futuro, la de ahora. */
function cuandoFue(momento: number | null, ahora: Date): Date {
  return momento === null ? ahora : new Date(Math.min(momento * 1000, ahora.getTime()));
}

/**
 * Vale para todos los socios de ese gimnasio con ese celular (pueden compartirlo). La fecha
 * queda anotada aunque no tuvieran el permiso: con ella no se activa por algo marcado antes.
 */
export async function darDeBaja(
  prisma: ClienteBD,
  gimnasioId: string,
  p: { telefono: string; momento: number | null; ahora: Date },
): Promise<void> {
  const { telefono } = p;
  const baja = cuandoFue(p.momento, p.ahora);
  const socios = { gimnasioId, telefono };
  // Meta da segundos enteros: un permiso dado dentro de ese mismo segundo no es posterior.
  const finDelSegundo = new Date(baja.getTime() + 1000);
  await enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    // Una BAJA atrasada no quita un permiso dado después de ella.
    const conPermiso = await tx.socio.updateManyAndReturn({
      where: {
        ...socios,
        aceptaWhatsapp: true,
        aceptaWhatsappEn: { lt: finDelSegundo },
      },
      data: { aceptaWhatsapp: false, aceptaWhatsappEn: null, whatsappBajaEn: baja },
      select: { id: true },
    });
    const sinPermiso = await tx.socio.updateManyAndReturn({
      where: { ...socios, aceptaWhatsapp: false, whatsappBajaEn: null },
      data: { whatsappBajaEn: baja },
      select: { id: true },
    });
    await tx.socio.updateMany({
      where: { ...socios, aceptaWhatsapp: false, whatsappBajaEn: { lt: baja } },
      data: { whatsappBajaEn: baja },
    });
    // Solo la primera vez: un aviso repetido no vuelve a auditar.
    await cadaUnoEnSerie([...conPermiso, ...sinPermiso], (socio) =>
      registrarAuditoria(tx, {
        gimnasioId,
        usuarioId: null,
        accion: ACCIONES_AUDITORIA.SOCIO_BAJA_WHATSAPP,
        entidad: 'socio',
        entidadId: socio.id,
      }),
    );
  });
}
