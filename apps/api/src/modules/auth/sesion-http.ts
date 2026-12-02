import { createHash, randomBytes } from 'node:crypto';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { prohibido } from '../../lib/errores.js';
import { HORAS_DE_SOPORTE } from './soporte.js';

/** La cookie solo viaja a las rutas de sesión, nunca al resto de la API. */
export const RUTA_COOKIE = '/v1/auth';

/** Refresh token opaco de 256 bits. No es un JWT: su único significado está en la base. */
export function generarRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 en hexadecimal. Con 256 bits aleatorios no hace falta un hash lento. */
export function hashDeToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** En producción usa el prefijo __Secure-, que el navegador solo acepta con Secure. */
export function nombreCookie(config: Config): string {
  return config.NODE_ENV === 'production' ? '__Secure-corexa_rt' : 'corexa_rt';
}

/**
 * La sesión de soporte del superadmin va en su propia cookie, y la del superadmin se conserva en la
 * suya: salir del soporte vuelve a ella sin ingresar otra vez. Así una cookie de soporte robada
 * no sirve para ser superadmin (diseño 2026-12-03).
 */
export function nombreCookieSoporte(config: Config): string {
  return config.NODE_ENV === 'production' ? '__Secure-corexa_rt_soporte' : 'corexa_rt_soporte';
}

export function opcionesCookie(config: Config): CookieSerializeOptions {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict',
    path: RUTA_COOKIE,
    maxAge: config.REFRESH_TOKEN_TTL,
  };
}

/** Igual que la normal, pero nunca dura más que el límite de una sesión de soporte. */
export function opcionesCookieSoporte(config: Config): CookieSerializeOptions {
  return {
    ...opcionesCookie(config),
    maxAge: Math.min(config.REFRESH_TOKEN_TTL, HORAS_DE_SOPORTE * 3_600),
  };
}

/**
 * Protección CSRF de las rutas que usan la cookie (refresh y logout): además de
 * SameSite=Strict, exigen un Origin de la lista CORS_ORIGINS. Los navegadores siempre
 * lo envían en un POST.
 */
export function verificarOrigen(request: FastifyRequest, config: Config): void {
  const origen = request.headers.origin;
  if (origen === undefined || !config.CORS_ORIGINS.includes(origen)) {
    throw prohibido('Solicitud no permitida.');
  }
}
