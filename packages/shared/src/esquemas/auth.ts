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

export const esquemaCambioPassword = z
  .strictObject({
    passwordActual: z
      .string()
      .min(1, { error: 'Ingresa tu contraseña actual.' })
      .max(LARGO_MAXIMO_PASSWORD, { error: 'La contraseña es demasiado larga.' }),
    passwordNueva: z
      .string()
      .min(LARGO_MINIMO_PASSWORD, {
        error: `La contraseña nueva debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres.`,
      })
      .max(LARGO_MAXIMO_PASSWORD, { error: 'La contraseña nueva es demasiado larga.' }),
  })
  .refine((datos) => datos.passwordNueva !== datos.passwordActual, {
    error: 'La contraseña nueva debe ser distinta de la actual.',
    path: ['passwordNueva'],
  });

export const esquemaUsuarioSesion = z.object({
  id: z.string(),
  nombre: z.string(),
  email: z.string(),
  rol: z.enum(ROLES),
  debeCambiarPassword: z.boolean(),
  gimnasio: z.object({ id: z.string(), nombre: z.string() }).nullable(),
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
export type UsuarioSesion = z.infer<typeof esquemaUsuarioSesion>;
export type RespuestaSesion = z.infer<typeof esquemaRespuestaSesion>;
