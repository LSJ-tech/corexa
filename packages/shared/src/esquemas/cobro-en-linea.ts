import { z } from 'zod';
import { esquemaFecha } from './campos.js';
import { esquemaEstadoCobroAutomatico } from './cobro-automatico.js';

/** Cobro en línea con Mercado Pago: conectar la cuenta del gimnasio y encender el cobro. */

export const esquemaEstadoCobroEnLinea = z.object({
  /** El plan del gimnasio incluye la función (aunque el servicio no esté habilitado). */
  incluida: z.boolean(),
  /** El plan del gimnasio incluye la función y el servicio está configurado. */
  disponible: z.boolean(),
  /** Hay una cuenta de Mercado Pago conectada. */
  conectada: z.boolean(),
  /** Los socios pueden pagar en línea. Solo se enciende con la cuenta conectada. */
  encendido: z.boolean(),
  conectadaEn: z.iso.datetime().nullable(),
});
export type EstadoCobroEnLinea = z.infer<typeof esquemaEstadoCobroEnLinea>;

/**
 * Lo que lee la tarjeta "Cobro en línea" de Configuración: el estado de la cuenta y, aparte, el
 * del cobro automático (si el plan lo incluye y si el interruptor está encendido).
 */
export const esquemaEstadoConfiguracionCobro = esquemaEstadoCobroEnLinea.extend({
  automatico: esquemaEstadoCobroAutomatico.default({
    incluida: false,
    encendido: false,
    vivos: 0,
    sinTerminar: 0,
    llegaAMercadoPago: true,
  }),
});
export type EstadoConfiguracionCobro = z.infer<typeof esquemaEstadoConfiguracionCobro>;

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
 * Lo que la página pública dice del cobro automático. `disponible`: puede inscribirse (`desde` es
 * el vencimiento desde el que se cobra); `activo`: ya está inscrito; `ponte_al_dia`: debe más de
 * un periodo y primero tiene que ponerse al día. Cuando no aplica, el campo es `null`.
 */
export const esquemaAutomaticoActivo = z.object({
  tipo: z.literal('activo'),
  monto: z.number().int().min(1),
  proximoCargo: esquemaFecha.nullable(),
  /**
   * Cancelar desde aquí le llega a Mercado Pago. Si no (el gimnasio perdió el acceso a su cuenta),
   * se le dice al socio que también puede cancelar dentro de su cuenta de Mercado Pago.
   */
  llegaAMercadoPago: z.boolean().default(true),
});
export type AutomaticoActivo = z.infer<typeof esquemaAutomaticoActivo>;

