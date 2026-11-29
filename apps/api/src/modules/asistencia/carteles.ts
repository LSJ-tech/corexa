import { randomBytes } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  esquemaCartel,
  esquemaCartelActual,
  type Cartel,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';

function aCartel(fila: { id: string; codigo: string; creadoEn: Date }): Cartel {
  return { id: fila.id, codigo: fila.codigo, creadoEn: fila.creadoEn.toISOString() };
}

const cartelActivo = (tx: ClienteTx) =>
  tx.cartelAsistencia.findFirst({ where: { desactivadoEn: null } });

/** Desactiva el cartel activo, si hay, y devuelve su id. */
async function desactivarActivo(tx: ClienteTx, usuarioId: string): Promise<string | null> {
  const actual = await cartelActivo(tx);
  if (actual === null) return null;
  await tx.cartelAsistencia.update({
    where: { id: actual.id },
    data: { desactivadoEn: new Date(), desactivadoPorId: usuarioId },
  });
  return actual.id;
}

/** Administración del cartel de ingreso (solo admin). */
export function rutasCarteles(prisma: ClienteBD) {
  /** Una transacción con el gimnasio bloqueado: dos cambios a la vez no se cruzan. */
  function enSuGimnasio<T>(
    request: FastifyRequest,
    tarea: (tx: ClienteTx, quien: { gimnasioId: string; usuarioId: string }) => Promise<T>,
  ): Promise<T> {
    const identidad = identidadDe(request);
    const { usuarioId, gimnasioId } = identidad;
    if (gimnasioId === null) throw prohibido();
    return enContexto(prisma, contextoDe(identidad), async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${gimnasioId}, 1))`;
      return tarea(tx, { gimnasioId, usuarioId });
    });
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('asistencia.dispositivos');

    app.get(
      '/',
      { preHandler: permiso, schema: { response: { 200: esquemaCartelActual } } },
      (request) =>
        enSuGimnasio(request, async (tx) => {
          const actual = await cartelActivo(tx);
          return { cartel: actual === null ? null : aCartel(actual) };
        }),
    );

    // Crea un cartel; si ya había uno, lo reemplaza y su QR deja de servir.
    app.post(
      '/',
      {
        preHandler: permiso,
        schema: { response: { 201: z.object({ cartel: esquemaCartel }) } },
      },
      async (request, reply) => {
        const cartel = await enSuGimnasio(request, async (tx, { gimnasioId, usuarioId }) => {
          const reemplazado = await desactivarActivo(tx, usuarioId);
          const creado = await tx.cartelAsistencia.create({
            data: {
              gimnasioId,
              creadoPorId: usuarioId,
              codigo: randomBytes(16).toString('base64url'),
            },
          });
          await registrarAuditoria(tx, {
            gimnasioId,
            usuarioId,
            accion: ACCIONES_AUDITORIA.ASISTENCIA_ACTIVAR_CARTEL,
            entidad: 'cartel',
            entidadId: creado.id,
            datos: { reemplaza: reemplazado },
          });
          return aCartel(creado);
        });
        return reply.status(201).send({ cartel });
      },
    );

    app.post(
      '/desactivar',
      { preHandler: permiso, schema: { response: { 200: esquemaCartelActual } } },
      (request) =>
        enSuGimnasio(request, async (tx, { gimnasioId, usuarioId }) => {
          const desactivado = await desactivarActivo(tx, usuarioId);
          if (desactivado !== null) {
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId,
              accion: ACCIONES_AUDITORIA.ASISTENCIA_DESACTIVAR_CARTEL,
              entidad: 'cartel',
              entidadId: desactivado,
              datos: {},
            });
          }
          return { cartel: null };
        }),
    );

    listo();
  };
}
