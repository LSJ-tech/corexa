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
