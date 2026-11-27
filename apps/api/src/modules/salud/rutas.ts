import type { FastifyInstance } from 'fastify';
import type { ClienteBD } from '../../lib/db/index.js';

/** GET /salud: la API responde (liveness). No toca la base de datos. */
export function rutasSaludBasica(app: FastifyInstance): void {
  app.get('/salud', { config: { publica: true } }, (_request, reply) =>
    reply.send({ estado: 'ok' }),
  );
}

/** GET /salud/lista: la API puede atender (readiness), incluida la base de datos. */
export function rutasSaludLista(app: FastifyInstance, prisma: ClienteBD): void {
  app.get('/salud/lista', { config: { publica: true } }, async (request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return await reply.send({ estado: 'ok' });
    } catch (error) {
      request.log.error({ err: error }, 'la base de datos no responde');
      return reply.status(503).send({ estado: 'sin_base_de_datos' });
    }
  });
}
