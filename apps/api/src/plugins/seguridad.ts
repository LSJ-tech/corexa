import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../config/env.js';

/** Límite general por IP. Las rutas sensibles (login, refresh) tienen límites propios más bajos. */
const LIMITE_GENERAL = { max: 300, timeWindow: '1 minute' } as const;

/**
 * La IP con que se cuentan los límites. Detrás de la red de Render `request.ip` es la de un
 * intermediario; el borde entrega la del cliente en una cabecera que él mismo fija.
 */
export function ipDelCliente(request: FastifyRequest, config: Config): string {
  const cabecera = config.IP_CLIENTE_CABECERA;
  const valor = cabecera === undefined ? undefined : request.headers[cabecera];
  return typeof valor === 'string' && valor !== '' ? valor : request.ip;
}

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
    // Como los demás límites: el factor solo existe con NODE_ENV=test (los E2E entran
    // muchas veces desde la misma IP). En producción son 300 por minuto.
    max: LIMITE_GENERAL.max * config.FACTOR_LIMITES_AUTH,
    keyGenerator: (request) => ipDelCliente(request, config),
    // El error lo responde el manejador central con la forma estándar (429).
    errorResponseBuilder: (_request, contexto) =>
      Object.assign(new Error('Demasiadas solicitudes.'), {
        statusCode: contexto.statusCode,
      }),
  });
  await app.register(cookie);
}
