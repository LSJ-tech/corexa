import { z } from 'zod';
import { ESTADOS_SUSCRIPCION_COBRO } from '../cobro-automatico.js';
import { esquemaEmail, esquemaFecha } from './campos.js';

/** Cobro automático mensual: lo que se envía y lo que se muestra de la suscripción de un socio. */

/** El correo con que el socio inscribe su tarjeta. Solo va a Mercado Pago. */
export const esquemaInscripcionAutomatica = z.strictObject({ correo: esquemaEmail });
export type InscripcionAutomatica = z.infer<typeof esquemaInscripcionAutomatica>;

/** La suscripción de un socio como la ve el equipo del gimnasio en su ficha. */
export const esquemaCobroAutomaticoSocio = z.object({
  estado: z.enum(ESTADOS_SUSCRIPCION_COBRO),
  /** Lo que se cobra hoy en cada cargo. */
  monto: z.number().int().min(0),
  /** Monto que sube y todavía no rige (hay un aviso en curso). */
  montoNuevo: z.number().int().min(0).nullable(),
  /** Desde qué cargo rige `montoNuevo`. */
  rigeDesde: esquemaFecha.nullable(),
  proximoCargo: esquemaFecha.nullable(),
  /** Corexa tiene un cambio que Mercado Pago todavía no recibió. */
  desalineada: z.boolean(),
  /** Una cancelación de hoy llegaría a Mercado Pago (ver `esquemaEstadoCobroAutomatico`). */
  llegaAMercadoPago: z.boolean().default(true),
  periodoMeses: z.number().int().min(1),
});
export type CobroAutomaticoSocio = z.infer<typeof esquemaCobroAutomaticoSocio>;

/** A dónde mandar al socio a inscribir su tarjeta en Mercado Pago. */
export const esquemaUrlInscripcion = z.object({ urlInscripcion: z.url() });
export type UrlInscripcion = z.infer<typeof esquemaUrlInscripcion>;

/** El socio canceló su cobro automático (también si ya no tenía uno). */
export const esquemaCobroCancelado = z.object({ cancelado: z.literal(true) });
export type CobroCancelado = z.infer<typeof esquemaCobroCancelado>;

/** El cuerpo de la cancelación va vacío: se acepta `{}` o nada (Fastify entrega `null` sin cuerpo). */
export const esquemaCancelarAutomatico = z.strictObject({}).nullish();

/** El interruptor del cobro automático de un gimnasio. */
export const esquemaEstadoCobroAutomatico = z.object({
  /** El plan del gimnasio incluye la función `cobro_automatico`. */
  incluida: z.boolean(),
  /** Los socios pueden inscribirse. Solo se enciende con el cobro en línea encendido. */
  encendido: z.boolean(),
  /**
   * Cuántos cobros automáticos hay en curso (activos o pausados). Si el interruptor quedó apagado
   * sin que el administrador lo apagara (la cuenta perdió el permiso, el plan perdió la función),
   * esto permite ofrecerle cancelarlos. El valor por defecto deja desplegar el panel antes que la API.
   */
  vivos: z.number().int().min(0).default(0),
  /**
   * Inscripciones sin terminar que ya existen en Mercado Pago. No cobran todavía, pero impiden
   * desconectar la cuenta: sin ellas a la vista el administrador no tendría cómo seguir.
   */
  sinTerminar: z.number().int().min(0).default(0),
  /**
   * Corexa puede hablar hoy con Mercado Pago en nombre del gimnasio (la cuenta sigue conectada y
   * su token sirve). Si no, una cancelación queda guardada en Corexa pero no llega a Mercado Pago
   * hasta que el gimnasio reconecte su cuenta, y allá pueden seguir cobrando.
   */
  llegaAMercadoPago: z.boolean().default(true),
});
export type EstadoCobroAutomatico = z.infer<typeof esquemaEstadoCobroAutomatico>;

/** Cuántos cobros automáticos hay en curso (activos o pausados) en un gimnasio. */
export const esquemaCobrosAutomaticosVivos = z.object({
  vivos: z.number().int().min(0).default(0),
});
export type CobrosAutomaticosVivos = z.infer<typeof esquemaCobrosAutomaticosVivos>;

/**
 * Qué pasó con la invitación al cobro automático que recepción manda por correo. Solo `enviada` y
 * `fallida` salen con 200; las demás son un 409 en la ficha y un aviso dentro del alta del socio.
 */
export const RESULTADOS_INVITACION = [
  'enviada',
  'fallida',
  'ya_enviada_hoy',
  'no_disponible',
  'sin_correo',
] as const;
export const esquemaResultadoInvitacion = z.enum(RESULTADOS_INVITACION);
export type ResultadoInvitacion = z.infer<typeof esquemaResultadoInvitacion>;

/** La respuesta de "Enviar invitación al cobro automático" en la ficha. */
export const esquemaRespuestaInvitacion = z.object({ resultado: esquemaResultadoInvitacion });
export type RespuestaInvitacion = z.infer<typeof esquemaRespuestaInvitacion>;

/** Si el gimnasio ofrece hoy el cobro automático (lo que decide si "Nuevo socio" ofrece invitar). */
export const esquemaInvitacionDisponible = z.object({ disponible: z.boolean() });
export type InvitacionDisponible = z.infer<typeof esquemaInvitacionDisponible>;
