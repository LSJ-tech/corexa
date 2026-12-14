import { z } from 'zod';
import { esquemaFecha } from './campos.js';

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

/** El enlace de pago de un socio, para que el personal lo copie y se lo mande. */
export const esquemaEnlacePago = z.object({
  codigo: z.string().length(22),
  /** El enlace completo, listo para copiar. */
  url: z.url(),
  /** El gimnasio tiene el cobro en línea conectado y encendido (si no, el enlace no cobra). */
  encendido: z.boolean(),
});
export type EnlacePago = z.infer<typeof esquemaEnlacePago>;

// --- Página de pago del socio (/pagar/<código>) -----------------------------------------------

/** Tope de periodos que acepta la ruta; el real lo fija lo que debe el socio (`periodosMaximo`). */
export const PERIODOS_MAXIMOS_COBRO = 120;

/**
 * Lo que ve el socio al abrir su enlace. Sin sesión: lleva solo su nombre de pila y el nombre del
 * gimnasio, nunca su RUT, apellido, correo ni teléfono. `no_disponible` es igual para un código
 * que no existe, uno revocado, un gimnasio sin la función o con el cobro apagado.
 */
export const esquemaEstadoPagina = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('puede_pagar'),
    nombre: z.string(),
    gimnasio: z.string(),
    /** Cuántos periodos puede pagar de una vez: de 1 hasta esto. */
    periodosMaximo: z.number().int().min(1),
    precioPorPeriodo: z.number().int().min(1),
    /** "Renovación pendiente" o "Debe 3 meses". */
    etiqueta: z.string(),
  }),
  z.object({
    tipo: z.literal('al_dia'),
    nombre: z.string(),
    gimnasio: z.string(),
    vencimiento: esquemaFecha,
  }),
  /** Congelado, inactivo o sin plan: tiene que pasar por recepción. */
  z.object({ tipo: z.literal('recepcion'), gimnasio: z.string() }),
  z.object({ tipo: z.literal('no_disponible') }),
]);
export type EstadoPagina = z.infer<typeof esquemaEstadoPagina>;

/** Cuántos periodos quiere pagar. El monto nunca viaja: lo calcula el servidor. */
export const esquemaCrearCobro = z.strictObject({
  periodos: z.number().int().min(1).max(PERIODOS_MAXIMOS_COBRO),
});
export type CrearCobro = z.infer<typeof esquemaCrearCobro>;

/** A dónde mandar al socio para que pague. */
export const esquemaUrlPago = z.object({ urlPago: z.url() });
export type UrlPago = z.infer<typeof esquemaUrlPago>;

/**
 * Cómo va el pago de un socio que vuelve de Mercado Pago. `confirmando` incluye los cobros que
 * el gimnasio tiene que revisar.
 */
export const esquemaEstadoRevision = z.object({
  estado: z.enum(['aplicado', 'confirmando', 'rechazado']),
});
export type EstadoRevision = z.infer<typeof esquemaEstadoRevision>;
