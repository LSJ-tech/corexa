import { z } from 'zod';
import { PROBLEMAS_WHATSAPP } from '../whatsapp.js';
import { FUNCIONES_PLAN } from '../funciones.js';
import { ESTADOS_SUSCRIPCION, TIPOS_AVISO_COREXA } from '../suscripciones.js';
import { esquemaEmail, esquemaFecha, esquemaPesos } from './campos.js';
import { esquemaGimnasio } from './gestion.js';

/**
 * Esquemas de la plataforma comercial (diseño 2026-12-02): planes, suscripciones de los
 * gimnasios y sus pagos por transferencia. Solo los usa el superadmin. Los de entrada son
 * estrictos. Ninguna respuesta lleva datos personales de socios ni montos de los gimnasios:
 * solo cantidades y lo que el gimnasio le paga a la plataforma.
 */

const texto = (minimo: number, maximo: number, campo: string) =>
  z
    .string()
    .trim()
    .min(minimo, { error: `${campo} es obligatorio.` })
    .max(maximo, { error: `${campo} es demasiado largo.` });

const id = z.uuid({ error: 'Identificador inválido.' });
const textoOpcional = (maximo: number, campo: string) =>
  z
    .string()
    .trim()
    .max(maximo, { error: `${campo} es demasiado largo.` })
    .transform((valor) => (valor === '' ? null : valor))
    .nullable();

export const MESES_MAXIMOS_POR_PAGO = 24;
export const TOPE_SOCIOS_MAXIMO = 100_000;

// --- Planes comerciales -----------------------------------------------------

export const esquemaPlanComercial = z.object({
  id: z.string(),
  nombre: z.string(),
  precioMensual: z.number(),
  /** Máximo de socios activos del plan. Hoy solo informa; no bloquea. */
  topeSocios: z.number().nullable(),
  activo: z.boolean(),
  /** Funciones extra que incluye (plan Pro). Vacío en el plan Básico. */
  funciones: z.array(z.enum(FUNCIONES_PLAN)),
  /** Gimnasios que lo tienen contratado. */
  gimnasios: z.number(),
});
export type PlanComercial = z.infer<typeof esquemaPlanComercial>;

/**
 * El cobro automático cobra por Mercado Pago: sin el cobro en línea no tiene dónde funcionar. Se
 * exige aquí para que ningún plan quede con una sola de las dos (la base no lo comprueba).
 */
export const MENSAJE_AUTOMATICO_SIN_EN_LINEA =
  'El cobro automático necesita el cobro en línea: incluye también el cobro en línea.';

const esquemaFunciones = z
  .array(z.enum(FUNCIONES_PLAN, { error: 'Función desconocida.' }))
  .transform((funciones) => [...new Set(funciones)])
  .refine(
    (funciones) => !funciones.includes('cobro_automatico') || funciones.includes('cobro_en_linea'),
    {
      error: MENSAJE_AUTOMATICO_SIN_EN_LINEA,
    },
  );

export const esquemaCrearPlanComercial = z.strictObject({
  nombre: texto(2, 60, 'El nombre'),
  precioMensual: esquemaPesos.min(1, { error: 'El precio debe ser mayor que 0.' }),
  topeSocios: z
    .number({ error: 'Ingresa el tope de socios.' })
    .int({ error: 'El tope debe ser un número entero.' })
    .min(1, { error: 'El tope debe ser mayor que 0.' })
    .max(TOPE_SOCIOS_MAXIMO, { error: 'El tope es demasiado grande.' })
    .nullable(),
  /** Sin la lista, el plan no incluye funciones extra (Básico). */
  funciones: esquemaFunciones.default([]),
});
export type DatosCrearPlanComercial = z.infer<typeof esquemaCrearPlanComercial>;

export const esquemaEditarPlanComercial = esquemaCrearPlanComercial.extend({
  activo: z.boolean(),
  /** Sin la lista, las funciones del plan no cambian. */
  funciones: esquemaFunciones.optional(),
});
export type DatosEditarPlanComercial = z.infer<typeof esquemaEditarPlanComercial>;

// --- Suscripción de un gimnasio ---------------------------------------------

