import { randomBytes } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  esquemaCodigoDatos,
  esquemaCodigoDatosActual,
  type CodigoDatos,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';

/** Lanza 403 si el gimnasio no tiene la función encendida. */
export async function exigirActualizarDatos(tx: ClienteTx, gimnasioId: string): Promise<void> {
  const gimnasio = await tx.gimnasio.findUnique({
    where: { id: gimnasioId },
    select: { actualizarDatos: true },
  });
  if (gimnasio?.actualizarDatos !== true) {
    throw prohibido('La actualización de datos no está activada en tu gimnasio.');
  }
}

/**
 * Turna, hasta que termine la transacción, a quienes escriben el código o los envíos de un
 * gimnasio. La semilla 2 es solo de esto (la 0 es la de los socios y la 1, la del cartel).
 */
export async function bloquearDatosSocio(tx: ClienteTx, gimnasioId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${gimnasioId}, 2))`;
}

function aCodigo(fila: { id: string; codigo: string; creadoEn: Date }): CodigoDatos {
  return { id: fila.id, codigo: fila.codigo, creadoEn: fila.creadoEn.toISOString() };
}

const codigoActivo = (tx: ClienteTx) =>
  tx.codigoDatos.findFirst({ where: { desactivadoEn: null } });

/** Desactiva el código activo, si hay, y devuelve su id. */
async function desactivarActivo(tx: ClienteTx, usuarioId: string): Promise<string | null> {
  const actual = await codigoActivo(tx);
  if (actual === null) return null;
  await tx.codigoDatos.update({
    where: { id: actual.id },
    data: { desactivadoEn: new Date(), desactivadoPorId: usuarioId },
  });
  return actual.id;
}

/** El código del QR de "Actualiza tus datos" (admin y staff). */
export function rutasCodigoDatos(prisma: ClienteBD) {
  /** Una transacción con el gimnasio bloqueado y la función encendida. */
  function enSuGimnasio<T>(
    request: FastifyRequest,
    tarea: (tx: ClienteTx, quien: { gimnasioId: string; usuarioId: string }) => Promise<T>,
  ): Promise<T> {
    const identidad = identidadDe(request);
    const { usuarioId, gimnasioId } = identidad;
    if (gimnasioId === null) throw prohibido();
    return enContexto(prisma, contextoDe(identidad), async (tx) => {
      await exigirActualizarDatos(tx, gimnasioId);
      await bloquearDatosSocio(tx, gimnasioId);
      return tarea(tx, { gimnasioId, usuarioId });
    });
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('datos_socio.codigo');

    app.get(
      '/',
      { preHandler: permiso, schema: { response: { 200: esquemaCodigoDatosActual } } },
      (request) =>
        enSuGimnasio(request, async (tx) => {
          const actual = await codigoActivo(tx);
          return { codigo: actual === null ? null : aCodigo(actual) };
        }),
    );

    // Crea un código; si ya había uno, lo reemplaza y su QR deja de servir.
    app.post(
      '/',
      {
        preHandler: permiso,
        schema: { response: { 201: z.object({ codigo: esquemaCodigoDatos }) } },
      },
      async (request, reply) => {
        const codigo = await enSuGimnasio(request, async (tx, { gimnasioId, usuarioId }) => {
          const reemplazado = await desactivarActivo(tx, usuarioId);
          const creado = await tx.codigoDatos.create({
            data: {
              gimnasioId,
              creadoPorId: usuarioId,
              codigo: randomBytes(16).toString('base64url'),
            },
          });
          await registrarAuditoria(tx, {
            gimnasioId,
            usuarioId,
            accion: ACCIONES_AUDITORIA.DATOS_SOCIO_CREAR_CODIGO,
            entidad: 'codigo_datos',
            entidadId: creado.id,
            datos: { reemplaza: reemplazado },
          });
          return aCodigo(creado);
        });
        return reply.status(201).send({ codigo });
      },
    );

    app.post(
      '/desactivar',
      { preHandler: permiso, schema: { response: { 200: esquemaCodigoDatosActual } } },
      (request) =>
        enSuGimnasio(request, async (tx, { gimnasioId, usuarioId }) => {
          const desactivado = await desactivarActivo(tx, usuarioId);
          if (desactivado !== null) {
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId,
              accion: ACCIONES_AUDITORIA.DATOS_SOCIO_DESACTIVAR_CODIGO,
              entidad: 'codigo_datos',
              entidadId: desactivado,
              datos: {},
            });
          }
          return { codigo: null };
        }),
    );

    listo();
  };
}
