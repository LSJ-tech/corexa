import { z } from 'zod';
import { ROLES } from '../permisos.js';
import { esquemaEmail } from './campos.js';

/** Mismos límites que el backend (apps/api/src/lib/password.ts). */
export const LARGO_MINIMO_PASSWORD = 10;
export const LARGO_MAXIMO_PASSWORD = 128;

export const esquemaLogin = z.strictObject({
  email: esquemaEmail,
  password: z
    .string()
    .min(1, { error: 'Ingresa tu contraseña.' })
    .max(LARGO_MAXIMO_PASSWORD, { error: 'La contraseña es demasiado larga.' }),
});

const esquemaPasswordNueva = z
  .string()
  .min(LARGO_MINIMO_PASSWORD, {
    error: `La contraseña nueva debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres.`,
  })
  .max(LARGO_MAXIMO_PASSWORD, { error: 'La contraseña nueva es demasiado larga.' });

export const esquemaCambioPassword = z
  .strictObject({
    passwordActual: z
      .string()
      .min(1, { error: 'Ingresa tu contraseña actual.' })
      .max(LARGO_MAXIMO_PASSWORD, { error: 'La contraseña es demasiado larga.' }),
    passwordNueva: esquemaPasswordNueva,
  })
  .refine((datos) => datos.passwordNueva !== datos.passwordActual, {
    error: 'La contraseña nueva debe ser distinta de la actual.',
    path: ['passwordNueva'],
  });

/** Respuesta única al pedir el enlace: no dice si el correo está registrado. */
export const MENSAJE_ENLACE_ENVIADO = 'Si el correo está registrado, te enviamos un enlace';

export const esquemaOlvidePassword = z.strictObject({ email: esquemaEmail });

export const esquemaRestablecerPassword = z.strictObject({
  /** Un token mal formado recibe el mismo error que uno vencido. */
  token: z.string().min(1).max(200),
  passwordNueva: esquemaPasswordNueva,
});

export const esquemaUsuarioSesion = z.object({
  id: z.string(),
  nombre: z.string(),
  email: z.string(),
  rol: z.enum(ROLES),
  debeCambiarPassword: z.boolean(),
  gimnasio: z
    .object({
      id: z.string(),
      nombre: z.string(),
      /** Si falta (una API más antigua durante un despliegue), la función está apagada. */
      listaRescate: z.boolean().default(false),
      actualizarDatos: z.boolean().default(false),
    })
    .nullable(),
  /** El superadmin entrando a un gimnasio para dar soporte. */
  soporte: z.boolean(),
  /**
   * Solo el administrador del gimnasio: faltan por aceptar los términos vigentes. Es falso si
   * el superadmin aún no completó los datos del proveedor (no hay texto que aceptar). Si falta
   * (una API más antigua durante un despliegue), vale falso: el panel no se rompe.
   */
  terminosPendientes: z.boolean().default(false),
});

/** Respuesta de login y de refresh. El refresh token viaja solo en la cookie HttpOnly. */
export const esquemaRespuestaSesion = z.object({
  accessToken: z.string(),
  /** Instante (ISO 8601) en que vence el access token. */
  expiraEn: z.string(),
  usuario: esquemaUsuarioSesion,
});

export type DatosLogin = z.infer<typeof esquemaLogin>;
export type DatosCambioPassword = z.infer<typeof esquemaCambioPassword>;
export type DatosOlvidePassword = z.infer<typeof esquemaOlvidePassword>;
export type DatosRestablecerPassword = z.infer<typeof esquemaRestablecerPassword>;
export type UsuarioSesion = z.infer<typeof esquemaUsuarioSesion>;
export type RespuestaSesion = z.infer<typeof esquemaRespuestaSesion>;
