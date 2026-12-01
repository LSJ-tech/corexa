import { esquemaFiltrosMorosos, esquemaListaMorosos, esquemaTotalMorosos } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { listarMorosos, totalDeMorosos } from './consultas.js';

/** Lista de morosos del gimnasio, para cobrar. Admin y staff. */
export function rutasMorosos(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    app.get(
      '/',
      {
        preHandler: requierePermiso('socios.gestionar'),
        schema: { querystring: esquemaFiltrosMorosos, response: { 200: esquemaListaMorosos } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          listarMorosos(tx, request.query),
        ),
    );
    // Para el contador del menú.
    app.get(
      '/total',
      {
        preHandler: requierePermiso('socios.gestionar'),
        schema: { response: { 200: esquemaTotalMorosos } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), async (tx) => ({
          total: await totalDeMorosos(tx),
        })),
    );
    listo();
  };
}
