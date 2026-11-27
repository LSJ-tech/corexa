import {
  esquemaOlvidePassword,
  esquemaRestablecerPassword,
  MENSAJE_ENLACE_ENVIADO,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { demasiadasSolicitudes } from '../../lib/errores.js';
import type { SegundoPlano } from '../../lib/segundo-plano.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import type { ServicioRecuperacion } from './recuperacion.js';

/** Pedir el enlace: 3 por hora por IP y, aparte, 3 por hora por correo. */
const LIMITE_OLVIDE = { max: 3, timeWindow: '1 hour' } as const;
const LIMITE_RESTABLECER = { max: 10, timeWindow: '15 minutes' } as const;

/** Recuperación de contraseña bajo /v1/auth. Las dos rutas son públicas. */
export function rutasRecuperacion(servicio: ServicioRecuperacion, segundoPlano: SegundoPlano) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    // Cuenta lo que se pide para cada correo, exista o no la cuenta.
    const limitePorCorreo = instancia.createRateLimit({
      ...LIMITE_OLVIDE,
      // Corre después de validar: el correo ya viene normalizado.
      keyGenerator: (request: FastifyRequest) => (request.body as { email: string }).email,
    });

    app.post(
      '/olvide-password',
      {
        config: { publica: true, rateLimit: LIMITE_OLVIDE },
        schema: {
          body: esquemaOlvidePassword,
          response: { 200: z.object({ mensaje: z.string() }) },
        },
        preHandler: async (request) => {
          const limite = await limitePorCorreo(request);
          if (!limite.isAllowed && limite.isExceeded) throw demasiadasSolicitudes();
        },
      },
      (request) => {
        const { email } = request.body;
        // Nada que dependa de la cuenta ocurre antes de responder, ni en el tiempo.
        segundoPlano.lanzar(
          () => servicio.enviarEnlace(email),
          (error) => {
            request.log.error({ error }, 'falló el envío del enlace de recuperación');
          },
        );
        return Promise.resolve({ mensaje: MENSAJE_ENLACE_ENVIADO });
      },
    );

    app.post(
      '/restablecer-password',
      {
        config: { publica: true, rateLimit: LIMITE_RESTABLECER },
        schema: { body: esquemaRestablecerPassword },
      },
      async (request, reply) => {
        await servicio.restablecer(request.body, request.ip);
        return reply.status(204).send();
      },
    );

    listo();
  };
}
