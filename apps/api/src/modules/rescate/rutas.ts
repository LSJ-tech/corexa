import { esquemaListaRescate } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { exigirListaRescate, listaDeRescate } from './consultas.js';

/** Lista de rescate: a quién escribirle porque dejó de venir. */
export function rutasRescate(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    app.get(
      '/',
      {
        preHandler: requierePermiso('rescate.gestionar'),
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
    listo();
  };
}
