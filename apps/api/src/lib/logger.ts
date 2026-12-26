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
  'META_APP_ID',
  'META_APP_SECRET',
  'WHATSAPP_AVISOS_CLAVE',
  'WHATSAPP_CLAVE_CIFRADO',
  '*.META_APP_ID',
  '*.META_APP_SECRET',
  '*.WHATSAPP_AVISOS_CLAVE',
  '*.WHATSAPP_CLAVE_CIFRADO',
  'MP_CLIENT_SECRET',
  'MP_CLAVE_CIFRADO',
  'MP_WEBHOOK_SECRET',
  'VAPID_PRIVATE_KEY',
  '*.MP_CLIENT_SECRET',
  '*.MP_CLAVE_CIFRADO',
  '*.MP_WEBHOOK_SECRET',
  '*.VAPID_PRIVATE_KEY',
];

/** Lo que se lee de la solicitud para registrar su dirección. Todo puede faltar. */
export interface SolicitudRegistrada {
  id?: string;
  method?: string;
  routeOptions?: { url: string | undefined } | null;
  params?: unknown;
}

const PARAMETRO_DE_RUTA = /:(\w+)/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * La dirección que se registra: el patrón de la ruta, sin la consulta (lo buscado son datos
 * personales) y sin los valores de sus parámetros (pueden ser códigos secretos), salvo los UUID,
 * que sirven para diagnosticar. Sin ruta conocida no se registra nada de la dirección: una mal
 * escrita puede llevar un código.
 */
export function urlParaRegistro({ routeOptions, params }: SolicitudRegistrada): string {
  const patron = routeOptions?.url;
  if (patron === undefined) return 'desconocida';
  const valores = new Map(Object.entries(params ?? {}));
  return patron.replace(PARAMETRO_DE_RUTA, (nombre, clave: string) => {
    const valor: unknown = valores.get(clave);
    return typeof valor === 'string' && UUID.test(valor) ? valor : nombre;
  });
}

export function opcionesLogger(
  config: Config,
  destino?: DestinoLogs,
): FastifyServerOptions['logger'] {
  return {
    level: config.LOG_LEVEL,
    redact: { paths: RUTAS_OCULTAS, censor: '[oculto]' },
    serializers: {
      req: (req: SolicitudRegistrada) => ({
        id: req.id,
        metodo: req.method,
        url: urlParaRegistro(req),
      }),
    },
    ...(destino ? { stream: destino } : {}),
  };
}
