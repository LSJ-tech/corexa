import type { AccionAuditoria } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';

export interface EventoAuditoria {
  /** Nulo solo para acciones globales (sin gimnasio). */
  gimnasioId: string | null;
  usuarioId: string | null;
  accion: AccionAuditoria;
  entidad: string;
  entidadId?: string | null;
  /** Datos del cambio. Nunca contraseñas, tokens ni secretos. */
  datos?: Record<string, string | number | boolean | null>;
}

/**
 * Registra un evento de auditoría dentro de la transacción en curso (con su contexto
 * de gimnasio). Se inserta sin RETURNING: un registro global no pasaría la política
 * de lectura, y la auditoría no se vuelve a leer al crearla.
 */
export async function registrarAuditoria(tx: ClienteTx, evento: EventoAuditoria): Promise<void> {
  await tx.auditoria.createMany({
    data: [
      {
        gimnasioId: evento.gimnasioId,
        usuarioId: evento.usuarioId,
        accion: evento.accion,
        entidad: evento.entidad,
        entidadId: evento.entidadId ?? null,
        datos: evento.datos ?? {},
      },
    ],
  });
}
