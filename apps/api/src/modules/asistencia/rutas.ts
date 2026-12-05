import {
  esquemaAnularIngreso,
  esquemaAsistencia,
  esquemaFiltroHoy,
  esquemaHistorialAsistencia,
  esquemaIngresoRegistrado,
  esquemaIngresosDeHoy,
  esquemaParamId,
  esquemaRangoAsistencia,
  esquemaReporteAsistencia,
  esquemaRegistrarIngreso,
  tienePermiso,
} from '@corexa/shared';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarIngresoDePanel } from './ingreso-panel.js';
import { reporteDeAsistencia } from './reportes.js';
import { anularIngreso, historialDeAsistencia, ingresosDeHoy } from './servicio.js';

/** Asistencia desde el panel: registro manual, ingresos de hoy e historial del socio. */
export function rutasAsistencia(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const ver = requierePermiso('asistencia.ver');

    app.post(
      '/socios/:id/asistencias',
      {
        preHandler: requierePermiso('asistencia.registrar'),
        schema: {
          params: esquemaParamId,
          body: esquemaRegistrarIngreso,
          // 200: ya estaba registrado hace pocos minutos.
          response: { 200: esquemaIngresoRegistrado, 201: esquemaIngresoRegistrado },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const socioId = request.params.id;
        const { autorizacion } = request.body;
        if (autorizacion !== undefined && !tienePermiso(identidad.rol, 'asistencia.autorizar')) {
          throw prohibido('Solo un administrador puede autorizar este ingreso.');
        }
        const resultado = await enContexto(prisma, contextoDe(identidad), (tx) =>
          registrarIngresoDePanel(tx, {
            gimnasioId,
            socioId,
            usuarioId,
            confirmarInactivo: request.body.confirmarInactivo,
            ...(autorizacion === undefined ? {} : { autorizacion }),
            ahora: new Date(),
          }),
        );
        return reply.status(resultado.repetido ? 200 : 201).send(resultado);
      },
    );

    app.get(
      '/socios/:id/asistencias',
      {
        preHandler: ver,
        schema: { params: esquemaParamId, response: { 200: esquemaHistorialAsistencia } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          historialDeAsistencia(tx, { socioId: request.params.id, ahora: new Date() }),
        ),
    );

    app.get(
      '/asistencia/hoy',
      {
        preHandler: ver,
        schema: { querystring: esquemaFiltroHoy, response: { 200: esquemaIngresosDeHoy } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          ingresosDeHoy(tx, {
            soloConAlerta: request.query.alerta === 'si',
            ahora: new Date(),
          }),
        ),
    );

    app.post(
      '/asistencias/:id/anular',
      {
        preHandler: requierePermiso('asistencia.registrar'),
        schema: {
          params: esquemaParamId,
          body: esquemaAnularIngreso,
          response: { 200: z.object({ asistencia: esquemaAsistencia }) },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const asistencia = await enContexto(prisma, contextoDe(identidad), (tx) =>
          anularIngreso(tx, {
            id: request.params.id,
            gimnasioId,
            usuarioId,
            motivo: request.body.motivo,
            soloDeHoy: !tienePermiso(identidad.rol, 'reportes.ver'),
            ahora: new Date(),
          }),
        );
        return { asistencia };
      },
    );

    app.get(
      '/asistencia/reportes',
      {
        preHandler: requierePermiso('reportes.ver'),
        schema: {
          querystring: esquemaRangoAsistencia,
          response: { 200: esquemaReporteAsistencia },
        },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          reporteDeAsistencia(tx, request.query, new Date()),
        ),
    );

    listo();
  };
}
