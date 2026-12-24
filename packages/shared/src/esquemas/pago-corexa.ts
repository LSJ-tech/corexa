import { z } from 'zod';

/**
 * Pagar COREXA en línea (diseño 2026-12-24): la mensualidad de un gimnasio, cobrada en la cuenta
 * de Mercado Pago de la plataforma. La conexión y el interruptor usan los mismos esquemas de
 * entrada que el cobro en línea de un gimnasio.
 */

/** Con un pago por revisar no se paga de nuevo: lo dicen Mi suscripción y la API. */
export const TEXTO_PAGO_EN_REVISION =
  'Recibimos tu pago y lo estamos revisando. No pagues de nuevo.';

/** La cuenta de la plataforma como la ve el superadmin. Nunca lleva tokens ni el vendedor. */
export const esquemaEstadoCuentaCorexa = z.object({
  /** El servicio de pagos está configurado en el servidor. */
  disponible: z.boolean(),
  /** Hay una cuenta de Mercado Pago conectada. */
  conectada: z.boolean(),
  /** Los gimnasios pueden pagar en línea. Solo se enciende con la cuenta conectada. */
  encendido: z.boolean(),
  /** Mercado Pago rechazó renovar el acceso: hay que conectar la cuenta de nuevo. */
  debeReconectar: z.boolean(),
  /** Cobros abiertos que todavía no tienen resultado. */
  enCurso: z.number().int().nonnegative(),
});
export type EstadoCuentaCorexa = z.infer<typeof esquemaEstadoCuentaCorexa>;

/**
 * Cómo va el pago de un gimnasio que vuelve de Mercado Pago. `en_revision`: lo tiene que mirar
 * COREXA; el motivo no se entrega. `consultado`: `false` si no se le pudo preguntar a Mercado Pago
 * (no respondió o no hay token utilizable).
 */
export const esquemaRevisionPagoCorexa = z.object({
  estado: z.enum(['pagado', 'confirmando', 'rechazado', 'en_revision']),
  // El valor por defecto es para un panel nuevo frente a la API anterior.
  consultado: z.boolean().default(true),
});
export type RevisionPagoCorexa = z.infer<typeof esquemaRevisionPagoCorexa>;

/** Un pago que tiene que mirar el superadmin. `numeroOperacion` es el de Mercado Pago. */
export const esquemaPagoCorexaPorRevisar = z.object({
  id: z.string(),
  gimnasio: z.object({ id: z.string(), nombre: z.string() }),
  monto: z.number().int(),
  motivo: z.string().nullable(),
  numeroOperacion: z.string().nullable(),
  creadoEn: z.string(),
});
export type PagoCorexaPorRevisar = z.infer<typeof esquemaPagoCorexaPorRevisar>;

export const esquemaListaPagosCorexaPorRevisar = z.object({
  cobros: z.array(esquemaPagoCorexaPorRevisar),
});
export type ListaPagosCorexaPorRevisar = z.infer<typeof esquemaListaPagosCorexaPorRevisar>;

export const esquemaResolverPagoCorexa = z.strictObject({
  /** El que mostraba la lista: si cambió (llegó otro aviso), no se resuelve a ciegas. */
  motivo: z.string().max(200).nullable(),
  nota: z
    .string({ error: 'Cuenta qué hiciste con este pago.' })
    .trim()
    .min(1, { error: 'Cuenta qué hiciste con este pago.' })
    .max(300, { error: 'La nota es demasiado larga (máximo 300 letras).' }),
});
export type ResolverPagoCorexa = z.infer<typeof esquemaResolverPagoCorexa>;
