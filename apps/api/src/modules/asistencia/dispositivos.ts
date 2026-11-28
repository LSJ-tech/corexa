import {
  ACCIONES_AUDITORIA,
  esquemaDispositivo,
  esquemaNuevoDispositivo,
  esquemaParamId,
  type Dispositivo,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { noEncontrado, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { generarRefreshToken, hashDeToken } from '../auth/sesion-http.js';
import { nombreCookieTablet, opcionesCookieTablet } from './cookie.js';

function aDispositivo(fila: {
  id: string;
  nombre: string;
  creadoEn: Date;
  ultimoUsoEn: Date | null;
  revocadoEn: Date | null;
}): Dispositivo {
  return {
    id: fila.id,
    nombre: fila.nombre,
    creadoEn: fila.creadoEn.toISOString(),
    ultimoUsoEn: fila.ultimoUsoEn?.toISOString() ?? null,
    revocadoEn: fila.revocadoEn?.toISOString() ?? null,
  };
}

const respuesta = z.object({ dispositivo: esquemaDispositivo });

/**
 * Tablets de entrada del gimnasio (solo admin). Se activan desde el mismo equipo: la
 * respuesta le deja la cookie, y en la base queda solo el hash del token.
 */
export function rutasDispositivos(prisma: ClienteBD, config: Config) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('asistencia.dispositivos');

    app.get(
      '/',
      {
        preHandler: permiso,
        schema: { response: { 200: z.object({ dispositivos: z.array(esquemaDispositivo) }) } },
      },
      async (request) => {
        const filas = await enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          tx.dispositivoAsistencia.findMany({ orderBy: { id: 'desc' } }),
        );
        return { dispositivos: filas.map(aDispositivo) };
      },
    );

    app.post(
      '/',
      {
        preHandler: permiso,
        schema: { body: esquemaNuevoDispositivo, response: { 201: respuesta } },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const token = generarRefreshToken();
        const fila = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const creado = await tx.dispositivoAsistencia.create({
            data: {
              gimnasioId,
              nombre: request.body.nombre,
              tokenHash: hashDeToken(token),
              creadoPorId: usuarioId,
            },
          });
          await registrarAuditoria(tx, {
            gimnasioId,
            usuarioId,
            accion: ACCIONES_AUDITORIA.ASISTENCIA_ACTIVAR_TABLET,
            entidad: 'dispositivo',
            entidadId: creado.id,
            datos: { nombre: creado.nombre },
          });
          return creado;
        });
        void reply.setCookie(nombreCookieTablet(config), token, opcionesCookieTablet(config));
        return reply.status(201).send({ dispositivo: aDispositivo(fila) });
      },
    );

    app.patch(
      '/:id/revocar',
      { preHandler: permiso, schema: { params: esquemaParamId, response: { 200: respuesta } } },
      async (request) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const { id } = request.params;
        const fila = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const actual = await tx.dispositivoAsistencia.findUnique({ where: { id } });
          if (actual === null) throw noEncontrado('No encontramos esa tablet.');
          if (actual.revocadoEn !== null) return actual;
          const revocado = await tx.dispositivoAsistencia.update({
            where: { id },
            data: { revocadoEn: new Date(), revocadoPorId: usuarioId },
          });
          await registrarAuditoria(tx, {
            gimnasioId,
            usuarioId,
            accion: ACCIONES_AUDITORIA.ASISTENCIA_REVOCAR_TABLET,
            entidad: 'dispositivo',
            entidadId: id,
            datos: { nombre: revocado.nombre },
          });
          return revocado;
        });
        return { dispositivo: aDispositivo(fila) };
      },
    );

    listo();
  };
}
