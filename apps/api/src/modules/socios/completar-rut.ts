import { ACCIONES_AUDITORIA } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';

/**
 * Pone el RUT real a un socio importado sin él. Solo sirve mientras está pendiente: con esta ruta
 * no se cambia el RUT de nadie. La auditoría guarda quién lo completó, no el RUT.
 */
export async function completarRut(
  tx: ClienteTx,
  p: { socioId: string; rut: string; gimnasioId: string; usuarioId: string },
): Promise<void> {
  // El bloqueo turna dos pedidos simultáneos: el segundo ya lo ve completo.
  const [socio] = await tx.$queryRaw<{ pendiente: boolean }[]>`
    SELECT rut_pendiente AS "pendiente" FROM socios
    WHERE id = ${p.socioId}::uuid AND eliminado_en IS NULL
    FOR UPDATE`;
  if (socio === undefined) throw noEncontrado('No encontramos ese socio.');
  if (!socio.pendiente) throw conflicto('Este socio ya tiene su RUT.');

  await tx.socio.update({ where: { id: p.socioId }, data: { rut: p.rut, rutPendiente: false } });
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.SOCIO_RUT_COMPLETAR,
    entidad: 'socio',
    entidadId: p.socioId,
    datos: { socioId: p.socioId },
  });
}
