import {
  esquemaCrearSolicitud,
  esquemaFiltroSolicitudes,
  esquemaListaSolicitudes,
  esquemaParamId,
  esquemaResolverSolicitud,
  esquemaSolicitud,
  esquemaTotalSolicitudes,
  tienePermiso,
} from '@corexa/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import {
  contarPendientes,
  crearSolicitud,
  listarSolicitudes,
  resolverSolicitud,
} from './servicio.js';

const respuestaSolicitud = z.object({ solicitud: esquemaSolicitud });

/** Quien pide (entrenador) o quien resuelve (administrador y staff) puede ver la bandeja. */
function paraLaBandeja(
  request: FastifyRequest,
  _reply: FastifyReply,
  listo: (error?: Error) => void,
): void {
  const identidad = request.identidad;
  const permitido =
    identidad !== null &&
    (tienePermiso(identidad.rol, 'solicitudes.crear') ||
      tienePermiso(identidad.rol, 'solicitudes.resolver'));
  listo(permitido ? undefined : prohibido());
}

/**
 * Solicitudes de aprobación (diseño 2026-12-05): el entrenador pide anular un pago o autorizar un
 * ingreso; el administrador o staff aprueba o rechaza. Aprobar ejecuta la acción real.
 */
export function rutasSolicitudes(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.post(
      '/',
      {
        preHandler: requierePermiso('solicitudes.crear'),
        schema: { body: esquemaCrearSolicitud, response: { 201: respuestaSolicitud } },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const solicitud = await enContexto(prisma, contextoDe(identidad), (tx) =>
          crearSolicitud(tx, { gimnasioId, usuarioId, datos: request.body, ahora: new Date() }),
        );
        return reply.status(201).send({ solicitud });
      },
    );

    app.get(
      '/',
      {
        preHandler: paraLaBandeja,
        schema: {
          querystring: esquemaFiltroSolicitudes,
          response: { 200: esquemaListaSolicitudes },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const solicitudes = await enContexto(prisma, contextoDe(identidad), (tx) =>
          listarSolicitudes(tx, {
            usuarioId: identidad.usuarioId,
            veTodas: tienePermiso(identidad.rol, 'solicitudes.resolver'),
            estado: request.query.estado,
            ahora: new Date(),
          }),
        );
        return { solicitudes };
      },
    );

    app.get(
      '/pendientes/total',
      {
        preHandler: requierePermiso('solicitudes.resolver'),
        schema: { response: { 200: esquemaTotalSolicitudes } },
      },
      async (request) => {
        const total = await enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          contarPendientes(tx, new Date()),
        );
        return { total };
      },
    );

    app.post(
      '/:id/resolver',
      {
        preHandler: requierePermiso('solicitudes.resolver'),
        schema: {
          params: esquemaParamId,
          body: esquemaResolverSolicitud,
          response: { 200: respuestaSolicitud },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId, rol } = identidad;
        if (gimnasioId === null) throw prohibido();
        const solicitud = await enContexto(prisma, contextoDe(identidad), (tx) =>
          resolverSolicitud(tx, {
            id: request.params.id,
            gimnasioId,
            usuarioId,
            rol,
            decision: request.body,
            ahora: new Date(),
          }),
        );
        return { solicitud };
      },
    );

    listo();
  };
}
