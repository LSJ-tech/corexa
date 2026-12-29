import { z } from 'zod';
import { GRUPOS_RESCATE } from '../asistencia.js';

/** Esquemas de la lista de rescate (diseño 2026-12-25). Nada de RUT, correo ni deuda. */

const socio = { socioId: z.string(), nombre: z.string(), apellido: z.string() };

export const esquemaSocioRescate = z.object({
  ...socio,
  plan: z.string(),
  /** Días sin venir. */
  dias: z.number(),
  grupo: z.enum(GRUPOS_RESCATE),
  /** Solo si se le puede escribir: celular y WhatsApp aceptado con el texto vigente. */
  telefono: z.string().nullable(),
  /** Aceptó WhatsApp, pero con el texto anterior, que no hablaba de dejar de venir. */
  permisoAntiguo: z.boolean(),
});

export const esquemaContactadoRescate = z.object({
  /** Id del contacto. */
  id: z.string(),
  ...socio,
  contactadoPor: z.string(),
  contactadoEn: z.string(),
  /** Día en Chile del primer ingreso posterior al contacto. */
  volvioEl: z.string().nullable(),
  sePuedeDeshacer: z.boolean(),
});

export const esquemaListaRescate = z.object({
  /** Falso si el gimnasio no está registrando ingresos: no se lista a nadie por contactar. */
  confiable: z.boolean(),
  /** Socios con plan que nunca han marcado su ingreso. */
  sinMarcar: z.number(),
  porContactar: z.array(esquemaSocioRescate),
  contactados: z.array(esquemaContactadoRescate),
});

export type SocioRescate = z.infer<typeof esquemaSocioRescate>;
export type ContactadoRescate = z.infer<typeof esquemaContactadoRescate>;
export type ListaRescate = z.infer<typeof esquemaListaRescate>;
