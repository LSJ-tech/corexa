import { randomBytes } from 'node:crypto';
import { ACCIONES_AUDITORIA } from '@corexa/shared';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, noEncontrado, prohibido } from '../../lib/errores.js';
import { hashearPassword } from '../../lib/password.js';
import type { Identidad } from '../../plugins/autenticacion.js';
import { registrarAuditoria } from '../auditoria/registrar.js';

/** La sesión de soporte no se alarga más allá de este plazo, aunque se esté usando. */
export const HORAS_DE_SOPORTE = 8;
export const NOMBRE_SOPORTE = 'Soporte COREXA';

/**
 * El usuario de soporte de este superadmin en el gimnasio, creándolo la primera vez
 * (diseño 2026-11-28). Su contraseña es aleatoria y no se guarda en ninguna parte: solo
 * se llega a él desde la sesión del superadmin. Queda auditado cada ingreso.
 */
export async function prepararSoporte(
  prisma: ClienteBD,
  superadmin: Identidad,
  gimnasioId: string,
): Promise<string> {
  if (superadmin.rol !== 'superadmin') throw prohibido();
  const passwordHash = await hashearPassword(randomBytes(32).toString('base64url'));
  const contexto = { usuarioId: superadmin.usuarioId, gimnasioId, superadmin: true };
  return enContexto(prisma, contexto, async (tx) => {
    const gimnasio = await tx.gimnasio.findUnique({ where: { id: gimnasioId } });
    if (gimnasio === null) throw noEncontrado('No encontramos ese gimnasio.');
    if (!gimnasio.activo) {
      throw conflicto('Este gimnasio está desactivado. Actívalo antes de entrar.');
    }
    const actual = await tx.usuario.findFirst({
      where: { gimnasioId, soporteDeId: superadmin.usuarioId },
      select: { id: true },
    });
    const { id } =
      actual ??
      (await tx.usuario.create({
        data: {
          gimnasioId,
          soporteDeId: superadmin.usuarioId,
          rol: 'admin',
          nombre: NOMBRE_SOPORTE,
          // Dominio reservado que no recibe correo.
          email: `soporte-${superadmin.usuarioId}-${gimnasioId}@soporte.invalid`,
          passwordHash,
          debeCambiarPassword: false,
        },
        select: { id: true },
      }));
    await registrarAuditoria(tx, {
      gimnasioId,
      usuarioId: superadmin.usuarioId,
      accion: ACCIONES_AUDITORIA.GIMNASIO_ENTRAR_SOPORTE,
      entidad: 'usuario',
      entidadId: id,
    });
    return id;
  });
}
