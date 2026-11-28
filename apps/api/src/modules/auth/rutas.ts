import {
  esquemaCambioPassword,
  esquemaLogin,
  esquemaParamId,
  esquemaRespuestaSesion,
  esquemaUsuarioSesion,
} from '@corexa/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { noAutenticado } from '../../lib/errores.js';
import { identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import type { Dispositivo, ServicioAuth, SesionIniciada } from './servicio.js';
import { nombreCookie, opcionesCookie, verificarOrigen } from './sesion-http.js';

/** Límites por IP de las rutas sensibles (además del bloqueo por cuenta del login). */
const LIMITE_LOGIN = { max: 10, timeWindow: '15 minutes' } as const;
const LIMITE_REFRESH = { max: 60, timeWindow: '1 minute' } as const;
const LIMITE_CAMBIO_PASSWORD = { max: 10, timeWindow: '15 minutes' } as const;

function dispositivoDe(request: FastifyRequest): Dispositivo {
  return { ip: request.ip, userAgent: request.headers['user-agent'] };
}

/**
 * Rutas de sesión bajo /v1/auth.
 * - login, refresh y logout son públicas (refresh y logout usan la cookie y exigen Origin).
 * - cambiar-password y yo exigen sesión, aunque la contraseña sea temporal.
 */
export function rutasAuth(servicio: ServicioAuth, config: Config) {
  const cookie = nombreCookie(config);
  const limiteLogin = { ...LIMITE_LOGIN, max: LIMITE_LOGIN.max * config.FACTOR_LIMITES_AUTH };

  function responderSesion(reply: FastifyReply, sesion: SesionIniciada) {
    void reply.setCookie(cookie, sesion.refreshToken, opcionesCookie(config));
    return { accessToken: sesion.accessToken, expiraEn: sesion.expiraEn, usuario: sesion.usuario };
  }

  function borrarCookie(reply: FastifyReply) {
    void reply.clearCookie(cookie, { ...opcionesCookie(config), maxAge: 0 });
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.post(
      '/login',
      {
        config: { publica: true, rateLimit: limiteLogin },
        schema: { body: esquemaLogin, response: { 200: esquemaRespuestaSesion } },
      },
      async (request, reply) =>
        responderSesion(reply, await servicio.iniciarSesion(request.body, dispositivoDe(request))),
    );

    app.post(
      '/refresh',
      {
        config: { publica: true, rateLimit: LIMITE_REFRESH },
        schema: { response: { 200: esquemaRespuestaSesion } },
      },
      async (request, reply) => {
        verificarOrigen(request, config);
        const token = request.cookies[cookie];
        try {
          if (token === undefined) throw noAutenticado();
          return responderSesion(
            reply,
            await servicio.renovarSesion(token, dispositivoDe(request)),
          );
        } catch (error) {
          borrarCookie(reply);
          throw error;
        }
      },
    );

    app.post('/logout', { config: { publica: true } }, async (request, reply) => {
      verificarOrigen(request, config);
      await servicio.cerrarSesion(request.cookies[cookie]);
      borrarCookie(reply);
      return reply.status(204).send();
    });

    app.post(
      '/cambiar-password',
      {
        config: { permitirPasswordTemporal: true, rateLimit: LIMITE_CAMBIO_PASSWORD },
        schema: { body: esquemaCambioPassword },
      },
      async (request, reply) => {
        await servicio.cambiarPassword(identidadDe(request), request.body);
        return reply.status(204).send();
      },
    );

    app.post(
      '/soporte/:id',
      {
        preHandler: requierePermiso('gimnasios.gestionar'),
        schema: { params: esquemaParamId, response: { 200: esquemaRespuestaSesion } },
      },
      async (request, reply) =>
        responderSesion(
          reply,
          await servicio.abrirSoporte(
            identidadDe(request),
            request.params.id,
            dispositivoDe(request),
          ),
        ),
    );

    app.get(
      '/yo',
      {
        config: { permitirPasswordTemporal: true },
        schema: { response: { 200: z.object({ usuario: esquemaUsuarioSesion }) } },
      },
      async (request) => ({ usuario: await servicio.obtenerUsuario(identidadDe(request)) }),
    );

    listo();
  };
}
