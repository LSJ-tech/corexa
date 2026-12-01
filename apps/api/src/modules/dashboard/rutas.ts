import {
  esquemaFiltrosPorCobrar,
  esquemaPorCobrar,
  esquemaResumenDashboard,
  tienePermiso,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { listaPorCobrar, resumenDashboard } from './consultas.js';

/**
 * Resumen del gimnasio, calculado desde datos reales. El dinero solo viaja a quien puede ver
 * reportes: se decide aquí, no en la pantalla.
 */
export function rutasDashboard(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    app.get(
      '/',
      {
        preHandler: requierePermiso('socios.gestionar'),
        schema: { response: { 200: esquemaResumenDashboard } },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const conFinanzas = tienePermiso(identidad.rol, 'reportes.ver');
        return enContexto(prisma, contextoDe(identidad), (tx) =>
          resumenDashboard(tx, { conFinanzas }),
        );
      },
    );
    app.get(
      '/por-cobrar',
      {
        preHandler: requierePermiso('socios.gestionar'),
        schema: { querystring: esquemaFiltrosPorCobrar, response: { 200: esquemaPorCobrar } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          listaPorCobrar(tx, request.query),
        ),
    );
    listo();
  };
}
