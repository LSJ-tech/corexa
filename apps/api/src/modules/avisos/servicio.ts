import type { SuscripcionPush } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';

/**
 * Aparatos que reciben los avisos al celular (diseño 2026-12-05, etapa 2). La aplicación no puede
 * borrar filas: dar de baja un aparato es dejarlo en `activa = false`, y registrarlo otra vez lo
 * reactiva. El gimnasio lo acota el contexto (RLS); aquí solo se filtra por usuario.
 */

interface RegistroDeAparato {
  gimnasioId: string;
  usuarioId: string;
  datos: SuscripcionPush;
  ahora: Date;
}

/**
 * Inserta el aparato o, si ya existe en el gimnasio, lo reasigna a quien lo activa (en un aparato
 * compartido, el aviso va a la última persona que lo activó) y lo deja activo.
 */
export async function registrarSuscripcion(tx: ClienteTx, registro: RegistroDeAparato) {
  const { gimnasioId, usuarioId, datos, ahora } = registro;
  const cambiables = {
    usuarioId,
    p256dh: datos.claves.p256dh,
    auth: datos.claves.auth,
    aparato: datos.aparato ?? null,
    activa: true,
    actualizadaEn: ahora,
  };
  await tx.suscripcionPush.upsert({
    where: { gimnasioId_endpoint: { gimnasioId, endpoint: datos.endpoint } },
    create: { gimnasioId, endpoint: datos.endpoint, ...cambiables },
    update: cambiables,
    select: { id: true },
  });
}

/**
 * Da de baja un aparato, pero solo si es de quien lo pide: si el `endpoint` es de otra persona
 * (o no existe) no hace nada, para no revelar que existe.
 */
export async function darDeBajaSuscripcion(
  tx: ClienteTx,
  datos: { usuarioId: string; endpoint: string; ahora: Date },
): Promise<void> {
  await tx.suscripcionPush.updateMany({
    where: { usuarioId: datos.usuarioId, endpoint: datos.endpoint, activa: true },
    data: { activa: false, actualizadaEn: datos.ahora },
  });
}

/** Al desactivar a un usuario, sus aparatos dejan de recibir avisos. */
export async function desactivarAvisosDeUsuario(
  tx: ClienteTx,
  usuarioId: string,
  ahora: Date,
): Promise<void> {
  await tx.suscripcionPush.updateMany({
    where: { usuarioId, activa: true },
    data: { activa: false, actualizadaEn: ahora },
  });
}
