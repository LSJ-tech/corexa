import type { CookieSerializeOptions } from '@fastify/cookie';
import type { Config } from '../../config/env.js';

/**
 * Cookie de la tablet de entrada. Solo viaja a las rutas de la tablet y JavaScript no
 * puede leerla. Se renueva en cada uso; 400 días es el máximo que aceptan los navegadores.
 */
export const RUTA_COOKIE_TABLET = '/v1/asistencia/tablet';
const DURACION_SEGUNDOS = 400 * 24 * 60 * 60;

export function nombreCookieTablet(config: Config): string {
  return config.NODE_ENV === 'production' ? '__Secure-corexa_tablet' : 'corexa_tablet';
}

export function opcionesCookieTablet(config: Config): CookieSerializeOptions {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict',
    path: RUTA_COOKIE_TABLET,
    maxAge: DURACION_SEGUNDOS,
  };
}