export const esquemaDatosSuscripcion = z.strictObject({
  planId: id,
  /** Nulo = el precio del plan. Si es otro, hay que decir por qué (descuento, fundador, referido). */
  precioMensual: esquemaPesos.nullable(),
  motivoPrecio: textoOpcional(200, 'El motivo'),
  pruebaHasta: esquemaFecha.nullable(),
  /**
   * Desde cuándo usa COREXA. Sin el campo: al asignar el plan es hoy, y al editar no cambia.
   * Nulo es válido para los gimnasios que ya existían.
   */
  inicio: esquemaFecha.nullable().optional(),
  /**
   * Día del mes en que vence cada mensualidad (1 a 31: del 29 al 31 se ajusta al fin de mes).
   * Sin el campo: al asignar el plan es el de la plataforma, y al editar no cambia.
   */
  diaCobro: z
    .number({ error: 'Ingresa el día de cobro.' })
    .int({ error: 'El día de cobro debe ser un número entero.' })
    .min(1, { error: 'El día de cobro va del 1 al 31.' })
    .max(31, { error: 'El día de cobro va del 1 al 31.' })
    .optional(),
  referidoPorId: id.nullable(),
  notas: textoOpcional(500, 'Las notas'),
});
export type DatosSuscripcion = z.infer<typeof esquemaDatosSuscripcion>;

export const esquemaMotivo = z.strictObject({ motivo: texto(3, 300, 'El motivo') });
export const esquemaSinCuerpo = z.strictObject({});

export const esquemaSuscripcion = z.object({
  plan: z.object({
    id: z.string(),
    nombre: z.string(),
    precioMensual: z.number(),
    topeSocios: z.number().nullable(),
  }),
  precioMensual: z.number(),
  motivoPrecio: z.string().nullable(),
  pruebaHasta: z.string().nullable(),
  vigenteHasta: z.string().nullable(),
  /** Desde cuándo usa COREXA (nulo en los gimnasios que ya existían). */
  inicio: z.string().nullable(),
  diaCobro: z.number().nullable(),
  estado: z.enum(ESTADOS_SUSCRIPCION),
  diasDeAtraso: z.number(),
  corresponderiaSuspender: z.boolean(),
  suspendidaEn: z.string().nullable(),
  motivoSuspension: z.string().nullable(),
  canceladaEn: z.string().nullable(),
  motivoCancelacion: z.string().nullable(),
  referidoPor: z.object({ id: z.string(), nombre: z.string() }).nullable(),
  notas: z.string().nullable(),
});
export type Suscripcion = z.infer<typeof esquemaSuscripcion>;

// --- Pagos de la suscripción ------------------------------------------------

export const esquemaRegistrarPagoSuscripcion = z.strictObject({
  meses: z
    .number({ error: 'Ingresa cuántos meses cubre el pago.' })
    .int({ error: 'Los meses deben ser un número entero.' })
    .min(1, { error: 'Debe cubrir al menos 1 mes.' })
    .max(MESES_MAXIMOS_POR_PAGO, {
      error: `Un pago no puede cubrir más de ${String(MESES_MAXIMOS_POR_PAGO)} meses.`,
    }),
  /** Nulo = meses × el precio mensual acordado. */
  monto: esquemaPesos.nullable(),
  fechaPago: esquemaFecha,
  referencia: textoOpcional(120, 'La referencia'),
  documento: textoOpcional(60, 'El documento'),
  claveEnvio: id.optional(),
});
export type DatosRegistrarPagoSuscripcion = z.infer<typeof esquemaRegistrarPagoSuscripcion>;

/** Una mensualidad mueve la vigencia; un cambio de plan es solo un ingreso y no la mueve. */
export const TIPOS_PAGO_SUSCRIPCION = ['mensualidad', 'cambio_plan'] as const;

export const esquemaPagoSuscripcion = z.object({
  id: z.string(),
  tipo: z.enum(TIPOS_PAGO_SUSCRIPCION),
  monto: z.number(),
  meses: z.number(),
  fechaPago: z.string(),
  referencia: z.string().nullable(),
  documento: z.string().nullable(),
  vencimientoAnterior: z.string().nullable(),
  vigenteHasta: z.string(),
  anulado: z.boolean(),
  motivoAnulacion: z.string().nullable(),
  anuladoEn: z.string().nullable(),
  creadoEn: z.string(),
  /** Pagado por el gimnasio en línea: no lo registró ninguna persona. */
  enLinea: z.boolean().default(false),
  /**
   * El plan al que vuelve el gimnasio si se anula este pago (el que tenía antes de un cambio de
   * plan), y si ese plan incluye el cobro automático. `null` si anularlo no cambia el plan.
   */
  devuelvePlan: z
    .object({ nombre: z.string(), cobroAutomatico: z.boolean() })
    .nullable()
    .default(null),
});
export type PagoSuscripcion = z.infer<typeof esquemaPagoSuscripcion>;

