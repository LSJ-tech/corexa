import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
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
import { ErrorApp, noEncontrado, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { reporteDeAsistencia } from './reportes.js';
import {
  anularIngreso,
  historialDeAsistencia,
  ingresosDeHoy,
  registrarIngreso,
} from './servicio.js';

const socioInactivo = () =>
  new ErrorApp(
    409,
    CODIGOS_ERROR.SOCIO_INACTIVO,
    'Este socio está inactivo. Confirma si quieres registrar su ingreso igual.',
  );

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
        const resultado = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const socio = await tx.socio.findUnique({
            where: { id: socioId },
            select: { activo: true },
          });
          if (socio === null) throw noEncontrado('No encontramos ese socio.');
          if (!socio.activo && !request.body.confirmarInactivo) throw socioInactivo();
          const registrado = await registrarIngreso(tx, {
            gimnasioId,
            socioId,
            origen: 'recepcion',
            usuarioId,
            ahora: new Date(),
          });
          if (!registrado.repetido) {
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId,
              accion: ACCIONES_AUDITORIA.ASISTENCIA_MANUAL,
              entidad: 'asistencia',
              entidadId: registrado.asistencia.id,
              datos: { socioId, alerta: registrado.asistencia.alerta },
            });
          }
          return registrado;
        });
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
