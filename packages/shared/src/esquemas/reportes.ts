import { z } from 'zod';
import { hoyEnChile, type FechaISO } from '../fechas.js';
import { sumarMeses } from '../periodos.js';

/** Informe del mes (diseño 2026-12-29). Un mes se escribe `AAAA-MM`. */

const PRIMER_MES = '2020-01';
/** Cuántos meses ofrece la página, el actual incluido. */
const MESES_OFRECIDOS = 24;

const mesDe = (fecha: FechaISO): string => fecha.slice(0, 7);

export const esquemaMesInforme = z.strictObject({
  mes: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: 'Elige un mes válido.' })
    // Escritos `AAAA-MM`, el orden del texto es el de los meses.
    .refine((mes) => mes >= PRIMER_MES && mes <= mesDe(hoyEnChile()), {
      error: 'Elige un mes que ya haya empezado.',
    }),
});

/** Los meses que se pueden elegir, del actual al más antiguo. */
export function mesesDeInforme(hoy: FechaISO): string[] {
  return Array.from({ length: MESES_OFRECIDOS }, (_, i) => mesDe(sumarMeses(hoy, -i)));
}

const mesConMonto = z.object({ mes: z.string(), monto: z.number() });

/** Totales de un mes para la página Reportes. Nunca lleva nombres ni datos de una persona. */
export const esquemaReporteMes = z.object({
  /** Primer día del mes elegido. */
  mes: z.string(),
  desde: z.string(),
  hasta: z.string(),
  hoy: z.string(),
  enCurso: z.boolean(),
  cobrado: z.object({
    monto: z.number(),
    pagos: z.number(),
    anulados: z.number(),
    anterior: z.number(),
    variacion: z.number().nullable(),
  }),
  /** Seis meses; el último es el elegido. */
  porMes: z.array(mesConMonto),
  porMedio: z.array(z.object({ medio: z.string(), monto: z.number() })),
  porPlan: z.array(z.object({ plan: z.string(), pagos: z.number(), monto: z.number() })),
  /** Los de hoy, salvo `nuevos`, que son los del mes. */
  socios: z.object({
    activos: z.number(),
    alDia: z.number(),
    porVencer: z.number(),
    vencidos: z.number(),
    morosos: z.number(),
    nuevos: z.number(),
  }),
  /** Lo que se debe hoy. */
  porCobrar: z.object({ socios: z.number(), total: z.number() }),
  /** Null si el gimnasio no registraba ingresos hasta el fin del período. */
  asistencia: z
    .object({
      ingresos: z.number(),
      promedioPorDia: z.number(),
      porHora: z.array(z.object({ hora: z.number(), promedio: z.number() })),
      /** De 1 (lunes) a 7 (domingo). */
      porDiaSemana: z.array(z.object({ dia: z.number(), promedio: z.number() })),
      sinVenir: z.number(),
      /** Solo los planes con ingresos, según el que el socio tenía al entrar. */
      porPlan: z.array(z.object({ plan: z.string(), ingresos: z.number() })).default([]),
    })
    .nullable(),
});
export type ReporteMes = z.infer<typeof esquemaReporteMes>;