// --- Pedir el plan Pro --------------------------------------------------------

const esquemaCobroPro = z.object({
  tipo: z.enum(['diferencia', 'mensualidad', 'sin_cobro']),
  monto: z.number(),
  meses: z.number(),
  dias: z.number(),
});

/** El Pro que se le ofrece a un gimnasio en Básico y lo que pagaría hoy por pasarse. */
export const esquemaOfertaPro = z.object({
  planId: z.string(),
  nombre: z.string(),
  precioMensual: z.number(),
  cobro: esquemaCobroPro,
});
export type OfertaPro = z.infer<typeof esquemaOfertaPro>;

export const ESTADOS_SOLICITUD_PLAN = ['pendiente', 'confirmada', 'rechazada'] as const;

/** Una solicitud de cambio de plan: el monto queda fijado al pedir. */
export const esquemaSolicitudPlan = z.object({
  id: z.string(),
  planNombre: z.string(),
  precioMensual: z.number(),
  tipo: z.enum(['diferencia', 'mensualidad', 'sin_cobro']),
  monto: z.number(),
  meses: z.number(),
  dias: z.number(),
  fechaPago: z.string().nullable(),
  referencia: z.string().nullable(),
  estado: z.enum(ESTADOS_SOLICITUD_PLAN),
  motivoRechazo: z.string().nullable(),
  creadoEn: z.string(),
});
export type SolicitudPlan = z.infer<typeof esquemaSolicitudPlan>;

/** La API exige `fechaPago` cuando el monto es mayor que 0 (no se revisa aquí). */
export const esquemaPedirPro = z.strictObject({
  fechaPago: esquemaFecha.nullable(),
  referencia: textoOpcional(120, 'La referencia'),
});
export type DatosPedirPro = z.infer<typeof esquemaPedirPro>;

export const esquemaConfirmarSolicitudPlan = z.strictObject({
  monto: esquemaPesos,
  precioMensual: esquemaPesos.min(1, { error: 'El precio debe ser mayor que 0.' }),
  motivoPrecio: textoOpcional(200, 'El motivo'),
  documento: textoOpcional(60, 'El documento'),
});
export type DatosConfirmarSolicitudPlan = z.infer<typeof esquemaConfirmarSolicitudPlan>;

// --- Panel de la plataforma -------------------------------------------------

export const esquemaUsoGimnasio = z.object({
  sociosTotal: z.number(),
  sociosActivos: z.number(),
  alDia: z.number(),
  porVencer: z.number(),
  vencidos: z.number(),
  morosos: z.number(),
  congelados: z.number(),
  planesActivos: z.number(),
  conCorreo: z.number(),
  pagos: z.number(),
  ultimoPago: z.string().nullable(),
  ultimaAsistencia: z.string().nullable(),
  asistencias30d: z.number(),
  adminUltimoLogin: z.string().nullable(),
  adminCambioPassword: z.boolean(),
  dispositivosActivos: z.number(),
  cartelesActivos: z.number(),
});

export const esquemaAlerta = z.object({
  clave: z.string(),
  gravedad: z.enum(['alta', 'media', 'baja']),
  mensaje: z.string(),
});

export const esquemaPasoPuestaEnMarcha = z.object({
  clave: z.string(),
  etiqueta: z.string(),
  cumplido: z.boolean(),
});

/** Lo que un gimnasio avisó que transfirió y espera confirmación. */
export const esquemaAvisoPagoPendiente = z.object({
  id: z.string(),
  fechaPago: z.string(),
  monto: z.number(),
  meses: z.number(),
  referencia: z.string().nullable(),
  creadoEn: z.string(),
});
export type AvisoPagoPendiente = z.infer<typeof esquemaAvisoPagoPendiente>;

