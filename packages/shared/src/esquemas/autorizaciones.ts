import { z } from 'zod';
import { esquemaEmail, esquemaRut } from './campos.js';
import {
  esquemaNombreDelAdulto,
  esquemaRelacion,
  MENSAJE_ACEPTA_CORREO,
  veces,
} from './datos-socio.js';

/**
 * El enlace `/firmar/<código>`, donde el adulto autoriza los datos de un menor, y lo que hace
 * recepción con esa petición (diseño 2026-12-31).
 */

export const esquemaEstadoFirma = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('no_disponible') }),
  z.object({ tipo: z.literal('pide_rut'), gimnasio: z.string() }),
]);

/** Antes de mostrar de quién se trata se pide el RUT del menor. */
export const esquemaVerFirma = z.object({ rut: esquemaRut });

const rutEquivocado = z.object({ tipo: z.literal('rut_equivocado') });
const noDisponible = z.object({ tipo: z.literal('no_disponible') });

export const esquemaDatosFirma = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('datos'),
    gimnasio: z.string(),
    menor: z.object({
      nombre: z.string(),
      apellido: z.string(),
      fechaNacimiento: z.string(),
      telefono: z.string(),
      correo: z.string().nullable().default(null),
    }),
    adulto: z.object({ nombre: z.string(), relacion: esquemaRelacion }),
    /** El texto que se acepta, en párrafos. */
    texto: z.array(z.string()),
  }),
  rutEquivocado,
  noDisponible,
]);

export const esquemaResponderFirma = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('rechazar'), rut: esquemaRut }),
  z.object({
    decision: z.literal('autorizar'),
    /** El del menor. */
    rut: esquemaRut,
    nombre: esquemaNombreDelAdulto,
    rutAdulto: esquemaRut,
    relacion: esquemaRelacion,
    mayorDeEdad: z.literal(true, { error: 'Marca esta casilla para autorizar.' }),
    /** Obligatoria en el enlace; quien no quiere correos autoriza en recepción. */
    aceptaCorreo: z.literal(true, { error: MENSAJE_ACEPTA_CORREO }),
    aceptaWhatsapp: z.boolean(),
  }),
]);

export const esquemaRespuestaFirma = z.discriminatedUnion('tipo', [
  /** `nombre`: el de pila del menor. */
  z.object({ tipo: z.literal('autorizada'), nombre: z.string() }),
  z.object({ tipo: z.literal('rechazada') }),
  rutEquivocado,
  noDisponible,
]);

export const esquemaEnviarAutorizacion = z.strictObject({ veces, correo: esquemaEmail });

/** "Autorizó en recepción": el adulto está presente. */
export const esquemaAutorizacionPresencial = z.strictObject({
  veces,
  nombre: esquemaNombreDelAdulto,
  rut: esquemaRut,
  relacion: esquemaRelacion,
  correo: esquemaEmail,
  aceptaCorreo: z.boolean(),
  aceptaWhatsapp: z.boolean(),
});

export type EstadoFirma = z.infer<typeof esquemaEstadoFirma>;
export type DatosFirma = z.infer<typeof esquemaDatosFirma>;
export type ResponderFirma = z.infer<typeof esquemaResponderFirma>;
export type RespuestaFirma = z.infer<typeof esquemaRespuestaFirma>;
export type DatosEnviarAutorizacion = z.infer<typeof esquemaEnviarAutorizacion>;
export type DatosAutorizacionPresencial = z.infer<typeof esquemaAutorizacionPresencial>;
