import { z } from 'zod';

/** Dejar de recibir correos (diseño 2026-12-28): la página del enlace, sin sesión. */
export const esquemaAvisosCorreo = z.object({
  /** `null` si el enlace no encuentra a nadie. No se muestra ningún dato del socio. */
  gimnasio: z.string().nullable(),
});

export type AvisosCorreo = z.infer<typeof esquemaAvisosCorreo>;
