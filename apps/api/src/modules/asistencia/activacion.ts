import { randomInt } from 'node:crypto';
import { ACCIONES_AUDITORIA, ALFABETO_ACTIVACION, LARGO_ACTIVACION } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { registrarAuditoria } from '../auditoria/registrar.js';

/** Con azar criptográfico: es lo único que pide la tablet para activarse. */
export function generarCodigoActivacion(): string {
  return Array.from({ length: LARGO_ACTIVACION }, () =>
    ALFABETO_ACTIVACION.charAt(randomInt(ALFABETO_ACTIVACION.length)),
  ).join('');
}

/** La tablet nueva y su auditoría, se active desde el mismo equipo o con un código. */
export async function crearDispositivo(
  tx: ClienteTx,
  datos: {
    gimnasioId: string;
    usuarioId: string;
    nombre: string;
    tokenHash: string;
    conCodigo: boolean;
  },
) {
  const { gimnasioId, usuarioId, nombre, tokenHash, conCodigo } = datos;
  const creado = await tx.dispositivoAsistencia.create({
    data: { gimnasioId, nombre, tokenHash, creadoPorId: usuarioId },
  });
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId,
    accion: ACCIONES_AUDITORIA.ASISTENCIA_ACTIVAR_TABLET,
    entidad: 'dispositivo',
    entidadId: creado.id,
    datos: { nombre: creado.nombre, conCodigo },
  });
  return creado;
}
