import { CODIGOS_ERROR, type CodigoError, type DetalleCampo } from '@corexa/shared';

/**
 * Error esperado de la aplicación: el manejador central lo responde tal cual.
 * El mensaje lo lee el usuario final, así que va en español y sin datos técnicos.
 */
export class ErrorApp extends Error {
  override name = 'ErrorApp';

  constructor(
    readonly estadoHttp: number,
    readonly codigo: CodigoError,
    mensaje: string,
    readonly detalles?: DetalleCampo[],
  ) {
    super(mensaje);
  }
}

export function noAutenticado(
  mensaje = 'Tu sesión no es válida o expiró. Vuelve a iniciar sesión.',
): ErrorApp {
  return new ErrorApp(401, CODIGOS_ERROR.NO_AUTENTICADO, mensaje);
}

export function prohibido(mensaje = 'No tienes permiso para hacer esto.'): ErrorApp {
  return new ErrorApp(403, CODIGOS_ERROR.PROHIBIDO, mensaje);
}

export function errorDeValidacion(detalles: DetalleCampo[]): ErrorApp {
  return new ErrorApp(400, CODIGOS_ERROR.VALIDACION, 'Revisa los datos ingresados.', detalles);
}

export function noEncontrado(mensaje = 'No encontramos lo que buscas.'): ErrorApp {
  return new ErrorApp(404, CODIGOS_ERROR.NO_ENCONTRADO, mensaje);
}

export function conflicto(mensaje: string): ErrorApp {
  return new ErrorApp(409, CODIGOS_ERROR.CONFLICTO, mensaje);
}

export function pagoRepetido(mensaje: string): ErrorApp {
  return new ErrorApp(409, CODIGOS_ERROR.PAGO_REPETIDO, mensaje);
}
