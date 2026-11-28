import { z } from 'zod';
import { ALERTAS_ASISTENCIA, ORIGENES_ASISTENCIA } from '../asistencia.js';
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
});

export const esquemaRegistrarIngreso = z.strictObject({
  /** Registrar aunque el socio esté inactivo. */
  confirmarInactivo: z.boolean().default(false),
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

/** El texto completo que leyó la cámara. */
export const esquemaLecturaQr = z.strictObject({ codigo: z.string().max(200) });

export const esquemaRespuestaTablet = z.object({
  resultado: z.enum(['registrado', 'no_registrado']),
  tono: z.enum(['verde', 'ambar', 'gris']),
  mensaje: z.string(),
  repetido: z.boolean(),
});

// --- Código QR del socio ----------------------------------------------------

export const esquemaCodigoSocio = z.object({
  /** Texto que va dentro del QR. */
  contenido: z.string(),
  nombre: z.string(),
  apellido: z.string(),
  gimnasio: z.string(),
  enviadoEn: z.string().nullable(),
});

export const esquemaCodigoEnviado = z.object({ correo: z.enum(ENVIOS_BIENVENIDA) });
export const esquemaCodigosEncolados = z.object({ encolados: z.number() });

export type CodigoSocio = z.infer<typeof esquemaCodigoSocio>;
export type Dispositivo = z.infer<typeof esquemaDispositivo>;
export type RespuestaTablet = z.infer<typeof esquemaRespuestaTablet>;
export type Asistencia = z.infer<typeof esquemaAsistencia>;
export type IngresoRegistrado = z.infer<typeof esquemaIngresoRegistrado>;
export type IngresosDeHoy = z.infer<typeof esquemaIngresosDeHoy>;
export type HistorialAsistencia = z.infer<typeof esquemaHistorialAsistencia>;
