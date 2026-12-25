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
import { ErrorApp, noAutenticado } from '../../lib/errores.js';
import { identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import type { Dispositivo, ServicioAuth, SesionIniciada } from './servicio.js';
import {
  nombreCookie,
  nombreCookieSoporte,
  opcionesCookie,
  opcionesCookieSoporte,
  verificarOrigen,
} from './sesion-http.js';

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
  const cookieSoporte = nombreCookieSoporte(config);
  const limiteLogin = { ...LIMITE_LOGIN, max: LIMITE_LOGIN.max * config.FACTOR_LIMITES_AUTH };
  const limiteRefresh = { ...LIMITE_REFRESH, max: LIMITE_REFRESH.max * config.FACTOR_LIMITES_AUTH };
  const limiteCambioPassword = {
    ...LIMITE_CAMBIO_PASSWORD,
    max: LIMITE_CAMBIO_PASSWORD.max * config.FACTOR_LIMITES_AUTH,
  };

  /** Una sesión de soporte va en su propia cookie; la del superadmin se queda en la suya. */
  function responderSesion(reply: FastifyReply, sesion: SesionIniciada) {
    if (sesion.usuario.soporte) {
      void reply.setCookie(cookieSoporte, sesion.refreshToken, opcionesCookieSoporte(config));
    } else {
      void reply.setCookie(cookie, sesion.refreshToken, opcionesCookie(config));
    }
    return { accessToken: sesion.accessToken, expiraEn: sesion.expiraEn, usuario: sesion.usuario };
  }

  function borrarCookie(reply: FastifyReply) {
    void reply.clearCookie(cookie, { ...opcionesCookie(config), maxAge: 0 });
  }

  function borrarCookieSoporte(reply: FastifyReply) {
    void reply.clearCookie(cookieSoporte, { ...opcionesCookieSoporte(config), maxAge: 0 });
  }

  const sesionVencida = (error: unknown) => error instanceof ErrorApp && error.estadoHttp === 401;

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.post(
      '/login',
      {
        config: { publica: true, rateLimit: limiteLogin },
        schema: { body: esquemaLogin, response: { 200: esquemaRespuestaSesion } },
      },
      async (request, reply) => {
        const sesion = await servicio.iniciarSesion(request.body, dispositivoDe(request));
        // Una sesión de soporte que quedó abierta en este navegador no debe mandar sobre la nueva.
        await servicio.cerrarSesion(request.cookies[cookieSoporte]);
        borrarCookieSoporte(reply);
        return responderSesion(reply, sesion);
      },
    );

    app.post(
      '/refresh',
      {
        config: { publica: true, rateLimit: limiteRefresh },
        schema: { response: { 200: esquemaRespuestaSesion } },
      },
      async (request, reply) => {
        verificarOrigen(request, config);
        const tokenSoporte = request.cookies[cookieSoporte];
        if (tokenSoporte !== undefined) {
          try {
            return responderSesion(
              reply,
              await servicio.renovarSesion(tokenSoporte, dispositivoDe(request)),
            );
          } catch (error) {
            // Venció o se cerró: se sigue con la sesión normal (la del superadmin), si la hay.
            if (!sesionVencida(error)) throw error;
            borrarCookieSoporte(reply);
          }
        }
        const token = request.cookies[cookie];
        try {
          if (token === undefined) throw noAutenticado();
          return responderSesion(
            reply,
            await servicio.renovarSesion(token, dispositivoDe(request)),
          );
        } catch (error) {
          // Una falla pasajera (la base, por ejemplo) no cierra la sesión: la cookie sigue sirviendo.
          if (sesionVencida(error)) borrarCookie(reply);
          throw error;
        }
      },
    );

    app.post('/logout', { config: { publica: true } }, async (request, reply) => {
      verificarOrigen(request, config);
      await servicio.cerrarSesion(request.cookies[cookie]);
      await servicio.cerrarSesion(request.cookies[cookieSoporte]);
      borrarCookie(reply);
      borrarCookieSoporte(reply);
      return reply.status(204).send();
    });

    // Sale del soporte y deja la sesión del superadmin como estaba. Va antes que /soporte/:id.
    app.post('/soporte/salir', { config: { publica: true } }, async (request, reply) => {
      verificarOrigen(request, config);
      await servicio.cerrarSoporte(request.cookies[cookieSoporte], request.cookies[cookie]);
      borrarCookieSoporte(reply);
      return reply.status(204).send();
    });

    app.post(
      '/cambiar-password',
      {
        config: { permitirPasswordTemporal: true, rateLimit: limiteCambioPassword },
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
      async (request, reply) => {
        const sesion = await servicio.abrirSoporte(
          identidadDe(request),
          request.params.id,
          dispositivoDe(request),
        );
        // Si este navegador ya tenía una sesión de soporte, queda reemplazada.
        await servicio.cerrarSesion(request.cookies[cookieSoporte]);
        return responderSesion(reply, sesion);
      },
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
