import {
  esquemaCrearSolicitud,
  esquemaFiltroSolicitudes,
  esquemaListaSolicitudes,
  esquemaParamId,
  esquemaResolverSolicitud,
  esquemaSolicitud,
  esquemaTotalSolicitudes,
  puedePedir,
  tienePermiso,
  tiposQueResuelve,
} from '@corexa/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import type { Config } from '../../config/env.js';
import type { SegundoPlano } from '../../lib/segundo-plano.js';
import { avisarSolicitudNueva } from '../avisos/notificar.js';
import { tocadasEn } from '../cobro-automatico/cancelacion.js';
import type { Canales } from '../mensajeria/fabrica.js';
import {
  contarPendientes,
  crearSolicitud,
  listarSolicitudes,
  resolverSolicitud,
} from './servicio.js';

const respuestaSolicitud = z.object({ solicitud: esquemaSolicitud });

/** Quien pide o quien resuelve puede ver la bandeja. */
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
 * Solicitudes de aprobación (diseño 2026-12-05): se pide lo que el rol no puede hacer directo y
 * alguien que sí puede aprueba o rechaza. Aprobar ejecuta la acción real.
 */
export function rutasSolicitudes(
  prisma: ClienteBD,
  avisos: { canales: Canales; segundoPlano: SegundoPlano; config: Pick<Config, 'APP_URL'> },
) {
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
        const { usuarioId, gimnasioId, rol } = identidad;
        if (gimnasioId === null || !puedePedir(rol, request.body.tipo)) throw prohibido();
        const contexto = contextoDe(identidad);
        const solicitud = await enContexto(prisma, contexto, (tx) =>
          crearSolicitud(tx, { gimnasioId, usuarioId, datos: request.body, ahora: new Date() }),
        );
        // Después de responder: un aviso caído nunca impide pedir ni demora la respuesta.
        const log = request.log;
        avisos.segundoPlano.lanzar(
          async () => {
            const resumen = await avisarSolicitudNueva({
              prisma,
              canales: avisos.canales,
              contexto,
              urlPanel: avisos.config.APP_URL,
              solicitud: { id: solicitud.id, tipo: solicitud.tipo, solicitanteId: usuarioId },
            });
            // Sin esto, un push roto (claves mal puestas, servicio caído) no deja ninguna pista.
            if (resumen.fallidos > 0) log.warn(resumen, 'Avisos con fallas');
          },
          (tipo) => {
            log.warn({ tipo }, 'No se pudo avisar de la solicitud');
          },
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
        const identidad = identidadDe(request);
        const total = await enContexto(prisma, contextoDe(identidad), (tx) =>
          contarPendientes(tx, new Date(), tiposQueResuelve(identidad.rol)),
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
        let tocadas: string[] = [];
        const solicitud = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const resuelta = await resolverSolicitud(tx, {
            id: request.params.id,
            gimnasioId,
            usuarioId,
            rol,
            decision: request.body,
            ahora: new Date(),
          });
          tocadas = tocadasEn(tx);
          return resuelta;
        });
        // Aprobar puede haber congelado, cambiado un precio o anulado un pago.
        app.sincronizarSuscripciones(gimnasioId, tocadas);
        return { solicitud };
      },
    );

    listo();
  };
}
