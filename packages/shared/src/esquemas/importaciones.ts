import { z } from 'zod';

/**
 * Respuestas de la importación de socios desde Excel (Sprint 2). La entrada es un
 * archivo (multipart), que la API lee y valida; el panel solo muestra el resultado.
 */

export const ESTADOS_FILA_IMPORTACION = ['valida', 'error', 'existente'] as const;

const datosFila = z.object({
  rut: z.string(),
  nombre: z.string(),
  apellido: z.string(),
  telefono: z.string(),
  email: z.string().nullable(),
  planId: z.string(),
  plan: z.string(),
  vencimiento: z.string(),
  aceptaWhatsapp: z.boolean(),
  aceptaCorreo: z.boolean(),
});

export const esquemaFilaRevisada = z.object({
  /** Número de fila en la planilla (la 1 son los encabezados). */
  fila: z.number(),
  estado: z.enum(ESTADOS_FILA_IMPORTACION),
  datos: datosFila.nullable(),
  errores: z.array(z.object({ columna: z.string(), mensaje: z.string() })),
});

export const esquemaVistaPreviaImportacion = z.object({
  archivo: z.string(),
  /** Problema de estructura que impide importar el archivo completo. */
  errorArchivo: z.string().nullable(),
  resumen: z.object({ validas: z.number(), errores: z.number(), existentes: z.number() }),
  filas: z.array(esquemaFilaRevisada),
});

export const esquemaImportacionRealizada = z.object({
  importados: z.number(),
  conError: z.number(),
  omitidos: z.number(),
});

export type DatosFilaImportacion = z.infer<typeof datosFila>;
export type FilaRevisada = z.infer<typeof esquemaFilaRevisada>;
export type VistaPreviaImportacion = z.infer<typeof esquemaVistaPreviaImportacion>;
export type ImportacionRealizada = z.infer<typeof esquemaImportacionRealizada>;
