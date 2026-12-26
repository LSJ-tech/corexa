import { z } from 'zod';
import { esCelular } from '../telefono.js';
import { PROBLEMAS_WHATSAPP } from '../whatsapp.js';
import { esquemaTelefono } from './campos.js';

/** WhatsApp automático: conectar el número del gimnasio, probarlo y encenderlo. */

export const ESTADOS_PRUEBA_WHATSAPP = ['falta', 'enviada', 'entregada'] as const;
export type EstadoPruebaWhatsapp = (typeof ESTADOS_PRUEBA_WHATSAPP)[number];

const cantidad = z.number().int().min(0);

export const esquemaEstadoWhatsapp = z.object({
  /** El plan del gimnasio incluye la función (aunque el servicio esté apagado). */
  incluida: z.boolean(),
  /** El servicio está encendido en la instalación, sin mirar el plan. */
  disponible: z.boolean(),
  conectada: z.boolean(),
  /** El número visible, solo si está conectada. */
  numero: z.string().nullable(),
  encendida: z.boolean(),
  problema: z.enum(PROBLEMAS_WHATSAPP).nullable(),
  /** `promocion`: de los aprobados, los que Meta cobra como promoción y salen por correo. */
  mensajes: z.object({
    aprobados: cantidad,
    total: cantidad,
    rechazados: cantidad,
    promocion: cantidad,
  }),
  prueba: z.enum(ESTADOS_PRUEBA_WHATSAPP),
  /** Mes calendario de Chile. */
  mes: z.object({ entregados: cantidad, noLlegaron: cantidad }),
});
export type EstadoWhatsapp = z.infer<typeof esquemaEstadoWhatsapp>;

/** Los identificadores de Meta son números: otra cosa no se pone en una URL. */
const idDeMeta = z.string().regex(/^\d{1,30}$/);

/** Lo que entrega la ventana de Meta y el panel devuelve a la API. */
export const esquemaVueltaWhatsapp = z.strictObject({
  state: z.string().min(1).max(1024),
  code: z.string().min(1).max(1024),
  wabaId: idDeMeta,
  phoneNumberId: idDeMeta,
});
export type VueltaWhatsapp = z.infer<typeof esquemaVueltaWhatsapp>;

export const esquemaPruebaWhatsapp = z.strictObject({
  celular: esquemaTelefono.refine(esCelular, { error: 'Ingresa un celular, no un teléfono fijo.' }),
});

export const esquemaEncenderWhatsapp = z.strictObject({ encendida: z.boolean() });
