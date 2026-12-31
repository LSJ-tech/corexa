import { z } from 'zod';
import { ALERTAS_ASISTENCIA, ORIGENES_ASISTENCIA } from '../asistencia.js';
import { diferenciaEnDias, hoyEnChile, sumarDias } from '../fechas.js';
import { esquemaFecha, esquemaRut } from './campos.js';
import { ENVIOS_BIENVENIDA, ESTADOS_COBRANZA } from './gestion.js';

/** Esquemas de la asistencia (diseño 2026-11-28). */

const estadoAlIngresar = z.enum([...ESTADOS_COBRANZA, 'sin_plan']);

export const esquemaAsistencia = z.object({
  id: z.string(),
  registradoEn: z.string(),
  /** Día del ingreso en Chile. */
  fecha: z.string(),
  origen: z.enum(ORIGENES_ASISTENCIA),
  estadoCobranza: estadoAlIngresar,
  alerta: z.enum(ALERTAS_ASISTENCIA).nullable(),
  /** Un ingreso anulado se ve en la ficha, pero no cuenta. */
  anulada: z.boolean(),
});

export const esquemaAnularIngreso = z.strictObject({
  motivo: z
    .string()
    .trim()
    .min(1, { error: 'Escribe el motivo.' })
    .max(300, { error: 'El motivo es demasiado largo.' }),
});

/** Un administrador autoriza el ingreso de quien no está habilitado, con su motivo. */
export const esquemaAutorizacionIngreso = z.strictObject({
  motivo: z
    .string()
    .trim()
    .min(3, { error: 'Escribe el motivo.' })
    .max(300, { error: 'El motivo es demasiado largo.' }),
});

export const esquemaRegistrarIngreso = z.strictObject({
  /** Registrar aunque el socio esté inactivo. */
  confirmarInactivo: z.boolean().default(false),
  /** Para quien no está habilitado (deuda, sin plan o inactivo); queda auditado. */
  autorizacion: esquemaAutorizacionIngreso.optional(),
});

export const esquemaIngresoRegistrado = z.object({
  asistencia: esquemaAsistencia,
  /** Ya había un ingreso hace pocos minutos: no se creó otro. */
  repetido: z.boolean(),
});

export const esquemaFiltroHoy = z.strictObject({ alerta: z.enum(['si']).optional() });

export const esquemaIngresosDeHoy = z.object({
  fecha: z.string(),
  ingresos: z.array(
    esquemaAsistencia.extend({ socioId: z.string(), nombre: z.string(), apellido: z.string() }),
  ),
});

export const esquemaHistorialAsistencia = z.object({
  esteMes: z.number(),
  mesAnterior: z.number(),
  ultimos: z.array(esquemaAsistencia),
  /** Días distintos por semana, de la más antigua a la actual. */
  semanas: z.array(z.object({ lunes: z.string(), dias: z.number() })).optional(),
});

// --- Tablets de entrada -----------------------------------------------------

export const esquemaNuevoDispositivo = z.strictObject({
  nombre: z
    .string()
    .trim()
    .min(1, { error: 'Ponle un nombre a la tablet.' })
    .max(60, { error: 'El nombre es demasiado largo.' }),
});

export const esquemaDispositivo = z.object({
  id: z.string(),
  nombre: z.string(),
  creadoEn: z.string(),
  ultimoUsoEn: z.string().nullable(),
  revocadoEn: z.string().nullable(),
});

export const esquemaEstadoTablet = z.object({ gimnasio: z.string() });

/** El código recién creado para activar una tablet: se entrega solo esta vez. */
export const esquemaCodigoActivacion = z.object({ codigo: z.string(), venceEn: z.string() });

/** Como lo leyó la cámara (ya sin el prefijo) o como se escribió, con guion o espacios. */
export const esquemaActivarTablet = z.strictObject({ codigo: z.string().max(40) });

/** El texto completo que leyó la cámara. */
export const esquemaLecturaQr = z.strictObject({ codigo: z.string().max(200) });

export const esquemaRespuestaTablet = z.object({
  /** `no_habilitado`: solo con el bloqueo del ingreso con deuda encendido. */
  resultado: z.enum(['registrado', 'no_registrado', 'no_habilitado']),
  tono: z.enum(['verde', 'ambar', 'gris', 'rojo']),
  mensaje: z.string(),
  repetido: z.boolean(),
});

// --- Cartel de entrada ------------------------------------------------------

export const esquemaMarcarCartel = z.strictObject({ rut: esquemaRut });
export const esquemaRespuestaCartel = z.object({
  mensaje: z.string(),
  /** Con el bloqueo encendido: qué pasó con el ingreso. Opcional para no romper un panel viejo. */
  resultado: z.enum(['registrado', 'no_habilitado']).optional(),
  tono: z.enum(['verde', 'rojo']).optional(),
});
export const esquemaEstadoCartel = z.object({ gimnasio: z.string() });
export const esquemaCartel = z.object({ id: z.string(), codigo: z.string(), creadoEn: z.string() });
export const esquemaCartelActual = z.object({ cartel: esquemaCartel.nullable() });

