import { z } from 'zod';
import { MEDIOS_PAGO } from '../pagos.js';
import { esquemaFecha, esquemaPesos } from './campos.js';

/** Esquemas de pagos (Sprint 2). Los de entrada son estrictos, como los de gestión. */

export const esquemaRegistrarPago = z.strictObject({
  monto: esquemaPesos.refine((monto) => monto > 0, { error: 'El monto debe ser mayor que cero.' }),
  medio: z.enum(MEDIOS_PAGO, { error: 'Elige un medio de pago.' }),
  fechaPago: esquemaFecha,
  referencia: z
    .string()
    .trim()
    .max(120, { error: 'La referencia es demasiado larga.' })
    // En blanco es lo mismo que no tener referencia.
    .transform((texto) => (texto === '' ? null : texto))
    .nullable()
    .default(null),
  /**
   * Cuántos periodos (meses en un plan por meses) cubre el pago, en orden desde el
   * vencimiento actual. La API acepta como máximo los que el socio debe (o uno).
   */
  periodos: z
    .number({ error: 'Elige cuántos meses paga.' })
    .int({ error: 'Elige cuántos meses paga.' })
    .min(1, { error: 'Elige cuántos meses paga.' })
    .max(120, { error: 'Son demasiados meses.' })
    .default(1),
  /** Registrar aunque el socio ya tenga un pago válido con la misma fecha. */
  confirmarPagoRepetido: z.boolean().default(false),
  /** Identifica un envío del formulario: reenviarlo no registra otro pago. */
  claveEnvio: z.uuid({ error: 'Identificador inválido.' }).optional(),
  /** El plan que mostró la pantalla: si el socio ya tiene otro, no se cobra. */
  planEsperadoId: z.uuid({ error: 'Identificador inválido.' }).optional(),
  /**
   * El nuevo vencimiento que mostró la pantalla. Obligatorio en los planes por meses: una
   * pantalla sin recargar podría haber calculado otra fecha.
   */
  vencimientoEsperado: esquemaFecha.optional(),
});

export const esquemaAnularPago = z.strictObject({
  motivo: z
    .string()
    .trim()
    .min(5, { error: 'Cuéntanos el motivo (al menos 5 caracteres).' })
    .max(300, { error: 'El motivo es demasiado largo.' }),
});

export const esquemaPago = z.object({
  id: z.string(),
  monto: z.number(),
  medio: z.enum(MEDIOS_PAGO),
  fechaPago: z.string(),
  referencia: z.string().nullable(),
  vencimientoAnterior: z.string(),
  vencimientoNuevo: z.string(),
  anulado: z.boolean(),
  motivoAnulacion: z.string().nullable(),
  anuladoEn: z.string().nullable(),
  /** Nulo en un pago en línea: lo confirmó Mercado Pago, no una persona. */
  registradoPor: z.object({ id: z.string(), nombre: z.string() }).nullable(),
  creadoEn: z.string(),
});

/** `idAnulable` es el único pago que se puede anular hoy (el último vigente), si existe. */
export const esquemaHistorialPagos = z.object({
  pagos: z.array(esquemaPago),
  idAnulable: z.string().nullable(),
});

export type DatosRegistrarPago = z.infer<typeof esquemaRegistrarPago>;
export type DatosAnularPago = z.infer<typeof esquemaAnularPago>;
export type Pago = z.infer<typeof esquemaPago>;
export type HistorialPagos = z.infer<typeof esquemaHistorialPagos>;
