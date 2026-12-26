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

/** Vale para todos los socios de ese gimnasio con ese celular (pueden compartirlo). */
export async function darDeBaja(
  prisma: ClienteBD,
  gimnasioId: string,
  telefono: string,
): Promise<void> {
  await enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    // Solo los que lo tenían: un aviso repetido no vuelve a auditar.
    const socios = await tx.socio.updateManyAndReturn({
      where: { gimnasioId, telefono, aceptaWhatsapp: true },
      data: { aceptaWhatsapp: false, aceptaWhatsappEn: null },
      select: { id: true },
    });
    await cadaUnoEnSerie(socios, (socio) =>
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
