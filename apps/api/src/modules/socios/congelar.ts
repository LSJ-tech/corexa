import { esquemaCongelar, esquemaParamId, esquemaSocioDetalle, hoyEnChile } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe, type Identidad } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { congelarMembresia, reactivarMembresia } from './acciones-membresia.js';
import { detalleExistente } from './detalle.js';

function conContexto<T>(
  prisma: ClienteBD,
  identidad: Identidad,
  tarea: (tx: ClienteTx, quien: { gimnasioId: string; usuarioId: string }) => Promise<T>,
) {
  const { usuarioId, gimnasioId } = identidad;
  if (gimnasioId === null) throw prohibido();
  return enContexto(prisma, contextoDe(identidad), (tx) => tarea(tx, { gimnasioId, usuarioId }));
}

/** Congelar y reactivar (solo admin). Todo queda auditado con fechas y motivo. */
export function rutasCongelamiento(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('planes.gestionar');
    const response = { 200: z.object({ socio: esquemaSocioDetalle }) };

    app.post(
      '/:id/congelar',
      { preHandler: permiso, schema: { params: esquemaParamId, body: esquemaCongelar, response } },
      async (request) =>
        conContexto(prisma, identidadDe(request), async (tx, quien) => {
          const { id } = request.params;
          const { desde, motivo } = request.body;
          await congelarMembresia(tx, { ...quien, socioId: id, desde, motivo, hoy: hoyEnChile() });
          return { socio: await detalleExistente(tx, id) };
        }),
    );

    app.post(
      '/:id/reactivar',
      { preHandler: permiso, schema: { params: esquemaParamId, response } },
      async (request) =>
        conContexto(prisma, identidadDe(request), async (tx, quien) => {
          const { id } = request.params;
          await reactivarMembresia(tx, { ...quien, socioId: id, hoy: hoyEnChile() });
          return { socio: await detalleExistente(tx, id) };
        }),
    );

    listo();
  };
}
