import type { AccionAuditoria } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';

type ValorJson = string | number | boolean | null | ValorJson[] | { [clave: string]: ValorJson };

export interface EventoAuditoria {
  /** Nulo solo para acciones globales (sin gimnasio). */
  gimnasioId: string | null;
  usuarioId: string | null;
  accion: AccionAuditoria;
  entidad: string;
  entidadId?: string | null;
  /** Datos del cambio (antes y después). Nunca contraseñas, tokens ni secretos. */
  datos?: { [clave: string]: ValorJson };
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

function aJson(valor: unknown): ValorJson {
  if (valor instanceof Date) return valor.toISOString();
  if (valor === undefined) return null;
  if (typeof valor === 'string' || typeof valor === 'number' || typeof valor === 'boolean') {
    return valor;
  }
  return valor === null ? null : JSON.stringify(valor);
}

/** Campos que cambiaron, con su valor antes y después, para la auditoría. */
export function cambios<T extends Record<string, unknown>>(
  antes: T,
  despues: Partial<T>,
): { [clave: string]: ValorJson } {
  const resultado: { [clave: string]: ValorJson } = {};
  for (const [clave, nuevo] of Object.entries(despues)) {
    const anterior = antes[clave];
    if (nuevo === undefined) continue;
    const a = aJson(anterior);
    const b = aJson(nuevo);
    if (a !== b) resultado[clave] = { antes: a, despues: b };
  }
  return resultado;
}
