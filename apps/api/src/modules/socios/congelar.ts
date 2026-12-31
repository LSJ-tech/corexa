import {
  esquemaCongelar,
  esquemaParamId,
  esquemaSocioDetalle,
  hoyEnChile,
  tienePermiso,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe, type Identidad } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { tocadasEn } from '../cobro-automatico/cancelacion.js';
import { congelarMembresia, reactivarMembresia } from './acciones-membresia.js';
import { detalleExistente } from './detalle.js';

/** La tarea en su transacción y, ya confirmada, la sincronización de las suscripciones de cobro. */
export async function conContexto<T>(
  app: FastifyInstance,
  prisma: ClienteBD,
  identidad: Identidad,
  tarea: (tx: ClienteTx, quien: { gimnasioId: string; usuarioId: string }) => Promise<T>,
): Promise<T> {
  const { usuarioId, gimnasioId } = identidad;
  if (gimnasioId === null) throw prohibido();
  let tocadas: string[] = [];
  const resultado = await enContexto(prisma, contextoDe(identidad), async (tx) => {
    const hecho = await tarea(tx, { gimnasioId, usuarioId });
    tocadas = tocadasEn(tx);
    return hecho;
  });
  app.sincronizarSuscripciones(gimnasioId, tocadas);
  return resultado;
}

/**
 * Congelar y reactivar (admin y staff; a quien debe, solo el admin). Todo queda auditado con
 * fechas y motivo.
 */
export function rutasCongelamiento(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('planes.gestionar');
    const response = { 200: z.object({ socio: esquemaSocioDetalle }) };

    app.post(
      '/:id/congelar',
      { preHandler: permiso, schema: { params: esquemaParamId, body: esquemaCongelar, response } },
      async (request) => {
        const identidad = identidadDe(request);
        return conContexto(app, prisma, identidad, async (tx, quien) => {
          const { id } = request.params;
          await congelarMembresia(tx, {
            ...quien,
            ...request.body,
            vencimientoEsperado: request.body.vencimientoEsperado,
            socioId: id,
            hoy: hoyEnChile(),
            permiteDeuda: tienePermiso(identidad.rol, 'membresias.ajustar_vencimiento'),
          });
          return { socio: await detalleExistente(tx, id) };
        });
      },
    );

    app.post(
      '/:id/reactivar',
      { preHandler: permiso, schema: { params: esquemaParamId, response } },
      async (request) =>
        conContexto(app, prisma, identidadDe(request), async (tx, quien) => {
          const { id } = request.params;
          await reactivarMembresia(tx, { ...quien, socioId: id, hoy: hoyEnChile() });
          return { socio: await detalleExistente(tx, id) };
        }),
    );

    listo();
  };
}
