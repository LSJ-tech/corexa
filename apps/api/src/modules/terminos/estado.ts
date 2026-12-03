import { CLAVE_DATOS_PROVEEDOR, VERSION_TERMINOS, type Rol } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';

export interface EstadoTerminos {
  /** Datos de quien presta el servicio; null si el superadmin aún no los completó. */
  proveedor: string | null;
  /** Cuándo aceptó este gimnasio la versión vigente, o null si falta. */
  aceptadoEn: Date | null;
}

/** Lee, con el contexto del gimnasio, los datos del proveedor y si ya aceptó la versión vigente. */
export async function estadoDeTerminos(tx: ClienteTx, gimnasioId: string): Promise<EstadoTerminos> {
  const [ajuste, aceptacion] = await Promise.all([
    tx.ajustePlataforma.findUnique({ where: { clave: CLAVE_DATOS_PROVEEDOR } }),
    tx.aceptacionTerminos.findUnique({
      where: { gimnasioId_version: { gimnasioId, version: VERSION_TERMINOS } },
      select: { aceptadoEn: true },
    }),
  ]);
  return { proveedor: ajuste?.valor ?? null, aceptadoEn: aceptacion?.aceptadoEn ?? null };
}

/**
 * ¿Debe este usuario aceptar los términos antes de usar el panel? Solo el administrador del
 * gimnasio (no el staff ni el soporte del superadmin), cuando ya hay datos del proveedor y el
 * gimnasio aún no aceptó la versión vigente. Sin datos del proveedor no hay texto que aceptar, y
 * así nadie queda bloqueado por algo que todavía no está completo.
 */
export async function terminosPendientes(
  tx: ClienteTx,
  usuario: { rol: Rol; gimnasioId: string | null; soporte: boolean },
): Promise<boolean> {
  if (usuario.rol !== 'admin' || usuario.soporte || usuario.gimnasioId === null) return false;
  const estado = await estadoDeTerminos(tx, usuario.gimnasioId);
  return estado.proveedor !== null && estado.aceptadoEn === null;
}
