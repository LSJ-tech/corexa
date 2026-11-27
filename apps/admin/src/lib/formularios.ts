import type { z } from 'zod';
import { ErrorApi } from './api';

export type ErroresCampos = Record<string, string>;

/** Valida con un esquema de packages/shared y devuelve los datos o los errores por campo. */
export function validar<T>(
  esquema: z.ZodType<T>,
  datos: unknown,
): { ok: true; datos: T } | { ok: false; errores: ErroresCampos } {
  const resultado = esquema.safeParse(datos);
  if (resultado.success) return { ok: true, datos: resultado.data };
  const errores: ErroresCampos = {};
  for (const problema of resultado.error.issues) {
    const campo = problema.path.join('.');
    errores[campo] ??= problema.message;
  }
  return { ok: false, errores };
}

/** Convierte un error de la API en errores por campo y un mensaje general. */
export function erroresDeApi(causa: unknown): { campos: ErroresCampos; general: string | null } {
  if (!(causa instanceof ErrorApi)) {
    return { campos: {}, general: 'Ocurrió un error inesperado. Intenta nuevamente.' };
  }
  const campos: ErroresCampos = {};
  for (const detalle of causa.detalles) campos[detalle.campo] ??= detalle.mensaje;
  return {
    campos,
    general: causa.detalles.length > 0 ? 'Revisa los datos ingresados.' : causa.message,
  };
}
