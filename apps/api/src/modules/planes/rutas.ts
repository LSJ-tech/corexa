import { esquemaParamId, esquemaPlan, esquemaPlanEntrada, type Plan } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { cadaUnoEnSerie } from '../../lib/serie.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { tocadasEn } from '../cobro-automatico/cancelacion.js';
import { crearPlan, editarPlan, eliminarPlan, leerPlan } from './servicio.js';

/**
 * Planes del gimnasio. Admin y staff crean, editan, activan, desactivan y eliminan; el entrenador
 * solo los ve (y pide cambios). Un plan que ya tuvo membresías no se borra: se desactiva (las
 * membresías existentes lo siguen usando). Solo se elimina uno que nunca se usó.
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
          const leidos: (Plan | null)[] = [];
          await cadaUnoEnSerie(filas, async (f) => {
            leidos.push(await leerPlan(tx, f.id));
          });
          return leidos;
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
        let tocadas: string[] = [];
        const plan = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const editado = await editarPlan(tx, {
            id,
            gimnasioId: identidad.gimnasioId,
            usuarioId: identidad.usuarioId,
            datos: request.body,
          });
          tocadas = tocadasEn(tx);
          return editado;
        });
        // Si cambió su precio o su duración, las suscripciones ya quedaron anotadas.
        app.sincronizarSuscripciones(identidad.gimnasioId, tocadas);
        return { plan };
      },
    );

    // Solo un plan sin membresías (ni terminadas) ni ingresos: la base lo decide, ver
    // eliminar_plan_sin_membresias().
    app.delete(
      '/:id',
      { preHandler: requierePermiso('planes.gestionar'), schema: { params: esquemaParamId } },
      async (request, reply) => {
        const identidad = identidadDe(request);
        await enContexto(prisma, contextoDe(identidad), (tx) =>
          eliminarPlan(tx, {
            id: request.params.id,
            gimnasioId: identidad.gimnasioId,
            usuarioId: identidad.usuarioId,
          }),
        );
        return reply.status(204).send();
      },
    );

    listo();
  };
}
