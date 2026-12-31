import { ACCIONES_AUDITORIA } from '@corexa/shared';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { buscarSocioPorCodigoAvisos } from '../../lib/db/sin-contexto.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { contextoDeSistema } from '../recordatorios/generar.js';

/** Dejar de recibir correos (diseño 2026-12-28, §2). Con un código sin dueño no hace nada. */
export async function darDeBajaCorreo(
  prisma: ClienteBD,
  codigo: string,
  ahora: Date,
): Promise<void> {
  const encontrado = await buscarSocioPorCodigoAvisos(prisma, codigo);
  if (encontrado === null) return;
  const { gimnasioId, socioId } = encontrado;
  await enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    const { count } = await tx.socio.updateMany({
      where: { id: socioId, codigoAvisos: codigo, correoBajaEn: null },
      data: { aceptaCorreo: false, aceptaCorreoEn: null, correoBajaEn: ahora },
    });
    // Solo la primera vez: repetirla no cambia la fecha ni vuelve a auditar.
    if (count === 0) return;
    await registrarAuditoria(tx, {
      gimnasioId,
      usuarioId: null,
      accion: ACCIONES_AUDITORIA.SOCIO_BAJA_CORREO,
      entidad: 'socio',
      entidadId: socioId,
    });
  });
}
