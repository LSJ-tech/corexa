import type { CodigoError, DetalleCampo } from '@corexa/shared';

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