export const esquemaFilaPlataforma = z.object({
  gimnasio: esquemaGimnasio,
  suscripcion: esquemaSuscripcion.nullable(),
  aviso: esquemaAvisoPagoPendiente.nullable(),
  /** Solo la solicitud de plan pendiente. */
  solicitudPlan: esquemaSolicitudPlan.nullable(),
  uso: esquemaUsoGimnasio,
  pasos: z.array(esquemaPasoPuestaEnMarcha),
  diasSinActividad: z.number().nullable(),
  alertas: z.array(esquemaAlerta),
});
export type FilaPlataforma = z.infer<typeof esquemaFilaPlataforma>;

const esquemaMontoYCantidad = z.object({ cantidad: z.number(), monto: z.number() });

export const esquemaResumenPlataforma = z.object({
  hoy: z.string(),
  totales: z.object({
    gimnasiosActivos: z.number(),
    gimnasiosTotal: z.number(),
    /** Socios activos en todos los gimnasios activos. Una cantidad, no datos de personas. */
    sociosActivos: z.number(),
    /** Lo que pagan por mes los gimnasios que están pagando (activa, por vencer o vencida). */
    recurrenteMensual: z.number(),
    /** Mensualidades que vencen entre hoy y fin de mes. */
    porCobrarEsteMes: esquemaMontoYCantidad,
    /** Mensualidades ya vencidas que siguen sin pagarse. */
    atrasadas: esquemaMontoYCantidad,
    enPrueba: z.number(),
    sinPago: z.number(),
    suspendidos: z.number(),
    requierenAtencion: z.number(),
    /** Gimnasios que avisaron una transferencia y falta confirmarla. */
    avisosPorConfirmar: z.number(),
    /** Gimnasios que pidieron pasar al Pro y falta confirmarlo. */
    solicitudesPlanPorConfirmar: z.number(),
  }),
  planes: z.array(esquemaPlanComercial),
  filas: z.array(esquemaFilaPlataforma),
});
export type ResumenPlataforma = z.infer<typeof esquemaResumenPlataforma>;

export const esquemaDetalleGimnasioPlataforma = z.object({
  fila: esquemaFilaPlataforma,
  administrador: z.object({
    nombre: z.string(),
    email: z.string(),
    ultimoLogin: z.string().nullable(),
  }),
  pagos: z.array(esquemaPagoSuscripcion),
  /** Gimnasios que este recomendó. */
  referidos: z.array(z.object({ id: z.string(), nombre: z.string() })),
  /** El último correo de vencimiento que salió a sus administradores. */
  ultimoAviso: z
    .object({ tipo: z.enum(TIPOS_AVISO_COREXA), enviadoEn: z.string() })
    .nullable()
    .default(null),
  /** El WhatsApp del gimnasio: nunca su número ni sus claves. Nulo con una API anterior. */
  whatsapp: z
    .object({
      conectado: z.boolean(),
      encendido: z.boolean(),
      problema: z.enum(PROBLEMAS_WHATSAPP).nullable(),
    })
    .nullable()
    .default(null),
});
export type DetalleGimnasioPlataforma = z.infer<typeof esquemaDetalleGimnasioPlataforma>;

// --- Datos para transferir (los edita el superadmin; los ve cada gimnasio) ---

export const esquemaAjustesPlataforma = z.object({
  datosTransferencia: z.string().nullable(),
  /** Quién presta el servicio (nombre, RUT, domicilio y correo): sale en los términos de uso. */
  datosProveedor: z.string().nullable(),
  /** Día del mes en que vence la mensualidad de los gimnasios nuevos. */
  diaCobro: z.number(),
  /** Si salen los correos a los gimnasios antes de que venza su mensualidad. */
  avisosVencimiento: z.boolean().default(false),
  /** A quién alertar de las fallas; solo lo ve el superadmin. */
  correoAlertas: z.string().nullable().default(null),
});

/** Se edita uno o varios; lo que no viene no cambia. `correoAlertas: null` lo quita. */
export const esquemaEditarAjustes = z
  .strictObject({
    datosTransferencia: texto(1, 1000, 'Los datos para transferir').optional(),
    datosProveedor: texto(1, 1000, 'Los datos del proveedor').optional(),
    diaCobro: z
      .number({ error: 'Ingresa el día de cobro.' })
      .int({ error: 'El día de cobro debe ser un número entero.' })
      .min(1, { error: 'El día de cobro va del 1 al 28.' })
      .max(28, { error: 'El día de cobro va del 1 al 28.' })
      .optional(),
    avisosVencimiento: z.boolean().optional(),
    correoAlertas: esquemaEmail.nullable().optional(),
  })
  .refine(
    (v) =>
      v.datosTransferencia !== undefined ||
      v.datosProveedor !== undefined ||
      v.diaCobro !== undefined ||
      v.avisosVencimiento !== undefined ||
      v.correoAlertas !== undefined,
    { error: 'No hay nada que guardar.' },
  );