export const esquemaAutomaticoPagina = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('disponible'),
    monto: z.number().int().min(1),
    periodoMeses: z.number().int().min(1),
    desde: esquemaFecha,
  }),
  esquemaAutomaticoActivo,
  z.object({ tipo: z.literal('ponte_al_dia') }),
]);
export type AutomaticoPagina = z.infer<typeof esquemaAutomaticoPagina>;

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
    /** "Renovación pendiente" o "Debes 3 meses". */
    etiqueta: z.string(),
    /** `null` cuando el cobro automático no aplica. */
    automatico: esquemaAutomaticoPagina.nullable(),
  }),
  z.object({
    tipo: z.literal('al_dia'),
    nombre: z.string(),
    gimnasio: z.string(),
    vencimiento: esquemaFecha,
    /** `null` cuando el cobro automático no aplica. */
    automatico: esquemaAutomaticoPagina.nullable(),
  }),
  /**
   * Hoy no puede pagar por aquí (el gimnasio ya no ofrece el pago en línea o el cobro automático,
   * o el socio pasa por recepción) pero tiene un cobro automático en curso: solo puede cancelarlo.
   * El socio puede cancelar sin pedir permiso a nadie, también en este estado.
   */
  z.object({
    tipo: z.literal('solo_cancelar'),
    nombre: z.string(),
    gimnasio: z.string(),
    automatico: esquemaAutomaticoActivo,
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
 * Lo que manda la página de vuelta: el número de pago que trae su dirección, si trae uno. No se
 * le cree: la API lo consulta y lo ignora si no es de ese cobro.
 */
export const esquemaRevisarPago = z.strictObject({
  pagoProveedorId: z.string().max(64).optional(),
});
export type RevisarPago = z.infer<typeof esquemaRevisarPago>;

/**
 * Cómo va el pago de un socio que vuelve de Mercado Pago. `confirmando` incluye los cobros que
 * el gimnasio tiene que revisar.
 */
export const esquemaEstadoRevision = z.object({
  estado: z.enum(['aplicado', 'confirmando', 'rechazado']),
});
export type EstadoRevision = z.infer<typeof esquemaEstadoRevision>;

/**
 * Cómo va la inscripción al cobro automático de un socio que vuelve de Mercado Pago. `confirmando`:
 * Mercado Pago todavía no dice que la autorizó (puede tardar unos segundos); `no_activado`: no hay
 * una inscripción en curso ni activa.
 */
export const esquemaEstadoInscripcion = z.object({
  estado: z.enum(['activado', 'confirmando', 'no_activado']),
});
export type EstadoInscripcion = z.infer<typeof esquemaEstadoInscripcion>;

// --- Cobros por revisar (panel) ---------------------------------------------------------------

export const ESTADOS_COBRO = [
  'creado',
  'aplicado',
  'rechazado',
  'vencido',
  'por_revisar',
  'resuelto',
] as const;
export type EstadoCobro = (typeof ESTADOS_COBRO)[number];

/**
 * Los estados en que todavía tiene sentido preguntarle a Mercado Pago por un cobro. Un cobro
 * `por_revisar` o `resuelto` ya lo decide una persona.
 */
export const ESTADOS_COBRO_CONSULTABLES: readonly EstadoCobro[] = [
  'creado',
  'aplicado',
  'rechazado',
  'vencido',
];

/**
 * Los motivos fijos por los que un cobro queda por revisar. El servidor guarda estos textos tal
 * cual y el panel los explica; además puede guardar el mensaje con que se rechazó el registro
 * del pago.
 */
export const MOTIVOS_COBRO = {
  monto: 'monto distinto',
  moneda: 'moneda distinta',
  cuenta: 'otra cuenta',
  cambio: 'ya cambió el vencimiento',
  /** Segundo pago aprobado de un cobro ya aplicado: el cobro conserva el número del primero. */
  repetido: 'pago repetido',
  devuelto: 'devolución en Mercado Pago',
  contracargo: 'contracargo',
  /** Cargo automático por un monto que no es el que corresponde cobrar. */
  montoNoCorresponde: 'monto que no corresponde',
  /** Cargo automático de una suscripción que ya se canceló. */
  suscripcionCancelada: 'cobro automático cancelado',
  /** Cargo automático que no cae en el periodo que vence. */
  fueraDeFecha: 'cargo fuera de fecha',
  /** Cargo automático de un socio que debe más de un periodo. */
  debeVarios: 'debe más de un periodo',
  /** Segundo pago aprobado del mismo cargo automático: el primero ya movió el vencimiento. */
  cargoRepetido: 'cargo repetido del periodo',
} as const;
export type MotivoCobro = (typeof MOTIVOS_COBRO)[keyof typeof MOTIVOS_COBRO];

/**
 * Un cobro como lo ve el equipo del gimnasio. De Mercado Pago solo sale el número de operación:
 * ni preferencia, ni dirección de pago, ni cuenta, ni tokens.
 */
export const esquemaCobroEnLinea = z.object({
  id: z.uuid(),
  socio: z.object({
    id: z.uuid(),
    nombre: z.string(),
    apellido: z.string(),
    /** Se eliminaron sus datos: no hay ficha que abrir. */
    eliminado: z.boolean(),
  }),
  monto: z.number().int(),
  periodos: z.number().int(),
  creadoEn: z.iso.datetime(),
  estado: z.enum(ESTADOS_COBRO),
  motivo: z.string().nullable(),
  numeroOperacion: z.string().nullable(),
  /** Lo cobró una suscripción de cobro automático, no un pago por el enlace. */
  automatico: z.boolean().default(false),
  /** Lo que escribió quien lo marcó como resuelto. */
  nota: z.string().nullable(),
  resueltoPor: z.string().nullable(),
  resueltoEn: z.iso.datetime().nullable(),
});
export type CobroEnLinea = z.infer<typeof esquemaCobroEnLinea>;

/** Sin `estado`: lo que hay por revisar y todo lo de los últimos 30 días. */
export const esquemaFiltroCobros = z.strictObject({ estado: z.enum(ESTADOS_COBRO).optional() });

export const esquemaListaCobros = z.object({ cobros: z.array(esquemaCobroEnLinea) });

export const esquemaRespuestaCobro = z.object({ cobro: esquemaCobroEnLinea });

/** `visible`: si el menú muestra la entrada (plan con la función, o queda algo por revisar). */
export const esquemaTotalCobrosPorRevisar = z.object({
  total: z.number().int().min(0),
  visible: z.boolean(),
});
export type TotalCobrosPorRevisar = z.infer<typeof esquemaTotalCobrosPorRevisar>;

export const esquemaResolverCobro = z.strictObject({
  nota: z
    .string({ error: 'Cuenta qué hiciste con este cobro.' })
    .trim()
    .min(10, { error: 'Cuenta qué hiciste, con al menos 10 letras.' })
    .max(300, { error: 'La nota es demasiado larga (máximo 300 letras).' }),
});
export type ResolverCobro = z.infer<typeof esquemaResolverCobro>;
