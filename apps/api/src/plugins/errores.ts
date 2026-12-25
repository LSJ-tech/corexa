import {
  CODIGOS_ERROR,
  type CodigoError,
  type DetalleCampo,
  type RespuestaError,
} from '@corexa/shared';
import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify';
import { ErrorApp } from '../lib/errores.js';
import { ErrorValidacion } from './zod.js';

const MENSAJE_INTERNO = 'Ocurrió un error inesperado. Intenta nuevamente en unos minutos.';

/** Respuestas para errores 4xx que genera el propio framework (JSON mal formado, etc.). */
const ERRORES_CLIENTE: Record<number, { codigo: CodigoError; mensaje: string }> = {
  404: { codigo: CODIGOS_ERROR.NO_ENCONTRADO, mensaje: 'No encontramos lo que buscas.' },
  413: {
    codigo: CODIGOS_ERROR.SOLICITUD_INVALIDA,
    mensaje: 'El contenido enviado es demasiado grande.',
  },
  415: {
    codigo: CODIGOS_ERROR.SOLICITUD_INVALIDA,
    mensaje: 'El formato del contenido no es compatible.',
  },
  429: {
    codigo: CODIGOS_ERROR.DEMASIADAS_SOLICITUDES,
    mensaje: 'Demasiados intentos. Espera un momento y vuelve a intentarlo.',
  },
};

const ERROR_CLIENTE_GENERICO = {
  codigo: CODIGOS_ERROR.SOLICITUD_INVALIDA,
  mensaje: 'La solicitud no es válida.',
};

function cuerpo(codigo: CodigoError, mensaje: string, detalles?: DetalleCampo[]): RespuestaError {
  return { error: { codigo, mensaje, ...(detalles ? { detalles } : {}) } };
}

/**
 * Manejo centralizado de errores: todas las respuestas de error tienen la misma forma
 * y nunca exponen stack traces ni mensajes internos.
 * `alErrorInterno` se entera de los que se responden con un 500.
 */
export function registrarManejoErrores(
  app: FastifyInstance,
  alErrorInterno?: (error: unknown, request: FastifyRequest) => void,
): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof ErrorApp) {
      return reply
        .status(error.estadoHttp)
        .send(cuerpo(error.codigo, error.message, error.detalles));
    }

    if (error.validation) {
      const detalles = error instanceof ErrorValidacion ? error.detalles : undefined;
      return reply
        .status(400)
        .send(cuerpo(CODIGOS_ERROR.VALIDACION, 'Revisa los datos ingresados.', detalles));
    }

    const estado = error.statusCode ?? 500;
    if (estado >= 400 && estado < 500) {
      request.log.info({ err: error }, 'solicitud rechazada');
      const { codigo, mensaje } = ERRORES_CLIENTE[estado] ?? ERROR_CLIENTE_GENERICO;
      return reply.status(estado).send(cuerpo(codigo, mensaje));
    }

    request.log.error({ err: error }, 'error no controlado');
    alErrorInterno?.(error, request);
    return reply.status(500).send(cuerpo(CODIGOS_ERROR.ERROR_INTERNO, MENSAJE_INTERNO));
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply
      .status(404)
      .send(cuerpo(CODIGOS_ERROR.NO_ENCONTRADO, 'No encontramos lo que buscas.'));
  });
}
