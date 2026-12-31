import {
  esquemaAprobarEnvio,
  esquemaCantidadEnvios,
  esquemaDescartarEnvio,
  esquemaEnvioAprobado,
  esquemaListaEnvios,
  esquemaParamId,
  esquemaUnEnvio,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  enContexto,
  esViolacionDeUnicidad,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { conflicto, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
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

/** Los datos que envían los socios: recepción los revisa, aprueba o descarta. */
export function rutasDatosSocio(prisma: ClienteBD) {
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

    listo();
  };
}
