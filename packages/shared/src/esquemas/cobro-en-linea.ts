import { z } from 'zod';

/** Cobro en línea con Mercado Pago: conectar la cuenta del gimnasio y encender el cobro. */

export const esquemaEstadoCobroEnLinea = z.object({
  /** El plan del gimnasio incluye la función y el servicio está configurado. */
  disponible: z.boolean(),
  /** Hay una cuenta de Mercado Pago conectada. */
  conectada: z.boolean(),
  /** Los socios pueden pagar en línea. Solo se enciende con la cuenta conectada. */
  encendido: z.boolean(),
  conectadaEn: z.iso.datetime().nullable(),
});
export type EstadoCobroEnLinea = z.infer<typeof esquemaEstadoCobroEnLinea>;

/** A dónde mandar al administrador para que autorice la conexión en Mercado Pago. */
export const esquemaUrlConexion = z.object({ url: z.url() });
export type UrlConexion = z.infer<typeof esquemaUrlConexion>;

/** Lo que trae Mercado Pago al volver: el código de autorización y el `state` que se le dio. */
export const esquemaVueltaConexion = z.strictObject({
  code: z.string().min(1).max(512),
  state: z.string().min(1).max(1024),
});
export type VueltaConexion = z.infer<typeof esquemaVueltaConexion>;

export const esquemaEncenderCobro = z.strictObject({ encendido: z.boolean() });
export type EncenderCobro = z.infer<typeof esquemaEncenderCobro>;