// --- Aviso "ya transferí" (lo envía el administrador del gimnasio) ---

export const esquemaEnviarAvisoPago = z.strictObject({
  fechaPago: esquemaFecha,
  monto: esquemaPesos.min(1, { error: 'Ingresa el monto que transferiste.' }),
  meses: z
    .number({ error: 'Ingresa cuántos meses cubre el pago.' })
    .int({ error: 'Los meses deben ser un número entero.' })
    .min(1, { error: 'Debe cubrir al menos 1 mes.' })
    .max(MESES_MAXIMOS_POR_PAGO, {
      error: `Un pago no puede cubrir más de ${String(MESES_MAXIMOS_POR_PAGO)} meses.`,
    }),
  referencia: textoOpcional(120, 'La referencia'),
});
export type DatosEnviarAvisoPago = z.infer<typeof esquemaEnviarAvisoPago>;

export const ESTADOS_AVISO_PAGO = ['pendiente', 'confirmado', 'rechazado'] as const;

export const esquemaAvisoDelGimnasio = z.object({
  id: z.string(),
  fechaPago: z.string(),
  monto: z.number(),
  meses: z.number(),
  referencia: z.string().nullable(),
  estado: z.enum(ESTADOS_AVISO_PAGO),
  motivoRechazo: z.string().nullable(),
  creadoEn: z.string(),
});
export type AvisoDelGimnasio = z.infer<typeof esquemaAvisoDelGimnasio>;

/**
 * Lo que ve el administrador del gimnasio de su propia suscripción. Sin notas internas, sin el
 * motivo del precio ni quién lo recomendó, y sin los motivos de una suspensión.
 */
export const esquemaMiSuscripcion = z.object({
  hoy: z.string(),
  suscripcion: z
    .object({
      plan: z.object({
        nombre: z.string(),
        precioMensual: z.number(),
        topeSocios: z.number().nullable(),
        /** Lo que incluye el plan además de lo básico (por ejemplo, `cobro_en_linea` en el Pro). */
        funciones: z.array(z.enum(FUNCIONES_PLAN)),
      }),
      precioMensual: z.number(),
      pruebaHasta: z.string().nullable(),
      vigenteHasta: z.string().nullable(),
      estado: z.enum(ESTADOS_SUSCRIPCION),
      diasDeAtraso: z.number(),
      /** Lo que cuesta el próximo pago de 1 mes y hasta cuándo cubre. Nulo si está cancelada o suspendida. */
      proximoPago: z.object({ monto: z.number(), cubreHasta: z.string() }).nullable(),
    })
    .nullable(),
  pagos: z.array(
    z.object({
      id: z.string(),
      monto: z.number(),
      meses: z.number(),
      tipo: z.enum(TIPOS_PAGO_SUSCRIPCION),
      fechaPago: z.string(),
      vigenteHasta: z.string(),
      enLinea: z.boolean().default(false),
    }),
  ),
  /** El botón "Pagar con Mercado Pago": si hoy se puede pagar en línea. */
  pagoEnLinea: z
    .object({
      puede: z.boolean(),
      /** Hay un pago por revisar: no se puede pagar de nuevo hasta que se resuelva. */
      enRevision: z.boolean(),
    })
    .default({ puede: false, enRevision: false }),
  /** El Pro que puede pedir. Nulo si no corresponde ofrecerlo (ya está en Pro, sin pagos en línea, etc.). */
  ofertaPro: esquemaOfertaPro.nullable(),
  /** La última solicitud de plan que hizo, en cualquier estado. */
  solicitudPlan: esquemaSolicitudPlan.nullable(),
  /** Los últimos avisos, del más reciente al más antiguo. */
  avisos: z.array(esquemaAvisoDelGimnasio),
  datosTransferencia: z.string().nullable(),
});
export type MiSuscripcion = z.infer<typeof esquemaMiSuscripcion>;
export type AjustesPlataforma = z.infer<typeof esquemaAjustesPlataforma>;
