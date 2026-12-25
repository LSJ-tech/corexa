import { z } from 'zod';
import { esCelular } from '../telefono.js';
import { esquemaTelefono } from './campos.js';
import { esquemaCrearSocio } from './gestion.js';

/**
 * Esquemas de "Actualiza tus datos" (diseño 2026-12-25): el socio envía sus datos desde un QR y
 * recepción los aprueba.
 */

export const MENSAJE_DATOS_ENVIADOS = 'Listo. El gimnasio revisará tus datos.';

/** Los mismos campos del alta de socios: iguales largos y normalización. */
const socio = esquemaCrearSocio.shape;

/**
 * Lo que envía el socio. No es estricto: lo que mande el celular sobre el gimnasio o el socio
 * se descarta.
 */
export const esquemaEnviarDatos = z
  .object({
    rut: socio.rut,
    nombre: socio.nombre,
    apellido: socio.apellido,
    /** Solo celular: es lo que sirve para WhatsApp. */
    telefono: esquemaTelefono.refine(esCelular, {
      error: 'Ingresa un celular, por ejemplo +56 9 1234 5678.',
    }),
    email: socio.email,
    aceptaWhatsapp: socio.aceptaWhatsapp,
    aceptaCorreo: socio.aceptaCorreo,
  })
  .refine((datos) => !datos.aceptaCorreo || datos.email !== null, {
    error: 'Para aceptar avisos por correo, ingresa un correo.',
    path: ['email'],
  });

export const esquemaEstadoMisDatos = z.object({ gimnasio: z.string() });
export const esquemaRespuestaEnviarDatos = z.object({ mensaje: z.string() });

export const esquemaCodigoDatos = z.object({
  id: z.string(),
  codigo: z.string(),
  creadoEn: z.string(),
});
export const esquemaCodigoDatosActual = z.object({ codigo: esquemaCodigoDatos.nullable() });

export type DatosEnviados = z.infer<typeof esquemaEnviarDatos>;
export type CodigoDatos = z.infer<typeof esquemaCodigoDatos>;
