/**
 * Forma única de las respuestas de error de la API, compartida por backend y frontend.
 * Los mensajes son para el usuario final: en español y sin detalles técnicos.
 */
export const CODIGOS_ERROR = {
  SOLICITUD_INVALIDA: 'SOLICITUD_INVALIDA',
  VALIDACION: 'VALIDACION',
  NO_AUTENTICADO: 'NO_AUTENTICADO',
  CAMBIO_PASSWORD_REQUERIDO: 'CAMBIO_PASSWORD_REQUERIDO',
  PROHIBIDO: 'PROHIBIDO',
  NO_ENCONTRADO: 'NO_ENCONTRADO',
  CONFLICTO: 'CONFLICTO',
  /** Ya hay un pago con esa fecha: se puede registrar confirmándolo. */
  PAGO_REPETIDO: 'PAGO_REPETIDO',
  /** El socio respondió BAJA por WhatsApp: activarlo de nuevo se confirma. */
  SOCIO_PIDIO_BAJA: 'SOCIO_PIDIO_BAJA',
  /** El socio pidió no recibir correos: activarlo de nuevo se confirma. */
  SOCIO_PIDIO_BAJA_CORREO: 'SOCIO_PIDIO_BAJA_CORREO',
  /** El socio está inactivo: se puede registrar su ingreso confirmándolo. */
  SOCIO_INACTIVO: 'SOCIO_INACTIVO',
  /** Al inscribir ya hay un socio parecido: si es otra persona, se confirma. */
  SOCIO_PARECIDO: 'SOCIO_PARECIDO',
  /** El socio no está habilitado a ingresar (deuda, sin plan o inactivo): lo autoriza un administrador. */
  INGRESO_NO_HABILITADO: 'INGRESO_NO_HABILITADO',
  /** El plan comercial del gimnasio no incluye la función pedida (es parte del plan Pro). */
  FUNCION_NO_INCLUIDA: 'FUNCION_NO_INCLUIDA',
  /** El código para activar la tablet no existe o ya no sirve. */
  CODIGO_TABLET_INVALIDO: 'CODIGO_TABLET_INVALIDO',
  DEMASIADAS_SOLICITUDES: 'DEMASIADAS_SOLICITUDES',
  ERROR_INTERNO: 'ERROR_INTERNO',
} as const;

export type CodigoError = (typeof CODIGOS_ERROR)[keyof typeof CODIGOS_ERROR];

/** Error de un campo concreto, para mostrarlo junto al campo del formulario. */
export interface DetalleCampo {
  campo: string;
  mensaje: string;
}

export interface RespuestaError {
  error: {
    codigo: CodigoError;
    mensaje: string;
    detalles?: DetalleCampo[];
  };
}
