import { z } from 'zod';

/** Lo que el administrador ve en la pantalla de aceptación. */
export const esquemaTerminos = z.object({
  /** Versión vigente de los textos (ver `VERSION_TERMINOS`). */
  version: z.string(),
  /** Datos de quien presta el servicio; null si el superadmin aún no los completó. */
  proveedor: z.string().nullable(),
  /** Cuándo los aceptó este gimnasio, o null si faltan. */
  aceptadoEn: z.string().nullable(),
});

export const esquemaAceptarTerminos = z.strictObject({
  /** Debe ser la versión vigente: así nadie acepta un texto que no alcanzó a ver. */
  version: z.string().min(1).max(20),
});

export type Terminos = z.infer<typeof esquemaTerminos>;
