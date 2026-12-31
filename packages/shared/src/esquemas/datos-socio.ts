import { z } from 'zod';
import { CAMPOS_DATOS } from '../datos-socio.js';
import { hoyEnChile, parsearFechaISO } from '../fechas.js';
import {
  ESTADOS_AUTORIZACION,
  esMenorDeEdad,
  MENSAJE_CORREO_DEL_ADULTO,
  RELACIONES,
  VIAS_AUTORIZACION,
} from '../menores.js';
import { tituloDePersona } from '../nombres.js';
import { esCelular } from '../telefono.js';
import { esquemaEmail, esquemaFecha, esquemaTelefono } from './campos.js';
import { esquemaCrearSocio, esquemaSocioDetalle, esquemaSocioParecido } from './gestion.js';

/**
 * Esquemas de "Actualiza tus datos" (diseño 2026-12-25): el socio envía sus datos desde un QR y
 * recepción los aprueba.
 */

export const MENSAJE_DATOS_ENVIADOS = 'Listo. El gimnasio revisará tus datos.';
export const MENSAJE_ACEPTA_CORREO =
  'Marca esta casilla para enviar tus datos. Si no quieres recibir correos, actualízalos en recepción.';

/** Los mismos campos del alta de socios: iguales largos y normalización. */
const socio = esquemaCrearSocio.shape;

/**
 * Un nombre escrito en una ruta sin sesión: rechaza los caracteres de control (la base no admite
 * el nulo) y revisa el largo de nuevo, porque la mayúscula inicial puede alargarlo.
 */
function nombrePublico(esquema: z.ZodType<string, string>, campo: string, maximo: number) {
  return z
    .string({ error: `${campo} es obligatorio.` })
    .trim()
    .refine((valor) => !/\p{Cc}/u.test(valor), { error: `${campo} tiene caracteres no válidos.` })
    .pipe(esquema)
    .refine((valor) => valor.length <= maximo, { error: `${campo} es demasiado largo.` });
}

export const esquemaRelacion = z.enum(RELACIONES, { error: 'Elige quién es.' });

/** El nombre de la mamá, el papá o el tutor: admite nombres y apellidos en un solo campo. */
export const esquemaNombreDelAdulto = nombrePublico(
  z
    .string()
    .min(1, { error: 'El nombre es obligatorio.' })
    .max(160, { error: 'El nombre es demasiado largo.' })
    .transform(tituloDePersona),
  'El nombre',
  160,
);

/**
 * Si la fecha escrita es de un menor de edad. Sin una fecha que se entienda, o con una futura,
 * todavía no se sabe: primero se corrige la fecha.
 */
export function esFechaDeMenor(fechaNacimiento: unknown): boolean {
  if (typeof fechaNacimiento !== 'string') return false;
  const fecha = parsearFechaISO(fechaNacimiento.trim());
  const hoy = hoyEnChile();
  return fecha !== null && fecha <= hoy && esMenorDeEdad(fecha, hoy);
}

const datosDeLaPersona = {
  rut: socio.rut,
  nombre: nombrePublico(socio.nombre, 'El nombre', 80),
  apellido: nombrePublico(socio.apellido, 'El apellido', 80),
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
};

const envioDeMayor = z.object({
  esMenor: z.literal(false),
  ...datosDeLaPersona,
  /** Aquí el correo es obligatorio: ausente o en blanco piden lo mismo. */
  email: z
    .string({ error: 'Ingresa tu correo.' })
    .trim()
    .min(1, { error: 'Ingresa tu correo.' })
    .pipe(esquemaEmail),
  aceptaWhatsapp: socio.aceptaWhatsapp,
  aceptaCorreo: z.literal(true, { error: MENSAJE_ACEPTA_CORREO }),
});

/** Un menor no manda su correo ni permisos: los marca el adulto en su página. */
const camposDeMenor = z.object({
  esMenor: z.literal(true),
  ...datosDeLaPersona,
  /** Si tiene: solo un dato de contacto, no se le envía nada. */
  email: z
    .preprocess(
      (valor) => (typeof valor === 'string' && valor.trim() === '' ? null : valor),
      esquemaEmail.nullish(),
    )
    .transform((correo) => correo ?? null),
  adulto: z.object({
    nombre: esquemaNombreDelAdulto,
    relacion: esquemaRelacion,
    correo: z
      .string({ error: 'Ingresa su correo.' })
      .trim()
      .min(1, { error: 'Ingresa su correo.' })
      .pipe(esquemaEmail),
  }),
});

/** El adulto recibe el enlace: su correo no puede ser el mismo del menor. */
const envioDeMenor = camposDeMenor.superRefine(({ email, adulto }, contexto) => {
  if (email === adulto.correo) {
    contexto.addIssue({
      code: 'custom',
      path: ['adulto', 'correo'],
      message: MENSAJE_CORREO_DEL_ADULTO,
    });
  }
});

const esObjeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === 'object' && valor !== null && !Array.isArray(valor);

/** Quién es menor lo dice la fecha, no el celular. Así salen juntos todos los campos que faltan. */
function conEdad(valor: unknown): unknown {
  if (!esObjeto(valor)) return valor;
  const esMenor = esFechaDeMenor(valor.fechaNacimiento);
  if (!esMenor) return { ...valor, esMenor };
  return { ...valor, esMenor, adulto: esObjeto(valor.adulto) ? valor.adulto : {} };
}

/**
 * Lo que envía el socio. No es estricto: lo que mande el celular sobre el gimnasio o el socio
 * se descarta, igual que lo que no corresponde a su edad.
 */
export const esquemaEnviarDatos = z.preprocess(
  conEdad,
  z.discriminatedUnion('esMenor', [envioDeMayor, envioDeMenor]),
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
export const veces = z.number().int().min(1);

/** La petición al adulto de un envío de un menor. */
export const esquemaAutorizacionEnvio = z.object({
  estado: z.enum(ESTADOS_AUTORIZACION),
  /** El nombre del adulto. */
  adulto: z.string(),
  relacion: esquemaRelacion,
  correo: z.string(),
  /** El que escribió el menor, si tiene. */
  correoMenor: z.string().nullable().default(null),
  /** Nulo si el correo no salió. */
  enviadoEn: z.string().nullable(),
  respondidaEn: z.string().nullable(),
  via: z.enum(VIAS_AUTORIZACION).nullable(),
});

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
  /** Solo si necesita, o tuvo, la autorización de un adulto. Con valor por defecto, igual. */
  autorizacion: esquemaAutorizacionEnvio.nullable().default(null),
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
export type AutorizacionEnvio = z.infer<typeof esquemaAutorizacionEnvio>;
export type ListaEnvios = z.infer<typeof esquemaListaEnvios>;
export type PropuestaDeSocio = NonNullable<EnvioDatos['propuesta']>;
export type DatosAprobarEnvio = z.infer<typeof esquemaAprobarEnvio>;
export type DatosEnviados = z.infer<typeof esquemaEnviarDatos>;
export type CodigoDatos = z.infer<typeof esquemaCodigoDatos>;
