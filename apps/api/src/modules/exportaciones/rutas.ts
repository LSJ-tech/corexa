import {
  ACCIONES_AUDITORIA,
  esquemaMesInforme,
  esquemaRangoAsistencia,
  hoyEnChile,
} from '@corexa/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { datosDelInforme } from './informe-datos.js';
import { libroDelInforme } from './informe.js';
import { datosDeExportacion, filasDeAsistencia, libroDeAsistencia, libroExcel } from './libro.js';

const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function enviarLibro(reply: FastifyReply, nombre: string, libro: Buffer) {
  return reply
    .type(TIPO_XLSX)
    .header('content-disposition', `attachment; filename="${nombre}.xlsx"`)
    .header('cache-control', 'no-store')
    .send(libro);
}

/** Descarga de los datos del gimnasio (permiso `reportes.ver`). Cada una queda auditada. */
export function rutasExportaciones(prisma: ClienteBD) {
  return (app: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    app.get('/socios', { preHandler: requierePermiso('reportes.ver') }, async (request, reply) => {
      const identidad = identidadDe(request);
      const { usuarioId, gimnasioId } = identidad;
      if (gimnasioId === null) throw prohibido();
      const datos = await enContexto(prisma, contextoDe(identidad), async (tx) => {
        const leidos = await datosDeExportacion(tx);
        await registrarAuditoria(tx, {
          gimnasioId,
          usuarioId,
          accion: ACCIONES_AUDITORIA.EXPORTACION_SOCIOS,
          entidad: 'gimnasio',
          entidadId: gimnasioId,
          // Solo cantidades: la auditoría no repite datos personales.
          datos: { socios: leidos.socios.length, pagos: leidos.pagos.length },
        });
        return leidos;
      });
      return enviarLibro(reply, `socios-${hoyEnChile()}`, await libroExcel(datos));
    });
    app.withTypeProvider<ProveedorZod>().get(
      '/asistencia',
      {
        preHandler: requierePermiso('reportes.ver'),
        schema: { querystring: esquemaRangoAsistencia },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const rango = request.query;
        const filas = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const leidas = await filasDeAsistencia(tx, rango);
          await registrarAuditoria(tx, {
            gimnasioId,
            usuarioId,
            accion: ACCIONES_AUDITORIA.EXPORTACION_ASISTENCIA,
            entidad: 'gimnasio',
            entidadId: gimnasioId,
            datos: { ingresos: leidas.length },
          });
          return leidas;
        });
        const nombre = `asistencia-${rango.desde}-${rango.hasta}`;
        return enviarLibro(reply, nombre, await libroDeAsistencia(filas));
      },
    );

    app.withTypeProvider<ProveedorZod>().get(
      '/informe',
      {
        preHandler: requierePermiso('reportes.ver'),
        schema: { querystring: esquemaMesInforme },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const { mes } = request.query;
        const datos = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const leidos = await datosDelInforme(tx, { gimnasioId, mes, ahora: new Date() });
          const porDia = leidos.asistencia?.porDia ?? [];
          await registrarAuditoria(tx, {
            gimnasioId,
            usuarioId,
            accion: ACCIONES_AUDITORIA.EXPORTACION_INFORME,
            entidad: 'gimnasio',
            entidadId: gimnasioId,
            // Solo cantidades: ni nombres, ni teléfonos, ni montos.
            datos: {
              mes,
              pagos: leidos.pagos.length,
              porCobrar: leidos.porCobrar.length,
              ingresos: porDia.reduce((suma, d) => suma + d.ingresos, 0),
            },
          });
          return leidos;
        });
        return enviarLibro(reply, `informe-${mes}`, await libroDelInforme(datos));
      },
    );

    listo();
  };
}
