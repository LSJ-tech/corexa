import { esquemaMesInforme, esquemaReporteMes } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { datosDelInforme } from '../exportaciones/informe-datos.js';
import { totalesDelMes } from './totales.js';

/**
 * Totales de un mes en pantalla (permiso `reportes.ver`). No se audita, igual que el Dashboard:
 * no lleva datos de personas.
 */
export function rutasReportes(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    app.get(
      '/mes',
      {
        preHandler: requierePermiso('reportes.ver'),
        schema: { querystring: esquemaMesInforme, response: { 200: esquemaReporteMes } },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const { mes } = request.query;
        const datos = await enContexto(prisma, contextoDe(identidad), (tx) =>
          datosDelInforme(tx, { gimnasioId, mes, ahora: new Date() }),
        );
        return totalesDelMes(datos);
      },
    );
    listo();
  };
}
