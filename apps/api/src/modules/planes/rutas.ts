import { esquemaParamId, esquemaPlan, esquemaPlanEntrada } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { crearPlan, editarPlan, leerPlan } from './servicio.js';

/**
 * Planes del gimnasio. Admin crea, edita, activa y desactiva; staff solo los ve.
 * Un plan nunca se borra: se desactiva (las membresías existentes lo siguen usando).
 */
export function rutasPlanes(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const respuestaPlan = { 200: z.object({ plan: esquemaPlan }) };

    app.get(
      '/',
      {
        preHandler: requierePermiso('planes.ver'),
        schema: { response: { 200: z.object({ planes: z.array(esquemaPlan) }) } },
      },
      async (request) => {
        const planes = await enContexto(prisma, contextoDe(identidadDe(request)), async (tx) => {
          const filas = await tx.plan.findMany({
            orderBy: [{ activo: 'desc' }, { nombre: 'asc' }],
            select: { id: true },
          });
          return Promise.all(filas.map((f) => leerPlan(tx, f.id)));
        });
        return { planes: planes.filter((p) => p !== null) };
      },
    );

    app.post(
      '/',
      {
        preHandler: requierePermiso('planes.gestionar'),
        schema: { body: esquemaPlanEntrada, response: { 201: z.object({ plan: esquemaPlan }) } },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const plan = await enContexto(prisma, contextoDe(identidad), (tx) =>
          crearPlan(tx, {
            gimnasioId,
            usuarioId: identidad.usuarioId,
            datos: request.body,
          }),
        );
        return reply.status(201).send({ plan });
      },
    );

    app.put(
      '/:id',
      {
        preHandler: requierePermiso('planes.gestionar'),
        schema: { params: esquemaParamId, body: esquemaPlanEntrada, response: respuestaPlan },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const plan = await enContexto(prisma, contextoDe(identidad), (tx) =>
          editarPlan(tx, {
            id,
            gimnasioId: identidad.gimnasioId,
            usuarioId: identidad.usuarioId,
            datos: request.body,
          }),
        );
        return { plan };
      },
    );

    listo();
  };
}
