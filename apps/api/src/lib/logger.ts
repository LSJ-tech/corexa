import type { FastifyServerOptions } from 'fastify';
import type { Config } from '../config/env.js';

/** Destino alternativo de los logs (los tests lo usan para revisar lo que se registra). */
export interface DestinoLogs {
  write(linea: string): void;
}

/**
 * Nunca se registran contraseñas, cookies, tokens ni secretos. El serializador de la
 * request ya omite los headers; la redacción es una segunda barrera por si algún
 * objeto con esos campos llega a un log.
 */
const RUTAS_OCULTAS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordActual',
  '*.passwordNueva',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  'RESEND_API_KEY',
  'WHATSAPP_TOKEN',
  '*.RESEND_API_KEY',
  '*.WHATSAPP_TOKEN',
  'MP_CLIENT_SECRET',
  'MP_CLAVE_CIFRADO',
  'MP_WEBHOOK_SECRET',
  'VAPID_PRIVATE_KEY',
  '*.MP_CLIENT_SECRET',
  '*.MP_CLAVE_CIFRADO',
  '*.MP_WEBHOOK_SECRET',
  '*.VAPID_PRIVATE_KEY',
];

export function opcionesLogger(
  config: Config,
  destino?: DestinoLogs,
): FastifyServerOptions['logger'] {
  return {
    level: config.LOG_LEVEL,
    redact: { paths: RUTAS_OCULTAS, censor: '[oculto]' },
    serializers: {
      req: (req: { id: string; method: string; url: string }) => ({
        id: req.id,
        metodo: req.method,
        url: req.url,
      }),
    },
    ...(destino ? { stream: destino } : {}),
  };
}
