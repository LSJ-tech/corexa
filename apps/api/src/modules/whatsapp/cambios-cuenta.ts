import { ACCIONES_AUDITORIA } from '@corexa/shared';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import type { CambioDeMensaje } from './lectura.js';
import { administradoresDe, type Destinatarios } from './problema.js';

/** Lo que Meta cambia en la cuenta de un gimnasio o en sus mensajes. */

export async function cambiarMensaje(
  prisma: ClienteBD,
  gimnasioId: string,
  p: { nombre: string; cambio: CambioDeMensaje; ahora: Date },
): Promise<void> {
  await enContexto(prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.mensajeWhatsapp.updateMany({
      where: { gimnasioId, nombre: p.nombre },
      data: { ...p.cambio, actualizadoEn: p.ahora },
    }),
  );
}

/**
 * La conexión se cortó desde Meta: apaga, marca desconectada y borra la clave. La prueba deja de
 * valer, porque al volver a conectar puede ser otro número. Devuelve a quién avisar, y `null` si
 * ya estaba desconectada.
 */
export function cortarConexion(
  prisma: ClienteBD,
  gimnasioId: string,
  p: { wabaId: string; ahora: Date },
): Promise<Destinatarios | null> {
  const { wabaId, ahora } = p;
  return enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    const [cuenta] = await tx.cuentaWhatsapp.updateManyAndReturn({
      where: { gimnasioId, wabaId, conectadaEn: { not: null }, desconectadaEn: null },
      data: {
        encendida: false,
        desconectadaEn: ahora,
        tokenCifrado: null,
        pinCifrado: null,
        problema: null,
        problemaDesde: null,
        pruebaEnviadaEn: null,
        pruebaEntregadaEn: null,
        actualizadoEn: ahora,
      },
      select: { id: true },
    });
    if (cuenta === undefined) return null;
    await registrarAuditoria(tx, {
      gimnasioId,
      usuarioId: null,
      accion: ACCIONES_AUDITORIA.WHATSAPP_CORTE_META,
      entidad: 'cuenta_whatsapp',
      entidadId: cuenta.id,
    });
    return administradoresDe(tx, gimnasioId);
  });
}
