import { esquemaBajaPush, esquemaClavePush, esquemaSuscripcionPush } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { darDeBajaSuscripcion, registrarSuscripcion } from './servicio.js';

/**
 * Avisos al celular (diseño 2026-12-05, etapa 2). Solo quien resuelve solicitudes activa avisos.
 * Ninguna respuesta devuelve el endpoint ni las claves de un aparato. El alta y la baja de un
 * aparato no se auditan: no son acciones sobre datos del negocio.
 */
export function rutasAvisos(prisma: ClienteBD, canales: Canales) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.get(
      '/clave',
      {
        preHandler: requierePermiso('solicitudes.resolver'),
        schema: { response: { 200: esquemaClavePush } },
      },
      () => {
        const clave = canales.push.clavePublica;
        return { disponible: clave !== null, clave };
      },
    );

    app.post(
      '/suscripcion',
      {
        preHandler: requierePermiso('solicitudes.resolver'),
        schema: { body: esquemaSuscripcionPush },
      },
      async (request, reply) => {
        if (canales.push.modo === 'apagado') throw conflicto('Los avisos no están disponibles.');
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        await enContexto(prisma, contextoDe(identidad), (tx) =>
          registrarSuscripcion(tx, {
            gimnasioId,
            usuarioId,
            datos: request.body,
            ahora: new Date(),
          }),
        );
        return reply.status(204).send();
      },
    );

    // Cualquier usuario con sesión: al cerrar sesión, también un entrenador da de baja lo suyo.
    app.post('/suscripcion/baja', { schema: { body: esquemaBajaPush } }, async (request, reply) => {
      const identidad = identidadDe(request);
      await enContexto(prisma, contextoDe(identidad), (tx) =>
        darDeBajaSuscripcion(tx, {
          usuarioId: identidad.usuarioId,
          endpoint: request.body.endpoint,
          ahora: new Date(),
        }),
      );
      return reply.status(204).send();
    });

    listo();
  };
}
