import {
  esquemaAnularPago,
  esquemaHistorialPagos,
  esquemaPago,
  esquemaParamId,
  esquemaRegistrarPago,
  esquemaSocioDetalle,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { detalleExistente } from '../socios/detalle.js';
import { anularPago, historialDeSocio, registrarPago } from './servicio.js';

/**
 * Pagos: registrar y ver el historial (admin y staff), anular (solo admin). Un pago
 * nunca se edita ni se borra.
 */
export function rutasPagos(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const registrar = requierePermiso('pagos.registrar');
    const respuestaPago = z.object({ pago: esquemaPago, socio: esquemaSocioDetalle });

    app.get(
      '/socios/:id/pagos',
      {
        preHandler: registrar,
        schema: { params: esquemaParamId, response: { 200: esquemaHistorialPagos } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          historialDeSocio(tx, request.params.id),
        ),
    );

    app.post(
      '/socios/:id/pagos',
      {
        preHandler: registrar,
        schema: {
          params: esquemaParamId,
          body: esquemaRegistrarPago,
          response: { 201: respuestaPago },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const socioId = request.params.id;
        const resultado = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const pago = await registrarPago(tx, {
            socioId,
            usuarioId,
            gimnasioId,
            datos: request.body,
          });
          return { pago, socio: await detalleExistente(tx, socioId) };
        });
        return reply.status(201).send(resultado);
      },
    );

    app.post(
      '/pagos/:id/anular',
      {
        preHandler: requierePermiso('pagos.anular'),
        schema: {
          params: esquemaParamId,
          body: esquemaAnularPago,
          response: { 200: respuestaPago },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        return enContexto(prisma, contextoDe(identidad), async (tx) => {
          const { pago, socioId } = await anularPago(tx, {
            pagoId: request.params.id,
            usuarioId,
            gimnasioId,
            motivo: request.body.motivo,
          });
          return { pago, socio: await detalleExistente(tx, socioId) };
        });
      },
    );

    listo();
  };
}
