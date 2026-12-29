import { z } from 'zod';

/** Mi carnet (diseño 2026-12-25): la página del enlace personal del socio, sin sesión. */

const persona = {
  gimnasio: z.string(),
  /** Solo el nombre de pila. */
  nombre: z.string(),
  /** Con logo, va arriba del carnet. Falso si la API es anterior y no lo dice. */
  conLogo: z.boolean().default(false),
};

export const esquemaCarnet = z.discriminatedUnion('tipo', [
  /** Código cambiado o inexistente, socio eliminado, gimnasio desactivado o función apagada. */
  z.object({ tipo: z.literal('no_disponible') }),
  /** Socio inactivo: sin QR. */
  z.object({ tipo: z.literal('recepcion'), ...persona }),
  z.object({
    tipo: z.literal('carnet'),
    ...persona,
    /** Texto que va dentro del QR. */
    contenido: z.string(),
    /** `null` con el plan congelado o sin plan. */
    plan: z.object({ estado: z.enum(['vigente', 'vencido']), vencimiento: z.string() }).nullable(),
    /** La dirección de su página de pago, si corresponde pagar y se puede en línea. */
    pagar: z.string().nullable(),
  }),
]);

export type Carnet = z.infer<typeof esquemaCarnet>;
