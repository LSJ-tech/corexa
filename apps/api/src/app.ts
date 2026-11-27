import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config/env.js';
import { opcionesLogger, type DestinoLogs } from './lib/logger.js';
import { rutasSalud } from './modules/salud/rutas.js';
import { registrarManejoErrores } from './plugins/errores.js';

export interface OpcionesApp {
  config: Config;
  destinoLogs?: DestinoLogs;
}

/** Arma la aplicación sin abrir el puerto (los tests la usan con `inject`). */
export async function construirApp({ config, destinoLogs }: OpcionesApp): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opcionesLogger(config, destinoLogs),
    // El id de cada request lo genera el servidor; no se confía en el que mande el cliente.
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    bodyLimit: 100 * 1024,
  });

  registrarManejoErrores(app);
  await app.register(rutasSalud);

  return app;
}