// --- Código QR del socio ----------------------------------------------------

export const esquemaCodigoSocio = z.object({
  /** Texto que va dentro del QR. */
  contenido: z.string(),
  nombre: z.string(),
  apellido: z.string(),
  gimnasio: z.string(),
  enviadoEn: z.string().nullable(),
  /** `null` con Mi carnet apagado. El valor por defecto tolera a una API anterior. */
  enlaceCarnet: z.string().nullable().default(null),
});

/** Qué se renueva al cambiar el código de un socio con Mi carnet. */
export const ALCANCES_CAMBIO_CODIGO = ['qr', 'qr_y_enlace'] as const;
export type AlcanceCambioCodigo = (typeof ALCANCES_CAMBIO_CODIGO)[number];
/** Sin alcance cambian los dos: es lo que manda un panel abierto desde antes. */
export const esquemaCambiarCodigo = z.object({
  alcance: z.enum(ALCANCES_CAMBIO_CODIGO).default('qr_y_enlace'),
});

export const esquemaCodigoEnviado = z.object({ correo: z.enum(ENVIOS_BIENVENIDA) });
export const esquemaCodigosEncolados = z.object({ encolados: z.number() });

// --- Reportes ---------------------------------------------------------------

export const DIAS_MAXIMOS_REPORTE = 366;
const DIAS_POR_DEFECTO = 30;

/** Rango de un reporte; sin fechas, los últimos 30 días. */
export const esquemaRangoAsistencia = z
  .strictObject({ desde: esquemaFecha.optional(), hasta: esquemaFecha.optional() })
  .transform((rango) => {
    const hasta = rango.hasta ?? hoyEnChile();
    return { desde: rango.desde ?? sumarDias(hasta, 1 - DIAS_POR_DEFECTO), hasta };
  })
  .refine(
    ({ desde, hasta }) => {
      const dias = diferenciaEnDias(hasta, desde);
      return dias >= 0 && dias < DIAS_MAXIMOS_REPORTE;
    },
    { error: 'Elige un rango de fechas de hasta un año.', path: ['desde'] },
  );

const socioDelReporte = { socioId: z.string(), nombre: z.string(), apellido: z.string() };

export const esquemaReporteAsistencia = z.object({
  desde: z.string(),
  hasta: z.string(),
  porDia: z.array(z.object({ fecha: z.string(), ingresos: z.number() })),
  /** Promedio por hora de Chile entre los días con ingresos. */
  porHora: z.array(z.object({ hora: z.number(), promedio: z.number() })),
  frecuencia: z.object({
    promedio: z.number(),
    socios: z.array(z.object({ ...socioDelReporte, visitas: z.number(), ultima: z.string() })),
  }),
  sinVenir: z.array(z.object({ ...socioDelReporte, ultima: z.string().nullable() })),
  conAlerta: z.array(
    z.object({
      ...socioDelReporte,
      id: z.string(),
      registradoEn: z.string(),
      fecha: z.string(),
      alerta: z.enum(ALERTAS_ASISTENCIA),
    }),
  ),
  /** Semanas (de lunes a domingo) en que alguien vino más días de los que cubre su plan. */
  excedieron: z
    .array(
      z.object({
        ...socioDelReporte,
        /** El lunes de esa semana. */
        semana: z.string(),
        dias: z.number(),
        maximo: z.number(),
      }),
    )
    .default([]),
  /** Ingresos según el plan que el socio tenía al entrar; "Sin plan" al final. */
  porPlan: z
    .array(
      z.object({
        planId: z.string().nullable(), // null: sin plan
        plan: z.string(),
        ingresos: z.number(),
        personas: z.number(),
        visitasPorPersona: z.number(),
        /** Activos que hoy tienen el plan y no entraron en el rango; null en "Sin plan". */
        noVinieron: z.number().nullable(),
      }),
    )
    .default([]),
});

export type ReporteAsistencia = z.infer<typeof esquemaReporteAsistencia>;
export type CodigoSocio = z.infer<typeof esquemaCodigoSocio>;
export type Dispositivo = z.infer<typeof esquemaDispositivo>;
export type RespuestaTablet = z.infer<typeof esquemaRespuestaTablet>;
export type CodigoActivacion = z.infer<typeof esquemaCodigoActivacion>;
export type Cartel = z.infer<typeof esquemaCartel>;
export type RespuestaCartel = z.infer<typeof esquemaRespuestaCartel>;
export type Asistencia = z.infer<typeof esquemaAsistencia>;
export type IngresoRegistrado = z.infer<typeof esquemaIngresoRegistrado>;
export type IngresosDeHoy = z.infer<typeof esquemaIngresosDeHoy>;
export type HistorialAsistencia = z.infer<typeof esquemaHistorialAsistencia>;
