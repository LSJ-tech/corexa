import { z } from 'zod';
import { CAMPOS_DATOS } from '../datos-socio.js';
import { hoyEnChile, parsearFechaISO } from '../fechas.js';
import { esMenorDeEdad } from '../menores.js';
import { esCelular } from '../telefono.js';
import { esquemaEmail, esquemaFecha, esquemaTelefono } from './campos.js';
import { esquemaCrearSocio, esquemaSocioDetalle, esquemaSocioParecido } from './gestion.js';

/**
 * Esquemas de "Actualiza tus datos" (diseño 2026-12-25): el socio envía sus datos desde un QR y
 * recepción los aprueba.
 */

export const MENSAJE_DATOS_ENVIADOS = 'Listo. El gimnasio revisará tus datos.';
export const MENSAJE_MENOR_DE_14 =
  'Si tienes menos de 14 años, pide a tu mamá, papá o representante que envíe tus datos.';
export const MENSAJE_ACEPTA_CORREO =
  'Marca esta casilla para enviar tus datos. Si no quieres recibir correos, actualízalos en recepción.';

/** Los mismos campos del alta de socios: iguales largos y normalización. */
const socio = esquemaCrearSocio.shape;

/**
 * El nombre o apellido del alta, para una ruta sin sesión: rechaza los caracteres de control (la
 * base no admite el nulo) y revisa el largo de nuevo, porque la mayúscula inicial puede alargarlo.
 */
function nombreDelSocio(esquema: typeof socio.nombre, campo: 'El nombre' | 'El apellido') {
  return z
    .string()
    .trim()
    .refine((valor) => !/\p{Cc}/u.test(valor), { error: `${campo} tiene caracteres no válidos.` })
    .pipe(esquema)
    .refine((valor) => valor.length <= 80, { error: `${campo} es demasiado largo.` });
}

/**
 * ¿Hay que declarar la edad? Solo un menor de edad, según la fecha que escribió. Sin una fecha que
 * se entienda, o con una futura, todavía no se sabe: primero se corrige la fecha.
 */
export function pideDeclararEdad(fechaNacimiento: unknown): boolean {
  if (typeof fechaNacimiento !== 'string') return false;
  const fecha = parsearFechaISO(fechaNacimiento.trim());
  const hoy = hoyEnChile();
  return fecha !== null && fecha <= hoy && esMenorDeEdad(fecha, hoy);
}

/**
 * Lo que envía el socio. No es estricto: lo que mande el celular sobre el gimnasio o el socio
 * se descarta.
 */
const camposEnviarDatos = z.object({
  rut: socio.rut,
  nombre: nombreDelSocio(socio.nombre, 'El nombre'),
  apellido: nombreDelSocio(socio.apellido, 'El apellido'),
  /** Obligatoria: con ella se sabe quién es menor de edad. */
  fechaNacimiento: z
    .string({ error: 'Ingresa tu fecha de nacimiento.' })
    .trim()
    .min(1, { error: 'Ingresa tu fecha de nacimiento.' })
    .pipe(esquemaFecha)
    .refine((fecha) => fecha <= hoyEnChile(), {
      error: 'La fecha de nacimiento no puede ser futura.',
    }),
  /** Solo celular: es lo que sirve para WhatsApp. */
  telefono: esquemaTelefono.refine(esCelular, {
    error: 'Ingresa un celular, por ejemplo +56 9 1234 5678.',
  }),
  /** Aquí el correo es obligatorio: ausente o en blanco piden lo mismo. */
  email: z
    .string({ error: 'Ingresa tu correo.' })
    .trim()
    .min(1, { error: 'Ingresa tu correo.' })
    .pipe(esquemaEmail),
  aceptaWhatsapp: socio.aceptaWhatsapp,
  aceptaCorreo: z.literal(true, { error: MENSAJE_ACEPTA_CORREO }),
  /**
   * Tiene 14 años o más, o envía su representante: es también la declaración de este último. Solo
   * cuenta en un menor de edad; en los demás se ignora lo que venga.
   */
  confirmaEdad: z.literal(true).optional().catch(undefined),
});

