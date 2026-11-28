import { z } from 'zod';
import { ALERTAS_ASISTENCIA, ORIGENES_ASISTENCIA } from '../asistencia.js';
import { ESTADOS_COBRANZA } from './gestion.js';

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

export type Asistencia = z.infer<typeof esquemaAsistencia>;
export type IngresoRegistrado = z.infer<typeof esquemaIngresoRegistrado>;
export type IngresosDeHoy = z.infer<typeof esquemaIngresosDeHoy>;
export type HistorialAsistencia = z.infer<typeof esquemaHistorialAsistencia>;
