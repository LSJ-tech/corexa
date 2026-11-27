import type { FastifyPluginCallback } from 'fastify';

/**
 * Verificación de vida para Render. No toca la base de datos: la verificación con
 * base de datos (/salud/lista) se agrega cuando exista la conexión.
 */
export const rutasSalud: FastifyPluginCallback = (app, _opciones, listo) => {
  app.get('/salud', (_request, reply) => reply.send({ estado: 'ok' }));
  listo();
};
