import { esquemaContactadoRescate, esquemaListaRescate, esquemaParamId } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { exigirListaRescate, listaDeRescate } from './consultas.js';
import { deshacerContacto, marcarContactado } from './contactos.js';

const esquemaParamSocio = z.strictObject({ socioId: esquemaParamId.shape.id });

/** Lista de rescate: a quién escribirle porque dejó de venir. */
export function rutasRescate(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const gestionar = requierePermiso('rescate.gestionar');

    app.get(
      '/',
      {
        preHandler: gestionar,
        schema: { response: { 200: esquemaListaRescate } },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        return enContexto(prisma, contextoDe(identidad), async (tx) =>
          listaDeRescate(tx, await exigirListaRescate(tx, gimnasioId), new Date()),
        );
      },
    );

    app.post(
      '/:socioId/contactos',
      {
        preHandler: gestionar,
        schema: {
          params: esquemaParamSocio,
          // 200: ya lo había contactado alguien hace poco.
          response: { 200: esquemaContactadoRescate, 201: esquemaContactadoRescate },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const { contacto, repetido } = await enContexto(
          prisma,
          contextoDe(identidad),
          async (tx) => {
            await exigirListaRescate(tx, gimnasioId);
            const { socioId } = request.params;
            return marcarContactado(tx, { gimnasioId, socioId, usuarioId, ahora: new Date() });
          },
        );
        return reply.status(repetido ? 200 : 201).send(contacto);
      },
    );

    app.delete(
      '/contactos/:id',
      { preHandler: gestionar, schema: { params: esquemaParamId } },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        await enContexto(prisma, contextoDe(identidad), async (tx) => {
          await exigirListaRescate(tx, gimnasioId);
          const { id } = request.params;
          await deshacerContacto(tx, { gimnasioId, id, usuarioId, ahora: new Date() });
        });
        return reply.status(204).send();
      },
    );

    listo();
  };
}