export const esquemaEnviarDatos = camposEnviarDatos.refine(
  (datos) => datos.confirmaEdad === true || !pideDeclararEdad(datos.fechaNacimiento),
  {
    path: ['confirmaEdad'],
    error: MENSAJE_MENOR_DE_14,
    // También con otros campos malos: así la persona ve todo lo que falta de una vez.
    when: ({ value }) => typeof value === 'object' && value !== null,
  },
);

export const esquemaEstadoMisDatos = z.object({ gimnasio: z.string() });
export const esquemaRespuestaEnviarDatos = z.object({ mensaje: z.string() });

export const esquemaCodigoDatos = z.object({
  id: z.string(),
  codigo: z.string(),
  creadoEn: z.string(),
});
export const esquemaCodigoDatosActual = z.object({ codigo: esquemaCodigoDatos.nullable() });

// --- Revisión en el panel ---------------------------------------------------

const id = z.uuid({ error: 'Identificador inválido.' });
const veces = z.number().int().min(1);

export const esquemaEnvioDatos = z.object({
  id: z.string(),
  nombre: z.string(),
  apellido: z.string(),
  rut: z.string(),
  /** Con valor por defecto: un panel nuevo puede leer la respuesta de la API anterior. */
  fechaNacimiento: z.string().nullable().default(null),
  telefono: z.string(),
  email: z.string().nullable(),
  aceptaWhatsapp: z.boolean(),
  aceptaCorreo: z.boolean(),
  /** Cuántas veces lo envió antes de que lo revisaran. */
  veces: z.number(),
  enviadoEn: z.string(),
  /**
   * La última BAJA de WhatsApp de ese celular en este gimnasio, en cualquier ficha. Con valor por
   * defecto, como `parecidos`.
   */
  bajaDelNumero: z.string().nullable().default(null),
  /** La ficha que parece ser la suya, si hay una sola. */
  propuesta: z
    .object({ socioId: z.string(), por: z.enum(['rut', 'telefono', 'nombre']) })
    .nullable(),
  /**
   * Socios que se le parecen, si su RUT no es de ninguno. Con valor por defecto: durante un
   * despliegue, un panel nuevo puede leer la respuesta de la API anterior.
   */
  parecidos: z.array(esquemaSocioParecido).default([]),
});

export const esquemaUnEnvio = z.object({ envio: esquemaEnvioDatos });

export const esquemaListaEnvios = z.object({
  /** Socios activos con la ficha incompleta. */
  incompletas: z.number(),
  activos: z.number(),
  envios: z.array(esquemaEnvioDatos),
});

/** Para el contador de Socios: sin los datos de nadie. */
export const esquemaCantidadEnvios = z.object({ porAprobar: z.number() });

export const esquemaAprobarEnvio = z.strictObject({
  /** Las que mostró la pantalla: si el socio reenvió, no se aprueba. */
  veces,
  socioId: id,
  /** Lo distinto que se elige cambiar; lo vacío se completa siempre. */
  cambiar: z
    .array(z.enum(CAMPOS_DATOS))
    .refine((campos) => new Set(campos).size === campos.length, { error: 'Hay campos repetidos.' })
    .default([]),
  /** Solo para quien no tiene plan. */
  membresia: z.strictObject({ planId: id, vencimiento: esquemaFecha }).optional(),
});

/** Va en la dirección, por eso llega como texto. */
export const esquemaDescartarEnvio = z.strictObject({
  veces: z.coerce.number({ error: 'Falta cuántas veces se envió.' }).pipe(veces),
});

export const esquemaEnvioAprobado = z.object({ socio: esquemaSocioDetalle });

export type EnvioDatos = z.infer<typeof esquemaEnvioDatos>;
export type ListaEnvios = z.infer<typeof esquemaListaEnvios>;
export type PropuestaDeSocio = NonNullable<EnvioDatos['propuesta']>;
export type DatosAprobarEnvio = z.infer<typeof esquemaAprobarEnvio>;
export type DatosEnviados = z.infer<typeof esquemaEnviarDatos>;
export type CodigoDatos = z.infer<typeof esquemaCodigoDatos>;
