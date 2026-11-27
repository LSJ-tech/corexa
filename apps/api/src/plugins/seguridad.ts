import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config/env.js';

/** Límite general por IP. Las rutas sensibles (login, refresh) tienen límites propios más bajos. */
const LIMITE_GENERAL = { max: 300, timeWindow: '1 minute' } as const;

/**
 * Capa de seguridad HTTP común a todas las rutas: cabeceras seguras, CORS solo para
 * los orígenes configurados, límite de solicitudes y lectura de cookies.
 */
export async function registrarSeguridad(app: FastifyInstance, config: Config): Promise<void> {
  await app.register(helmet);
  await app.register(cors, {
    origin: config.CORS_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });
  await app.register(rateLimit, {
    global: true,
    ...LIMITE_GENERAL,
    // El error lo responde el manejador central con la forma estándar (429).
    errorResponseBuilder: (_request, contexto) =>
      Object.assign(new Error('Demasiadas solicitudes.'), {
        statusCode: contexto.statusCode,
      }),
  });
  await app.register(cookie);
}
