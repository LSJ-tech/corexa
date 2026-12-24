import { z } from 'zod';

/**
 * Pagar COREXA en línea (diseño 2026-12-24): la mensualidad de un gimnasio, cobrada en la cuenta
 * de Mercado Pago de la plataforma. La conexión y el interruptor usan los mismos esquemas de
 * entrada que el cobro en línea de un gimnasio.
 */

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
 * COREXA; el motivo no se entrega.
 */
export const esquemaRevisionPagoCorexa = z.object({
  estado: z.enum(['pagado', 'confirmando', 'rechazado', 'en_revision']),
});
export type RevisionPagoCorexa = z.infer<typeof esquemaRevisionPagoCorexa>;
