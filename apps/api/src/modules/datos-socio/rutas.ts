import {
  esquemaAprobarEnvio,
  esquemaAutorizacionPresencial,
  esquemaCantidadEnvios,
  esquemaDescartarEnvio,
  esquemaEnviarAutorizacion,
  esquemaEnvioAprobado,
  esquemaListaEnvios,
  esquemaParamId,
  esquemaUnEnvio,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { enContexto, esViolacionDeUnicidad, type ClienteTx } from '../../lib/db/index.js';
import type { Config } from '../../config/env.js';
import { conflicto, demasiadasSolicitudes, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import {
  enviarPeticion,
  renovarPeticion,
  type CorreosDeAutorizacion,
} from '../autorizaciones/pedir.js';
import { autorizarEnRecepcion } from '../autorizaciones/responder.js';
import { detalleExistente } from '../socios/detalle.js';
import { MENSAJE_RUT_REPETIDO } from '../socios/rutas.js';
import { exigirActualizarDatos } from './codigos.js';
import {
  aprobarEnvio,
  cantidadPorAprobar,
  descartarEnvio,
  envioPorRevisar,
  listaDeEnvios,
} from './revision.js';

/** Correos de "Enviar de nuevo" para un mismo envío. */
const LIMITE_REENVIO = { max: 5, timeWindow: '1 hour' } as const;

/** Los datos que envían los socios: recepción los revisa, aprueba o descarta. */
export function rutasDatosSocio(correos: CorreosDeAutorizacion, config: Config) {
  const { prisma } = correos;

  /** Una transacción en el gimnasio de quien pide, con la función encendida. */
  function enSuGimnasio<T>(
    request: FastifyRequest,
    tarea: (tx: ClienteTx, quien: { gimnasioId: string; usuarioId: string }) => Promise<T>,
  ): Promise<T> {
    const identidad = identidadDe(request);
    const { usuarioId, gimnasioId } = identidad;
    if (gimnasioId === null) throw prohibido();
    return enContexto(prisma, contextoDe(identidad), async (tx) => {
      await exigirActualizarDatos(tx, gimnasioId);
      return tarea(tx, { gimnasioId, usuarioId });
    });
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('datos_socio.revisar');

    app.get(
      '/',
      { preHandler: permiso, schema: { response: { 200: esquemaListaEnvios } } },
      (request) => enSuGimnasio(request, (tx) => listaDeEnvios(tx)),
    );

    app.get(
      '/cantidad',
      { preHandler: permiso, schema: { response: { 200: esquemaCantidadEnvios } } },
      (request) => enSuGimnasio(request, (tx) => cantidadPorAprobar(tx)),
    );

    // Con él se llena "Nuevo socio".
    app.get(
      '/:id',
      {
        preHandler: permiso,
        schema: { params: esquemaParamId, response: { 200: esquemaUnEnvio } },
      },
      (request) =>
        enSuGimnasio(request, async (tx) => ({
          envio: await envioPorRevisar(tx, request.params.id),
        })),
    );

    app.post(
      '/:id/aprobar',
      {
        preHandler: permiso,
        schema: {
          params: esquemaParamId,
          body: esquemaAprobarEnvio,
          response: { 200: esquemaEnvioAprobado },
        },
      },
      async (request) => {
        try {
          return await enSuGimnasio(request, async (tx, quien) => {
            await aprobarEnvio(tx, quien, request.params.id, request.body, new Date());
            return { socio: await detalleExistente(tx, request.body.socioId) };
          });
        } catch (error) {
          // Alguien registró ese RUT justo antes de guardar. Con la ficha tomada, es lo único
          // que puede chocar.
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_RUT_REPETIDO);
          throw error;
        }
      },
    );

    app.delete(
      '/:id',
      {
        preHandler: permiso,
        schema: { params: esquemaParamId, querystring: esquemaDescartarEnvio },
      },
      async (request, reply) => {
        await enSuGimnasio(request, (tx, quien) =>
          descartarEnvio(tx, quien, request.params.id, request.query.veces),
        );
        return reply.status(204).send();
      },
    );

    // Cuenta los reenvíos de cada envío del gimnasio de quien pide.
    const limiteReenvio = instancia.createRateLimit({
      ...LIMITE_REENVIO,
      max: LIMITE_REENVIO.max * config.FACTOR_LIMITES_AUTH,
      keyGenerator: (request: FastifyRequest) => {
        const { id } = request.params as { id: string };
        return `${String(identidadDe(request).gimnasioId)}:${id}`;
      },
    });

    // Espera al correo: la respuesta dice si salió (`autorizacion.enviadoEn`).
    app.post(
      '/:id/autorizacion/enviar',
      {
        preHandler: permiso,
        schema: {
          params: esquemaParamId,
          body: esquemaEnviarAutorizacion,
          response: { 200: esquemaUnEnvio },
        },
      },
      async (request) => {
        const limite = await limiteReenvio(request);
        if (!limite.isAllowed && limite.isExceeded) throw demasiadasSolicitudes();
        const { id } = request.params;
        const peticion = await enSuGimnasio(request, (tx, quien) =>
          renovarPeticion(tx, quien, id, request.body, new Date()),
        );
        await enviarPeticion(correos, peticion, (motivo) => {
          const { autorizacionId } = peticion;
          request.log.warn({ tipo: motivo, autorizacionId }, 'no salió el correo al adulto');
        });
        return enSuGimnasio(request, async (tx) => ({ envio: await envioPorRevisar(tx, id) }));
      },
    );

    app.post(
      '/:id/autorizacion/presencial',
      {
        preHandler: permiso,
        schema: {
          params: esquemaParamId,
          body: esquemaAutorizacionPresencial,
          response: { 200: esquemaUnEnvio },
        },
      },
      (request) =>
        enSuGimnasio(request, async (tx, quien) => {
          const { id } = request.params;
          await autorizarEnRecepcion(tx, quien, id, request.body, new Date());
          return { envio: await envioPorRevisar(tx, id) };
        }),
    );

    listo();
  };
}
